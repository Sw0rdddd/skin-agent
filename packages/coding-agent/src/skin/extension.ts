import { Text } from "@earendil-works/pi-tui";
import { APP_NAME, VERSION } from "../config.ts";
import type { ExtensionContext, ExtensionFactory } from "../core/extensions/types.ts";
import { DeepSeekCredentials, registerDeepSeekCommands } from "./deepseek-auth.ts";
import { MarketService } from "./market.ts";
import { SKIN_SYSTEM_PROMPT } from "./prompt.ts";
import { loadSettings } from "./settings.ts";
import { createSkinTools, TOOL_LABELS } from "./tools.ts";
import { DeepSeekWeb } from "./web.ts";

export function createSkinExtension(
	serviceFactory = () => new MarketService(loadSettings()),
	credentialsFactory = () => new DeepSeekCredentials(),
): ExtensionFactory {
	return (pi) => {
		const service = serviceFactory();
		const credentials = credentialsFactory();
		const tools = createSkinTools(service, new DeepSeekWeb(service.client, service.settings, credentials));
		registerDeepSeekCommands(pi, credentials);
		const allowedTools = new Set(tools.map((tool) => tool.name));
		const active = new Map<string, string>();
		const showProgress = (ctx: ExtensionContext, stage: string) => {
			ctx.ui.setWidget("skin-workflow", [stage]);
		};
		for (const tool of tools) pi.registerTool(tool);
		pi.on("before_agent_start", async (event) => {
			service.client.budget.reset();
			const searchConfigured = Boolean(await credentials.getApiKey());
			const now = new Date();
			event.systemPromptOptions.customPrompt = SKIN_SYSTEM_PROMPT;
			event.systemPromptOptions.sections.runtime = `Current UTC time: ${now.toISOString()}\nCurrent Beijing time: ${now.toLocaleString("en-GB", { timeZone: "Asia/Shanghai", hour12: false })} (Asia/Shanghai)\nSearch capability: ${searchConfigured ? "configured (DeepSeek search/fetch)" : "unavailable (configure with /deepseek-api)"}\nDefault markets: ${service.settings.defaultMarkets.join(", ")}\nDefault history: ${service.settings.historyDays} complete UTC days ending yesterday`;
		});
		pi.on("agent_start", (_event, ctx) => {
			active.clear();
			ctx.ui.setWidget("skin-workflow", undefined);
			ctx.ui.setWorkingMessage("Planning queries...");
		});
		pi.on("tool_execution_start", (event, ctx) => {
			if (!allowedTools.has(event.toolName)) return;
			active.set(event.toolCallId, TOOL_LABELS[event.toolName]);
			const stage = ["translate_item_name", "search_items", "get_item_profile"].includes(event.toolName)
				? "Resolving identity"
				: ["analyze_market_data", "render_result", "get_data_details"].includes(event.toolName)
					? "Checking evidence"
					: ["search", "fetch"].includes(event.toolName)
						? "Checking web sources"
						: "Fetching market data";
			ctx.ui.setWorkingMessage(`${stage}: ${TOOL_LABELS[event.toolName]}...`);
			showProgress(ctx, `${stage} · ${[...active.values()].join(", ")}`);
		});
		pi.on("tool_execution_end", (event, ctx) => {
			if (!allowedTools.has(event.toolName)) return;
			active.delete(event.toolCallId);
			ctx.ui.setWorkingMessage("Checking evidence and preparing the answer...");
			showProgress(
				ctx,
				active.size ? `Running · ${[...active.values()].join(", ")}` : "Checking evidence and preparing the answer",
			);
		});
		pi.on("agent_settled", (_event, ctx) => {
			active.clear();
			ctx.ui.setWidget("skin-workflow", undefined);
			ctx.ui.setWorkingMessage("Planning queries...");
		});
		pi.on("session_start", async (_event, ctx) => {
			service.resetSession();
			ctx.ui.setStatus(
				"skin",
				`On-demand market data · Search ${(await credentials.getApiKey()) ? "configured" : "not configured"}`,
			);
			ctx.ui.setWorkingMessage("Analyzing market data...");
			ctx.ui.setToolsExpanded(false);
			ctx.ui.setWidget("skin-workflow", undefined);
			ctx.ui.setHeader(
				(_tui, theme) =>
					new Text(
						`${theme.fg("accent", theme.bold(APP_NAME))}  ${theme.fg("dim", `v${VERSION} · CS2 market intelligence`)}\n${theme.fg("muted", "Prices, trends, and market context.")}\n${theme.fg("dim", "/model  ·  /resume  ·  /skin-settings  ·  Esc to interrupt")}${ctx.model ? "" : "\nSet up a model with /login, then /model."}`,
						1,
						0,
					),
			);
		});
		pi.on("session_shutdown", () => service.resetSession());
		pi.on("user_bash", () => ({
			result: {
				output: "skin supports item queries only. Enter a market question to continue.",
				exitCode: 1,
				cancelled: false,
				truncated: false,
			},
		}));
		pi.on("tool_call", (event) => {
			if (!allowedTools.has(event.toolName)) return { block: true, reason: "Only skin business tools are enabled" };
		});
		pi.registerCommand("skin-settings", {
			description: "Show market-query settings and configuration path",
			handler: async (_args, ctx) => {
				ctx.ui.notify(
					`Cache ${service.settings.cacheMiB} MiB · Concurrency ${service.settings.concurrency} · No per-turn call limits. Edit ~/.skin/agent/skin.json and use /reload.`,
					"info",
				);
			},
		});
	};
}

export default createSkinExtension();
