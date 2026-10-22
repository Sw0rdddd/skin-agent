import { setTimeout as delay } from "node:timers/promises";
import type { TUI } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { ToolExecutionComponent } from "../src/modes/interactive/components/tool-execution.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { MarketCache } from "../src/skin/cache.ts";
import { OpenSkinClient, RateLimitError } from "../src/skin/client.ts";
import { DAY, dateRange, historyIndicators, validateDate } from "../src/skin/indicators.ts";
import { MarketService, normalizeQuote, sourceAge } from "../src/skin/market.ts";
import { NameIndex, type NameRecord } from "../src/skin/names.ts";
import { compactResult, displayResult, displayTable, resultState } from "../src/skin/presentation.ts";
import { SKIN_SYSTEM_PROMPT } from "../src/skin/prompt.ts";
import { DEFAULTS, parseSettings } from "../src/skin/settings.ts";
import { createSkinTools, normalizeMarkets, TOOL_LABELS } from "../src/skin/tools.ts";
import type { HistoryPoint, MarketResult } from "../src/skin/types.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

const item = "AK-47 | Redline (Field-Tested)";
const rows: NameRecord[] = [
	{
		id: "ak",
		nameEn: item,
		marketHashName: item,
		nameZh: "AK-47 | 红线 (久经沙场)",
		type: "weapon",
		wear: "Field-Tested",
		stattrak: false,
		souvenir: false,
	},
	{
		id: "awp",
		nameEn: "AWP | Redline (Field-Tested)",
		marketHashName: "AWP | Redline (Field-Tested)",
		nameZh: "AWP | 红线 (久经沙场)",
		type: "weapon",
		wear: "Field-Tested",
		stattrak: false,
		souvenir: false,
	},
	{
		id: "st",
		nameEn: `StatTrak™ ${item}`,
		marketHashName: `StatTrak™ ${item}`,
		nameZh: "StatTrak™ AK-47 | 红线 (久经沙场)",
		type: "weapon",
		wear: "Field-Tested",
		stattrak: true,
		souvenir: false,
	},
];
const aliases = {
	phrases: { AK红线: "AK-47 红线" },
	wear: { "Field-Tested": ["久经沙场", "久经", "FT"] },
	phases: { Ruby: ["红宝石"] },
};
const names = () => new NameIndex(rows, aliases, { version: "test" });
const settings = () => parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
const point = (day: string, price: number | null): HistoryPoint => ({
	timestamp: `${day}T00:00:00.000Z`,
	price,
	volume: 12,
	volume24h: null,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const smallResult = (kind: "quotes" | "history" = "quotes"): MarketResult => ({
	query: { kind, item },
	fetchedAt: "2026-10-20T00:00:00Z",
	channels: [],
});

describe("skin identity and configuration", () => {
	it("normalizes aliases without choosing an omitted special version", () => {
		expect(names().search("红线").status).toBe("ambiguous");
		expect(names().search("AK红线 久经").status).toBe("ambiguous");
		expect(names().search(item).status).toBe("matched");
		expect(names().search(`StatTrak™ ${item}`).candidates).toEqual([rows[2]]);
		expect(names().search(`红宝石 ${item}`).pattern).toBe("Ruby");
	});
	it("only accepts catalog-confirmed query keys", async () => {
		const client = new OpenSkinClient(
			settings(),
			vi.fn(async () => json({ data: [] })),
		);
		await expect(names().confirm("Invented Redline", client)).rejects.toThrow("not verified");
		expect(await names().confirm(item, client)).toMatchObject({ marketHashName: item, stattrak: false });
	});
	it("uses the agreed limits and rejects unknown or invalid settings", () => {
		expect(DEFAULTS).toMatchObject({ cacheMiB: 256, concurrency: 5 });
		expect(parseSettings({ maxToolsPerTurn: 12, maxRequestsPerTurn: 96 })).toEqual(parseSettings({}));
		expect(() => parseSettings({ cacheMiB: -1 })).toThrow();
		expect(() => parseSettings({ secret: "value" })).toThrow();
		expect(() => parseSettings({ evidenceTtlSeconds: 3601 })).toThrow();
		expect(normalizeMarkets(["悠悠", "有品", "youyou", "BUFF"], [])).toEqual(["youpin", "buff"]);
	});
	it("registers exactly the business protocol with English descriptions", () => {
		const service = new MarketService(settings(), undefined, names());
		const tools = createSkinTools(service);
		expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(TOOL_LABELS).sort());
		expect(tools.every((tool) => !/[\u3400-\u9fff]/.test(tool.description))).toBe(true);
		expect(SKIN_SYSTEM_PROMPT).not.toMatch(/[\u3400-\u9fff]/);
	});
	it("retains scope and evidence boundaries independently of skill availability", () => {
		expect(SKIN_SYSTEM_PROMPT).toContain("Briefly decline unrelated requests");
		expect(SKIN_SYSTEM_PROMPT).toContain("general programming");
		expect(SKIN_SYSTEM_PROMPT).toContain("other general writing");
		expect(SKIN_SYSTEM_PROMPT).toContain("Do not complete or use tools for the unrelated part");
		expect(SKIN_SYSTEM_PROMPT).toContain("unvalidated methods are not reliable prediction models");
		expect(SKIN_SYSTEM_PROMPT).not.toContain("https://");
	});
});

describe("skin quote quality and indicators", () => {
	it("limits intraday comparisons to the exact shared timestamp range", () => {
		const points = ["00", "12", "13"].map((hour, index) => ({
			...point("2026-10-20", 100 + index),
			timestamp: `2026-10-20T${hour}:00:00.000Z`,
		}));
		const result = historyIndicators(points, "2026-10-20", "2026-10-20", "hourly", {
			start: Date.parse("2026-10-20T12:00:00Z"),
			endExclusive: Date.parse("2026-10-20T14:00:00Z"),
		});
		expect(result.visible).toHaveLength(2);
		expect(result.quality).toMatchObject({ expectedPoints: 2, validPoints: 2 });
	});
	it("preserves a positive CNY ask even when USD is null", () => {
		const channel = normalizeQuote(
			"buff",
			{
				ask: null,
				bid: null,
				native_currency: { code: "CNY", ask: 0.02, bid: 0.01 },
				ask_volume: 2,
				updated_at: "2026-10-21T01:00:00Z",
			},
			"2026-10-21T01:20:00Z",
			settings(),
		);
		expect(channel.currency).toBe("CNY");
		expect(channel.quote).toMatchObject({
			ask: 0.02,
			askState: "positive",
			spread: { absolute: "0.01", percentOfBid: "100" },
		});
	});
	it("flags crossed, missing, zero and stale quotes separately", () => {
		const channel = normalizeQuote(
			"youpin",
			{ ask: 1, bid: 2, updated_at: "2026-10-20T00:00:00Z" },
			"2026-10-21T00:00:00Z",
			settings(),
		);
		expect(channel.warnings).toContain("Crossed quote: bid exceeds ask");
		expect(channel.quote?.freshness).toMatchObject({ status: "stale" });
		expect(normalizeQuote("steam", { ask: 0 }, "2026-10-21T00:00:00Z", settings()).quote?.askState).toBe("zero");
		expect(sourceAge(undefined, Date.now(), 60).status).toBe("unknown");
		expect(sourceAge("2026-10-22", Date.parse("2026-10-21"), 60).status).toBe("future_timestamp");
	});
	it("uses ninety complete UTC days and validates actual calendar dates", () => {
		const range = dateRange(90, Date.parse("2026-10-21T17:00:00+08:00"));
		expect(range).toEqual({ from: "2026-07-23", to: "2026-10-20" });
		expect((validateDate(range.to) - validateDate(range.from)) / DAY + 1).toBe(90);
		expect(() => validateDate("2026-02-30")).toThrow();
	});
	it("does not fill a missing baseline or compute returns across gaps", () => {
		const result = historyIndicators(
			[point("2026-10-01", 100), point("2026-10-02", 90), point("2026-10-04", 20)],
			"2026-10-01",
			"2026-10-04",
			"daily",
		);
		expect(result.quality).toMatchObject({ validPoints: 3, missingPoints: 1, longestGapBuckets: 1, coverage: 0.75 });
		expect(result.indicators.volatility).toMatchObject({ samples: 1, percent: null });
		expect(result.indicators.maxDrawdown).toMatchObject({ percent: "10" });
		expect(result.indicators.changes).toMatchObject({ "1d": { value: null } });
	});
	it("computes sample volatility and exact ninety-day change with an extra baseline", () => {
		const points = Array.from({ length: 91 }, (_, index) =>
			point(new Date(Date.parse("2026-07-22") + index * DAY).toISOString().slice(0, 10), 100 + index),
		);
		const result = historyIndicators(points, "2026-07-23", "2026-10-20", "daily");
		expect(result.visible).toHaveLength(90);
		expect(result.indicators.changes).toMatchObject({ "90d": { percent: "90" } });
		expect(result.indicators.volatility).toMatchObject({ samples: 89 });
	});
});

describe("skin memory and HTTP boundaries", () => {
	it("allows tools and HTTP attempts beyond the retired turn limits", async () => {
		const fetcher = vi.fn(async () => json({}));
		const client = new OpenSkinClient(settings(), fetcher);
		for (let index = 0; index < 120; index++) {
			client.budget.tool();
			await client.request("/health");
		}
		expect(client.budget.tools).toBe(120);
		expect(fetcher).toHaveBeenCalledTimes(120);
	});
	it("enforces timeouts and response size limits without writing files", async () => {
		const config = parseSettings({ timeoutMs: 100, maxRetries: 0, requestIntervalMs: 0, maxResponseMiB: 1 });
		const timeout = new OpenSkinClient(config, async (_url, init) => {
			await delay(1000, undefined, { signal: init?.signal ?? undefined });
			return json({});
		});
		await expect(timeout.request("/health")).rejects.toThrow();
		const oversized = new OpenSkinClient(config, async () => new Response("x".repeat(1024 * 1024 + 1)));
		await expect(oversized.request("/health")).rejects.toThrow("memory processing limit");
	});
	it("does not substitute ordinary quotes for a missing requested variant", async () => {
		const config = settings();
		const service = new MarketService(
			config,
			new OpenSkinClient(config, async () => json({ ask: 100, patterns: [{ pattern: "Phase 1", ask: 100 }] })),
			names(),
		);
		const result = await service.query({
			kind: "variants",
			item,
			markets: ["buff"],
			pattern: "Ruby",
			variantKind: "phase",
		});
		expect(result.result.channels[0].variants).toEqual([]);
		expect(result.result.channels[0].error).toBe("Variant unavailable");
	});
	it("formats an actual terminal table with English labels", () => {
		const output = displayTable({
			channels: [
				{
					market: "youpin",
					currency: "CNY",
					quote: { ask: 100, bid: 99, freshness: { status: "stale" } },
					sourceTime: "2026-10-20T00:00:00Z",
				},
			],
		});
		expect(output).toContain("Market");
		expect(output).toContain("Youpin");
		expect(output).toContain("stale");
		expect(output).toContain("│");
	});
	it("displays Chinese names and Beijing times without changing structured results", () => {
		const summary = {
			identity: { marketHashName: item, nameZh: "AK-47 | 红线（久经沙场）" },
			fetchedAt: "2026-10-21T12:29:03.012Z",
			channels: [
				{ market: "youpin", currency: "CNY", sourceTime: "2026-10-21T12:14:50Z", quote: { ask: 582, bid: 579 } },
			],
		};
		const output = displayResult(summary);
		expect(output).toContain("AK-47 | 红线（久经沙场）");
		expect(output).toContain("Market: Youpin");
		expect(output).toContain("2026-10-21 20:29:03 Asia/Shanghai");
		expect(output).toContain("2026-10-21 20:14:50 Asia/Shanghai");
		expect(output).not.toContain("\uFFFD");
		expect(summary.fetchedAt).toBe("2026-10-21T12:29:03.012Z");
	});
	it("uses English generated result text while preserving source content and missing-data states", () => {
		const portfolio = {
			kind: "portfolio",
			groups: [
				{
					currency: "USD",
					settlement: "steam_wallet",
					costBasis: "100",
					grossValue: null,
					positions: [{ item, nameZh: "红线", quantity: 2, unitCost: 50, currency: "USD", market: "steam" }],
					history: { quality: { validPoints: 0 } },
				},
			],
		};
		const before = structuredClone(portfolio);
		const output = displayResult(portfolio);
		expect(output).toContain("Steam wallet");
		expect(output).toContain("Bid valuation: incomplete");
		expect(output).toContain("excludes withdrawal fees");
		expect(output).toContain("红线");
		expect(portfolio).toEqual(before);
		const page = displayResult({ url: "https://example.test/update", content: "原始公告", truncated: true });
		expect(page).toContain("原始公告");
		expect(page).toContain("Notice: content is truncated");
		expect(displayResult({ error: "fixture" })).toContain("Query failed");
		expect(displayResult({ status: "unavailable" })).toContain("/deepseek-api");
		const history = displayTable({
			channels: [
				{
					market: "buff",
					currency: "USD",
					history: {
						validPoints: 2,
						quality: { missingPoints: 1 },
						actualFrom: "2026-10-20",
						actualTo: "2026-10-21",
					},
				},
			],
		});
		expect(history).toContain("Missing points");
		expect(history).toContain("2026-10-20");
		expect(history).not.toMatch(/[\u3400-\u9fff]/);
	});
	it("renders compact rows without a colored shell and expands details on click", () => {
		initTheme("dark");
		const definition = createSkinTools(new MarketService(settings(), undefined, names())).find(
			(tool) => tool.name === "get_current_quotes",
		)!;
		const component = new ToolExecutionComponent(
			"get_current_quotes",
			"quote",
			{ item },
			{},
			definition,
			{ requestRender: () => {} } as TUI,
			process.cwd(),
		);
		component.updateResult({
			content: [],
			isError: false,
			durationMs: 1250,
			details: {
				fetchedAt: "2026-10-21T12:29:03Z",
				channels: [
					{ market: "youpin", currency: "CNY", quote: { ask: 582, bid: 579, freshness: { status: "stale" } } },
				],
			},
		});
		const raw = component.render(140).join("\n");
		const collapsed = stripAnsi(raw);
		expect(raw).not.toMatch(/\x1b\[(?:48|4[0-7])(?:;|m)/);
		expect(collapsed).toContain("✓ Current quotes");
		expect(collapsed).toContain("1.3s");
		expect(collapsed).toContain("1 stale quotes");
		expect(collapsed).toContain("Click");
		expect(collapsed).not.toContain("Done");
		expect(collapsed).toContain("to expand details");
		expect(collapsed).not.toContain("Fetched at:");
		component.handleMouse({
			type: "click",
			button: "left",
			x: 2,
			y: 2,
			width: 140,
			height: 8,
			screenX: 2,
			screenY: 2,
			shift: false,
			alt: false,
			ctrl: false,
		});
		const expanded = stripAnsi(component.render(140).join("\n"));
		expect(expanded).toContain("2026-10-21 20:29:03 Asia/Shanghai");
		expect(expanded).toContain("to collapse details");
	});
	it("keeps partial failures, old quotes and history gaps visible in overview summaries", () => {
		const summary = {
			sections: [
				{ channels: [{ market: "buff", quote: { freshness: { status: "stale" } } }] },
				{
					channels: [
						{ market: "buff", history: { quality: { missingPoints: 2 } } },
						{ market: "steam", error: "Unavailable" },
					],
				},
			],
		};
		expect(resultState(summary)).toBe("partial");
		expect(compactResult(summary)).toContain("1 unavailable");
		expect(compactResult(summary)).toContain("1 stale quotes");
		expect(compactResult(summary)).toContain("history gaps");
		expect(resultState({ channels: [{ error: "Unavailable" }] })).toBe("failed");
	});
	it("expires and evicts results without retaining their datasets", () => {
		let now = 0;
		const cache = new MarketCache(2200, () => now);
		const first = cache.put(smallResult(), 100);
		expect(cache.get(first)).toBeTruthy();
		const second = cache.put(smallResult("history"), 100);
		expect(cache.get(first)).toBeUndefined();
		expect(cache.bytes).toBeLessThanOrEqual(2200);
		now = 101;
		expect(cache.get(second)).toBeUndefined();
		expect(cache.bytes).toBe(0);
	});
	it("counts retries without enforcing retired request and tool budgets", async () => {
		const config = parseSettings({ requestIntervalMs: 0, maxRetries: 1, maxRequestsPerTurn: 2, maxToolsPerTurn: 1 });
		const fetcher = vi
			.fn()
			.mockRejectedValueOnce(new TypeError("network"))
			.mockImplementation(async () => json({ status: "up" }));
		const client = new OpenSkinClient(config, fetcher);
		await client.request("/health");
		expect(client.budget.requests).toBe(2);
		await client.request("/health");
		expect(client.budget.requests).toBe(3);
		client.budget.tool();
		expect(() => client.budget.tool()).not.toThrow();
	});
	it("stops subsequent requests after 429 and preserves Retry-After", async () => {
		const fetcher = vi.fn(async () => new Response("", { status: 429, headers: { "Retry-After": "60" } }));
		const client = new OpenSkinClient(settings(), fetcher);
		await expect(client.request("/health")).rejects.toThrow("Retry-After: 60");
		await expect(client.request("/health")).rejects.toBeInstanceOf(RateLimitError);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("deduplicates equivalent HTTP parameters and removes settled and failed requests", async () => {
		const fetcher = vi.fn<typeof fetch>(async () => json({ status: "up" }));
		const client = new OpenSkinClient(settings(), fetcher);
		const requests = () =>
			Promise.all([
				client.request("/v1/items", { search: item, page: 1 }),
				client.request("/v1/items", { page: 1, search: item }),
			]);
		const results = await requests();
		expect(results[0]).toEqual(results[1]);
		expect(fetcher).toHaveBeenCalledTimes(1);
		await requests();
		expect(fetcher).toHaveBeenCalledTimes(2);
		fetcher.mockResolvedValueOnce(json({}, 500));
		const failures = await Promise.allSettled([client.request("/health"), client.request("/health")]);
		expect(failures.map((result) => result.status)).toEqual(["rejected", "rejected"]);
		await client.request("/health");
		expect(fetcher).toHaveBeenCalledTimes(4);
	});
	it("shares only in-flight market requests and fetches again after completion", async () => {
		const fetcher = vi.fn<typeof fetch>(async () => json({ prices: {} }));
		const config = settings();
		const service = new MarketService(config, new OpenSkinClient(config, fetcher), names());
		const query = { kind: "quotes", item, markets: ["buff"] } as const;
		const run = (refresh = false) => service.query({ ...query, markets: [...query.markets] }, refresh);
		const first = await Promise.all([run(), run()]);
		expect(first[0].ref).toBe(first[1].ref);
		expect(first[0].cached).toBe(false);
		expect(service.cache.size).toBe(1);
		const next = await run();
		expect(next.cached).toBe(false);
		expect(next.ref).not.toBe(first[0].ref);
		const refreshed = await Promise.all([run(true), run(true)]);
		expect(refreshed[0].ref).toBe(refreshed[1].ref);
		expect(refreshed[0].ref).not.toBe(first[0].ref);
		expect(service.cache.get(refreshed[0].ref)).toBeDefined();
		expect(fetcher).toHaveBeenCalledTimes(3);
	});
	it("cancels a market waiter independently and aborts HTTP only when all waiters leave", async () => {
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let upstreamSignal: AbortSignal | null | undefined;
		const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
			upstreamSignal = init?.signal;
			started.resolve();
			await release.promise;
			return json({ status: "up" });
		});
		const config = settings();
		const client = new OpenSkinClient(config, fetcher);
		const service = new MarketService(config, client, names());
		const controller = new AbortController();
		const canceled = service.query({ kind: "status" }, false, controller.signal);
		const remaining = service.query({ kind: "status" });
		await started.promise;
		controller.abort();
		await expect(canceled).rejects.toThrow();
		expect(upstreamSignal?.aborted).toBe(false);
		release.resolve();
		await expect(remaining).resolves.toMatchObject({ result: { data: { status: "up" } } });
		expect(fetcher).toHaveBeenCalledTimes(1);

		const first = new AbortController();
		const second = new AbortController();
		const hanging = Promise.withResolvers<void>();
		fetcher.mockImplementation(async (_url, init) => {
			upstreamSignal = init?.signal;
			hanging.resolve();
			await delay(1000, undefined, { signal: init?.signal ?? undefined });
			return json({});
		});
		const one = client.request("/health", {}, first.signal);
		const two = client.request("/health", {}, second.signal);
		await hanging.promise;
		first.abort();
		await expect(one).rejects.toThrow();
		expect(upstreamSignal?.aborted).toBe(false);
		second.abort();
		await expect(two).rejects.toThrow();
		expect(upstreamSignal?.aborted).toBe(true);
		fetcher.mockImplementation(async () => json({ status: "recovered" }));
		await expect(client.request("/health")).resolves.toEqual({ status: "recovered" });
	});
	it("limits actual concurrency to five", async () => {
		let active = 0;
		let peak = 0;
		const client = new OpenSkinClient(settings(), async () => {
			active++;
			peak = Math.max(peak, active);
			await delay(30);
			active--;
			return json({});
		});
		await Promise.all(Array.from({ length: 12 }, (_, page) => client.request("/v1/items", { page })));
		expect(peak).toBe(5);
	});
	it("propagates cancellation while waiting and during requests", async () => {
		const controller = new AbortController();
		const client = new OpenSkinClient(settings(), async (_url, init) => {
			await delay(1000, undefined, { signal: init?.signal ?? undefined });
			return json({});
		});
		const pending = client.request("/health", {}, controller.signal);
		controller.abort();
		await expect(pending).rejects.toThrow();
	});
	it("exposes summaries and bounded samples rather than full histories", async () => {
		const fetcher = vi.fn(async (_url, init) => {
			const params = JSON.parse(String(init?.body));
			return json({
				interval: "daily",
				marketplace: params.marketplace,
				data: Array.from({ length: 91 }, (_, index) => ({
					timestamp: new Date(Date.parse("2026-07-22") + index * DAY).toISOString(),
					price: 100 + index,
					volume: 1000,
				})),
			});
		});
		const service = new MarketService(settings(), new OpenSkinClient(settings(), fetcher), names());
		const result = await service.query({
			kind: "history",
			item,
			markets: ["buff"],
			from: "2026-07-23",
			to: "2026-10-20",
			interval: "daily",
		});
		const summary = service.summary(result.ref, result.result);
		const serialized = JSON.stringify(summary);
		expect(serialized).not.toContain('"points":');
		expect(result.result.channels[0].history?.points).toHaveLength(91);
		expect(serialized.match(/"timestamp"/g)).toHaveLength(6);
		expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).from).toBe("2026-07-22");
		await service.query({
			kind: "history",
			item,
			markets: ["buff"],
			from: "2026-07-23",
			to: "2026-10-20",
			interval: "daily",
		});
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("keeps partial channel failures and rejects unsupported variant histories", async () => {
		const config = settings();
		const service = new MarketService(
			config,
			new OpenSkinClient(config, async (_url, init) => {
				const params = JSON.parse(String(init?.body));
				return params.marketplace === "buff" ? json({ data: [point("2026-10-20", 10)] }) : json({}, 503);
			}),
			names(),
		);
		const result = await service.query({
			kind: "history",
			item,
			markets: ["buff", "youpin"],
			from: "2026-10-20",
			to: "2026-10-20",
		});
		expect(result.result.channels[0].history?.validPoints).toBe(1);
		expect(result.result.channels[1].error).toContain("503");
		await expect(service.query({ kind: "history", item, pattern: "Ruby" })).rejects.toThrow("Variant history");
	});
});
