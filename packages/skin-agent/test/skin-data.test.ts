import { existsSync, mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HistoryUnavailableError, OpenSkinClient, RequestTimeoutError } from "../src/skin/client.ts";
import { checkDataMemory, DataMemoryError } from "../src/skin/data-memory.ts";
import type { DeepSeekCredentials } from "../src/skin/deepseek-auth.ts";
import { MarketService, normalizeQuote } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { resultState } from "../src/skin/presentation.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { createSkinTools } from "../src/skin/tools.ts";
import { array, object, type Row } from "../src/skin/types.ts";
import { DeepSeekWeb } from "../src/skin/web.ts";

const item = "AK-47 | Redline (Field-Tested)";
const directories: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	for (const path of directories.splice(0)) {
		if (dirname(resolve(path)) !== resolve(tmpdir()) || !path.includes("skin-api-only-test-"))
			throw new Error("Unsafe test cleanup");
		rmdirSync(path);
	}
});
const settings = () => parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
const index = (names = [item]) =>
	new NameIndex(
		names.map((marketHashName) => ({
			id: marketHashName,
			nameEn: marketHashName,
			marketHashName,
			type: "weapon",
			stattrak: false,
			souvenir: false,
		})),
	);
const quote = (overrides: Row = {}) => ({
	ask: 101,
	bid: 100,
	currency: "USD",
	ask_volume: 10,
	bid_volume: 20,
	updated_at: new Date().toISOString(),
	...overrides,
});

describe("question-driven API evidence", () => {
	it("requests new quotes on every independent query, preserves original detail references and never writes market data", async () => {
		const directory = mkdtempSync(join(tmpdir(), "skin-api-only-test-"));
		directories.push(directory);
		vi.stubEnv("SKIN_AGENT_DIR", directory);
		let calls = 0;
		const config = settings();
		const service = new MarketService(
			config,
			new OpenSkinClient(config, async () => Response.json({ prices: { steam: quote({ ask: 101 + calls++ }) } })),
			index(),
		);
		const query = { kind: "quotes" as const, item, markets: ["steam" as const] };
		const first = await service.query(query);
		const second = await service.query(query);
		expect(calls).toBe(2);
		expect(first.ref).not.toBe(second.ref);
		expect(first.result.channels[0].quote?.ask).toBe(101);
		expect(second.result.channels[0].quote?.ask).toBe(102);
		expect(service.cache.get(first.ref)?.channels[0].quote?.ask).toBe(101);
		expect(existsSync(join(directory, "market-data"))).toBe(false);
		service.resetSession();
		expect(service.cache.size).toBe(0);
	});
	it("reports a new request failure instead of falling back to an earlier successful quote", async () => {
		const config = settings();
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(Response.json({ prices: { steam: quote() } }))
			.mockRejectedValueOnce(new Error("upstream unavailable"));
		const service = new MarketService(config, new OpenSkinClient(config, fetcher), index());
		await service.query({ kind: "quotes", item, markets: ["steam"] });
		await expect(service.query({ kind: "quotes", item, markets: ["steam"] })).rejects.toThrow("upstream unavailable");
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("requests history again rather than reusing earlier observations", async () => {
		const config = settings();
		const fetcher = vi.fn<typeof fetch>(async () =>
			Response.json({
				marketplace: "buff",
				interval: "daily",
				item,
				data: [{ timestamp: "2026-10-20T00:00:00Z", price: 100 }],
			}),
		);
		const service = new MarketService(config, new OpenSkinClient(config, fetcher), index());
		const query = {
			kind: "history" as const,
			item,
			markets: ["buff" as const],
			from: "2026-10-20",
			to: "2026-10-20",
			interval: "daily" as const,
		};
		await service.query(query);
		await service.query(query);
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("only requests the selected page of explicit items and validates the scope before making requests", async () => {
		const config = settings();
		const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
			const requested = array(object(JSON.parse(String(init?.body))).items).map(String);
			return Response.json({ data: Object.fromEntries(requested.map((name) => [name, { steam: quote() }])) });
		});
		const service = new MarketService(config, new OpenSkinClient(config, fetcher), index(["A", "B", "C"]));
		expect(await service.bulkQuotes(["A", "B", "C"], ["steam"], 1, 1)).toMatchObject({
			total: 3,
			offset: 1,
			items: [{ item: "B" }],
			hasMore: true,
		});
		expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ items: ["B"] });
		await service.bulkQuotes(["A", "B", "C"], ["steam"], 1, 1);
		expect(fetcher).toHaveBeenCalledTimes(2);
		await expect(service.bulkQuotes([], ["steam"])).rejects.toThrow("explicit list");
		const tools = createSkinTools(service);
		expect(tools.map((tool) => tool.name)).not.toContain("scan_market");
		const schema = object(tools.find((tool) => tool.name === "get_bulk_quotes")!.parameters);
		expect(schema.required).toContain("items");
		expect(object(schema.properties)).not.toHaveProperty("snapshotRef");
	});
	it("keeps missing prices explicit and enforces platform source freshness", () => {
		const config = settings();
		const now = new Date().toISOString();
		const missing = normalizeQuote("buff", {}, now, config);
		expect(missing).toMatchObject({
			requestStatus: "success",
			decisionUsable: false,
			dataQuality: { status: "unavailable" },
		});
		expect(resultState({ channels: [missing] })).toBe("partial");
		for (const raw of [
			quote({ updated_at: null }),
			quote({ updated_at: new Date(Date.now() - 61 * 60000).toISOString() }),
			quote({ ask: 99 }),
			quote({ currency: "EUR" }),
		])
			expect(object(normalizeQuote("buff", raw, now, config)).decisionUsable).toBe(false);
	});
	it("requests web searches and pages each time without retaining responses", async () => {
		const config = settings();
		const fetcher = vi.fn<typeof fetch>(async (url) =>
			Response.json(
				String(url).endsWith("/search")
					? { results: [{ title: "CS2", url: "https://example.com/cs2", snippet: "Update" }] }
					: { title: "CS2", content: "Evidence" },
			),
		);
		const credentials = { getApiKey: async () => "fake-key-for-tests" } as unknown as DeepSeekCredentials;
		const web = new DeepSeekWeb(new OpenSkinClient(config, fetcher), config, credentials);
		for (let i = 0; i < 2; i++) {
			await web.search({ query: "CS2 update" });
			await web.fetch({ url: "https://example.com/cs2" });
		}
		expect(fetcher).toHaveBeenCalledTimes(4);
	});
	it("rejects whole-market API routes and ignores retired storage settings", async () => {
		const config = settings();
		const fetcher = vi.fn<typeof fetch>();
		await expect(new OpenSkinClient(config, fetcher).request("/v1/prices/all")).rejects.toThrow("Unsupported");
		expect(fetcher).not.toHaveBeenCalled();
		expect(
			parseSettings({
				dataDiskMiB: 2048,
				dataCacheMiB: 64,
				scanDefaults: {},
				scanQuoteSource: "full_snapshot",
				quoteTtlSeconds: 300,
			}),
		).toEqual(parseSettings({}));
		expect(config).not.toHaveProperty("dataDiskMiB");
	});
	it("pauses new remote history requests after repeated timeouts and reopens after cooldown", async () => {
		const config = settings();
		let calls = 0;
		const client = new OpenSkinClient(config, async () => {
			calls++;
			if (calls <= 2) throw new RequestTimeoutError("history timeout");
			return Response.json({ data: [] });
		});
		for (const name of ["A", "B"])
			await expect(client.request("/v1/history", { item: name })).rejects.toThrow("history timeout");
		await expect(client.request("/v1/history/batch", { items: ["C"] })).rejects.toBeInstanceOf(
			HistoryUnavailableError,
		);
		expect(calls).toBe(2);
		await client.request("/health");
		expect(calls).toBe(3);
		vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
		await client.request("/v1/history", { item: "C" });
		expect(calls).toBe(4);
	});
	it("retains a processing memory admission guard for bounded batch responses", () => {
		const usage = process.memoryUsage();
		vi.spyOn(process, "memoryUsage").mockReturnValue({ ...usage, rss: 800 * 1048576 });
		expect(() => checkDataMemory(settings())).toThrow(DataMemoryError);
	});
});
