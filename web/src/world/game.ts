// Canvas, input, camera and render loop of the /world map. The scene is drawn small, one canvas pixel per art
// pixel, and then enlarged. Land is painted once into its own layer and reused until the camera or the map changes.
// A frame that would look the same as the last one is not drawn at all, and on a still map the loop itself rests.
import type { AgentState, WorldTile } from "../../../shared/protocol";
import { HEX_DIRS, hashText, hexKey } from "../../../shared/world";
import { textSprite } from "../game/pix";
import { observeSize } from "../resize";
import type { Store } from "../store";
import { type Bounds, Camera, MAX_ZOOM, MIN_ZOOM, crisp, detailOf, hexAt, hexCenter } from "./camera";
import { effectsOn } from "./effects";
import { SEA_FRAMES, SEA_TILE, border, foam, ground, mist, outline, sea, shallows } from "./ground";
import { BOX, type Stage, type Theme, stageOf, variantOf } from "./hex";
import { AGENT_COLOR, type Look, accentOf, lookOf } from "./looks";
import { type Blit, bedOf, fixtures, motion, objects, sleep } from "./scenery";
import { alert, chip, ring, shadow, unit } from "./units";

interface Unit {
  agent: AgentState;
  look: Look;
  x: number;
  y: number;
  goalX: number;
  goalY: number;
  speed: number;
  facing: 1 | -1;
  /** keeps units from moving in lockstep */
  phase: number;
  /** its goal is the door of its building, or of the castle: once there, it is inside and not drawn */
  toBed: boolean;
  /** the session is over; the unit only finishes its walk to bed */
  gone: boolean;
}

interface Land {
  x: number;
  y: number;
  key: string;
  theme: Theme;
  stage: Stage;
  variant: number;
  /** colour of the model that worked here, if known */
  accent: string | null;
  /** its PC is still connected to the village, so there is a fire in the house */
  inhabited: boolean;
  /** a finished building with its worker asleep inside, and where the z's rise from */
  sleeper: { id: string; x: number; y: number; phase: number } | null;
}

interface Point {
  x: number;
  y: number;
}

export const CAPITAL_KEY = hexKey(0, 0);

const FRAME_MS = 1000 / 30;
/** How often a map at rest is looked at, for changes that do not wake it. */
const REST_MS = 500;
const CLICK_SLOP = 5;
/** Where a unit stands on its hex: in front of the building, to the left. */
const POST = { x: -17, y: 14 };
const GATE = { x: 0, y: 14 };
/** Resting workers without a hex go in here, and their z's rise beside the keep. */
const CASTLE_DOOR = { x: 0, y: 8 };
const CASTLE_SLEEP = { x: 12, y: -30 };
const NO_STAGE: Stage = { site: null, level: 0, busy: false };
/** Below this zoom the z's would be specks. */
const SLEEP_ZOOM = 0.5;
/** Moving details are drawn only when they are big enough to see and few enough to stay cheap. */
const MOTION_ZOOM = 0.5;
const MOTION_MAX = 250;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (u: Unit): boolean => u.toBed && u.x === u.goalX && u.y === u.goalY;

/** What the pixel font can write. */
const PIXEL_TEXT = /^[\w .:!/?+-]*$/;

/** Make room for w x h, with some to spare so zooming does not reallocate on every step. */
function grow(c: HTMLCanvasElement, w: number, h: number): void {
  if (c.width >= w && c.height >= h && c.width * c.height < w * h * 3) return;
  c.width = w + 64;
  c.height = h + 64;
}

/** With effects off, everything that only drifts or bobs is shown as it looks at this second. */
const STILL = 1.07;

/** What goes on screen, flattened so two frames are quick to compare: drawings as canvas, x, y, alpha. */
type Plan = (HTMLCanvasElement | string | number | boolean)[];
const same = (a: Plan, b: Plan): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

export class Game {
  readonly el: HTMLCanvasElement;
  onSelect: (id: string | null) => void = () => {};
  /** The inspected hex changed, or something on it did. */
  onInspect: (key: string | null) => void = () => {};
  /** A saved map was opened (true) or the live one is back (false). */
  onView: (saved: boolean) => void = () => {};

  private g: CanvasRenderingContext2D;
  /** what is on screen in art pixels, and the land part of it, which has no sea */
  private small = document.createElement("canvas");
  private base = document.createElement("canvas");
  /** `small` enlarged by a whole factor, on its way to a fractional one */
  private large = document.createElement("canvas");
  /** Art pixels on screen: `d` per world unit, `px` device pixels each; x,y is the first one, dx,dy hangs over the edge. */
  private grid = { d: 1, px: 1, x: 0, y: 0, w: 1, h: 1, dx: 0, dy: 0 };
  private camera = new Camera();
  private seas: (CanvasPattern | undefined)[] = [];
  /** the frame on screen: its drawings, and its names as text, x, y, selected */
  private shownPlan: Plan = [];
  private shownNames: Plan = [];
  private shownWaves = -1;
  private dpr = 1;
  private units = new Map<string, Unit>();
  /** agent id -> its hex on the live map */
  private homes = new Map<string, WorldTile>();
  /** resting workers without a hex, who sleep in the castle */
  private guests = 0;
  private lands: Land[] = [];
  /** the lands on screen whose details move; empty when effects are off */
  private moving: Land[] = [];
  private effects = effectsOn();
  private fog: Point[] = [];
  private borders: { x: number; y: number; dir: number; color: string }[] = [];
  private bounds: Bounds = { left: -BOX.left, right: BOX.right, top: -BOX.top, bottom: BOX.bottom };
  private version = -1;
  private dirty = true;
  /** false until the first map arrived: units already at work then start on their hex, not at the gate */
  private placed = false;
  private saved: Map<string, WorldTile> | null = null;
  private selectedHex: string | null = null;
  private selectedUnit: string | null = null;
  private pointers = new Map<number, Point>();
  private moved = 0;
  private hover: Point | null = null;
  private last = 0;
  private t = 0;
  /** nothing moves and the last frame was not worth drawing, so the loop may rest */
  private still = false;
  private rest = 0;

  constructor(
    private root: HTMLElement,
    private store: Store,
  ) {
    this.el = document.createElement("canvas");
    this.el.className = "field world-field";
    this.el.tabIndex = 0;
    this.el.setAttribute("role", "img");
    this.el.setAttribute("aria-label", "World map. Arrow keys move, plus and minus zoom, 0 shows the whole map.");
    this.g = this.el.getContext("2d")!;
    root.appendChild(this.el);

    this.layout();
    this.sync();
    store.onChange(() => this.sync());

    let pending = 0;
    let seen = `${root.clientWidth}x${root.clientHeight}`;
    observeSize(root, () => {
      const size = `${root.clientWidth}x${root.clientHeight}`;
      if (size === seen) return;
      seen = size;
      clearTimeout(pending);
      pending = window.setTimeout(() => this.layout(), 120);
    });
    this.listen();
    requestAnimationFrame((ts) => this.frame(ts));
  }

  /** The tiles on screen: the live map, or the save being viewed. */
  get shown(): Map<string, WorldTile> {
    return this.saved ?? this.store.tiles;
  }

  /** How many sleep in the castle; saved maps do not record it. */
  get castleGuests(): number {
    return this.saved ? 0 : this.guests;
  }

  /** Called by the roster. */
  select(id: string | null): void {
    if (this.saved) this.show(null); // the roster already knows what it selected
    this.selectedUnit = id;
    const unit = id ? this.units.get(id) : undefined;
    const home = id ? this.homes.get(id) : undefined;
    this.inspect(home ? hexKey(home.q, home.r) : unit?.toBed ? CAPITAL_KEY : null);
    if (home) {
      const c = hexCenter(home.q, home.r);
      this.camera.centerOn(c.x, c.y);
    } else if (unit) this.camera.centerOn(unit.x, unit.y);
    this.dirty = true;
  }

  inspect(key: string | null): void {
    this.selectedHex = key;
    this.wake();
    this.onInspect(key);
  }

  /** Show a saved map, or go back to the live one with null. */
  view(tiles: WorldTile[] | null): void {
    this.show(tiles);
    this.onSelect(null);
  }

  private show(tiles: WorldTile[] | null): void {
    this.saved = tiles && new Map(tiles.map((t) => [hexKey(t.q, t.r), t]));
    this.selectedUnit = null;
    this.camera.auto = true;
    this.rebuild();
    this.inspect(null);
    this.onView(!!tiles);
  }

  zoom(factor: number): void {
    const { camera } = this;
    const wanted = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * factor));
    camera.zoomAt(camera.width / 2, camera.height / 2, crisp(wanted, camera.dpr) / camera.zoom);
    this.dirty = true;
    this.wake();
  }

  fitAll(): void {
    this.camera.auto = true;
    this.wake();
  }

  // ------------------------------------------------------------------ state

  private sync(): void {
    const { store } = this;
    if (!store.ready || !store.mapReady) return;
    this.wake();
    if (this.version !== store.tilesVersion) {
      this.version = store.tilesVersion;
      this.homes = new Map([...store.tiles.values()].map((t) => [t.agentId, t]));
      if (!this.saved) this.rebuild();
      if (this.selectedHex) this.inspect(this.selectedHex === CAPITAL_KEY || this.shown.has(this.selectedHex) ? this.selectedHex : null);
    }
    for (const a of store.agents.values()) {
      const home = this.homes.get(a.id);
      const toBed = a.status === "idle" && (!home || home.state === "settled");
      const goal = home ? (toBed ? this.door(home) : this.post(home)) : toBed ? CASTLE_DOOR : this.camp(a.id);
      let u = this.units.get(a.id);
      if (!u) {
        const start = this.placed && home && a.status !== "idle" ? GATE : goal;
        u = { agent: a, look: lookOf(a.model, a.id), x: start.x, y: start.y, goalX: start.x, goalY: start.y, speed: 0, facing: 1, phase: hashText(a.id) % 100, toBed, gone: false };
        this.units.set(a.id, u);
      }
      if (u.agent.model !== a.model) u.look = lookOf(a.model, a.id);
      u.agent = a;
      u.gone = false;
      this.send(u, goal, toBed);
    }
    for (const [id, u] of [...this.units]) {
      if (store.agents.has(id)) continue;
      const home = this.homes.get(id);
      if (home?.state !== "settled" || inside(u)) {
        this.units.delete(id);
        continue;
      }
      // the session closed right after its work: walk to bed first, then frame() drops the unit
      if (!u.gone) u.agent = { ...u.agent, status: "idle" };
      u.gone = true;
      this.send(u, this.door(home), true);
    }
    if (this.selectedUnit && !store.agents.has(this.selectedUnit)) this.selectedUnit = null;
    this.placed = true;
    const guests = this.countGuests();
    if (guests !== this.guests) {
      this.guests = guests;
      if (this.selectedHex === CAPITAL_KEY) this.inspect(CAPITAL_KEY);
    }
  }

  private countGuests(): number {
    let n = 0;
    for (const a of this.store.agents.values()) if (a.status === "idle" && !this.homes.has(a.id)) n++;
    return n;
  }

  private send(u: Unit, goal: Point, toBed: boolean): void {
    u.toBed = toBed;
    if (u.goalX === goal.x && u.goalY === goal.y) return;
    u.goalX = goal.x;
    u.goalY = goal.y;
    // far hexes are not worth a minute-long walk
    u.speed = Math.max(38, distance(u, goal) / 4);
  }

  /** Where a finished worker goes in to sleep. */
  private door(t: WorldTile): Point {
    const c = hexCenter(t.q, t.r);
    const bed = bedOf(t);
    return { x: c.x + bed.x, y: c.y + bed.y };
  }

  private post(t: WorldTile): Point {
    const c = hexCenter(t.q, t.r);
    return { x: c.x + POST.x, y: c.y + POST.y };
  }

  /** Busy sessions whose hex is not known yet wait in front of the castle. */
  private camp(id: string): Point {
    const h = hashText(id);
    return { x: -21 + (h % 7) * 7, y: 14 + ((h >>> 4) % 2) * 4 };
  }

  /** Turn tiles into everything the land layer needs. */
  private rebuild(): void {
    const tiles = this.shown;
    this.dirty = true;
    this.lands = [{ x: 0, y: 0, key: CAPITAL_KEY, theme: "capital", stage: NO_STAGE, variant: 0, accent: null, inhabited: false, sleeper: null }];
    this.fog = [];
    this.borders = [];
    const fogKeys = new Set<string>();
    const b = { left: 0, right: 0, top: 0, bottom: 0 };
    const visit = (q: number, r: number, tile: WorldTile | null): void => {
      const c = hexCenter(q, r);
      b.left = Math.min(b.left, c.x);
      b.right = Math.max(b.right, c.x);
      b.top = Math.min(b.top, c.y);
      b.bottom = Math.max(b.bottom, c.y);
      const color = tile && AGENT_COLOR[tile.agent];
      HEX_DIRS.forEach(([dq, dr], i) => {
        const key = hexKey(q + dq, r + dr);
        const other = tiles.get(key);
        if (!other && key !== CAPITAL_KEY && !fogKeys.has(key)) {
          fogKeys.add(key);
          this.fog.push(hexCenter(q + dq, r + dr));
        }
        if (!color || (other && other.agent === tile.agent)) return;
        this.borders.push({ ...c, dir: i, color });
      });
    };
    visit(0, 0, null);
    for (const t of tiles.values()) {
      visit(t.q, t.r, t);
      const c = hexCenter(t.q, t.r);
      const key = hexKey(t.q, t.r);
      const bed = bedOf(t);
      // nobody lives in the buildings of a removed PC
      const sleeper = t.state === "settled" && t.pcId ? { id: t.agentId, x: c.x + bed.x, y: c.y + bed.top, phase: hashText(key) % 100 } : null;
      this.lands.push({ x: c.x, y: c.y, key, theme: t.agent, stage: stageOf(t), variant: variantOf(t.q, t.r), accent: accentOf(t.model), inhabited: !!t.pcId, sleeper });
    }
    this.lands.sort((p, q) => p.y - q.y || p.x - q.x);
    // room for the ring of unexplored hexes, and for the bars at the top and bottom of the screen
    this.bounds = { left: b.left - 112, right: b.right + 112, top: b.top - 116, bottom: b.bottom + 96 };
  }

  // ------------------------------------------------------------------ input

  private listen(): void {
    const at = (e: MouseEvent): Point => {
      const r = this.el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointerleave", "mousedown", "mousemove", "mouseup", "mouseleave", "wheel", "keydown"])
      this.el.addEventListener(type, () => this.wake(), { passive: true });
    if ("PointerEvent" in window) {
      this.el.addEventListener("pointerdown", (e) => {
        this.down(e.pointerId, at(e));
        this.el.setPointerCapture(e.pointerId);
      });
      this.el.addEventListener("pointermove", (e) => this.move(e.pointerId, at(e)));
      this.el.addEventListener("pointerup", (e) => this.up(e.pointerId, true));
      this.el.addEventListener("pointercancel", (e) => this.up(e.pointerId, false));
      this.el.addEventListener("pointerleave", () => (this.hover = null));
    } else {
      this.el.addEventListener("mousedown", (e) => this.down(1, at(e)));
      this.el.addEventListener("mousemove", (e) => this.move(1, at(e)));
      this.el.addEventListener("mouseup", () => this.up(1, true));
      this.el.addEventListener("mouseleave", () => {
        this.hover = null;
        this.up(1, false);
      });
    }
    this.el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const p = at(e);
        const lines = e.deltaMode === 1 ? 24 : 1;
        this.camera.zoomAt(p.x, p.y, Math.exp(-Math.max(-200, Math.min(200, e.deltaY * lines)) * 0.0016));
        this.dirty = true;
      },
      { passive: false },
    );
    this.el.addEventListener("keydown", (e) => {
      const pan: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
      if (pan[e.key]) this.camera.pan(...pan[e.key]);
      else if (e.key === "+" || e.key === "=") this.zoom(1.25);
      else if (e.key === "-") this.zoom(0.8);
      else if (e.key === "0") this.fitAll();
      else return;
      e.preventDefault();
      this.dirty = true;
    });
  }

  private down(id: number, p: Point): void {
    this.moved = this.pointers.size ? Infinity : 0; // a second finger means pinch, never a click
    this.pointers.set(id, p);
  }

  private move(id: number, p: Point): void {
    this.hover = p;
    const from = this.pointers.get(id);
    if (!from) return;
    this.pointers.set(id, p);
    if (this.pointers.size === 1) {
      this.moved += Math.abs(p.x - from.x) + Math.abs(p.y - from.y);
      if (this.moved <= CLICK_SLOP) return;
      this.camera.pan(p.x - from.x, p.y - from.y);
    } else {
      const other = [...this.pointers].find(([key]) => key !== id)![1];
      this.camera.pan((p.x - from.x) / 2, (p.y - from.y) / 2);
      this.camera.zoomAt((p.x + other.x) / 2, (p.y + other.y) / 2, Math.max(1, distance(p, other)) / Math.max(1, distance(from, other)));
    }
    this.dirty = true;
  }

  private up(id: number, click: boolean): void {
    const p = this.pointers.get(id);
    this.pointers.delete(id);
    if (click && p && this.moved <= CLICK_SLOP) this.click(p);
  }

  private click(p: Point): void {
    const w = this.camera.toWorld(p.x, p.y);
    const hit = this.saved
      ? undefined
      : [...this.units.values()]
          .filter((u) => !u.gone && !inside(u) && Math.abs(u.x - w.x) < 7 && w.y < u.y + 3 && w.y > u.y - 23)
          .sort((a, b) => b.y - a.y)[0];
    const hex = hexAt(w.x, w.y);
    const under = hexKey(hex.q, hex.r);
    const home = hit && this.homes.get(hit.agent.id);
    const key = home ? hexKey(home.q, home.r) : hit ? null : under === CAPITAL_KEY || this.shown.has(under) ? under : null;
    const owner = key ? this.shown.get(key)?.agentId : undefined;
    const unit = hit?.agent.id ?? (!this.saved && owner && this.store.agents.has(owner) ? owner : null);
    this.selectedUnit = unit;
    this.inspect(key);
    this.onSelect(unit);
  }

  // -------------------------------------------------------------- rendering

  private layout(): void {
    const w = Math.max(160, this.root.clientWidth);
    const h = Math.max(160, this.root.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.el.width = Math.round(w * this.dpr);
    this.el.height = Math.round(h * this.dpr);
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.camera.width = w;
    this.camera.height = h;
    this.camera.dpr = this.dpr;
    this.dirty = true;
    this.wake();
  }

  private frame(ts: number): void {
    try {
      this.step(ts);
    } finally {
      const next = (): number => requestAnimationFrame((n) => this.frame(n));
      if (!this.still) next();
      else
        this.rest = window.setTimeout(() => {
          this.rest = 0;
          next();
        }, REST_MS);
    }
  }

  /** Something may have changed: go back to full speed. */
  private wake(): void {
    this.still = false;
    if (!this.rest) return;
    clearTimeout(this.rest);
    this.rest = 0;
    requestAnimationFrame((ts) => this.frame(ts));
  }

  private step(ts: number): void {
    if (document.hidden) {
      this.last = ts;
      return;
    }
    if (ts - this.last < FRAME_MS - 1) return;
    const dt = Math.min(0.1, (ts - this.last) / 1000);
    const first = !this.last;
    this.last = ts;
    this.t += dt;
    for (const [id, u] of [...this.units]) {
      this.walk(u, dt);
      if (u.gone && inside(u)) this.units.delete(id);
    }
    if (this.camera.auto && this.camera.fit(this.bounds, first ? 1 : Math.min(1, dt * 5))) this.dirty = true;
    if (this.effects !== effectsOn()) {
      this.effects = effectsOn();
      this.dirty = true;
    }
    const repainted = this.dirty;
    if (repainted) this.paintLand();
    const drawn = this.draw(repainted);
    this.still = !drawn && !this.effects && ![...this.units.values()].some((u) => u.agent.status === "working" || u.x !== u.goalX || u.y !== u.goalY);
  }

  private walk(u: Unit, dt: number): void {
    const left = Math.hypot(u.goalX - u.x, u.goalY - u.y);
    if (!left) return;
    const step = u.speed * dt;
    if (step >= left) {
      u.x = u.goalX;
      u.y = u.goalY;
      u.facing = 1; // towards the building
      return;
    }
    u.facing = u.goalX >= u.x ? 1 : -1;
    u.x += ((u.goalX - u.x) / left) * step;
    u.y += ((u.goalY - u.y) / left) * step;
  }

  /** Lay the grid of art pixels over the screen. It is fixed to the world, so nothing shimmers while panning. */
  private align(): void {
    const { camera, dpr, el } = this;
    const d = detailOf(camera.zoom);
    const px = (camera.zoom * dpr) / d;
    const corner = camera.toWorld(0, 0);
    const [x, y] = [Math.floor(corner.x * d), Math.floor(corner.y * d)];
    this.grid = { d, px, x, y, w: Math.ceil(el.width / px) + 1, h: Math.ceil(el.height / px) + 1, dx: Math.round((corner.x * d - x) * px), dy: Math.round((corner.y * d - y) * px) };
    for (const c of [this.small, this.base]) grow(c, this.grid.w, this.grid.h);
  }

  /** Places drawings on `c`, each on a whole art pixel. */
  private pen(c: HTMLCanvasElement): Blit {
    const g = c.getContext("2d")!;
    const { d, x, y } = this.grid;
    return (s, u, v, alpha = 1) => {
      g.globalAlpha = alpha;
      g.drawImage(s.c, Math.round(u * d) + s.x - x, Math.round(v * d) + s.y - y);
      g.globalAlpha = 1;
    };
  }

  private paintLand(): void {
    this.dirty = false;
    this.align();
    const { d, w, h } = this.grid;
    this.base.getContext("2d")!.clearRect(0, 0, w, h);
    const blit = this.pen(this.base);

    const min = this.camera.toWorld(0, 0);
    const max = this.camera.toWorld(this.camera.width, this.camera.height);
    const visible = (p: Point): boolean =>
      p.x > min.x - BOX.right && p.x < max.x + BOX.left && p.y > min.y - BOX.bottom && p.y < max.y + BOX.top;
    const lands = this.lands.filter(visible);
    const moving = this.effects && this.camera.zoom >= MOTION_ZOOM && lands.length <= MOTION_MAX;
    this.moving = moving ? lands : [];

    for (const f of this.fog) if (visible(f)) blit(mist(d, Math.abs(Math.round(f.x + f.y)) % 3), f.x, f.y);
    for (const l of lands) blit(shallows(d), l.x, l.y);
    for (const l of lands) blit(foam(d), l.x, l.y);
    for (const l of lands) blit(ground(d, l.theme, l.variant), l.x, l.y);
    const borders = this.borders.filter(visible);
    for (const under of [true, false]) for (const b of borders) blit(border(d, b.color, b.dir, under), b.x, b.y);
    for (const l of lands) {
      blit(objects(d, l.theme, l.stage, l.variant), l.x, l.y);
      fixtures(d, l.theme, l.stage.level, l.accent, moving, blit, l.x, l.y);
    }
  }

  /** The time that drives things which only drift or bob. */
  private drift(phase = 0): number {
    return this.effects ? this.t + phase : STILL;
  }

  /**
   * Draws the frame unless it would look like the last one; returns whether it did.
   * `force`: the land or the camera changed, so it differs even if all that moves is where it was.
   */
  private draw(force: boolean): boolean {
    const { d, x, y } = this.grid;
    const plan: Plan = [];
    const blit: Blit = (s, u, v, alpha = 1) => void plan.push(s.c, Math.round(u * d) + s.x - x, Math.round(v * d) + s.y - y, Math.round(alpha * 16) / 16);

    // each place keeps its own time, so flags and smoke are not in lockstep
    for (const l of this.moving) motion(d, l.theme, l.stage.level, l.inhabited, l.accent, this.t + Math.abs(l.x * 0.37 + l.y * 0.71), blit, l.x, l.y);

    if (this.hover && !this.pointers.size) {
      const at = this.camera.toWorld(this.hover.x, this.hover.y);
      const hex = hexAt(at.x, at.y);
      const key = hexKey(hex.q, hex.r);
      if (key === CAPITAL_KEY || this.shown.has(key)) this.frameHex(blit, key, "#f4f6ea", 0.7);
    }
    if (this.selectedHex) this.frameHex(blit, this.selectedHex, "#ffe27a", 1);

    const units = this.saved ? [] : [...this.units.values()].sort((a, b) => a.y - b.y);
    if (!this.saved) this.drawSleepers(blit);
    for (const u of units) if (!inside(u)) this.drawWorker(blit, u);
    const names = this.names(units);
    const waves = this.effects ? Math.floor(this.t * 1.6) % SEA_FRAMES : 0;

    if (!force && waves === this.shownWaves && same(plan, this.shownPlan) && same(names, this.shownNames)) return false;
    this.shownWaves = waves;
    this.shownPlan = plan;
    this.shownNames = names;
    this.compose(waves, plan);
    this.present();
    this.drawNames(names);
    return true;
  }

  /** Sea, land and then everything in the plan, in art pixels. */
  private compose(waves: number, plan: Plan): void {
    const { x, y, w, h } = this.grid;
    const g = this.small.getContext("2d")!;
    // the sea pattern is fixed to the world too
    const [sx, sy] = [x, y].map((n) => ((n % SEA_TILE) + SEA_TILE) % SEA_TILE);
    g.setTransform(1, 0, 0, 1, -sx, -sy);
    g.fillStyle = this.seas[waves] ??= g.createPattern(sea(waves).c, "repeat")!;
    g.fillRect(sx, sy, w, h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.base, 0, 0, w, h, 0, 0, w, h);
    for (let i = 0; i < plan.length; i += 4) {
      g.globalAlpha = plan[i + 3] as number;
      g.drawImage(plan[i] as HTMLCanvasElement, plan[i + 1] as number, plan[i + 2] as number);
    }
    g.globalAlpha = 1;
  }

  private frameHex(blit: Blit, key: string, color: string, alpha: number): void {
    const [q, r] = key.split(",").map(Number);
    const c = hexCenter(q, r);
    blit(outline(this.grid.d, color), c.x, c.y, alpha);
  }

  /** Enlarge the view onto the screen. */
  private present(): void {
    const { g, small, large } = this;
    const { px, w, h, dx, dy } = this.grid;
    g.setTransform(1, 0, 0, 1, 0, 0);
    const near = Math.abs(px - Math.round(px)) < 0.01;
    if (near || px < 1 || px > 5) {
      g.imageSmoothingEnabled = px < 1 && !near;
      g.drawImage(small, 0, 0, w, h, -dx, -dy, w * px, h * px);
      return;
    }
    // A fractional factor would make some art pixels wider than others. Enlarging to the next whole factor and
    // smoothing the small step back keeps them even and nearly as sharp.
    const n = Math.ceil(px);
    grow(large, w * n, h * n);
    const lg = large.getContext("2d")!;
    lg.imageSmoothingEnabled = false;
    lg.drawImage(small, 0, 0, w, h, 0, 0, w * n, h * n);
    g.imageSmoothingEnabled = true;
    g.drawImage(large, 0, 0, w * n, h * n, -dx, -dy, w * px, h * px);
  }

  private drawSleepers(blit: Blit): void {
    const { camera } = this;
    const { d } = this.grid;
    if (camera.zoom < SLEEP_ZOOM) return;
    if ([...this.units.values()].some((u) => inside(u) && !this.homes.has(u.agent.id))) sleep(d, this.drift(), blit, CASTLE_SLEEP.x, CASTLE_SLEEP.y);
    const min = camera.toWorld(0, 0);
    const max = camera.toWorld(camera.width, camera.height);
    for (const { sleeper: s } of this.lands) {
      if (!s || s.x < min.x - 10 || s.x > max.x + 10 || s.y < min.y - 10 || s.y > max.y + 20) continue;
      const u = this.units.get(s.id);
      if (!u || inside(u)) sleep(d, this.drift(s.phase), blit, s.x, s.y); // not while it is still on its way
    }
  }

  private drawWorker(blit: Blit, u: Unit): void {
    const { d } = this.grid;
    const { agent } = u;
    const drift = this.drift(u.phase);
    const walking = u.x !== u.goalX || u.y !== u.goalY;
    const working = agent.status === "working" && !walking;
    const alpha = agent.status === "stale" ? 0.45 : 1;
    blit(shadow(d), u.x, u.y, alpha);
    if (agent.id === this.selectedUnit) blit(ring(d, "#ffe27a"), u.x, u.y);
    blit(unit(d, agent.agent, AGENT_COLOR[agent.agent], u.look, walking ? "walk" : working ? "work" : "idle", walking || working ? this.t + u.phase : drift, u.facing), u.x, u.y, alpha);
    if (working && d >= 0.5 && this.effects) {
      // chips and dust from the work
      for (let i = 0; i < 3; i++) {
        const k = (drift * 0.9 + i / 3) % 1;
        if (k < 0.8) blit(chip(d, i !== 1), u.x + 11 + i * 2 + k * 4, u.y - 2 - Math.sin(k * 3.6) * 9);
      }
    }
    if (agent.status === "waiting") blit(alert(d), u.x, u.y - 37 + Math.round(Math.sin(drift * 4)));
    else if (agent.status === "idle" && !walking) sleep(d, drift, blit, u.x + 5, u.y - 24);
  }

  /** The names to show, and where on screen. */
  private names(units: Unit[]): Plan {
    const { camera, dpr } = this;
    const plan: Plan = [];
    for (const u of units) {
      const { agent } = u;
      const busy = agent.status === "working" || agent.status === "waiting";
      const selected = agent.id === this.selectedUnit;
      if (!selected && !(busy && camera.zoom >= 0.9)) continue;
      const x = Math.round(((u.x - camera.x) * camera.zoom + camera.width / 2) * dpr);
      // below the feet and the selection ring
      const y = Math.round(((u.y + 5 - camera.y) * camera.zoom + camera.height / 2) * dpr);
      plan.push(agent.name || agent.project || agent.pc, x, y, selected);
    }
    return plan;
  }

  /** Names keep their size on screen, whatever the zoom. */
  private drawNames(plan: Plan): void {
    const { g, dpr } = this;
    g.font = `${11 * dpr}px ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace`;
    g.textAlign = "center";
    g.lineWidth = 3 * dpr;
    g.lineJoin = "round";
    g.imageSmoothingEnabled = false;
    const scale = Math.round(2 * dpr);
    for (let i = 0; i < plan.length; i += 4) {
      const [text, x, y, selected] = plan.slice(i, i + 4) as [string, number, number, boolean];
      if (PIXEL_TEXT.test(text)) {
        const s = textSprite(text, selected ? "#ffe27a" : "#fff8e6");
        g.drawImage(s, x - Math.round((s.width * scale) / 2), y + scale, s.width * scale, s.height * scale);
        continue;
      }
      g.strokeStyle = "rgba(20,22,28,0.85)";
      g.strokeText(text, x, y + 13 * dpr);
      g.fillStyle = "#fff8e6";
      g.fillText(text, x, y + 13 * dpr);
    }
  }
}
