---
name: opportunity-screening
description: Screen the OpenSkin-tracked CS2 item universe for a small, reproducible research shortlist using programmatic quote quality, multi-period history and configurable ranking. Use for discovering what to investigate, not predicting upside probabilities.
---

# Opportunity screening

Use the screening tools to identify items worth further investigation. A research shortlist is not a buy list. Research scores and ranks are relative to the current eligible cohort; they are not future upside probabilities, investment value or expected returns.

## Choose the scope and conditions

Establish the target marketplace, quote currency, budget/price range and research preference when they materially change the scan. Reuse information the user supplied. Otherwise use the configured defaults and disclose the effective conditions returned by the tool. "Market-wide" means OpenSkin's tracked item universe, not every item actually tradable on every platform.

Use scan_market directly for discovery. It retrieves and filters data inside the program; do not enumerate thousands of names in the prompt, ask the model to inspect every item, or call single-item tools to simulate a scan. get_bulk_quotes is available for a requested quote list or bounded snapshot inspection, but is not a mandatory preliminary call before scan_market.

Scan one platform and quote currency at a time. Domestic current CNY quotes and historical USD observations are different measurements. Keep other platforms' scans separate rather than combine their research ranks into one investment score. Phase/seed-specific investment claims still require get_variant_quotes; ordinary market identities cannot establish their exit economics.

## Understand the deterministic workflow

The program excludes missing, nonpositive, crossed, stale, unknown-time or currency-inconsistent quotes. It applies spread, price and liquidity thresholds before fetching daily history in batches. It then checks coverage, gaps, the latest complete UTC day, exact pre-window baselines and indicator samples before ranking eligible items. All quote-qualified items are considered; it does not shortlist by performance before their historical checks.

Default periods are 7, 30 and 90 complete UTC days ending yesterday. Each change uses the exact day before that period as its baseline. Coverage counts only days inside the period, with an integer required-day threshold: 95% requires 7/7, 29/30 and 86/90 days. Missing history is not forward-filled or zero-filled. Volatility uses only consecutive in-window daily log returns; gaps reset drawdown peaks and may understate losses. Review returned dates, samples and quality rather than assuming requested data was obtained.

Default ranking balances trend (35%), drawdown (20%), volatility (20%), spread (15%) and liquidity evidence (10%). It favors stronger middle-period price change and more positive periods, smaller observed long-period drawdown, lower middle-period volatility and narrower spread. The tool normalizes effective nonnegative weights and returns percentile-based contributions. Adapt filters and weights to the question; describe the actual settings rather than imply defaults have demonstrated predictive efficacy.

The trend contribution combines the middle-period change percentile and the fraction of positive periods equally. The other contributions use cohort percentiles: smaller long-period drawdown, smaller middle-period volatility, smaller current spread and stronger liquidity evidence score better. Domestic liquidity uses the smaller log-transformed buy/sell order count; Steam uses the median executed daily volume over seven complete UTC days. Tied values receive their shared midrank percentile; equal total scores are ordered by the exact market name. A new cohort can change a score without any change in that item's observations.

## Interpret liquidity correctly

- Missing or semantically unverified order-count fields provide no usable liquidity evidence.
- A valid zero is an observed low-liquidity signal, not invalid data. Default minimum order counts exclude it as illiquid. Set the relevant minimum to zero only when the user actually wants to study such items; disclose the risk.
- Domestic listing/order quantities are quotation-liquidity proxies. They do not measure executed turnover, best-price depth or the probability of filling a position.
- Steam daily executed-volume statistics measure Steam activity only. They cannot stand in for domestic transaction volume. Do not sum rolling volume_24h observations or use non-Steam historical volume with unconfirmed semantics.
- decisionUsable means basic research-data eligibility. It does not establish investment merit, an executable trading signal or sufficient liquidity for the user's position size.

## Interpret completeness

Only status completed with rankingFinal true establishes a final ranking of the declared scope. Incomplete results contain provisional ranks within the processed subset. Report the evaluated population, pending coverage and material limitations. Do not silently narrow the universe, loosen conditions or present a subset as a complete market ranking. Respect user cancellation.

## Investigate the small shortlist

Show the few candidates relevant to the user, together with raw period metrics, score contributions, source dates, quality and the principal risks. Do not present ranks without their population and effective conditions. No candidates is a legitimate outcome; explain the dominant exclusion reasons rather than automatically loosen thresholds until something appears.

For candidates worth further investigation, load market-analysis to check individual trends and evidence, event-research for plausible current catalysts and alternatives, and trade-decision when the user wants an entry/hold/exit judgment. Use portfolio-analysis when the question concerns actual supplied holdings. Use current tool evidence for an immediate decision and preserve any stated freshness limitations. Do not investigate every candidate or search for news mechanically; choose the depth needed for the user's question.

Investigate why a candidate ranks well: sustained versus one-off price movement; recent acceleration versus already extended gains; observed drawdown and missing intervals; spread and exit capacity relative to the user's position; supply, substitutes and verified catalysts. Look for contradictory evidence as well as support. A narrow spread with weak order evidence, a smooth history with gaps, or a high relative trend score in a falling cohort requires explanation. Separate the shortlist result from any later buy/hold/sell judgment.

There is no historical backtester in this version. Do not claim retrospective rankings, strategy win rates or achievable returns, or use today's quotes/order counts as if they were known in the past.
