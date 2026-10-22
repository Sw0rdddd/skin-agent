import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPackageDir } from "../config.ts";
import type { OpenSkinClient } from "./client.ts";
import { array, type ItemIdentity, object, type Row } from "./types.ts";

export interface NameRecord {
	id: string;
	nameEn: string;
	nameZh?: string;
	marketHashName: string;
	type: string;
	wear?: string;
	weapon?: string;
	stattrak: boolean;
	souvenir: boolean;
	variant?: string;
}

interface Aliases {
	phrases: Record<string, string>;
	wear: Record<string, string[]>;
	phases: Record<string, string[]>;
}

export function normalizeName(value: string): string {
	return value
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[\s|()（）★™·\-_:：]/g, "");
}

export class NameIndex {
	readonly records: NameRecord[];
	readonly report: Row;
	private aliases: Aliases;
	private exact = new Map<string, NameRecord[]>();
	constructor(records?: NameRecord[], aliases?: Aliases, report?: Row) {
		const resources = join(getPackageDir(), "resources");
		if (records) {
			this.records = records;
			this.report = report ?? {};
		} else {
			const payload = readFileSync(join(resources, "names.json"), "utf8");
			this.report = JSON.parse(readFileSync(join(resources, "names-report.json"), "utf8"));
			if (createHash("sha256").update(payload).digest("hex") !== this.report.sha256)
				throw new Error("Bundled name table checksum mismatch");
			this.records = JSON.parse(payload);
		}
		this.aliases = aliases ?? JSON.parse(readFileSync(join(resources, "aliases.json"), "utf8"));
		for (const record of this.records) {
			for (const key of new Set(
				[record.marketHashName, record.nameEn, record.nameZh].filter((key): key is string => !!key),
			)) {
				const normalized = normalizeName(key);
				this.exact.set(normalized, [...(this.exact.get(normalized) ?? []), record]);
			}
		}
	}
	search(input: string, limit = 12): Row {
		const original = input;
		let pattern: string | undefined;
		let wear: string | undefined;
		for (const [canonical, aliases] of Object.entries(this.aliases.phases))
			for (const alias of [canonical, ...aliases])
				if (input.toLowerCase().includes(alias.toLowerCase())) {
					pattern = canonical;
					input = input.replace(new RegExp(alias, "i"), " ");
				}
		const seedMatch = input.match(/(?:seed|模板|种子|#)\s*(\d{1,4})/i);
		const paintSeed = seedMatch ? Number(seedMatch[1]) : undefined;
		if (seedMatch) input = input.replace(seedMatch[0], " ");
		const rawExact = this.exact.get(normalizeName(input));
		if (rawExact?.length === 1)
			return {
				status: "matched",
				input: original,
				candidates: rawExact,
				pattern,
				paintSeed,
				sourceVersion: this.report.version,
			};
		for (const [from, to] of Object.entries(this.aliases.phrases)) input = input.replaceAll(from, to);
		const stattrak = /stattrak|暗金|计数器/i.test(input);
		const souvenir = /souvenir|纪念品/i.test(input);
		input = input.replace(/stattrak(?:™)?|暗金|计数器|souvenir|纪念品/gi, " ");
		for (const [canonical, aliases] of Object.entries(this.aliases.wear)) {
			for (const alias of [canonical, ...aliases]) {
				const match = alias.length === 2 ? new RegExp(`\\b${alias}\\b`, "i") : new RegExp(alias, "i");
				if (match.test(input)) {
					wear = canonical;
					input = input.replace(match, " ");
					break;
				}
			}
		}
		const terms = input
			.split(/[\s|()（）]+/)
			.map(normalizeName)
			.filter(Boolean);
		const compact = normalizeName(input);
		const matches = this.records.filter((record) => {
			if (wear && record.wear !== wear && !record.marketHashName.includes(`(${wear})`)) return false;
			if ((stattrak && !record.stattrak) || (souvenir && !record.souvenir)) return false;
			if (pattern && record.variant && record.variant !== pattern) return false;
			const haystack = normalizeName(`${record.marketHashName} ${record.nameZh ?? ""}`);
			return compact.length > 0 && (haystack.includes(compact) || terms.every((term) => haystack.includes(term)));
		});
		return {
			status: matches.length === 1 ? "matched" : matches.length ? "ambiguous" : "not_found",
			input: original,
			candidates: matches.slice(0, limit),
			totalCandidates: matches.length,
			pattern,
			paintSeed,
			missing:
				matches.length === 1
					? []
					: ["Select a complete item identity; do not infer omitted wear or special versions."],
			sourceVersion: this.report.version,
		};
	}
	async confirm(name: string, client: OpenSkinClient, signal?: AbortSignal): Promise<ItemIdentity> {
		let record = this.records.find((candidate) => candidate.marketHashName === name);
		if (!record) {
			const response = await client.request("/v1/items", { search: name, page: 1, limit: 50 }, signal);
			const item = array(response.data)
				.map(object)
				.find((candidate) => candidate.name === name);
			if (!item)
				throw new Error(
					"Item identity is not verified. Use search_items in local or online mode and select a complete market_hash_name.",
				);
			record = {
				id: `online:${name}`,
				nameEn: name,
				marketHashName: name,
				type: String(item.type ?? "unknown"),
				stattrak: item.is_stattrak === true,
				souvenir: item.is_souvenir === true,
				wear: typeof item.exterior === "string" ? item.exterior : undefined,
			};
		}
		return {
			marketHashName: record.marketHashName,
			nameZh: record.nameZh,
			wear: record.wear,
			stattrak: record.stattrak,
			souvenir: record.souvenir,
		};
	}
}
