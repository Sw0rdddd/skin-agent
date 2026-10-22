import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "../config.ts";
import { MARKETS, type Market, object } from "./types.ts";

export interface SkinSettings {
	processMemoryMiB: number;
	quoteBatchSize: number;
	defaultMarkets: Market[];
	historyDays: number;
	cacheMiB: number;
	evidenceTtlSeconds: number;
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
	processMemoryMiB: 768,
	quoteBatchSize: 20,
	defaultMarkets: ["buff", "youpin", "steam"],
	historyDays: 90,
	cacheMiB: 256,
	evidenceTtlSeconds: 1800,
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
	};
	const ranges: Record<string, [number, number]> = {
		processMemoryMiB: [64, 8192],
		quoteBatchSize: [1, 500],
		historyDays: [1, 3650],
		cacheMiB: [1, 4096],
		evidenceTtlSeconds: [1, 3600],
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
		// Known retired fields are ignored without restoring their behavior.
		if (
			[
				"maxToolsPerTurn",
				"maxRequestsPerTurn",
				"dataDiskMiB",
				"dataCacheMiB",
				"bulkResponseMiB",
				"bulkTimeoutMs",
				"quoteTtlSeconds",
				"historyTtlSeconds",
				"scanQuoteSource",
				"scanCacheMiB",
				"scanDiskMiB",
				"scanConcurrency",
				"scanProcessMemoryMiB",
				"scanSnapshotTtlSeconds",
				"scanStepTimeoutMs",
				"scanBatchSize",
				"scanQuoteBatchSize",
				"scanDefaults",
			].includes(key)
		)
			continue;
		if (key === "defaultMarkets") {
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
