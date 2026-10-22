import type { SkinSettings } from "./settings.ts";
import { array, type Channel, numeric, object, type Row } from "./types.ts";

export type ReasonCode =
	| "quote_missing"
	| "price_missing"
	| "price_nonpositive"
	| "crossed_quote"
	| "source_time_missing"
	| "quote_stale"
	| "future_timestamp"
	| "currency_unknown"
	| "request_failed"
	| "refresh_failed"
	| "history_coverage_insufficient"
	| "history_baseline_missing"
	| "history_samples_insufficient"
	| "history_bucket_conflict"
	| "history_latest_missing"
	| "liquidity_evidence_missing"
	| "liquidity_semantics_unverified"
	| "invalid_order_count"
	| "illiquid"
	| "spread_exceeded"
	| "currency_mismatch"
	| "variant_bid_unverified"
	| "filter_not_met"
	| "memory_budget_exceeded";

export interface QualityReport {
	requestStatus: "success" | "partial" | "failed" | "cancelled";
	dataQuality: { status: "complete" | "incomplete" | "unavailable" };
	decisionUsable: boolean;
	reasonCodes: ReasonCode[];
}

export function sourceAge(time: unknown, now: number, limitMinutes: number): Row {
	const parsed = typeof time === "string" ? Date.parse(time) : NaN;
	if (!Number.isFinite(parsed))
		return { ageMinutes: null, status: "unknown", reason: "Missing or invalid source timestamp" };
	const ageMinutes = (now - parsed) / 60_000;
	return {
		ageMinutes,
		thresholdMinutes: limitMinutes,
		status: ageMinutes < -5 ? "future_timestamp" : ageMinutes > limitMinutes ? "stale" : "within_threshold",
	};
}

/** Basic research eligibility, never an investment signal or an execution guarantee. */
export function quoteQuality(
	channel: Pick<Channel, "quote" | "currency" | "sourceTime" | "market" | "error">,
	settings: SkinSettings,
	now = Date.now(),
): QualityReport {
	const quote = object(channel.quote);
	const ask = numeric(quote.ask),
		bid = numeric(quote.bid);
	const reasons: ReasonCode[] = [];
	if (channel.error) reasons.push("request_failed");
	if (quote.refreshFailed) reasons.push("refresh_failed");
	if (ask === null && bid === null) reasons.push("quote_missing");
	else if (ask === null || bid === null) reasons.push("price_missing");
	if ((ask !== null && ask <= 0) || (bid !== null && bid <= 0)) reasons.push("price_nonpositive");
	if (ask !== null && bid !== null && bid > ask) reasons.push("crossed_quote");
	if (!channel.currency) reasons.push("currency_unknown");
	const freshness = sourceAge(channel.sourceTime, now, settings.staleMinutes[channel.market]);
	if (freshness.status === "unknown") reasons.push("source_time_missing");
	if (freshness.status === "stale") reasons.push("quote_stale");
	if (freshness.status === "future_timestamp") reasons.push("future_timestamp");
	const positive = [ask, bid].filter((value) => value !== null && value > 0).length;
	return {
		requestStatus: channel.error ? "failed" : quote.refreshFailed ? "partial" : "success",
		dataQuality: {
			status:
				positive === 0
					? "unavailable"
					: positive < 2 || bid! > ask! || !channel.currency
						? "incomplete"
						: "complete",
		},
		decisionUsable: reasons.length === 0,
		reasonCodes: reasons,
	};
}

export function channelQuality(channel: Channel, settings: SkinSettings, now = Date.now()): Channel & QualityReport {
	if (channel.quote)
		return {
			...channel,
			...quoteQuality(channel, settings, now),
			quote: {
				...channel.quote,
				freshness: sourceAge(channel.sourceTime, now, settings.staleMinutes[channel.market]),
			},
		};
	if (channel.variants) {
		const variants = array(channel.variants).map((entry) => {
			const value = entry as Channel;
			const quality = quoteQuality(value, settings, now);
			return {
				...value,
				...quality,
				decisionUsable: false,
				reasonCodes: [...quality.reasonCodes, "variant_bid_unverified"],
				quote: { ...value.quote, freshness: sourceAge(value.sourceTime, now, settings.staleMinutes[value.market]) },
			};
		});
		return {
			...channel,
			variants,
			requestStatus: channel.error ? "failed" : "success",
			dataQuality: {
				status: !variants.length
					? "unavailable"
					: variants.every((v) => v.dataQuality.status === "complete")
						? "complete"
						: "incomplete",
			},
			decisionUsable: false,
			reasonCodes: ["variant_bid_unverified"],
		};
	}
	const valid = channel.history?.validPoints ?? 0;
	const refreshFailed = Boolean(channel.history?.quality.refreshFailed);
	return {
		...channel,
		requestStatus: channel.error ? "failed" : refreshFailed ? "partial" : "success",
		dataQuality: {
			status:
				channel.error || (channel.history && !valid)
					? "unavailable"
					: refreshFailed || (channel.history && Number(channel.history.quality.coverage) < 1)
						? "incomplete"
						: "complete",
		},
		decisionUsable: false,
		reasonCodes: channel.error
			? ["request_failed"]
			: refreshFailed
				? ["refresh_failed"]
				: channel.history && Number(channel.history.quality.coverage) < 1
					? ["history_coverage_insufficient"]
					: [],
	};
}

export function aggregateQuality(parts: QualityReport[]): QualityReport {
	const failed = parts.filter((part) => part.requestStatus === "failed").length;
	return {
		requestStatus:
			failed === parts.length && failed > 0
				? "failed"
				: parts.some((part) => part.requestStatus !== "success")
					? "partial"
					: "success",
		dataQuality: {
			status:
				!parts.length || parts.every((p) => p.dataQuality.status === "unavailable")
					? "unavailable"
					: parts.every((p) => p.dataQuality.status === "complete")
						? "complete"
						: "incomplete",
		},
		decisionUsable: parts.length > 0 && parts.every((p) => p.decisionUsable),
		reasonCodes: [...new Set(parts.flatMap((p) => p.reasonCodes))],
	};
}
