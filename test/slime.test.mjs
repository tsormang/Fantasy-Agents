import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, deps = {}, globals = {}) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("import.meta.url", '"https://example.test/game/art.js"');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = vm.createContext({ exports: {}, ...globals, require(name) {
    assert.ok(deps[name], `Unexpected dependency: ${name}`);
    return deps[name];
  } });
  vm.runInContext(code, context);
  return context.exports;
}

const art = load("../web/src/game/art.ts", {}, {
  URL,
  Image: class { complete = true; naturalWidth = 224; naturalHeight = 416; },
});
const pix = { bake: () => ({}), hash: () => 0 };
const catalog = load("../web/src/game/enemy-catalog.ts");
const browserStorage = new Map();
const preferences = load("../web/src/enemy-preferences.ts", {}, { localStorage: { getItem: (key) => browserStorage.get(key) ?? null, setItem: (key, value) => browserStorage.set(key, value) } });
const sprites = load("../web/src/game/sprites.ts", { "./art": art, "./pix": pix, "./enemy-catalog": catalog, "../enemy-preferences": preferences });
const { Sim } = load("../web/src/game/sim.ts", {
  "../../../shared/colors": { pcColorIndex: () => 0 },
  "../dom": {}, "./art": art, "./describe": {}, "./pix": pix, "./sprites": sprites, "../enemy-preferences": preferences,
});

function setup() {
  const L = {
    W: 500, H: 400, vh: 100, plaza: { x: 0, y: 0, w: 100, h: 50 },
    field: { x: 0, y: 150, w: 500, h: 200 }, portal: { x: 0, y: 0 },
    gateIn: { x: 250, y: 80 }, gateOut: { x: 250, y: 120 },
    spawns: [{ x: 10, y: 390 }, { x: 490, y: 390 }],
  };
  const a = { id: "hero", agent: "codex", pcId: "pc", status: "working", since: 1_000_000, kills: 0, activity: "think" };
  const sim = new Sim(L);
  sim.sync(new Map([[a.id, a]]), a.since);
  return { sim, a, L };
}

test("slime arrives at five minutes, only once per work period, and leaves idle heroes", () => {
  const { sim, a } = setup();
  sim.update(0, a.since + 299_999);
  assert.equal(sim.enemies.filter(e => e.kind === "slime").length, 0);
  sim.update(0, a.since + 300_000);
  const slime = sim.enemies.find(e => e.kind === "slime");
  assert.ok(slime);
  assert.equal(slime.hp, 12);
  sim.update(0, a.since + 301_000);
  assert.equal(sim.enemies.filter(e => e.kind === "slime").length, 1);
  sim.sync(new Map([[a.id, { ...a, status: "idle", since: a.since + 302_000 }]]), a.since + 302_000);
  sim.update(0, a.since + 302_000);
  assert.equal(slime.state, "flee");
});

test("slime takes multiple special hits, dies, and does not respawn until another work period", () => {
  const { sim, a } = setup();
  sim.update(0, a.since + 300_000);
  const slime = sim.enemies.find(e => e.kind === "slime");
  const hero = sim.heroes.get(a.id);
  sim.hit(hero, slime, "edit");
  assert.equal(slime.hp, 9);
  for (let n = 0; n < 3; n++) sim.hit(hero, slime, "edit");
  assert.ok(!sim.enemies.includes(slime));
  assert.equal(sim.fx.at(-1).s, sprites.SLIME_DEATH);
  sim.update(0, a.since + 350_000);
  assert.ok(!sim.enemies.some(e => e.kind === "slime"));
  const next = { ...a, since: a.since + 400_000 };
  sim.sync(new Map([[a.id, next]]), next.since);
  sim.update(0, next.since + 300_000);
  assert.equal(sim.enemies.filter(e => e.kind === "slime").length, 1);
});

test("resize restores an undefeated slime, and ten-minute warlords still spawn", () => {
  const { sim, a, L } = setup();
  sim.update(0, a.since + 300_000);
  sim.setLayout(L);
  sim.update(1, a.since + 600_001);
  assert.ok(sim.enemies.some(e => e.kind === "slime"));
  assert.ok(sim.enemies.some(e => e.kind === "boss"));
});

test("slime rows crop 32px cells and never cycle into blank movement cells", () => {
  const slime = sprites.enemySprites("slime");
  assert.equal(art.frameCount(slime.idle), 4);
  assert.equal(art.frameCount(slime.run), 6);
  assert.equal(art.frameCount(slime.attacks[0]), 7);
  assert.equal(art.frameCount(sprites.SLIME_DEATH), 5);
  const draws = [];
  const g = { drawImage: (...args) => draws.push(args) };
  art.drawStrip(g, slime.run, 5, 100, 100, { scale: slime.scale });
  assert.deepEqual(draws[0].slice(1, 5), [160, 128, 32, 32]);
  art.drawStrip(g, slime.run, 6, 100, 100);
  assert.equal(draws[1][1], 0);
  art.drawStrip(g, art.strip("legacy", 32), 0, 0, 0);
  assert.equal(draws[2][4], 416, "existing horizontal sheets retain full image height");
});

test("every downloaded enemy is reachable through the normal random pool, excluding timed bosses", () => {
  const reached = new Set();
  const groups = sprites.NORMAL_ENEMY_GROUPS;
  assert.equal(groups.length, 5, "original enemies plus four source packs");
  groups.forEach((group, gi) => group.forEach((id, i) => {
    const rolls = [(gi + 0.5) / groups.length, (i + 0.5) / group.length];
    const selected = sprites.randomNormalEnemy(() => rolls.shift());
    assert.equal(selected, id);
    reached.add(id);
    const sprite = sprites.enemySprites(selected);
    assert.ok(sprite.idle && sprite.run && sprite.attacks.length);
    assert.ok(sprite.attackTime > 0);
    assert.ok(sprite.h <= 23, "normal creatures remain normal-sized");
  }));
  assert.equal(catalog.ENEMY_CATALOG.length, 104);
  assert.equal(reached.size, 106);
  assert.ok(!reached.has("boss") && !reached.has("slime"));
});

test("imported creatures are ordinary beatable enemies, not mini-bosses", () => {
  const { sim, a } = setup();
  const hero = sim.heroes.get(a.id);
  for (const entry of catalog.ENEMY_CATALOG) {
    sim.spawn(hero, entry.id);
    const enemy = sim.enemies.at(-1);
    assert.equal(enemy.kind, entry.id);
    assert.equal(enemy.hp, 2);
    sim.hit(hero, enemy, null);
    assert.ok(sim.enemies.includes(enemy));
    sim.hit(hero, enemy, null);
    assert.ok(!sim.enemies.includes(enemy));
  }
});

test("long imported attacks finish before another attack can start", () => {
  const { sim, a } = setup();
  const hero = sim.heroes.get(a.id);
  sim.spawn(hero, "mob_tiny_questers_bat");
  const bat = sim.enemies.at(-1);
  bat.x = hero.x + Math.cos(bat.angle) * 19;
  bat.y = hero.y + Math.sin(bat.angle) * 19 * 0.6;
  bat.cooldown = 0;
  sim.updateEnemies(0);
  assert.equal(bat.atkT, 1.8);
  bat.cooldown = 0.1;
  sim.updateEnemies(0.2);
  assert.equal(bat.atkT, 1.6, "cooldown expiring must not restart the current attack");
});

test("enemy settings filter individual creatures, whole packs, and an empty normal pool", () => {
  const ids = sprites.NORMAL_ENEMY_GROUPS.flat();
  try {
    preferences.saveEnemyPreferences({ version: 1, disabled: ids.filter(id => id !== "mob_n3xus_goblin") });
    assert.equal(sprites.randomNormalEnemy(() => 0.99), "mob_n3xus_goblin");
    preferences.saveEnemyPreferences({ version: 1, disabled: ids });
    assert.equal(sprites.randomNormalEnemy(), null, "no fallback to an unchecked enemy");
    const { sim, a } = setup();
    sim.spawn(sim.heroes.get(a.id), null);
    assert.equal(sim.enemies.length, 0);
  } finally { preferences.saveEnemyPreferences({ version: 1, disabled: [] }); }
});

test("saved settings remove active enemies and independently suppress timed encounters", () => {
  const { sim, a } = setup();
  sim.update(1, a.since + 300_000);
  assert.ok(sim.enemies.some(e => e.kind === "slime"));
  const ids = [...sprites.NORMAL_ENEMY_GROUPS.flat(), "slime", "boss"];
  try {
    preferences.saveEnemyPreferences({ version: 1, disabled: ids });
    sim.update(0, a.since + 600_001);
    assert.equal(sim.enemies.length, 0);
    preferences.saveEnemyPreferences({ version: 1, disabled: ids.filter(id => id !== "slime") });
    sim.update(0, a.since + 601_000);
    assert.equal(sim.enemies.length, 1);
    assert.equal(sim.enemies[0].kind, "slime");
  } finally { preferences.saveEnemyPreferences({ version: 1, disabled: [] }); }
});

const files = load("../web/src/settings-file.ts", { "./enemy-preferences": preferences });
test("settings file roundtrip preserves unrelated fields and only accesses settings.json", async () => {
  let text = '{"appearance":{"night":true},"enemies":{"version":1,"disabled":[]}}';
  const calls = [];
  const folder = { async getFileHandle(name) {
    calls.push(name);
    return { getFile: async () => ({ text: async () => text }), createWritable: async () => ({
      write: async (next) => { text = next; }, close: async () => {}, abort: async () => assert.fail("unexpected abort"),
    }) };
  } };
  await files.writeFolderSettings(folder, { version: 1, disabled: ["raider", "boss"] });
  assert.equal(JSON.parse(text).appearance.night, true);
  assert.equal(JSON.stringify((await files.readFolderSettings(folder)).disabled), '["raider","boss"]');
  assert.ok(calls.every(name => name === "settings.json"));
  assert.throws(() => files.settingsDocument('not json', { version: 1, disabled: [] }));
  assert.throws(() => preferences.parseEnemyPreferences({ version: 99, disabled: [] }));
  assert.throws(() => preferences.parseEnemyPreferences({ version: 1, disabled: ["../../config.json"] }));
});

test("corrupt or unavailable browser storage uses safe defaults, valid choices survive reload", () => {
  preferences.saveEnemyPreferences({ version: 1, disabled: ["raider"] });
  const reloaded = load("../web/src/enemy-preferences.ts", {}, { localStorage: { getItem: (key) => browserStorage.get(key) } });
  assert.equal(reloaded.isEnemyEnabled("raider"), false);
  assert.equal(reloaded.isEnemyEnabled("lancer"), true);
  const corrupt = load("../web/src/enemy-preferences.ts", {}, { localStorage: { getItem: () => '{"version":1,"disabled":null}' } });
  assert.equal(corrupt.isEnemyEnabled("raider"), true);
  const blocked = load("../web/src/enemy-preferences.ts");
  assert.equal(blocked.saveEnemyPreferences({ version: 1, disabled: ["boss"] }), false);
  assert.equal(blocked.isEnemyEnabled("boss"), false);
  preferences.saveEnemyPreferences({ version: 1, disabled: [] });
});
