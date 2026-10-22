import { randomUUID } from "node:crypto";
import type { MarketResult } from "./types.ts";

interface Entry {
	value: MarketResult;
	bytes: number;
	expiresAt: number;
}

/** Bounded original evidence by reference; never used to answer a new query. */
export class MarketCache {
	private entries = new Map<string, Entry>();
	private used = 0;
	private budget: number;
	private now: () => number;
	constructor(bytes: number, now = Date.now) {
		this.budget = bytes;
		this.now = now;
	}
	get bytes(): number {
		return this.used;
	}
	get size(): number {
		return this.entries.size;
	}
	put(value: MarketResult, ttlMs: number): string {
		const ref = `skin:${randomUUID()}`;
		// Includes UTF-16 strings and a conservative allowance for the object graph and indexes.
		const bytes = Buffer.byteLength(JSON.stringify(value), "utf8") * 4 + 1024;
		if (bytes > this.budget) return ref;
		while (this.used + bytes > this.budget && this.entries.size) this.remove(this.entries.keys().next().value!);
		this.entries.set(ref, { value, bytes, expiresAt: this.now() + ttlMs });
		this.used += bytes;
		return ref;
	}
	get(ref: string): MarketResult | undefined {
		const entry = this.entries.get(ref);
		if (!entry) return undefined;
		if (entry.expiresAt <= this.now()) {
			this.remove(ref);
			return undefined;
		}
		this.entries.delete(ref);
		this.entries.set(ref, entry);
		return entry.value;
	}
	clear(): void {
		this.entries.clear();
		this.used = 0;
	}
	private remove(ref: string): void {
		const entry = this.entries.get(ref);
		if (!entry) return;
		this.used -= entry.bytes;
		this.entries.delete(ref);
	}
}
