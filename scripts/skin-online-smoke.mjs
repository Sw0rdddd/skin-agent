import assert from "node:assert/strict";
import { setupCli } from "../packages/coding-agent/dist/cli/setup.js";
import { MarketService } from "../packages/coding-agent/dist/skin/market.js";
import { loadSettings } from "../packages/coding-agent/dist/skin/settings.js";

setupCli();
const service = new MarketService(loadSettings());
const item = "AK-47 | Redline (Field-Tested)";
const results = [];
for (const query of [
	{ kind: "status" },
	{ kind: "profile", item },
	{ kind: "quotes", item, markets: ["buff", "youpin", "steam"] },
	{ kind: "history", item, markets: ["buff", "youpin", "steam"] },
	{ kind: "history", item, markets: ["youpin"], interval: "hourly", from: new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10), to: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) },
	{ kind: "variants", item: "★ Karambit | Doppler (Factory New)", markets: ["buff", "skinport", "csfloat"], variantKind: "phase", pattern: "Ruby" },
	{ kind: "variants", item: "AK-47 | Case Hardened (Field-Tested)", markets: ["csfloat"], variantKind: "pattern", paintSeed: 661 },
	{ kind: "variants", item: "★ Karambit | Fade (Factory New)", markets: ["csfloat"], variantKind: "fade", paintSeed: 129 },
	{ kind: "orderbook", item },
]) {
	const result = await service.query(query, true);
	const summary = service.summary(result.ref, result.result);
	assert(!JSON.stringify(summary).includes('"points":'));
	for (const channel of result.result.channels) {
		assert(!channel.error, `${query.kind}/${channel.market}: ${channel.error}`);
		if (query.kind === "history") assert(channel.history.validPoints > 0);
		if (query.kind === "variants") assert(channel.variants.length > 0);
		if (query.kind === "orderbook") assert(channel.orderbook.bidDepth.length > 0 && channel.orderbook.askDepth.length > 0);
	}
	const check = { kind: query.kind, item: query.item, fetchedAt: result.result.fetchedAt, channels: result.result.channels.map((channel) => ({ market: channel.market, currency: channel.currency, sourceTime: channel.sourceTime, validPoints: channel.history?.validPoints, variants: channel.variants?.length, hasOrderbook: !!channel.orderbook, error: channel.error })) };
	results.push(check);
	console.log(JSON.stringify(check));
}
assert(service.cache.bytes <= service.settings.cacheMiB * 1024 * 1024);
console.log(JSON.stringify({ verifiedAt: new Date().toISOString(), requests: service.client.budget.requests, cacheBytes: service.cache.bytes, nameCoverage: { bilingual: service.names.report.bilingualCount, englishOnly: service.names.report.englishOnlyCount, packaged: service.names.report.packagedCount }, checks: results.length, note: "No raw responses or full market series were saved." }));
