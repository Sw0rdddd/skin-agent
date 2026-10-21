import { join } from "node:path";
import { APP_NAME, getAgentDir, getDocsPath } from "../config.ts";

const UNKNOWN_PROVIDER = "unknown";

export function getProviderLoginHelp(): string {
	if (APP_NAME === "skin")
		return `使用 /login 配置供应商授权，再用 /model 选择模型。\n模型配置：${join(getAgentDir(), "models.json")}；也支持供应商 API Key 环境变量。`;
	return [
		"Use /login to log into a provider via OAuth or API key. See:",
		`  ${join(getDocsPath(), "providers.md")}`,
		`  ${join(getDocsPath(), "models.md")}`,
	].join("\n");
}

export function formatNoModelsAvailableMessage(): string {
	if (APP_NAME === "skin") return `尚无可用模型。${getProviderLoginHelp()}`;
	return `No models available. ${getProviderLoginHelp()}`;
}

export function formatNoModelSelectedMessage(): string {
	if (APP_NAME === "skin") return `尚未选择模型。\n\n${getProviderLoginHelp()}`;
	return `No model selected.\n\n${getProviderLoginHelp()}\n\nThen use /model to select a model.`;
}

export function formatNoApiKeyFoundMessage(provider: string): string {
	if (APP_NAME === "skin") return `未找到 ${provider} 的模型凭证。\n\n${getProviderLoginHelp()}`;
	const providerDisplay = provider === UNKNOWN_PROVIDER ? "the selected model" : provider;
	return `No API key found for ${providerDisplay}.\n\n${getProviderLoginHelp()}`;
}
