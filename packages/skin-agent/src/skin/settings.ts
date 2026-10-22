import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "../config.ts";
import { DEFAULT_SCAN_CONFIG, type ScanConfig, scanConfig } from "./screening-metrics.ts";
import { MARKETS, type Market, object } from "./types.ts";

export interface SkinSettings {
	dataDiskMiB: number;
	dataCacheMiB: number;
	bulkResponseMiB: number;
	bulkTimeoutMs: number;
	scanQuoteSource: "catalog_batches" | "full_snapshot";
	scanCacheMiB: number;
	scanDiskMiB: number;
	scanConcurrency: number;
	scanProcessMemoryMiB: number;
	scanSnapshotTtlSeconds: number;
	scanStepTimeoutMs: number;
	scanBatchSize: number;
	scanDefaults: ScanConfig;
	defaultMarkets: Market[];
	historyDays: number;
	cacheMiB: number;
	quoteTtlSeconds: number;
	historyTtlSeconds: number;
	concurrency: number;
	requestIntervalMs: number;
	timeoutMs: number;
	maxRetries: number;
	maxResponseMiB: number;
	detailLimit: number;
	summaryPoints: number;
	hourlyChunkDays: number;
	searchResultLimit: number;
	webContentChars: number;
	staleMinutes: Record<Market, number>;
}

export const DEFAULTS: SkinSettings = {
	dataDiskMiB: 2048,
	dataCacheMiB: 64,
	bulkResponseMiB: 96,
	bulkTimeoutMs: 90000,
	scanQuoteSource: "catalog_batches",
	scanCacheMiB: 64,
	scanDiskMiB: 256,
	scanConcurrency: 3,
	scanProcessMemoryMiB: 768,
	scanSnapshotTtlSeconds: 900,
	scanStepTimeoutMs: 120000,
	scanBatchSize: 500,
	scanDefaults: DEFAULT_SCAN_CONFIG,
	defaultMarkets: ["buff", "youpin", "steam"],
	historyDays: 90,
	cacheMiB: 256,
	quoteTtlSeconds: 300,
	historyTtlSeconds: 1800,
	concurrency: 5,
	requestIntervalMs: 250,
	timeoutMs: 30_000,
	maxRetries: 1,
	maxResponseMiB: 16,
	detailLimit: 50,
	summaryPoints: 6,
	hourlyChunkDays: 7,
	searchResultLimit: 5,
	webContentChars: 12000,
	staleMinutes: { buff: 60, youpin: 60, skinport: 30, csfloat: 120, steam: 720 },
};

export function parseSettings(input: unknown): SkinSettings {
	const source = object(input);
	const result: SkinSettings = {
		...DEFAULTS,
		defaultMarkets: [...DEFAULTS.defaultMarkets],
		staleMinutes: { ...DEFAULTS.staleMinutes },
		scanDefaults: scanConfig(),
	};
	const ranges: Record<string, [number, number]> = {
		dataDiskMiB: [1, 16384],
		dataCacheMiB: [1, 1024],
		bulkResponseMiB: [1, 256],
		bulkTimeoutMs: [100, 600000],
		scanCacheMiB: [1, 1024],
		scanDiskMiB: [1, 2048],
		scanConcurrency: [1, 10],
		scanProcessMemoryMiB: [64, 8192],
		scanSnapshotTtlSeconds: [1, 3600],
		scanStepTimeoutMs: [100, 600000],
		scanBatchSize: [1, 500],
		historyDays: [1, 3650],
		cacheMiB: [1, 4096],
		quoteTtlSeconds: [0, 300],
		historyTtlSeconds: [0, 1800],
		concurrency: [1, 10],
		requestIntervalMs: [0, 60_000],
		timeoutMs: [100, 120_000],
		maxRetries: [0, 1],
		maxResponseMiB: [1, 64],
		detailLimit: [1, 100],
		summaryPoints: [1, 12],
		hourlyChunkDays: [1, 31],
		searchResultLimit: [1, 10],
		webContentChars: [1000, 50000],
	};
	for (const [key, value] of Object.entries(source)) {
		// Retired limits in existing profiles no longer restrict queries.
		if (key === "maxToolsPerTurn" || key === "maxRequestsPerTurn") continue;
		if (key === "scanQuoteSource") {
			if (value !== "catalog_batches" && value !== "full_snapshot") throw new Error("Invalid scanQuoteSource");
			result.scanQuoteSource = value;
		} else if (key === "scanDefaults") {
			const config = object(value);
			if (Object.keys(config).some((field) => !["windows", "filters", "weights"].includes(field)))
				throw new Error("Unknown scanDefaults field");
			result.scanDefaults = scanConfig(config);
		} else if (key === "defaultMarkets") {
			if (!Array.isArray(value) || value.length === 0 || value.some((market) => !MARKETS.includes(market)))
				throw new Error("defaultMarkets must be a nonempty market array");
			result.defaultMarkets = [...new Set(value)] as Market[];
		} else if (key === "staleMinutes") {
			for (const [market, minutes] of Object.entries(object(value))) {
				if (
					!MARKETS.includes(market as Market) ||
					typeof minutes !== "number" ||
					!Number.isFinite(minutes) ||
					minutes <= 0
				)
					throw new Error("Invalid staleMinutes configuration");
				result.staleMinutes[market as Market] = minutes;
			}
		} else {
			const range = ranges[key];
			if (!range || typeof value !== "number" || !Number.isInteger(value) || value < range[0] || value > range[1])
				throw new Error(`Invalid skin setting: ${key}`);
			Object.assign(result, { [key]: value });
		}
	}
	return result;
}

export function loadSettings(agentDir = getAgentDir()): SkinSettings {
	const path = join(agentDir, "skin.json");
	return existsSync(path) ? parseSettings(JSON.parse(readFileSync(path, "utf8"))) : parseSettings({});
}
