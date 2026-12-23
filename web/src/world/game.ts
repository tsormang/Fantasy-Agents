// Canvas, input, camera and render loop of the /world map. Land is painted once into an offscreen layer and
// reused until the camera or the map changes; only the units are redrawn every frame.
import type { AgentState, WorldTile } from "../../../shared/protocol";
import { HEX_DIRS, hashText, hexKey } from "../../../shared/world";
import { observeSize } from "../resize";
import type { Store } from "../store";
import { type Bounds, Camera, hexAt, hexCenter } from "./camera";
import { CORNERS, DEPTH, SIZE, type Stage, type Theme, TILT, bedOf, drawGround, drawMotion, drawObjects, drawPennant, drawSleep, drawUnit, hexPath, roadPath, stageOf, variantOf } from "./draw";
import { effectsOn } from "./effects";
import { AGENT_COLOR, type Look, accentOf, lookOf } from "./looks";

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

/** Sprite area around a hex centre, in world units; tall enough for the castle flag. */
const BOX = { left: 46, right: 46, top: 76, bottom: 44 };
const SPRITE_SCALES = [0.35, 0.75, 1.5, 2.5, 4];
const FRAME_MS = 1000 / 30;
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

export class Game {
  readonly el: HTMLCanvasElement;
  onSelect: (id: string | null) => void = () => {};
  /** The inspected hex changed, or something on it did. */
  onInspect: (key: string | null) => void = () => {};
  /** A saved map was opened (true) or the live one is back (false). */
  onView: (saved: boolean) => void = () => {};

  private g: CanvasRenderingContext2D;
  private base = document.createElement("canvas");
  private camera = new Camera();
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
  /** half roads: from the middle of the hex at x,y to its edge `dir` */
  private roads: { x: number; y: number; dir: number }[] = [];
  private fog: Point[] = [];
  private borders = new Map<string, [number, number, number, number][]>();
  private bounds: Bounds = { left: -SIZE, right: SIZE, top: -SIZE, bottom: SIZE };
  private sprites = new Map<string, HTMLCanvasElement>();
  private spriteScale = 0;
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
    this.camera.zoomAt(this.camera.width / 2, this.camera.height / 2, factor);
    this.dirty = true;
  }

  fitAll(): void {
    this.camera.auto = true;
  }

  // ------------------------------------------------------------------ state

  private sync(): void {
    const { store } = this;
    if (!store.ready || !store.mapReady) return;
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

  /** One road from every hex to the capital, by the shortest way over claimed land. */
  private layRoads(tiles: Map<string, WorldTile>): { x: number; y: number; dir: number }[] {
    const roads: { x: number; y: number; dir: number }[] = [];
    const seen = new Set([CAPITAL_KEY]);
    const queue = [{ q: 0, r: 0 }];
    for (const from of queue) {
      HEX_DIRS.forEach(([dq, dr], dir) => {
        const to = { q: from.q + dq, r: from.r + dr };
        const key = hexKey(to.q, to.r);
        if (seen.has(key) || !tiles.has(key)) return;
        seen.add(key);
        queue.push(to);
        roads.push({ ...hexCenter(from.q, from.r), dir }, { ...hexCenter(to.q, to.r), dir: (dir + 3) % 6 });
      });
    }
    return roads;
  }

  /** Turn tiles into everything the land layer needs. */
  private rebuild(): void {
    const tiles = this.shown;
    this.dirty = true;
    this.lands = [{ x: 0, y: 0, key: CAPITAL_KEY, theme: "capital", stage: NO_STAGE, variant: 0, accent: null, inhabited: false, sleeper: null }];
    this.roads = this.layRoads(tiles);
    this.fog = [];
    this.borders = new Map();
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
        const [x1, y1] = CORNERS[i];
        const [x2, y2] = CORNERS[(i + 1) % 6];
        const list = this.borders.get(color) ?? [];
        list.push([c.x + x1 * 0.93, c.y + y1 * 0.93, c.x + x2 * 0.93, c.y + y2 * 0.93]);
        this.borders.set(color, list);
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
    this.bounds = { left: b.left - SIZE * 2.8, right: b.right + SIZE * 2.8, top: b.top - SIZE * 2.9, bottom: b.bottom + SIZE * 2.4 };
  }

  // ------------------------------------------------------------------ input

  private listen(): void {
    const at = (e: MouseEvent): Point => {
      const r = this.el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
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
    for (const c of [this.el, this.base]) {
      c.width = Math.round(w * this.dpr);
      c.height = Math.round(h * this.dpr);
    }
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.camera.width = w;
    this.camera.height = h;
    this.dirty = true;
  }

  private frame(ts: number): void {
    requestAnimationFrame((n) => this.frame(n));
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
    if (this.dirty) this.paintLand();
    this.draw();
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

  private worldTransform(g: CanvasRenderingContext2D): void {
    const { x, y, zoom, width, height } = this.camera;
    const k = this.dpr * zoom;
    g.setTransform(k, 0, 0, k, (width / 2 - x * zoom) * this.dpr, (height / 2 - y * zoom) * this.dpr);
  }

  private stamp(g: CanvasRenderingContext2D, key: string, x: number, y: number, draw: (g: CanvasRenderingContext2D) => void): void {
    const s = this.spriteScale;
    let c = this.sprites.get(key);
    if (!c) {
      c = document.createElement("canvas");
      c.width = Math.ceil((BOX.left + BOX.right) * s);
      c.height = Math.ceil((BOX.top + BOX.bottom) * s);
      const sg = c.getContext("2d")!;
      sg.setTransform(s, 0, 0, s, BOX.left * s, BOX.top * s);
      draw(sg);
      this.sprites.set(key, c);
    }
    g.drawImage(c, x - BOX.left, y - BOX.top, c.width / s, c.height / s);
  }

  private paintLand(): void {
    this.dirty = false;
    const g = this.base.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#1f4c55";
    g.fillRect(0, 0, this.base.width, this.base.height);
    this.worldTransform(g);

    const wanted = this.camera.zoom * this.dpr;
    const scale = SPRITE_SCALES.find((s) => s >= wanted) ?? SPRITE_SCALES[SPRITE_SCALES.length - 1];
    if (scale !== this.spriteScale) {
      this.spriteScale = scale;
      this.sprites.clear();
    }

    const min = this.camera.toWorld(0, 0);
    const max = this.camera.toWorld(this.camera.width, this.camera.height);
    const visible = (p: Point): boolean =>
      p.x > min.x - BOX.right && p.x < max.x + BOX.left && p.y > min.y - BOX.bottom && p.y < max.y + BOX.top;
    const lands = this.lands.filter(visible);
    const moving = this.effects && this.camera.zoom >= MOTION_ZOOM && lands.length <= MOTION_MAX;
    this.moving = moving ? lands : [];

    // unexplored land around the realm
    for (const f of this.fog) {
      if (!visible(f)) continue;
      hexPath(g, f.x, f.y, 0.94);
      g.fillStyle = "rgba(190,220,215,0.09)";
      g.fill();
      g.strokeStyle = "rgba(200,230,225,0.2)";
      g.lineWidth = 1;
      g.stroke();
    }
    // surf: one path, so overlapping hexes do not add up
    g.beginPath();
    for (const l of lands) {
      CORNERS.forEach(([cx, cy], i) => (i ? g.lineTo(l.x + cx * 1.13, l.y + DEPTH + cy * 1.13) : g.moveTo(l.x + cx * 1.13, l.y + DEPTH + cy * 1.13)));
      g.closePath();
    }
    g.fillStyle = "rgba(168,218,212,0.3)";
    g.fill();

    for (const l of lands) this.stamp(g, `g:${l.theme}:${l.variant}`, l.x, l.y, (sg) => drawGround(sg, l.theme, l.variant));

    g.lineCap = "round";
    for (const [width, alpha] of [[4.6, 0.45], [2.6, 1]]) {
      g.lineWidth = width;
      g.globalAlpha = alpha;
      this.borders.forEach((edges, color) => {
        g.strokeStyle = alpha < 1 ? "#14181c" : color;
        g.beginPath();
        for (const [x1, y1, x2, y2] of edges) {
          g.moveTo(x1, y1);
          g.lineTo(x2, y2);
        }
        g.stroke();
      });
    }
    g.globalAlpha = 1;

    // after the borders, so a road opens a gate in them
    g.beginPath();
    for (const r of this.roads) if (visible(r)) roadPath(g, r.x, r.y, r.dir);
    for (const [width, color] of [[5.4, "rgba(70,48,28,0.4)"], [3.6, "#d2b987"]] as const) {
      g.lineWidth = width;
      g.strokeStyle = color;
      g.stroke();
    }

    for (const l of lands) {
      const { site, level, busy } = l.stage;
      this.stamp(g, `o:${l.theme}:${l.variant}:${site}:${level}:${busy}:${moving}`, l.x, l.y, (sg) => drawObjects(sg, l.theme, l.stage, l.variant, moving));
      if (!l.accent || !level) continue;
      g.translate(l.x, l.y);
      drawPennant(g, l.accent, moving);
      g.translate(-l.x, -l.y);
    }
  }

  private drawMoving(): void {
    const { g } = this;
    for (const l of this.moving) {
      g.translate(l.x, l.y);
      // each place keeps its own time, so flags and smoke are not in lockstep
      drawMotion(g, l.theme, l.stage.level, l.inhabited, l.accent, this.t + Math.abs(l.x * 0.37 + l.y * 0.71));
      g.translate(-l.x, -l.y);
    }
  }

  private outline(key: string, color: string): void {
    const [q, r] = key.split(",").map(Number);
    const c = hexCenter(q, r);
    hexPath(this.g, c.x, c.y, 0.99);
    this.g.strokeStyle = color;
    this.g.lineWidth = 2.2;
    this.g.stroke();
  }

  private draw(): void {
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.base, 0, 0);
    this.worldTransform(g);
    this.drawMoving();

    if (this.hover && !this.pointers.size) {
      const w = this.camera.toWorld(this.hover.x, this.hover.y);
      const h = hexAt(w.x, w.y);
      const key = hexKey(h.q, h.r);
      if (key === CAPITAL_KEY || this.shown.has(key)) this.outline(key, "rgba(255,255,255,0.55)");
    }
    if (this.selectedHex) this.outline(this.selectedHex, "#ffe27a");
    if (this.saved) return;

    const units = [...this.units.values()].sort((a, b) => a.y - b.y);
    this.drawSleepers();
    for (const u of units) if (!inside(u)) this.drawWorker(u);
    this.drawLabels(units);
  }

  private drawSleepers(): void {
    const { camera } = this;
    if (camera.zoom < SLEEP_ZOOM) return;
    if ([...this.units.values()].some((u) => inside(u) && !this.homes.has(u.agent.id))) drawSleep(this.g, CASTLE_SLEEP.x, CASTLE_SLEEP.y, this.t);
    const min = camera.toWorld(0, 0);
    const max = camera.toWorld(camera.width, camera.height);
    for (const { sleeper: s } of this.lands) {
      if (!s || s.x < min.x - 10 || s.x > max.x + 10 || s.y < min.y - 10 || s.y > max.y + 20) continue;
      const u = this.units.get(s.id);
      if (!u || inside(u)) drawSleep(this.g, s.x, s.y, this.t + s.phase); // not while it is still on its way
    }
  }

  private drawWorker(u: Unit): void {
    const { g } = this;
    const { agent } = u;
    const t = this.t + u.phase;
    const walking = u.x !== u.goalX || u.y !== u.goalY;
    const working = agent.status === "working" && !walking;
    if (agent.status === "stale") g.globalAlpha = 0.45;
    if (agent.id === this.selectedUnit) {
      g.strokeStyle = "#ffe27a";
      g.lineWidth = 1.4;
      g.beginPath();
      g.ellipse(u.x, u.y, 8, 8 * TILT, 0, 0, Math.PI * 2);
      g.stroke();
    }
    drawUnit(g, u.x, u.y, agent.agent, AGENT_COLOR[agent.agent], u.look, { t, walking, working, resting: agent.status === "idle", facing: u.facing });
    if (working) {
      // chips and dust from the work
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.9 + i / 3) % 1;
        g.globalAlpha = 0.7 * (1 - k);
        g.fillStyle = "#f3e6c4";
        g.beginPath();
        g.arc(u.x + 11 + i * 2 + k * 4, u.y - 3 - k * 9, 1 + k, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    if (agent.status === "waiting") {
      const y = u.y - 31 + Math.sin(t * 4) * 1.2;
      g.fillStyle = "#1f1a20";
      g.beginPath();
      g.arc(u.x, y, 6.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#ffd34d";
      g.beginPath();
      g.arc(u.x, y, 5.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#1f1a20";
      g.fillRect(u.x - 0.9, y - 3.4, 1.8, 4.2);
      g.fillRect(u.x - 0.9, y + 1.6, 1.8, 1.8);
    } else if (agent.status === "idle" && !walking) drawSleep(g, u.x + 5, u.y - 19, t);
  }

  /** Names keep their size on screen, so they are drawn in CSS pixels. */
  private drawLabels(units: Unit[]): void {
    const { g, camera } = this;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.font = '11px ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace';
    g.textAlign = "center";
    g.lineWidth = 3;
    g.lineJoin = "round";
    for (const u of units) {
      const { agent } = u;
      const busy = agent.status === "working" || agent.status === "waiting";
      if (agent.id !== this.selectedUnit && !(busy && camera.zoom >= 0.9)) continue;
      const x = (u.x - camera.x) * camera.zoom + camera.width / 2;
      const y = (u.y - camera.y) * camera.zoom + camera.height / 2 + 14;
      const text = agent.name || agent.project || agent.pc;
      g.strokeStyle = "rgba(20,22,28,0.85)";
      g.strokeText(text, x, y);
      g.fillStyle = "#fff8e6";
      g.fillText(text, x, y);
    }
  }
}
