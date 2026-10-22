import type { SkinSettings } from "./settings.ts";

export class ScanMemoryError extends Error {
	readonly code = "memory_budget_exceeded";
}

/** RSS protection/admission check, not a promise of an OS-enforced process limit. */
export function checkScanMemory(settings: SkinSettings, reserveBytes = 0): void {
	if (process.memoryUsage().rss + reserveBytes > settings.scanProcessMemoryMiB * 1024 * 1024) {
		throw new ScanMemoryError(
			"memory_budget_exceeded: scan processing would exceed the configured RSS protection budget",
		);
	}
}
