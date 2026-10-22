import { setTimeout as delay } from "node:timers/promises";
import { checkDataMemory } from "./data-memory.ts";
import { InFlightRequests, requestKey } from "./in-flight.ts";
import type { NameIndex } from "./names.ts";
import type { SkinSettings } from "./settings.ts";
import { parseSteamId, SteamError } from "./steam-accounts.ts";
import { steamAssetDetails } from "./steam-asset.ts";
import { array, object, type Row } from "./types.ts";

export interface SteamRequestState {
	active: boolean;
	nextStart: number;
	cooldownUntil: number;
}
const processRequests: SteamRequestState = { active: false, nextStart: 0, cooldownUntil: 0 };
const validId = (value: unknown): value is string =>
	typeof value === "string" && /^\d{1,20}$/.test(value) && BigInt(value) <= 18446744073709551615n;

export class SteamInventoryClient {
	private inFlight = new InFlightRequests<Row>();
	private readonly settings: SkinSettings;
	private readonly fetcher: typeof fetch;
	private readonly state: SteamRequestState;
	constructor(settings: SkinSettings, fetcher: typeof fetch = fetch, state = processRequests) {
		this.settings = settings;
		this.fetcher = fetcher;
		this.state = state;
	}
	async page(steamId64: string, cursor?: string, limit = 50, signal?: AbortSignal, names?: NameIndex): Promise<Row> {
		steamId64 = parseSteamId(steamId64);
		if (cursor !== undefined && (!validId(cursor) || cursor === "0"))
			throw new SteamError("invalid_cursor", "Invalid Steam inventory cursor.");
		if (!Number.isInteger(limit) || limit < 1 || limit > 100)
			throw new SteamError("invalid_limit", "Inventory page size must be between 1 and 100.");
		const response = await this.inFlight.run(
			requestKey([steamId64, cursor, limit]),
			(shared) => this.request(steamId64, cursor, limit, shared),
			signal,
		);
		const reasons: string[] = [];
		const reportedCount =
			Number.isSafeInteger(response.total_inventory_count) && Number(response.total_inventory_count) >= 0
				? Number(response.total_inventory_count)
				: null;
		if (reportedCount === null) reasons.push("unknown_inventory_count");
		if (response.success !== 1 && response.success !== true) {
			if (
				typeof response.error === "string" &&
				/(?:inventory|profile) (?:is |is currently )?private/i.test(response.error)
			)
				throw new SteamError("inventory_private", "Steam reports that this inventory or profile is private.");
			throw new SteamError("invalid_response", "Steam did not confirm inventory retrieval.");
		}
		if (response.assets !== undefined && !Array.isArray(response.assets))
			throw new SteamError("invalid_response", "Invalid Steam inventory assets.");
		if (response.descriptions !== undefined && !Array.isArray(response.descriptions))
			throw new SteamError("invalid_response", "Invalid Steam inventory descriptions.");
		const rawAssets: unknown[] = Array.isArray(response.assets) ? response.assets : [];
		const descriptions: unknown[] = Array.isArray(response.descriptions) ? response.descriptions : [];
		if (rawAssets.length > limit)
			throw new SteamError(
				"invalid_response",
				"Steam returned more assets than requested; the page was not silently truncated.",
			);
		const more = response.more_items;
		if (more !== undefined && ![0, 1, false, true].includes(more as number | boolean))
			throw new SteamError("invalid_response", "Invalid Steam inventory pagination.");
		const hasMore = more === true || more === 1;
		const nextCursor =
			hasMore && validId(response.last_assetid) && response.last_assetid !== "0" && response.last_assetid !== cursor
				? response.last_assetid
				: null;
		if (hasMore && (!nextCursor || !rawAssets.length))
			throw new SteamError("invalid_cursor", "Steam inventory pagination did not advance.");
		if (!rawAssets.length && reportedCount !== 0) reasons.push("no_visible_assets");
		if (!rawAssets.length && cursor) reasons.push("inventory_changed_or_empty_page");
		if (!cursor && !hasMore && reportedCount !== null && reportedCount !== rawAssets.length)
			reasons.push("reported_count_differs_from_visible");
		const lookup = new Map<string, Row>();
		for (const value of descriptions) {
			const row = object(value);
			if (validId(row.classid) && validId(row.instanceid ?? "0"))
				lookup.set(`${row.classid}:${row.instanceid ?? "0"}`, row);
		}
		const seen = new Set<string>();
		const propertyLookup = new Map<string, unknown>();
		const duplicateProperties = new Set<string>();
		if (Array.isArray(response.asset_properties)) {
			for (const value of array(response.asset_properties)) {
				const row = object(value);
				if (
					!validId(row.assetid) ||
					(row.appid !== undefined && row.appid !== 730) ||
					(row.contextid !== undefined && row.contextid !== "2")
				)
					continue;
				if (propertyLookup.has(row.assetid)) duplicateProperties.add(row.assetid);
				propertyLookup.set(row.assetid, row.asset_properties);
			}
		}
		const assets = rawAssets.map((value) => {
			const row = object(value);
			if (
				!validId(row.assetid) ||
				row.assetid === "0" ||
				!validId(row.classid) ||
				!validId(row.instanceid ?? "0") ||
				!validId(row.amount) ||
				BigInt(row.amount) === 0n ||
				(row.appid !== undefined && row.appid !== 730) ||
				(row.contextid !== undefined && row.contextid !== "2")
			)
				throw new SteamError("invalid_response", "Invalid Steam inventory asset identity or quantity.");
			if (seen.has(row.assetid))
				throw new SteamError("invalid_response", "Steam returned duplicate asset IDs within one page.");
			seen.add(row.assetid);
			const description = lookup.get(`${row.classid}:${row.instanceid ?? "0"}`);
			const hashName =
				typeof description?.market_hash_name === "string" &&
				description.market_hash_name.length > 0 &&
				description.market_hash_name.length <= 300
					? description.market_hash_name
					: null;
			const tradable = description?.tradable === 1 ? true : description?.tradable === 0 ? false : null;
			const marketable = description?.marketable === 1 ? true : description?.marketable === 0 ? false : null;
			if (!description) reasons.push("missing_asset_description");
			if (!hashName) reasons.push("missing_market_identity");
			if (tradable === null || marketable === null) reasons.push("unknown_asset_permissions");
			const local = hashName ? names?.records.find((candidate) => candidate.marketHashName === hashName) : undefined;
			const details = steamAssetDetails(
				description,
				duplicateProperties.has(row.assetid) ? undefined : propertyLookup.get(row.assetid),
				steamId64,
				row.assetid,
			);
			if (duplicateProperties.has(row.assetid))
				details.reasonCodes = [...array(details.reasonCodes), "ambiguous_asset_properties"];
			return {
				assetId: row.assetid,
				classId: row.classid,
				instanceId: row.instanceid ?? "0",
				amount: row.amount,
				marketHashName: hashName,
				...(local?.nameZh ? { nameZh: local.nameZh } : {}),
				tradable,
				marketable,
				details,
			};
		});
		return {
			kind: "steam_inventory",
			requestStatus: "success",
			dataQuality: { status: reasons.length ? "incomplete" : "complete" },
			reasonCodes: [...new Set(reasons)],
			steamId64,
			appId: 730,
			contextId: "2",
			fetchedAt: response.fetchedAt,
			reportedCount,
			returnedCount: assets.length,
			assets,
			hasMore,
			nextCursor,
			cursor: cursor ?? null,
			coverage: cursor || hasMore || reasons.length ? "page_only" : "all_visible_assets",
			instruction:
				"Only this page was requested. Steam's reported count may include non-visible items; pagination is not an atomic snapshot. Asset IDs, amounts and supplied float values are strings. Details preserve upstream metadata, not an independent inspection or appraisal. Missing fields and not_reported stickers do not prove absence. Sticker names/summary do not establish placement, scraping wear or resale premiums. Inspect links are returned only, never opened. No costs, prices or execution guarantees. Query market evidence only for user-relevant items.",
		};
	}
	private async request(
		steamId64: string,
		cursor: string | undefined,
		limit: number,
		signal: AbortSignal,
	): Promise<Row> {
		for (let attempt = 0; ; attempt++) {
			while (this.state.active || Date.now() < this.state.nextStart) await delay(10, undefined, { signal });
			signal.throwIfAborted();
			if (Date.now() < this.state.cooldownUntil)
				throw new SteamError(
					"steam_rate_limited",
					"Steam inventory requests are cooling down.",
					new Date(this.state.cooldownUntil).toISOString(),
				);
			this.state.active = true;
			this.state.nextStart = Date.now() + Math.max(1000, this.settings.requestIntervalMs);
			const timeout = AbortSignal.timeout(this.settings.timeoutMs);
			try {
				const url = new URL(`https://steamcommunity.com/inventory/${steamId64}/730/2`);
				url.searchParams.set("l", "english");
				url.searchParams.set("count", String(limit));
				if (cursor) url.searchParams.set("start_assetid", cursor);
				const response = await this.fetcher(url, {
					redirect: "error",
					credentials: "omit",
					signal: AbortSignal.any([signal, timeout]),
					headers: { "User-Agent": "skin/0.1 (public inventory queries)", Accept: "application/json" },
				});
				if (response.status === 429) {
					const header = response.headers.get("retry-after");
					const seconds = header?.trim() ? Number(header) : NaN;
					const until = Number.isFinite(seconds)
						? Date.now() + Math.max(0, seconds) * 1000
						: Date.parse(header ?? "");
					this.state.cooldownUntil = Math.max(
						this.state.cooldownUntil,
						Number.isFinite(until) ? Math.max(Date.now() + 1000, until) : Date.now() + 60000,
					);
					await response.body?.cancel();
					throw new SteamError(
						"steam_rate_limited",
						"Steam rate limited public inventory requests. Retry after the cooldown.",
						new Date(this.state.cooldownUntil).toISOString(),
					);
				}
				if (!response.ok) {
					await response.body?.cancel();
					if (response.status >= 500 && attempt < this.settings.maxRetries) continue;
					if (response.status === 401 || response.status === 403)
						throw new SteamError(
							"inventory_access_denied",
							"Steam denied inventory access. The inventory may be private or access may be blocked; this does not establish an empty inventory.",
						);
					throw new SteamError("steam_http_error", `Steam inventory HTTP ${response.status}.`);
				}
				const reader = response.body?.getReader();
				if (!reader) throw new SteamError("invalid_response", "Steam returned no inventory response body.");
				const chunks: Uint8Array[] = [];
				let bytes = 0;
				try {
					for (;;) {
						const part = await reader.read();
						if (part.done) break;
						bytes += part.value.byteLength;
						if (bytes > this.settings.maxResponseMiB * 1024 * 1024)
							throw new SteamError(
								"response_too_large",
								"Steam inventory response exceeds the decoded response budget.",
							);
						checkDataMemory(this.settings);
						chunks.push(part.value);
					}
				} catch (error) {
					await reader.cancel().catch(() => {});
					throw error;
				} finally {
					reader.releaseLock();
				}
				checkDataMemory(this.settings, bytes * 8);
				let data: unknown;
				try {
					data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				} catch {
					throw new SteamError("invalid_response", "Steam returned invalid inventory JSON.");
				}
				if (!data || typeof data !== "object" || Array.isArray(data))
					throw new SteamError("invalid_response", "Steam returned an invalid inventory response.");
				return { ...object(data), fetchedAt: new Date().toISOString() };
			} catch (error) {
				signal.throwIfAborted();
				if (timeout.aborted) throw new SteamError("steam_timeout", "Steam inventory request timed out.");
				if (error instanceof SteamError) throw error;
				throw new SteamError("steam_request_failed", "Unable to fetch public Steam inventory.");
			} finally {
				this.state.active = false;
			}
		}
	}
}
