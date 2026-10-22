export const MARKETS = ["buff", "youpin", "steam", "skinport", "csfloat"] as const;
export type Market = (typeof MARKETS)[number];
export type Interval = "daily" | "hourly" | "10min";
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };
export type Row = Record<string, unknown>;

export function object(value: unknown): Row {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

export function array(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

export function numeric(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export interface ItemIdentity {
	marketHashName: string;
	nameZh?: string;
	wear?: string;
	stattrak: boolean;
	souvenir: boolean;
	pattern?: string;
	paintSeed?: number;
}

export interface HistoryPoint {
	timestamp: string;
	price: number | null;
	volume: number | null;
	volume24h: number | null;
}

export interface Query {
	kind: "quotes" | "history" | "variants" | "orderbook" | "profile" | "status";
	item?: string;
	markets?: Market[];
	from?: string;
	to?: string;
	interval?: Interval;
	pattern?: string;
	paintSeed?: number;
	variantKind?: "phase" | "pattern" | "fade";
}

export interface Channel {
	market: Market;
	currency: "CNY" | "USD" | null;
	quote?: Row;
	history?: {
		requestedFrom: string;
		requestedTo: string;
		interval: Interval;
		actualFrom: string | null;
		actualTo: string | null;
		validPoints: number;
		quality: Row;
		indicators: Row;
		points: HistoryPoint[];
	};
	variants?: unknown[];
	orderbook?: Row;
	sourceTime: string | null;
	fetchedAt: string;
	provenance: { route: string; parameters: Row }[];
	warnings: string[];
	error?: string;
}

export interface MarketResult {
	query: Query;
	identity?: ItemIdentity;
	fetchedAt: string;
	channels: Channel[];
	data?: Row;
}
