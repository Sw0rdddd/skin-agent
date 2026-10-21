import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const target = ".artifacts/skin";
mkdirSync(target, { recursive: true });
const source = JSON.parse(readFileSync("packages/coding-agent/package.json", "utf8"));
const manifest = {
	name: "@skinalpha/skin", version: "0.1.0", description: "Chinese CS2 item market terminal agent based on Pi", type: "module",
	bin: { skin: "dist/bundle/cli.js" }, piConfig: { name: "skin", configDir: ".skin" },
	engines: source.engines, license: "MIT",
	dependencies: { "@silvia-odwyer/photon-node": source.dependencies["@silvia-odwyer/photon-node"], jiti: source.dependencies.jiti },
	files: ["dist", "resources", "LICENSE", "THIRD-PARTY-LICENSES.txt", "UPSTREAM.json", "README.md"],
};
writeFileSync(join(target, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
// Remove obsolete generated chunks so repeated packaging does not retain old implementations.
const sourceChunks = new Set(readdirSync("packages/coding-agent/dist/bundle/chunks"));
const targetChunks = join(target, "dist", "bundle", "chunks");
if (existsSync(targetChunks)) {
	for (const entry of readdirSync(targetChunks, { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".js") && !sourceChunks.has(entry.name)) unlinkSync(join(targetChunks, entry.name));
	}
}
for (const directory of ["bundle", "modes/interactive/theme", "modes/interactive/assets"]) {
	cpSync(join("packages/coding-agent/dist", directory), join(target, "dist", directory), { recursive: true });
}
for (const arch of ["x64", "arm64"]) {
	const nativeHelper = join(target, "dist", "bundle", "native", "win32", "prebuilds", `win32-${arch}`, "win32-platform.node");
	if (!existsSync(nativeHelper)) throw new Error(`Missing Windows clipboard helper: ${nativeHelper}. Run npm run build:offline.`);
}
cpSync("packages/coding-agent/resources", join(target, "resources"), { recursive: true });
for (const file of ["LICENSE", "UPSTREAM.json"]) cpSync(file, join(target, file));
cpSync("README.md", join(target, "README.md"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const notices = ["skin includes Pi (MIT); see LICENSE and UPSTREAM.json.", readFileSync("packages/coding-agent/resources/CSGO-API-LICENSE.txt", "utf8")];
for (const [path, pkg] of Object.entries(lock.packages)) {
	if (!path.includes("node_modules/") || pkg.dev || pkg.link || !existsSync(path)) continue;
	const licenseFiles = readdirSync(path).filter((name) => /^(?:license|licence|notice|copying)(?:\.[\w-]+)?$/i.test(name));
	for (const file of licenseFiles) { try { notices.push(`\n=== ${path} ${pkg.version ?? ""} / ${file} ===\n${readFileSync(join(path, file), "utf8")}`); } catch { /* License directories are not text notices. */ } }
}
writeFileSync(join(target, "THIRD-PARTY-LICENSES.txt"), notices.join("\n\n"), "utf8");
console.log(`Prepared ${target}; install locally with npm install --global --ignore-scripts ./.artifacts/skin`);
