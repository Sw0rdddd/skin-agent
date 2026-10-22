import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import lockfile from "proper-lockfile";
import { getSteamAccountsPath } from "../config.ts";

export class SteamError extends Error {
	readonly code: string;
	readonly retryAfter?: string;
	constructor(code: string, message: string, retryAfter?: string) {
		super(message);
		this.code = code;
		this.retryAfter = retryAfter;
	}
}

export function parseSteamId(input: string): string {
	let value = input.trim();
	if (value.startsWith("https://")) {
		let url: URL;
		try {
			url = new URL(value);
		} catch {
			throw new SteamError("invalid_account", "Invalid Steam profile URL.");
		}
		const match = /^\/profiles\/(\d+)(?:\/inventory)?\/?$/.exec(url.pathname);
		if (url.hostname !== "steamcommunity.com" || url.port || url.username || url.password || !match)
			throw new SteamError(
				"invalid_account",
				"Use a SteamID64 or an HTTPS numeric Steam profile URL; custom /id/ URLs are unsupported.",
			);
		value = match[1];
	}
	if (!/^\d{17}$/.test(value)) throw new SteamError("invalid_account", "A public individual SteamID64 is required.");
	const id = BigInt(value);
	if (id >> 56n !== 1n || ((id >> 52n) & 15n) !== 1n || ((id >> 32n) & 1048575n) !== 1n || (id & 4294967295n) === 0n)
		throw new SteamError("invalid_account", "A public individual SteamID64 is required.");
	return value;
}

export interface SteamAccount {
	alias: string;
	steamId64: string;
	createdAt: string;
	updatedAt: string;
}

function aliasKey(alias: string): string {
	const value = alias.trim();
	if (
		!value ||
		value.length > 80 ||
		/[\u0000-\u001f\u007f]/.test(value) ||
		/^\d+$/.test(value) ||
		/^https?:/i.test(value)
	)
		throw new SteamError("invalid_alias", "Use a name of 1-80 characters, not a numeric ID or URL.");
	return value.toLowerCase();
}

export class SteamAccounts {
	private readonly path: string;
	constructor(path = getSteamAccountsPath()) {
		this.path = path;
	}
	private async read(): Promise<SteamAccount[]> {
		try {
			const content = await readFile(this.path, "utf8");
			if (Buffer.byteLength(content) > 1024 * 1024) throw new Error("Oversized account file");
			const data: unknown = JSON.parse(content);
			if (
				!data ||
				typeof data !== "object" ||
				!("version" in data) ||
				data.version !== 1 ||
				!("accounts" in data) ||
				!Array.isArray(data.accounts)
			)
				throw new Error("Invalid account file");
			const accounts: SteamAccount[] = [];
			const keys = new Set<string>();
			const entries: unknown[] = data.accounts;
			for (const row of entries) {
				if (
					!row ||
					typeof row !== "object" ||
					!("alias" in row) ||
					!("steamId64" in row) ||
					!("createdAt" in row) ||
					!("updatedAt" in row) ||
					typeof row.alias !== "string" ||
					typeof row.steamId64 !== "string" ||
					typeof row.createdAt !== "string" ||
					typeof row.updatedAt !== "string" ||
					!Number.isFinite(Date.parse(row.createdAt)) ||
					!Number.isFinite(Date.parse(row.updatedAt))
				)
					throw new Error("Invalid account entry");
				const key = aliasKey(row.alias);
				if (keys.has(key)) throw new Error("Duplicate account alias");
				keys.add(key);
				accounts.push({
					alias: row.alias.trim(),
					steamId64: parseSteamId(row.steamId64),
					createdAt: row.createdAt,
					updatedAt: row.updatedAt,
				});
			}
			return accounts;
		} catch (error) {
			if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
			throw new SteamError(
				"account_store_unavailable",
				"Unable to read Steam account aliases. The existing file has not been reset.",
			);
		}
	}
	async list(): Promise<SteamAccount[]> {
		return this.read();
	}
	async resolve(input: string): Promise<{ steamId64: string; alias?: string }> {
		const value = input.trim();
		if (/^\d+$/.test(value) || /^https?:/i.test(value)) return { steamId64: parseSteamId(value) };
		const key = aliasKey(value);
		const found = (await this.read()).find((account) => aliasKey(account.alias) === key);
		if (!found)
			throw new SteamError(
				"unknown_account_alias",
				"Unknown saved Steam account name. List saved aliases or supply a SteamID64.",
			);
		return { steamId64: found.steamId64, alias: found.alias };
	}
	async modify(
		action: "save" | "remove",
		alias: string,
		account?: string,
		replace = false,
		signal?: AbortSignal,
	): Promise<SteamAccount> {
		const key = aliasKey(alias);
		const steamId64 = action === "save" ? parseSteamId(account ?? "") : undefined;
		signal?.throwIfAborted();
		await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
		let compromised: Error | undefined;
		let release: (() => Promise<void>) | undefined;
		const deadline = Date.now() + 5000;
		while (!release) {
			signal?.throwIfAborted();
			try {
				release = await lockfile.lock(this.path, {
					realpath: false,
					retries: 0,
					stale: 30000,
					onCompromised: (error) => {
						compromised = error;
					},
				});
			} catch (error) {
				const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
				if ((code !== "ELOCKED" && !(process.platform === "win32" && code === "EPERM")) || Date.now() >= deadline)
					throw new SteamError(
						"account_store_locked",
						"Unable to lock Steam account aliases. Retry after other updates finish.",
					);
				await delay(25, undefined, { signal });
			}
		}
		const temp = `${this.path}.${randomUUID()}.tmp`;
		try {
			const accounts = await this.read();
			const index = accounts.findIndex((row) => aliasKey(row.alias) === key);
			const existing = accounts[index];
			if (action === "remove" && !existing)
				throw new SteamError("unknown_account_alias", "No saved Steam account has that name.");
			if (action === "save" && existing) {
				if (existing.steamId64 === steamId64) return existing;
				if (!replace)
					throw new SteamError(
						"account_alias_conflict",
						"That name is already assigned to a different SteamID. Replace only when the user explicitly requests it.",
					);
			}
			const now = new Date().toISOString();
			const changed: SteamAccount =
				action === "remove"
					? existing
					: { alias: alias.trim(), steamId64: steamId64!, createdAt: existing?.createdAt ?? now, updatedAt: now };
			if (action === "remove") accounts.splice(index, 1);
			else if (existing) accounts[index] = changed;
			else accounts.push(changed);
			const content = `${JSON.stringify({ version: 1, accounts }, null, 2)}\n`;
			if (Buffer.byteLength(content) > 1024 * 1024)
				throw new SteamError("account_store_full", "Steam account aliases exceed the storage budget.");
			signal?.throwIfAborted();
			if (compromised) throw compromised;
			await writeFile(temp, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
			signal?.throwIfAborted();
			if (compromised) throw compromised;
			await rename(temp, this.path);
			return changed;
		} finally {
			try {
				await unlink(temp).catch((error: unknown) => {
					if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
				});
			} finally {
				await release();
			}
		}
	}
}
