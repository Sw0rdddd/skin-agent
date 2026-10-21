import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getSystemMessageText } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { AuthStorage } from "../src/core/auth-storage.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { piWordmark, supportsPiLogo } from "../src/modes/interactive/components/pi-logo.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { OpenSkinClient } from "../src/skin/client.ts";
import { DeepSeekCredentials } from "../src/skin/deepseek-auth.ts";
import { createSkinExtension } from "../src/skin/extension.ts";
import { MarketService } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { TOOL_LABELS } from "../src/skin/tools.ts";
import { createHarness, createTestUiContext, getToolResult, type Harness } from "./suite/harness.ts";

const item = "AK-47 | Redline (Field-Tested)";
const harnesses: Harness[] = [];
const directories: string[] = [];

function service() {
	const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
	const client = new OpenSkinClient(settings, async (url) => {
		if (String(url).includes("history"))
			return new Response(
				JSON.stringify({
					data: Array.from({ length: 91 }, (_, index) => ({
						timestamp: new Date(Date.parse("2026-07-22") + index * 86_400_000).toISOString(),
						price: 100 + index,
						volume: index * 1000,
					})),
				}),
			);
		return new Response(
			JSON.stringify({
				prices: {
					youpin: {
						native_currency: { code: "CNY", ask: 100, bid: 99 },
						ask_volume: 2,
						updated_at: new Date().toISOString(),
					},
				},
			}),
		);
	});
	const names = new NameIndex([
		{
			id: "ak",
			nameEn: item,
			marketHashName: item,
			nameZh: "AK-47 红线（久经沙场）",
			type: "weapon",
			wear: "Field-Tested",
			stattrak: false,
			souvenir: false,
		},
	]);
	return new MarketService(settings, client, names);
}

async function harness(
	options: {
		provider?: string;
		manager?: SessionManager;
		marketService?: MarketService;
		credentials?: DeepSeekCredentials;
	} = {},
) {
	const marketService = options.marketService ?? service();
	const created = await createHarness({
		provider: options.provider,
		sessionManager: options.manager,
		tools: [],
		allowedToolNames: Object.keys(TOOL_LABELS),
		initialActiveToolNames: [],
		extensionFactories: [
			createSkinExtension(
				() => marketService,
				() => options.credentials ?? new DeepSeekCredentials(AuthStorage.inMemory(), {}),
			),
		],
		settings: { compaction: { enabled: false, keepRecentTokens: 1 } },
	});
	harnesses.push(created);
	await created.session.bindExtensions({});
	return created;
}

afterEach(() => {
	while (harnesses.length) harnesses.pop()!.cleanup();
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("skin native agent and session integration", () => {
	it("uses the lowercase startup brand", () => {
		initTheme("dark");
		expect(piWordmark().replace(/\x1b\[[0-9;]*m/g, "")).toBe("skin");
		expect(supportsPiLogo()).toBe(false);
	});
	it.each(["skin-faux-provider-a", "skin-faux-provider-b"])(
		"runs the same business protocol with %s",
		async (provider) => {
			const created = await harness({ provider });
			created.setResponses([
				fauxAssistantMessage([fauxToolCall("get_current_quotes", { item, markets: ["youpin"] })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("悠悠卖价为100元，报价源时间见工具结果。"),
			]);
			await created.session.prompt("Only show Youpin for this exact item.");
			const result = created.session.messages.find(
				(message) => message.role === "toolResult" && message.toolName === "get_current_quotes",
			);
			expect(result).toBeTruthy();
			expect(JSON.stringify(result)).toContain('"ask":100');
			expect(created.session.getActiveToolNames().sort()).toEqual(Object.keys(TOOL_LABELS).sort());
			const system = created.session.messages.find((message) => message.role === "system");
			if (system?.role !== "system") throw new Error("System message missing");
			expect(getSystemMessageText(system)).toContain("Current UTC time:");
			expect(getSystemMessageText(system)).toContain("Search capability: unavailable");
			expect(getSystemMessageText(system)).not.toContain("expert coding assistant");
		},
	);
	it("persists bounded summaries, resumes native sessions and re-fetches expired references", async () => {
		const directory = mkdtempSync(join(tmpdir(), "skin-session-"));
		directories.push(directory);
		const manager = SessionManager.create(directory, directory);
		const first = await harness({ manager });
		first.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("get_price_history", { item, markets: ["buff"], from: "2026-07-23", to: "2026-10-20" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("历史行情已查询，完整序列仅在内存。"),
		]);
		await first.session.prompt("Fetch ninety days of history for this exact item.");
		const result = first.session.messages.find(
			(message) => message.role === "toolResult" && message.toolName === "get_price_history",
		);
		if (result?.role !== "toolResult") throw new Error("History tool result missing");
		const text = result.content.find((part) => part.type === "text");
		if (text?.type !== "text") throw new Error("Tool text missing");
		const summary = JSON.parse(text.text);
		const file = manager.getSessionFile()!;
		expect(existsSync(file)).toBe(true);
		const persisted = readFileSync(file, "utf8");
		expect(persisted).not.toContain('"points":');
		expect(persisted).not.toContain("faux-key");
		expect(persisted).toContain("resultRef");
		const secondService = service();
		const resumed = await harness({ manager: SessionManager.open(file), marketService: secondService });
		expect(secondService.cache.get(summary.resultRef)).toBeUndefined();
		resumed.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("get_data_details", {
						resultRef: summary.resultRef,
						query: summary.query,
						market: "buff",
						limit: 2,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("已重新查询，取数时间已更新。"),
		]);
		await resumed.session.prompt("Show two points from that history.");
		const details = resumed.session.messages.findLast(
			(message) => message.role === "toolResult" && message.toolName === "get_data_details",
		);
		expect(JSON.stringify(details)).toContain('"requeried":true');
		const files = readdirSync(directory).filter((name) => !name.endsWith(".jsonl"));
		expect(files).toEqual([]);
	});
	it("keeps no-session conversations in memory", async () => {
		const directory = mkdtempSync(join(tmpdir(), "skin-ephemeral-"));
		directories.push(directory);
		const manager = SessionManager.inMemory(directory);
		const created = await harness({ manager });
		created.setResponses([fauxAssistantMessage("这是临时对话。")]);
		await created.session.prompt("Use an ephemeral session.");
		expect(manager.getSessionFile()).toBeUndefined();
		expect(readdirSync(directory)).toEqual([]);
	});
	it("executes more than twelve tools in one native agent turn", async () => {
		const marketService = service();
		const created = await harness({ marketService });
		created.setResponses([
			...Array.from({ length: 14 }, () =>
				fauxAssistantMessage([fauxToolCall("translate_item_name", { queryText: item })], {
					stopReason: "toolUse",
				}),
			),
			fauxAssistantMessage("All requested identities checked."),
		]);
		await created.session.prompt("Check the supplied identities.");
		expect(marketService.client.budget.tools).toBe(14);
		expect(created.session.messages.filter((message) => message.role === "toolResult")).toHaveLength(14);
	});
	it("marks failed business queries as errors for the terminal and model", async () => {
		const created = await harness();
		created.setResponses([
			fauxAssistantMessage([fauxToolCall("get_current_quotes", { item, markets: ["unsupported"] })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("查询未完成，请选择已支持的渠道。"),
		]);
		await created.session.prompt("Fetch this exact item from an unsupported market.");
		const result = created.session.messages.find(
			(message) => message.role === "toolResult" && message.toolName === "get_current_quotes",
		);
		expect(result?.role === "toolResult" && result.isError).toBe(true);
		expect(JSON.stringify(result)).toContain('"errorCode":"query_failed"');
	});
	it("coordinates overview modules within one tool call and reuses them on follow-up", async () => {
		const marketService = service();
		const created = await harness({ marketService });
		const widgets: string[] = [];
		let widgetVisible = false;
		await created.session.bindExtensions({
			uiContext: createTestUiContext({
				setWidget: (_key, content) => {
					widgetVisible = content !== undefined;
					if (Array.isArray(content)) widgets.push(content.join("\n"));
				},
			}),
		});
		const responses = () => [
			fauxAssistantMessage(
				[fauxToolCall("get_market_overview", { item, markets: ["youpin"], from: "2026-07-23", to: "2026-10-20" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("当前价和历史指标已分别核对。"),
		];
		created.setResponses(responses());
		await created.session.prompt("Analyze this exact item using current quotes and ninety-day history.");
		const result = getToolResult(created, "get_market_overview");
		expect(result.isError).toBe(false);
		if (result.content[0]?.type !== "text") throw new Error("Overview text missing");
		const summary = JSON.parse(result.content[0].text);
		expect(summary.sections.map((section: { kind: string }) => section.kind)).toEqual(["quotes", "history"]);
		expect(
			summary.sections.every(
				(section: { resultRef?: string; query?: unknown }) => section.resultRef && section.query,
			),
		).toBe(true);
		expect(result.content[0].text).not.toContain('"points":');
		expect(marketService.client.budget.tools).toBe(1);
		expect(marketService.client.budget.requests).toBe(2);
		expect(widgets.some((text) => text.includes("Fetching market data · Market overview"))).toBe(true);
		expect(widgets.join("\n")).not.toMatch(/Completed|Tools \d|Requests \d/);
		expect(widgetVisible).toBe(false);
		created.setResponses(responses());
		await created.session.prompt("Explain the same evidence again without refreshing.");
		expect(marketService.client.budget.requests).toBe(0);
		expect(JSON.stringify(getToolResult(created, "get_market_overview"))).toContain('"cached":true');
	});
	it("preserves usable overview modules when history fails", async () => {
		const base = service();
		const client = new OpenSkinClient(base.settings, async (url) =>
			String(url).includes("history")
				? new Response("{}", { status: 503 })
				: new Response(
						JSON.stringify({
							prices: {
								youpin: {
									native_currency: { code: "CNY", ask: 100, bid: 99 },
									updated_at: new Date().toISOString(),
								},
							},
						}),
					),
		);
		const created = await harness({ marketService: new MarketService(base.settings, client, base.names) });
		created.setResponses([
			fauxAssistantMessage([fauxToolCall("get_market_overview", { item, markets: ["youpin"], days: 2 })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("当前报价可用，历史查询失败，无法判断走势。"),
		]);
		await created.session.prompt("Analyze this exact item.");
		const result = getToolResult(created, "get_market_overview");
		expect(result.isError).toBe(false);
		if (result.content[0]?.type !== "text") throw new Error("Overview text missing");
		const summary = JSON.parse(result.content[0].text);
		expect(summary.sections[0].channels[0].quote.ask).toBe(100);
		expect(summary.sections[1].channels[0].error).toContain("503");
	});
	it("compares items only over a common historical interval", async () => {
		const secondItem = "AWP | Redline (Field-Tested)";
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
		const client = new OpenSkinClient(settings, async (_url, init) => {
			const query = JSON.parse(String(init?.body));
			const days = query.item === item ? [18, 19, 20] : [19, 20];
			return new Response(
				JSON.stringify({ data: days.map((day) => ({ timestamp: `2026-10-${day}T00:00:00Z`, price: day })) }),
			);
		});
		const index = new NameIndex(
			[item, secondItem].map((name) => ({
				id: name,
				nameEn: name,
				marketHashName: name,
				type: "weapon",
				wear: "Field-Tested",
				stattrak: false,
				souvenir: false,
			})),
		);
		const created = await harness({ marketService: new MarketService(settings, client, index) });
		created.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("compare_items", {
						items: [item, secondItem],
						markets: ["buff"],
						mode: "history",
						from: "2026-10-18",
						to: "2026-10-20",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("两件商品按共同覆盖的两天比较。"),
		]);
		await created.session.prompt("Compare these exact items over the same covered interval.");
		const result = created.session.messages.find(
			(message) => message.role === "toolResult" && message.toolName === "compare_items",
		);
		if (result?.role !== "toolResult" || result.content[0]?.type !== "text")
			throw new Error("Comparison result missing");
		const comparison = JSON.parse(result.content[0].text).commonWindows.buff;
		expect(comparison).toMatchObject({ from: "2026-10-19", to: "2026-10-20", currency: "USD", interval: "daily" });
		expect(comparison.items).toHaveLength(2);
		expect(
			comparison.items.every(
				(entry: { quality: { expectedPoints: number; validPoints: number } }) =>
					entry.quality.expectedPoints === 2 && entry.quality.validPoints === 2,
			),
		).toBe(true);
	});
	it("reports search as unavailable and preserves native branch behavior", async () => {
		const created = await harness();
		created.setResponses([
			fauxAssistantMessage([fauxToolCall("search", { query: "latest CS2 update" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("尚未配置联网密钥，无法核验当前更新。"),
		]);
		await created.session.prompt("Explain the latest update.");
		expect(JSON.stringify(created.session.messages)).toContain('"status":"unavailable"');
		const userEntry = created.sessionManager
			.getEntries()
			.find((entry) => entry.type === "message" && entry.message.role === "user")!;
		created.sessionManager.branch(userEntry.id);
		expect(created.sessionManager.getBranch().at(-1)?.id).toBe(userEntry.id);
	});
	it("runs search then fetch with a configured key and persists bounded evidence without credentials", async () => {
		const directory = mkdtempSync(join(tmpdir(), "skin-web-session-"));
		directories.push(directory);
		const key = "sk-session-web-test";
		const credentials = new DeepSeekCredentials(AuthStorage.inMemory(), {});
		await credentials.setApiKey(key);
		const base = service();
		const client = new OpenSkinClient(base.settings, async (url, init) => {
			expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${key}`);
			return String(url).endsWith("/search")
				? new Response(
						JSON.stringify({
							results: [{ title: "Official update", url: "https://example.com/update", summary: "Patch notes" }],
						}),
					)
				: new Response(JSON.stringify({ title: "Official update", content: "Evidence ".repeat(4000) }));
		});
		const manager = SessionManager.create(directory, directory);
		const created = await harness({
			credentials,
			manager,
			marketService: new MarketService(base.settings, client, base.names),
		});
		created.setResponses([
			fauxAssistantMessage([fauxToolCall("search", { query: "latest CS2 official update" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxToolCall("fetch", { url: "https://example.com/update" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("已读取来源节选，全文有截断，不能确认未读部分。"),
		]);
		await created.session.prompt("Find and inspect a current update source.");
		const fetched = getToolResult(created, "fetch");
		expect(fetched.isError).toBe(false);
		if (fetched.content[0]?.type !== "text") throw new Error("Fetch text missing");
		const page = JSON.parse(fetched.content[0].text);
		expect(page).toMatchObject({ untrusted: true, truncated: true });
		expect(page.content).toHaveLength(12000);
		expect(client.budget.tools).toBe(2);
		expect(client.budget.requests).toBe(2);
		const persisted = readFileSync(manager.getSessionFile()!, "utf8");
		expect(persisted).not.toContain(key);
		expect(persisted).toContain("Search capability: configured");
		expect(persisted).toContain("https://example.com/update");
	});
	it("runs native model-based compaction with domain preservation guidance", async () => {
		const created = await harness();
		created.setResponses([
			fauxAssistantMessage("First answer with historical identity and source times."),
			fauxAssistantMessage("Second answer with market limitations."),
			fauxAssistantMessage(
				"Summary: exact item, Youpin, CNY, source times, original query and limitations retained.",
			),
			fauxAssistantMessage("Turn context: retain the unfinished question."),
		]);
		await created.session.prompt(`Remember ${item}, Youpin, CNY and historical source times.`);
		await created.session.prompt("Keep the unfinished question.");
		const result = await created.session.compact();
		expect(result.summary).toContain("Summary:");
		expect(created.sessionManager.getEntries().some((entry) => entry.type === "compaction")).toBe(true);
	});
});
