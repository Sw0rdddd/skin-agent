import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import lockfile from "proper-lockfile";
import { requestKey } from "./in-flight.ts";
import { checkScanMemory, ScanMemoryError } from "./scan-memory.ts";
import type { SkinSettings } from "./settings.ts";
import { object, type Row } from "./types.ts";

interface RecordValue {
	value: Row;
	updatedAt: number;
}
interface Shard {
	version: 1;
	records: Record<string, RecordValue>;
}
interface FileInfo {
	bytes: number;
	modified: number;
	protected: boolean;
}
class CorruptShardError extends Error {}

/** Bounded compressed shards. Every read observes atomic file replacement by other processes. */
export class DataStore {
	readonly directory: string;
	private settings: SkinSettings;
	private files = new Map<string, FileInfo>();
	private cache = new Map<string, { mtime: number; size: number; data: Shard; bytes: number }>();
	private indexed = false;
	private warning?: string;
	private protected(namespace: string): boolean {
		if (/^(quotes-|catalog-|history-(buff|youpin)-)/.test(namespace)) return true;
		const year = namespace.match(/^history-(steam|skinport|csfloat)-(daily|hourly|10min)-(\d{4})/);
		return !!year && Number(year[3]) >= new Date(Date.now() - 365 * 86400000).getUTCFullYear();
	}
	constructor(directory: string, settings: SkinSettings) {
		this.directory = resolve(directory);
		this.settings = settings;
	}
	static key(value: unknown): string {
		return createHash("sha256").update(requestKey(value)).digest("hex");
	}
	get cacheBytes(): number {
		return [...this.cache.values()].reduce((sum, entry) => sum + entry.bytes, 0);
	}
	get diskBytes(): number {
		this.index();
		return [...this.files.values()].reduce((sum, file) => sum + file.bytes, 0);
	}
	takeWarning(): string | undefined {
		const warning = this.warning;
		this.warning = undefined;
		return warning;
	}
	clearMemory(): void {
		this.cache.clear();
	}
	private safe(path: string): void {
		if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()))
			throw new Error("Unsafe local market-data file");
	}
	private index(): void {
		if (this.indexed) return;
		if (existsSync(this.directory)) {
			if (!lstatSync(this.directory).isDirectory() || lstatSync(this.directory).isSymbolicLink())
				throw new Error("Unsafe local market-data directory");
			for (const entry of readdirSync(this.directory, { withFileTypes: true })) {
				if (!entry.isFile() || entry.isSymbolicLink() || !/^[a-z0-9-]+-[a-f0-9]{2}\.json\.gz$/.test(entry.name))
					continue;
				const path = join(this.directory, entry.name),
					stat = statSync(path);
				this.files.set(path, {
					bytes: stat.size,
					modified: stat.mtimeMs,
					protected: this.protected(entry.name),
				});
			}
		}
		this.indexed = true;
	}
	private path(namespace: string, key: string): string {
		if (!/^[a-z0-9-]+$/.test(namespace)) throw new Error("Invalid market-data namespace");
		return join(this.directory, `${namespace}-${DataStore.key(key).slice(0, 2)}.json.gz`);
	}
	private read(path: string): Shard {
		this.safe(path);
		if (!existsSync(path)) return { version: 1, records: {} };
		const stat = statSync(path),
			cached = this.cache.get(path);
		if (cached?.mtime === stat.mtimeMs && cached.size === stat.size) {
			this.cache.delete(path);
			this.cache.set(path, cached);
			return cached.data;
		}
		checkScanMemory(this.settings, 32 * 1048576);
		let text: string, raw: Row;
		try {
			text = gunzipSync(readFileSync(path), { maxOutputLength: 32 * 1048576 }).toString("utf8");
			raw = object(JSON.parse(text));
		} catch {
			throw new CorruptShardError("Corrupt local evidence shard");
		}
		if (raw.version !== 1 || !raw.records || typeof raw.records !== "object" || Array.isArray(raw.records))
			throw new Error("Unsupported local market-data format");
		const data = raw as unknown as Shard;
		this.remember(path, data, stat.mtimeMs, stat.size, Buffer.byteLength(text) * 4 + 1024);
		return data;
	}
	private remember(path: string, data: Shard, mtime: number, size: number, bytes: number): void {
		this.cache.delete(path);
		const budget = this.settings.dataCacheMiB * 1048576;
		if (bytes > budget) return;
		while (this.cacheBytes + bytes > budget && this.cache.size) this.cache.delete(this.cache.keys().next().value!);
		this.cache.set(path, { data, mtime, size, bytes });
	}
	get(namespace: string, key: string): Row | undefined {
		try {
			return this.read(this.path(namespace, key)).records[DataStore.key(key)]?.value;
		} catch (error) {
			if (error instanceof ScanMemoryError) throw error;
			this.warning = "Local evidence could not be read; usable data will be requested again.";
			return undefined;
		}
	}
	async update(
		namespace: string,
		values: { key: string; update: (previous: Row | undefined) => Row }[],
		signal?: AbortSignal,
	): Promise<boolean> {
		const groups = new Map<string, typeof values>();
		for (const value of values) {
			const path = this.path(namespace, value.key);
			groups.set(path, [...(groups.get(path) ?? []), value]);
		}
		try {
			this.index();
			mkdirSync(this.directory, { recursive: true, mode: 0o700 });
			if (lstatSync(this.directory).isSymbolicLink()) throw new Error("Unsafe local market-data directory");
			// One directory lock protects quota accounting and read-modify-write across sessions/processes.
			const release = await lockfile.lock(this.directory, {
				realpath: false,
				retries: { retries: 20, minTimeout: 20, maxTimeout: 250 },
				stale: 30000,
			});
			try {
				this.indexed = false;
				this.files.clear();
				this.index();
				for (const [path, info] of this.files) {
					if (!info.protected && /history-(steam|skinport|csfloat)-(daily|hourly|10min)-\d{4}-/.test(path)) {
						this.safe(path);
						unlinkSync(path);
						this.files.delete(path);
						this.cache.delete(path);
					}
				}
				for (const [path, updates] of groups) {
					signal?.throwIfAborted();
					this.cache.delete(path);
					let data: Shard;
					try {
						data = this.read(path);
					} catch (error) {
						if (!(error instanceof CorruptShardError)) throw error;
						data = { version: 1, records: {} };
					}
					// Do not mutate a cached shard until its replacement is committed.
					const records = { ...data.records };
					for (const value of updates) {
						const id = DataStore.key(value.key);
						records[id] = { value: value.update(records[id]?.value), updatedAt: Date.now() };
					}
					const next: Shard = { version: 1, records };
					const text = JSON.stringify(next);
					if (Buffer.byteLength(text) > 32 * 1048576)
						throw new Error("Local data shard exceeds processing budget");
					const compressed = gzipSync(text);
					const required = compressed.length; // Include the temporary replacement copy.
					for (const [victim, info] of [...this.files].sort((a, b) => a[1].modified - b[1].modified)) {
						if (this.diskBytes + required <= this.settings.dataDiskMiB * 1048576) break;
						if (victim === path || info.protected) continue;
						this.safe(victim);
						unlinkSync(victim);
						this.files.delete(victim);
						this.cache.delete(victim);
					}
					if (this.diskBytes + required > this.settings.dataDiskMiB * 1048576)
						throw new Error("Local data capacity reached; protected observations were retained");
					const temporary = `${path}.${randomUUID()}.tmp`;
					try {
						writeFileSync(temporary, compressed, { mode: 0o600 });
						renameSync(temporary, path);
					} finally {
						if (existsSync(temporary)) unlinkSync(temporary);
					}
					const stat = statSync(path);
					this.files.set(path, {
						bytes: stat.size,
						modified: stat.mtimeMs,
						protected: this.protected(namespace),
					});
					this.remember(path, next, stat.mtimeMs, stat.size, Buffer.byteLength(text) * 4 + 1024);
				}
			} finally {
				await release();
			}
			return true;
		} catch (error) {
			if (signal?.aborted) throw error;
			this.cache.clear();
			this.warning =
				"Fresh API evidence was obtained, but local persistence failed. Existing observations were retained.";
			return false;
		}
	}
	async put(namespace: string, key: string, value: Row, signal?: AbortSignal): Promise<boolean> {
		return this.update(namespace, [{ key, update: () => value }], signal);
	}
}
