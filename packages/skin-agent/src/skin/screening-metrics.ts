import { Decimal } from "decimal.js";
import { DAY } from "./indicators.ts";
import type { ReasonCode } from "./quality.ts";
import { array, numeric, object } from "./types.ts";

export interface ScanFilters {
	minCoverage: number;
	maxGapDays: number;
	maxSpreadPercent: number;
	minSellOrders: number;
	minBuyOrders: number;
	minSteamDailyVolume: number;
	minPrice?: number;
	maxPrice?: number;
	minChangePercent?: number;
	maxChangePercent?: number;
	maxVolatilityPercent?: number;
	maxDrawdownPercent?: number;
}
export interface ScanWeights {
	trend: number;
	drawdown: number;
	volatility: number;
	spread: number;
	liquidity: number;
}
export interface ScanConfig {
	windows: number[];
	filters: ScanFilters;
	weights: ScanWeights;
}
export const DEFAULT_SCAN_CONFIG: ScanConfig = {
	windows: [7, 30, 90],
	filters: {
		minCoverage: 0.95,
		maxGapDays: 2,
		maxSpreadPercent: 5,
		minSellOrders: 1,
		minBuyOrders: 1,
		minSteamDailyVolume: 1,
	},
	weights: { trend: 35, drawdown: 20, volatility: 20, spread: 15, liquidity: 10 },
};

export function scanConfig(
	input: { windows?: number[]; filters?: Partial<ScanFilters>; weights?: Partial<ScanWeights> } = {},
): ScanConfig {
	const windows = [...(input.windows ?? DEFAULT_SCAN_CONFIG.windows)];
	if (
		windows.length !== 3 ||
		windows.some((n, i) => !Number.isInteger(n) || n < 3 || n > 365 || (i > 0 && n <= windows[i - 1]))
	)
		throw new Error("windows must contain three increasing complete-day periods between 3 and 365");
	const filters = { ...DEFAULT_SCAN_CONFIG.filters, ...input.filters };
	for (const [key, value] of Object.entries(filters)) {
		if (
			!(key in DEFAULT_SCAN_CONFIG.filters) &&
			![
				"minPrice",
				"maxPrice",
				"minChangePercent",
				"maxChangePercent",
				"maxVolatilityPercent",
				"maxDrawdownPercent",
			].includes(key)
		)
			throw new Error(`Unknown scan filter: ${key}`);
		if (
			typeof value !== "number" ||
			!Number.isFinite(value) ||
			(!["minChangePercent", "maxChangePercent"].includes(key) && value < 0)
		)
			throw new Error(`Invalid scan filter: ${key}`);
	}
	if (
		filters.minCoverage <= 0 ||
		filters.minCoverage > 1 ||
		[filters.maxGapDays, filters.minSellOrders, filters.minBuyOrders].some((v) => !Number.isInteger(v))
	)
		throw new Error("Invalid coverage or order-count threshold");
	if (filters.minPrice !== undefined && filters.maxPrice !== undefined && filters.minPrice > filters.maxPrice)
		throw new Error("minPrice exceeds maxPrice");
	if (
		filters.minChangePercent !== undefined &&
		filters.maxChangePercent !== undefined &&
		filters.minChangePercent > filters.maxChangePercent
	)
		throw new Error("minChangePercent exceeds maxChangePercent");
	const weights = { ...DEFAULT_SCAN_CONFIG.weights, ...input.weights };
	for (const [key, value] of Object.entries(weights))
		if (
			!(key in DEFAULT_SCAN_CONFIG.weights) ||
			typeof value !== "number" ||
			!Number.isFinite(value) ||
			value < 0 ||
			value > 1e6
		)
			throw new Error(`Invalid scan weight: ${key}`);
	const sum = Object.values(weights).reduce((a, b) => a + b, 0);
	if (!sum) throw new Error("At least one scan weight must be positive");
	for (const key of Object.keys(weights) as (keyof ScanWeights)[]) weights[key] /= sum;
	return { windows, filters, weights };
}

export interface WindowMetrics {
	days: number;
	from: string;
	to: string;
	baselineDate: string;
	changePercent: number | null;
	validDays: number;
	expectedDays: number;
	requiredDays: number;
	longestGapDays: number;
	volatilityPercent: number | null;
	returnSamples: number;
	maxDrawdownPercent: number;
}
export interface HistoryMetrics {
	windows: WindowMetrics[];
	steamDailyVolumeMedian: number | null;
	reasonCodes: ReasonCode[];
	conflictingDays: number;
}

/** UTC day identities are deduplicated; conflicting values invalidate that day. */
export function scanHistory(raw: unknown, today: number, config: ScanConfig, market: string): HistoryMetrics {
	const byDay = new Map<number, { price: number | null; volume: number | null }>();
	const conflicts = new Set<number>();
	for (const entry of array(raw)) {
		const row = object(entry);
		const time = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
		if (!Number.isFinite(time)) continue;
		const day = Math.floor(time / DAY) * DAY;
		if (row.conflict) conflicts.add(day);
		if (day < today - (Math.max(config.windows[2], 7) + 1) * DAY || day >= today) continue;
		const point = {
			price: numeric(row.price),
			volume: numeric(row.volume),
		};
		const previous = byDay.get(day);
		if (previous && (previous.price !== point.price || (market === "steam" && previous.volume !== point.volume)))
			conflicts.add(day);
		byDay.set(day, point);
	}
	for (const day of conflicts) byDay.delete(day);
	const reasons = new Set<ReasonCode>();
	if (conflicts.size) reasons.add("history_bucket_conflict");
	const windows = config.windows.map((days): WindowMetrics => {
		const from = new Date(today - days * DAY).toISOString().slice(0, 10);
		const to = new Date(today - DAY).toISOString().slice(0, 10);
		const baselineDate = new Date(today - (days + 1) * DAY).toISOString().slice(0, 10);
		// Compute only the scan's required statistics, without constructing display indicators or series copies.
		let validDays = 0,
			gap = 0,
			longestGapDays = 0,
			returnSamples = 0,
			mean = 0,
			m2 = 0,
			peak = 0,
			maxDrawdownPercent = 0;
		let previous: number | undefined;
		for (let day = today - days * DAY; day < today; day += DAY) {
			const price = byDay.get(day)?.price;
			if (price === null || price === undefined || price <= 0) {
				longestGapDays = Math.max(longestGapDays, ++gap);
				previous = undefined;
				continue;
			}
			validDays++;
			gap = 0;
			if (previous === undefined) peak = price;
			else {
				const dailyReturn = Math.log(price / previous);
				returnSamples++;
				const delta = dailyReturn - mean;
				mean += delta / returnSamples;
				m2 += delta * (dailyReturn - mean);
				peak = Math.max(peak, price);
				maxDrawdownPercent = Math.max(maxDrawdownPercent, ((peak - price) / peak) * 100);
			}
			previous = price;
		}
		const volatilityPercent = returnSamples >= 2 ? Math.sqrt(Math.max(0, m2) / (returnSamples - 1)) * 100 : null;
		const requiredDays = new Decimal(config.filters.minCoverage).times(days).ceil().toNumber();
		const baseline = byDay.get(today - (days + 1) * DAY)?.price;
		const last = byDay.get(today - DAY)?.price;
		if (validDays < requiredDays || longestGapDays > config.filters.maxGapDays)
			reasons.add("history_coverage_insufficient");
		if (!(last !== null && last !== undefined && last > 0)) reasons.add("history_latest_missing");
		if (!(baseline !== null && baseline !== undefined && baseline > 0)) reasons.add("history_baseline_missing");
		if (volatilityPercent === null) reasons.add("history_samples_insufficient");
		return {
			days,
			from,
			to,
			baselineDate,
			changePercent:
				last && baseline && last > 0 && baseline > 0
					? new Decimal(last).minus(baseline).div(baseline).times(100).toNumber()
					: null,
			validDays,
			expectedDays: days,
			requiredDays,
			longestGapDays,
			volatilityPercent,
			returnSamples,
			maxDrawdownPercent,
		};
	});
	const volumes: number[] = [];
	if (market === "steam")
		for (let day = today - 7 * DAY; day < today; day += DAY) {
			const value = byDay.get(day)?.volume;
			if (value !== null && value !== undefined && Number.isInteger(value) && value >= 0) volumes.push(value);
		}
	volumes.sort((a, b) => a - b);
	return {
		windows,
		steamDailyVolumeMedian: volumes.length === 7 ? volumes[3] : null,
		reasonCodes: [...reasons],
		conflictingDays: conflicts.size,
	};
}

export interface RankedInput {
	item: string;
	metrics: HistoryMetrics;
	spreadPercent: number;
	liquidity: number;
}

/** Midrank percentiles with neutral ties; deterministic and independent of input order. */
function percentiles(values: number[]): number[] {
	if (values.length < 2) return values.map(() => 0.5);
	const sorted = values.map((value, i) => ({ value, i })).sort((a, b) => a.value - b.value);
	const output: number[] = [];
	for (let start = 0; start < sorted.length; ) {
		let end = start + 1;
		while (end < sorted.length && sorted[end].value === sorted[start].value) end++;
		const rank = (start + end - 1) / 2 / (values.length - 1);
		for (let i = start; i < end; i++) output[sorted[i].i] = rank;
		start = end;
	}
	return output;
}

export function rankCandidates<T extends RankedInput>(
	items: T[],
	weights: ScanWeights,
): (T & { rank: number; researchScore: number; contributions: ScanWeights })[] {
	const trend = percentiles(items.map((row) => row.metrics.windows[1].changePercent!));
	const drawdown = percentiles(items.map((row) => -row.metrics.windows[2].maxDrawdownPercent));
	const volatility = percentiles(items.map((row) => -row.metrics.windows[1].volatilityPercent!));
	const spread = percentiles(items.map((row) => -row.spreadPercent));
	const liquidity = percentiles(items.map((row) => row.liquidity));
	return items
		.map((row, i) => {
			const contributions = {
				trend:
					(weights.trend *
						100 *
						(trend[i] + row.metrics.windows.filter((window) => window.changePercent! > 0).length / 3)) /
					2,
				drawdown: weights.drawdown * 100 * drawdown[i],
				volatility: weights.volatility * 100 * volatility[i],
				spread: weights.spread * 100 * spread[i],
				liquidity: weights.liquidity * 100 * liquidity[i],
			};
			return {
				...row,
				rank: 0,
				researchScore: Object.values(contributions).reduce((a, b) => a + b, 0),
				contributions,
			};
		})
		.sort((a, b) => b.researchScore - a.researchScore || (a.item < b.item ? -1 : a.item > b.item ? 1 : 0))
		.map((row, i) => ({ ...row, rank: i + 1 }));
}

export function historyFilter(metrics: HistoryMetrics, filters: ScanFilters): ReasonCode[] {
	const reasons = [...metrics.reasonCodes];
	const middle = metrics.windows[1],
		longest = metrics.windows[2];
	if (
		(filters.minChangePercent !== undefined && middle.changePercent! < filters.minChangePercent) ||
		(filters.maxChangePercent !== undefined && middle.changePercent! > filters.maxChangePercent) ||
		(filters.maxVolatilityPercent !== undefined && middle.volatilityPercent! > filters.maxVolatilityPercent) ||
		(filters.maxDrawdownPercent !== undefined && longest.maxDrawdownPercent > filters.maxDrawdownPercent)
	)
		reasons.push("filter_not_met");
	return [...new Set(reasons)];
}
