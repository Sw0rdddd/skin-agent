# Fee and settlement interpretation

The following reference was checked on 2026-10-21 and migrated from skin's previous system prompt. It is dated context, not a claim that the rules have been reverified for every future request. Check the relevant official current rule when costs materially affect the decision or newer information is available; account discounts and final settlement can differ.

## BUFF

The 2026-04-14 announcement reduced the selling fee from 2.5% to 1.5%. Withdrawal is separate at 1%; legacy-balance coupons may affect the actual charge.

Official announcement: https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211

## Youpin (Youyou)

The referenced schedule lists a 0% item trading fee. Withdrawal is separate at 1%, minimum CNY 2, rounded up to whole CNY. A zero trading fee does not mean withdrawing money is free.

Official schedule: https://h5.youpin898.com/pc/chargeStandard.html

## Steam

The referenced rules list a 5% Steam fee plus a 10% CS2 publisher fee, calculated on the seller-received base, with minimum fees and wallet rounding. Do not estimate proceeds from a buyer-paid quote by simply multiplying by 0.85. Wallet currency and minor-unit rules matter. Steam proceeds are wallet funds, not withdrawable cash.

Official FAQ: https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b

## Existing tool conventions

- analyze_portfolio estimates selling-fee-adjusted proceeds, not withdrawal-adjusted liquidation value. It excludes withdrawal, tax, slippage and certainty of execution.
- Default BUFF and Youpin rates use the dated selling-fee assumptions above; default Steam uses a USD minor-unit estimate. Unknown default fees on other platforms leave net estimates unavailable.
- Explicit sellFeeRates are decimal fractions of gross proceeds, including Steam overrides. They are actual user-supplied assumptions under that convention, not a reinterpretation of Steam's advertised seller-base percentages.
- Do not alter calculator output by silently applying a second fee. If separate withdrawal economics are needed, calculate them transparently from known rules and keep them separate from the tool's reported estimates.
