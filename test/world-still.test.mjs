import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

/** Runs the real map against a canvas that only counts what reaches the screen. */
function start({ effects, status }) {
  let next, changed, screen;
  let presented = 0;
  let now = 1000;
  let timer = null;
  const listeners = [];
  const canvas = () => {
    const c = { width: 0, height: 0, style: {}, addEventListener: (type, fn) => void listeners.push([type, fn]), setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
    const g = new Proxy({}, { get: (_t, name) => (name === "drawImage" ? (s) => void (c === screen && s.width !== 0 && presented++) : () => ({})), set: () => true });
    c.getContext = () => g;
    return c;
  };
  const context = vm.createContext({
    document: { hidden: false, createElement: canvas },
    window: { devicePixelRatio: 1, PointerEvent: {}, setTimeout: (fn, ms) => ((timer = { fn, at: now + ms }), 1), matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => (effects ? "on" : "off"), setItem() {} },
    requestAnimationFrame: (fn) => void (next = fn),
    clearTimeout: () => void (timer = null),
    ImageData: class {},
  });
  const loaded = new Map();
  const load = (url) => {
    if (loaded.has(url.href)) return loaded.get(url.href);
    const exports = {};
    loaded.set(url.href, exports);
    const code = ts.transpileModule(readFileSync(url, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInContext(`(function (exports, require) {${code}\n})`, context)(exports, (name) => (name === "../resize" ? { observeSize() {} } : load(new URL(`${name}.ts`, url))));
    return exports;
  };
  const { Game } = load(new URL("../web/src/world/game.ts", import.meta.url));
  const agent = { id: "a", agent: "claude", model: "opus-5.6", pc: "PC", pcId: "p", owner: "o", name: "Kael", project: "x", status, activity: null, since: 0, last: 0, kills: 0 };
  const tile = { q: 1, r: 0, agentId: "a", agent: "claude", model: "opus-5.6", state: status === "idle" ? "settled" : "working", name: "Kael", project: "x", pc: "PC", pcId: "p", owner: "o", work: 30, tasks: 1, founded: 0, settled: 1 };
  const store = { ready: true, mapReady: true, tilesVersion: 1, tiles: new Map([["1,0", tile]]), agents: new Map([["a", agent]]), onChange: (fn) => void (changed = fn) };
  const game = new Game({ clientWidth: 800, clientHeight: 600, appendChild() {} }, store);
  screen = game.el;
  let wakeups = 0;
  /** Seconds of frames; returns how many of them were drawn. */
  const run = (seconds) => {
    presented = 0;
    let frames = 0;
    const before = game.present;
    game.present = function () {
      frames++;
      before.call(this);
    };
    wakeups = 0;
    for (let i = 0; i < seconds * 30; i++) {
      now += 34;
      if (timer && now >= timer.at) {
        const { fn } = timer;
        timer = null;
        fn();
      }
      const frame = next;
      next = null;
      if (frame) wakeups++;
      frame?.(now);
    }
    game.present = before;
    assert.equal(presented >= frames, true);
    return frames;
  };
  const point = (x, y) => listeners.filter(([type]) => type === "pointermove").forEach(([, fn]) => fn({ pointerId: 1, clientX: x, clientY: y }));
  return { game, agent, run, point, sync: () => changed(), wakeups: () => wakeups };
}

test("a still map is not redrawn, and any change shows at once", () => {
  const map = start({ effects: false, status: "idle" });
  assert.ok(map.run(3) > 0, "the first frame is drawn");
  assert.equal(map.run(10), 0);
  assert.ok(map.wakeups() <= 21, `${map.wakeups()} wake-ups in 10 seconds`);
  map.game.zoom(1.25);
  assert.equal(map.run(1), 1);
  map.game.fitAll();
  assert.equal(map.run(1), 1, "fit jumps in one frame with no glide transition");
  map.game.redraw();
  assert.equal(map.run(1), 1, "redraw repaints a resting map from scratch");
  map.game.inspect("1,0");
  assert.equal(map.run(1), 1);
  // the claimed hex at 1,0, whose centre is at 72,0
  const { camera } = map.game;
  map.point((72 - camera.x) * camera.zoom + 400, (0 - camera.y) * camera.zoom + 300);
  assert.equal(map.run(0.1), 1, "the pointer wakes a resting map right away");
  map.run(1);
  assert.equal(map.run(5), 0);
});

test("a worker waiting for an answer keeps still without effects, and shows its new name", () => {
  const map = start({ effects: false, status: "waiting" });
  map.run(3);
  assert.equal(map.run(5), 0);
  map.agent.name = "Lyria";
  map.sync();
  assert.equal(map.run(1), 1);
});

test("work and effects keep moving", () => {
  const working = start({ effects: false, status: "working" });
  working.run(3);
  const drawn = working.run(10);
  assert.ok(drawn > 20 && drawn < 80, `${drawn} of 300 frames, for about six poses a second`);
  const lively = start({ effects: true, status: "idle" });
  lively.run(3);
  assert.ok(lively.run(10) > 100);
});
