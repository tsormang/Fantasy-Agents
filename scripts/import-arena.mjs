#!/usr/bin/env node
// Copies Kenney/KayKit CC0 glTF assets into web/src/assets/arena for the /arena mode.
// Download packs yourself (CC0), unzip under Kenney Arena/, then run: npm run art:arena

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const srcRoot = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(root, "Kenney Arena");
const out = join(root, "web", "src", "assets", "arena");

const PACKS = [
  { name: "mini-arena", hints: ["mini-arena", "Mini Arena", "kenney_mini-arena"] },
  { name: "modular-dungeon", hints: ["modular-dungeon", "Modular Dungeon Kit", "kenney_modular-dungeon-kit"] },
  { name: "blocky-characters", hints: ["blocky-characters", "Blocky Characters", "kenney_blocky-characters"] },
  { name: "kaykit", hints: ["KayKit Adventurers", "kaykit_character_pack_adventures", "KayKit-Character-Pack-Adventures"] },
  { name: "kaykit-skeletons", hints: ["KayKit Skeletons", "kaykit_character_pack_skeletons", "KayKit-Character-Pack-Skeletons"] },
  { name: "kaykit-dungeon", hints: ["KayKit Dungeon", "kaykit_dungeon_remastered", "KayKit-Dungeon-Remastered"] },
  { name: "quaternius", hints: ["Quaternius Bosses", "Quaternius", "Ultimate Monsters"] },
];

const KAYKIT_HEROES = new Set(["mage.glb", "knight.glb", "rogue.glb", "barbarian.glb"]);
const KAYKIT_SKELETONS = new Set([
  "skeleton_warrior.glb",
  "skeleton_rogue.glb",
  "skeleton_minion.glb",
  "skeleton_mage.glb",
]);
/** Subset of KayKit Dungeon Remastered used by /arena (keeps the Vite chunk lean). */
const QUATERNIUS_BOSSES = new Set(["giant.glb", "orc.glb"]);
const KAYKIT_DUNGEON = new Set([
  "floor_tile_small.glb",
  "floor_tile_small_decorated.glb",
  "floor_tile_small_broken_a.glb",
  "floor_tile_small_broken_b.glb",
  "floor_tile_small_weeds_a.glb",
  "floor_tile_small_weeds_b.glb",
  "floor_tile_large.glb",
  "floor_tile_large_rocks.glb",
  "floor_wood_small.glb",
  "wall.glb",
  "wall_corner.glb",
  "wall_cracked.glb",
  "wall_broken.glb",
  "wall_doorway.glb",
  "wall_gated.glb",
  "wall_window_closed.glb",
  "wall_arched.glb",
  "wall_pillar.glb",
  "pillar.glb",
  "pillar_decorated.glb",
  "column.glb",
  "torch_lit.glb",
  "torch_mounted.glb",
  "banner_red.glb",
  "banner_shield_red.glb",
  "barrel_large.glb",
  "barrel_small.glb",
  "crates_stacked.glb",
  "box_stacked.glb",
  "stairs.glb",
  "stairs_wood.glb",
  "barrier.glb",
  "barrier_column.glb",
]);

function kidsOf(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function findDir(hints) {
  if (!existsSync(srcRoot)) return null;
  const stack = [srcRoot];
  while (stack.length) {
    const dir = stack.pop();
    const base = dir.split(/[/\\]/).pop().toLowerCase();
    if (hints.some((h) => base.includes(h.toLowerCase()))) return dir;
    for (const name of kidsOf(dir)) {
      const p = join(dir, name);
      try {
        if (statSync(p).isDirectory()) stack.push(p);
      } catch {
        /* skip */
      }
    }
  }
  return null;
}

/** KayKit ships some files as `name.gltf.glb` — normalize to `name.glb`. */
function normalizeGlbName(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".gltf.glb")) return lower.slice(0, -".gltf.glb".length) + ".glb";
  return lower;
}

function copyTextures(fromDir, to) {
  let n = 0;
  const texOut = join(to, "Textures");
  mkdirSync(texOut, { recursive: true });
  for (const tex of kidsOf(fromDir)) {
    const tp = join(fromDir, tex);
    try {
      if (!statSync(tp).isFile()) continue;
    } catch {
      continue;
    }
    if (/\.(png|jpe?g|webp)$/i.test(tex)) {
      cpSync(tp, join(texOut, tex));
      n++;
    }
  }
  return n;
}

/** Flatten GLBs (+ textures) into pack/*.glb */
function flattenGlb(from, to, packName) {
  mkdirSync(to, { recursive: true });
  let n = 0;
  const glbRoots = [];
  const texDirs = [];
  const stack = [from];
  while (stack.length) {
    const dir = stack.pop();
    const base = dir.split(/[/\\]/).pop().toLowerCase();
    // Prefer character gltf folders (KayKit), Assets/gltf (KayKit dungeon), Quaternius pack roots, and Kenney "GLB format".
    if (
      base === "glb format" ||
      base === "glb" ||
      base === "quaternius bosses" ||
      (base === "gltf" && (/characters/i.test(dir) || /assets/i.test(dir)))
    ) {
      glbRoots.push(dir);
    }
    if (base === "textures" || base === "texture") texDirs.push(dir);
    for (const name of kidsOf(dir)) {
      const p = join(dir, name);
      try {
        if (statSync(p).isDirectory()) stack.push(p);
      } catch {
        /* skip */
      }
    }
  }
  for (const td of texDirs) n += copyTextures(td, to);

  const roots = glbRoots.length ? glbRoots : [from];
  for (const dir of roots) {
    for (const name of kidsOf(dir)) {
      const p = join(dir, name);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (/^textures?$/i.test(name)) n += copyTextures(p, to);
        continue;
      }
      const outName = normalizeGlbName(name);
      if (extname(outName) !== ".glb") {
        if (/\.(png|jpe?g|webp)$/i.test(name) && /texture|_texture|skeleton_texture|dungeon_texture/i.test(name)) {
          const texOut = join(to, "Textures");
          mkdirSync(texOut, { recursive: true });
          cpSync(p, join(texOut, basename(name)));
          n++;
        }
        continue;
      }
      if (packName === "kaykit" && !KAYKIT_HEROES.has(outName)) continue;
      if (packName === "kaykit-skeletons" && !KAYKIT_SKELETONS.has(outName)) continue;
      if (packName === "kaykit-dungeon" && !KAYKIT_DUNGEON.has(outName)) continue;
      if (packName === "quaternius" && !QUATERNIUS_BOSSES.has(outName)) continue;
      cpSync(p, join(to, outName));
      n++;
    }
  }
  return n;
}

if (existsSync(out)) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const report = [];
for (const pack of PACKS) {
  const dir = findDir(pack.hints);
  if (!dir) {
    report.push(`${pack.name}: not found (skipped)`);
    continue;
  }
  const dest = join(out, pack.name);
  const n = flattenGlb(dir, dest, pack.name);
  report.push(`${pack.name}: ${n} files from ${dir}`);
}

writeFileSync(
  join(out, "README.txt"),
  [
    "Runtime arena assets for Fantasy Agents /arena mode.",
    "Generated by scripts/import-arena.mjs — do not commit (git-ignored).",
    "Sources: https://kenney.nl/assets/mini-arena",
    "         https://kenney.nl/assets/modular-dungeon-kit",
    "         https://kenney.nl/assets/blocky-characters",
    "         https://kaylousberg.itch.io/kaykit-adventurers",
    "         https://kaylousberg.itch.io/kaykit-skeletons",
    "         https://kaylousberg.itch.io/kaykit-dungeon-pack",
    "         https://poly.pizza/m/BldaiPtyJa (Quaternius Giant)",
    "         https://poly.pizza/m/5vO2YJsPEf (Quaternius Orc)",
    "",
    ...report,
    "",
  ].join("\n"),
);

console.log("Arena art import:");
for (const line of report) console.log(" ", line);
console.log(`Output: ${out}`);
if (report.every((l) => l.includes("not found"))) {
  console.log("\nNo packs found. The /arena mode still runs with procedural meshes.");
  process.exitCode = 0;
}
