import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionToolContext } from "../src/core/extensions/types.ts";
import { OpenSkinClient, RequestTimeoutError } from "../src/skin/client.ts";
import { DataHarness } from "../src/skin/data-harness.ts";
import { DataStore } from "../src/skin/data-store.ts";
import type { DeepSeekCredentials } from "../src/skin/deepseek-auth.ts";
import { DAY } from "../src/skin/indicators.ts";
import { MarketService, normalizeQuote } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { scanConfig, scanHistory } from "../src/skin/screening-metrics.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { createSkinTools } from "../src/skin/tools.ts";
import { array, object, type Row } from "../src/skin/types.ts";
import { DeepSeekWeb } from "../src/skin/web.ts";

const directories: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	for (const path of directories.splice(0)) {
		if (dirname(resolve(path)) !== resolve(tmpdir()) || !path.includes("skin-data-test-"))
			throw new Error("Unsafe test cleanup");
		for (const entry of readdirSync(path, { withFileTypes: true })) {
			if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("Unexpected test file");
			unlinkSync(join(path, entry.name));
		}
		rmdirSync(path);
	}
});
function fixture(options: Row = {}) {
	const directory = mkdtempSync(join(tmpdir(), "skin-data-test-"));
	directories.push(directory);
	const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0, ...options });
	const clock = { now: Date.now() };
	const store = new DataStore(directory, settings),
		harness = new DataHarness(store, settings, () => clock.now);
	return {
		directory,
		settings,
		clock,
		store,
		harness,
		restart: () => new DataHarness(new DataStore(directory, settings), settings, () => clock.now),
	};
}
const quote = (now: number, ask = 101) => ({
	native_currency: { code: "CNY", ask, bid: 100 },
	ask: 14,
	bid: 13,
	ask_volume: 10,
	bid_volume: 20,
	updated_at: new Date(now).toISOString(),
});
const item = "AK-47 | Redline (Field-Tested)";
const index = () =>
	new NameIndex([{ id: "A", nameEn: item, marketHashName: item, type: "weapon", stattrak: false, souvenir: false }]);
const points = (from: string, to: string) =>
	Array.from({ length: (Date.parse(to) - Date.parse(from)) / DAY + 1 }, (_, i) => ({
		timestamp: new Date(Date.parse(from) + i * DAY).toISOString(),
		price: 100 + i,
		volume: 10,
		volume_24h: 1000,
	}));

describe("persistent local-first observations", () => {
	it("never labels stale quote refresh failures as a completed market ranking", async () => {
		const f = fixture();
		await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: quote(f.clock.now) } }),
			undefined,
			false,
			["buff"],
		);
		f.clock.now += 301000;
		const service = new MarketService(
			f.settings,
			new OpenSkinClient(
				f.settings,
				async () => {
					throw new RequestTimeoutError("unavailable");
				},
				f.harness,
			),
			index(),
		);
		try {
			expect(await service.screening.scan({ items: [item] })).toMatchObject({
				status: "partial",
				rankingFinal: false,
				pendingQuoteItems: 1,
				reasonCodes: ["quote_refresh_incomplete"],
				candidates: [],
			});
		} finally {
			service.resetSession();
		}
	});
	it("reuses web search evidence only when it satisfies the requested result count", async () => {
		const f = fixture();
		let calls = 0;
		const fetcher: typeof fetch = async (_url, init) => {
			calls++;
			const count = Number(object(JSON.parse(String(init?.body))).count);
			return new Response(
				JSON.stringify({
					results: Array.from({ length: count }, (_, i) => ({
						title: `CS2 ${i}`,
						url: `https://example.com/${i}`,
						snippet: "Update",
					})),
				}),
			);
		};
		const credentials = { getApiKey: async () => "fake-web-key" } as unknown as DeepSeekCredentials;
		const web = new DeepSeekWeb(new OpenSkinClient(f.settings, fetcher, f.harness), f.settings, credentials);
		await web.search({ query: "CS2 update", count: 1 });
		await web.search({ query: "CS2 update", count: 3 });
		const reopened = new DeepSeekWeb(new OpenSkinClient(f.settings, fetcher, f.restart()), f.settings, credentials);
		expect(array((await reopened.search({ query: "CS2 update", count: 2 })).results)).toHaveLength(2);
		expect(calls).toBe(2);
	});
	it("shares catalog, profile, variants, depth and feed health with independent freshness rules", async () => {
		const f = fixture();
		const calls: string[] = [];
		const remote = async (route: string, params: Row) => {
			calls.push(route);
			if (route === "/v1/items") return { total: 1, page: params.page, data: [{ name: item, type: "weapon" }] };
			if (route.includes("phases")) return { phases: [{ ...quote(f.clock.now), pattern: "Phase 1" }] };
			if (route.includes("orderbook"))
				return { ...quote(f.clock.now), bid_depth: [{ price: 100, quantity: 2 }], ask_depth: [] };
			return { status: "ok", sources: {} };
		};
		await f.harness.catalog((page) => f.harness.request("/v1/items", { page, limit: 500 }, remote));
		const next = f.restart();
		await next.catalog(() => {
			throw new Error("Catalog should be local");
		});
		expect(await next.profile(item)).toMatchObject({ name: item });
		await next.request("/v1/items", { search: "Redline", page: 1, limit: 12 }, remote);
		for (const route of ["/v1/prices/buff/phases", "/v1/steam/orderbook", "/health"]) {
			await next.request(route, { item }, remote);
			await f.restart().request(route, { item }, remote);
		}
		expect(calls).toEqual(["/v1/items", "/v1/prices/buff/phases", "/v1/steam/orderbook", "/health"]);
		f.clock.now += 16000;
		await next.request("/health", { item }, remote);
		expect(calls.at(-1)).toBe("/health");
	});
	it("continues an interrupted scan after restart without refetching completed quote or history work", async () => {
		const f = fixture({ scanConcurrency: 1, scanBatchSize: 4 });
		const names = Array.from({ length: 12 }, (_, i) => `Item ${i}`);
		const calls: { route: string; params: Row }[] = [];
		const fetcher: typeof fetch = async (url, init) => {
			const route = new URL(String(url)).pathname;
			const params = init?.body
				? object(JSON.parse(String(init.body)))
				: Object.fromEntries(new URL(String(url)).searchParams);
			calls.push({ route, params });
			if (route === "/v1/items")
				return new Response(
					JSON.stringify({ total: names.length, page: 1, data: names.map((name) => ({ name })) }),
				);
			const selected = array(params.items).map(String);
			return new Response(
				JSON.stringify(
					route.includes("history")
						? {
								marketplace: "buff",
								interval: "daily",
								data: Object.fromEntries(
									selected.map((name) => [name, points(String(params.from), String(params.to))]),
								),
							}
						: {
								count: selected.length,
								data: Object.fromEntries(selected.map((name) => [name, { buff: quote(f.clock.now) }])),
							},
				),
			);
		};
		const service = new MarketService(
			f.settings,
			new OpenSkinClient(f.settings, fetcher, f.harness),
			new NameIndex([]),
		);
		const cancel = new AbortController();
		const first = await service.screening.scan({}, cancel.signal, (p) => {
			if (p.completedItems === 4) cancel.abort();
		});
		expect(first).toMatchObject({ status: "cancelled", completedItems: 4, rankingFinal: false });
		service.resetSession();
		const before = calls.length;
		const reopened = new MarketService(
			f.settings,
			new OpenSkinClient(f.settings, fetcher, f.restart()),
			new NameIndex([]),
		);
		try {
			const tool = createSkinTools(reopened).find((tool) => tool.name === "scan_market")!;
			const result = await tool.execute("scan", {}, undefined, undefined, {} as ExtensionToolContext);
			const content = object(JSON.parse(String(result.content[0].type === "text" ? result.content[0].text : "{}")));
			expect(content).toMatchObject({
				status: "completed",
				universeCount: 12,
				completedItems: 12,
				rankingFinal: true,
			});
			expect(content).not.toHaveProperty("scanRef");
			expect(content).not.toHaveProperty("resumable");
			expect(content).not.toHaveProperty("retryAfter");
			expect(calls.slice(before).map((call) => call.route)).toEqual(["/v1/history/batch", "/v1/history/batch"]);
		} finally {
			reopened.resetSession();
		}
	});
	it("keeps successful quote batches when a later identity is missing", async () => {
		const f = fixture();
		const query = { items: ["A", "B"] };
		await expect(
			f.harness.request(
				"/v1/prices/batch",
				query,
				async () => ({ data: { A: { buff: quote(f.clock.now) } } }),
				undefined,
				false,
				["buff"],
			),
		).rejects.toThrow("omitted");
		const remote = vi.fn(async (_route: string, _params: Row) => ({ data: { B: { buff: quote(f.clock.now) } } }));
		await f.restart().request("/v1/prices/batch", query, remote, undefined, false, ["buff"]);
		expect(remote.mock.calls[0][1]).toMatchObject({ items: ["B"] });
	});
	it("retains domestic old history and returns older Steam queries without retaining them", async () => {
		const f = fixture();
		f.clock.now = Date.parse("2026-10-22T12:00:00Z");
		for (const marketplace of ["steam", "buff", "youpin"]) {
			const value = await f.harness.request(
				"/v1/history",
				{ item, marketplace, interval: "daily", from: "2024-01-01", to: "2024-01-03" },
				async () => ({ data: points("2024-01-01", "2024-01-03") }),
			);
			expect(array(value.data)).toHaveLength(3);
			expect(array(f.store.get(`history-${marketplace}-daily-2024`, item)?.points)).toHaveLength(
				marketplace === "steam" ? 0 : 3,
			);
		}
	});
	it("quarantines conflicting UTC history buckets consistently across local reuse", async () => {
		const f = fixture();
		const raw = points("2026-01-01", "2026-01-08");
		raw.push({ ...raw[3], price: 999 });
		await f.harness.request(
			"/v1/history",
			{ item, marketplace: "buff", interval: "daily", from: "2026-01-01", to: "2026-01-08" },
			async () => ({ data: raw }),
		);
		const remote = vi.fn(async () => ({}));
		const value = await f
			.restart()
			.request(
				"/v1/history",
				{ item, marketplace: "buff", interval: "daily", from: "2026-01-01", to: "2026-01-08" },
				remote,
			);
		expect(remote).not.toHaveBeenCalled();
		expect(
			array(value.data)
				.map(object)
				.find((p) => String(p.timestamp).startsWith("2026-01-04")),
		).toMatchObject({ price: null, conflict: true });
		expect(scanHistory(value.data, Date.parse("2026-01-09"), scanConfig(), "buff").reasonCodes).toContain(
			"history_bucket_conflict",
		);
	});
	it("returns fresh API evidence even if the persistence write fails", async () => {
		const f = fixture();
		await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: quote(f.clock.now) } }),
			undefined,
			false,
			["buff"],
		);
		f.clock.now += 301000;
		vi.spyOn(f.store, "update").mockResolvedValue(false);
		const result = await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: quote(f.clock.now, 200) } }),
			undefined,
			false,
			["buff"],
		);
		expect(object(object(object(result.prices).buff).native_currency).ask).toBe(200);
	});
	it("repairs corrupted shards by reacquiring observations", async () => {
		const f = fixture();
		await f.store.put("quotes-current", "A", { value: 1 });
		const path = join(f.directory, readdirSync(f.directory)[0]);
		writeFileSync(path, "invalid gzip", "utf8");
		expect(f.store.get("quotes-current", "A")).toBeUndefined();
		expect(await f.store.put("quotes-current", "A", { value: 2 })).toBe(true);
		expect(new DataStore(f.directory, f.settings).get("quotes-current", "A")).toEqual({ value: 2 });
	});
	it("shares single and batch quotes across restarts and preserves fetch/source times", async () => {
		const f = fixture();
		let requests = 0;
		const remote = vi.fn(async () => {
			requests++;
			return { prices: { buff: quote(f.clock.now) } };
		});
		const first = await f.harness.request("/v1/prices", { item }, remote, undefined, false, ["buff"]);
		const second = await f
			.restart()
			.request("/v1/prices/batch", { items: [item] }, remote, undefined, false, ["buff"]);
		expect(requests).toBe(1);
		expect(object(object(second.data)[item]).buff).toEqual(object(first.prices).buff);
		expect(object(object(first.prices).buff).__fetchedAt).toBe(new Date(f.clock.now).toISOString());
		const service = new MarketService(
			f.settings,
			new OpenSkinClient(
				f.settings,
				async () => {
					throw new Error("Expected local evidence");
				},
				f.restart(),
			),
			index(),
		);
		try {
			expect((await service.query({ kind: "quotes", item, markets: ["buff"] })).result.fetchedAt).toBe(
				new Date(f.clock.now).toISOString(),
			);
		} finally {
			service.resetSession();
		}
		f.clock.now += 301000;
		await f.restart().request("/v1/prices", { item }, remote, undefined, false, ["buff"]);
		expect(requests).toBe(2);
	});
	it("fetches only missing identities and protects newer observations from older responses", async () => {
		const f = fixture();
		await f.harness.request(
			"/v1/prices",
			{ item: "A" },
			async () => ({ prices: { buff: quote(f.clock.now) } }),
			undefined,
			false,
			["buff"],
		);
		const remote = vi.fn(async (_route: string, params: Row) => ({
			data: Object.fromEntries(array(params.items).map((name) => [String(name), { buff: quote(f.clock.now) }])),
		}));
		await f.harness.request("/v1/prices/batch", { items: ["A", "B"] }, remote, undefined, false, ["buff"]);
		expect(remote.mock.calls[0][1].items).toEqual(["B"]);
		f.clock.now += 301000;
		const result = await f.harness.request(
			"/v1/prices",
			{ item: "A" },
			async () => ({ prices: { buff: quote(f.clock.now - 600000, 200) } }),
			undefined,
			false,
			["buff"],
		);
		expect(object(object(object(result.prices).buff).native_currency).ask).toBe(101);
	});
	it("keeps failed refreshes out of trading eligibility while retaining reference observations", async () => {
		const f = fixture();
		await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: quote(f.clock.now) } }),
			undefined,
			false,
			["buff"],
		);
		f.clock.now += 301000;
		const result = await f.harness.request(
			"/v1/prices",
			{ item },
			async () => {
				throw new Error("offline");
			},
			undefined,
			false,
			["buff"],
		);
		const normalized = normalizeQuote(
			"buff",
			object(object(result.prices).buff),
			new Date(f.clock.now).toISOString(),
			f.settings,
		);
		expect(normalized).toMatchObject({
			quote: { ask: 101 },
			requestStatus: "partial",
			decisionUsable: false,
			reasonCodes: expect.arrayContaining(["refresh_failed"]),
		});
	});
	it("records negative observations without substituting the previous valid quote", async () => {
		const f = fixture();
		await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: quote(f.clock.now) } }),
			undefined,
			false,
			["buff"],
		);
		f.clock.now += 301000;
		await f.harness.request(
			"/v1/prices",
			{ item },
			async () => ({ prices: { buff: { updated_at: new Date(f.clock.now).toISOString() } } }),
			undefined,
			false,
			["buff"],
		);
		const remote = vi.fn(async () => ({}));
		const value = await f.restart().request("/v1/prices", { item }, remote, undefined, false, ["buff"]);
		expect(remote).not.toHaveBeenCalled();
		expect(object(object(value.prices).buff).ask).toBeUndefined();
		expect(
			object(object(object(f.store.get("quotes-current", item)?.markets).buff).lastValid).fetchedAt,
		).toBeTruthy();
	});
	it("fills only historical gaps, shares batch/single data and rechecks recent complete UTC days", async () => {
		const f = fixture();
		f.clock.now = Date.parse("2026-10-22T12:00:00Z");
		const remote = vi.fn(async (route: string, params: Row) => ({
			marketplace: "buff",
			interval: "daily",
			data: route.endsWith("/batch")
				? { [item]: points(String(params.from), String(params.to)) }
				: points(String(params.from), String(params.to)),
		}));
		await f.harness.request(
			"/v1/history",
			{ item, marketplace: "buff", interval: "daily", from: "2026-10-18", to: "2026-10-20" },
			remote,
		);
		const value = await f
			.restart()
			.request(
				"/v1/history/batch",
				{ items: [item], marketplace: "buff", interval: "daily", from: "2026-10-17", to: "2026-10-21" },
				remote,
			);
		expect(remote.mock.calls.slice(1).map((call) => [call[1].from, call[1].to])).toEqual([
			["2026-10-17", "2026-10-17"],
			["2026-10-21", "2026-10-21"],
		]);
		expect(array(object(value.data)[item])).toHaveLength(5);
		f.clock.now += 1801000;
		await f
			.restart()
			.request(
				"/v1/history",
				{ item, marketplace: "buff", interval: "daily", from: "2026-10-17", to: "2026-10-21" },
				remote,
			);
		expect(remote.mock.calls.at(-1)?.[1]).toMatchObject({ from: "2026-10-19", to: "2026-10-21" });
	});
	it("distinguishes empty history from missing batch items and keeps successful checks", async () => {
		const f = fixture();
		const query = { items: ["A", "B"], marketplace: "buff", interval: "daily", from: "2026-01-01", to: "2026-01-03" };
		await expect(f.harness.request("/v1/history/batch", query, async () => ({ data: { A: [] } }))).rejects.toThrow(
			"omitted",
		);
		const remote = vi.fn(async (_route: string, params: Row) => ({
			data: Object.fromEntries(array(params.items).map((name) => [String(name), []])),
		}));
		await f.restart().request("/v1/history/batch", query, remote);
		expect(remote.mock.calls[0][1].items).toEqual(["B"]);
		await f.restart().request("/v1/history/batch", query, remote);
		expect(remote).toHaveBeenCalledTimes(1);
	});
	it("splits timed-out batches and retains success after cancellation", async () => {
		const f = fixture();
		const controller = new AbortController();
		const seen: string[][] = [];
		const remote = async (_route: string, params: Row) => {
			const names = array(params.items).map(String);
			seen.push(names);
			if (names.length > 1) throw new RequestTimeoutError("slow batch");
			return { data: { [names[0]]: { buff: quote(f.clock.now) } } };
		};
		await f.harness.request("/v1/prices/batch", { items: ["A", "B"] }, remote, undefined, false, ["buff"]);
		expect(seen).toEqual([["A", "B"], ["A"], ["B"]]);
		await expect(
			f.harness.request(
				"/v1/prices/batch",
				{ items: ["C"] },
				async () => {
					controller.abort();
					throw controller.signal.reason;
				},
				controller.signal,
				false,
				["buff"],
			),
		).rejects.toThrow();
		const next = vi.fn(remote);
		await f.restart().request("/v1/prices/batch", { items: ["A", "B"] }, next, undefined, false, ["buff"]);
		expect(next).not.toHaveBeenCalled();
	});
	it("preserves protected data at quota and reports persistence failure", async () => {
		const f = fixture({ dataDiskMiB: 1 });
		await f.store.put("quotes-current", "A", { value: "retained" });
		const success = await f.store.put("history-buff-daily-2026", "B", {
			points: randomBytes(1200000).toString("hex"),
		});
		expect(success).toBe(false);
		expect(f.store.get("quotes-current", "A")).toEqual({ value: "retained" });
		expect(f.store.takeWarning()).toContain("persistence failed");
		expect(f.store.diskBytes).toBeLessThanOrEqual(1048576);
	});
	it("keeps local writes atomic across independent store instances", async () => {
		const f = fixture();
		const second = new DataStore(f.directory, f.settings);
		const keys = Array.from({ length: 1000 }, (_, i) => String(i));
		const key = keys.find((value) => DataStore.key(value).slice(0, 2) === DataStore.key("A").slice(0, 2))!;
		await Promise.all([
			f.store.put("quotes-current", "A", { price: 1 }),
			second.put("quotes-current", key, { price: 2 }),
		]);
		const reopened = new DataStore(f.directory, f.settings);
		expect(reopened.get("quotes-current", "A")).toEqual({ price: 1 });
		expect(reopened.get("quotes-current", key)).toEqual({ price: 2 });
	});
	it("caches bounded web evidence without credentials and satisfies larger page reads locally", async () => {
		const f = fixture();
		let calls = 0;
		const client = new OpenSkinClient(
			f.settings,
			async () => {
				calls++;
				return new Response(JSON.stringify({ content: "x".repeat(2000), title: "CS2 update" }));
			},
			f.harness,
		);
		const credentials = { getApiKey: async () => "fake-key-for-tests" } as unknown as DeepSeekCredentials;
		const web = new DeepSeekWeb(client, f.settings, credentials);
		expect(String((await web.fetch({ url: "https://example.com/cs2", maxChars: 100 })).content)).toHaveLength(100);
		expect(String((await web.fetch({ url: "https://example.com/cs2", maxChars: 1000 })).content)).toHaveLength(1000);
		expect(calls).toBe(1);
		const files = readdirSync(f.directory);
		expect(files.every((name) => !name.includes("fake-key"))).toBe(true);
		for (const name of files)
			expect(gunzipSync(readFileSync(join(f.directory, name))).toString("utf8")).not.toContain("fake-key-for-tests");
	});
	it("removes harness controls from model-visible tool definitions", () => {
		const f = fixture();
		const service = new MarketService(f.settings, new OpenSkinClient(f.settings, fetch, f.harness), index());
		for (const tool of createSkinTools(service)) {
			const schema = object(tool.parameters).properties as Row;
			expect(schema).not.toHaveProperty("refresh");
			expect(schema).not.toHaveProperty("resume");
			expect(schema).not.toHaveProperty("scanRef");
		}
		service.resetSession();
		expect(existsSync(f.directory)).toBe(true);
	});
});
