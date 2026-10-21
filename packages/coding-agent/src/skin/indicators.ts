import { Decimal } from "decimal.js";
import type { HistoryPoint, Interval, Row } from "./types.ts";

export const DAY = 86_400_000;
export function intervalMs(interval: Interval): number {
	return interval === "daily" ? DAY : interval === "hourly" ? 3_600_000 : 600_000;
}

export function dateRange(days: number, now = Date.now()): { from: string; to: string } {
	const today = Math.floor(now / DAY) * DAY;
	return {
		from: new Date(today - days * DAY).toISOString().slice(0, 10),
		to: new Date(today - DAY).toISOString().slice(0, 10),
	};
}

export function validateDate(value: string): number {
	const parsed = Date.parse(value);
	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
		!Number.isFinite(parsed) ||
		new Date(parsed).toISOString().slice(0, 10) !== value
	)
		throw new Error("Dates must be valid YYYY-MM-DD UTC dates");
	return parsed;
}

export function change(current: number, baseline: number): string | null {
	return baseline > 0
		? new Decimal(current).minus(baseline).div(baseline).times(100).toSignificantDigits(12).toString()
		: null;
}

export function historyIndicators(
	points: HistoryPoint[],
	from: string,
	to: string,
	interval: Interval,
	bounds?: { start: number; endExclusive: number },
): { quality: Row; indicators: Row; visible: HistoryPoint[] } {
	const start = bounds?.start ?? validateDate(from);
	const end = bounds?.endExclusive ?? validateDate(to) + DAY;
	if (start >= end) throw new Error("Analysis window must have a positive duration");
	const step = intervalMs(interval);
	const sorted = [...points]
		.filter((point) => Number.isFinite(Date.parse(point.timestamp)))
		.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
	const visible = sorted.filter((point) => Date.parse(point.timestamp) >= start && Date.parse(point.timestamp) < end);
	const valid = visible.filter((point) => point.price !== null && point.price > 0);
	const validByTime = new Map(
		sorted
			.filter((point) => point.price !== null && point.price > 0)
			.map((point) => [Date.parse(point.timestamp), point.price!]),
	);
	const expected = Math.round((end - start) / step);
	let longestGap = 0;
	let gap = 0;
	for (let time = start; time < end; time += step) {
		if (!validByTime.has(time)) {
			gap++;
			longestGap = Math.max(longestGap, gap);
		} else gap = 0;
	}
	const last = valid.at(-1);
	const indicators: Row = {};
	if (!last)
		return {
			quality: {
				expectedPoints: expected,
				validPoints: 0,
				missingPoints: expected,
				longestGapBuckets: longestGap,
				coverage: 0,
			},
			indicators: { unavailableReason: "No positive price observations" },
			visible,
		};
	const lastTime = Date.parse(last.timestamp);
	const lastPrice = last.price!;
	indicators.changes = Object.fromEntries(
		[1, 7, 30, 90].map((days) => {
			const target = lastTime - days * DAY;
			const baseline = validByTime.get(target);
			return [
				`${days}d`,
				baseline === undefined
					? { value: null, reason: "Exact baseline observation missing" }
					: {
							percent: change(lastPrice, baseline),
							baselineTime: new Date(target).toISOString(),
							observedAt: last.timestamp,
						},
			];
		}),
	);
	indicators.movingMeans = Object.fromEntries(
		[7, 30].map((days) => {
			const sample = valid.filter((point) => Date.parse(point.timestamp) > lastTime - days * DAY);
			const expectedPoints = (days * DAY) / step;
			const mean = sample.length
				? sample.reduce((sum, point) => sum.plus(point.price!), new Decimal(0)).div(sample.length)
				: null;
			return [
				`${days}d`,
				{
					value: mean?.toSignificantDigits(12).toString() ?? null,
					validPoints: sample.length,
					expectedPoints,
					missingPoints: Math.max(0, expectedPoints - sample.length),
					deviationPercent: mean?.gt(0)
						? new Decimal(lastPrice).minus(mean).div(mean).times(100).toSignificantDigits(12).toString()
						: null,
				},
			];
		}),
	);
	const prices = valid.map((point) => point.price!);
	const minimum = prices.reduce((minimum, price) => Math.min(minimum, price), Infinity);
	const maximum = prices.reduce((maximum, price) => Math.max(maximum, price), -Infinity);
	indicators.range = {
		minimum,
		maximum,
		last: lastPrice,
		positionPercent:
			maximum > minimum
				? new Decimal(lastPrice)
						.minus(minimum)
						.div(new Decimal(maximum).minus(minimum))
						.times(100)
						.toSignificantDigits(12)
						.toString()
				: null,
	};
	const returns: number[] = [];
	let peak = 0;
	let maxDrawdown = new Decimal(0);
	let previous: HistoryPoint | undefined;
	for (const point of valid) {
		const continuous = previous && Date.parse(point.timestamp) - Date.parse(previous.timestamp) === step;
		if (!continuous) peak = point.price!;
		else {
			if (interval === "daily") returns.push(Math.log(point.price! / previous!.price!));
			peak = Math.max(peak, point.price!);
			maxDrawdown = Decimal.max(maxDrawdown, new Decimal(peak).minus(point.price!).div(peak));
		}
		previous = point;
	}
	const average = returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : 0;
	indicators.volatility = {
		percent:
			returns.length >= 2
				? Math.sqrt(returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (returns.length - 1)) * 100
				: null,
		samples: returns.length,
		definition: "Unannualized sample standard deviation of consecutive daily log returns",
		unavailableReason:
			interval !== "daily"
				? "Daily observations required"
				: returns.length < 2
					? "At least two consecutive daily returns required"
					: undefined,
	};
	indicators.maxDrawdown = {
		percent: maxDrawdown.times(100).toSignificantDigits(12).toString(),
		definition: "Maximum observed drawdown within contiguous segments; gaps reset the peak",
	};
	return {
		quality: {
			expectedPoints: expected,
			validPoints: valid.length,
			missingPoints: Math.max(0, expected - valid.length),
			longestGapBuckets: longestGap,
			coverage: valid.length / expected,
			partialCurrentUtcDay: end > Math.floor(Date.now() / DAY) * DAY,
		},
		indicators,
		visible,
	};
}
