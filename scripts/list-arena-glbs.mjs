import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const arena = join(root, "web", "src", "assets", "arena");
const packs = ["mini-arena", "modular-dungeon", "blocky-characters"];
const entries = [];
for (const pack of packs) {
  const dir = join(arena, pack);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".glb")) continue;
    entries.push({ pack, name: name.replace(/\.glb$/i, ""), file: `${pack}/${name}` });
  }
}
writeFileSync(join(arena, "manifest.json"), JSON.stringify(entries, null, 2));
console.log(`Wrote manifest with ${entries.length} models`);
