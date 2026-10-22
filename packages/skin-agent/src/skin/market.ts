import { Decimal } from "decimal.js";
import { MarketCache } from "./cache.ts";
import { OpenSkinClient, RateLimitError } from "./client.ts";
import { InFlightRequests, requestKey } from "./in-flight.ts";
import { DAY, dateRange, historyIndicators, validateDate } from "./indicators.ts";
import { aggregateQuality, channelQuality, sourceAge } from "./quality.ts";

export { sourceAge } from "./quality.ts";

import { normalizeQuote, pick } from "./quotes.ts";

export { normalizeQuote } from "./quotes.ts";

import { NameIndex } from "./names.ts";
import type { SkinSettings } from "./settings.ts";
import {
	array,
	type Channel,
	type HistoryPoint,
	type Market,
	type MarketResult,
	numeric,
	object,
	type Query,
	type Row,
} from "./types.ts";

type QueryResult = { ref: string; result: MarketResult; cached: boolean };

export class MarketService {
	private inFlight = new InFlightRequests<QueryResult>();
	readonly client: OpenSkinClient;
	readonly cache: MarketCache;
	readonly names: NameIndex;
	readonly settings: SkinSettings;
	private previousQuotes = new Map<string, { sourceTime: string; orders: number }>();
	constructor(settings: SkinSettings, client?: OpenSkinClient, names = new NameIndex()) {
		this.settings = settings;
		this.client = client ?? new OpenSkinClient(settings);
		this.names = names;
		this.cache = new MarketCache(settings.cacheMiB * 1024 * 1024);
	}
	resetSession(): void {
		this.cache.clear();
		this.previousQuotes.clear();
		this.client.budget.reset();
	}
	async bulkQuotes(items: string[], markets: Market[], offset = 0, limit = 20, signal?: AbortSignal): Promise<Row> {
		if (
			!Array.isArray(items) ||
			!items.length ||
			items.length > 500 ||
			items.some((item) => typeof item !== "string" || !item.trim() || item.length > 300)
		)
			throw new Error("An explicit list of 1-500 complete item names is required");
		if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100)
			throw new Error("Invalid quote pagination");
		const names = [...new Set(items)];
		const selected = names.slice(offset, offset + limit);
		const identities = await Promise.all(selected.map((item) => this.names.confirm(item, this.client, signal)));
		const results: { item: string; nameZh?: string; channels: ReturnType<typeof channelQuality>[] }[] = [];
		for (let start = 0; start < selected.length; start += this.settings.quoteBatchSize) {
			const batch = selected.slice(start, start + this.settings.quoteBatchSize);
			let response: Row;
			try {
				response = await this.client.request("/v1/prices/batch", { items: batch }, signal);
				if (!response.data || typeof response.data !== "object" || Array.isArray(response.data))
					throw new Error("Invalid quote batch response");
			} catch (error) {
				for (const item of batch)
					results.push({
						item,
						channels: markets.map((market) =>
							channelQuality(this.failure(market, new Date().toISOString(), error, signal), this.settings),
						),
					});
				continue;
			}
			const fetchedAt = new Date().toISOString();
			for (const item of batch) {
				const raw = object(object(response.data)[item]);
				results.push({
					item,
					nameZh: identities.find((identity) => identity.marketHashName === item)?.nameZh,
					channels: markets.map((market) =>
						channelQuality(normalizeQuote(market, object(raw[market]), fetchedAt, this.settings), this.settings),
					),
				});
			}
		}
		return {
			kind: "bulk_quotes",
			...aggregateQuality(results.flatMap((result) => result.channels)),
			scope: "items",
			total: names.length,
			offset,
			limit,
			items: results,
			hasMore: offset + selected.length < names.length,
			instruction:
				"Only the specified page was requested. Source times and platforms remain independent. Research eligibility is not investment value or guaranteed execution.",
		};
	}
	async query(input: Query, _refresh = false, signal?: AbortSignal): Promise<QueryResult> {
		signal?.throwIfAborted();
		const query: Query = { ...input };
		if (["quotes", "history", "variants"].includes(query.kind))
			query.markets = [...new Set(query.markets ?? this.settings.defaultMarkets)];
		if (query.kind === "history") {
			const range = dateRange(this.settings.historyDays);
			query.from ??= range.from;
			query.to ??= range.to;
			query.interval ??= "daily";
			if (validateDate(query.from) > validateDate(query.to)) throw new Error("from must not follow to");
			if ((validateDate(query.to) - validateDate(query.from)) / DAY > 3650)
				throw new Error("History range exceeds 3650 days");
			if (query.pattern || query.paintSeed !== undefined)
				throw new Error("Variant history has not been verified; base-item history cannot represent this variant");
		}

		return this.inFlight.run(requestKey(query), (sharedSignal) => this.fetchQuery(query, sharedSignal), signal);
	}
	private async fetchQuery(query: Query, signal: AbortSignal): Promise<QueryResult> {
		const fetchedAt = new Date().toISOString();
		const result: MarketResult = { query, fetchedAt, channels: [] };
		if (query.item)
			result.identity = {
				...(await this.names.confirm(query.item, this.client, signal)),
				pattern: query.pattern,
				paintSeed: query.paintSeed,
			};
		if (query.kind === "status") {
			result.data = await this.client.request("/health", {}, signal, true);
			if (typeof result.data.__fetchedAt === "string") result.fetchedAt = result.data.__fetchedAt;
		} else if (query.kind === "profile") {
			const response = await this.client.request("/v1/items", { search: query.item, page: 1, limit: 50 }, signal);
			const item = array(response.data)
				.map(object)
				.find((item) => item.name === query.item);
			if (!item) throw new Error("Verified item is no longer present in the current online catalog");
			const originalFetch = response.__fetchedAt;
			if (typeof originalFetch === "string") result.fetchedAt = originalFetch;
			result.data = pick(item, [
				"name",
				"type",
				"weapon",
				"skin",
				"exterior",
				"rarity",
				"pattern",
				"is_stattrak",
				"is_souvenir",
				"icon_url",
			]);
			result.data.marketLinks = {
				steam: `https://steamcommunity.com/market/listings/730/${encodeURIComponent(query.item!)}`,
				buff: `https://buff.163.com/market/csgo#tab=selling&search=${encodeURIComponent(query.item!)}`,
				youpin: `https://www.youpin898.com/`,
				note: "Search/home links do not guarantee an exact platform listing match",
			};
		} else if (query.kind === "quotes") {
			if (query.pattern || query.paintSeed !== undefined)
				throw new Error("Use get_variant_quotes to verify phase or seed-specific prices");
			const raw = await this.client.request("/v1/prices", { item: query.item }, signal, false);
			for (const market of query.markets!) {
				const channel = normalizeQuote(
					market,
					object(object(raw.prices)[market]),
					new Date().toISOString(),
					this.settings,
				);
				channel.provenance = [{ route: "/v1/prices", parameters: { item: query.item } }];
				const orders = numeric(
					object(channel.quote?.rawFields).ask_volume ?? object(channel.quote?.rawFields).sell_order_count,
				);
				const key = `${query.item}:${market}`;
				const previous = this.previousQuotes.get(key);
				if (orders !== null && channel.sourceTime) {
					if (
						previous &&
						previous.sourceTime !== channel.sourceTime &&
						Date.parse(channel.sourceTime) > Date.parse(previous.sourceTime)
					)
						channel.quote!.inProcessListingChange = {
							difference: orders - previous.orders,
							previousSourceTime: previous.sourceTime,
							currentSourceTime: channel.sourceTime,
						};
					this.previousQuotes.delete(key);
					this.previousQuotes.set(key, { orders, sourceTime: channel.sourceTime });
					if (this.previousQuotes.size > 256) this.previousQuotes.delete(this.previousQuotes.keys().next().value!);
				}
				result.channels.push(channel);
			}
			result.data = {
				iconUrl: raw.icon_url,
				marketLinks: object(raw.links),
				crossPlatform: this.domesticDifference(result.channels),
			};
		} else if (query.kind === "history") {
			result.channels = await Promise.all(
				query.markets!.map(async (market) => {
					try {
						return await this.history(query, market, signal);
					} catch (error) {
						return this.failure(market, fetchedAt, error, signal);
					}
				}),
			);
		} else if (query.kind === "variants") {
			result.channels = await Promise.all(
				query.markets!.map(async (market) => {
					try {
						return await this.variants(query, market, signal);
					} catch (error) {
						return this.failure(market, fetchedAt, error, signal);
					}
				}),
			);
		} else if (query.kind === "orderbook") {
			const raw = await this.client.request("/v1/steam/orderbook", { item: query.item }, signal);
			const channel = normalizeQuote("steam", raw, new Date().toISOString(), this.settings);
			channel.orderbook = {
				...pick(raw, [
					"bid",
					"ask",
					"buy_order_count",
					"sell_order_count",
					"spread",
					"slippage",
					"price_impact",
					"liquidity_score",
					"volatility",
				]),
				bidDepth: array(raw.bid_depth),
				askDepth: array(raw.ask_depth),
				quantitySemantics:
					"Depth quantities retained as reported; per-level versus cumulative semantics not independently verified",
			};
			channel.provenance = [{ route: "/v1/steam/orderbook", parameters: { item: query.item } }];
			channel.warnings.push("Steam depth only; does not represent domestic platforms or guaranteed execution");
			result.channels = [channel];
		}
		signal.throwIfAborted();
		const evidenceTimes = result.channels.map((channel) => Date.parse(channel.fetchedAt)).filter(Number.isFinite);
		if (evidenceTimes.length) result.fetchedAt = new Date(Math.max(...evidenceTimes)).toISOString();
		const ref = this.cache.put(result, this.settings.evidenceTtlSeconds * 1000);
		return { ref, result, cached: false };
	}
	private failure(market: Market, fetchedAt: string, error: unknown, signal?: AbortSignal): Channel {
		if (signal?.aborted || error instanceof RateLimitError) throw error;
		return {
			market,
			currency: "USD",
			sourceTime: null,
			fetchedAt,
			provenance: [],
			warnings: ["Channel request failed; other channels are independent"],
			error: error instanceof Error ? error.message : "Channel request failed",
		};
	}
	private domesticDifference(channels: Channel[]): Row {
		const buff = channels.find((channel) => channel.market === "buff" && channel.currency === "CNY");
		const youpin = channels.find((channel) => channel.market === "youpin" && channel.currency === "CNY");
		const left = numeric(buff?.quote?.ask);
		const right = numeric(youpin?.quote?.ask);
		return left !== null && left > 0 && right !== null && right > 0
			? {
					currency: "CNY",
					buffMinusYoupin: new Decimal(left).minus(right).toString(),
					sourceTimes: { buff: buff?.sourceTime, youpin: youpin?.sourceTime },
					warning: "Source timestamps may differ; not an executable or after-fee profit",
				}
			: { unavailableReason: "Both native CNY asks are required" };
	}
	private async history(query: Query, market: Market, signal?: AbortSignal): Promise<Channel> {
		let evidenceFetchedAt: string | undefined;
		let refreshFailed = false;
		const interval = query.interval!;
		if (interval === "10min" && market !== "skinport")
			throw new Error("10min history is only documented for Skinport");
		if (interval === "hourly" && market === "csfloat")
			throw new Error("CSFloat hourly history capability has not been verified");
		const start = validateDate(query.from!) - (interval === "daily" ? DAY : 0);
		const end = validateDate(query.to!);
		const chunkDays = interval === "daily" ? 366 : this.settings.hourlyChunkDays;
		const merged = new Map<string, HistoryPoint>();
		const provenance: Channel["provenance"] = [];
		let invalidTimestamps = 0;
		let duplicateTimestamps = 0;
		for (let cursor = start; cursor <= end; cursor += chunkDays * DAY) {
			const parameters = {
				item: query.item,
				marketplace: market,
				interval,
				from: new Date(cursor).toISOString().slice(0, 10),
				to: new Date(Math.min(end, cursor + (chunkDays - 1) * DAY)).toISOString().slice(0, 10),
			};
			const response = await this.client.request("/v1/history", parameters, signal);
			if (typeof response.__fetchedAt === "string") evidenceFetchedAt = response.__fetchedAt;
			refreshFailed ||= Boolean(response.__refreshFailure);
			if (
				(response.interval && response.interval !== interval) ||
				(response.marketplace && response.marketplace !== market) ||
				(response.item && response.item !== query.item)
			)
				throw new Error("History response identity, market or interval mismatch");
			provenance.push({ route: "/v1/history", parameters });
			for (const value of array(response.data)) {
				const point = object(value);
				const timestamp = typeof point.timestamp === "string" ? point.timestamp : "";
				const time = Date.parse(timestamp);
				if (!Number.isFinite(time)) {
					invalidTimestamps++;
					continue;
				}
				const normalizedTime = new Date(time).toISOString();
				if (merged.has(normalizedTime)) duplicateTimestamps++;
				merged.set(normalizedTime, {
					timestamp: normalizedTime,
					price: numeric(point.price),
					volume: numeric(point.volume),
					volume24h: numeric(point.volume_24h),
				});
			}
		}
		const points = [...merged.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
		const computed = historyIndicators(points, query.from!, query.to!, interval);
		const valid = computed.visible.filter((point) => point.price !== null && point.price > 0);
		return {
			market,
			currency: "USD",
			sourceTime: null,
			fetchedAt: evidenceFetchedAt ?? new Date().toISOString(),
			provenance,
			history: {
				requestedFrom: query.from!,
				requestedTo: query.to!,
				interval,
				actualFrom: valid[0]?.timestamp ?? null,
				actualTo: valid.at(-1)?.timestamp ?? null,
				validPoints: valid.length,
				quality: { ...computed.quality, invalidTimestamps, duplicateTimestamps, refreshFailed },
				indicators: computed.indicators,
				points,
			},
			warnings: [
				"History timestamps identify UTC buckets, not original trade times",
				market === "steam"
					? "Steam volume and rolling volume_24h have different aggregation semantics"
					: "Non-Steam volume semantics are unconfirmed; do not treat as executed volume",
				"Historical prices are USD observations; no historical CNY conversion is performed",
			],
		};
	}
	private async variants(query: Query, market: Market, signal?: AbortSignal): Promise<Channel> {
		const kind = query.variantKind ?? "phase";
		if (
			(kind === "phase" && !["buff", "skinport", "csfloat"].includes(market)) ||
			(kind !== "phase" && market !== "csfloat")
		)
			throw new Error("Requested variant capability is unavailable for this market");
		const route = `/v1/prices/${market}/${kind === "phase" ? "phases" : kind === "pattern" ? "patterns" : "fade"}`;
		const response = await this.client.request(route, { item: query.item }, signal);
		const rows = array(response.patterns ?? response.phases ?? response.data).map(object);
		const matching = rows.filter(
			(row) =>
				(!query.pattern || row.pattern === query.pattern) &&
				(query.paintSeed === undefined || row.paint_seed === query.paintSeed),
		);
		const fetchedAt = typeof response.__fetchedAt === "string" ? response.__fetchedAt : new Date().toISOString();
		const entries = matching.map((row) => ({
			pattern: row.pattern,
			paintSeed: row.paint_seed ?? null,
			...normalizeQuote(market, { ...row, __refreshFailure: response.__refreshFailure }, fetchedAt, this.settings),
			statistics: pick(row, ["mean", "median", "max_ask", "suggested_price"]),
			ordinaryFallback: false,
		}));
		return {
			market,
			currency:
				entries.length && new Set(entries.map((entry) => entry.currency)).size === 1 ? entries[0].currency : null,
			sourceTime: null,
			fetchedAt,
			provenance: [{ route, parameters: { item: query.item } }],
			variants: entries,
			warnings: matching.length
				? ["Variant bids may be generic; fees and execution are not established"]
				: ["Requested variant not found; no ordinary-item fallback was substituted"],
			error: matching.length ? undefined : "Variant unavailable",
		};
	}
	summary(ref: string, result: MarketResult, cached = false): Row {
		const channels = result.channels.map((channel) => channelQuality(channel, this.settings));
		return {
			...(channels.length ? aggregateQuality(channels) : {}),
			schemaVersion: 1,
			resultRef: ref,
			query: result.query,
			identity: result.identity,
			fetchedAt: result.fetchedAt,
			cached,
			evidenceScope: "session_memory_only",
			data: result.data,
			channels: channels.map((channel) => ({
				...channel,
				...(channel.quote
					? {
							quote: {
								...channel.quote,
								freshness: sourceAge(
									channel.sourceTime,
									Date.now(),
									this.settings.staleMinutes[channel.market],
								),
							},
						}
					: {}),
				...(channel.history
					? {
							history: {
								...channel.history,
								points: undefined,
								sample: channel.history.points
									.filter(
										(point) =>
											point.timestamp.slice(0, 10) >= channel.history!.requestedFrom &&
											point.timestamp.slice(0, 10) <= channel.history!.requestedTo,
									)
									.slice(-this.settings.summaryPoints),
							},
						}
					: {}),
				...(channel.variants
					? {
							variants: channel.variants.slice(0, this.settings.detailLimit),
							totalVariants: channel.variants.length,
						}
					: {}),
				...(channel.orderbook
					? {
							orderbook: {
								...channel.orderbook,
								bidDepth: array(channel.orderbook.bidDepth).slice(0, this.settings.summaryPoints),
								askDepth: array(channel.orderbook.askDepth).slice(0, this.settings.summaryPoints),
								totalBidLevels: array(channel.orderbook.bidDepth).length,
								totalAskLevels: array(channel.orderbook.askDepth).length,
							},
						}
					: {}),
			})),
		};
	}
}
