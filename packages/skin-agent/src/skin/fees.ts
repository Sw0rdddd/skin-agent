import { Decimal } from "decimal.js";
import type { Market } from "./types.ts";

export const FEE_SOURCES = {
	buff: "https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211",
	youpin: "https://h5.youpin898.com/pc/chargeStandard.html",
	steam: "https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b",
};
export const FEES_VERIFIED_AT = "2026-10-21";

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
