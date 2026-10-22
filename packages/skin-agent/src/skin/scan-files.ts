import { createHash, randomUUID } from "node:crypto";
import {
	appendFileSync,
	createReadStream,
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
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { object, type Row } from "./types.ts";

export class ScanDiskError extends Error {}

/** Two replaceable session-local slots, not a market database or an append-only archive. */
export class ScanFiles {
	private directory: string;
	private prefix: string;
	private budget: number;
	constructor(budgetMiB: number, directory = tmpdir(), sessionId: string = randomUUID()) {
		this.directory = resolve(directory);
		this.prefix = `.skin-market-${createHash("sha256").update(sessionId).digest("hex").slice(0, 20)}`;
		this.budget = budgetMiB * 1024 * 1024;
	}
	private path(slot: string, suffix: string): string {
		return join(this.directory, `${this.prefix}-${slot}.${suffix}`);
	}
	private size(path: string): number {
		if (!existsSync(path)) return 0;
		if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error("Unsafe scan-cache file");
		return statSync(path).size;
	}
	get bytes(): number {
		return ["scan", "bulk_quotes"].reduce(
			(sum, slot) =>
				sum +
				["json", "state.json", "history.jsonl"].reduce((n, suffix) => n + this.size(this.path(slot, suffix)), 0),
			0,
		);
	}
	private check(extra: number): void {
		if (this.bytes + extra > this.budget)
			throw new ScanDiskError(
				"disk_budget_exceeded: session scan cache exceeds scanDiskMiB; narrow the scope or increase the budget",
			);
	}
	private replace(path: string, text: string): void {
		this.check(Buffer.byteLength(text));
		mkdirSync(this.directory, { recursive: true });
		if (lstatSync(this.directory).isSymbolicLink()) throw new Error("Scan-cache directory cannot be a symbolic link");
		this.size(path);
		const temporary = `${path}.tmp`;
		this.size(temporary);
		try {
			writeFileSync(temporary, text, { encoding: "utf8", mode: 0o600 });
			renameSync(temporary, path);
		} finally {
			if (existsSync(temporary)) unlinkSync(temporary);
		}
	}
	start(slot: string, value: object): void {
		this.remove(slot);
		this.replace(this.path(slot, "json"), JSON.stringify(value));
	}
	state(slot: string, value: object): void {
		this.replace(this.path(slot, "state.json"), JSON.stringify(value));
	}
	append(records: object[]): void {
		if (!records.length) return;
		const text = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
		this.check(Buffer.byteLength(text));
		const path = this.path("scan", "history.jsonl");
		this.size(path);
		appendFileSync(path, text, { encoding: "utf8", mode: 0o600 });
	}
	async load(slot: string): Promise<{ base: Row; state: Row; updates: Map<string, Row> }> {
		const path = this.path(slot, "json");
		this.size(path);
		const base = object(JSON.parse(readFileSync(path, "utf8")));
		const statePath = this.path(slot, "state.json");
		const state = existsSync(statePath) ? object(JSON.parse(readFileSync(statePath, "utf8"))) : {};
		const updates = new Map<string, Row>();
		const history = this.path(slot, "history.jsonl");
		if (existsSync(history)) {
			this.size(history);
			const lines = createInterface({ input: createReadStream(history, { encoding: "utf8" }), crlfDelay: Infinity });
			try {
				for await (const line of lines) {
					const update = object(JSON.parse(line));
					if (typeof update.item !== "string" || updates.has(update.item))
						throw new Error("Invalid or duplicated scan checkpoint item");
					updates.set(update.item, update);
				}
			} finally {
				lines.close();
			}
		}
		return { base, state, updates };
	}
	remove(slot: string): void {
		for (const suffix of ["json", "state.json", "history.jsonl", "json.tmp", "state.json.tmp"]) {
			const path = this.path(slot, suffix);
			if (this.size(path)) unlinkSync(path);
			else if (existsSync(path)) unlinkSync(path);
		}
	}
	clear(): void {
		this.remove("scan");
		this.remove("bulk_quotes");
	}
	pruneExpired(now = Date.now()): void {
		if (!existsSync(this.directory) || lstatSync(this.directory).isSymbolicLink()) return;
		for (const file of readdirSync(this.directory, { withFileTypes: true })) {
			if (
				!file.isFile() ||
				file.isSymbolicLink() ||
				!/^\.skin-market-[a-f0-9]{20}-(scan|bulk_quotes)\.(json|state\.json|history\.jsonl)(\.tmp)?$/.test(
					file.name,
				)
			)
				continue;
			const path = join(this.directory, file.name);
			// The longest configurable TTL is one hour. Never traverse directories or touch native session files.
			if (now - lstatSync(path).mtimeMs > 3600000) {
				this.size(path);
				unlinkSync(path);
			}
		}
	}
}
