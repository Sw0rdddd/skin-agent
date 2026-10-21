import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { migrateSkinProfile } from "./migrate-skin-profile.mjs";

test("copies the original profile, renames settings and preserves credentials and sessions", () => {
	const root = mkdtempSync(join(tmpdir(), "skin-profile-test-"));
	try {
		const old = join(root, "legacy");
		const target = join(root, "skin");
		mkdirSync(join(old, "sessions"), { recursive: true });
		writeFileSync(join(old, "cs.json"), '{"cacheMiB":256}');
		writeFileSync(join(old, "auth.json"), JSON.stringify({ "cs-deepseek-web": { type: "api_key", key: "sk-fake-web" }, deepseek: { type: "api_key", key: "sk-fake-model" } }));
		writeFileSync(join(old, "sessions", "test.jsonl"), "test session");
		assert.deepEqual(migrateSkinProfile(old, target), { copied: true, updated: true });
		assert.ok(existsSync(join(old, "cs.json")));
		assert.ok(existsSync(join(target, "skin.json")));
		assert.equal(readFileSync(join(target, "sessions", "test.jsonl"), "utf8"), "test session");
		const auth = JSON.parse(readFileSync(join(target, "auth.json"), "utf8"));
		assert.equal(auth["skin-deepseek-web"].key, "sk-fake-web");
		assert.equal(auth.deepseek.key, "sk-fake-model");
		assert.equal(auth["cs-deepseek-web"], undefined);
		assert.deepEqual(migrateSkinProfile(old, target), { copied: false, updated: false });
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("does not merge or overwrite an existing destination and rejects nested migrations", () => {
	const root = mkdtempSync(join(tmpdir(), "skin-profile-test-"));
	try {
		const old = join(root, "old");
		const target = join(root, "new");
		mkdirSync(old); mkdirSync(target);
		writeFileSync(join(old, "models.json"), "old");
		writeFileSync(join(target, "models.json"), "new");
		assert.deepEqual(migrateSkinProfile(old, target), { copied: false, updated: false });
		assert.equal(readFileSync(join(target, "models.json"), "utf8"), "new");
		assert.throws(() => migrateSkinProfile(old, join(old, "nested")), /separate directories/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
