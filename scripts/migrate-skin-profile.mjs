import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function migrateSkinProfile(legacyDir, targetDir) {
	const source = resolve(legacyDir);
	const target = resolve(targetDir);
	const targetRelative = relative(source, target);
	const sourceRelative = relative(target, source);
	if (source === target || (!targetRelative.startsWith("..") && !isAbsolute(targetRelative)) || (!sourceRelative.startsWith("..") && !isAbsolute(sourceRelative)))
		throw new Error("Profile migration requires separate directories");
	let copied = false;
	if (!existsSync(target) && existsSync(source)) {
		mkdirSync(dirname(target), { recursive: true });
		cpSync(source, target, { recursive: true, force: false, errorOnExist: true });
		copied = true;
	}
	if (!existsSync(target)) return { copied, updated: false };
	let updated = false;
	const oldSettings = join(target, "cs.json");
	const settings = join(target, "skin.json");
	if (existsSync(oldSettings) && !existsSync(settings)) {
		renameSync(oldSettings, settings);
		updated = true;
	}
	const authPath = join(target, "auth.json");
	if (existsSync(authPath)) {
		const auth = JSON.parse(readFileSync(authPath, "utf8"));
		if (auth["cs-deepseek-web"]) {
			if (!auth["skin-deepseek-web"]) auth["skin-deepseek-web"] = auth["cs-deepseek-web"];
			delete auth["cs-deepseek-web"];
			const temporary = `${authPath}.skin-migration.tmp`;
			writeFileSync(temporary, `${JSON.stringify(auth, null, 2)}\n`, { flag: "wx", mode: 0o600 });
			renameSync(temporary, authPath);
			updated = true;
		}
	}
	return { copied, updated };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const result = migrateSkinProfile(
			join(homedir(), ".cs", "agent"),
			process.env.SKIN_CODING_AGENT_DIR || join(homedir(), ".skin", "agent"),
		);
		console.log(result.copied || result.updated ? "skin profile migration complete; original profile preserved." : "skin profile ready.");
	} catch {
		console.error("Unable to migrate the local profile. The original profile is preserved; check local file access.");
		process.exitCode = 1;
	}
}
