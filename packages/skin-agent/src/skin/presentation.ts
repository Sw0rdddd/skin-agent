import { visibleWidth } from "@earendil-works/pi-tui";
import { array, object, type Row } from "./types.ts";

const MARKET_LABELS: Record<string, string> = {
	buff: "BUFF",
	youpin: "Youpin",
	steam: "Steam",
	skinport: "Skinport",
	csfloat: "CSFloat",
};

export function marketLabel(value: unknown): string {
	return MARKET_LABELS[String(value)] ?? String(value);
}

export function displayTime(value: unknown): string {
	if (!value) return "unknown";
	const timestamp = Date.parse(String(value));
	if (!Number.isFinite(timestamp)) return "invalid timestamp";
	return `${new Date(timestamp + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ")} Asia/Shanghai`;
}

function units(data: Row): Row[] {
	if (data.sections) return array(data.sections).flatMap((section) => units(object(section)));
	if (data.comparisons) return array(data.comparisons).flatMap((comparison) => units(object(comparison)));
	return array(data.channels).length ? array(data.channels).map(object) : [data];
}

export function resultState(data: Row): "complete" | "partial" | "failed" | "unavailable" {
	if (data.error || data.requestStatus === "failed") return "failed";
	if (data.kind === "steam_inventory" && (data.hasMore || data.coverage !== "all_visible_assets")) return "partial";
	if (data.kind === "bulk_quotes" && data.decisionUsable === false) return "partial";
	if (data.kind === "portfolio")
		return array(data.groups).some((group) => object(group).status === "partial") ? "partial" : "complete";
	if (data.status === "unavailable") return "unavailable";
	const parts = units(data);
	const failed = parts.filter((part) => part.error || part.requestStatus === "failed").length;
	if (failed === parts.length && failed) return "failed";
	if (
		failed ||
		parts.some(
			(part) =>
				["incomplete", "unavailable"].includes(String(object(part.dataQuality).status)) ||
				(part.quote && part.decisionUsable === false),
		)
	)
		return "partial";
	return "complete";
}

export function compactResult(data: Row): string {
	if (data.kind === "steam_inventory")
		return `${data.returnedCount} assets on this page | Steam reported ${data.reportedCount ?? "unknown"} | ${data.hasMore ? "More pages available" : data.coverage === "all_visible_assets" ? "All visible assets returned" : "Page evidence only"}`;
	if (data.kind === "steam_accounts")
		return data.action === "list"
			? `${array(data.accounts).length} saved accounts on this page | ${data.total} total`
			: `Account alias ${data.action === "save" ? "saved" : "removed"}: ${object(data.account).alias}`;
	if (data.mode === "online")
		return `Catalog results: ${array(data.onlineCandidates).length} | Page ${data.onlinePage ?? 1}`;
	if (data.kind === "bulk_quotes")
		return `${data.total} specified items | ${array(data.items).length} requested on this page`;
	if (data.kind === "portfolio")
		return `${array(data.groups).length} currency/settlement groups · quantity-weighted bid valuation · ${resultState(data)}\nFixed-holdings USD history; withdrawal and fill uncertainty excluded.`;
	if (data.error) return "Service or parameter error. See the assistant's explanation.";
	if (data.status === "unavailable") return "Configure a DeepSeek web key with /deepseek-api.";
	if (data.results)
		return `${array(data.results).length} search results · sources require verification${data.truncated ? " · truncated" : ""}`;
	if (data.url && data.content)
		return `Page fetched · ${String(data.content).length} characters${data.truncated ? " · truncated" : ""}`;
	if (data.status === "not_found")
		return "No local name match. Specify the full item name or search the online catalog.";
	if (data.candidates) {
		const count = data.totalCandidates ?? array(data.candidates).length;
		return data.status === "matched"
			? `Identity confirmed: ${object(array(data.candidates)[0]).nameZh ?? object(array(data.candidates)[0]).marketHashName}`
			: `${count} candidate versions found; awaiting selection.`;
	}
	const parts = units(data);
	const channels = parts.filter((part) => part.market);
	const summaries: string[] = [];
	if (data.sections) summaries.push(`${array(data.sections).length} data modules processed`);
	else if (data.comparisons) summaries.push(`${array(data.comparisons).length} items compared`);
	else if (channels.length)
		summaries.push(
			channels
				.map((channel) => {
					const label = marketLabel(channel.market);
					if (channel.error) return `${label}: unavailable`;
					if (channel.history) return `${label}: ${object(channel.history).validPoints} valid points`;
					if (channel.variants)
						return `${label}: ${channel.totalVariants ?? array(channel.variants).length} variants`;
					if (channel.orderbook) return `${label}: orderbook fetched`;
					return `${label}: ask ${object(channel.quote).ask ?? "missing"} / bid ${object(channel.quote).bid ?? "missing"} ${channel.currency}`;
				})
				.join(" · "),
		);
	else if (data.details) summaries.push(`${array(data.details).length} detail rows loaded`);
	else summaries.push("Result ready for analysis");
	const warnings: string[] = [];
	const failed = parts.filter((part) => part.error).length;
	const stale = channels.filter((channel) => object(object(channel.quote).freshness).status === "stale").length;
	const unknown = channels.filter((channel) =>
		["unknown", "future_timestamp"].includes(String(object(object(channel.quote).freshness).status)),
	).length;
	const gaps = channels.filter((channel) => Number(object(object(channel.history).quality).missingPoints) > 0).length;
	if (failed) warnings.push(`${failed} unavailable`);
	if (stale) warnings.push(`${stale} stale quotes`);
	if (unknown) warnings.push(`${unknown} unverified source times`);
	if (gaps) warnings.push(`${gaps} channels with history gaps`);
	const notes = channels.reduce((sum, channel) => sum + array(channel.warnings).length, 0);
	if (notes) warnings.push(`${notes} data notes`);
	if (warnings.length) summaries.push(`Notice: ${warnings.join(" · ")}`);
	return summaries.join("\n");
}

export function displayResult(data: Row): string {
	if (data.kind === "steam_accounts") return `${compactResult(data)}\n${JSON.stringify(data, null, 2)}`;
	if (data.kind === "steam_inventory")
		return `${compactResult(data)}\nAccount: ${data.alias ?? data.steamId64} | SteamID64: ${data.steamId64}\nFetched: ${displayTime(data.fetchedAt)}\n${JSON.stringify({ assets: data.assets, nextCursor: data.nextCursor, dataQuality: data.dataQuality, reasonCodes: data.reasonCodes }, null, 2)}\nInventory permissions do not guarantee execution. No costs or prices supplied.`;
	if (data.kind === "bulk_quotes") return `${compactResult(data)}\n${JSON.stringify(data, null, 2)}`;
	if (data.kind === "portfolio") {
		return array(data.groups)
			.map(object)
			.map((group) =>
				[
					`Portfolio: ${group.currency} | ${group.settlement === "steam_wallet" ? "Steam wallet" : "cash market"}`,
					`Cost basis: ${group.costBasis} | Bid valuation: ${group.grossValue ?? "incomplete"} | Gross PnL: ${group.grossPnl ?? "unavailable"}`,
					`Estimated value after selling fees: ${group.estimatedNetValue ?? "unavailable"} | Estimated net PnL: ${group.estimatedNetPnl ?? "unavailable"} (excludes withdrawal fees)`,
					...array(group.positions)
						.map(object)
						.map(
							(p) =>
								`${p.nameZh ?? p.item} x ${p.quantity} | ${marketLabel(p.market)} | Cost ${p.unitCost} ${p.currency} | Bid ${p.bid ?? "missing"} ${p.quoteCurrency ?? ""}`,
						),
					`Fixed-holdings USD history | Valid points: ${object(object(group.history).quality).validPoints} | Maximum observed drawdown: ${object(object(object(group.history).indicators).maxDrawdown).percent ?? "unavailable"}%`,
					"History simulates current holdings, not actual account returns; gaps may understate drawdown.",
				].join("\n"),
			)
			.join("\n\n");
	}
	if (data.error) return "Query failed due to a service or parameter error. See the assistant's explanation.";
	if (data.status === "unavailable") return "Configure a web key with /deepseek-api or DEEPSEEK_SEARCH_API_KEY.";
	const lines: string[] = [];
	const identity = object(data.identity);
	if (identity.marketHashName) lines.push(`Item: ${identity.nameZh ?? identity.marketHashName}`);
	if (data.fetchedAt) lines.push(`Fetched at: ${displayTime(data.fetchedAt)}`);
	if (data.results)
		for (const result of array(data.results).map(object)) {
			lines.push(`${result.title}\n${result.url}\n${result.snippet ?? ""}`);
		}
	if (data.url) lines.push(`Page: ${data.title ?? ""}\n${data.url}`);
	if (data.content) lines.push(String(data.content));
	if (data.truncated) lines.push("Notice: content is truncated; the full page has not been read.");
	for (const section of array(data.sections).map(object)) {
		lines.push(section.kind === "quotes" ? "Current quotes:" : "History (UTC dates):");
		lines.push(displayResult(section));
	}
	for (const value of array(data.channels)) {
		const channel = object(value);
		const quote = object(channel.quote);
		const history = object(channel.history);
		lines.push(`Market: ${marketLabel(channel.market)} | Currency: ${channel.currency}`);
		if (channel.error) lines.push("No usable result for this market.");
		if (channel.dataQuality)
			lines.push(
				`Data quality: ${object(channel.dataQuality).status} | Basic research eligible: ${channel.decisionUsable} | Reasons: ${array(channel.reasonCodes).join(", ") || "none"}`,
			);
		if (channel.quote) {
			lines.push(
				`Ask: ${quote.ask ?? "missing"} | Bid: ${quote.bid ?? "missing"} | Source time: ${displayTime(channel.sourceTime)}`,
			);
			const freshness = object(quote.freshness);
			if (freshness.status === "stale") lines.push("Notice: this quote is stale.");
			if (freshness.status === "future_timestamp") lines.push("Notice: the upstream timestamp is in the future.");
		}
		if (channel.history)
			lines.push(
				`History: ${history.requestedFrom} to ${history.requestedTo} | Valid points: ${history.validPoints} | Missing points: ${object(history.quality).missingPoints}`,
			);
		if (channel.variants)
			lines.push(`Matching variants: ${channel.totalVariants ?? array(channel.variants).length} entries`);
		if (channel.orderbook)
			lines.push(
				`Bid levels: ${object(channel.orderbook).totalBidLevels ?? array(object(channel.orderbook).bidDepth).length} | Ask levels: ${object(channel.orderbook).totalAskLevels ?? array(object(channel.orderbook).askDepth).length}`,
			);
		if (array(channel.warnings).length)
			lines.push(`Data notes: ${array(channel.warnings).length}; review the structured warnings.`);
	}
	if (data.mode === "online") {
		lines.push(`Online catalog: ${array(data.onlineCandidates).length} results`);
		for (const candidate of array(data.onlineCandidates).map(object)) lines.push(String(candidate.name));
	}
	const candidates = array(data.candidates);
	if (candidates.length) {
		lines.push(
			data.status === "matched" ? "Identity confirmed:" : "Multiple candidates; confirm the complete version:",
		);
		for (const value of candidates) {
			const candidate = object(value);
			lines.push(
				`- ${candidate.nameZh ?? candidate.nameEn ?? candidate.name} (${candidate.marketHashName ?? candidate.name})`,
			);
		}
	}
	if (data.status === "not_found") lines.push("No local match; specify the name or search the online catalog.");
	if (data.comparisons) lines.push(`Compared ${array(data.comparisons).length} items.`);
	if (data.details) lines.push(`Bounded details loaded; limit ${data.limit ?? 50} observations.`);
	if (data.formattedText) lines.push(String(data.formattedText));
	if (!lines.length) lines.push("Complete; structured summary is available to the assistant.");
	return lines.join("\n");
}

export function displayTable(summary: Row): string {
	const channels = array(summary.channels).map(object);
	if (!channels.length) return displayResult(summary);
	const historical = channels.some((channel) => channel.history);
	const rows = [
		historical
			? ["Market", "Currency", "Valid points", "Missing points", "Actual start", "Actual end"]
			: ["Market", "Currency", "Ask", "Bid", "Source time", "Status"],
		...channels.map((channel) => {
			const quote = object(channel.quote);
			const history = object(channel.history);
			return historical
				? [
						marketLabel(channel.market),
						String(channel.currency),
						String(history.validPoints ?? "--"),
						String(object(history.quality).missingPoints ?? "--"),
						String(history.actualFrom ?? "--"),
						String(history.actualTo ?? "--"),
					]
				: [
						marketLabel(channel.market),
						String(channel.currency),
						String(quote.ask ?? "--"),
						String(quote.bid ?? "--"),
						displayTime(channel.sourceTime),
						channel.error
							? "unavailable"
							: object(quote.freshness).status === "stale"
								? "stale"
								: "see data notes",
					];
		}),
	];
	const widths = rows[0].map((_cell, column) => Math.max(...rows.map((row) => visibleWidth(row[column]))));
	return rows
		.map((row) => row.map((cell, column) => cell + " ".repeat(widths[column] - visibleWidth(cell))).join(" \u2502 "))
		.join("\n");
}
