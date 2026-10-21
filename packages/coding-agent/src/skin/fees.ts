import { Decimal } from "decimal.js";
import type { Market } from "./types.ts";

export const FEE_SOURCES = {
	buff: "https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211",
	youpin: "https://h5.youpin898.com/pc/chargeStandard.html",
	steam: "https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b",
};
export const FEES_VERIFIED_AT = "2026-10-21";
export const FEE_GUIDANCE = `Fee reference, checked ${FEES_VERIFIED_AT}; recheck official rules when material or when newer information is available. BUFF's 2026-04-14 announcement reduced the selling fee from 2.5% to 1.5%; withdrawal is separate at 1%, with legacy-balance coupons possible. Source: ${FEE_SOURCES.buff}. Youpin (Youyou) lists a 0% item trading fee; withdrawal is separate at 1%, minimum CNY 2, rounded up to whole CNY. Source: ${FEE_SOURCES.youpin}. Steam lists a 5% platform fee plus a 10% CS2 publisher fee, calculated on the seller-received base with minimum fees and wallet rounding; buyer-paid quotes cannot simply be multiplied by 0.85. Steam proceeds are wallet funds, not withdrawable cash. Source: ${FEE_SOURCES.steam}. Account discounts, updated rules and final settlement may differ. Portfolio estimates exclude withdrawal fees; accept explicit actual selling-fee overrides rather than inventing them.`;

export function estimateNetUnitPrice(price: number, market: Market, override?: number): Decimal | null {
	if (!Number.isFinite(price) || price <= 0) return null;
	if (override !== undefined && (!Number.isFinite(override) || override < 0 || override > 1))
		throw new Error("Selling fee rates must be between zero and one");
	const amount = new Decimal(price);
	const rate = override ?? (market === "buff" ? 0.015 : market === "youpin" ? 0 : undefined);
	if (rate !== undefined) return amount.times(new Decimal(1).minus(rate));
	if (market !== "steam") return null;
	// Estimate a USD wallet settlement in cents. Other wallet currencies or increments may differ.
	const cents = amount.times(100).floor().toNumber();
	if (!Number.isSafeInteger(cents) || cents < 3) return null;
	let low = 1;
	let high = cents - 2;
	while (low < high) {
		const base = Math.floor((low + high + 1) / 2);
		const total = base + Math.max(1, Math.floor((base * 5) / 100)) + Math.max(1, Math.floor((base * 10) / 100));
		if (total <= cents) low = base;
		else high = base - 1;
	}
	return new Decimal(low).div(100);
}
