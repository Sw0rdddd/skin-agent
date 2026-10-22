import { object, type Row } from "./types.ts";

/** Incrementally decode a root JSON object with a large `data` map. */
export class StreamDataMap {
	private buffer = "";
	private cursor = 0;
	private start = 0;
	private depth = 0;
	private quoted = false;
	private escaped = false;
	private token = false;
	private state: "root" | "key" | "colon" | "value" | "separator" | "done" = "root";
	private inData = false;
	private allowClose = true;
	private key = "";
	private seen = new Set<string>();
	private metadata: Row = {};
	private consume: (key: string, value: Row) => void;
	constructor(consume: (key: string, value: Row) => void) {
		this.consume = consume;
	}
	push(chunk: string): void {
		this.buffer += chunk;
		while (this.cursor < this.buffer.length) {
			const char = this.buffer[this.cursor];
			if (!this.token) {
				if (/\s/.test(char)) {
					this.cursor++;
					continue;
				}
				if (this.state === "root") {
					this.expect(char, "{");
					this.state = "key";
					this.cursor++;
					continue;
				}
				if (this.state === "done") throw new Error("Trailing JSON content");
				if (this.state === "colon") {
					this.expect(char, ":");
					this.state = "value";
					this.cursor++;
					continue;
				}
				if (this.state === "separator") {
					if (char === ",") {
						this.state = "key";
						this.allowClose = false;
						this.cursor++;
						continue;
					}
					this.expect(char, "}");
					this.close();
					this.cursor++;
					continue;
				}
				if (this.state === "key" && char === "}") {
					if (!this.allowClose) throw new Error("Trailing comma in bulk JSON");
					this.close();
					this.cursor++;
					continue;
				}
				if (this.state === "value" && !this.inData && this.key === "data") {
					this.expect(char, "{");
					if (this.metadata.data !== undefined) throw new Error("Duplicate data map");
					this.metadata.data = true;
					this.inData = true;
					this.allowClose = true;
					this.state = "key";
					this.cursor++;
					continue;
				}
				if (this.state === "key" && char !== '"') throw new Error("Invalid JSON key");
				this.token = true;
				this.start = this.cursor;
				this.depth = 0;
				this.quoted = false;
				this.escaped = false;
			}
			if (!this.quoted && this.depth === 0 && this.cursor > this.start && /[,}\s]/.test(char)) {
				this.finishToken();
				continue;
			}
			if (this.quoted) {
				if (this.escaped) this.escaped = false;
				else if (char === "\\") this.escaped = true;
				else if (char === '"') this.quoted = false;
			} else if (char === '"') this.quoted = true;
			else if (char === "{" || char === "[") this.depth++;
			else if (char === "}" || char === "]") this.depth--;
			this.cursor++;
			if (!this.quoted && this.depth === 0 && (char === '"' || char === "}" || char === "]")) this.finishToken();
		}
		const consumed = this.token ? this.start : this.cursor;
		this.buffer = this.buffer.slice(consumed);
		this.cursor -= consumed;
		this.start -= consumed;
		if (this.buffer.length > 2 * 1024 * 1024) throw new Error("Bulk entry exceeds streaming processing limit");
	}
	private expect(actual: string, expected: string): void {
		if (actual !== expected) throw new Error("Invalid bulk JSON structure");
	}
	private close(): void {
		this.allowClose = true;
		if (this.inData) {
			this.inData = false;
			this.state = "separator";
			this.allowClose = true;
		} else this.state = "done";
	}
	private finishToken(): void {
		const value: unknown = JSON.parse(this.buffer.slice(this.start, this.cursor));
		if (this.state === "key") {
			if (typeof value !== "string") throw new Error("Invalid bulk key");
			this.key = value;
			this.state = "colon";
		} else {
			if (this.inData) {
				if (this.seen.has(this.key)) throw new Error("Duplicate bulk item identity");
				if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid bulk item");
				this.seen.add(this.key);
				this.consume(this.key, object(value));
			} else this.metadata[this.key] = value;
			this.state = "separator";
		}
		this.token = false;
	}
	end(): Row {
		if (this.state !== "done" || this.token || this.metadata.data !== true || this.metadata.count !== this.seen.size)
			throw new Error("Incomplete full snapshot: declared count or JSON structure does not match data");
		return { ...this.metadata, data: undefined };
	}
}
