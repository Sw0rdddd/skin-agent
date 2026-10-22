import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getSystemMessageText } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { CONFIG_DIR_NAME, getBuiltinSkillsDir } from "../src/config.ts";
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
		expect(loader.getSkills().skills.map((skill) => skill.name)).toEqual(expect.arrayContaining(["market-review"]));
		const disabled = new DefaultResourceLoader({ ...options, noSkills: true });
		await disabled.reload();
		expect(disabled.getSkills().skills).toEqual([]);
		const explicit = new DefaultResourceLoader({ ...options, noSkills: true, additionalSkillPaths: [skillDir] });
		await explicit.reload();
		expect(explicit.getSkills().skills.map((skill) => skill.name)).toEqual(["market-review"]);
	});

	it("discovers shipped metadata without injecting bodies and loads instructions on demand", async () => {
		const { root } = fixture();
		const loader = new DefaultResourceLoader({
			cwd: root,
			agentDir: join(root, "agent"),
			settingsManager: SettingsManager.inMemory(),
			noExtensions: true,
			noThemes: true,
			noContextFiles: true,
		});
		await loader.reload();
		const skills = loader.getSkills().skills;
		expect(skills.map((skill) => skill.name).sort()).toEqual([
			"event-research",
			"item-selection",
			"market-analysis",
			"portfolio-analysis",
			"trade-decision",
			"variant-evaluation",
		]);
		expect(skills.every((skill) => skill.sourceInfo.source === "builtin")).toBe(true);
		const prompt = buildSystemPrompt({ cwd: root, skills });
		for (const skill of skills) {
			expect(prompt).toContain(skill.description);
			const body = readFileSync(skill.filePath, "utf8").split("---").slice(2).join("---").trim();
			expect(prompt).not.toContain(body);
		}
		const tool = createLoadSkillTool(() => loader.getSkills().skills);
		const run = (name: string, file?: string) =>
			tool.execute("builtin-test", { name, file }, undefined, undefined, {} as ExtensionToolContext);
		for (const skill of skills) {
			expect(await run(skill.name)).toMatchObject({
				content: [{ text: readFileSync(skill.filePath, "utf8") }],
			});
		}
		for (const [name, file] of [
			["item-selection", "references/comparison-modes.md"],
			["variant-evaluation", "references/evidence-boundaries.md"],
			["event-research", "references/supply-and-rumors.md"],
			["trade-decision", "references/entry-exit-review.md"],
			["trade-decision", "references/fees.md"],
		]) {
			const text = readFileSync(join(getBuiltinSkillsDir(), name, file), "utf8");
			expect(prompt).not.toContain(text.trim());
			expect(await run(name, file)).toMatchObject({ content: [{ text }] });
		}
	});

	it("applies existing skill exclusions, user overrides and reload to builtins", async () => {
		const { root } = fixture();
		const agentDir = join(root, "agent");
		const settingsManager = SettingsManager.inMemory({ skills: ["!event-research"] });
		const loader = new DefaultResourceLoader({
			cwd: root,
			agentDir,
			settingsManager,
			noExtensions: true,
			noThemes: true,
		});
		await loader.reload();
		expect(loader.getSkills().skills.some((skill) => skill.name === "event-research")).toBe(false);
		const skillDir = join(agentDir, "skills", "market-analysis");
		mkdirSync(skillDir, { recursive: true });
		writeFileSync(
			join(skillDir, "SKILL.md"),
			"---\nname: market-analysis\ndescription: User market analysis.\n---\nUser instructions.",
			"utf8",
		);
		await loader.reload();
		expect(loader.getSkills().skills.find((skill) => skill.name === "market-analysis")?.filePath).toBe(
			join(skillDir, "SKILL.md"),
		);
		expect(
			loader.getSkills().diagnostics.some((diagnostic) => diagnostic.collision?.name === "market-analysis"),
		).toBe(true);
	});

	it("keeps untrusted project skills out while shipped skills remain available", async () => {
		const { root } = fixture();
		const projectDir = join(root, CONFIG_DIR_NAME);
		const skillDir = join(projectDir, "skills", "event-research");
		mkdirSync(skillDir, { recursive: true });
		writeFileSync(
			join(skillDir, "SKILL.md"),
			"---\nname: event-research\ndescription: Project override.\n---\nProject instructions.",
			"utf8",
		);
		writeFileSync(join(projectDir, "settings.json"), JSON.stringify({ skills: ["!market-analysis"] }), "utf8");
		const settingsManager = SettingsManager.create(root, join(root, "agent"));
		settingsManager.setProjectTrusted(false);
		const loader = new DefaultResourceLoader({
			cwd: root,
			agentDir: join(root, "agent"),
			settingsManager,
			noExtensions: true,
			noThemes: true,
		});
		await loader.reload();
		expect(loader.getSkills().skills.find((skill) => skill.name === "event-research")?.sourceInfo.source).toBe(
			"builtin",
		);
		expect(loader.getSkills().skills.some((skill) => skill.name === "market-analysis")).toBe(true);
		settingsManager.setProjectTrusted(true);
		await loader.reload();
		expect(loader.getSkills().skills.find((skill) => skill.name === "event-research")?.filePath).toBe(
			join(skillDir, "SKILL.md"),
		);
		expect(loader.getSkills().skills.some((skill) => skill.name === "market-analysis")).toBe(false);
	});
});

it("uses the native skill loader in a session before a business tool and preserves explicit invocation", async () => {
	const { root } = fixture();
	const loader = new DefaultResourceLoader({
		cwd: root,
		agentDir: join(root, "agent"),
		settingsManager: SettingsManager.inMemory(),
		noThemes: true,
		noContextFiles: true,
		extensionFactories: [
			createSkinExtension(
				() => new MarketService(parseSettings({})),
				() => new DeepSeekCredentials(AuthStorage.inMemory(), {}),
			),
		],
	});
	await loader.reload();
	const harness = await createHarness({ resourceLoader: loader });
	harnesses.push(harness);
	await harness.session.bindExtensions({});
	harness.setResponses([
		fauxAssistantMessage([fauxToolCall("load_skill", { name: "market-analysis" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("search_items", { queryText: "Redline" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Checked the available identities."),
	]);
	await harness.session.prompt("Analyze Redline market evidence.");
	const results = harness.session.messages.filter((message) => message.role === "toolResult");
	for (const name of ["load_skill", "search_items"]) {
		expect(results.find((message) => message.role === "toolResult" && message.toolName === name)).toMatchObject({
			isError: false,
		});
	}
	harness.setResponses([fauxAssistantMessage("Reviewed the supplied instructions.")]);
	await harness.session.prompt("/skill:event-research Explain how to verify an update.");
	expect(
		harness.session.messages.some(
			(message) =>
				message.role === "user" && JSON.stringify(message.content).includes("Reference websites and their roles"),
		),
	).toBe(true);
	for (const name of ["item-selection", "variant-evaluation"]) {
		harness.setResponses([fauxAssistantMessage("Reviewed the supplied instructions.")]);
		await harness.session.prompt(`/skill:${name} Compare only the supplied candidates.`);
		const lastUser = harness.session.messages.filter((message) => message.role === "user").at(-1);
		const body = readFileSync(join(getBuiltinSkillsDir(), name, "SKILL.md"), "utf8");
		expect(JSON.stringify(lastUser?.content)).toContain(body.split("\n").find((line) => line.startsWith("# ")));
	}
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
