import { setTimeout as delay } from "node:timers/promises";
import { checkDataMemory } from "./data-memory.ts";
import { InFlightRequests, requestKey } from "./in-flight.ts";
import type { SkinSettings } from "./settings.ts";
import { object, type Row } from "./types.ts";

type Provider = "OpenSkin" | "DeepSeek";

export class RateLimitError extends Error {}

export class RequestTimeoutError extends Error {}

export class HistoryUnavailableError extends Error {
	readonly retryAfter: string;
	constructor(retryAfter: string) {
		super(`OpenSkin history requests are temporarily paused after repeated timeouts; retry after ${retryAfter}.`);
		this.retryAfter = retryAfter;
	}
}

export class TurnBudget {
	tools = 0;
	requests = 0;
	private stopped = new Set<Provider>();
	reset(): void {
		this.tools = 0;
		this.requests = 0;
		this.stopped.clear();
	}
	tool(): void {
		this.tools++;
	}
	stop(provider: Provider): void {
		this.stopped.add(provider);
	}
	request(provider: Provider): void {
		if (this.stopped.has(provider))
			throw new RateLimitError(`${provider} requests stopped after HTTP 429 for this turn.`);
		this.requests++;
	}
}

export class OpenSkinClient {
	readonly budget: TurnBudget;
	private settings: SkinSettings;
	private fetcher: typeof fetch;
	private active = 0;
	private historyTimeouts = 0;
	private historyRetryAfter = 0;
	private nextStart = 0;
	private retryAfterUntil: Record<Provider, number> = { OpenSkin: 0, DeepSeek: 0 };
	private inFlight = new InFlightRequests<Row>();
	constructor(settings: SkinSettings, fetcher: typeof fetch = fetch) {
		this.settings = settings;
		this.fetcher = fetcher;
		this.budget = new TurnBudget();
	}
	cooldownUntil(): string | undefined {
		return this.retryAfterUntil.OpenSkin > Date.now()
			? new Date(this.retryAfterUntil.OpenSkin).toISOString()
			: undefined;
	}
	async request(route: string, parameters: Row = {}, signal?: AbortSignal, allowHealth503 = false): Promise<Row> {
		if (
			!/^\/(health|v1\/items|v1\/(prices(?:\/(?:batch|steam|buff|youpin|skinport|csfloat)(?:\/(?:phases|patterns|fade))?)?|history(?:\/batch)?|steam\/orderbook))$/.test(
				route,
			)
		)
			throw new Error("Unsupported OpenSkin route");
		const isPost = route.includes("history") || route.endsWith("/batch");
		return this.requestApi("OpenSkin", route, parameters, isPost, signal, allowHealth503);
	}
	async requestWeb(kind: "search" | "fetch", parameters: Row, apiKey: string, signal?: AbortSignal): Promise<Row> {
		try {
			return await this.requestApi("DeepSeek", `/v1/tools/${kind}`, parameters, true, signal, false, apiKey);
		} catch (error) {
			if (signal?.aborted || error instanceof RateLimitError) throw error;
			const message = error instanceof Error ? error.message : "DeepSeek request failed";
			throw new Error(message.replaceAll(apiKey, "[redacted]"));
		}
	}
	private async requestApi(
		provider: Provider,
		route: string,
		parameters: Row,
		isPost: boolean,
		signal?: AbortSignal,
		allowHealth503 = false,
		apiKey?: string,
	): Promise<Row> {
		const key = requestKey([provider, route, parameters, isPost, allowHealth503, apiKey]);
		return this.inFlight.run(
			key,
			(sharedSignal) =>
				this.executeRequest(provider, route, parameters, isPost, sharedSignal, allowHealth503, apiKey),
			signal,
		);
	}
	private async executeRequest(
		provider: Provider,
		route: string,
		parameters: Row,
		isPost: boolean,
		signal: AbortSignal,
		allowHealth503: boolean,
		apiKey?: string,
	): Promise<Row> {
		for (let attempt = 0; ; attempt++) {
			signal?.throwIfAborted();
			while (this.active >= this.settings.concurrency || Date.now() < this.nextStart)
				await delay(10, undefined, { signal });
			const history = provider === "OpenSkin" && route.startsWith("/v1/history");
			if (history && this.historyRetryAfter > Date.now())
				throw new HistoryUnavailableError(new Date(this.historyRetryAfter).toISOString());
			if (history && this.historyRetryAfter) {
				this.historyRetryAfter = 0;
				this.historyTimeouts = 0;
			}
			if (Date.now() < this.retryAfterUntil[provider])
				throw new RateLimitError(
					`HTTP Retry-After cooldown is active until ${new Date(this.retryAfterUntil[provider]).toISOString()}`,
				);
			signal.throwIfAborted();
			this.budget.request(provider);
			this.active++;
			this.nextStart = Date.now() + this.settings.requestIntervalMs;
			const timeoutMs = this.settings.timeoutMs;
			const timeout = AbortSignal.timeout(timeoutMs);
			try {
				const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
				const url = new URL(
					route,
					provider === "OpenSkin" ? "https://api.openskin.dev" : "https://api.deepseek.com",
				);
				if (!isPost)
					for (const [key, value] of Object.entries(parameters))
						if (value !== undefined) url.searchParams.set(key, String(value));
				const response = await this.fetcher(url, {
					method: isPost ? "POST" : "GET",
					redirect: "error",
					signal: requestSignal,
					headers: {
						"User-Agent": "skin/0.1 (personal market queries)",
						...(provider === "DeepSeek" ? { Authorization: `Bearer ${apiKey}` } : {}),
						...(isPost ? { "Content-Type": "application/json" } : {}),
					},
					...(isPost ? { body: JSON.stringify(parameters) } : {}),
				});
				if (response.status === 429) {
					this.budget.stop(provider);
					const retryAfter = response.headers.get("retry-after");
					if (retryAfter) {
						const seconds = Number(retryAfter);
						const until = Number.isFinite(seconds)
							? Date.now() + Math.max(0, seconds) * 1000
							: Date.parse(retryAfter);
						if (Number.isFinite(until))
							this.retryAfterUntil[provider] = Math.max(this.retryAfterUntil[provider], until);
					}
					await response.body?.cancel();
					throw new RateLimitError(
						`${provider} rate limited; Retry-After: ${response.headers.get("retry-after") ?? "unspecified"}. Requests stopped for this turn.`,
					);
				}
				const bulk = provider === "OpenSkin" && route.endsWith("/batch");
				const maxBytes = this.settings.maxResponseMiB * 1024 * 1024;
				const reader = response.body?.getReader();
				const chunks: Uint8Array[] = [];
				let bytes = 0;
				if (reader) {
					try {
						for (;;) {
							const chunk = await reader.read();
							if (chunk.done) break;
							bytes += chunk.value.byteLength;
							if (bulk) checkDataMemory(this.settings);
							if (bytes > maxBytes) {
								await reader.cancel();
								throw new Error("Response exceeds memory processing limit; reduce the query range");
							}
							chunks.push(chunk.value);
						}
					} catch (error) {
						await reader.cancel().catch(() => {});
						throw error;
					} finally {
						reader.releaseLock();
					}
				}
				if (!response.ok && !(allowHealth503 && response.status === 503)) {
					if (
						(response.status >= 500 || (provider === "DeepSeek" && response.status === 408)) &&
						attempt < this.settings.maxRetries
					) {
						await delay(300, undefined, { signal });
						continue;
					}
					throw new Error(`${provider} HTTP ${response.status} (${route})`);
				}
				if (bulk) checkDataMemory(this.settings, bytes * 8);
				const buffer = Buffer.concat(chunks);
				chunks.length = 0;
				let parsed: Row;
				try {
					parsed = object(JSON.parse(buffer.toString("utf8")));
				} catch {
					throw new Error(`${provider} returned invalid JSON`);
				}
				if (bulk) checkDataMemory(this.settings);
				if (history) this.historyTimeouts = 0;
				return parsed;
			} catch (error) {
				if (history && !signal.aborted && (timeout.aborted || error instanceof RequestTimeoutError)) {
					this.historyTimeouts++;
					if (this.historyTimeouts >= 2) this.historyRetryAfter = Date.now() + 60000;
				}
				if (timeout.aborted && !signal.aborted)
					throw new RequestTimeoutError(`${provider} request timed out after ${timeoutMs}ms (${route})`);
				if (error instanceof TypeError && attempt < this.settings.maxRetries && !signal?.aborted) {
					await delay(300, undefined, { signal });
					continue;
				}
				throw error;
			} finally {
				this.active--;
			}
		}
	}
}
