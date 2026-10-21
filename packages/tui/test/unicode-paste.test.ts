import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { it } from "node:test";
import { StdinBuffer } from "../src/stdin-buffer.ts";

it("preserves Chinese bracketed paste across every UTF-8 byte boundary", () => {
	const text = "AK-47 | Inheritance (Factory New) 崭新出厂\n悠悠：传承";
	const bytes = Buffer.from(`\x1b[200~${text}\x1b[201~`, "utf8");
	for (let boundary = 1; boundary < bytes.length; boundary++) {
		const stream = new PassThrough();
		const buffer = new StdinBuffer();
		const pasted: string[] = [];
		const typed: string[] = [];
		stream.setEncoding("utf8");
		stream.on("data", (data: string) => buffer.process(data));
		buffer.on("paste", (data: string) => pasted.push(data));
		buffer.on("data", (data: string) => typed.push(data));
		try {
			stream.write(bytes.subarray(0, boundary));
			stream.write(bytes.subarray(boundary));
			assert.deepEqual(pasted, [text], `Byte boundary ${boundary}`);
			assert.deepEqual(typed, []);
		} finally {
			buffer.destroy();
			stream.destroy();
		}
	}
});
