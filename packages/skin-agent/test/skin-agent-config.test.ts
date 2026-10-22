import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getSystemMessageText } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { AuthStorage } from "../src/core/auth-storage.ts";
import type { ExtensionToolContext } from "../src/core/extensions/types.ts";
import { DefaultResourceLoader } from "../src/core/resource-loader.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";
import { loadSkillsFromDir } from "../src/core/skills.ts";
import { buildSystemPrompt } from "../src/core/system-prompt.ts";
import { createLoadSkillTool } from "../src/core/tools/load-skill.ts";
import { DeepSeekCredentials } from "../src/skin/deepseek-auth.ts";
import { createSkinExtension } from "../src/skin/extension.ts";
import { MarketService } from "../src/skin/market.ts";
import { parseSettings } from "../src/skin/settings.ts";
import { createHarness, type Harness } from "./suite/harness.ts";

const directories: string[] = [];
const harnesses: Harness[] = [];
afterEach(() => {
	for (const harness of harnesses.splice(0)) harness.cleanup();
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "skin-agent-config-"));
	directories.push(root);
	const skillDir = join(root, "skills", "market-review");
	mkdirSync(join(skillDir, "references"), { recursive: true });
	writeFileSync(
		join(skillDir, "SKILL.md"),
		"---\nname: market-review\ndescription: Review CS2 market evidence.\n---\nCompare verified catalysts and exit liquidity.",
		"utf8",
	);
	writeFileSync(join(skillDir, "references", "signals.md"), "Check spreads and source timestamps.", "utf8");
	const getSkills = () => loadSkillsFromDir({ dir: join(root, "skills"), source: "test" }).skills;
	const tool = createLoadSkillTool(getSkills);
	const run = (name: string, file?: string, signal?: AbortSignal) =>
		tool.execute("skill-test", { name, file }, signal, undefined, {} as ExtensionToolContext);
	return { root, skillDir, getSkills, run };
}

describe("configured skills", () => {
	it("loads discovered instructions and referenced UTF-8 text", async () => {
		const { getSkills, run } = fixture();
		expect(await run("market-review")).toMatchObject({
			content: [{ text: expect.stringContaining("exit liquidity") }],
		});
		expect(await run("market-review", "references/signals.md")).toMatchObject({
			content: [{ text: "Check spreads and source timestamps." }],
		});
		const prompt = buildSystemPrompt({ cwd: process.cwd(), skills: getSkills() });
		expect(prompt).toContain("Use load_skill with the exact skill name");
		expect(prompt).toContain("market-review");
		expect(prompt).not.toContain("expert coding assistant");
	});

	it("rejects unknown skills, parent traversal, absolute escapes and linked escapes", async () => {
		const { root, skillDir, run } = fixture();
		const outside = join(root, "outside");
		mkdirSync(outside);
		writeFileSync(join(outside, "secret.md"), "private fixture", "utf8");
		await expect(run("missing")).rejects.toThrow("Unknown configured skill");
		await expect(run("market-review", "../../outside/secret.md")).rejects.toThrow(
			"inside the configured skill directory",
		);
		await expect(run("market-review", join(outside, "secret.md"))).rejects.toThrow(
			"inside the configured skill directory",
		);
		symlinkSync(outside, join(skillDir, "linked"), process.platform === "win32" ? "junction" : "dir");
		await expect(run("market-review", "linked/secret.md")).rejects.toThrow("inside the configured skill directory");
	});

	it("rejects oversized, binary and invalid UTF-8 resources and respects cancellation", async () => {
		const { skillDir, run } = fixture();
		writeFileSync(join(skillDir, "large.txt"), Buffer.alloc(128 * 1024 + 1, 65));
		writeFileSync(join(skillDir, "binary.bin"), Buffer.from([65, 0, 66]));
		writeFileSync(join(skillDir, "invalid.txt"), Buffer.from([0xff]));
		await expect(run("market-review", "large.txt")).rejects.toThrow("128 KiB");
		await expect(run("market-review", "binary.bin")).rejects.toThrow("Binary");
		await expect(run("market-review", "invalid.txt")).rejects.toThrow();
		await expect(run("market-review", undefined, AbortSignal.abort())).rejects.toThrow();
	});

	it("discovers explicit skill paths and respects noSkills after reload", async () => {
		const { root, skillDir } = fixture();
		const options = {
			cwd: root,
			agentDir: join(root, "agent"),
			settingsManager: SettingsManager.inMemory(),
			noExtensions: true,
			noThemes: true,
			noContextFiles: true,
		};
		const loader = new DefaultResourceLoader({ ...options, additionalSkillPaths: [skillDir] });
		await loader.reload();
		expect(loader.getSkills().skills.map((skill) => skill.name)).toEqual(["market-review"]);
		const disabled = new DefaultResourceLoader({ ...options, noSkills: true });
		await disabled.reload();
		expect(disabled.getSkills().skills).toEqual([]);
	});
});

it("keeps normal extension tools callable alongside skin without registering coding tools", async () => {
	const harness = await createHarness({
		extensionFactories: [
			createSkinExtension(
				() => new MarketService(parseSettings({})),
				() => new DeepSeekCredentials(AuthStorage.inMemory(), {}),
			),
			(pi) =>
				pi.registerTool({
					name: "market_note",
					label: "Market note",
					description: "Read a configured market note.",
					parameters: Type.Object({}),
					execute: async () => ({ content: [{ type: "text", text: "Verified fixture note" }], details: {} }),
				}),
		],
	});
	harnesses.push(harness);
	await harness.session.bindExtensions({});
	const names = harness.session.getAllTools().map((tool) => tool.name);
	expect(names).toEqual(expect.arrayContaining(["load_skill", "analyze_portfolio", "market_note"]));
	for (const name of ["read", "write", "edit", "bash", "powershell", "find", "grep", "ls", "codemode"])
		expect(names).not.toContain(name);
	harness.setResponses([
		fauxAssistantMessage([fauxToolCall("market_note", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Checked"),
	]);
	await harness.session.prompt("Read the configured market note");
	expect(
		harness.session.messages.find((message) => message.role === "toolResult" && message.toolName === "market_note"),
	).toMatchObject({ isError: false, content: [{ type: "text", text: "Verified fixture note" }] });
	const prompts = harness.session.messages
		.filter((message) => message.role === "system")
		.map(getSystemMessageText)
		.join("\n");
	expect(prompts).toContain("CS2");
	expect(prompts).not.toContain("expert coding assistant");
});
