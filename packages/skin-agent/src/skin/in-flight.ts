export function requestKey(value: unknown): string {
	return JSON.stringify(value, (_key, entry: unknown) =>
		entry !== null && typeof entry === "object" && !Array.isArray(entry)
			? Object.fromEntries(Object.entries(entry).sort(([left], [right]) => left.localeCompare(right)))
			: entry,
	);
}

interface Pending<T> {
	controller: AbortController;
	promise: Promise<T>;
	waiters: number;
}

export class InFlightRequests<T> {
	private pending = new Map<string, Pending<T>>();

	run(key: string, execute: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
		signal?.throwIfAborted();
		let pending = this.pending.get(key);
		if (!pending) {
			const controller = new AbortController();
			const entry: Pending<T> = {
				controller,
				waiters: 0,
				promise: Promise.resolve().then(() => {
					controller.signal.throwIfAborted();
					return execute(controller.signal);
				}),
			};
			entry.promise = entry.promise.finally(() => {
				if (this.pending.get(key) === entry) this.pending.delete(key);
			});
			this.pending.set(key, entry);
			pending = entry;
		}
		const entry = pending;
		entry.waiters++;
		return new Promise<T>((resolve, reject) => {
			let finished = false;
			const finish = () => {
				if (finished) return;
				finished = true;
				signal?.removeEventListener("abort", abort);
				entry.waiters--;
				if (entry.waiters === 0 && this.pending.get(key) === entry) {
					this.pending.delete(key);
					entry.controller.abort();
				}
			};
			const abort = () => {
				finish();
				reject(signal?.reason);
			};
			signal?.addEventListener("abort", abort, { once: true });
			entry.promise.then(
				(value) => {
					finish();
					resolve(value);
				},
				(error) => {
					finish();
					reject(error);
				},
			);
		});
	}
}
