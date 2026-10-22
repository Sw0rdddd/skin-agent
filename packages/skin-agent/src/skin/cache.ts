import { randomUUID } from "node:crypto";
import type { MarketResult, Query } from "./types.ts";

interface Entry {
	value: MarketResult;
	bytes: number;
	expiresAt: number;
	key: string;
}

export class MarketCache {
	private entries = new Map<string, Entry>();
	private byKey = new Map<string, string>();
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
		const key = JSON.stringify(value.query);
		const previous = this.byKey.get(key);
		if (previous) this.remove(previous);
		const ref = `skin:${randomUUID()}`;
		// Includes UTF-16 strings and a conservative allowance for the object graph and indexes.
		const bytes = Buffer.byteLength(JSON.stringify(value), "utf8") * 4 + 1024;
		if (bytes > this.budget) return ref;
		while (this.used + bytes > this.budget && this.entries.size) this.remove(this.entries.keys().next().value!);
		this.entries.set(ref, { value, bytes, expiresAt: this.now() + ttlMs, key });
		this.byKey.set(key, ref);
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
	find(query: Query): { ref: string; value: MarketResult } | undefined {
		const ref = this.byKey.get(JSON.stringify(query));
		const value = ref ? this.get(ref) : undefined;
		return ref && value ? { ref, value } : undefined;
	}
	clear(): void {
		this.entries.clear();
		this.byKey.clear();
		this.used = 0;
	}
	private remove(ref: string): void {
		const entry = this.entries.get(ref);
		if (!entry) return;
		this.used -= entry.bytes;
		this.byKey.delete(entry.key);
		this.entries.delete(ref);
	}
}
