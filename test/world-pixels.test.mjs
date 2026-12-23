import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

/** Load a TypeScript module and what it imports, without a browser. */
const loaded = new Map();
function load(url) {
  if (loaded.has(url.href)) return loaded.get(url.href);
  const exports = {};
  loaded.set(url.href, exports);
  const code = ts.transpileModule(readFileSync(url, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInThisContext(`(function (exports, require) {${code}\n})`)(exports, (name) => load(new URL(`${name}.ts`, url)));
  return exports;
}

const world = (file) => load(new URL(`../web/src/world/${file}.ts`, import.meta.url));
const { Pix } = world("pixel");
const { COL, CORNERS, ROW } = world("hex");
const { Camera, MAX_ZOOM, MIN_ZOOM, crisp, detailOf, hexAt, hexCenter } = world("camera");
const LEVELS = [0.25, 0.5, 1, 2];

test("neighbouring hexes meet without gaps or overlaps at every detail level", () => {
  for (const d of LEVELS) {
    for (const n of [COL, COL / 2, ROW]) assert.ok(Number.isInteger(n * d), `${n} units are not whole pixels at ${d}`);
    const covered = new Map();
    const p = new Pix(d, { left: 40, right: 40, top: 30, bottom: 30 });
    const hex = [];
    p.poly((x, y) => (hex.push([x, y]), 1), ...CORNERS);
    for (let q = -3; q <= 3; q++)
      for (let r = -3; r <= 3; r++) {
        const c = hexCenter(q, r);
        for (const [x, y] of hex) {
          const key = `${x + c.x * d},${y + c.y * d}`;
          covered.set(key, (covered.get(key) ?? 0) + 1);
        }
      }
    for (let y = -ROW * d; y < ROW * d; y++) for (let x = -COL * d; x < COL * d; x++) assert.equal(covered.get(`${x},${y}`), 1, `pixel ${x},${y} at ${d}`);
  }
});

test("the hex under a point is the one drawn there", () => {
  for (let q = -4; q <= 4; q++)
    for (let r = -4; r <= 4; r++) {
      const c = hexCenter(q, r);
      for (const [u, v] of [[0, 0], ...CORNERS.map(([x, y]) => [x * 0.95, y * 0.95])]) assert.deepEqual({ ...hexAt(c.x + u, c.y + v) }, { q, r });
    }
});

test("zoom steps settle on whole screen pixels and never pass the wanted zoom", () => {
  for (const dpr of [1, 1.25, 1.5, 2])
    for (let zoom = MIN_ZOOM; zoom <= MAX_ZOOM; zoom += 0.01) {
      const z = crisp(zoom, dpr);
      assert.ok(z <= zoom + 1e-6 && z > zoom * 0.87, `${zoom} became ${z}`);
      assert.equal(detailOf(z), detailOf(zoom));
      if (z < zoom) assert.ok(Math.abs((z * dpr) / detailOf(z) - Math.round((z * dpr) / detailOf(z))) < 1e-6);
    }
});

test("fitting the map ends, exactly on its target", () => {
  const camera = new Camera();
  Object.assign(camera, { width: 1440, height: 900 });
  const bounds = { left: -401.3, right: 377.7, top: -255.1, bottom: 233.9 };
  let steps = 0;
  while (camera.fit(bounds, 0.17)) assert.ok(++steps < 200, "the camera never settles");
  assert.equal(camera.x, (bounds.left + bounds.right) / 2);
  assert.equal(camera.zoom, crisp(camera.zoom, 1));
});
