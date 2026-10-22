import { RateLimitError, RequestTimeoutError } from "./client.ts";
import type { DataStore } from "./data-store.ts";
import { InFlightRequests, requestKey } from "./in-flight.ts";
import { DAY } from "./indicators.ts";
import type { SkinSettings } from "./settings.ts";
import { array, MARKETS, type Market, numeric, object, type Row } from "./types.ts";

export type RemoteRequest = (
	route: string,
	parameters: Row,
	signal?: AbortSignal,
	allowHealth503?: boolean,
) => Promise<Row>;
const QUOTE_FIELDS = [
	"ask",
	"bid",
	"highest_bid",
	"currency",
	"native_currency",
	"updated_at",
	"ask_volume",
	"bid_volume",
	"buy_order_count",
	"sell_order_count",
	"median",
	"mean",
	"max_ask",
	"suggested_price",
	"volume_24h",
	"base_price",
];
const PROFILE_FIELDS = [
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
];
const pick = (row: Row, keys: string[]): Row =>
	Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
const date = (time: number) => new Date(time).toISOString().slice(0, 10);
const time = (value: unknown) =>
	typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;

/** Local-first public observations. Policies and sync state never become model instructions. */
export class DataHarness {
	readonly store: DataStore;
	private settings: SkinSettings;
	private now: () => number;
	private inFlight = new InFlightRequests<Row>();
	constructor(store: DataStore, settings: SkinSettings, now = Date.now) {
		this.store = store;
		this.settings = settings;
		this.now = now;
	}
	clearMemory(): void {
		this.store.clearMemory();
	}
	webRead(kind: "search" | "fetch", key: string, capacity: number): Row | undefined {
		const record = this.store.get(`web-${kind}`, key);
		return this.fresh(record) && Number(record?.capacity) >= capacity ? object(record!.value) : undefined;
	}
	async webWrite(
		kind: "search" | "fetch",
		key: string,
		value: Row,
		capacity: number,
		signal?: AbortSignal,
	): Promise<void> {
		await this.store.put(
			`web-${kind}`,
			key,
			{ value, capacity, expiresAt: this.now() + (kind === "search" ? 900000 : 3600000) },
			signal,
		);
	}
	private fresh(record: Row | undefined): boolean {
		return !!record && Number(record.expiresAt) > this.now();
	}
	private evidence(record: Row, failure?: string): Row {
		return {
			...object(record.value),
			__fetchedAt: record.fetchedAt,
			...(failure ? { __refreshFailure: failure } : {}),
		};
	}
	private warn(result: Row): Row {
		return result;
	}
	async request(
		route: string,
		params: Row,
		remote: RemoteRequest,
		signal?: AbortSignal,
		allowHealth503 = false,
		markets: readonly Market[] = MARKETS,
	): Promise<Row> {
		return this.inFlight.run(
			requestKey([route, params, markets]),
			async (shared) => {
				if (route === "/v1/prices" || route === "/v1/prices/batch")
					return this.quotes(route, params, markets, remote, shared);
				if (route === "/v1/history" || route === "/v1/history/batch")
					return this.history(route, params, remote, shared);
				return this.response(route, params, remote, shared, allowHealth503);
			},
			signal,
		);
	}
	private async response(
		route: string,
		params: Row,
		remote: RemoteRequest,
		signal: AbortSignal,
		allowHealth503: boolean,
	): Promise<Row> {
		const key = requestKey([route, params]);
		const record = this.store.get("responses", key);
		if (this.fresh(record)) return this.evidence(record!);
		if (
			route === "/v1/items" &&
			typeof params.search === "string" &&
			Object.keys(params).every((key) => ["search", "page", "limit"].includes(key))
		) {
			const catalog = this.store.get("catalog-snapshot", "tracked");
			if (this.fresh(catalog)) {
				const matches = array(catalog!.names)
					.map(String)
					.filter((name) => name.toLowerCase().includes(String(params.search).toLowerCase()));
				const page = Number(params.page ?? 1),
					limit = Number(params.limit ?? 100);
				const data = matches
					.slice((page - 1) * limit, page * limit)
					.map((name) => this.store.get("catalog-items", name));
				if (data.every((item) => this.fresh(item)))
					return { total: matches.length, page, limit, data: data.map((item) => object(item!.value)) };
			}
		}
		try {
			const raw = await remote(route, params, signal, allowHealth503);
			let value: Row;
			if (route === "/v1/items") {
				if (!Array.isArray(raw.data) || !Number.isSafeInteger(raw.total))
					throw new Error("Invalid item catalog response");
				value = {
					total: raw.total,
					page: raw.page,
					limit: raw.limit,
					data: raw.data.map((item) => pick(object(item), PROFILE_FIELDS)),
				};
				await this.store.update(
					"catalog-items",
					array(value.data)
						.filter((item) => typeof object(item).name === "string")
						.map((item) => ({
							key: String(object(item).name),
							update: () => ({
								value: object(item),
								fetchedAt: new Date(this.now()).toISOString(),
								expiresAt: this.now() + 86400000,
							}),
						})),
					signal,
				);
			} else if (route === "/health") value = pick(raw, ["status", "sources", "stats"]);
			else if (route === "/v1/steam/orderbook")
				value = pick(raw, [
					...QUOTE_FIELDS,
					"bid_depth",
					"ask_depth",
					"spread",
					"slippage",
					"price_impact",
					"liquidity_score",
					"volatility",
				]);
			else {
				const key = raw.patterns !== undefined ? "patterns" : raw.phases !== undefined ? "phases" : "data";
				if (!Array.isArray(raw[key])) throw new Error("Invalid variant response");
				value = {
					[key]: array(raw[key]).map((item) =>
						pick(object(item), [...QUOTE_FIELDS, "pattern", "paint_seed", "statistics"]),
					),
				};
			}
			const ttl =
				route === "/health"
					? 15000
					: route.includes("orderbook")
						? 30000
						: route === "/v1/items"
							? 86400000
							: this.settings.quoteTtlSeconds * 1000;
			const next = { value, fetchedAt: new Date(this.now()).toISOString(), expiresAt: this.now() + ttl };
			await this.store.put("responses", key, next, signal);
			return this.warn(this.evidence(next));
		} catch (error) {
			if (signal.aborted || !record || error instanceof RateLimitError) throw error;
			return this.evidence(
				record,
				"Current evidence could not be refreshed; returned observations are historical context.",
			);
		}
	}
	async profile(item: string): Promise<Row | undefined> {
		const record = this.store.get("catalog-items", item);
		return this.fresh(record) ? this.evidence(record!) : undefined;
	}
	async catalog(fetchPage: (page: number) => Promise<Row>, signal?: AbortSignal): Promise<string[]> {
		const saved = this.store.get("catalog-snapshot", "tracked");
		if (this.fresh(saved)) return array(saved!.names).map(String);
		const first = await fetchPage(1),
			total = numeric(first.total);
		if (first.__refreshFailure) throw new Error("Catalog evidence could not be refreshed");
		if (total === null || !Number.isSafeInteger(total) || total < 0) throw new Error("Invalid catalog total");
		const names = new Set<string>();
		let next = 1;
		const worker = async () => {
			for (;;) {
				const page = next++;
				if (page > Math.max(1, Math.ceil(total / 500))) return;
				signal?.throwIfAborted();
				const response = page === 1 ? first : await fetchPage(page);
				if (response.__refreshFailure) throw new Error("Catalog evidence could not be refreshed");
				if (
					response.total !== total ||
					!Array.isArray(response.data) ||
					response.data.length !== Math.min(500, total - (page - 1) * 500) ||
					(response.page !== undefined && response.page !== page)
				)
					throw new Error("Catalog scope changed or pagination is incomplete");
				for (const row of response.data) {
					const name = object(row).name;
					if (typeof name !== "string" || !name.trim() || name.length > 300 || names.has(name))
						throw new Error("Invalid or duplicated catalog identity");
					names.add(name);
				}
			}
		};
		const results = await Promise.allSettled(
			Array.from({ length: Math.min(this.settings.scanConcurrency, this.settings.concurrency) }, () => worker()),
		);
		for (const result of results) if (result.status === "rejected") throw result.reason;
		if (names.size !== total) throw new Error("Incomplete catalog scope");
		const sorted = [...names].sort();
		await this.store.put("catalog-snapshot", "tracked", { names: sorted, expiresAt: this.now() + 86400000 }, signal);
		return sorted;
	}
	private quoteRecord(item: string, market: Market): Row | undefined {
		const value = object(this.store.get("quotes-current", item)?.markets)[market];
		return value ? object(value) : undefined;
	}
	private async saveQuotes(data: Row, signal?: AbortSignal): Promise<Row> {
		const fetchedAt = new Date(this.now()).toISOString();
		const canonical: Row = {};
		for (const [item, raw] of Object.entries(data))
			canonical[item] = Object.fromEntries(
				MARKETS.map((market) => [
					market,
					{ ...pick(object(object(raw)[market]), QUOTE_FIELDS), __fetchedAt: fetchedAt },
				]),
			);
		await this.store.update(
			"quotes-current",
			Object.entries(data).map(([item, raw]) => ({
				key: item,
				update: (previous) => {
					const markets: Row = {};
					for (const market of MARKETS) {
						const value = pick(object(object(raw)[market]), QUOTE_FIELDS);
						const record = object(object(previous?.markets)[market]);
						const old = object(record.value),
							oldTime = time(old.updated_at),
							sourceTime = time(value.updated_at);
						const expiry = this.now() + this.settings.quoteTtlSeconds * 1000;
						if (oldTime && sourceTime && sourceTime < oldTime) markets[market] = { ...record, expiresAt: expiry };
						else {
							const sourceExpiry = sourceTime + this.settings.staleMinutes[market] * 60000;
							const valid = (row: Row) => {
								const native = object(row.native_currency);
								return (
									(numeric(native.ask ?? row.ask) ?? 0) > 0 &&
									(numeric(native.bid ?? row.bid ?? row.highest_bid) ?? 0) > 0
								);
							};
							markets[market] = {
								value,
								fetchedAt,
								expiresAt: sourceTime && sourceExpiry > this.now() ? Math.min(expiry, sourceExpiry) : expiry,
								lastValid: !valid(value)
									? valid(old)
										? { value: old, fetchedAt: record.fetchedAt }
										: record.lastValid
									: undefined,
							};
						}
						object(canonical[item])[market] = this.evidence(object(markets[market]));
					}
					return {
						markets,
						metadata: { ...object(previous?.metadata), ...pick(object(raw), ["icon_url", "links"]) },
					};
				},
			})),
			signal,
		);
		return canonical;
	}
	private async adaptive(
		route: string,
		params: Row,
		names: string[],
		remote: RemoteRequest,
		consume: (response: Row, names: string[]) => Promise<void>,
		signal: AbortSignal,
	): Promise<void> {
		try {
			const response = await remote(route, { ...params, items: names }, signal);
			await consume(response, names);
		} catch (error) {
			if (
				signal.aborted ||
				error instanceof RateLimitError ||
				names.length < 2 ||
				!(
					error instanceof RequestTimeoutError ||
					(error instanceof Error && /413|processing limit/.test(error.message))
				)
			)
				throw error;
			const middle = Math.ceil(names.length / 2);
			await this.adaptive(route, params, names.slice(0, middle), remote, consume, signal);
			await this.adaptive(route, params, names.slice(middle), remote, consume, signal);
		}
	}
	private async quotes(
		route: string,
		params: Row,
		markets: readonly Market[],
		remote: RemoteRequest,
		signal: AbortSignal,
	): Promise<Row> {
		const names = route.endsWith("/batch") ? [...new Set(array(params.items).map(String))] : [String(params.item)];
		const data: Row = {},
			missing: string[] = [];
		for (const item of names) {
			const channels: Row = {};
			for (const market of markets) {
				const record = this.quoteRecord(item, market);
				if (record) channels[market] = this.evidence(record);
			}
			data[item] = channels;
			if (markets.some((market) => !this.fresh(this.quoteRecord(item, market)))) missing.push(item);
		}
		let failure: unknown;
		if (missing.length) {
			try {
				const consume = async (raw: Row, batch: string[]) => {
					const values = object(raw.data);
					if (!raw.data || Array.isArray(raw.data)) throw new Error("Invalid quote batch response");
					// Omitted identities remain pending, not successful negative observations.
					const present = Object.fromEntries(
						batch.filter((item) => Object.hasOwn(values, item)).map((item) => [item, values[item]]),
					);
					const canonical = await this.saveQuotes(present, signal);
					for (const item of Object.keys(present))
						data[item] = Object.fromEntries(markets.map((market) => [market, object(canonical[item])[market]]));
					if (Object.keys(present).length !== batch.length)
						throw new Error("Quote batch omitted requested identities");
				};
				if (route === "/v1/prices") {
					const raw = await remote(route, params, signal);
					if (!raw.prices || Array.isArray(raw.prices)) throw new Error("Invalid current quote response");
					await consume(
						{ data: { [names[0]]: { ...object(raw.prices), ...pick(raw, ["icon_url", "links"]) } } },
						names,
					);
				} else
					for (let offset = 0; offset < missing.length; offset += 500)
						await this.adaptive(route, {}, missing.slice(offset, offset + 500), remote, consume, signal);
			} catch (error) {
				if (signal.aborted || error instanceof RateLimitError) throw error;
				failure = error;
			}
		}
		if (failure) {
			for (const item of missing) {
				const channels = object(data[item]);
				if (!Object.keys(channels).length) throw failure;
				for (const market of markets)
					channels[market] = {
						...object(channels[market]),
						__refreshFailure:
							"Current quote refresh failed; do not use this evidence as an immediate trading signal.",
					};
			}
		}
		return this.warn(
			route === "/v1/prices"
				? {
						...object(this.store.get("quotes-current", names[0])?.metadata),
						item: names[0],
						prices: data[names[0]],
					}
				: { count: names.length, data },
		);
	}
	private historyNamespace(market: string, interval: string, year: string): string {
		return `history-${market}-${interval}-${year}`;
	}
	private async history(route: string, params: Row, remote: RemoteRequest, signal: AbortSignal): Promise<Row> {
		const names = route.endsWith("/batch") ? [...new Set(array(params.items).map(String))] : [String(params.item)];
		const market = String(params.marketplace),
			interval = String(params.interval ?? "daily");
		if (!MARKETS.includes(market as Market) || !["daily", "hourly", "10min"].includes(interval))
			throw new Error("Invalid history identity");
		if (!params.from || !params.to || params.pattern || params.paint_seed !== undefined)
			return remote(route, params, signal);
		const from = Date.parse(String(params.from)),
			to = Date.parse(String(params.to)),
			today = Math.floor(this.now() / DAY) * DAY;
		if (!Number.isFinite(from) || !Number.isFinite(to) || from > to || (to - from) / DAY > 3651)
			throw new Error("Invalid history range");
		let fetchedAt = 0;
		const data: Record<string, Row[]> = {},
			requested = new Map<string, { from: number; to: number; items: string[] }>();
		for (const item of names) {
			const records = new Map<string, Row>();
			const points: Row[] = [];
			let gapStart: number | undefined;
			for (let day = from; day <= to; day += DAY) {
				const year = date(day).slice(0, 4);
				if (!records.has(year))
					records.set(year, this.store.get(this.historyNamespace(market, interval, year), item) ?? {});
				const record = records.get(year)!;
				fetchedAt = Math.max(fetchedAt, time(record.fetchedAt));
				const ttl =
					interval !== "daily" || day >= today - 3 * DAY ? this.settings.historyTtlSeconds * 1000 : 7 * DAY;
				const checkedAt = Number(object(record.checked)[date(day)]);
				const retained = market === "buff" || market === "youpin" || day >= today - 365 * DAY;
				const fresh = retained && checkedAt > 0 && checkedAt + ttl > this.now();
				if (!fresh && gapStart === undefined) gapStart = day;
				if (gapStart !== undefined && (fresh || day === to || day - gapStart >= 365 * DAY)) {
					const end = fresh ? day - DAY : day;
					const key = `${gapStart}:${end}`;
					const group = requested.get(key) ?? { from: gapStart, to: end, items: [] };
					group.items.push(item);
					requested.set(key, group);
					gapStart = undefined;
				}
			}
			for (const record of records.values())
				for (const value of array(record.points)) {
					const row = object(value),
						timestamp = time(row.timestamp);
					if (timestamp >= from && timestamp < to + DAY) points.push(row);
				}
			data[item] = points;
		}
		for (const group of requested.values()) {
			const consume = async (response: Row, batch: string[]) => {
				if (
					(response.marketplace && response.marketplace !== market) ||
					(response.interval && response.interval !== interval) ||
					(response.item && !batch.includes(String(response.item)))
				)
					throw new Error("History response identity or interval mismatch");
				const series = route.endsWith("/batch") ? object(response.data) : { [batch[0]]: response.data };
				const writes = new Map<string, { key: string; update: (previous: Row | undefined) => Row }[]>();
				let missingIdentity = false;
				fetchedAt = this.now();
				for (const item of batch) {
					if (!Array.isArray(series[item])) {
						missingIdentity = true;
						continue;
					}
					const rawPoints = array(series[item])
						.map(object)
						.filter((row) => time(row.timestamp) >= group.from && time(row.timestamp) < group.to + DAY)
						.map((row) => pick(row, ["timestamp", "price", "volume", "volume_24h"]));
					const buckets = new Map<number, Row>();
					const step = interval === "daily" ? DAY : interval === "hourly" ? 3600000 : 600000;
					for (const row of rawPoints) {
						const bucket = Math.floor(time(row.timestamp) / step) * step;
						const old = buckets.get(bucket);
						const conflict =
							old?.conflict ||
							(old && (old.price !== row.price || (market === "steam" && old.volume !== row.volume)));
						buckets.set(bucket, {
							timestamp: new Date(bucket).toISOString(),
							price: conflict ? null : numeric(row.price),
							volume: numeric(row.volume),
							volume_24h: numeric(row.volume_24h),
							...(conflict ? { conflict: true } : {}),
						});
					}
					const points = [...buckets.values()];
					data[item] = [
						...data[item].filter(
							(row) => time(row.timestamp) < group.from || time(row.timestamp) >= group.to + DAY,
						),
						...points,
					];
					for (
						let year = Number(date(group.from).slice(0, 4));
						year <= Number(date(group.to).slice(0, 4));
						year++
					) {
						const namespace = this.historyNamespace(market, interval, String(year));
						const updates = writes.get(namespace) ?? [];
						updates.push({
							key: item,
							update: (previous) => {
								const checked = { ...object(previous?.checked) };
								for (let day = group.from; day <= group.to; day += DAY)
									if (date(day).startsWith(String(year))) checked[date(day)] = this.now();
								const keepFrom = market === "buff" || market === "youpin" ? 0 : today - 365 * DAY;
								const values = [
									...array(previous?.points)
										.map(object)
										.filter(
											(row) => time(row.timestamp) < group.from || time(row.timestamp) >= group.to + DAY,
										),
									...points.filter((row) => String(row.timestamp).startsWith(String(year))),
								].filter((row) => time(row.timestamp) >= keepFrom);
								for (const key of Object.keys(checked)) if (Date.parse(key) < keepFrom) delete checked[key];
								return { checked, points: values, fetchedAt: new Date(this.now()).toISOString() };
							},
						});
						writes.set(namespace, updates);
					}
				}
				for (const [namespace, updates] of writes) await this.store.update(namespace, updates, signal);
				if (missingIdentity) throw new Error("History batch omitted requested identities");
			};
			const query = { ...params, from: date(group.from), to: date(group.to) };
			try {
				if (route.endsWith("/batch"))
					for (let offset = 0; offset < group.items.length; offset += this.settings.scanBatchSize)
						await this.adaptive(
							route,
							query,
							group.items.slice(offset, offset + this.settings.scanBatchSize),
							remote,
							consume,
							signal,
						);
				else await consume(await remote(route, query, signal), group.items);
			} catch (error) {
				if (signal.aborted || error instanceof RateLimitError || group.items.some((item) => !data[item].length))
					throw error;
				return this.warn({
					marketplace: market,
					interval,
					data: route.endsWith("/batch") ? data : data[names[0]],
					__refreshFailure: "Requested history could not be fully refreshed.",
				});
			}
		}
		for (const values of Object.values(data)) values.sort((a, b) => time(a.timestamp) - time(b.timestamp));
		return this.warn({
			marketplace: market,
			interval,
			data: route.endsWith("/batch") ? data : data[names[0]],
			__fetchedAt: new Date(fetchedAt || this.now()).toISOString(),
		});
	}
}
