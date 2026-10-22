import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const target = ".artifacts/skin";
mkdirSync(target, { recursive: true });
const source = JSON.parse(readFileSync("packages/skin-agent/package.json", "utf8"));
const manifest = {
	name: "@skinalpha/skin", version: "0.1.0", description: "Chinese CS2 item market terminal agent based on Pi", type: "module",
	bin: { skin: "dist/bundle/cli.js" }, piConfig: { name: "skin", configDir: ".skin" },
	engines: source.engines, license: "MIT",
	dependencies: { "@silvia-odwyer/photon-node": source.dependencies["@silvia-odwyer/photon-node"], jiti: source.dependencies.jiti },
	files: ["dist", "resources", "docs", "LICENSE", "THIRD-PARTY-LICENSES.txt", "UPSTREAM.json", "README.md"],
};
writeFileSync(join(target, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
// Remove obsolete generated chunks so repeated packaging does not retain old implementations.
const sourceChunks = new Set(readdirSync("packages/skin-agent/dist/bundle/chunks"));
const targetChunks = join(target, "dist", "bundle", "chunks");
if (existsSync(targetChunks)) {
	for (const entry of readdirSync(targetChunks, { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".js") && !sourceChunks.has(entry.name)) unlinkSync(join(targetChunks, entry.name));
	}
}
for (const directory of ["bundle", "modes/interactive/theme", "modes/interactive/assets"]) {
	cpSync(join("packages/skin-agent/dist", directory), join(target, "dist", directory), { recursive: true });
}
for (const arch of ["x64", "arm64"]) {
	const nativeHelper = join(target, "dist", "bundle", "native", "win32", "prebuilds", `win32-${arch}`, "win32-platform.node");
	if (!existsSync(nativeHelper)) throw new Error(`Missing Windows clipboard helper: ${nativeHelper}. Run npm run build:offline.`);
}
// Mirror built-in skills so removed skills cannot survive repeated local packaging.
const packagedSkills = resolve(target, "resources", "skills");
const packageRoot = resolve(target);
function removePackagedSkill(path) {
	const absolute = resolve(path);
	if (!absolute.startsWith(`${packagedSkills}${sep}`) || lstatSync(absolute).isSymbolicLink()) throw new Error("Unsafe packaged skill path");
	if (lstatSync(absolute).isDirectory()) {
		for (const child of readdirSync(absolute)) removePackagedSkill(join(absolute, child));
		rmdirSync(absolute);
	} else unlinkSync(absolute);
}
if (existsSync(packagedSkills)) {
	for (const path of [packageRoot, join(packageRoot, "resources"), packagedSkills]) {
		if (lstatSync(path).isSymbolicLink()) throw new Error("Packaged resources cannot be symbolic links");
	}
	const retainedSkills = new Set(readdirSync("packages/skin-agent/resources/skills").filter(name => existsSync(join("packages/skin-agent/resources/skills", name, "SKILL.md"))));
	for (const entry of readdirSync(packagedSkills)) {
		if (!retainedSkills.has(entry)) removePackagedSkill(join(packagedSkills, entry));
	}
}
cpSync("packages/skin-agent/resources", join(target, "resources"), { recursive: true });
cpSync("packages/skin-agent/docs", join(target, "docs"), { recursive: true });
writeFileSync(join(target, "docs", "index.md"), readFileSync("packages/skin-agent/docs/index.md", "utf8").replace("../../../README.md", "../README.md"), "utf8");
for (const file of ["LICENSE", "UPSTREAM.json"]) cpSync(file, join(target, file));
writeFileSync(join(target, "README.md"), readFileSync("README.md", "utf8").replaceAll("](packages/skin-agent/docs/", "](docs/"), "utf8");
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const notices = ["skin includes Pi (MIT); see LICENSE and UPSTREAM.json.", readFileSync("packages/skin-agent/resources/CSGO-API-LICENSE.txt", "utf8")];
for (const [path, pkg] of Object.entries(lock.packages)) {
	if (!path.includes("node_modules/") || pkg.dev || pkg.link || !existsSync(path)) continue;
	const licenseFiles = readdirSync(path).filter((name) => /^(?:license|licence|notice|copying)(?:\.[\w-]+)?$/i.test(name));
	for (const file of licenseFiles) { try { notices.push(`\n=== ${path} ${pkg.version ?? ""} / ${file} ===\n${readFileSync(join(path, file), "utf8")}`); } catch { /* License directories are not text notices. */ } }
}
writeFileSync(join(target, "THIRD-PARTY-LICENSES.txt"), notices.join("\n\n"), "utf8");
console.log(`Prepared ${target}; install locally with npm install --global --ignore-scripts ./.artifacts/skin`);
