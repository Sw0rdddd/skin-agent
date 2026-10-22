---
name: variant-evaluation
description: Compare CS2 wear, StatTrak/Souvenir, phase, pattern and Fade differences and assess the evidence for a quoted premium. Use for version or special-item valuation questions; does not authenticate an individual listing or infer unsupported float/sticker premiums.
---

# Variant evaluation

Determine which version the user means, what the available prices actually measure, and whether a claimed premium is supported. Separate a market-level comparison from appraisal of an individual item.

## Establish the subject and comparator

Reuse verified identities, resolving ambiguity with search_items. Confirm the wear, special edition, phase, pattern or paint seed that changes the question. Do not silently replace a special version with a normal item, or treat a paint seed as a globally meaningful category independent of its finish.

Identify what the user is comparing: ordinary wear categories, StatTrak/Souvenir editions, phases, supported pattern/Fade variants, or a specific listing with float/stickers and a proposed price. Establish the reference version and intended purchase or sale platform. Ask for missing listing attributes when they materially affect the claim; otherwise provide the supported version-level comparison.

## Obtain evidence matching that identity

For a user-requested public inventory check, get_steam_inventory provides asset IDs, quantities, market keys and supplied details from a single live page, including lookup by a saved account alias. Use details.exterior, floatValue, paintSeed and stickers when present, retaining their upstream sources and reasonCodes. Float strings preserve reported precision; never infer a float from the exterior category. Sticker names/summary do not establish physical placement, scraping wear or a premium, and not_reported does not prove no stickers. These are Steam-reported attributes, not an independent inspection. Returned inspect links are not opened or decoded. A market key alone still cannot verify an individual phase, seed, float or applied stickers. Do not automatically value the inventory or claim its acquisition costs. Preserve pagination and missing-description limitations.

- Ordinary wear and special-edition comparisons use complete market keys with get_current_quotes or compare_items. get_item_profile can support metadata and links, not an individualized valuation.
- Use get_variant_quotes for supported phase, pattern or Fade requests, carrying the verified selector into the tool's documented fields. Use get_data_details for a bounded relevant slice if the returned summary omits the requested variant. Do not silently fall back to ordinary quotes after variant retrieval fails.
- Read [references/evidence-boundaries.md](references/evidence-boundaries.md) with load_skill, name variant-evaluation and file references/evidence-boundaries.md, for individual floats, stickered items, images, rare-pattern claims or ambiguous exit bids.
- Prefer comparable observations from the same platform, currency and source period. A successful request can still contain stale, incomplete or unusable quotes; inspect quality and reason codes. Keep a failure on one market distinct from usable evidence on another.

## Explain the premium with transparent comparisons

Where positive, comparable asks exist, an ask difference is variant ask minus reference ask; an ask premium is that difference divided by reference ask. State the inputs and basis. These describe observed asking prices, not realized sale premiums or an executable exit. A zero/missing denominator makes the percentage unavailable.

Do not compare a variant ask to a generic bid and label the result a recoverable premium. Keep bid-based comparisons separate and require bids explicitly attributable to the requested variants. If only different platforms, timestamps or settlement types are available, describe those observations independently rather than report a precise like-for-like premium.

Separate preference value, supported version differences and claims about scarcity or demand. Supply claims may require event-research. Listing counts do not establish total rarity, sales frequency or what collectors will pay. Do not infer a universal premium from a named tier or extrapolate one observed seed to every seed.

Historical ordinary-item data can provide background for that base item; it does not establish phase-, seed-, float- or sticker-specific historical returns. Load market-analysis when interpreting available history and label the identity actually measured.

## Assess buying and eventual exit separately

Explain whether the extra cost serves the user's stated preference and what evidence exists that another buyer would pay it. A variant ask can support an observed entry comparison while the resale premium remains unknown. A generic bid must never imply the special premium can be recovered immediately.

For an actionable buy/wait/sell recommendation load trade-decision, carrying identity restrictions and missing exit evidence forward. Give a conditional assessment when the evidence cannot distinguish a fair premium from an ambitious listing. Do not produce a precise appraisal, authentication claim or forecast from unsupported attributes.

Lead with the version-level finding, the quoted premium's basis and the main unresolved issue. Use user-provided screenshots or prices as attributed evidence rather than independently verified facts. Do not claim full listing coverage, access to a user's inventory or the ability to place orders.
