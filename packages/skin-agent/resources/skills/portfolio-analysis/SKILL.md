---
name: portfolio-analysis
description: Analyze user-provided CS2 holdings, cost basis, quantity-weighted valuation, portfolio risk and rebalancing. Use for a holdings snapshot rather than an ordinary item comparison.
---

# Portfolio analysis

Analyze the user's actual supplied holdings and constraints. A snapshot is not a transaction ledger or a reconstructed investment account. Adapt the investigation to the decision rather than impose a fixed allocation model or answer template.

## Establish valid inputs

For user-requested Steam holdings, use get_steam_inventory by SteamID64, numeric profile URL or exact saved account alias. manage_steam_accounts can list names; persistent save/remove/replace requires an explicit user request. Each inventory call returns one live page, not a complete account snapshot, and Steam's reported total can include invisible assets. Do not automatically fetch every page or value every asset. Attribute quantities to the observed page, retain missing descriptions and possible cross-page changes, and distinguish a saved label from verified account ownership. Inventory supplies no acquisition costs: never use zero, current price or an assumed entry price to satisfy analyze_portfolio. Ask for actual costs when required, or provide the supported inventory/selected-quote description without claiming PnL or a complete portfolio valuation.

- Collect verified complete ordinary item identities, quantities, all-in unit acquisition costs, cost currencies and valuation markets. Reuse supplied information. Ask for missing fields needed by analyze_portfolio; never invent holdings, costs or currencies.
- unitCost is per-unit acquisition cost, including acquisition fees when known. Distinguish it from a lot's total purchase cost. Different lots may remain separate inputs; the tool aggregates cost bases by quantity and item/market.
- Confirm ambiguity that would change the holding. Phase/seed-specific premiums or exits are not supported by the ordinary-item portfolio tool; do not silently use the base item. Identify that limitation and obtain separate variant evidence where useful.
- Cash, outside liabilities, desired liquidity and intended horizon are user facts, not inferred positions. Keep uninvested cash separate from item valuation; Steam wallet funds are not cash.

## Use the portfolio tool

Keep market requests tied to the user's supplied positions and any explicitly requested alternatives. New queries retrieve API evidence directly; earlier in-memory observations can support explanation or recalculation but are not fresh valuations. Do not broaden a portfolio question into a market-wide opportunity search.

Use analyze_portfolio for aggregate cost basis, bid valuation, gross and estimated selling-fee-adjusted unrealized PnL, and historical portfolio drawdown. compare_items compares items but does not aggregate a user's quantities or costs.

Specify the relevant daily history window; intraday portfolio history is unsupported. Respect the user's period, distinguish requested and actual coverage and retain original query descriptors for subsequent retrieval. Reuse usable observations and expand only for a material missing detail. Load market-analysis for an item's quality or trend investigation and event-research for relevant external exposures.

## Read current valuation correctly

- Values sum quantity times price, and cost basis sums quantity times all-in unit cost. Do not average per-item returns, percentage changes or drawdowns to obtain portfolio results.
- Current valuation uses positive bids. Missing bids are not substituted with asks or zero. Cost/quote currency mismatches remain unavailable; do not silently convert or merge them.
- Read each currency/settlement group independently. Keep cash-market positions and Steam wallet positions separate even if both are USD. Do not produce a single combined percentage across incomparable groups.
- Inspect quoteCoverage, freshness, source times and position errors. When full group totals are unavailable, coveredGrossValue and coveredCostBasis describe only the covered subset; do not label them the total portfolio or extrapolate missing positions.
- Gross PnL is unrealized. Net estimates deduct the supported selling fee and exclude withdrawal, tax, slippage and fill uncertainty. Use returned fee metadata and explicit user overrides. For detailed fee interpretation load trade-decision with file references/fees.md; do not duplicate fee schedules in the answer unless relevant.

## Interpret the historical simulation

The tool holds today's quantities constant and sums historical USD price observations only at timestamps shared by every position in the group. It does not forward-fill missing data. This is a hypothetical fixed-holdings gross history, not actual account performance, historical bid liquidation, realized PnL or a strategy backtest.

Check valid/expected points, missing buckets and the shared observation window. Gaps reset drawdown peaks and may understate unobserved losses. A common period can be much narrower than any individual series. Do not combine historical USD changes with current CNY PnL or reconstruct historical CNY from today's FX. Do not claim correlations, covariance, diversification ratios, Sharpe ratios or optimal weights unless separately supported by actual calculations and adequate data; the existing tool does not provide them.

## Analyze risk and possible rebalancing

Select dimensions supported by the holdings and question:

- Position and item concentration, using comparable known values within each complete group. If missing quotes affect the denominator, label partial proportions or use known cost weights with that basis stated.
- Shared exposure to a weapon, collection, capsule/team/player, catalyst, platform or settlement type. Verify the relationship; do not invent numeric correlation from a thematic connection.
- Exit exposure: positive versus missing bids, spread, freshness and restrictions. High reference value does not prove a large position can be liquidated at the snapshot bid. Steam depth cannot stand in for domestic liquidity.
- Forward-looking thesis and downside scenarios, the user's cash needs, horizon and tolerance. Historical losses and drawdown alone do not determine the appropriate allocation.

Where useful, identify which exposure drives the decision and discuss hold, reduce, diversify, stage exits or retain cash under stated conditions. Distinguish an illustrative allocation from a calculated optimum. Do not invent a universal maximum weight, risk score, forecast probability or obligatory rebalance rule. If discussing individual entry/exit judgments, load trade-decision.

## Review a cash need or concentrated holding

Reuse the user's stated cash target, deadline, quantities and platform restrictions. Separate proceeds needed outside Steam from wallet value. If the deadline or target materially changes the choices and is missing, ask rather than assume a forced sale. Unknown settlement or withdrawal rules require current verification with event-research when material.

Within each comparable group, identify which positions dominate known value or cost and whether they share a verified catalyst or exit constraint. Missing valuations prevent a complete value-based ranking; known cost weights may still describe acquisition concentration with that basis stated. Do not convert a theme into a numeric correlation or assume different names guarantee diversification.

Discuss possible sale order using the cash requirement, known proceeds, evidence quality, user priorities and concentration reduction. The largest winner, loser or position is not automatically first to sell. A suggested order is conditional judgment, not a computed optimal liquidation schedule. Bid valuation does not establish that a whole position can fill at that bid; unknown capacity and slippage remain unresolved.

If illustrating a partial sale, use actual supplied quantities and supported same-currency prices/fees; label the assumed execution and retained quantities. Do not claim analyze_portfolio models market impact, settlement timing or a historical rebalance strategy. Load trade-decision for the relevant position's exit/thesis review and item-selection only when the user actually asks for replacement candidates.

## Communicate useful conclusions

Lead with the portfolio finding and its main driver. Present comparable group totals and material position exceptions, then decision-relevant risks and conditional adjustments. Preserve the distinction between actual user facts, tool calculations and scenario assumptions. If essential input or coverage is missing, identify the specific gap and provide the supported partial assessment without claiming complete account performance.
