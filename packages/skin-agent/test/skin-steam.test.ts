import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSteamAccountsPath } from "../src/config.ts";
import { AuthStorage } from "../src/core/auth-storage.ts";
import type { ExtensionToolContext } from "../src/core/extensions/types.ts";
import { DeepSeekCredentials } from "../src/skin/deepseek-auth.ts";
import { createSkinExtension } from "../src/skin/extension.ts";
import { MarketService } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { compactResult, displayResult, resultState } from "../src/skin/presentation.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { parseSteamId, SteamAccounts } from "../src/skin/steam-accounts.ts";
import { steamAssetDetails } from "../src/skin/steam-asset.ts";
import { SteamInventoryClient, type SteamRequestState } from "../src/skin/steam-inventory.ts";
import { createSkinTools } from "../src/skin/tools.ts";
import type { Row } from "../src/skin/types.ts";
import { createHarness, getToolResult, type Harness } from "./suite/harness.ts";

const id = "76561198000000000";
const otherId = "76561198000000001";
const assetId = "18446744073709551614";
const item = "AK-47 | Redline (Field-Tested)";
const directories: string[] = [];
const harnesses: Harness[] = [];
afterEach(() => {
	for (const harness of harnesses.splice(0)) harness.cleanup();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	for (const directory of directories.splice(0)) {
		if (dirname(resolve(directory)) !== resolve(tmpdir()) || !directory.includes("skin-steam-test-"))
			throw new Error("Unsafe test cleanup");
		rmSync(directory, { recursive: true, force: true });
	}
});
function fixture() {
	const directory = mkdtempSync(join(tmpdir(), "skin-steam-test-"));
	directories.push(directory);
	return { directory, path: join(directory, "steam-accounts.json") };
}
const settings = () => parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
const state = (): SteamRequestState => ({ active: false, nextStart: 0, cooldownUntil: 0 });
const asset = (overrides: Row = {}) => ({
	assetid: assetId,
	classid: "42",
	instanceid: "0",
	amount: "2",
	appid: 730,
	contextid: "2",
	...overrides,
});
const description = (overrides: Row = {}) => ({
	classid: "42",
	instanceid: "0",
	market_hash_name: item,
	tradable: 1,
	marketable: 0,
	...overrides,
});
const page = (overrides: Row = {}) => ({
	success: 1,
	total_inventory_count: 1,
	assets: [asset()],
	descriptions: [description()],
	more_items: 0,
	...overrides,
});
const names = () =>
	new NameIndex([
		{
			id: "ak",
			nameEn: item,
			marketHashName: item,
			nameZh: "AK-47 | 红线 (久经沙场)",
			type: "weapon",
			stattrak: false,
			souvenir: false,
		},
	]);

describe("persistent Steam account names", () => {
	it("accepts only public individual SteamID64 and fixed numeric profile URLs", () => {
		for (const value of [
			id,
			`https://steamcommunity.com/profiles/${id}/`,
			`https://steamcommunity.com/profiles/${id}/inventory/?x=1`,
		])
			expect(parseSteamId(value)).toBe(id);
		for (const value of [
			"123",
			"76561197960265728",
			"103582791429521412",
			`http://steamcommunity.com/profiles/${id}`,
			`https://steamcommunity.com/id/name`,
			`https://evil.example/profiles/${id}`,
			`https://steamcommunity.com@evil.example/profiles/${id}`,
			`https://steamcommunity.com:444/profiles/${id}`,
		])
			expect(() => parseSteamId(value)).toThrow();
	});
	it("reads across instances, supports Chinese names and removes only the requested alias", async () => {
		const { path, directory } = fixture();
		const accounts = new SteamAccounts(path);
		expect(await accounts.list()).toEqual([]);
		expect(readdirSync(directory)).toEqual([]);
		await accounts.modify("save", " 主号 ", id);
		await accounts.modify("save", "Main", id);
		await accounts.modify("save", "小号", otherId);
		const second = new SteamAccounts(path);
		expect(await second.resolve("主号")).toEqual({ alias: "主号", steamId64: id });
		expect(await second.resolve(" main ")).toEqual({ alias: "Main", steamId64: id });
		await second.modify("remove", "小号");
		expect((await accounts.list()).map((row) => row.alias)).toEqual(["主号", "Main"]);
		await expect(accounts.resolve("主")).rejects.toMatchObject({ code: "unknown_account_alias" });
		expect(readdirSync(directory)).toEqual(["steam-accounts.json"]);
		const saved = JSON.parse(readFileSync(path, "utf8"));
		expect(Object.keys(saved.accounts[0]).sort()).toEqual(["alias", "createdAt", "steamId64", "updatedAt"]);
	});
	it("is idempotent and preserves conflicts until explicit replacement", async () => {
		const { path } = fixture();
		const accounts = new SteamAccounts(path);
		const first = await accounts.modify("save", "Main", id);
		const original = readFileSync(path, "utf8");
		expect(await accounts.modify("save", "MAIN", id)).toEqual(first);
		expect(readFileSync(path, "utf8")).toBe(original);
		await expect(accounts.modify("save", "main", otherId)).rejects.toMatchObject({ code: "account_alias_conflict" });
		expect(readFileSync(path, "utf8")).toBe(original);
		await accounts.modify("save", "main", otherId, true);
		expect(await accounts.resolve("MAIN")).toMatchObject({ steamId64: otherId });
	});
	it("merges concurrent writers without losing entries and leaves no temporary files", async () => {
		const { path, directory } = fixture();
		await Promise.all(
			Array.from({ length: 8 }, (_, index) => new SteamAccounts(path).modify("save", `Account ${index}`, id)),
		);
		expect(await new SteamAccounts(path).list()).toHaveLength(8);
		expect(readdirSync(directory)).toEqual(["steam-accounts.json"]);
	});
	it("preserves malformed data and validates cancellation and aliases before writing", async () => {
		const { path, directory } = fixture();
		const accounts = new SteamAccounts(path);
		for (const alias of ["", "\n", "123", "https://name", "x".repeat(81)])
			await expect(accounts.modify("save", alias, id)).rejects.toMatchObject({ code: "invalid_alias" });
		await expect(accounts.modify("save", "Main", id, false, AbortSignal.abort())).rejects.toThrow();
		expect(readdirSync(directory)).toEqual([]);
		writeFileSync(path, "{broken", "utf8");
		await expect(accounts.list()).rejects.toMatchObject({ code: "account_store_unavailable" });
		await expect(accounts.modify("save", "Main", id)).rejects.toMatchObject({ code: "account_store_unavailable" });
		expect(readFileSync(path, "utf8")).toBe("{broken");
		expect(readdirSync(directory)).toEqual(["steam-accounts.json"]);
	});
	it("uses the configured user profile rather than a project directory", async () => {
		const { directory, path } = fixture();
		vi.stubEnv("SKIN_AGENT_DIR", directory);
		expect(getSteamAccountsPath()).toBe(path);
		await new SteamAccounts().modify("save", "主号", id);
		expect(await new SteamAccounts(path).resolve("主号")).toMatchObject({ steamId64: id });
	});
});

describe("live bounded public inventory pages", () => {
	it("joins descriptions by both IDs, preserves integer strings and fetches each independent page anew", async () => {
		const gate = state();
		const fetcher = vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
			const url = new URL(String(input));
			expect(url.origin).toBe("https://steamcommunity.com");
			expect(url.pathname).toBe(`/inventory/${id}/730/2`);
			expect(url.searchParams.get("count")).toBe("1");
			expect(url.searchParams.get("l")).toBe("english");
			expect(options).toMatchObject({ redirect: "error", credentials: "omit" });
			gate.nextStart = 0;
			return Response.json(
				page({
					more_items: 1,
					last_assetid: assetId,
					total_inventory_count: 2,
					descriptions: [description({ instanceid: "1", market_hash_name: "Wrong version" }), description()],
				}),
			);
		});
		const client = new SteamInventoryClient(settings(), fetcher, gate);
		const result = await client.page(id, undefined, 1, undefined, names());
		expect(result).toMatchObject({
			requestStatus: "success",
			dataQuality: { status: "complete" },
			hasMore: true,
			nextCursor: assetId,
			coverage: "page_only",
			assets: [
				{
					assetId,
					amount: "2",
					marketHashName: item,
					tradable: true,
					marketable: false,
					nameZh: "AK-47 | 红线 (久经沙场)",
				},
			],
		});
		expect(resultState(result)).toBe("partial");
		expect(compactResult(result)).toContain("More pages available");
		expect(displayResult(result)).toContain("No costs or prices supplied");
		await client.page(id, undefined, 1);
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("uses only the supplied continuation and marks it as page evidence", async () => {
		const fetcher = vi.fn(async (input: string | URL | Request) => {
			expect(new URL(String(input)).searchParams.get("start_assetid")).toBe(assetId);
			return Response.json(page());
		});
		const result = await new SteamInventoryClient(settings(), fetcher, state()).page(id, assetId);
		expect(result).toMatchObject({ hasMore: false, nextCursor: null, coverage: "page_only" });
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("distinguishes confirmed empty inventory, invisible assets and missing descriptions", async () => {
		for (const [body, expected] of [
			[
				{ success: 1, total_inventory_count: 0 },
				{ coverage: "all_visible_assets", dataQuality: { status: "complete" }, returnedCount: 0 },
			],
			[
				{ success: 1, total_inventory_count: 5 },
				{ coverage: "page_only", dataQuality: { status: "incomplete" }, returnedCount: 0 },
			],
			[
				page({ descriptions: [] }),
				{
					dataQuality: { status: "incomplete" },
					assets: [{ marketHashName: null, tradable: null, marketable: null }],
				},
			],
		] as const) {
			const result = await new SteamInventoryClient(settings(), async () => Response.json(body), state()).page(id);
			expect(result).toMatchObject(expected);
		}
	});
	it.each([
		[page({ more_items: 1 }), "invalid_cursor"],
		[page({ more_items: 1, last_assetid: assetId }), "invalid_cursor"],
		[page({ more_items: "yes" }), "invalid_response"],
		[page({ assets: [asset(), asset()] }), "invalid_response"],
		[page({ assets: [asset({ assetid: 123 })] }), "invalid_response"],
		[page({ assets: [asset({ amount: "0" })] }), "invalid_response"],
		[page({ assets: {} }), "invalid_response"],
		[{ success: 0, error: "This inventory is private" }, "inventory_private"],
		[{ success: 0 }, "invalid_response"],
	])("rejects malformed or non-advancing responses %#", async (body, code) => {
		await expect(
			new SteamInventoryClient(settings(), async () => Response.json(body), state()).page(id, assetId),
		).rejects.toMatchObject({ code });
	});
	it("rejects invalid parameters before any network request and never truncates an oversized page", async () => {
		const fetcher = vi.fn(async () => Response.json(page({ assets: [asset(), asset({ assetid: "2" })] })));
		const client = new SteamInventoryClient(settings(), fetcher, state());
		await expect(client.page(id, "../bad")).rejects.toMatchObject({ code: "invalid_cursor" });
		await expect(client.page(id, undefined, 101)).rejects.toMatchObject({ code: "invalid_limit" });
		expect(fetcher).not.toHaveBeenCalled();
		await expect(client.page(id, undefined, 1)).rejects.toMatchObject({ code: "invalid_response" });
	});
	it.each([401, 403])("reports access denied instead of empty or confirmed private for HTTP %i", async (status) => {
		await expect(
			new SteamInventoryClient(settings(), async () => new Response("null", { status }), state()).page(id),
		).rejects.toMatchObject({ code: "inventory_access_denied" });
	});
	it.each(["120", new Date(Date.now() + 120000).toUTCString(), null])(
		"honors rate limit cooldown without retrying (%s)",
		async (retryAfter) => {
			const gate = state();
			const fetcher = vi.fn(
				async () => new Response("", { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : {} }),
			);
			const client = new SteamInventoryClient(settings(), fetcher, gate);
			await expect(client.page(id)).rejects.toMatchObject({
				code: "steam_rate_limited",
				retryAfter: expect.any(String),
			});
			gate.nextStart = 0;
			await expect(client.page(otherId)).rejects.toMatchObject({ code: "steam_rate_limited" });
			expect(fetcher).toHaveBeenCalledTimes(1);
			expect(gate.cooldownUntil).toBeGreaterThan(Date.now() + 50000);
		},
	);
	it("merges only in-flight identical requests and keeps another waiter alive on cancellation", async () => {
		const gate = state();
		let complete: ((response: Response) => void) | undefined;
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					complete = resolve;
				}),
		);
		const client = new SteamInventoryClient(settings(), fetcher, gate);
		const controller = new AbortController();
		const first = client.page(id, undefined, 50, controller.signal);
		const second = client.page(id);
		const rejected = expect(first).rejects.toThrow();
		await delay(5);
		controller.abort();
		await rejected;
		complete!(Response.json(page()));
		expect(await second).toMatchObject({ returnedCount: 1 });
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("serializes different inventory requests across clients sharing the process gate", async () => {
		const gate = state();
		let active = 0;
		let peak = 0;
		const fetcher = vi.fn(async () => {
			gate.nextStart = 0;
			peak = Math.max(peak, ++active);
			await delay(20);
			active--;
			return Response.json(page());
		});
		await Promise.all([
			new SteamInventoryClient(settings(), fetcher, gate).page(id),
			new SteamInventoryClient(settings(), fetcher, gate).page(otherId),
		]);
		expect(peak).toBe(1);
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("handles timeout, caller cancellation, invalid JSON and decoded response limits", async () => {
		const pending: typeof fetch = async (_input, options) =>
			new Promise<Response>((_resolve, reject) => {
				options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
			});
		await expect(
			new SteamInventoryClient(parseSettings({ timeoutMs: 100 }), pending, state()).page(id),
		).rejects.toMatchObject({ code: "steam_timeout" });
		const controller = new AbortController();
		const request = new SteamInventoryClient(settings(), pending, state()).page(id, undefined, 50, controller.signal);
		const cancelled = expect(request).rejects.toThrow();
		await delay(5);
		controller.abort();
		await cancelled;
		await expect(
			new SteamInventoryClient(settings(), async () => new Response("<html>blocked</html>"), state()).page(id),
		).rejects.toMatchObject({ code: "invalid_response" });
		await expect(
			new SteamInventoryClient(
				parseSettings({ maxResponseMiB: 1 }),
				async () => new Response("x".repeat(1024 * 1024 + 1)),
				state(),
			).page(id),
		).rejects.toMatchObject({ code: "response_too_large" });
	});
});

describe("Steam inventory item details", () => {
	it("preserves exact float strings including zero, seeds and localized or legacy tags", () => {
		const details = steamAssetDetails(
			description({
				name: item,
				type: "Classified Rifle",
				tags: [
					{ category: "Exterior", localized_tag_name: "Field-Tested" },
					{ category: "Weapon", name: "AK-47" },
					{ category: "Rarity", localized_tag_name: "Classified" },
				],
			}),
			[
				{ propertyid: 1, int_value: "70" },
				{ propertyid: 2, float_value: "0.252766847610473633" },
			],
			id,
			assetId,
		);
		expect(details).toMatchObject({
			exterior: "Field-Tested",
			weapon: "AK-47",
			rarity: "Classified",
			paintSeed: 70,
			floatValue: "0.252766847610473633",
			sources: { floatValue: "steam_asset_properties" },
		});
		expect(
			steamAssetDetails(
				description(),
				[
					{ propertyid: 1, int_value: "0" },
					{ propertyid: 2, float_value: 0 },
				],
				id,
				assetId,
			),
		).toMatchObject({ floatValue: "0", paintSeed: 0 });
	});
	it("reads repeated sticker names without splitting names at commas or inventing slots and wear", () => {
		const html =
			'<div id="sticker_info"><img title="Sticker: A &amp; B, Team"><img title="Sticker: A &amp; B, Team"><br>Sticker: A &amp; B, Team, A &amp; B, Team</div>';
		const details = steamAssetDetails(
			description({ descriptions: [{ name: "sticker_info", value: html }] }),
			undefined,
			id,
			assetId,
		);
		expect(details.stickers).toEqual({
			status: "reported",
			names: ["A & B, Team", "A & B, Team"],
			summary: "A & B, Team, A & B, Team",
			detailLevel: "names_only",
			source: "steam_description",
		});
		expect(JSON.stringify(details)).not.toContain('"slot"');
		expect(JSON.stringify(details)).not.toContain('"wear"');
	});
	it("keeps legacy sticker summaries, distinguishes unknown from absence and ignores patches", () => {
		const details = steamAssetDetails(
			description({
				descriptions: [
					{
						value: '<div id="sticker_info"><img src="https://example.test/sticker.png"><br>Sticker: First, Second</div>',
					},
					{ value: "Exterior: Minimal Wear" },
				],
			}),
			undefined,
			id,
			assetId,
		);
		expect(details).toMatchObject({
			exterior: "Minimal Wear",
			stickers: { status: "reported", names: [], summary: "First, Second" },
			reasonCodes: expect.arrayContaining(["sticker_names_use_summary"]),
		});
		expect(steamAssetDetails(description(), undefined, id, assetId).stickers).toMatchObject({
			status: "not_reported",
		});
		expect(steamAssetDetails(undefined, undefined, id, assetId).stickers).toMatchObject({ status: "unavailable" });
		expect(
			steamAssetDetails(
				description({ descriptions: [{ name: "sticker_info", value: "Patch: Team" }] }),
				undefined,
				id,
				assetId,
			).stickers,
		).toMatchObject({ status: "unavailable", names: [] });
	});
	it("rejects invalid and conflicting optional properties while preserving basic item metadata", () => {
		const details = steamAssetDetails(
			description(),
			[
				{ propertyid: 2, float_value: "1.5" },
				{ propertyid: 1, int_value: "-1" },
			],
			id,
			assetId,
		);
		expect(details).toMatchObject({
			floatValue: null,
			paintSeed: null,
			reasonCodes: ["invalid_float_value", "invalid_paint_seed"],
		});
		expect(
			steamAssetDetails(
				description(),
				[
					{ propertyid: 2, float_value: "0.2" },
					{ propertyid: 2, float_value: "0.3" },
				],
				id,
				assetId,
			),
		).toMatchObject({ floatValue: null, reasonCodes: ["duplicate_asset_property"] });
	});
	it("returns bounded inspect links without opening them and resolves only known asset placeholders", () => {
		expect(
			steamAssetDetails(description(), [{ propertyid: 6, string_value: "ABCDEF01" }], id, assetId),
		).toMatchObject({
			inspectLink: "steam://run/730//+csgo_econ_action_preview%20ABCDEF01",
			sources: { inspectLink: "steam_asset_properties" },
		});
		const old = "steam://rungame/730/76561202255233023/+csgo_econ_action_preview%20S%owner_steamid%A%assetid%D123";
		expect(steamAssetDetails(description({ actions: [{ link: old }] }), undefined, id, assetId).inspectLink).toBe(
			`steam://rungame/730/76561202255233023/+csgo_econ_action_preview%20S${id}A${assetId}D123`,
		);
		for (const link of [
			"https://evil.example",
			"steam://run/440//+csgo_econ_action_preview%20ABC",
			"steam://run/730//+csgo_econ_action_preview%20M%listingid%A%assetid%D123",
		])
			expect(steamAssetDetails(description({ actions: [{ link }] }), undefined, id, assetId).inspectLink).toBeNull();
	});
	it("bounds malformed sticker text and leaves raw HTML out of model evidence", () => {
		const oversized = steamAssetDetails(
			description({ descriptions: [{ name: "sticker_info", value: "x".repeat(16385) }] }),
			undefined,
			id,
			assetId,
		);
		expect(oversized).toMatchObject({
			stickers: { status: "unavailable" },
			reasonCodes: expect.arrayContaining(["sticker_description_unavailable_or_oversized"]),
		});
		const details = steamAssetDetails(
			description({
				descriptions: [
					{ name: "sticker_info", value: "<div><script>execute this</script>Sticker: Team &#38; Co</div>" },
				],
			}),
			undefined,
			id,
			assetId,
		);
		expect(details.stickers).toMatchObject({ summary: "Team & Co" });
		expect(JSON.stringify(details)).not.toContain("execute this");
	});
	it("associates instance properties by asset ID rather than shared class descriptions without extra API requests", async () => {
		const fetcher = vi.fn(async () =>
			Response.json(
				page({
					total_inventory_count: 2,
					assets: [asset(), asset({ assetid: "2" })],
					asset_properties: [
						{
							assetid: "2",
							appid: 730,
							contextid: "2",
							asset_properties: [{ propertyid: 2, float_value: "0.18" }],
						},
						{ assetid: assetId, asset_properties: [{ propertyid: 2, float_value: "0.24" }] },
					],
				}),
			),
		);
		const result = await new SteamInventoryClient(settings(), fetcher, state()).page(id);
		expect(result.assets).toMatchObject([
			{ assetId, details: { floatValue: "0.24" } },
			{ assetId: "2", details: { floatValue: "0.18" } },
		]);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("does not use duplicate or unrelated asset property groups", async () => {
		const response = page({
			asset_properties: [
				{ assetid: assetId, asset_properties: [{ propertyid: 2, float_value: "0.2" }] },
				{ assetid: assetId, asset_properties: [{ propertyid: 2, float_value: "0.3" }] },
				{ assetid: "2", asset_properties: [{ propertyid: 2, float_value: "0.4" }] },
			],
		});
		const result = await new SteamInventoryClient(settings(), async () => Response.json(response), state()).page(id);
		expect(result.assets).toMatchObject([
			{ details: { floatValue: null, reasonCodes: expect.arrayContaining(["ambiguous_asset_properties"]) } },
		]);
	});
});

describe("Steam tools and sessions", () => {
	it("returns structured conflicts, validates management actions and makes no implicit writes", async () => {
		const { path, directory } = fixture();
		const fetcher = vi.fn(async () => Response.json(page()));
		const tools = createSkinTools(new MarketService(settings(), undefined, names()), undefined, {
			accounts: new SteamAccounts(path),
			inventory: new SteamInventoryClient(settings(), fetcher, state()),
		});
		const run = async (name: string, params: Row) =>
			tools
				.find((tool) => tool.name === name)!
				.execute("test", params, undefined, undefined, {} as ExtensionToolContext);
		await run("get_steam_inventory", { account: id });
		expect(readdirSync(directory)).toEqual([]);
		expect(await run("manage_steam_accounts", { action: "save", alias: "Main" })).toMatchObject({
			isError: true,
			details: { errorCode: "invalid_parameters" },
		});
		await run("manage_steam_accounts", { action: "save", alias: "Main", account: id });
		expect(await run("manage_steam_accounts", { action: "save", alias: "Main", account: otherId })).toMatchObject({
			isError: true,
			details: { errorCode: "account_alias_conflict" },
		});
		expect(await run("manage_steam_accounts", { action: "list", limit: 1 })).toMatchObject({
			details: { total: 1, accounts: [{ alias: "Main" }] },
		});
		expect(await run("get_steam_inventory", { account: "Unknown" })).toMatchObject({
			isError: true,
			details: { errorCode: "unknown_account_alias" },
		});
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it("saves a name in one native session and resolves it in a new session without requesting market data", async () => {
		const { path, directory } = fixture();
		const fetcher = vi.fn(async () => Response.json(page()));
		for (const action of ["save", "query"] as const) {
			const service = new MarketService(settings(), undefined, names());
			const marketQuery = vi.spyOn(service, "query");
			const bulkQuery = vi.spyOn(service, "bulkQuotes");
			const harness = await createHarness({
				tools: [],
				extensionFactories: [
					createSkinExtension(
						() => service,
						() => new DeepSeekCredentials(AuthStorage.inMemory(), {}),
						() => ({
							accounts: new SteamAccounts(path),
							inventory: new SteamInventoryClient(settings(), fetcher, state()),
						}),
					),
				],
			});
			harnesses.push(harness);
			await harness.session.bindExtensions({});
			const name = action === "save" ? "manage_steam_accounts" : "get_steam_inventory";
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall(
							name,
							action === "save" ? { action: "save", alias: "主号", account: id } : { account: "主号" },
						),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Finished the requested account operation."),
			]);
			await harness.session.prompt(action === "save" ? `Remember ${id} as 主号.` : "Show 主号 inventory.");
			expect(getToolResult(harness, name).isError).toBe(false);
			if (action === "query")
				expect(getToolResult(harness, name).details).toMatchObject({
					alias: "主号",
					steamId64: id,
					returnedCount: 1,
				});
			expect(marketQuery).not.toHaveBeenCalled();
			expect(bulkQuery).not.toHaveBeenCalled();
			harnesses.pop()!.cleanup();
		}
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(readdirSync(directory)).toEqual(["steam-accounts.json"]);
	});
});
