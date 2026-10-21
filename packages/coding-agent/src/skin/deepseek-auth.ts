import { Input, Text } from "@earendil-works/pi-tui";
import { AuthStorage } from "../core/auth-storage.ts";
import type { ExtensionAPI } from "../core/extensions/types.ts";

const CREDENTIAL_ID = "skin-deepseek-web";
const validKey = (value: string) => /^[A-Za-z0-9._-]{8,512}$/.test(value);

export class DeepSeekCredentials {
	private storage?: AuthStorage;
	private env: NodeJS.ProcessEnv;
	constructor(storage?: AuthStorage, env: NodeJS.ProcessEnv = process.env) {
		this.storage = storage;
		this.env = env;
	}
	private auth(): AuthStorage {
		this.storage ??= AuthStorage.create();
		return this.storage;
	}
	async getApiKey(signal?: AbortSignal): Promise<string | undefined> {
		try {
			const credential = await this.auth().read(CREDENTIAL_ID, { signal });
			const key =
				(credential?.type === "api_key" ? credential.key : undefined) ??
				this.env.DEEPSEEK_SEARCH_API_KEY ??
				this.env.DEEPSEEK_API_KEY;
			return key && validKey(key) ? key : undefined;
		} catch {
			if (signal?.aborted) signal.throwIfAborted();
			throw new Error("Unable to read DeepSeek web credentials. Run /deepseek-api to configure them.");
		}
	}
	async setApiKey(value: string): Promise<void> {
		const key = value.trim();
		if (!validKey(key)) throw new Error("Invalid API key format");
		await this.auth().modify(CREDENTIAL_ID, async () => ({ type: "api_key", key }));
	}
	async remove(): Promise<void> {
		await this.auth().delete(CREDENTIAL_ID);
	}
}

export class MaskedKeyInput extends Input {
	override render(width: number): string[] {
		return new Text(
			`DeepSeek API key\n> ${"*".repeat(Math.min(this.getValue().length, Math.max(0, width - 3)))}\nEnter to save · Esc to cancel`,
			0,
			0,
		).render(width);
	}
}

export function registerDeepSeekCommands(pi: ExtensionAPI, credentials: DeepSeekCredentials): void {
	pi.registerCommand("deepseek-api", {
		description: "Configure the DeepSeek Search/Fetch API key with masked input; use remove to delete the saved key",
		handler: async (args, ctx) => {
			if (args.trim() && args.trim() !== "remove") {
				ctx.ui.notify("Run /deepseek-api without arguments. Enter the key in the masked dialog.", "warning");
				return;
			}
			try {
				if (args.trim() === "remove") {
					await credentials.remove();
					ctx.ui.notify("Saved DeepSeek web key removed. Environment keys, if set, still apply.", "info");
				} else {
					if (ctx.mode !== "tui") {
						ctx.ui.notify(
							"Use /deepseek-api in the interactive terminal, or set DEEPSEEK_SEARCH_API_KEY.",
							"warning",
						);
						return;
					}
					const key = await ctx.ui.custom<string | undefined>((_tui, _theme, _keybindings, done) => {
						const input = new MaskedKeyInput();
						input.onSubmit = (value) => {
							input.setValue("");
							done(value);
						};
						input.onEscape = () => {
							input.setValue("");
							done(undefined);
						};
						return input;
					});
					if (key === undefined) return;
					if (!validKey(key.trim())) {
						ctx.ui.notify("Invalid API key format. Run /deepseek-api to try again.", "error");
						return;
					}
					await credentials.setApiKey(key);
					ctx.ui.notify("DeepSeek web key saved.", "info");
				}
				ctx.ui.setStatus(
					"skin",
					`On-demand market data · Search ${(await credentials.getApiKey()) ? "configured" : "not configured"}`,
				);
			} catch {
				ctx.ui.notify(
					"Unable to update DeepSeek web credentials. Check access to ~/.skin/agent/auth.json.",
					"error",
				);
			}
		},
	});
}
