import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionToolContext } from "../src/core/extensions/types.ts";
import { OpenSkinClient, RequestTimeoutError } from "../src/skin/client.ts";
import { DAY, historyIndicators } from "../src/skin/indicators.ts";
import { MarketService, normalizeQuote } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { compactResult, resultState } from "../src/skin/presentation.ts";
import { checkScanMemory, ScanMemoryError } from "../src/skin/scan-memory.ts";
import { ScreeningService } from "../src/skin/screening.ts";
import { rankCandidates, scanConfig, scanHistory } from "../src/skin/screening-metrics.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { StreamDataMap } from "../src/skin/stream-map.ts";
import { createSkinTools } from "../src/skin/tools.ts";
import { array, object, type Row } from "../src/skin/types.ts";

const NOW = Date.parse("2026-10-22T12:00:00Z");
const TODAY = Math.floor(NOW / DAY) * DAY;
const scanners: ScreeningService[] = [];
afterEach(() => {
	for (const scanner of scanners.splice(0)) scanner.clear();
});
const names = () => new NameIndex([]);
function history(today = TODAY, days = 91) {
	return Array.from({ length: days }, (_, i) => ({
		timestamp: new Date(today - (days - i) * DAY).toISOString(),
		price: 100 + i,
		volume: 10 + i,
		volume_24h: 999999,
	}));
}
function quote(now = NOW, overrides: Row = {}): Row {
	return {
		native_currency: { code: "CNY", ask: 101, bid: 100 },
		ask: 14,
		bid: 13.9,
		ask_volume: 20,
		bid_volume: 10,
		currency: "USD",
		updated_at: new Date(now).toISOString(),
		...overrides,
	};
}
function fixture(
	options: {
		count?: number;
		settings?: Row;
		modifyQuote?: (item: string, raw: Row) => Row;
		historyResponse?: (items: string[], call: number) => Response | Promise<Response>;
	} = {},
) {
	const clock = { now: NOW };
	const items = Array.from({ length: options.count ?? 3 }, (_, i) => `Item ${String(i).padStart(5, "0")}`);
	const calls: { route: string; body: Row }[] = [];
	let historyCalls = 0;
	const settings = parseSettings({
		scanQuoteSource: "full_snapshot",
		requestIntervalMs: 0,
		maxRetries: 0,
		scanBatchSize: 1,
		scanConcurrency: 1,
		...options.settings,
	});
	const client = new OpenSkinClient(settings, async (url, init) => {
		const route = new URL(String(url)).pathname;
		const body = init?.body ? object(JSON.parse(String(init.body))) : {};
		calls.push({ route, body });
		if (route === "/v1/items") {
			const page = Number(new URL(String(url)).searchParams.get("page"));
			return new Response(
				JSON.stringify({
					total: items.length,
					page,
					data: items.slice((page - 1) * 500, page * 500).map((name) => ({ name })),
				}),
			);
		}
		if (route === "/v1/history/batch") {
			historyCalls++;
			const requested = array(body.items).map(String);
			return (
				options.historyResponse?.(requested, historyCalls) ??
				new Response(
					JSON.stringify({
						marketplace: body.marketplace,
						interval: "daily",
						data: Object.fromEntries(requested.map((item) => [item, history()])),
					}),
				)
			);
		}
		const selected = route.endsWith("/batch") ? array(body.items).map(String) : items;
		return new Response(
			JSON.stringify({
				count: selected.length,
				data: Object.fromEntries(
					selected.map((item) => [
						item,
						{
							buff: options.modifyQuote?.(item, quote()) ?? quote(),
							steam: {
								ask: 101,
								bid: 100,
								currency: "USD",
								updated_at: new Date(NOW).toISOString(),
								sell_order_count: 10,
								buy_order_count: 10,
							},
						},
					]),
				),
			}),
		);
	});
	const scanner = new ScreeningService(client, settings, names(), () => clock.now);
	scanners.push(scanner);
	return {
		clock,
		items,
		calls,
		settings,
		client,
		scanner,
	};
}

describe("quote quality and tool boundaries", () => {
	it("separates successful retrieval, missing observations and basic eligibility", () => {
		const settings = parseSettings({});
		const missing = normalizeQuote("buff", {}, new Date(NOW).toISOString(), settings);
		expect(missing).toMatchObject({
			requestStatus: "success",
			dataQuality: { status: "unavailable" },
			decisionUsable: false,
		});
		expect(resultState({ channels: [missing] })).toBe("partial");
		for (const raw of [
			quote(NOW - 61 * 60000),
			quote(NOW, { updated_at: null }),
			quote(NOW + 6 * 60000),
			quote(NOW, { native_currency: { code: "CNY", ask: 99, bid: 100 } }),
			quote(NOW, { currency: "EUR", native_currency: null }),
		]) {
			expect(normalizeQuote("buff", raw, new Date(NOW).toISOString(), settings)).toMatchObject({
				requestStatus: "success",
				decisionUsable: false,
			});
		}
	});
	it("recomputes cached quote eligibility instead of preserving the old flag", async () => {
		const f = fixture();
		const market = new MarketService(f.settings, f.client, names());
		const cached = {
			query: { kind: "quotes" as const, item: "Item", markets: ["buff" as const] },
			fetchedAt: new Date(NOW).toISOString(),
			channels: [normalizeQuote("buff", quote(), new Date(NOW).toISOString(), f.settings)],
		};
		const time = vi.spyOn(Date, "now").mockReturnValue(NOW);
		try {
			expect(object(array(market.summary("ref", cached).channels)[0]).decisionUsable).toBe(true);
			time.mockReturnValue(NOW + 61 * 60000);
			expect(object(array(market.summary("ref", cached).channels)[0])).toMatchObject({
				decisionUsable: false,
				reasonCodes: ["quote_stale"],
			});
		} finally {
			time.mockRestore();
		}
	});
	it("keeps local identity parsing deterministic and online mode explicit", async () => {
		const f = fixture();
		const tool = createSkinTools(new MarketService(f.settings, f.client, names())).find(
			(tool) => tool.name === "search_items",
		)!;
		await tool.execute("local", { queryText: "unknown" }, undefined, undefined, {} as ExtensionToolContext);
		expect(f.calls).toHaveLength(0);
		const tools = createSkinTools(new MarketService(f.settings, f.client, names())).map((tool) => tool.name);
		expect(tools).not.toContain("translate_item_name");
		expect(tools).not.toContain("render_result");
		expect(tools).toEqual(
			expect.arrayContaining(["get_bulk_quotes", "scan_market", "get_price_history", "analyze_portfolio"]),
		);
	});
	it("derives variant currencies from normalized data, including mixed and empty sets", async () => {
		const item = "AK-47 | Redline (Field-Tested)";
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
		const index = new NameIndex([
			{ id: "A", nameEn: item, marketHashName: item, type: "weapon", stattrak: false, souvenir: false },
		]);
		for (const [phases, currency] of [
			[[quote()], "CNY"],
			[[quote(NOW, { native_currency: null })], "USD"],
			[[quote(), quote(NOW, { native_currency: null })], null],
			[[], null],
		] as const) {
			const client = new OpenSkinClient(settings, async () => new Response(JSON.stringify({ phases })));
			const service = new MarketService(settings, client, index);
			const { result } = await service.query({ kind: "variants", item, markets: ["buff"], variantKind: "phase" });
			expect(result.channels[0].currency).toBe(currency);
			expect(service.summary("variant", result).decisionUsable).toBe(false);
		}
	});
});

describe("complete UTC-day screening metrics", () => {
	it("matches the single-item volatility and drawdown definitions without computing unused indicators", () => {
		const points = history().map((p, i) => ({
			...p,
			price: i % 19 === 0 ? null : 100 + Math.sin(i) * 35,
			volume24h: null,
		}));
		const metrics = scanHistory(points, TODAY, scanConfig(), "buff");
		for (const window of metrics.windows) {
			const reference = historyIndicators(points, window.from, window.to, "daily");
			expect(window.validDays).toBe(reference.quality.validPoints);
			expect(window.longestGapDays).toBe(reference.quality.longestGapBuckets);
			expect(window.returnSamples).toBe(object(reference.indicators.volatility).samples);
			expect(window.volatilityPercent).toBeCloseTo(Number(object(reference.indicators.volatility).percent), 10);
			expect(window.maxDrawdownPercent).toBeCloseTo(Number(object(reference.indicators.maxDrawdown).percent), 9);
		}
	});
	it("uses a pre-window baseline and integer coverage counts", () => {
		const config = scanConfig();
		const result = scanHistory(history(), TODAY, config, "buff");
		expect(result.reasonCodes).toEqual([]);
		expect(result.windows.map((w) => w.requiredDays)).toEqual([7, 29, 86]);
		expect(result.windows[0]).toMatchObject({
			from: "2026-10-15",
			to: "2026-10-21",
			baselineDate: "2026-10-14",
			validDays: 7,
			returnSamples: 6,
		});
		expect(result.windows[0].changePercent).toBeCloseTo((190 / 183 - 1) * 100, 9);
		const noBaseline = history().filter((point) => point.timestamp.slice(0, 10) !== "2026-10-14");
		expect(scanHistory(noBaseline, TODAY, config, "buff").reasonCodes).toContain("history_baseline_missing");
		const gap = history().filter((point) => point.timestamp.slice(0, 10) !== "2026-10-18");
		const gapped = scanHistory(gap, TODAY, config, "buff");
		expect(gapped.reasonCodes).toContain("history_coverage_insufficient");
		expect(gapped.windows[0]).toMatchObject({ validDays: 6, returnSamples: 4 });
	});
	it("handles leap days, duplicate buckets, conflicting values and latest-day absence", () => {
		const today = Date.parse("2024-03-02T00:00:00Z");
		const points = history(today);
		expect(scanHistory([...points, points[1]], today, scanConfig(), "buff").reasonCodes).toEqual([]);
		expect(
			scanHistory([...points, { ...points.at(-1)!, price: 1 }], today, scanConfig(), "buff").reasonCodes,
		).toEqual(expect.arrayContaining(["history_bucket_conflict", "history_latest_missing"]));
		expect(scanHistory(points, today, scanConfig(), "buff").windows[0].to).toBe("2024-03-01");
	});
	it("resets drawdown at gaps and never sums rolling or domestic volume", () => {
		const prices = history();
		prices[84].price = 1000;
		prices[85].price = 0;
		for (let i = 86; i < prices.length; i++) prices[i].price = 100;
		const metrics = scanHistory(prices, TODAY, scanConfig({ filters: { minCoverage: 0.8 } }), "buff");
		expect(metrics.windows[0].maxDrawdownPercent).toBe(0);
		expect(metrics.steamDailyVolumeMedian).toBeNull();
		const steam = scanHistory(history(), TODAY, scanConfig(), "steam");
		expect(steam.steamDailyVolumeMedian).toBe(97);
	});
	it("ranks reproducibly with explicit contributions, stable ties and configurable weights", () => {
		const config = scanConfig();
		const metrics = scanHistory(history(), TODAY, config, "buff");
		const rows = ["B", "A", "C"].map((item) => ({ item, metrics, spreadPercent: 1, liquidity: 2 }));
		const ranked = rankCandidates(rows, config.weights);
		expect(ranked.map((row) => row.item)).toEqual(["A", "B", "C"]);
		expect(rankCandidates([...rows].reverse(), config.weights)).toEqual(ranked);
		expect(ranked[0].researchScore).toBeCloseTo(Object.values(ranked[0].contributions).reduce((a, b) => a + b));
		expect(() => scanConfig({ weights: { trend: 0, drawdown: 0, volatility: 0, spread: 0, liquidity: 0 } })).toThrow(
			"positive",
		);
		expect(() => scanConfig({ windows: [30, 7, 90] })).toThrow("increasing");
	});
});

describe("bounded bulk quotes and resumable scans", () => {
	it("rejects duplicate catalog identities instead of reporting a complete universe", async () => {
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
		const client = new OpenSkinClient(
			settings,
			async () => new Response(JSON.stringify({ total: 2, page: 1, data: [{ name: "A" }, { name: "A" }] })),
		);
		const scanner = new ScreeningService(client, settings, names(), () => NOW);
		scanners.push(scanner);
		expect(await scanner.scan({})).toMatchObject({
			status: "failed",
			rankingFinal: false,
			universeCount: 0,
			failureMessage: "Invalid or duplicated catalog identity",
		});
	});
	it("scans the complete paginated catalog through bounded quote batches without the all endpoint", async () => {
		const f = fixture({
			count: 1001,
			settings: { scanQuoteSource: "catalog_batches", scanConcurrency: 3, scanBatchSize: 500 },
		});
		const updates: Row[] = [];
		const result = await f.scanner.scan({}, undefined, (update) => updates.push(update));
		expect(result).toMatchObject({
			status: "completed",
			universeCount: 1001,
			completedItems: 1001,
			quoteAcquisition: "catalog_batches",
		});
		expect(f.calls.filter((call) => call.route === "/v1/prices/all")).toHaveLength(0);
		expect(f.calls.filter((call) => call.route === "/v1/items")).toHaveLength(3);
		expect(
			f.calls
				.filter((call) => call.route === "/v1/prices/batch")
				.map((call) => array(call.body.items).length)
				.sort((a, b) => a - b),
		).toEqual([1, 500, 500]);
		expect(updates.some((update) => update.phase === "quotes" && update.quotedItems === 1001)).toBe(true);
	});
	it("uses a separate full-snapshot timeout and exposes request timeouts in scan output", async () => {
		const settings = parseSettings({ timeoutMs: 100, bulkTimeoutMs: 1000, requestIntervalMs: 0, maxRetries: 0 });
		const client = new OpenSkinClient(settings, async (_url, init) => {
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(resolve, 200);
				init?.signal?.addEventListener(
					"abort",
					() => {
						clearTimeout(timer);
						reject(init.signal?.reason);
					},
					{ once: true },
				);
			});
			return new Response(JSON.stringify({ count: 0, data: {} }));
		});
		await expect(client.streamPrices(() => {})).resolves.toMatchObject({ count: 0 });
		await expect(client.request("/v1/prices", { item: "A" })).rejects.toBeInstanceOf(RequestTimeoutError);
		const failed = new OpenSkinClient(settings, async () => {
			throw new RequestTimeoutError("OpenSkin request timed out after 90000ms (/v1/prices/all)");
		});
		const scanner = new ScreeningService(failed, settings, names(), () => NOW);
		scanners.push(scanner);
		const result = await scanner.scan({});
		expect(result).toMatchObject({
			status: "failed",
			reasonCodes: ["request_timeout"],
			failureMessage: expect.stringContaining("90000ms"),
			rankingFinal: false,
		});
		expect(compactResult(result)).toContain("Reason: request_timeout");
		expect(compactResult(result)).toContain("90000ms");
		expect(compactResult(result)).not.toContain("Provisional subset");
	});
	it("streams fragmented JSON without changing escaped or Unicode identities", () => {
		const items: Row = { '★ Name "{\\}': { buff: quote(), nested: [null, true, "},"] }, B: {} };
		const received: Row = {};
		const parser = new StreamDataMap((name, value) => {
			received[name] = value;
		});
		for (const char of JSON.stringify({ count: 2, data: items, timestamp: "test" })) parser.push(char);
		expect(parser.end()).toMatchObject({ count: 2 });
		expect(received).toEqual(items);
		for (const invalid of [
			'{"count":0,"data":{},}',
			'{"count":1,"data":{"A":{},}}',
			'{"count":1,"data":{"A":{},"A":{}}}',
			'{"count":1,"data":{"A":{}}',
			'{"count":2,"data":{"A":{}}}',
			'{"count":0,"data":{}} trailing',
		]) {
			expect(() => {
				const p = new StreamDataMap(() => {});
				p.push(invalid);
				p.end();
			}).toThrow();
		}
	});
	it("keeps fixed session-local files and replaces old references without retaining market arrays", async () => {
		const directory = mkdtempSync(join(tmpdir(), "skin-scan-files-"));
		const f = fixture({ settings: { scanBatchSize: 500 } });
		f.scanner.configureSession(directory, "fixture-session");
		const first = await f.scanner.scan({});
		const before = readdirSync(directory).sort();
		expect(before).toHaveLength(3);
		expect(before.every((name) => name.startsWith(".skin-market-"))).toBe(true);
		for (let i = 0; i < 3; i++) await f.scanner.scan({});
		expect(readdirSync(directory).sort()).toEqual(before);
		expect(before.reduce((sum, name) => sum + statSync(join(directory, name)).size, 0)).toBeLessThan(100000);
		expect(f.scanner.cacheBytes).toBeLessThan(16000);
		expect(await f.scanner.scan({ scanRef: String(first.scanRef), resume: true })).toMatchObject({
			status: "failed",
			reasonCodes: ["scan_reference_evicted"],
		});
		f.scanner.clear();
		expect(readdirSync(directory)).toEqual([]);
	});
	it("runs bounded parallel history batches with the same ranking as sequential execution", async () => {
		let active = 0,
			peak = 0;
		const parallel = fixture({
			count: 12,
			settings: { scanBatchSize: 2, scanConcurrency: 3 },
			historyResponse: async (items) => {
				active++;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 10));
				active--;
				return new Response(JSON.stringify({ data: Object.fromEntries(items.map((item) => [item, history()])) }));
			},
		});
		const sequential = fixture({ count: 12, settings: { scanBatchSize: 2, scanConcurrency: 1 } });
		const actual = await parallel.scanner.scan({});
		const expected = await sequential.scanner.scan({});
		expect(peak).toBe(3);
		expect(actual).toMatchObject({ status: "completed", completedItems: 12 });
		expect(actual.candidates).toEqual(expected.candidates);
	});
	it("scans 38,043 fixture items within a 1 MiB resident metadata budget using 77 history batches", async () => {
		const f = fixture({ count: 38043, settings: { scanCacheMiB: 1, scanBatchSize: 500, scanConcurrency: 3 } });
		const result = await f.scanner.scan({ limit: 2 });
		expect(result).toMatchObject({
			status: "completed",
			rankingFinal: true,
			universeCount: 38043,
			completedItems: 38043,
			candidateCount: 38043,
		});
		expect(f.calls.filter((call) => call.route.includes("history"))).toHaveLength(77);
		expect(f.scanner.cacheBytes).toBeLessThan(16000);
		expect(array(result.candidates)).toHaveLength(2);
	}, 120000);
	it("paginates compact snapshots and rechecks source freshness on access", async () => {
		const f = fixture();
		const page = await f.scanner.bulk({ limit: 1 });
		expect(page).toMatchObject({ total: 3, hasMore: true, items: [{ item: f.items[0] }] });
		f.clock.now += 61 * 60000;
		expect(await f.scanner.bulk({ snapshotRef: String(page.snapshotRef), offset: 1 })).toMatchObject({
			status: "expired",
		});
		const long = fixture({ settings: { staleMinutes: { buff: 1 } } });
		const first = await long.scanner.bulk({ items: long.items });
		long.clock.now += 2 * 60000;
		const second = await long.scanner.bulk({ snapshotRef: String(first.snapshotRef) });
		expect(object(array(object(array(second.items)[0]).channels)[0]).decisionUsable).toBe(false);
		expect(long.calls).toHaveLength(1);
	});
	it("uses real bulk requests, filters first, and never sends the universe into context", async () => {
		const f = fixture({ count: 501, settings: { scanBatchSize: 100 } });
		const result = await f.scanner.scan({ limit: 2 });
		expect(result).toMatchObject({
			status: "completed",
			rankingFinal: true,
			universeCount: 501,
			completedItems: 501,
			candidateCount: 501,
		});
		expect(array(result.candidates)).toHaveLength(2);
		expect(f.calls.filter((call) => call.route === "/v1/prices/all")).toHaveLength(1);
		expect(
			f.calls.filter((call) => call.route === "/v1/history/batch").map((call) => array(call.body.items).length),
		).toEqual([100, 100, 100, 100, 100, 1]);
		expect(JSON.stringify(result).length).toBeLessThan(12000);
	});
	it("chunks explicit quote requests and reports missing items rather than dropping identities", async () => {
		const f = fixture({ count: 501 });
		expect(await f.scanner.bulk({ items: f.items, limit: 1 })).toMatchObject({
			total: 501,
			items: [{ channels: [{ fetchedAt: new Date(NOW).toISOString() }] }],
		});
		expect(f.calls.map((call) => array(call.body.items).length)).toEqual([500, 1]);
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
		const client = new OpenSkinClient(
			settings,
			async () => new Response(JSON.stringify({ count: 2, data: { A: { buff: quote() } } })),
		);
		const scanner = new ScreeningService(client, settings, names(), () => NOW);
		await expect(scanner.bulk({})).rejects.toThrow("declared count");
		const result = await scanner.bulk({ items: ["A", "B"] });
		expect(result.total).toBe(2);
		expect(object(array(object(array(result.items)[1]).channels)[0])).toMatchObject({
			item: "B",
			decisionUsable: false,
			reasonCodes: expect.arrayContaining(["quote_missing"]),
		});
	});
	it("expires at the UTC boundary and rechecks eligibility after historical requests", async () => {
		const f = fixture({
			historyResponse: (items) => {
				f.clock.now += 21 * 60000;
				return new Response(JSON.stringify({ data: { [items[0]]: history() } }));
			},
			settings: { scanSnapshotTtlSeconds: 3600 },
		});
		const result = await f.scanner.scan({});
		expect(result).toMatchObject({ status: "expired", rankingFinal: false, candidates: [] });
		const boundary = fixture();
		boundary.clock.now = TODAY + DAY - 1000;
		const checkpoint = await boundary.scanner.scan({});
		expect(checkpoint.expiresAt).toBe(new Date(TODAY + DAY).toISOString());
		boundary.clock.now += 1000;
		expect(await boundary.scanner.scan({ scanRef: String(checkpoint.scanRef), resume: true })).toMatchObject({
			status: "expired",
			resumable: false,
		});
	});
	it("separates zero orders from missing evidence and allows a zero minimum", async () => {
		const f = fixture({
			modifyQuote: (item, raw) =>
				item === "Item 00000"
					? { ...raw, ask_volume: 0, bid_volume: 0 }
					: item === "Item 00001"
						? { ...raw, ask_volume: null }
						: raw,
		});
		const result = await f.scanner.scan({});
		expect(result.exclusions).toMatchObject({ illiquid: 1, liquidity_evidence_missing: 1 });
		expect(result.plannedItems).toBe(1);
		const relaxed = await f.scanner.scan({ filters: { minSellOrders: 0, minBuyOrders: 0 } });
		expect(relaxed.plannedItems).toBe(2);
		expect(array(relaxed.candidates).map((v) => object(v).item)).toContain("Item 00000");
	});
	it("resumes only missing history, retains successes and distinguishes an empty series", async () => {
		const f = fixture({
			historyResponse: (items, call) =>
				new Response(JSON.stringify({ data: call === 2 ? {} : { [items[0]]: call === 3 ? [] : history() } })),
		});
		const first = await f.scanner.scan({});
		expect(first).toMatchObject({
			status: "partial",
			completedItems: 2,
			pendingItems: 1,
			rankingFinal: false,
			resumable: true,
		});
		const before = f.calls.length;
		expect(await f.scanner.scan({ scanRef: String(first.scanRef) })).toMatchObject({ status: "partial" });
		expect(f.calls).toHaveLength(before);
		const resumed = await f.scanner.scan({ scanRef: String(first.scanRef), resume: true });
		expect(resumed).toMatchObject({ status: "completed", completedItems: 3, rankingFinal: true });
		expect(f.calls.slice(before).map((call) => call.body.items)).toEqual([[f.items[1]]]);
	});
	it("preserves a cancelled checkpoint and does not re-request completed work", async () => {
		const f = fixture();
		const controller = new AbortController();
		const first = await f.scanner.scan({}, controller.signal, (progress) => {
			if (progress.completedItems === 1) controller.abort();
		});
		expect(first).toMatchObject({ status: "cancelled", completedItems: 1, resumable: true, rankingFinal: false });
		const before = f.calls.length;
		const last = await f.scanner.scan({ scanRef: String(first.scanRef), resume: true });
		expect(last.status).toBe("completed");
		expect(f.calls.slice(before).map((call) => call.body.items)).toEqual([[f.items[1]], [f.items[2]]]);
	});
	it("retains completed batches on step timeout and avoids duplicate concurrent resumes", async () => {
		const settings = parseSettings({
			requestIntervalMs: 0,
			maxRetries: 0,
			scanQuoteSource: "full_snapshot",
			scanBatchSize: 1,
			scanStepTimeoutMs: 100,
		});
		let historyCalls = 0;
		let stalled = true;
		let ref = "";
		let concurrent: Promise<Row> | undefined;
		const client = new OpenSkinClient(settings, async (url, init) => {
			if (!String(url).includes("history"))
				return new Response(JSON.stringify({ count: 2, data: { A: { buff: quote() }, B: { buff: quote() } } }));
			historyCalls++;
			if (historyCalls === 2 && stalled) {
				concurrent = scanner.scan({ scanRef: ref, resume: true });
				await new Promise<void>((_resolve, reject) =>
					init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
				);
			}
			const item = String(array(object(JSON.parse(String(init?.body))).items)[0]);
			return new Response(JSON.stringify({ data: { [item]: history() } }));
		});
		const scanner = new ScreeningService(client, settings, names(), () => NOW);
		const first = await scanner.scan({}, undefined, (progress) => {
			ref = String(progress.scanRef);
		});
		expect(first).toMatchObject({
			status: "partial",
			completedItems: 1,
			pendingItems: 1,
			reasonCodes: ["step_timeout"],
			resumable: true,
		});
		expect(await concurrent).toMatchObject({ status: "running", rankingFinal: false });
		stalled = false;
		expect(await scanner.scan({ scanRef: ref, resume: true })).toMatchObject({
			status: "completed",
			completedItems: 2,
		});
		expect(historyCalls).toBe(3);
	});
	it("retains rate-limited work and never calls it a final ranking", async () => {
		const f = fixture({
			historyResponse: (items, call) =>
				call === 2
					? new Response("{}", { status: 429, headers: { "retry-after": "0" } })
					: new Response(JSON.stringify({ data: { [items[0]]: history() } })),
		});
		const first = await f.scanner.scan({});
		expect(first).toMatchObject({
			status: "partial",
			completedItems: 1,
			reasonCodes: ["provider_rate_limited"],
			rankingFinal: false,
		});
		f.client.budget.reset();
		expect(await f.scanner.scan({ scanRef: String(first.scanRef), resume: true })).toMatchObject({
			status: "completed",
		});
	});
	it("rejects expired, changed and restarted references rather than silently restarting", async () => {
		const f = fixture({ settings: { scanSnapshotTtlSeconds: 1 } });
		const first = await f.scanner.scan({});
		await expect(
			f.scanner.scan({ scanRef: String(first.scanRef), resume: true, filters: { minBuyOrders: 0 } }),
		).rejects.toThrow("freezes");
		const count = f.calls.length;
		f.clock.now += 1001;
		expect(await f.scanner.scan({ scanRef: String(first.scanRef), resume: true })).toMatchObject({
			status: "expired",
			resumable: false,
		});
		expect(f.calls).toHaveLength(count);
		f.scanner.clear();
		expect(await f.scanner.scan({ scanRef: String(first.scanRef), resume: true })).toMatchObject({
			status: "failed",
			resumable: false,
		});
	});
	it("reports cache/RSS/decoded-size failures instead of silently truncating", async () => {
		const f = fixture({ count: 12000, settings: { scanDiskMiB: 1, scanBatchSize: 500 } });
		const result = await f.scanner.scan({});
		expect(result).toMatchObject({ status: "failed", reasonCodes: ["disk_budget_exceeded"], rankingFinal: false });
		expect(f.calls.filter((call) => call.route.includes("history"))).toHaveLength(0);
		const memory = vi
			.spyOn(process, "memoryUsage")
			.mockReturnValue({ rss: 900 * 1048576, heapTotal: 1, heapUsed: 1, external: 1, arrayBuffers: 1 });
		try {
			expect(() => checkScanMemory(f.settings)).toThrow(ScanMemoryError);
		} finally {
			memory.mockRestore();
		}
		const small = parseSettings({ requestIntervalMs: 0, bulkResponseMiB: 1 });
		const client = new OpenSkinClient(small, async () => new Response(" ".repeat(1048577)));
		await expect(client.request("/v1/prices/all")).rejects.toThrow("memory processing limit");
	});
});
