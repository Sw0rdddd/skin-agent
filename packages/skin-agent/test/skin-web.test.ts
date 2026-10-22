import { setTimeout as delay } from "node:timers/promises";
import type { TUI } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { AuthStorage } from "../src/core/auth-storage.ts";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionUIContext,
	RegisteredCommand,
} from "../src/core/extensions/types.ts";
import { KeybindingsManager } from "../src/core/keybindings.ts";
import { initTheme, theme } from "../src/modes/interactive/theme/theme.ts";
import { OpenSkinClient, RateLimitError } from "../src/skin/client.ts";
import { DeepSeekCredentials, MaskedKeyInput, registerDeepSeekCommands } from "../src/skin/deepseek-auth.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { DeepSeekWeb } from "../src/skin/web.ts";
import { createTestUiContext } from "./suite/harness.ts";

const apiKey = "sk-web-test-123456";
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const result = {
	title: "CS2 update",
	url: "https://example.com/update",
	snippet: "Summary",
	summary: "Details",
	content: "Body",
};

async function setup(fetcher: typeof fetch, settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 })) {
	const credentials = new DeepSeekCredentials(AuthStorage.inMemory(), {});
	await credentials.setApiKey(apiKey);
	const client = new OpenSkinClient(settings, fetcher);
	return { credentials, client, web: new DeepSeekWeb(client, settings, credentials) };
}

describe("DeepSeek web evidence", () => {
	it("uses fixed authenticated endpoints and returns bounded search evidence", async () => {
		const fetcher = vi.fn<typeof fetch>(async () =>
			json({ results: [{ ...result, content: "x".repeat(4000), summary: "s".repeat(4000) }] }),
		);
		const { web, client } = await setup(fetcher);
		const response = await web.search({ query: "CS2 site:counter-strike.net after:2026-10-01", need_content: true });
		expect(String(fetcher.mock.calls[0][0])).toBe("https://api.deepseek.com/v1/tools/search");
		const init = fetcher.mock.calls[0][1]!;
		expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${apiKey}`);
		expect(init.redirect).toBe("error");
		expect(JSON.parse(String(init.body))).toMatchObject({ count: 5, need_content: true });
		expect(response).toMatchObject({ provider: "deepseek", untrusted: true });
		expect(JSON.stringify(response)).not.toContain(apiKey);
		const rows = response.results as Array<{ content: string; summary: string; contentTruncated: boolean }>;
		expect(rows[0].content).toHaveLength(2000);
		expect(rows[0].summary).toHaveLength(1200);
		expect(rows[0].contentTruncated).toBe(true);
		expect(client.budget.requests).toBe(1);
	});
	it("bounds fetched Markdown and never performs direct target requests", async () => {
		const fetcher = vi.fn<typeof fetch>(async () => json({ title: "Source", content: "x".repeat(20000) }));
		const { web } = await setup(fetcher);
		const response = await web.fetch({ url: "https://example.com/article", maxChars: 1000 });
		expect(String(fetcher.mock.calls[0][0])).toBe("https://api.deepseek.com/v1/tools/fetch");
		expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ url: "https://example.com/article" });
		expect(response).toMatchObject({ url: "https://example.com/article", truncated: true, contentLength: 20000 });
		expect(String(response.content)).toHaveLength(1000);
		await expect(web.fetch({ url: "https://user:password@example.com" })).rejects.toThrow("credentials");
		await expect(web.fetch({ url: "file:///C:/auth.json" })).rejects.toThrow("HTTP/HTTPS");
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("returns unavailable without a key and does not consume requests", async () => {
		const settings = parseSettings({});
		const fetcher = vi.fn();
		const client = new OpenSkinClient(settings, fetcher);
		const web = new DeepSeekWeb(client, settings, new DeepSeekCredentials(AuthStorage.inMemory(), {}));
		expect(await web.search({ query: "CS2" })).toMatchObject({
			status: "unavailable",
			reasonCode: "missing_api_key",
		});
		expect(await web.fetch({ url: "https://example.com" })).toMatchObject({ status: "unavailable" });
		expect(fetcher).not.toHaveBeenCalled();
		expect(client.budget.requests).toBe(0);
	});
	it("rejects invalid queries, filters unsafe result URLs and preserves empty search results", async () => {
		const fetcher = vi.fn(async () => json({ results: [{ ...result, url: "javascript:alert(1)" }] }));
		const { web } = await setup(fetcher);
		await expect(web.search({ query: " " })).rejects.toThrow("1-128");
		await expect(web.search({ query: "🧪".repeat(129) })).rejects.toThrow("1-128");
		await expect(web.search({ query: "CS2", count: 11 })).rejects.toThrow("1 and 10");
		expect((await web.search({ query: "CS2" })).results).toEqual([]);
		fetcher.mockImplementation(async () => json({ results: [] }));
		expect((await web.search({ query: "CS2" })).results).toEqual([]);
		fetcher.mockImplementation(async () => json({ title: "No content", content: "" }));
		await expect(web.fetch({ url: "https://example.com" })).rejects.toThrow("no usable page");
	});
	it.each([401, 402, 403, 404])("does not retry HTTP %s or expose upstream error bodies", async (status) => {
		const fetcher = vi.fn(async () => json({ error: { message: apiKey } }, status));
		const { web } = await setup(fetcher, parseSettings({ requestIntervalMs: 0, maxRetries: 1 }));
		await expect(web.search({ query: "CS2" })).rejects.toThrow(`DeepSeek HTTP ${status}`);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("counts retries in the shared market/web budget", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({}, 500))
			.mockResolvedValueOnce(json({ results: [] }))
			.mockImplementation(async () => json({ results: [] }));
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 1, maxRequestsPerTurn: 3 });
		const { web, client } = await setup(fetcher, settings);
		await web.search({ query: "CS2" });
		await client.request("/health");
		expect(client.budget.requests).toBe(3);
		await web.search({ query: "Valve" });
		expect(client.budget.requests).toBe(4);
	});
	it.each(["OpenSkin", "DeepSeek"] as const)("isolates %s turn stops and cooldowns", async (provider) => {
		for (const retryAfter of [undefined, "60", new Date(Date.now() + 60_000).toUTCString()]) {
			const fetcher = vi.fn<typeof fetch>(async () => json({ status: "ok", results: [] }));
			fetcher.mockResolvedValueOnce(
				new Response("", {
					status: 429,
					headers: retryAfter ? { "Retry-After": retryAfter } : {},
				}),
			);
			const { client, web } = await setup(fetcher);
			const market = () => client.request("/health");
			const search = () => web.search({ query: "CS2" });
			const limited = provider === "OpenSkin" ? market : search;
			const healthy = provider === "OpenSkin" ? search : market;
			await expect(limited()).rejects.toBeInstanceOf(RateLimitError);
			await expect(limited()).rejects.toBeInstanceOf(RateLimitError);
			await healthy();
			expect(fetcher).toHaveBeenCalledTimes(2);
			expect(client.budget.requests).toBe(2);
			client.budget.reset();
			if (retryAfter) {
				await expect(limited()).rejects.toThrow("cooldown");
			} else {
				await limited();
			}
			await healthy();
			expect(fetcher).toHaveBeenCalledTimes(retryAfter ? 3 : 4);
		}
	});
	it("deduplicates concurrent web requests without mixing credentials or parameters", async () => {
		const fetcher = vi.fn<typeof fetch>(async () => {
			await delay(20);
			return json({ results: [] });
		});
		const { client, web } = await setup(fetcher);
		await Promise.all([
			web.search({ query: "CS2" }),
			web.search({ query: "CS2" }),
			web.search({ query: "Valve" }),
			client.requestWeb("search", { query: "CS2", count: 5, need_content: false }, "sk-other-test"),
		]);
		expect(fetcher).toHaveBeenCalledTimes(3);
		expect(client.budget.requests).toBe(3);
	});
	it("shares concurrency between providers and honors cancellation", async () => {
		let active = 0;
		let peak = 0;
		const settings = parseSettings({ concurrency: 2, requestIntervalMs: 0, maxRetries: 0 });
		const { client, web } = await setup(async (_url, init) => {
			active++;
			peak = Math.max(peak, active);
			try {
				await delay(30, undefined, { signal: init?.signal ?? undefined });
				return json({ results: [] });
			} finally {
				active--;
			}
		}, settings);
		await Promise.all([web.search({ query: "CS2" }), client.request("/health"), web.search({ query: "Valve" })]);
		expect(peak).toBe(2);
		const controller = new AbortController();
		const pending = web.fetch({ url: "https://example.com" }, controller.signal);
		controller.abort();
		await expect(pending).rejects.toThrow();
	});
	it("redacts the key if a transport exception contains it", async () => {
		const { web } = await setup(async () => {
			throw new Error(`Transport failure for ${apiKey}`);
		});
		await expect(web.search({ query: "CS2" })).rejects.toThrow("[redacted]");
	});
});

describe("DeepSeek credential dialog", () => {
	it("keeps web credentials separate from model credentials and supports environment fallback", async () => {
		const storage = AuthStorage.inMemory({ deepseek: { type: "api_key", key: "sk-model-original" } });
		const credentials = new DeepSeekCredentials(storage, { DEEPSEEK_SEARCH_API_KEY: "sk-web-environment" });
		expect(await credentials.getApiKey()).toBe("sk-web-environment");
		await credentials.setApiKey(apiKey);
		expect(await credentials.getApiKey()).toBe(apiKey);
		expect((await storage.read("deepseek"))?.type).toBe("api_key");
		expect(await storage.read("deepseek")).toMatchObject({ key: "sk-model-original" });
		await credentials.remove();
		expect(await credentials.getApiKey()).toBe("sk-web-environment");
		await expect(credentials.setApiKey("!read-secret-command")).rejects.toThrow("format");
	});
	it("masks typed and pasted keys at every render width", () => {
		const input = new MaskedKeyInput();
		input.handleInput(`\x1b[200~${apiKey}\x1b[201~`);
		expect(input.getValue()).toBe(apiKey);
		for (const width of [8, 30, 100]) {
			const rendered = input.render(width).join("\n");
			expect(rendered).not.toContain(apiKey);
			expect(rendered).not.toContain("sk-web");
			expect(rendered).toContain("*");
		}
	});
	it("registers only the hyphenated command and saves a hidden dialog value without echoing it", async () => {
		initTheme("dark");
		const commands = new Map<string, Pick<RegisteredCommand, "handler">>();
		const api = { registerCommand: (name, command) => commands.set(name, command) } as Pick<
			ExtensionAPI,
			"registerCommand"
		>;
		const credentials = new DeepSeekCredentials(AuthStorage.inMemory(), {});
		registerDeepSeekCommands(api as ExtensionAPI, credentials);
		expect([...commands.keys()]).toEqual(["deepseek-api"]);
		const notify = vi.fn();
		const custom = vi.fn<ExtensionUIContext["custom"]>().mockResolvedValue(apiKey);
		const ui = createTestUiContext({ notify, custom: custom as ExtensionUIContext["custom"] });
		const ctx = { ui, mode: "tui" } as ExtensionCommandContext;
		await commands.get("deepseek-api")!.handler("", ctx);
		expect(await credentials.getApiKey()).toBe(apiKey);
		expect(JSON.stringify(notify.mock.calls)).not.toContain(apiKey);
		const done = vi.fn();
		const input = await custom.mock.calls[0][0]({} as TUI, theme, new KeybindingsManager(), done);
		expect(input).toBeInstanceOf(MaskedKeyInput);
		if (!(input instanceof MaskedKeyInput)) throw new Error("Masked input missing");
		input.setValue(apiKey);
		expect(input.render(100).join("\n")).not.toContain(apiKey);
		input.onSubmit?.(apiKey);
		expect(input.getValue()).toBe("");
		expect(done).toHaveBeenCalledWith(apiKey);
		await commands.get("deepseek-api")!.handler("remove", ctx);
		expect(await credentials.getApiKey()).toBeUndefined();
	});
});
