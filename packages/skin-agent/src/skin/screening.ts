import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { type OpenSkinClient, RateLimitError, RequestTimeoutError } from "./client.ts";
import { DAY } from "./indicators.ts";
import type { NameIndex } from "./names.ts";
import { aggregateQuality, quoteQuality, type ReasonCode } from "./quality.ts";
import { normalizeQuote } from "./quotes.ts";
import { ScanDiskError, ScanFiles } from "./scan-files.ts";
import { checkScanMemory, ScanMemoryError } from "./scan-memory.ts";
import {
	type HistoryMetrics,
	historyFilter,
	rankCandidates,
	type ScanConfig,
	type ScanFilters,
	type ScanWeights,
	scanConfig,
	scanHistory,
} from "./screening-metrics.ts";
import type { SkinSettings } from "./settings.ts";
import { type Market, numeric, object, type Row } from "./types.ts";

interface QuoteRow {
	item: string;
	nameZh?: string;
	market: Market;
	currency: "CNY" | "USD" | null;
	ask: number | null;
	bid: number | null;
	sourceTime: string | null;
	fetchedAt: string;
	sellOrders: number | null;
	buyOrders: number | null;
	orderReason?: ReasonCode;
	refreshFailed?: boolean;
}
interface BulkSnapshot {
	kind: "bulk_quotes";
	ref: string;
	createdAt: number;
	fetchedAt: number;
	expiresAt: number;
	rows: QuoteRow[];
	total: number;
	scope: "items" | "tracked_market";
}
type ScanStatus = "running" | "partial" | "completed" | "cancelled" | "expired" | "failed";
type ScanReason =
	| "scan_reference_expired"
	| "history_batches_incomplete"
	| "quote_refresh_incomplete"
	| "user_cancelled"
	| "step_timeout"
	| "request_timeout"
	| "provider_rate_limited"
	| "memory_budget_exceeded"
	| "disk_budget_exceeded"
	| "snapshot_request_failed";
interface ScanEntry {
	quote: QuoteRow;
	metrics?: HistoryMetrics;
	historyFetchedAt?: string;
	error?: string;
}
interface ScanJob {
	kind: "scan";
	ref: string;
	createdAt: number;
	expiresAt: number;
	today: number;
	market: Market;
	currency: "CNY" | "USD";
	config: ScanConfig;
	status: ScanStatus;
	snapshotReady: boolean;
	scope: "items" | "tracked_market";
	universeCount: number;
	pendingQuoteItems?: number;
	initialExclusions: Partial<Record<ReasonCode, number>>;
	entries: ScanEntry[];
	reason?: ScanReason;
	retryAfter?: string;
	failureMessage?: string;
}
type Snapshot = BulkSnapshot | ScanJob;
export interface BulkParams {
	items?: string[];
	markets?: Market[];
	snapshotRef?: string;
	limit?: number;
	offset?: number;
}
export interface ScanParams {
	items?: string[];
	market?: Market;
	currency?: "CNY" | "USD";
	windows?: number[];
	filters?: Partial<ScanFilters>;
	weights?: Partial<ScanWeights>;
	scanRef?: string;
	resume?: boolean;
	limit?: number;
}
export type ScanProgress = (result: Row) => void;

function orderCount(value: unknown): number | null {
	const number = numeric(value);
	return number !== null && Number.isInteger(number) && number >= 0 ? number : null;
}
function date(time: number): string {
	return new Date(time).toISOString().slice(0, 10);
}
function addReasons(counts: Partial<Record<ReasonCode, number>>, reasons: ReasonCode[]): void {
	for (const reason of new Set(reasons)) counts[reason] = (counts[reason] ?? 0) + 1;
}

/** Session-local replaceable files hold compact snapshots; live working memory is released after each step. */
export class ScreeningService {
	private snapshots = new Map<string, { value: Snapshot; bytes: number }>();
	private retired = new Map<string, "expired" | "evicted">();
	private running = new Set<string>();
	private names: Map<string, string>;
	private client: OpenSkinClient;
	private settings: SkinSettings;
	private now: () => number;
	private files: ScanFiles;
	constructor(client: OpenSkinClient, settings: SkinSettings, names: NameIndex, now = Date.now) {
		this.client = client;
		this.settings = settings;
		this.now = now;
		this.files = new ScanFiles(settings.scanDiskMiB);
		this.names = new Map(
			names.records.filter((record) => record.nameZh).map((record) => [record.marketHashName, record.nameZh!]),
		);
	}

	clear(): void {
		this.files.clear();
		this.snapshots.clear();
		this.retired.clear();
	}
	configureSession(directory: string, sessionId: string): void {
		this.clear();
		this.files = new ScanFiles(this.settings.scanDiskMiB, directory, sessionId);
		this.files.pruneExpired();
		// An earlier process cannot supply a live reference. Reuse only these fixed file names.
		this.files.clear();
	}
	get cacheBytes(): number {
		return [...this.snapshots.values()].reduce((sum, entry) => sum + entry.bytes, 0);
	}
	private retire(ref: string, reason: "expired" | "evicted"): void {
		const snapshot = this.snapshots.get(ref);
		if (snapshot) this.files.remove(snapshot.value.kind);
		this.snapshots.delete(ref);
		this.retired.set(ref, reason);
		while (this.retired.size > 128) this.retired.delete(this.retired.keys().next().value!);
	}
	private save(value: Snapshot, updates: ScanEntry[] = []): void {
		checkScanMemory(this.settings);
		const previous = this.snapshots.get(value.ref)?.value;
		for (const [ref, snapshot] of this.snapshots) {
			if (ref !== value.ref && snapshot.value.kind === value.kind) {
				if (this.running.has(ref)) throw new Error("Another scan is running; read its checkpoint instead");
				this.retire(ref, "evicted");
			}
		}
		const descriptor = value.kind === "scan" ? { ...value, entries: [] } : { ...value, rows: [] };
		const bytes = Buffer.byteLength(JSON.stringify(descriptor), "utf8") * 4 + 1024;
		const budget = this.settings.scanCacheMiB * 1024 * 1024;
		if (bytes > budget)
			throw new ScanMemoryError(
				"memory_budget_exceeded: compact scan snapshot exceeds scanCacheMiB; narrow the scope or increase the budget",
			);
		for (const [ref, entry] of this.snapshots)
			if (entry.value.expiresAt <= this.now() && !this.running.has(ref)) this.retire(ref, "expired");
		while (this.cacheBytes - (this.snapshots.get(value.ref)?.bytes ?? 0) + bytes > budget) {
			const victim = [...this.snapshots.keys()].find((ref) => ref !== value.ref && !this.running.has(ref));
			if (!victim)
				throw new ScanMemoryError("memory_budget_exceeded: active scan snapshots occupy the cache budget");
			this.retire(victim, "evicted");
		}
		if (
			!previous ||
			(value.kind === "scan" && previous.kind === "scan" && !previous.snapshotReady && value.snapshotReady)
		)
			this.files.start(value.kind, value);
		if (value.kind === "scan") {
			this.files.append(
				updates
					.filter((entry) => entry.metrics)
					.map((entry) => ({
						item: entry.quote.item,
						metrics: entry.metrics,
						historyFetchedAt: entry.historyFetchedAt,
					})),
			);
			const { entries, ...state } = value;
			this.files.state(value.kind, {
				...state,
				failedNames: entries.filter((entry) => entry.error).map((entry) => entry.quote.item),
			});
		}
		this.snapshots.set(value.ref, { value: descriptor, bytes });
	}
	private async get(ref: string): Promise<Snapshot | undefined> {
		const entry = this.snapshots.get(ref);
		if (entry && entry.value.expiresAt <= this.now()) {
			this.retire(ref, "expired");
			return undefined;
		}
		if (!entry) return undefined;
		const { base, state, updates } = await this.files.load(entry.value.kind);
		const snapshot = { ...base, ...state } as unknown as Snapshot;
		if (snapshot.kind === "scan") {
			const failed = new Set(Array.isArray(state.failedNames) ? state.failedNames : []);
			snapshot.entries = snapshot.entries.map((entry) => {
				const update = updates.get(entry.quote.item);
				return update
					? {
							quote: entry.quote,
							metrics: update.metrics as HistoryMetrics,
							historyFetchedAt: String(update.historyFetchedAt),
						}
					: { ...entry, error: failed.has(entry.quote.item) ? "history_batches_incomplete" : undefined };
			});
		}
		checkScanMemory(this.settings);
		return snapshot;
	}
	private unavailable(ref: string): Row {
		const reason = this.retired.get(ref) ?? "unknown_or_process_restarted";
		return {
			kind: "scan",
			scanRef: ref,
			status: reason === "expired" ? "expired" : "failed",
			requestStatus: "failed",
			dataQuality: { status: "unavailable" },
			decisionUsable: false,
			reasonCodes: [`scan_reference_${reason}`],
			resumable: false,
			rankingFinal: false,
			candidates: [],
			instruction: "Start a new scan; the original snapshot cannot be silently replaced.",
		};
	}
	private quality(row: QuoteRow, now = this.now()) {
		return quoteQuality(
			{
				market: row.market,
				currency: row.currency,
				sourceTime: row.sourceTime,
				quote: { ask: row.ask, bid: row.bid, refreshFailed: row.refreshFailed },
			},
			this.settings,
			now,
		);
	}
	private quoteReasons(row: QuoteRow, currency: string, config: ScanConfig, now = this.now()): ReasonCode[] {
		const reasons = [...this.quality(row, now).reasonCodes];
		if (row.currency !== currency) reasons.push("currency_mismatch");
		if (
			row.ask !== null &&
			row.bid !== null &&
			row.bid > 0 &&
			new Decimal(row.ask).minus(row.bid).div(row.bid).times(100).gt(config.filters.maxSpreadPercent)
		)
			reasons.push("spread_exceeded");
		if (
			(config.filters.minPrice !== undefined && row.ask! < config.filters.minPrice) ||
			(config.filters.maxPrice !== undefined && row.ask! > config.filters.maxPrice)
		)
			reasons.push("filter_not_met");
		if (row.market !== "steam") {
			if (row.orderReason) reasons.push(row.orderReason);
			else if (row.sellOrders === null || row.buyOrders === null) reasons.push("liquidity_evidence_missing");
			else if (row.sellOrders < config.filters.minSellOrders || row.buyOrders < config.filters.minBuyOrders)
				reasons.push("illiquid");
		}
		return [...new Set(reasons)];
	}
	private async quotes(
		items: string[] | undefined,
		markets: Market[],
		signal?: AbortSignal,
		catalogBatches = false,
		progress?: (done: number, total: number) => void,
	): Promise<{ rows: QuoteRow[]; total: number }> {
		if (items && (!items.length || items.some((item) => !item.trim() || item.length > 300)))
			throw new Error("items must contain complete nonempty market names");
		let requested = items ? [...new Set(items)].sort() : undefined;
		if (!requested && this.client.data)
			requested = await this.client.data.catalog(
				(page) => this.client.request("/v1/items", { page, limit: 500 }, signal),
				signal,
			);
		const rows: QuoteRow[] = [];
		const consumeItem = (item: string, raw: Row) => {
			if (!item.trim() || item.length > 300) throw new Error("Invalid item identity in bulk snapshot");
			for (const market of markets) {
				const source = object(raw[market]);
				const normalized = normalizeQuote(market, source, new Date(this.now()).toISOString(), this.settings);
				const counts = [source.ask_volume ?? source.sell_order_count, source.bid_volume ?? source.buy_order_count];
				rows.push({
					item,
					nameZh: this.names.get(item),
					market,
					currency: normalized.currency,
					ask: numeric(normalized.quote?.ask),
					bid: numeric(normalized.quote?.bid),
					sourceTime: normalized.sourceTime,
					fetchedAt: normalized.fetchedAt,
					sellOrders: orderCount(counts[0]),
					buyOrders: orderCount(counts[1]),
					orderReason: counts.some((v) => v !== undefined && v !== null && orderCount(v) === null)
						? "invalid_order_count"
						: undefined,
					refreshFailed: Boolean(normalized.quote?.refreshFailed),
				});
			}
		};
		const consume = (response: Row, names?: string[]) => {
			if (!response.data || typeof response.data !== "object" || Array.isArray(response.data))
				throw new Error("Invalid bulk quote response: data map missing");
			const data = object(response.data);
			if (!names && response.count !== Object.keys(data).length)
				throw new Error("Incomplete full snapshot: declared count does not match data");
			const keys = names ?? Object.keys(data).sort();
			for (const item of keys) consumeItem(item, object(data[item]));
			checkScanMemory(this.settings);
		};
		if (!requested && catalogBatches) {
			const first = await this.client.request("/v1/items", { page: 1, limit: 500 }, signal);
			const total = numeric(first.total);
			if (total === null || !Number.isSafeInteger(total) || total < 0) throw new Error("Invalid catalog total");
			const seen = new Set<string>();
			let nextPage = 1;
			const pages = Math.max(1, Math.ceil(total / 500));
			const stop = new AbortController();
			const combined = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
			let failure: unknown;
			const worker = async () => {
				while (!combined.aborted) {
					const page = nextPage++;
					if (page > pages) return;
					try {
						const response =
							page === 1 ? first : await this.client.request("/v1/items", { page, limit: 500 }, combined);
						if (
							response.total !== total ||
							!Array.isArray(response.data) ||
							response.data.length !== Math.min(500, total - (page - 1) * 500) ||
							(response.page !== undefined && response.page !== page)
						)
							throw new Error("Catalog scope changed or pagination is incomplete; start a new scan");
						const names = response.data.map((entry: unknown) => object(entry).name);
						for (const name of names) {
							if (typeof name !== "string" || !name.trim() || name.length > 300 || seen.has(name))
								throw new Error("Invalid or duplicated catalog identity");
							seen.add(name);
						}
						if (names.length)
							consume(
								await this.client.request("/v1/prices/batch", { items: names }, combined),
								names as string[],
							);
						progress?.(rows.length / markets.length, total);
					} catch (error) {
						if (!stop.signal.aborted) {
							failure = error;
							stop.abort(error);
						}
						return;
					}
				}
			};
			await Promise.all(
				Array.from({ length: Math.min(this.settings.scanConcurrency, this.settings.concurrency, pages) }, () =>
					worker(),
				),
			);
			if (failure) throw failure;
			signal?.throwIfAborted();
			if (seen.size !== total || rows.length / markets.length !== total)
				throw new Error("Incomplete catalog quote scope");
		} else if (!requested) await this.client.streamPrices(consumeItem, signal);
		else {
			let nextOffset = 0;
			const worker = async () => {
				for (;;) {
					const offset = nextOffset;
					nextOffset += 500;
					if (offset >= requested!.length) return;
					signal?.throwIfAborted();
					const batch = requested!.slice(offset, offset + 500);
					consume(await this.client.request("/v1/prices/batch", { items: batch }, signal, false, markets), batch);
					progress?.(rows.length / markets.length, requested!.length);
				}
			};
			const results = await Promise.allSettled(
				Array.from({ length: Math.min(this.settings.scanConcurrency, this.settings.concurrency) }, () => worker()),
			);
			for (const result of results) if (result.status === "rejected") throw result.reason;
		}
		rows.sort((a, b) => (a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
		return { rows, total: rows.length / markets.length };
	}
	async bulk(params: BulkParams, signal?: AbortSignal): Promise<Row> {
		const limit = params.limit ?? 20,
			offset = params.offset ?? 0;
		if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0)
			throw new Error("Invalid bulk pagination");
		let snapshot: BulkSnapshot;
		if (params.snapshotRef) {
			if (params.items || params.markets) throw new Error("snapshotRef cannot be combined with a new quote scope");
			const found = await this.get(params.snapshotRef);
			if (!found || found.kind !== "bulk_quotes") {
				const original = this.client.data?.store.get("bulk-references", params.snapshotRef);
				if (original)
					return {
						...(await this.bulk(
							{
								items: Array.isArray(original.items) ? original.items.map(String) : undefined,
								markets: Array.isArray(original.markets) ? (original.markets as Market[]) : undefined,
								offset,
								limit,
							},
							signal,
						)),
						snapshotChanged: true,
					};
				return { ...this.unavailable(params.snapshotRef), kind: "bulk_quotes", snapshotRef: params.snapshotRef };
			}
			snapshot = found;
		} else {
			const markets = [...new Set(params.markets ?? [this.settings.defaultMarkets[0]])];
			if (!markets.length) throw new Error("At least one market is required");
			const createdAt = this.now();
			const result = await this.quotes(params.items, markets, signal);
			snapshot = {
				kind: "bulk_quotes",
				ref: `bulk:${randomUUID()}`,
				createdAt,
				fetchedAt: this.now(),
				expiresAt: createdAt + Math.min(300, this.settings.scanSnapshotTtlSeconds) * 1000,
				rows: result.rows,
				total: result.total,
				scope: params.items ? "items" : "tracked_market",
			};
			this.save(snapshot);
			await this.client.data?.store.put("bulk-references", snapshot.ref, { items: params.items, markets }, signal);
		}
		const names = [...new Set(snapshot.rows.map((row) => row.item))].slice(offset, offset + limit);
		const wanted = new Set(names);
		const groups = new Map<string, Row[]>();
		for (const row of snapshot.rows)
			if (wanted.has(row.item))
				groups.set(row.item, [...(groups.get(row.item) ?? []), { ...row, ...this.quality(row) }]);
		return {
			kind: "bulk_quotes",
			...aggregateQuality(snapshot.rows.map((row) => this.quality(row))),
			snapshotRef: snapshot.ref,
			scope: snapshot.scope,
			total: snapshot.total,
			offset,
			limit,
			fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
			expiresAt: new Date(snapshot.expiresAt).toISOString(),
			evaluatedAt: new Date(this.now()).toISOString(),
			requestStatus: "success",
			items: [...groups].map(([item, channels]) => ({ item, channels })),
			hasMore: offset + names.length < snapshot.total,
			instruction:
				"Paginated snapshot, not guaranteed execution. decisionUsable means basic research eligibility only. Source freshness is recalculated on every read.",
		};
	}
	private result(job: ScanJob, limit: number): Row {
		try {
			checkScanMemory(this.settings, job.entries.length * 2048);
		} catch (error) {
			if (!(error instanceof ScanMemoryError)) throw error;
			return {
				...this.checkpoint(job),
				status: "partial",
				requestStatus: "partial",
				dataQuality: { status: "incomplete" },
				decisionUsable: false,
				reasonCodes: ["memory_budget_exceeded"],
				resumable: job.snapshotReady && this.now() < job.expiresAt,
				candidates: [],
				instruction:
					"The checkpoint is retained, but ranking cannot be allocated within the RSS protection budget.",
			};
		}
		const exclusions = { ...job.initialExclusions };
		const evaluatedAt = this.now();
		const candidates = job.entries.flatMap((entry) => {
			if (job.status === "failed" || job.status === "expired") return [];
			if (!entry.metrics) return [];
			const reasons = [
				...this.quoteReasons(entry.quote, job.currency, job.config, evaluatedAt),
				...historyFilter(entry.metrics, job.config.filters),
			];
			if (job.market === "steam") {
				if (entry.metrics.steamDailyVolumeMedian === null) reasons.push("liquidity_evidence_missing");
				else if (entry.metrics.steamDailyVolumeMedian < job.config.filters.minSteamDailyVolume)
					reasons.push("illiquid");
			}
			if (reasons.length) {
				addReasons(exclusions, reasons);
				return [];
			}
			const row = entry.quote;
			return [
				{
					...row,
					metrics: entry.metrics,
					historyFetchedAt: entry.historyFetchedAt,
					spreadPercent: new Decimal(row.ask!).minus(row.bid!).div(row.bid!).times(100).toNumber(),
					liquidity:
						job.market === "steam"
							? entry.metrics.steamDailyVolumeMedian!
							: Math.min(Math.log1p(row.sellOrders!), Math.log1p(row.buyOrders!)),
					liquidityEvidence:
						job.market === "steam" ? "steam_daily_executed_volume" : "listing_and_order_count_proxy",
					...this.quality(row, evaluatedAt),
					risks: [
						"Research rank is not an upside probability or an execution guarantee.",
						"History is USD; current native quotes must not be compared numerically across currencies.",
						...(job.market === "steam"
							? ["Steam activity applies only to Steam; proceeds are wallet funds."]
							: ["Order counts do not establish executed turnover or depth at the best price."]),
						...(row.sellOrders === 0 || row.buyOrders === 0
							? ["Explicit zero order counts: low quotation liquidity despite the relaxed threshold."]
							: []),
						...(entry.metrics.windows.some((window) => window.validDays < window.expectedDays)
							? ["History gaps reset drawdown peaks and may understate losses."]
							: []),
					],
				},
			];
		});
		const ranked = rankCandidates(candidates, job.config.weights);
		const completedItems = job.entries.filter((entry) => entry.metrics).length;
		return {
			kind: "scan",
			scanRef: job.ref,
			status: job.status,
			requestStatus:
				job.status === "completed"
					? "success"
					: job.status === "cancelled"
						? "cancelled"
						: job.status === "failed" || job.status === "expired"
							? "failed"
							: "partial",
			dataQuality: { status: job.status === "completed" ? "complete" : "incomplete" },
			decisionUsable: job.status === "completed" && ranked.length > 0,
			reasonCodes: job.reason ? [job.reason] : [],
			failureMessage: job.failureMessage,
			algorithmVersion: "research-screen-v2",
			quoteAcquisition: job.scope === "items" ? "item_batches" : this.settings.scanQuoteSource,
			scope: job.scope,
			universeCount: job.universeCount,
			pendingQuoteItems: job.pendingQuoteItems ?? 0,
			market: job.market,
			currency: job.currency,
			effectiveConfig: job.config,
			historyEnd: date(job.today - DAY),
			createdAt: new Date(job.createdAt).toISOString(),
			expiresAt: new Date(job.expiresAt).toISOString(),
			evaluatedAt: new Date(evaluatedAt).toISOString(),
			rankingFinal: job.status === "completed",
			resumable: job.snapshotReady && ["partial", "cancelled"].includes(job.status) && evaluatedAt < job.expiresAt,
			retryAfter: job.retryAfter,
			plannedItems: job.entries.length,
			completedItems,
			pendingItems: job.entries.length - completedItems,
			failedItems: job.entries.filter((entry) => entry.error).length,
			exclusions,
			candidateCount: ranked.length,
			candidates: ranked.slice(0, limit),
			instruction:
				"Only a completed scan is a final ranking of the declared scope. Scores describe this eligible cohort, not future upside probabilities. Resume only with the original valid snapshot; do not check thousands of items with LLM calls.",
		};
	}
	async scan(params: ScanParams, signal?: AbortSignal, progress?: ScanProgress): Promise<Row> {
		const limit = params.limit ?? 10;
		if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("Scan limit must be between 1 and 50");
		let job: ScanJob;
		if (params.scanRef) {
			if (params.items || params.market || params.currency || params.windows || params.filters || params.weights)
				throw new Error("A scanRef freezes its scope and parameters; create a new scan to change them");
			const found = await this.get(params.scanRef);
			if (!found || found.kind !== "scan") return this.unavailable(params.scanRef);
			job = found;
			if (
				!params.resume ||
				this.running.has(job.ref) ||
				!job.snapshotReady ||
				job.status === "completed" ||
				job.status === "failed"
			)
				return this.result(job, limit);
		} else {
			if (params.resume) throw new Error("resume requires scanRef");
			const defaults = this.settings.scanDefaults;
			const config = scanConfig({
				windows: params.windows ?? defaults.windows,
				filters: { ...defaults.filters, ...params.filters },
				weights: params.weights
					? {
							...Object.fromEntries(Object.entries(defaults.weights).map(([key, value]) => [key, value * 100])),
							...params.weights,
						}
					: defaults.weights,
			});
			const createdAt = this.now();
			const today = Math.floor(createdAt / DAY) * DAY;
			const market = params.market ?? this.settings.defaultMarkets[0];
			job = {
				kind: "scan",
				ref: `scan:${randomUUID()}`,
				createdAt,
				expiresAt: Math.min(createdAt + this.settings.scanSnapshotTtlSeconds * 1000, today + DAY),
				today,
				market,
				currency: params.currency ?? (market === "buff" || market === "youpin" ? "CNY" : "USD"),
				config,
				status: "running",
				snapshotReady: false,
				scope: params.items ? "items" : "tracked_market",
				universeCount: 0,
				initialExclusions: {},
				entries: [],
			};
			this.save(job);
		}
		this.running.add(job.ref);
		const timeout = AbortSignal.timeout(this.settings.scanStepTimeoutMs);
		const stop = new AbortController();
		const combined = AbortSignal.any([timeout, stop.signal, ...(signal ? [signal] : [])]);
		try {
			job = { ...job, status: "running", reason: undefined, retryAfter: undefined, failureMessage: undefined };
			this.save(job);
			progress?.(this.checkpoint(job));
			if (!job.snapshotReady) {
				const source = await this.quotes(
					params.items,
					[job.market],
					combined,
					this.settings.scanQuoteSource === "catalog_batches",
					(done, total) =>
						progress?.({ ...this.checkpoint(job), phase: "quotes", quotedItems: done, universeCount: total }),
				);
				const initialExclusions: Partial<Record<ReasonCode, number>> = {};
				const entries: ScanEntry[] = [];
				for (const row of source.rows) {
					const reasons = this.quoteReasons(row, job.currency, job.config);
					if (reasons.length) addReasons(initialExclusions, reasons);
					else entries.push({ quote: row });
				}
				const next = {
					...job,
					snapshotReady: true,
					universeCount: source.total,
					pendingQuoteItems: source.rows.filter((row) => row.refreshFailed).length,
					initialExclusions,
					entries,
				};
				this.save(next);
				job = next;
			}
			// Freeze this invocation's work list: a failed batch is not retried in a tight loop.
			const pending = job.entries.filter((entry) => !entry.metrics).map((entry) => entry.quote.item);
			let nextOffset = 0;
			let stopped: unknown;
			const worker = async () => {
				for (;;) {
					if (stop.signal.aborted || job.status === "expired") return;
					const offset = nextOffset;
					nextOffset += this.settings.scanBatchSize;
					if (offset >= pending.length) return;
					try {
						combined.throwIfAborted();
						if (this.now() >= job.expiresAt) {
							job = { ...job, status: "expired", reason: "scan_reference_expired" };
							return;
						}
						checkScanMemory(this.settings);
						const batch = pending.slice(offset, offset + this.settings.scanBatchSize);
						const updates = new Map<
							string,
							{ metrics?: HistoryMetrics; historyFetchedAt?: string; error?: string }
						>();
						try {
							const response = await this.client.request(
								"/v1/history/batch",
								{
									items: batch,
									marketplace: job.market,
									interval: "daily",
									from: date(job.today - (Math.max(job.config.windows[2], 7) + 1) * DAY),
									to: date(job.today - DAY),
								},
								combined,
							);
							if (response.__refreshFailure) throw new Error("Historical evidence could not be refreshed");
							if (
								!response.data ||
								typeof response.data !== "object" ||
								Array.isArray(response.data) ||
								(response.marketplace && response.marketplace !== job.market) ||
								(response.interval && response.interval !== "daily")
							)
								throw new Error("History batch identity or granularity mismatch");
							const data = object(response.data);
							for (const item of batch)
								updates.set(
									item,
									Array.isArray(data[item])
										? {
												metrics: scanHistory(data[item], job.today, job.config, job.market),
												historyFetchedAt: new Date(this.now()).toISOString(),
											}
										: { error: "history_item_missing_or_invalid" },
								);
						} catch (error) {
							if (
								combined.aborted ||
								error instanceof RateLimitError ||
								error instanceof ScanMemoryError ||
								error instanceof RequestTimeoutError
							)
								throw error;
							for (const item of batch) updates.set(item, { error: "history_batch_failed" });
						}
						const next = {
							...job,
							entries: job.entries.map((entry) =>
								updates.has(entry.quote.item)
									? { quote: entry.quote, ...updates.get(entry.quote.item)! }
									: entry,
							),
						};
						this.save(
							next,
							next.entries.filter((entry) => updates.has(entry.quote.item)),
						);
						job = next;
						progress?.(this.checkpoint(job));
					} catch (error) {
						if (!stop.signal.aborted) {
							stopped = error;
							stop.abort(error);
						}
						return;
					}
				}
			};
			await Promise.all(
				Array.from(
					{
						length: Math.min(
							this.settings.scanConcurrency,
							this.settings.concurrency,
							Math.max(1, Math.ceil(pending.length / this.settings.scanBatchSize)),
						),
					},
					() => worker(),
				),
			);
			if (stopped) throw stopped;
			combined.throwIfAborted();
			if (job.status !== "expired")
				job = {
					...job,
					status: job.entries.every((entry) => entry.metrics) && !job.pendingQuoteItems ? "completed" : "partial",
					reason: job.pendingQuoteItems
						? "quote_refresh_incomplete"
						: job.entries.some((entry) => entry.error)
							? "history_batches_incomplete"
							: undefined,
				};
		} catch (error) {
			const cancelled = signal?.aborted;
			job = {
				...job,
				status: cancelled ? "cancelled" : job.snapshotReady ? "partial" : "failed",
				reason: cancelled
					? "user_cancelled"
					: timeout.aborted
						? "step_timeout"
						: error instanceof RequestTimeoutError
							? "request_timeout"
							: error instanceof RateLimitError
								? "provider_rate_limited"
								: error instanceof ScanMemoryError
									? "memory_budget_exceeded"
									: error instanceof ScanDiskError
										? "disk_budget_exceeded"
										: "snapshot_request_failed",
				retryAfter: error instanceof RateLimitError ? this.client.cooldownUntil() : undefined,
				failureMessage: cancelled
					? "Scan cancelled by the user."
					: timeout.aborted
						? "Scan step time budget reached; completed batches are retained."
						: error instanceof Error
							? error.message.slice(0, 500)
							: "Snapshot request failed.",
			};
			if (!job.snapshotReady && timeout.aborted) job.status = "failed";
		} finally {
			this.running.delete(job.ref);
		}
		if (this.now() >= job.expiresAt) job = { ...job, status: "expired", reason: "scan_reference_expired" };
		// Only the last admitted compact checkpoint survives an allocation failure.
		try {
			this.save(job);
		} catch (error) {
			if (!(error instanceof ScanMemoryError) && !(error instanceof ScanDiskError)) throw error;
			const stored = this.snapshots.get(job.ref);
			if (stored) stored.value = { ...job, entries: [] };
		}
		return this.result(job, limit);
	}
	private checkpoint(job: ScanJob): Row {
		return {
			kind: "scan",
			scanRef: job.ref,
			status: job.status,
			rankingFinal: false,
			completedItems: job.entries.filter((entry) => entry.metrics).length,
			plannedItems: job.entries.length,
			expiresAt: new Date(job.expiresAt).toISOString(),
			instruction: "Checkpoint only; resume with scanRef after interruption. No final market ranking yet.",
		};
	}
}
