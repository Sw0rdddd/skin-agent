import { Decimal } from "decimal.js";
import { quoteQuality, sourceAge } from "./quality.ts";
import type { SkinSettings } from "./settings.ts";
import { type Channel, type Market, numeric, object, type Row } from "./types.ts";

export function pick(source: Row, fields: string[]): Row {
	return Object.fromEntries(
		fields.filter((field) => Object.hasOwn(source, field)).map((field) => [field, source[field]]),
	);
}

export function normalizeQuote(market: Market, raw: Row, fetchedAt: string, settings: SkinSettings): Channel {
	fetchedAt = typeof raw.__fetchedAt === "string" ? raw.__fetchedAt : fetchedAt;
	const native = object(raw.native_currency);
	const cny = (market === "buff" || market === "youpin") && native.code === "CNY";
	const rawAsk = cny ? native.ask : raw.ask;
	const rawBid = cny ? native.bid : Object.hasOwn(raw, "bid") ? raw.bid : raw.highest_bid;
	const ask = numeric(rawAsk);
	const bid = numeric(rawBid);
	const warnings: string[] = [];
	if (raw.__refreshFailure) warnings.push(String(raw.__refreshFailure));
	const priceState = (value: unknown): string =>
		value === undefined
			? "missing"
			: value === null
				? "null"
				: numeric(value) === null
					? "invalid"
					: Number(value) < 0
						? "negative"
						: value === 0
							? "zero"
							: "positive";
	const askState = priceState(rawAsk);
	const bidState = priceState(rawBid);
	if (!(ask !== null && ask > 0)) warnings.push("No positive ask available");
	if (!(bid !== null && bid > 0)) warnings.push("No positive bid available");
	if (ask !== null && bid !== null && bid > ask) warnings.push("Crossed quote: bid exceeds ask");
	const orders = numeric(raw.ask_volume ?? raw.sell_order_count);
	if (orders === 0) warnings.push("No sell orders reported");
	if (orders === null) warnings.push("Sell order count unavailable");
	const freshness = sourceAge(raw.updated_at, Date.parse(fetchedAt), settings.staleMinutes[market]);
	if (freshness.status !== "within_threshold") warnings.push(`Source freshness: ${freshness.status}`);
	const spread =
		ask !== null && ask > 0 && bid !== null && bid > 0
			? {
					absolute: new Decimal(ask).minus(bid).toString(),
					percentOfBid: new Decimal(ask).minus(bid).div(bid).times(100).toSignificantDigits(12).toString(),
					includesFees: false,
				}
			: null;
	const channel: Channel = {
		market,
		currency: cny ? "CNY" : raw.currency === undefined || raw.currency === "USD" ? "USD" : null,
		fetchedAt,
		sourceTime: typeof raw.updated_at === "string" ? raw.updated_at : null,
		quote: {
			refreshFailed: Boolean(raw.__refreshFailure),
			ask,
			bid,
			askState,
			bidState,
			rawFields: pick(raw, [
				"ask",
				"bid",
				"highest_bid",
				"native_currency",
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
			]),
			quantitySemantics:
				market === "steam"
					? "Steam order counts; volume_24h is rolling Steam trade volume"
					: market === "csfloat"
						? "Listing count and aggregate buy-order quantity; not executed volume or variant-specific bids"
						: "Platform-specific listing/order counts; not executed volume",
			freshness,
			spread,
		},
		provenance: [],
		warnings,
	};
	return { ...channel, ...quoteQuality(channel, settings, Date.parse(fetchedAt)) };
}
