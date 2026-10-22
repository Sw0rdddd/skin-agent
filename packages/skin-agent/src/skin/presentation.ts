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
	if (data.error) return "failed";
	if (data.kind === "portfolio")
		return array(data.groups).some((group) => object(group).status === "partial") ? "partial" : "complete";
	if (data.status === "unavailable") return "unavailable";
	const parts = units(data);
	const failed = parts.filter((part) => part.error).length;
	return failed === parts.length ? "failed" : failed ? "partial" : "complete";
}

export function compactResult(data: Row): string {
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
