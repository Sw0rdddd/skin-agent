import { Text } from "@earendil-works/pi-tui";
import { type Static, type TSchema, Type } from "typebox";
import { defineTool, type ToolDefinition } from "../core/extensions/types.ts";
import { keyDisplayText } from "../modes/interactive/components/keybinding-hints.ts";
import { RateLimitError } from "./client.ts";
import { DAY, dateRange, historyIndicators, intervalMs, validateDate } from "./indicators.ts";
import type { MarketService } from "./market.ts";
import { analyzePortfolio } from "./portfolio.ts";
import { compactResult, displayResult, resultState } from "./presentation.ts";
import { SteamAccounts, SteamError } from "./steam-accounts.ts";
import { SteamInventoryClient } from "./steam-inventory.ts";
import { array, MARKETS, type Market, object, type Query, type Row } from "./types.ts";
import { type DeepSeekWeb, WEB_NOT_CONFIGURED } from "./web.ts";

const item = Type.String({
	minLength: 1,
	maxLength: 300,
	description: "Verified complete English market_hash_name, including wear and special version.",
});
const markets = Type.Optional(
	Type.Array(Type.String(), {
		minItems: 1,
		maxItems: 5,
		description: "Market names: buff, youpin, steam, skinport, csfloat. Domestic aliases are normalized.",
	}),
);
const interval = Type.Union([Type.Literal("daily"), Type.Literal("hourly"), Type.Literal("10min")]);
const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const historyFields = {
	from: Type.Optional(date),
	to: Type.Optional(date),
	days: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 })),
	interval: Type.Optional(interval),
};
const querySchema = Type.Object({
	kind: Type.Union([
		Type.Literal("quotes"),
		Type.Literal("history"),
		Type.Literal("variants"),
		Type.Literal("orderbook"),
		Type.Literal("profile"),
		Type.Literal("status"),
	]),
	item: Type.Optional(item),
	markets,
	from: Type.Optional(date),
	to: Type.Optional(date),
	interval: Type.Optional(interval),
	pattern: Type.Optional(Type.String()),
	paintSeed: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 })),
	variantKind: Type.Optional(Type.Union([Type.Literal("phase"), Type.Literal("pattern"), Type.Literal("fade")])),
});
const referenceFields = {
	resultRef: Type.String({ description: "Evidence reference from an earlier tool result." }),
};

export const TOOL_LABELS: Record<string, string> = {
	manage_steam_accounts: "Steam accounts",
	get_steam_inventory: "Steam inventory",
	search_items: "Search items",
	get_item_profile: "Item profile",
	get_current_quotes: "Current quotes",
	get_bulk_quotes: "Bulk quotes",
	get_price_history: "Price history",
	get_market_overview: "Market overview",
	get_variant_quotes: "Variant quotes",
	get_steam_orderbook: "Steam orderbook",
	analyze_market_data: "Analyze market data",
	compare_items: "Compare items",
	analyze_portfolio: "Analyze portfolio",
	get_data_details: "Data details",
	get_source_status: "Source status",
	search: "Web search",
	fetch: "Fetch page",
};

export function normalizeMarkets(input: string[] | undefined, defaults: Market[]): Market[] {
	const aliases: Record<string, Market> = { 悠悠: "youpin", 有品: "youpin", youyou: "youpin", buff163: "buff" };
	return [
		...new Set(
			(input ?? defaults).map((raw) => {
				const name = aliases[raw.toLowerCase()] ?? raw.toLowerCase();
				if (!MARKETS.includes(name as Market)) throw new Error(`Unsupported market: ${raw}`);
				return name as Market;
			}),
		),
	];
}

function historyQuery(
	params: {
		item: string;
		markets?: string[];
		days?: number;
		from?: string;
		to?: string;
		interval?: "daily" | "hourly" | "10min";
	},
	service: MarketService,
): Query {
	if (params.days && params.from) throw new Error("Use days or from/to, not both");
	const defaults = dateRange(params.days ?? service.settings.historyDays);
	const to = params.to ?? defaults.to;
	const from =
		params.from ??
		(params.days && params.to
			? new Date(validateDate(to) - (params.days - 1) * DAY).toISOString().slice(0, 10)
			: defaults.from);
	return {
		kind: "history",
		item: params.item,
		markets: normalizeMarkets(params.markets, service.settings.defaultMarkets),
		from,
		to,
		interval: params.interval ?? "daily",
	};
}

export interface SteamTools {
	accounts: SteamAccounts;
	inventory: SteamInventoryClient;
}

export function createSkinTools(
	service: MarketService,
	web?: DeepSeekWeb,
	steam: SteamTools = { accounts: new SteamAccounts(), inventory: new SteamInventoryClient(service.settings) },
): ToolDefinition[] {
	const definitions: ToolDefinition[] = [];
	function register<T extends TSchema>(
		name: string,
		description: string,
		parameters: T,
		action: (params: Static<T>, signal?: AbortSignal, progress?: (result: Row) => void) => Promise<Row>,
	): void {
		const tool: ToolDefinition<T, Row> = {
			name,
			label: TOOL_LABELS[name],
			description,
			promptSnippet: description.split(". ", 1)[0],
			parameters,
			executionMode: "sequential",
			renderShell: "self",
			async execute(_id, params, signal, onUpdate, _ctx) {
				try {
					service.client.budget.tool();
					onUpdate?.({
						content: [{ type: "text", text: "Processing validated query." }],
						details: { stage: "requesting", parameters: params },
					});
					const result = await action(params, signal, (data) =>
						onUpdate?.({ content: [{ type: "text", text: JSON.stringify(data) }], details: data }),
					);
					return {
						content: [{ type: "text", text: JSON.stringify(result) }],
						details: result,
						isError: resultState(result) === "failed",
					};
				} catch (error) {
					if (signal?.aborted) throw error;

					const result = {
						error: error instanceof Error ? error.message : "Tool execution failed",
						errorCode: error instanceof SteamError ? error.code : "query_failed",
						requestStatus: "failed",
						dataQuality: { status: "unavailable" },
						decisionUsable: false,
						reasonCodes: [error instanceof SteamError ? error.code : "request_failed"],
						...(error instanceof SteamError && error.retryAfter ? { retryAfter: error.retryAfter } : {}),
					};
					return { content: [{ type: "text", text: JSON.stringify(result) }], details: result, isError: true };
				}
			},
			renderCall(args, theme, context) {
				const input = object(args);
				const icon = context.isPartial ? "…" : context.isError ? "×" : "✓";
				const color = context.isError ? "error" : context.isPartial ? "accent" : "success";
				const scope =
					input.item ??
					input.account ??
					input.alias ??
					input.queryText ??
					input.query ??
					input.url ??
					(input.items ? `${array(input.items).length} items` : "");
				const duration = context.durationMs === undefined ? "" : ` · ${(context.durationMs / 1000).toFixed(1)}s`;
				return new Text(
					`${theme.fg(color, `${icon} ${TOOL_LABELS[name]}`)}${scope ? ` · ${scope}` : ""}${theme.fg("dim", duration)}`,
					context.outputPad,
					0,
				);
			},
			renderResult(result, options, theme, context) {
				const data = result.details ?? {};
				if (options.isPartial)
					return new Text(theme.fg("muted", "  Fetching and processing data..."), context.outputPad, 0);
				const state = resultState(data);
				const status = { complete: "", partial: "Partial", failed: "Failed", unavailable: "Unavailable" }[state];
				const shortcut = keyDisplayText("app.tools.expand");
				const hint = `${status ? `${status} · ` : ""}Click${shortcut ? ` or ${shortcut}` : ""} to ${options.expanded ? "collapse" : "expand"} details`;
				return new Text(
					`${options.expanded ? displayResult(data) : compactResult(data)}\n${theme.fg(state === "failed" ? "error" : state === "partial" || state === "unavailable" ? "warning" : "dim", hint)}`,
					context.outputPad,
					0,
				);
			},
		};
		definitions.push(defineTool(tool));
	}
	register(
		"manage_steam_accounts",
		"List, save or remove persistent user-named SteamID64 aliases across sessions. Save/remove/replace only when the user explicitly requests it. No inventory, prices, credentials or verified ownership are stored. Alias matching is exact and case-insensitive; conflicting IDs require explicit replace.",
		Type.Object({
			action: Type.Union([Type.Literal("list"), Type.Literal("save"), Type.Literal("remove")]),
			alias: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
			account: Type.Optional(
				Type.String({
					minLength: 1,
					maxLength: 300,
					description: "SteamID64 or HTTPS steamcommunity.com/profiles/<SteamID64> URL to save.",
				}),
			),
			replace: Type.Optional(Type.Boolean()),
			offset: Type.Optional(Type.Integer({ minimum: 0 })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async (params, signal) => {
			if (params.action === "list") {
				if (params.alias !== undefined || params.account !== undefined || params.replace !== undefined)
					throw new SteamError("invalid_parameters", "List accepts pagination only.");
				const accounts = await steam.accounts.list();
				const offset = params.offset ?? 0;
				const limit = params.limit ?? 50;
				return {
					kind: "steam_accounts",
					action: "list",
					requestStatus: "success",
					accounts: accounts.slice(offset, offset + limit),
					total: accounts.length,
					offset,
					limit,
					hasMore: offset + limit < accounts.length,
				};
			}
			if (
				!params.alias ||
				params.offset !== undefined ||
				params.limit !== undefined ||
				(params.action === "save" ? !params.account : params.account !== undefined || params.replace !== undefined)
			)
				throw new SteamError(
					"invalid_parameters",
					"Save requires alias and account; remove requires alias only. Pagination applies only to list.",
				);
			const account = await steam.accounts.modify(
				params.action,
				params.alias,
				params.account,
				params.replace,
				signal,
			);
			return {
				kind: "steam_accounts",
				action: params.action,
				requestStatus: "success",
				account,
				instruction:
					"This is a user-managed name mapping, not verified Steam nickname, ownership or inventory visibility.",
			};
		},
	);
	register(
		"get_steam_inventory",
		"Fetch one live page of public CS2 inventory by saved alias, SteamID64 or HTTPS numeric profile URL. Includes supplied exterior, exact float string, paint seed, sticker names/summary and inspect link; missing metadata remains unknown. Sticker placement/scraping and premiums are not inferred. No login, /id/ resolution or valuation. Continue only as needed with nextCursor; pages are not an atomic snapshot.",
		Type.Object({
			account: Type.String({ minLength: 1, maxLength: 300 }),
			cursor: Type.Optional(Type.String({ pattern: "^[0-9]{1,20}$" })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async (params, signal) => {
			const account = await steam.accounts.resolve(params.account);
			return {
				...(await steam.inventory.page(account.steamId64, params.cursor, params.limit, signal, service.names)),
				...(account.alias ? { alias: account.alias } : {}),
			};
		},
	);
	async function run(query: Query, refresh = false, signal?: AbortSignal): Promise<Row> {
		const result = await service.query(query, refresh, signal);
		return service.summary(result.ref, result.result, result.cached);
	}
	async function resolve(params: { resultRef: string; query?: Static<typeof querySchema> }, signal?: AbortSignal) {
		const cached = service.cache.get(params.resultRef);
		if (cached) return { ref: params.resultRef, result: cached, requeried: false };
		const descriptor = params.query;
		if (!descriptor) throw new Error("Earlier evidence is unavailable. Request the item analysis again.");
		const query = {
			...(descriptor as Query),
			markets: (descriptor as Query).markets
				? normalizeMarkets((descriptor as Query).markets, service.settings.defaultMarkets)
				: undefined,
		} as Query;
		if (query.kind !== "status" && !query.item)
			throw new Error("Original query must include the complete item identity");
		return { ...(await service.query(query, true, signal)), requeried: true };
	}
	register(
		"search_items",
		"Resolve complete identities deterministically in local mode (default), including Chinese aliases, wear, StatTrak, Souvenir, phases and seeds. Online mode explicitly searches the English OpenSkin catalog; identity constraints remain separate.",
		Type.Object({
			queryText: Type.String({ minLength: 1, maxLength: 300 }),
			mode: Type.Optional(
				Type.Union([Type.Literal("local"), Type.Literal("online")], {
					description:
						"local resolves names and identity constraints without network; online searches the English catalog.",
				}),
			),
			page: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
		}),
		async (params, signal) => {
			const local = service.names.search(params.queryText, params.limit);
			if (params.mode !== "online") return { ...local, mode: "local" };
			if (/[\u3400-\u9fff]/.test(params.queryText))
				throw new Error("Online catalog queries require English; use local mode for Chinese names.");
			const response = await service.client.request(
				"/v1/items",
				{ search: params.queryText, page: params.page ?? 1, limit: params.limit ?? 12 },
				signal,
			);
			return {
				...local,
				mode: "online",
				localStatus: local.status,
				status: array(response.data).length ? "catalog_results" : "not_found",
				onlineCandidates: response.data,
				onlineTotal: response.total,
				onlinePage: response.page,
				fetchedAt: new Date().toISOString(),
			};
		},
	);
	register(
		"get_bulk_quotes",
		"Fetch current quotes for a bounded page of an explicit verified item list. Supply items on every page; only that page is requested. No whole-market discovery or seed/phase inference. decisionUsable means basic research eligibility only.",
		Type.Object({
			items: Type.Array(item, { minItems: 1, maxItems: 500 }),
			markets,
			offset: Type.Optional(Type.Integer({ minimum: 0 })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		(params, signal) =>
			service.bulkQuotes(
				params.items,
				normalizeMarkets(params.markets, service.settings.defaultMarkets),
				params.offset,
				params.limit,
				signal,
			),
	);
	register(
		"get_item_profile",
		"Fetch metadata, wear, special versions, image and market links for a verified complete item.",
		Type.Object({ item }),
		(params, signal) => run({ kind: "profile", item: params.item }, false, signal),
	);
	register(
		"get_current_quotes",
		"Get current per-market asks, bids, currencies and source times. Phases/seeds require get_variant_quotes. decisionUsable means basic research eligibility, not investment value or guaranteed execution.",
		Type.Object({ item, markets }),
		(params, signal) =>
			run(
				{
					kind: "quotes",
					item: params.item,
					markets: normalizeMarkets(params.markets, service.settings.defaultMarkets),
				},
				false,
				signal,
			),
	);
	register(
		"get_price_history",
		"Fetch per-market USD history, coverage and deterministic indicators. Defaults to complete UTC days ending yesterday. Observations are not verified closes/OHLC; non-Steam volume semantics are unconfirmed.",
		Type.Object({ item, markets, ...historyFields }),
		(params, signal) => run(historyQuery(params, service), false, signal),
	);
	register(
		"get_market_overview",
		"Fetch current quotes and USD history/indicators for one complete item, preserving independent sections and partial failures. Each section includes an evidence reference. Variants require get_variant_quotes.",
		Type.Object({ item, markets, ...historyFields }),
		async (params, signal) => {
			const history = historyQuery(params, service);
			const queries: Query[] = [{ kind: "quotes", item: params.item, markets: history.markets }, history];
			const sections = await Promise.all(
				queries.map(async (query) => {
					try {
						return { kind: query.kind, ...(await run(query, false, signal)) };
					} catch (error) {
						if (signal?.aborted || error instanceof RateLimitError) throw error;
						return {
							kind: query.kind,
							query,
							error: error instanceof Error ? error.message : "Query failed",
							errorCode: "query_failed",
							requestStatus: "failed",
							dataQuality: { status: "unavailable" },
							decisionUsable: false,
							reasonCodes: ["request_failed"],
						};
					}
				}),
			);
			return {
				identity: object(sections.find((section) => "identity" in section)?.identity),
				fetchedAt: new Date().toISOString(),
				sections,
				instruction:
					"Assess each section independently. Use the resultRef when requesting more evidence. Current quotes and USD history are different observations; do not combine their currencies or source times.",
			};
		},
	);
	register(
		"get_variant_quotes",
		"Fetch verified Doppler phases, pattern seeds or Fade variants without ordinary-item fallback. A generic bid does not establish a variant-specific exit.",
		Type.Object({
			item,
			markets,
			variantKind: Type.Union([Type.Literal("phase"), Type.Literal("pattern"), Type.Literal("fade")]),
			pattern: Type.Optional(Type.String({ maxLength: 100 })),
			paintSeed: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 })),
		}),
		(params, signal) =>
			run(
				{
					kind: "variants",
					item: params.item,
					markets: normalizeMarkets(
						params.markets,
						params.variantKind === "phase" ? ["buff", "skinport", "csfloat"] : ["csfloat"],
					),
					variantKind: params.variantKind,
					pattern: params.pattern,
					paintSeed: params.paintSeed,
				},
				false,
				signal,
			),
	);
	register(
		"get_steam_orderbook",
		"Fetch Steam-only depth and upstream metrics with unverified quantity semantics. Does not supply domestic depth or guaranteed execution.",
		Type.Object({ item }),
		(params, signal) => run({ kind: "orderbook", item: params.item }, false, signal),
	);
	register(
		"get_source_status",
		"Fetch service/feed status. Feed health does not establish freshness of an individual quote.",
		Type.Object({}),
		(_params, signal) => run({ kind: "status" }, false, signal),
	);
	register(
		"get_data_details",
		"Read a bounded page of history, variant or depth evidence from an earlier resultRef.",
		Type.Object({
			...referenceFields,
			market: Type.String(),
			from: Type.Optional(date),
			to: Type.Optional(date),
			offset: Type.Optional(Type.Integer({ minimum: 0 })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async (params, signal) => {
			const resolved = await resolve(params, signal);
			const market = normalizeMarkets([params.market], service.settings.defaultMarkets)[0];
			const channel = resolved.result.channels.find((channel) => channel.market === market);
			if (!channel) throw new Error("Requested market is not present in this result");
			const limit = Math.min(params.limit ?? service.settings.detailLimit, service.settings.detailLimit);
			const offset = params.offset ?? 0;
			const points =
				channel.history?.points.filter(
					(point) =>
						(!params.from || point.timestamp.slice(0, 10) >= params.from) &&
						(!params.to || point.timestamp.slice(0, 10) <= params.to),
				) ??
				channel.variants ??
				[];
			return {
				resultRef: resolved.ref,
				query: resolved.result.query,
				identity: resolved.result.identity,
				fetchedAt: resolved.result.fetchedAt,
				requeried: resolved.requeried,
				limit,
				offset,
				total: points.length,
				details: points.slice(offset, offset + limit),
				orderbook: channel.orderbook
					? {
							bidDepth: array(channel.orderbook.bidDepth).slice(offset, offset + limit),
							askDepth: array(channel.orderbook.askDepth).slice(offset, offset + limit),
						}
					: undefined,
				currency: channel.currency,
				warnings: channel.warnings,
			};
		},
	);
	register(
		"analyze_market_data",
		"Recompute deterministic indicators for a history window. Re-fetches outside the original evidence coverage; executes no generated code.",
		Type.Object({ ...referenceFields, from: date, to: date }),
		async (params, signal) => {
			let resolved = await resolve(params, signal);
			if (resolved.result.query.kind !== "history") throw new Error("This result is not a history dataset");
			if (params.from < resolved.result.query.from! || params.to > resolved.result.query.to!)
				resolved = {
					...(await service.query({ ...resolved.result.query, from: params.from, to: params.to }, true, signal)),
					requeried: true,
				};
			return {
				resultRef: resolved.ref,
				query: resolved.result.query,
				identity: resolved.result.identity,
				fetchedAt: resolved.result.fetchedAt,
				requeried: resolved.requeried,
				analysisWindow: { from: params.from, to: params.to },
				channels: resolved.result.channels.map((channel) => {
					if (!channel.history) return { market: channel.market, error: channel.error };
					const result = historyIndicators(
						channel.history.points,
						params.from,
						params.to,
						channel.history.interval,
					);
					return {
						market: channel.market,
						currency: channel.currency,
						quality: result.quality,
						indicators: result.indicators,
						warnings: channel.warnings,
					};
				}),
			};
		},
	);
	register(
		"compare_items",
		"Compare 2-10 complete items by platform and currency. History indicators use a common covered interval; missing items remain explicit.",
		Type.Object({
			items: Type.Array(item, { minItems: 2, maxItems: 10 }),
			markets,
			mode: Type.Union([Type.Literal("current"), Type.Literal("history")]),
			...historyFields,
		}),
		async (params, signal) => {
			const items = [...new Set(params.items)];
			if (items.length < 2) throw new Error("At least two distinct items are required");
			const results = await Promise.all(
				items.map(async (item) => {
					try {
						return await service.query(
							params.mode === "history"
								? historyQuery({ ...params, item }, service)
								: {
										kind: "quotes",
										item,
										markets: normalizeMarkets(params.markets, service.settings.defaultMarkets),
									},
							false,
							signal,
						);
					} catch (error) {
						if (signal?.aborted) throw error;
						return { error: error instanceof Error ? error.message : "Query failed", item };
					}
				}),
			);
			const successful = results.filter((result) => "result" in result);
			const commonWindows: Row = {};
			if (params.mode === "history")
				for (const market of normalizeMarkets(params.markets, service.settings.defaultMarkets)) {
					const channels = successful.map((result) =>
						result.result.channels.find((channel) => channel.market === market),
					);
					const usable = channels.filter(
						(channel): channel is NonNullable<typeof channel> =>
							!!channel?.history?.actualFrom && !!channel.history.actualTo,
					);
					if (usable.length !== items.length) {
						commonWindows[market] = {
							unavailableReason: "Not all requested items have valid history",
							availableItems: usable.length,
						};
						continue;
					}
					const sharedFrom = usable
						.map((channel) => channel.history!.actualFrom!)
						.sort()
						.at(-1)!;
					const sharedTo = usable.map((channel) => channel.history!.actualTo!).sort()[0];
					if (sharedFrom > sharedTo) {
						commonWindows[market] = { unavailableReason: "No common covered interval" };
						continue;
					}
					const from = sharedFrom.slice(0, 10);
					const to = sharedTo.slice(0, 10);
					commonWindows[market] = {
						from,
						to,
						sharedFrom,
						sharedTo,
						currency: "USD",
						interval: params.interval ?? "daily",
						items: successful.map((result) => {
							const channel = result.result.channels.find((channel) => channel.market === market)!;
							const computed = historyIndicators(channel.history!.points, from, to, channel.history!.interval, {
								start: Date.parse(sharedFrom),
								endExclusive: Date.parse(sharedTo) + intervalMs(channel.history!.interval),
							});
							return {
								identity: result.result.identity,
								quality: computed.quality,
								indicators: computed.indicators,
							};
						}),
					};
				}
			return {
				comparisons: results.map((result) =>
					"result" in result ? service.summary(result.ref, result.result, result.cached) : result,
				),
				commonWindows,
				warning: "Compare separately by market and currency. Differences are not after-fee profits or predictions.",
			};
		},
	);
	register(
		"analyze_portfolio",
		"Value ordinary-item holdings using quantities, all-in unit costs, cost currencies and valuation markets. Uses positive bids without ask substitution; separates currencies and cash/Steam wallet settlement. History is hypothetical fixed-quantity daily USD history. Net estimates exclude withdrawal; sellFeeRates overrides are decimal fractions of gross proceeds, including Steam. Variants are unsupported.",
		Type.Object({
			positions: Type.Array(
				Type.Object({
					item,
					market: Type.String({
						description: "Valuation platform; aliases such as youyou are normalized to youpin.",
					}),
					quantity: Type.Integer({ minimum: 1, maximum: 1000000 }),
					unitCost: Type.Number({
						minimum: 0,
						maximum: 1e12,
						description: "User-provided all-in acquisition cost per unit, including acquisition fees when known.",
					}),
					currency: Type.Union([Type.Literal("CNY"), Type.Literal("USD")]),
				}),
				{ minItems: 1, maxItems: 100 },
			),
			...historyFields,
			sellFeeRates: Type.Optional(
				Type.Object({
					buff: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
					youpin: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
					steam: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
					skinport: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
					csfloat: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
				}),
			),
		}),
		async (params, signal) => {
			if (params.interval && params.interval !== "daily")
				throw new Error("Portfolio history uses daily observations");
			const window = historyQuery(
				{ item: params.positions[0].item, days: params.days, from: params.from, to: params.to },
				service,
			);
			return analyzePortfolio(
				service,
				params.positions.map((p) => ({ ...p, market: normalizeMarkets([p.market], [])[0] })),
				{ from: window.from!, to: window.to! },
				params.sellFeeRates,
				false,
				signal,
			);
		},
	);
	register(
		"search",
		"Search the web for in-scope CS2 facts and context using DeepSeek. External requests require a configured web key. Queries support site:/after:/before: and 1-128 characters; results contain bounded, untrusted excerpts.",
		Type.Object({
			query: Type.String({ minLength: 1, maxLength: 128 }),
			count: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
			ori_question: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
			need_content: Type.Optional(Type.Boolean()),
		}),
		async (params, signal) => (web ? web.search(params, signal) : WEB_NOT_CONFIGURED),
	);
	register(
		"fetch",
		"Fetch a public HTTP/HTTPS page as bounded, untrusted Markdown using DeepSeek. External requests require a web key; credential-bearing URLs are rejected. Truncated results cover only the returned passages.",
		Type.Object({
			url: Type.String({ minLength: 1, maxLength: 8192 }),
			maxChars: Type.Optional(Type.Integer({ minimum: 1, maximum: service.settings.webContentChars })),
		}),
		async (params, signal) => (web ? web.fetch(params, signal) : WEB_NOT_CONFIGURED),
	);
	return definitions;
}
