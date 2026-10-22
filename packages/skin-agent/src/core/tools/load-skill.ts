import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import type { Skill } from "../skills.ts";

const parameters = Type.Object({
	name: Type.String({ description: "The exact name of a configured skill." }),
	file: Type.Optional(
		Type.String({ description: "A supporting text file relative to the skill directory; omit to load SKILL.md." }),
	),
});
const MAX_SKILL_BYTES = 128 * 1024;

/** Read configured skill resources without exposing a general filesystem tool. */
export function createLoadSkillTool(getSkills: () => Skill[]): ToolDefinition<typeof parameters> {
	return {
		name: "load_skill",
		label: "Load skill",
		description:
			"Load a configured skill when its description matches the task. Omit file to read its instructions, then use file for referenced text resources within that skill's directory. This tool cannot read arbitrary filesystem paths or execute scripts.",
		parameters,
		async execute(_id, { name, file }, signal) {
			signal?.throwIfAborted();
			const skill = getSkills().find((candidate) => candidate.name === name);
			if (!skill) throw new Error(`Unknown configured skill: ${name}`);
			const root = await realpath(skill.baseDir);
			const target = await realpath(file === undefined ? skill.filePath : resolve(root, file));
			const localPath = relative(root, target);
			if (!localPath || isAbsolute(localPath) || localPath === ".." || localPath.startsWith(`..${sep}`)) {
				throw new Error("Skill resources must stay inside the configured skill directory");
			}
			const handle = await open(target, "r");
			try {
				const stat = await handle.stat();
				if (!stat.isFile() || stat.size > MAX_SKILL_BYTES)
					throw new Error("Skill resources must be text files no larger than 128 KiB");
				const bytes = Buffer.alloc(MAX_SKILL_BYTES + 1);
				let bytesRead = 0;
				while (bytesRead < bytes.length) {
					signal?.throwIfAborted();
					const chunk = await handle.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
					if (!chunk.bytesRead) break;
					bytesRead += chunk.bytesRead;
				}
				if (bytesRead > MAX_SKILL_BYTES) throw new Error("Skill resource exceeds 128 KiB");
				const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytesRead));
				if (text.includes("\0")) throw new Error("Binary skill resources are not supported");
				signal?.throwIfAborted();
				return { content: [{ type: "text", text }], details: { name, file: localPath } };
			} finally {
				await handle.close();
			}
		},
	};
}
