import { Decimal } from "decimal.js";
import { estimateNetUnitPrice, FEE_SOURCES, FEES_VERIFIED_AT } from "./fees.ts";
import { historyIndicators } from "./indicators.ts";
import { type MarketService, sourceAge } from "./market.ts";
import { aggregateQuality, quoteQuality } from "./quality.ts";
import { DEFAULTS, type SkinSettings } from "./settings.ts";
import type { HistoryPoint, Market, Query, Row } from "./types.ts";

export interface PortfolioPosition {
	item: string;
	market: Market;
	quantity: number;
	unitCost: number;
	currency: "CNY" | "USD";
}
export interface PortfolioObservation {
	position: PortfolioPosition;
	bid: number | null;
	ask?: number | null;
	quoteCurrency?: string;
	sourceTime?: string | null;
	fetchedAt?: string;
	freshness?: unknown;
	nameZh?: string;
	historyFetchedAt?: string;
	history?: HistoryPoint[];
	error?: string;
	quoteError?: string;
}

export function summarizePortfolio(
	observations: PortfolioObservation[],
	from: string,
	to: string,
	sellFeeRates: Partial<Record<Market, number>> = {},
	settings: SkinSettings = DEFAULTS,
	now = Date.now(),
): Row {
	const groups = new Map<string, PortfolioObservation[]>();
	for (const observation of observations) {
		const p = observation.position;
		if (!Number.isSafeInteger(p.quantity) || p.quantity <= 0 || !Number.isFinite(p.unitCost) || p.unitCost < 0)
			throw new Error("Positions require a positive integer quantity and a nonnegative unit cost");
		const settlement = p.market === "steam" ? "steam_wallet" : "cash";
		const key = `${settlement}:${p.currency}`;
		const entries = groups.get(key) ?? [];
		entries.push(observation);
		groups.set(key, entries);
	}
	const money = (value: Decimal) => value.toSignificantDigits(14).toString();
	const result = {
		kind: "portfolio",
		model: "fixed_current_holdings_snapshot",
		valuationBasis: "current_bid",
		withdrawalFeesIncluded: false,
		feesVerifiedAt: FEES_VERIFIED_AT,
		feeSources: FEE_SOURCES,
		groups: [...groups].map(([key, entries]) => {
			let cost = new Decimal(0);
			let coveredCost = new Decimal(0);
			let gross = new Decimal(0);
			let net = new Decimal(0);
			let quoted = 0;
			let netKnown = 0;
			const positions = entries.map((entry) => {
				const p = entry.position;
				const basis = new Decimal(p.unitCost).times(p.quantity);
				cost = cost.plus(basis);
				const quality = quoteQuality(
					{
						market: p.market,
						currency: entry.quoteCurrency === "CNY" || entry.quoteCurrency === "USD" ? entry.quoteCurrency : null,
						sourceTime: entry.sourceTime ?? null,
						quote: { ask: entry.ask, bid: entry.bid },
						error: entry.quoteError,
					},
					settings,
					now,
				);
				const usable =
					quality.decisionUsable &&
					entry.bid !== null &&
					Number.isFinite(entry.bid) &&
					entry.bid > 0 &&
					entry.quoteCurrency === p.currency;
				const value = usable ? new Decimal(entry.bid!).times(p.quantity) : null;
				const unitNet = usable ? estimateNetUnitPrice(entry.bid!, p.market, sellFeeRates[p.market]) : null;
				const proceeds = unitNet?.times(p.quantity) ?? null;
				if (value) {
					gross = gross.plus(value);
					coveredCost = coveredCost.plus(basis);
					quoted++;
				}
				if (proceeds) {
					net = net.plus(proceeds);
					netKnown++;
				}
				quality.decisionUsable = usable;
				if (entry.quoteCurrency !== p.currency) quality.reasonCodes.push("currency_mismatch");
				if (entry.error && quality.requestStatus === "success") quality.requestStatus = "partial";
				return {
					...p,
					...quality,
					decisionUsable: usable,

					nameZh: entry.nameZh,
					costBasis: money(basis),
					bid: entry.bid,
					quoteCurrency: entry.quoteCurrency ?? null,
					grossValue: value ? money(value) : null,
					grossPnl: value ? money(value.minus(basis)) : null,
					estimatedNetValue: proceeds ? money(proceeds) : null,
					estimatedNetPnl: proceeds ? money(proceeds.minus(basis)) : null,
					feeRateOverride: sellFeeRates[p.market] ?? null,
					sourceTime: entry.sourceTime ?? null,
					fetchedAt: entry.fetchedAt ?? null,
					freshness: sourceAge(entry.sourceTime, now, settings.staleMinutes[p.market]),
					error:
						entry.error ??
						(!usable ? "Quote fails basic current research eligibility or cost/quote currencies differ" : null),
				};
			});
			const maps = entries.map(
				(entry) =>
					new Map(
						(entry.history ?? [])
							.filter((p) => p.price !== null && Number.isFinite(p.price) && p.price > 0)
							.map((p) => [p.timestamp, p.price!]),
					),
			);
			const points: HistoryPoint[] = [];
			for (const [timestamp] of maps[0] ?? []) {
				if (!maps.every((series) => series.has(timestamp))) continue;
				const total = maps.reduce(
					(sum, series, i) => sum.plus(new Decimal(series.get(timestamp)!).times(entries[i].position.quantity)),
					new Decimal(0),
				);
				points.push({ timestamp, price: total.toNumber(), volume: null, volume24h: null });
			}
			const history = historyIndicators(points, from, to, "daily");
			const costLots = new Map<string, { item: string; market: Market; quantity: number; cost: Decimal }>();
			for (const entry of entries) {
				const p = entry.position;
				const lotKey = `${p.market}:${p.item}`;
				const lot = costLots.get(lotKey) ?? { item: p.item, market: p.market, quantity: 0, cost: new Decimal(0) };
				lot.quantity += p.quantity;
				lot.cost = lot.cost.plus(new Decimal(p.unitCost).times(p.quantity));
				costLots.set(lotKey, lot);
			}
			const complete = quoted === entries.length;
			const netComplete = netKnown === entries.length;
			return {
				...aggregateQuality(positions),
				settlement: key.split(":")[0],
				currency: entries[0].position.currency,
				positions,
				costBasesByItem: [...costLots.values()].map((lot) => ({
					item: lot.item,
					market: lot.market,
					quantity: lot.quantity,
					costBasis: money(lot.cost),
					weightedUnitCost: money(lot.cost.div(lot.quantity)),
				})),
				costBasis: money(cost),
				quantity: entries.reduce((sum, entry) => sum + entry.position.quantity, 0),
				quoteCoverage: {
					availablePositions: quoted,
					totalPositions: entries.length,
					coveredCostBasis: money(coveredCost),
				},
				grossValue: complete ? money(gross) : null,
				coveredGrossValue: money(gross),
				grossPnl: complete ? money(gross.minus(cost)) : null,
				grossPnlPercent: complete && cost.gt(0) ? money(gross.minus(cost).div(cost).times(100)) : null,
				estimatedNetValue: netComplete ? money(net) : null,
				estimatedNetPnl: netComplete ? money(net.minus(cost)) : null,
				estimatedNetPnlPercent: netComplete && cost.gt(0) ? money(net.minus(cost).div(cost).times(100)) : null,
				history: {
					inputs: entries.map((entry) => ({
						item: entry.position.item,
						market: entry.position.market,
						quantity: entry.position.quantity,
						fetchedAt: entry.historyFetchedAt ?? null,
						query: {
							kind: "history",
							item: entry.position.item,
							markets: [entry.position.market],
							from,
							to,
							interval: "daily",
						},
					})),
					currency: "USD",
					valuationBasis: "historical_price_observations",
					requestedFrom: from,
					requestedTo: to,
					quality: history.quality,
					indicators: history.indicators,
					sample: history.visible.slice(-6),
					limitations:
						"Hypothetical fixed-quantity gross USD history, not realized account performance or historical bid liquidation. Only shared timestamps count; no forward filling. Drawdown resets at gaps and may understate unobserved losses. Historical USD is not converted to cost currency or combined with current CNY PnL.",
				},
				status: complete && netComplete && history.quality.coverage === 1 ? "complete" : "partial",
			};
		}),
		instruction:
			"Use quantity-weighted portfolio totals, not averages of item returns or drawdowns. Keep currencies and cash versus Steam wallet groups separate. Fee-adjusted values estimate current selling proceeds, excluding withdrawal, tax, slippage and fill certainty. History is a hypothetical current-holdings backtest; no transaction ledger or realized PnL is inferred.",
	};
	return {
		...result,
		...aggregateQuality(result.groups),
		dataQuality: { status: result.groups.some((group) => group.status === "partial") ? "incomplete" : "complete" },
	};
}

export async function analyzePortfolio(
	service: MarketService,
	positions: PortfolioPosition[],
	window: { from: string; to: string },
	sellFeeRates?: Partial<Record<Market, number>>,
	refresh = false,
	signal?: AbortSignal,
): Promise<Row> {
	const observations = await Promise.all(
		positions.map(async (position): Promise<PortfolioObservation> => {
			const base: Query = { kind: "quotes", item: position.item, markets: [position.market] };
			const observation: PortfolioObservation = { position, bid: null };
			await Promise.all([
				(async () => {
					try {
						const { result } = await service.query(base, refresh, signal);
						const channel = result.channels[0];
						observation.nameZh = result.identity?.nameZh;
						const bid = channel.quote?.bid;
						observation.bid = typeof bid === "number" ? bid : null;
						observation.ask = typeof channel.quote?.ask === "number" ? channel.quote.ask : null;
						observation.quoteCurrency = channel.currency ?? undefined;
						observation.sourceTime = channel.sourceTime;
						observation.fetchedAt = result.fetchedAt;
						observation.freshness = sourceAge(
							channel.sourceTime,
							Date.now(),
							service.settings.staleMinutes[position.market],
						);
					} catch (error) {
						if (signal?.aborted) throw error;
						observation.quoteError = error instanceof Error ? error.message : "Quote unavailable";
						observation.error = observation.quoteError;
					}
				})(),
				(async () => {
					try {
						const { result } = await service.query(
							{ ...base, ...window, kind: "history", interval: "daily" },
							refresh,
							signal,
						);
						observation.history = result.channels[0].history?.points;
						observation.historyFetchedAt = result.fetchedAt;
					} catch (error) {
						if (signal?.aborted) throw error;
						observation.error = [
							observation.error,
							error instanceof Error ? error.message : "History unavailable",
						]
							.filter(Boolean)
							.join("; ");
					}
				})(),
			]);
			return observation;
		}),
	);
	return {
		...summarizePortfolio(observations, window.from, window.to, sellFeeRates, service.settings),
		fetchedAt: new Date().toISOString(),
	};
}
