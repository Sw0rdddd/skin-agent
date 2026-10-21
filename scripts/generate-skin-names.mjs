import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const metadata = JSON.parse(readFileSync("UPSTREAM.json", "utf8"));
const commit = metadata.names.commit;
const output = "packages/coding-agent/resources";
const categories = ["skins_not_grouped", "crates", "stickers", "agents", "music_kits", "patches", "graffiti", "keys", "collectibles", "tools", "keychains"];
mkdirSync(output, { recursive: true });

async function json(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { "User-Agent": "skin-names-builder/0.1" } });
	if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
	return response.json();
}

const records = new Map();
const sourceCounts = {};
let missingTranslation = 0;
for (const category of categories) {
	const base = `https://raw.githubusercontent.com/ByMykel/CSGO-API/${commit}/public/api`;
	const en = await json(`${base}/en/${category}.json`);
	const zh = await json(`${base}/zh-CN/${category}.json`);
	const translations = new Map(zh.map((record) => [record.id, record]));
	sourceCounts[category] = en.length;
	for (const record of en) {
		const key = record.market_hash_name ?? record.name;
		if (typeof key !== "string" || !record.id) continue;
		const translation = translations.get(record.id);
		if (!translation?.name) missingTranslation++;
		const identityMismatch = translation && ["stattrak", "souvenir", "paint_index"].some((field) => record[field] !== translation[field]);
		if (identityMismatch) continue;
		records.set(key, {
			id: record.id, nameEn: record.name, nameZh: translation?.name, marketHashName: key,
			type: category === "skins_not_grouped" ? (record.category?.id ?? "skin") : category,
			weapon: record.weapon?.name, wear: record.wear?.name, stattrak: record.stattrak === true,
			souvenir: record.souvenir === true, variant: record.phase ?? undefined,
		});
	}
	console.log(`${category}: ${en.length} source records`);
}

const verified = new Set();
let catalogTotal = 0;
for (let page = 1; ; page++) {
	const catalog = await json(`https://api.openskin.dev/v1/items?page=${page}&limit=500`);
	catalogTotal = catalog.total;
	for (const item of catalog.data) verified.add(item.name);
	if (page * 500 >= catalogTotal) break;
	await delay(250);
}

const rows = [...records.values()].filter((row) => verified.has(row.marketHashName)).sort((a, b) => a.marketHashName.localeCompare(b.marketHashName));
const nameSet = new Set(rows.map((row) => row.marketHashName));
// Verified English-only keys remain usable without invented Chinese translations.
for (const key of verified) if (!nameSet.has(key)) rows.push({ id: `openskin:${key}`, nameEn: key, marketHashName: key, type: "unclassified", stattrak: key.includes("StatTrak™"), souvenir: key.includes("Souvenir ") });
rows.sort((a, b) => a.marketHashName.localeCompare(b.marketHashName));
const payload = JSON.stringify(rows);
writeFileSync(join(output, "names.json"), payload, "utf8");
const report = {
	version: commit, source: metadata.names.repository, generatedAt: new Date().toISOString(), sourceCounts,
	sourceUniqueKeys: records.size, catalogTotal, verifiedSourceMatches: nameSet.size,
	bilingualCount: rows.filter((row) => row.nameZh).length,
	englishOnlyCount: rows.filter((row) => !row.nameZh).length,
	unmatchedSourceCount: [...records.keys()].filter((key) => !verified.has(key)).length,
	missingTranslation, packagedCount: rows.length, bytes: Buffer.byteLength(payload),
	sha256: createHash("sha256").update(payload).digest("hex"),
	missingCatalogNames: rows.filter((row) => !row.nameZh).map((row) => row.marketHashName),
};
writeFileSync(join(output, "names-report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
const license = await fetch(`https://raw.githubusercontent.com/ByMykel/CSGO-API/${commit}/LICENSE`, { signal: AbortSignal.timeout(30_000) });
if (!license.ok) throw new Error("Name source license could not be retrieved");
writeFileSync(join(output, "CSGO-API-LICENSE.txt"), await license.text(), "utf8");
console.log(JSON.stringify({ ...report, missingCatalogNames: undefined }, null, 2));
