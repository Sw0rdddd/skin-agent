import { describe, expect, it } from "vitest";
import { OpenSkinClient } from "../src/skin/client.ts";
import { estimateNetUnitPrice } from "../src/skin/fees.ts";
import { MarketService } from "../src/skin/market.ts";
import { NameIndex } from "../src/skin/names.ts";
import { analyzePortfolio, type PortfolioObservation, summarizePortfolio } from "../src/skin/portfolio.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { array, object } from "../src/skin/types.ts";

const from = "2026-10-18";
const to = "2026-10-20";
function observation(item: string, quantity: number, prices = [100, 200, 100]): PortfolioObservation {
	return {
		position: { item, market: "youpin", quantity, unitCost: 80, currency: "CNY" },
		bid: 100,
		ask: 101,
		sourceTime: new Date().toISOString(),
		quoteCurrency: "CNY",
		history: prices.map((price, index) => ({
			timestamp: `2026-10-${18 + index}T00:00:00.000Z`,
			price,
			volume: null,
			volume24h: null,
		})),
	};
}
const firstGroup = (observations: PortfolioObservation[]) =>
	object(array(summarizePortfolio(observations, from, to).groups)[0]);

describe("fixed snapshot portfolio analysis", () => {
	it("weights amounts by quantity and derives drawdown from the combined series", () => {
		const group = firstGroup([observation("A", 1), observation("B", 9, [100, 100, 100])]);
		expect(group).toMatchObject({
			costBasis: "800",
			grossValue: "1000",
			grossPnl: "200",
			grossPnlPercent: "25",
			estimatedNetPnl: "200",
		});
		const history = object(group.history);
		expect(history.currency).toBe("USD");
		expect(Number(object(object(history.indicators).maxDrawdown).percent)).toBeCloseTo(100 / 11, 8);
	});
	it("reports weighted unit cost for multiple acquisition lots of one item", () => {
		const a = observation("A", 1);
		const b = observation("A", 3);
		b.position.unitCost = 120;
		expect(firstGroup([a, b]).costBasesByItem).toEqual([
			{ item: "A", market: "youpin", quantity: 4, costBasis: "440", weightedUnitCost: "110" },
		]);
	});
	it("does not treat missing bids or mismatched currencies as zero-valued complete totals", () => {
		const missing = observation("B", 2);
		missing.bid = null;
		const mismatch = observation("C", 1);
		mismatch.quoteCurrency = "USD";
		const group = firstGroup([observation("A", 1), missing, mismatch]);
		expect(group).toMatchObject({
			grossValue: null,
			grossPnl: null,
			estimatedNetValue: null,
			coveredGrossValue: "100",
			status: "partial",
		});
		expect(group.quoteCoverage).toMatchObject({ availablePositions: 1, totalPositions: 3 });
	});
	it("separates cash currencies and Steam wallet funds", () => {
		const usdCash = observation("B", 1);
		usdCash.position.currency = "USD";
		usdCash.quoteCurrency = "USD";
		const steam = observation("C", 1);
		steam.position.market = "steam";
		steam.position.currency = "USD";
		steam.quoteCurrency = "USD";
		const result = summarizePortfolio([observation("A", 1), usdCash, steam], from, to);
		expect(array(result.groups).map((g) => [object(g).currency, object(g).settlement])).toEqual([
			["CNY", "cash"],
			["USD", "cash"],
			["USD", "steam_wallet"],
		]);
	});
	it("excludes stale, undated and crossed quotes while retaining reference bids and historical analysis", () => {
		const now = Date.parse("2026-10-22T12:00:00Z");
		const valid = observation("A", 1);
		valid.sourceTime = new Date(now).toISOString();
		const stale = observation("B", 2);
		stale.sourceTime = new Date(now - 61 * 60000).toISOString();
		const undated = observation("C", 1);
		undated.sourceTime = null;
		const crossed = observation("D", 1);
		crossed.sourceTime = valid.sourceTime;
		crossed.ask = 99;
		const result = summarizePortfolio(
			[valid, stale, undated, crossed],
			from,
			to,
			{},
			parseSettings({ staleMinutes: { youpin: 60 } }),
			now,
		);
		const group = object(array(result.groups)[0]);
		expect(result).toMatchObject({
			requestStatus: "success",
			dataQuality: { status: "incomplete" },
			decisionUsable: false,
		});
		expect(group).toMatchObject({
			grossValue: null,
			coveredGrossValue: "100",
			quoteCoverage: { availablePositions: 1, totalPositions: 4 },
			history: { quality: { coverage: 1 } },
		});
		expect(
			array(group.positions)
				.slice(1)
				.map((position) => object(position).reasonCodes),
		).toEqual([["quote_stale"], ["source_time_missing"], ["crossed_quote"]]);
		expect(
			array(group.positions)
				.slice(1)
				.every((position) => object(position).bid === 100 && object(position).grossValue === null),
		).toBe(true);
	});
	it("uses only shared history timestamps and never forward fills gaps", () => {
		const b = observation("B", 1);
		b.history = b.history!.filter((_p, index) => index !== 1);
		const history = object(firstGroup([observation("A", 1), b]).history);
		expect(history.quality).toMatchObject({ validPoints: 2, missingPoints: 1, coverage: 2 / 3 });
		expect(object(object(history.indicators).maxDrawdown).percent).toBe("0");
	});
	it("validates quantities and acquisition costs, allowing a zero-cost basis without a fake return percentage", () => {
		const invalid = observation("A", 0);
		expect(() => firstGroup([invalid])).toThrow("quantity");
		const zero = observation("A", 1);
		zero.position.unitCost = 0;
		expect(firstGroup([zero])).toMatchObject({ costBasis: "0", grossPnl: "100", grossPnlPercent: null });
	});
	it("applies verified BUFF/Youpin sell fees and USD Steam fee floors, with explicit overrides", () => {
		expect(estimateNetUnitPrice(100, "buff")?.toString()).toBe("98.5");
		expect(estimateNetUnitPrice(100, "youpin")?.toString()).toBe("100");
		expect(estimateNetUnitPrice(115, "steam")?.toString()).toBe("100");
		expect(estimateNetUnitPrice(0.03, "steam")?.toString()).toBe("0.01");
		expect(estimateNetUnitPrice(0.02, "steam")).toBeNull();
		expect(estimateNetUnitPrice(100, "buff", 0.025)?.toString()).toBe("97.5");
		expect(estimateNetUnitPrice(100, "csfloat")).toBeNull();
		expect(() => estimateNetUnitPrice(100, "buff", -1)).toThrow("fee rates");
	});
	it("coordinates real tool data flow with injected quotes/history and bounded output", async () => {
		const item = "AK-47 | Redline (Field-Tested)";
		const settings = parseSettings({ requestIntervalMs: 0, maxRetries: 0 });
		const client = new OpenSkinClient(
			settings,
			async (url) =>
				new Response(
					JSON.stringify(
						String(url).includes("history")
							? { data: observation(item, 1).history }
							: {
									prices: {
										buff: {
											native_currency: { code: "CNY", ask: 110, bid: 100 },
											updated_at: new Date().toISOString(),
										},
									},
								},
					),
				),
		);
		const names = new NameIndex([
			{ id: "A", nameEn: item, marketHashName: item, type: "weapon", stattrak: false, souvenir: false },
		]);
		const service = new MarketService(settings, client, names);
		const result = await analyzePortfolio(
			service,
			[{ item, market: "buff", quantity: 2, unitCost: 80, currency: "CNY" }],
			{ from, to },
		);
		expect(object(array(result.groups)[0])).toMatchObject({
			grossValue: "200",
			grossPnl: "40",
			estimatedNetValue: "197",
			estimatedNetPnl: "37",
		});
		expect(client.budget.requests).toBe(2);
		expect(JSON.stringify(result)).not.toContain('"points":');
	});
});
