import { array, object, type Row } from "./types.ts";

// Steam's CS2 inventory properties: 1 = paint seed, 2 = wear float, 6 = inspect certificate.
// Mapping reference: https://github.com/Allyans3/steam-market-api-v2/blob/4.x/src/Services/ResponseService.php
// Description and per-asset property association:
// https://github.com/DoctorMcKay/node-steamcommunity/blob/master/components/users.js
function text(value: unknown, limit = 512): string | null {
	if (typeof value !== "string" || value.length > limit) return null;
	return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || null;
}

function decodeHtml(value: string): string {
	return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (original, entity: string) => {
		if (entity.startsWith("#")) {
			const hex = entity.slice(0, 2).toLowerCase() === "#x";
			const number = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
			return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
				? String.fromCodePoint(number)
				: original;
		}
		return (
			({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " } as Record<string, string>)[
				entity.toLowerCase()
			] ?? original
		);
	});
}

function plainHtml(value: string): string {
	return decodeHtml(
		value
			.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
			.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
			.replace(/<[^>]*>/g, " "),
	)
		.replace(/[\u0000-\u001f\u007f\s]+/g, " ")
		.trim();
}

function stickerDetails(description: Row | undefined, notes: string[]): Row {
	const blocks = array(description?.descriptions)
		.map(object)
		.filter(
			(row) =>
				row.name === "sticker_info" ||
				(typeof row.value === "string" && /\b(?:id|name)\s*=\s*["']sticker_info["']/i.test(row.value)),
		);
	if (!blocks.length) return { status: description ? "not_reported" : "unavailable", names: [], summary: null };
	const names: string[] = [];
	const summaries: string[] = [];
	let reported = false;
	for (const block of blocks) {
		if (typeof block.value !== "string" || block.value.length > 16384) {
			notes.push("sticker_description_unavailable_or_oversized");
			continue;
		}
		const summary = plainHtml(block.value);
		// Some agents use sticker_info for patches; do not label those as weapon stickers.
		const match = /\bSticker:\s*(.+)/i.exec(summary);
		if (!match) {
			notes.push("sticker_description_unrecognized");
			continue;
		}
		reported = true;
		summaries.push(match[1].slice(0, 2048));
		if (match[1].length > 2048) notes.push("sticker_summary_truncated");
		const images = block.value.match(/<img\b[^>]*>/gi) ?? [];
		const previousNames = names.length;
		for (const image of images) {
			const title = /\btitle\s*=\s*(["'])(.*?)\1/i.exec(image)?.[2];
			const name = title ? text(plainHtml(title).replace(/^Sticker:\s*/i, ""), 256) : null;
			if (name && /^Sticker:/i.test(plainHtml(title!))) names.push(name);
		}
		if (!images.length || images.length !== names.length - previousNames) notes.push("sticker_names_use_summary");
	}
	// Preserve repeated stickers. Summary-only formats are not split on commas: names can contain commas.
	return {
		status: reported ? "reported" : "unavailable",
		names,
		summary: summaries.join("; ") || null,
		detailLevel: "names_only",
		source: "steam_description",
	};
}

export function steamAssetDetails(
	description: Row | undefined,
	rawProperties: unknown,
	steamId64: string,
	assetId: string,
): Row {
	const notes: string[] = [];
	const tags = array(description?.tags).map(object);
	const tag = (category: string) => {
		const row = tags.find((candidate) => candidate.category === category);
		return text(row?.localized_tag_name ?? row?.name, 256);
	};
	let exterior = tag("Exterior");
	if (!exterior) {
		for (const entry of array(description?.descriptions).map(object)) {
			if (typeof entry.value !== "string" || entry.value.length > 1024) continue;
			const match = /^Exterior:\s*(.+)$/i.exec(plainHtml(entry.value));
			if (match) {
				exterior = text(match[1], 256);
				break;
			}
		}
	}
	const properties = new Map<number, Row>();
	const conflicts = new Set<number>();
	for (const value of array(rawProperties)) {
		const row = object(value);
		if (typeof row.propertyid !== "number" || ![1, 2, 6].includes(row.propertyid)) continue;
		if (properties.has(row.propertyid)) {
			conflicts.add(row.propertyid);
			notes.push("duplicate_asset_property");
		}
		properties.set(row.propertyid, row);
	}
	const property = (id: number) => (conflicts.has(id) ? undefined : properties.get(id));
	const rawFloat = property(2)?.float_value;
	const floatString =
		typeof rawFloat === "number" && Number.isFinite(rawFloat)
			? String(rawFloat)
			: typeof rawFloat === "string" &&
					rawFloat.length <= 64 &&
					/^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(rawFloat)
				? rawFloat
				: null;
	const floatValue = floatString !== null && Number(floatString) >= 0 && Number(floatString) <= 1 ? floatString : null;
	if (rawFloat !== undefined && floatValue === null) notes.push("invalid_float_value");
	const rawSeed = property(1)?.int_value;
	const numericSeed =
		typeof rawSeed === "number"
			? rawSeed
			: typeof rawSeed === "string" && /^\d{1,4}$/.test(rawSeed)
				? Number(rawSeed)
				: NaN;
	const paintSeed = Number.isInteger(numericSeed) && numericSeed >= 0 && numericSeed <= 1000 ? numericSeed : null;
	if (rawSeed !== undefined && paintSeed === null) notes.push("invalid_paint_seed");
	let inspectLink: string | null = null;
	let inspectSource: string | null = null;
	const certificate = property(6)?.string_value;
	if (
		typeof certificate === "string" &&
		certificate.length >= 2 &&
		certificate.length <= 4096 &&
		certificate.length % 2 === 0 &&
		/^[\da-f]+$/i.test(certificate)
	) {
		inspectLink = `steam://run/730//+csgo_econ_action_preview%20${certificate}`;
		inspectSource = "steam_asset_properties";
	}
	if (!inspectLink) {
		for (const action of array(description?.actions).map(object)) {
			if (typeof action.link !== "string" || action.link.length > 8192) continue;
			const link = action.link.replaceAll("%owner_steamid%", steamId64).replaceAll("%assetid%", assetId);
			if (
				/^steam:\/\/(?:run|rungame)\/730\//.test(link) &&
				link.includes("+csgo_econ_action_preview") &&
				!/[\u0000-\u0020\u007f]/.test(link) &&
				!/%(?:owner_steamid|assetid|listingid)%/.test(link)
			) {
				inspectLink = link;
				inspectSource = "steam_description_action";
				break;
			}
		}
	}
	const stickers = stickerDetails(description, notes);
	if (!Array.isArray(rawProperties)) notes.push("asset_properties_not_supplied");
	return {
		displayName: text(description?.name),
		itemType: text(description?.type),
		weapon: tag("Weapon"),
		rarity: tag("Rarity"),
		collection: tag("ItemSet"),
		exterior,
		floatValue,
		paintSeed,
		stickers,
		inspectLink,
		sources: {
			floatValue: floatValue === null ? null : "steam_asset_properties",
			paintSeed: paintSeed === null ? null : "steam_asset_properties",
			inspectLink: inspectSource,
		},
		reasonCodes: [...new Set(notes)],
	};
}
