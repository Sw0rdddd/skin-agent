import type { SkinSettings } from "./settings.ts";

export class DataMemoryError extends Error {
	readonly code = "memory_budget_exceeded";
}

/** Parsing admission guard, not an OS-enforced memory limit. */
export function checkDataMemory(settings: SkinSettings, reserveBytes = 0): void {
	if (process.memoryUsage().rss + reserveBytes > settings.processMemoryMiB * 1024 * 1024)
		throw new DataMemoryError("Data processing would exceed the configured RSS protection budget");
}
