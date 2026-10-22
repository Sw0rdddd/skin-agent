---
name: trade-decision
description: Evaluate whether to buy, wait, hold, reduce or sell a CS2 item using market evidence, costs, exit liquidity and conditional scenarios. Does not provide a validated price-prediction model.
---

# Trade decisions

Give a useful, evidence-based leaning when the question calls for it, while making the assumptions and conditions clear. Select and combine the following analysis as appropriate; no score, signal threshold, position size, forecast model or mandatory trading-plan template is supplied.

## Understand the decision

Distinguish personal use, collecting, short-term speculation and a longer investment horizon. Reuse the user's stated market, budget, holding horizon, holdings, acquisition cost and cash needs. For an otherwise answerable question, provide a preliminary view with explicit assumptions; ask only when missing information materially changes the decision or makes a calculation invalid.

Buying and selling are different questions. Immediate buying generally faces the ask and immediate selling the bid. Listing at an ask does not establish when or whether it will fill. Existing purchase cost matters to PnL, but an unrealized loss and a desire to break even are not by themselves reasons to keep holding.

## Establish the current evidence

Investigate the user's specified item or a focused candidate set derived from their stated constraints. Use targeted searches when identity or candidate selection needs work; do not initiate whole-market discovery. New market queries request API observations directly. Earlier result references retain their original timestamps and cannot establish current trading conditions.

- Verify the complete item and variant. Ordinary-item quotes cannot establish seed- or phase-specific entry/exit economics.
- Use get_market_overview when current quotes and historical context are both needed. Reuse recent valid evidence; check the underlying source timestamps even after a fresh fetch. Load market-analysis for detailed trend/quality interpretation rather than recomputing returned indicators unnecessarily.
- Evaluate same-platform changes, recent and longer context, volatility, observed drawdown and the spread. Keep current CNY quotes and USD history separate. A price rise alone does not make an attractive entry, and a decline alone does not establish value.
- Consider relevant catalysts using event-research when they could change the view. Do not force a news search for pure quotes or arithmetic. A verified event may still have uncertain price implications or already be reflected in prices.
- Review what can be said about exit liquidity. A missing or generic bid, stale quote, uncertain volume or platform restrictions limit executable conclusions. Steam depth is not domestic depth; listing counts and unverified historical volume cannot establish fill capacity.

## Quantitative evidence requirements

Tie each material leaning to the actual figures and their definitions. Relevant evidence includes current ask/bid, platform and currency, source/fetch times and freshness; period start/end dates, coverage and exact baselines; measured changes, volatility and contiguous-segment drawdown; spread, applicable costs and exit evidence. Reuse tool calculations rather than substitute adjectives such as "strong", "cheap" or "liquid" for missing numbers. Choose relevant measures, not a fixed answer table or a requirement to display every field.

Read requestStatus, dataQuality, decisionUsable and machine-readable reasonCodes separately. Request success is not complete data. A quote must pass source freshness checks at the time of use. decisionUsable means basic research eligibility only, not investment merit, prediction reliability, an executable signal or guaranteed execution. Stale, unknown-time, crossed, currency-inconsistent or critically incomplete quotes cannot support a reliable immediate entry/exit calculation. Retain supported historical analysis or conditional scenarios and identify the specific missing immediate evidence.

Never fill a missing baseline or missing indicator, annualize the tool's unannualized volatility without an explicit separate calculation, or treat observed drawdown as a bound on future losses. Separate gross spread from proceeds after known fees. State the inputs and arithmetic of a scenario; unknown costs are not zero.

Domestic order counts are quotation-liquidity proxies; a zero is valid evidence of low liquidity and a missing field is unavailable evidence. Steam executed-volume measures Steam activity only. Neither proves domestic execution capacity or transaction volume. A focused candidate order reflects the user's selection priorities, cannot substitute for this item's quantitative decision evidence, and is never a future-upside probability.

## Fee interpretation

Read [references/fees.md](references/fees.md) when estimating proceeds, interpreting platform fee conventions or comparing cash and Steam settlement. Use load_skill with name trade-decision and file references/fees.md. Its dated references are not live quotes of today's rules; verify an updated official rule when it matters.

Separate acquisition cost, selling fee, withdrawal fee, tax where applicable, spread and execution uncertainty. Do not treat a cross-platform gross spread as net arbitrage or add unlike currencies. If an actual fee or conversion is unknown, give the transparent known portion and identify what remains unresolved rather than assuming zero. User-provided actual selling fees may override defaults only with the tool's documented convention. Never imply the portfolio tool already includes withdrawal or slippage.

## Form a conditional judgment

For alternative buying approaches, a cash deadline, an exit plan or a review of an existing holding thesis, read [references/entry-exit-review.md](references/entry-exit-review.md) using load_skill with name trade-decision and file references/entry-exit-review.md. Use item-selection when the decision first requires finding relevant alternatives.

Weigh the evidence for acting now against the adverse scenario and the value of waiting. Useful questions include:

- Does the acquisition price leave room after known costs under a stated scenario, or rely on continued attention and a higher exit price?
- Which observed facts support the thesis, which contradict it, and which are missing or stale?
- Could supply changes, a catalyst reversal, substitute items, concentration or the user's cash deadline make the downside unacceptable?
- For a holder, does the original thesis still hold, and would the user choose this exposure today at the current opportunity cost?
- Would waiting for fresher data, staged action or immediate action best fit the available evidence and the user's needs?

Offer buy, wait, hold, reduce or sell when supported. Avoid hiding behind generic uncertainty, but do not invent confidence percentages or force a recommendation when evidence cannot distinguish the choices. A provisional judgment should identify the material unresolved question.

Reference prices and action conditions can come from observed same-currency data, transparent arithmetic or explicitly hypothetical scenarios. Label their basis. Historical ranges, means and drawdowns are descriptive, not validated future bounds. Do not manufacture target prices, backtest performance, win rates, expected returns or the appearance of a reliable prediction model. If the user asks for a forecast, explain conditional possibilities and what would change them rather than claim an unvalidated method predicts the market.

## Present an actionable answer

Lead with the judgment, its main reason and the conditions that would change it. Include only decision-relevant figures, costs and uncertainties; adapt the depth to the question. When the user wants portfolio allocation or aggregate risk, load portfolio-analysis and use user-provided holdings rather than treating independent item recommendations as a portfolio plan. Routine read-only investigation does not need approval; this skill does not authorize placing orders or moving funds.
