---
name: item-selection
description: Find and compare a focused set of CS2 items by budget, use case, category or user preferences. Use for choosing what to buy or comparing alternatives, not whole-market discovery or a single price lookup.
---

# Item selection

Help the user choose among relevant alternatives. A useful shortlist follows from their requirements and verified evidence; it is not a claim to have found the market's best investment.

## Establish what makes an item suitable

Reuse the stated budget, currency, buying platform, category, appearance preferences, wear/version constraints, purpose and holding horizon. Separate requirements from preferences. Personal use, collecting and speculation can justify different choices at the same price.

Ask only when a missing requirement materially changes the candidates or makes the budget comparison invalid. Otherwise state the working assumption and proceed. Do not infer a user's loss tolerance, willingness to add money or ability to wait for resale. A broad request without a budget can receive useful category-level options before exact price filtering.

## Build a question-driven candidate set

When selecting from a Steam inventory, use get_steam_inventory with the user's supplied SteamID64, numeric profile URL or exact saved account alias. Use manage_steam_accounts to list names when needed, and save/remove/replace a mapping only on explicit user request. Read only relevant pages; do not treat one page as the entire inventory or automatically fetch prices for all assets. Inventory membership and quantity do not establish ownership by the speaker, acquisition cost or individual variant attributes. Keep replacement choices tied to the user's request.

Use the inventory's supplied details for exterior, exact float, seed or sticker-name preferences when available, preserving sources and missing-field limits. A market key alone cannot supply those individual attributes. Sticker names do not verify placement or scraping, and a reported float/seed does not establish a resale premium; use variant-evaluation for that distinction.

- Start with items the user named. Resolve Chinese aliases and identity constraints using search_items in local mode. Use explicit online mode with focused English catalog terms when needed; preserve wear, StatTrak/Souvenir, phase and seed constraints outside the search text as well.
- For an open choice, search the requested category or theme and relevant sources, then identify plausible specific candidates. Catalog result order is not a recommendation, a price filter or proof that every matching item was considered.
- Keep the scope tied to the user's requirements. Refine overly broad terms rather than paginate through the entire catalog, expand every weapon family or prefetch market data. Do not invent a fixed candidate quota or a tool-call cap.
- Keep an inclusion reason for each candidate, such as category fit, appearance preference, verified alternative or potential budget fit. Exclude identity mismatches rather than silently substituting a different version.

## Check suitability before deeper analysis

Fetch current quotes for an explicit verified list with get_bulk_quotes, using its paging interface when appropriate. Each page requires that list; it does not create a market snapshot. Inspect per-item failures, source times, currencies and quality rather than treating a successful batch as complete evidence.

The relevant buying ask, known acquisition costs and settlement type determine budget fit. A stale ask is not a confirmed affordable entry. A missing bid limits resale analysis but does not automatically disqualify an otherwise suitable personal-use choice; an explicit zero order count is low-liquidity evidence, not invalid data. An unavailable quote leaves affordability unverified.

Use compare_items for ordinary-item comparisons and common-window history. Request history only where it could change the choice, especially for investment or resale-sensitive questions. Do not obtain every candidate's maximum history by default. Missing history prevents supported trend/risk claims but does not prevent explaining current observed costs and user preferences.

Use get_item_profile to verify relevant metadata or links, not to infer subjective beauty or an unobserved item-specific appearance. For phase, pattern or Fade pricing load variant-evaluation. For historical interpretation load market-analysis. Do not compare a current CNY ask directly with a USD historical range.

## Compare according to the user's priorities

Read [references/comparison-modes.md](references/comparison-modes.md) with load_skill, name item-selection and file references/comparison-modes.md, when balancing personal use, collecting or investment goals, or comparing a proposed replacement with an existing holding.

Explain tradeoffs using relevant observed prices, known costs, version differences, evidence quality and supported resale considerations. Do not impose universal weights, an investment score, a cheapest-is-best rule or an unsupported probability. If the user supplies weights, label any weighted result as a preference comparison, not a validated return model; do not invent missing inputs to complete it.

For a buy/wait/hold/sell judgment load trade-decision. Use event-research only when a specific supply, policy or attention claim could change the selection. A candidate list does not require an unrelated news survey.

## Return a usable choice

Lead with the choice or the main tradeoff. Name the compared scope and why the leading options fit, distinguish rejected candidates from candidates that could not be verified, and attach platform, currency and times to material figures. Offer alternatives when they suit meaningfully different preferences; do not force a winner from incomparable or inadequate evidence.

Candidate order reflects the user's priorities within the researched set. It is neither a whole-market ranking nor a future-upside probability. New queries call APIs directly; earlier evidence references only describe their original observations. On retrieval failure, keep supported partial findings and disclose the unresolved question instead of presenting old prices as current.
