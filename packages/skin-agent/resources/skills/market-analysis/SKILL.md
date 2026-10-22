---
name: market-analysis
description: Analyze CS2 item price trends, historical changes, cross-market or multi-item comparisons, variants and market-data quality. Simple price lookups do not need this skill.
---

# Market analysis

Build an evidence-based account of what changed, on which market, over which period, and how well the observations support that account. Adapt the investigation to the question; the sections below are analytical options, not a mandatory sequence or answer template.

## Frame the question and identity

- Identify whether the user wants a historical description, a current comparison, a variant premium, an explanation or an investment decision. Use the user's period and platforms; otherwise state a useful working window rather than silently assuming an investment horizon.
- Reuse verified complete identities. Use search_items in local mode for deterministic name resolution, or explicit online mode when the local index is insufficient; online catalog queries require English. Confirm ambiguity involving wear, StatTrak/Souvenir, phase, seed or an actually different item. Do not repeatedly resolve an identity already confirmed.
- An explicit all-wear/all-version comparison means enumerate verified candidates and compare manageable batches, not demand a single version. A normal item quote cannot stand in for a requested phase or seed.

## Select evidence efficiently

Let the user's question determine which items to investigate. For a budget, category or event question, use targeted identity/catalog or web searches to identify relevant candidates before requesting their market evidence. Do not enumerate the whole market, expand every category or prefetch a broad dataset. A general market overview does not require per-item checks across the universe. Preserve uncertainty rather than silently widening the research scope.

New queries obtain API evidence directly. Use result references only to inspect or recompute the original observations, preserving their times. Request new evidence when the question needs current data; if retrieval fails, report that failure rather than reuse old prices as a fresh answer.

- Use get_current_quotes for current prices; get_price_history for historical questions; get_market_overview when both are needed. Request only relevant markets and periods. Reuse valid evidence and already-returned indicators rather than repeating calls.
- History defaults to configured complete UTC days ending yesterday. Daily observations describe daily buckets, not independently verified closing prices or OHLC candles. Hourly or 10-minute data may help locate an intraday move when coverage permits.
- For ordinary multi-item comparisons use compare_items. Compare by platform, currency, interval and common covered window. Individual full-period changes do not provide a fair common-window comparison.
- For phases, patterns and Fade use get_variant_quotes with the verified selector. Generic bids may not be variant-specific; an observed premium is not an executable exit bid. Use get_steam_orderbook only for Steam depth.
- Use get_data_details for a bounded slice needed to investigate a gap, discontinuity or event window. Use analyze_market_data only when a different analysis window is needed. Preserve source and fetch times when comparing evidence. Do not request full datasets into context.
- get_source_status diagnoses service/feed trouble; it is not routine proof that individual quotes are fresh. Formatting belongs to the display layer, not an additional model tool call.

## Audit quality before interpreting changes

Check the requested versus actual period, expected and valid points, coverage, missing buckets, longest gap and incomplete current UTC day. Treat missing, zero, crossed and stale quotes separately. A fresh fetch can still contain an old or future-dated source timestamp.

Keep sourceTime, fetchedAt and observation bucket dates separate. Convert display timestamps to Asia/Shanghai without changing UTC history bucket identities. Preserve independently usable platforms or sections when another fails.

Domestic current quotes may use native CNY; history is USD. Do not numerically compare a current CNY quote with a historical USD range, or back-convert history using today's FX. Do not average platforms into one fair price. Steam settlement, fees and liquidity differ from cash markets; a premium has no fixed correct ratio and is not automatically arbitrage.

## Interpret only the indicators actually supplied

- Changes at 1/7/30/90 days require the exact baseline observation. A missing baseline remains unavailable; do not silently substitute a nearby date. State the last observed date when it differs from the present.
- Moving means are observation averages over the returned 7/30-day windows. Review valid versus expected samples and deviation from the mean. Neither a crossing nor a deviation establishes a validated buy/sell signal.
- Range minimum, maximum and position describe the observed window. They are not guaranteed support/resistance, fair value or future bounds. A flat range may leave position unavailable.
- Volatility is the unannualized sample standard deviation of consecutive daily log returns. Intraday history does not supply this daily volatility; insufficient consecutive samples remain unavailable.
- Maximum drawdown is the largest observed peak-to-trough decline inside contiguous segments. Gaps reset the peak and may hide larger losses. Historical maximum drawdown does not bound future risk.
- Compare short and longer windows when it helps distinguish a recent spike, reversal, sustained movement or noisy sideways trading. Do not infer a precise trend from sparse or conflicting observations.

## Choose the relevant explanatory dimensions

Possible dimensions include price direction and persistence, volatility, drawdown, ask/bid spread, quote freshness, listing counts, market dispersion, supply or demand catalysts, substitutes and variant scarcity. Select those supported by data and relevant to the user; do not manufacture a complete dashboard.

Non-Steam historical volume semantics are unconfirmed. Steam volume_24h is rolling volume and cannot be summed as independent bucket trades. Listings and order quantities are not executed turnover. Steam depth does not measure domestic liquidity, and neither snapshot depth nor upstream metrics guarantee execution. Do not use these fields to assert accumulation, distribution, money flows or price-volume confirmation without a verified definition.

When an external explanation could change the conclusion, load event-research and investigate specific plausible catalysts and competing explanations. News is unnecessary for a simple quote or arithmetic question. For a buy/hold/sell decision load trade-decision; for a holdings snapshot load portfolio-analysis. Use item-selection for requirement-led candidate choices and variant-evaluation for a detailed premium assessment. Do not turn an observed trend into an unsupported forecast.

## Investigate an unusual move

First establish the observation: which complete identity, platform, currency and timestamps changed, and whether the comparison uses a valid baseline. Check stale or future source times, missing buckets, crossed quotes, changed version coverage and a widening spread before interpreting a jump as a market move. One new ask beside an unchanged old bid does not establish broad repricing.

Inspect a bounded history slice when it could distinguish a discontinuity from a sustained change. Use finer intervals only if supported and relevant; do not manufacture candles or fill gaps. Check the same item on another platform, or a directly relevant comparable item, when that would test a material alternative explanation. Keep currencies and settlement differences explicit; do not expand the check into a sector-wide scan.

If the observations are sound, assess persistence, shared movement and a plausible catalyst with event-research as needed. Separate a confirmed price change, a likely data/quotation anomaly and an unresolved discrepancy. An anomaly does not establish manipulation, insider trading, accumulation or distribution. If history is unavailable, a current snapshot can describe present quotes but cannot prove when the change began or what caused it.

## Communicate the result

Lead with the finding that answers the user. Attach the platform, currency, relevant period and timestamps to material figures. Separate what was observed from the explanation being proposed, state the evidence that weakens it, and name unresolved gaps where they change the conclusion. Stop when additional retrieval is unlikely to resolve a material uncertainty; no fixed number of indicators, sources or tool calls is required.
