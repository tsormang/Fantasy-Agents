// All /world art is drawn in code. Local coordinates: 0,0 is the centre of a hex (or a unit's feet), y points down.
import type { AgentKind, WorldTile } from "../../../shared/protocol";
import { hashText, levelOf } from "../../../shared/world";
import type { Look } from "./looks";

type G = CanvasRenderingContext2D;
type Pt = readonly [number, number];

export const SIZE = 40;
/** Vertical squash of the ground plane. */
export const TILT = 0.62;
export const DEPTH = 9;

/** Corner i and i+1 span the edge towards HEX_DIRS[i]. */
export const CORNERS: readonly Pt[] = [-30, 30, 90, 150, 210, 270].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a) * SIZE, Math.sin(a) * SIZE * TILT] as const;
});

export const ROLE: Record<AgentKind, string> = { claude: "Woodcutter", codex: "Farmer", cursor: "Miner" };
export const LAND: Record<AgentKind, string> = { claude: "Forest", codex: "Farmland", cursor: "Hills" };
export const BUILDING: Record<AgentKind, readonly [string, string, string]> = {
  claude: ["Lumber camp", "Woodcutter's lodge", "Sawmill"],
  codex: ["Homestead", "Barn", "Windmill"],
  cursor: ["Mine", "Quarry", "Deep mine"],
};

export type Theme = AgentKind | "capital";
/** What stands on a hex: a site (0-2, first task under way), or building level 1-3, scaffolded while being extended. */
export interface Stage {
  site: number | null;
  level: 0 | 1 | 2 | 3;
  busy: boolean;
}

export function stageOf(t: WorldTile): Stage {
  const busy = t.state === "working";
  if (busy && !t.tasks) return { site: t.work < 3 ? 0 : t.work < 10 ? 1 : 2, level: 0, busy };
  return { site: null, level: levelOf(t.work), busy };
}

// ---------------------------------------------------------------- helpers

/** Small repeatable random sequence, so a hex always looks the same. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poly(g: G, fill: string, ...pts: Pt[]): void {
  g.fillStyle = fill;
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}

function line(g: G, color: string, width: number, ...pts: Pt[]): void {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

function disc(g: G, fill: string, x: number, y: number, rx: number, ry = rx): void {
  g.fillStyle = fill;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

const shadow = (g: G, x: number, y: number, rx: number): void => disc(g, "rgba(20,28,30,0.22)", x, y, rx, rx * 0.42);

export function hexPath(g: G, x = 0, y = 0, scale = 1): void {
  g.beginPath();
  CORNERS.forEach(([cx, cy], i) => (i ? g.lineTo(x + cx * scale, y + cy * scale) : g.moveTo(x + cx * scale, y + cy * scale)));
  g.closePath();
}

// ----------------------------------------------------------------- ground

const GROUND: Record<Theme, readonly [top: string, left: string, right: string]> = {
  claude: ["#5d9147", "#6b4f35", "#553e2a"],
  codex: ["#a9b04f", "#7a5a38", "#61472c"],
  cursor: ["#959477", "#6d6459", "#564f47"],
  capital: ["#86b45c", "#7d6a50", "#64543f"],
};

function tuft(g: G, x: number, y: number, color: string): void {
  line(g, color, 0.8, [x - 1.5, y - 2.2], [x, y], [x + 0.2, y - 3]);
  line(g, color, 0.8, [x, y], [x + 1.7, y - 2]);
}

function flower(g: G, x: number, y: number, color: string): void {
  line(g, "#4c7a37", 0.7, [x, y], [x, y - 2]);
  disc(g, color, x, y - 2.4, 1.1);
  disc(g, "#fff3c4", x, y - 2.4, 0.4);
}

function pebble(g: G, x: number, y: number, s: number): void {
  disc(g, "rgba(20,28,30,0.2)", x + 0.4, y + 0.3, s * 1.2, s * 0.6);
  disc(g, "#7d796d", x, y - s * 0.3, s, s * 0.65);
  disc(g, "#b3af9f", x - s * 0.25, y - s * 0.5, s * 0.55, s * 0.32);
}

const TUFT: Record<Theme, string> = { claude: "#3f7034", codex: "#7d8a35", cursor: "#7b7a4e", capital: "#5f9440" };
const FLOWERS: Record<Theme, readonly string[]> = {
  claude: ["#f4f0e4", "#c9a2ec"],
  codex: ["#e2553f", "#f4f0e4"],
  cursor: ["#e8d27a"],
  capital: ["#f6d04d", "#f29ab8", "#f4f0e4"],
};

/** Small things on the ground. Painted once per kind of hex, so they cost nothing while the map is watched. */
function groundCover(g: G, theme: Theme, rand: () => number): void {
  const spot = (): Pt => [(rand() - 0.5) * 60, (rand() - 0.5) * 36];
  const rocky = theme === "cursor";
  for (let i = 0; i < (rocky ? 6 : 13); i++) tuft(g, ...spot(), TUFT[theme]);
  for (let i = 0; i < (rocky ? 12 : 3); i++) pebble(g, ...spot(), 0.9 + rand() * 1.3);
  for (let i = 0; i < (rocky ? 2 : 7); i++) flower(g, ...spot(), FLOWERS[theme][i % FLOWERS[theme].length]);
}

/** Middle of the edge towards HEX_DIRS[i]. */
const edgeMiddle = (i: number): Pt => [(CORNERS[i][0] + CORNERS[(i + 1) % 6][0]) / 2, (CORNERS[i][1] + CORNERS[(i + 1) % 6][1]) / 2];
/** Where roads meet on a hex, just in front of its building. */
const ROAD_HUB = 13;

/** Adds the stretch of road from the middle of the hex at x,y to its edge `dir`. */
export function roadPath(g: G, x: number, y: number, dir: number): void {
  const [ex, ey] = edgeMiddle(dir);
  g.moveTo(x, y + ROAD_HUB);
  // crosses the edge at a right angle, so it joins the next hex's half without a kink
  g.quadraticCurveTo(x + ex * 0.6, y + ey * 0.6, x + ex, y + ey);
}

export function drawGround(g: G, theme: Theme, variant: number): void {
  const [top, left, right] = GROUND[theme];
  const [, c1, c2, c3] = CORNERS;
  poly(g, left, c3, c2, [c2[0], c2[1] + DEPTH], [c3[0], c3[1] + DEPTH]);
  poly(g, right, c2, c1, [c1[0], c1[1] + DEPTH], [c2[0], c2[1] + DEPTH]);
  // turf hanging over the cliff, and a layer in the soil
  const below = (d: number): Pt[] => [c3, c2, c1].map(([x, y]) => [x, y + d] as const);
  line(g, "rgba(0,0,0,0.16)", 1.2, ...below(DEPTH * 0.62));
  line(g, TUFT[theme], 2.6, ...below(0.6));
  g.save();
  hexPath(g);
  g.fillStyle = top;
  g.fill();
  g.clip();
  const rand = rng(variant * 977 + theme.length);
  if (theme === "codex") {
    // ploughed strips, two fields meeting at a path
    const crops = [["#d9bd54", "#c4a43f"], ["#8fae49", "#7a9a3b"], ["#b98d4f", "#a47a40"]];
    const [a, b] = [crops[variant % 3], crops[(variant + 1) % 3]];
    for (let i = -8; i < 8; i++) {
      poly(g, a[i & 1], [-40, i * 5], [-3, i * 5 - 9], [-3, i * 5 - 4], [-40, i * 5 + 5]);
      poly(g, b[i & 1], [2, i * 5 - 8], [40, i * 5 + 1], [40, i * 5 + 6], [2, i * 5 - 3]);
    }
    line(g, "#8f9a45", 3, [-1, -30], [-1, 30]);
  } else {
    const specks = theme === "cursor" ? ["#a6a58a", "#84826a"] : theme === "claude" ? ["#6ba254", "#4f7f3c"] : ["#97c46c", "#77a450"];
    for (let i = 0; i < 26; i++) disc(g, specks[i & 1], (rand() - 0.5) * 70, (rand() - 0.5) * 46, 1.5 + rand() * 3, 0.8 + rand() * 1.2);
  }
  groundCover(g, theme, rand);
  if (theme === "capital") {
    // the square every road starts from
    disc(g, "rgba(70,48,28,0.4)", 0, ROAD_HUB, 15, 7);
    disc(g, "#d2b987", 0, ROAD_HUB, 13.8, 6.1);
  }
  // light from the upper left
  const light = g.createLinearGradient(-26, -24, 26, 24);
  light.addColorStop(0, "rgba(255,246,206,0.2)");
  light.addColorStop(0.5, "rgba(255,246,206,0)");
  light.addColorStop(0.5, "rgba(18,30,52,0)");
  light.addColorStop(1, "rgba(18,30,52,0.2)");
  g.fillStyle = light;
  g.fillRect(-SIZE, -SIZE, SIZE * 2, SIZE * 2);
  g.restore();
  hexPath(g, 0, 0, 0.985);
  g.strokeStyle = "rgba(255,255,255,0.16)";
  g.lineWidth = 1;
  g.stroke();
}

// ---------------------------------------------------------------- scenery

function pine(g: G, x: number, y: number, h: number): void {
  shadow(g, x + 1, y, h * 0.3);
  g.fillStyle = "#5a3d26";
  g.fillRect(x - 1, y - h * 0.22, 2, h * 0.22);
  for (let i = 0; i < 3; i++) {
    const base = y - h * (0.16 + i * 0.24);
    const w = h * (0.32 - i * 0.075);
    const tip = base - h * 0.4;
    poly(g, "#2f6a3f", [x - w, base], [x, tip], [x + w, base]);
    poly(g, "#22532f", [x, base], [x, tip], [x + w, base]);
  }
}

function oak(g: G, x: number, y: number, h: number): void {
  shadow(g, x + 1, y, h * 0.34);
  g.fillStyle = "#65452b";
  g.fillRect(x - 1.2, y - h * 0.4, 2.4, h * 0.4);
  disc(g, "#34702f", x + h * 0.1, y - h * 0.55, h * 0.31, h * 0.28);
  disc(g, "#4a8c3d", x - h * 0.08, y - h * 0.64, h * 0.29, h * 0.27);
  disc(g, "#68a751", x - h * 0.13, y - h * 0.72, h * 0.15, h * 0.12);
}

function stump(g: G, x: number, y: number): void {
  g.fillStyle = "#6b4a2e";
  g.fillRect(x - 2.2, y - 3, 4.4, 3);
  disc(g, "#d3ab72", x, y - 3, 2.2, 1.1);
}

function logs(g: G, x: number, y: number, rows: number): void {
  shadow(g, x + 3, y, rows * 3.4 + 3);
  for (let r = 0; r < rows; r++)
    for (let i = 0; i < rows - r; i++) {
      const lx = x - (rows - r) * 2 + i * 4 + 2;
      const ly = y - 2 - r * 3.4;
      line(g, "#8a5f38", 3.6, [lx, ly], [lx + 8, ly - 3.4]);
      disc(g, "#dcb67e", lx, ly, 1.9);
      disc(g, "#a87b48", lx, ly, 0.8);
    }
}

function hay(g: G, x: number, y: number): void {
  shadow(g, x, y, 5);
  disc(g, "#c79a35", x, y - 3, 4.6, 3.6);
  disc(g, "#e3bf57", x - 0.8, y - 4, 3.4, 2.4);
}

function hill(g: G, x: number, y: number, w: number, h: number, snow: boolean): void {
  shadow(g, x + 3, y, w * 0.62);
  const peak: Pt = [x - w * 0.05, y - h];
  poly(g, "#8b8778", [x - w / 2, y], [x - w * 0.24, y - h * 0.62], peak, [x + w * 0.04, y]);
  poly(g, "#696459", peak, [x + w * 0.22, y - h * 0.55], [x + w / 2, y], [x + w * 0.04, y]);
  poly(g, "#9d998a", [x - w * 0.24, y - h * 0.62], peak, [x - w * 0.08, y - h * 0.5]);
  if (snow) poly(g, "#eef3f4", peak, [x - w * 0.15, y - h * 0.8], [x - w * 0.04, y - h * 0.74], [x + w * 0.03, y - h * 0.82], [x + w * 0.09, y - h * 0.79]);
}

function rock(g: G, x: number, y: number, s: number, ore?: string): void {
  shadow(g, x, y, s * 1.2);
  poly(g, "#8f8b80", [x - s, y], [x - s * 0.6, y - s * 0.9], [x + s * 0.2, y - s * 1.1], [x + s * 0.2, y]);
  poly(g, "#6b675e", [x + s * 0.2, y], [x + s * 0.2, y - s * 1.1], [x + s, y - s * 0.4], [x + s, y]);
  if (ore) disc(g, ore, x - s * 0.2, y - s * 0.55, s * 0.24);
}

function fence(g: G, x: number, y: number, n: number): void {
  for (let i = 0; i <= n; i++) line(g, "#7a5834", 1.3, [x + i * 5, y - i * 1.2], [x + i * 5, y - 5 - i * 1.2]);
  for (const h of [2, 4]) line(g, "#94703f", 0.9, [x, y - h], [x + n * 5, y - h - n * 1.2]);
}

// -------------------------------------------------------------- buildings

interface HouseStyle {
  wall: string;
  side: string;
  roof: string;
  door?: string;
}

const LOG: HouseStyle = { wall: "#b98a55", side: "#8b6238", roof: "#5e7d3f" };
const COTTAGE: HouseStyle = { wall: "#ead9b4", side: "#bda57a", roof: "#b5523b" };
const BARN: HouseStyle = { wall: "#b8483a", side: "#88322a", roof: "#5f4a42", door: "#f0e2c4" };
const STONE: HouseStyle = { wall: "#aaa595", side: "#7f7a6c", roof: "#4f6274" };

interface Home {
  x: number;
  y: number;
  w: number;
  h: number;
  style: HouseStyle;
  chimney?: boolean;
}

/** The house a worker lives in, per building level. Its door, window and chimney are derived from this. */
const HOMES: Record<AgentKind, readonly (Home | null)[]> = {
  claude: [
    { x: -9, y: 8, w: 10, h: 7, style: LOG },
    { x: -11, y: 8, w: 13, h: 9, style: LOG, chimney: true },
    { x: -15, y: 9, w: 16, h: 11, style: { ...LOG, roof: "#8c4a35" }, chimney: true },
  ],
  codex: [
    { x: -9, y: 7, w: 10, h: 7, style: COTTAGE, chimney: true },
    { x: -11, y: 8, w: 14, h: 10, style: BARN },
    { x: -17, y: 9, w: 14, h: 10, style: BARN },
  ],
  // a first-level miner has no house yet and sleeps in the mine
  cursor: [
    null,
    { x: 7, y: 10, w: 10, h: 7, style: STONE, chimney: true },
    { x: 5, y: 16, w: 11, h: 8, style: STONE, chimney: true },
  ],
};
const MINE: Pt = [-4, 2];
const MILL: Pt = [11, -1];

const roofTop = (b: Home): number => b.y - b.h - b.w * 0.55;

/** The door a finished worker goes in by, and the height its snoring rises from. */
export function bedOf(t: WorldTile): { x: number; y: number; top: number } {
  const home = HOMES[t.agent][levelOf(t.work) - 1];
  return home ? { x: home.x + home.w / 2, y: home.y, top: roofTop(home) - 3.7 } : { x: MINE[0], y: MINE[1], top: MINE[1] - 14 };
}

/** Gabled house: front wall from x,y (bottom left), receding up and to the right. */
function house(g: G, x: number, y: number, w: number, h: number, style: HouseStyle, chimney = false): void {
  const roofH = w * 0.55;
  const [ox, oy] = [w * 0.75, -w * 0.32];
  shadow(g, x + w * 0.9, y, w * 1.05);
  poly(g, style.side, [x + w, y], [x + w + ox, y + oy], [x + w + ox, y + oy - h], [x + w, y - h]);
  poly(g, style.wall, [x, y], [x + w, y], [x + w, y - h], [x + w / 2, y - h - roofH], [x, y - h]);
  if (chimney) {
    g.fillStyle = "#77685c";
    g.fillRect(x + w * 0.95, y - h - roofH - 1, 3, 7);
  }
  const over = 1.4;
  poly(g, style.roof, [x + w / 2, y - h - roofH - over], [x + w / 2 + ox, y - h - roofH + oy - over], [x + w + ox + over, y + oy - h + over], [x + w + over, y - h + over]);
  for (const k of [0.36, 0.7]) {
    // rows of shingles
    const [sx, sy] = [x + w / 2 + (w / 2 + over) * k, y - h - roofH - over + (roofH + over * 2) * k];
    line(g, "rgba(0,0,0,0.16)", 0.7, [sx, sy], [sx + ox, sy + oy]);
  }
  line(g, "rgba(255,255,255,0.3)", 1, [x - over, y - h + over], [x + w / 2, y - h - roofH - over], [x + w / 2 + ox, y - h - roofH + oy - over]);
  g.fillStyle = style.door ?? "#4d3524";
  g.fillRect(x + w * 0.34, y - h * 0.66, w * 0.32, h * 0.66);
  g.fillStyle = "#ffe29a";
  g.fillRect(x + w + ox * 0.4, y + oy * 0.4 - h * 0.7, 2.4, 2.6);
}

function windmill(g: G, x: number, y: number): void {
  shadow(g, x + 2, y, 10);
  poly(g, "#eadfc6", [x - 6, y], [x - 4, y - 24], [x, y - 24], [x, y]);
  poly(g, "#c2b390", [x, y], [x, y - 24], [x + 4, y - 24], [x + 6, y]);
  poly(g, "#a5482f", [x - 5.5, y - 23], [x, y - 32], [x + 5.5, y - 23]);
  g.fillStyle = "#4d3524";
  g.fillRect(x - 2, y - 6, 4, 6);
}

function millBlades(g: G, angle: number): void {
  const [x, y] = MILL;
  for (let i = 0; i < 4; i++) {
    const a = 0.5 + angle + (i * Math.PI) / 2;
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    const [hx, hy] = [x, y - 23];
    line(g, "#5f4630", 1.2, [hx, hy], [hx + dx * 17, hy + dy * 17]);
    poly(g, "#fbf5e6", [hx + dx * 4, hy + dy * 4], [hx + dx * 17, hy + dy * 17], [hx + dx * 17 - dy * 4, hy + dy * 17 + dx * 4], [hx + dx * 4 - dy * 4, hy + dy * 4 + dx * 4]);
  }
  disc(g, "#5f4630", x, y - 23, 1.6);
}

function mineMouth(g: G, x: number, y: number): void {
  poly(g, "#1f1b1c", [x - 6, y], [x - 5, y - 9], [x, y - 12], [x + 5, y - 9], [x + 6, y]);
  line(g, "#8d6338", 2.2, [x - 6, y + 0.5], [x - 5.6, y - 10], [x + 5.6, y - 10], [x + 6, y + 0.5]);
  line(g, "#5b5a58", 1, [x - 2, y], [x - 7, y + 10]);
  line(g, "#5b5a58", 1, [x + 2, y], [x - 2, y + 10]);
}

function cart(g: G, x: number, y: number): void {
  poly(g, "#5d6470", [x - 5, y - 6], [x + 5, y - 6], [x + 3.6, y - 1.5], [x - 3.6, y - 1.5]);
  disc(g, "#e8bf4a", x - 1.5, y - 6.5, 2.4, 1.6);
  disc(g, "#c99a2e", x + 1.8, y - 6.4, 2, 1.4);
  disc(g, "#2c2d31", x - 2.4, y - 1, 1.4);
  disc(g, "#2c2d31", x + 2.4, y - 1, 1.4);
}

function headframe(g: G, x: number, y: number): void {
  shadow(g, x, y, 9);
  line(g, "#77532f", 1.8, [x - 6, y], [x - 1.5, y - 27]);
  line(g, "#77532f", 1.8, [x + 6, y], [x + 1.5, y - 27]);
  for (const k of [0.25, 0.55]) line(g, "#94703f", 1.2, [x - 6 + 4.5 * k, y - 27 * k], [x + 6 - 4.5 * k, y - 27 * k]);
  line(g, "#77532f", 1.6, [x + 1, y - 26], [x + 13, y - 3]);
  g.strokeStyle = "#3d4048";
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(x, y - 28, 4, 0, Math.PI * 2);
  g.stroke();
}

function site(g: G, step: number): void {
  poly(g, "#a98d62", [-14, 5], [2, -3], [16, 4], [0, 13]);
  poly(g, "#927750", [-10, 5], [2, -0.5], [12, 4.5], [0, 10]);
  if (step === 0) {
    for (const [x, y] of [[-13, 5], [2, -2], [15, 4], [0, 12]] as Pt[]) line(g, "#6d4d2d", 1.6, [x, y], [x, y - 6]);
    line(g, "#efe3c0", 0.7, [-13, 0], [2, -7], [15, -1], [0, 7], [-13, 0]);
    return;
  }
  if (step === 2) {
    poly(g, "#c9a574", [-8, 9], [5, 9], [5, 1], [-8, 1]);
    poly(g, "#9d7c4f", [5, 9], [14, 5], [14, -3], [5, 1]);
  }
  for (const [x, y] of [[-8, 9], [5, 9], [14, 5]] as Pt[]) line(g, "#7d5932", 1.8, [x, y], [x, y - 13]);
  line(g, "#8f6a3e", 1.6, [-8, -4], [5, -4], [14, -8]);
  if (step === 2) line(g, "#8f6a3e", 1.6, [-8, -4], [-1.5, -11], [5, -4], [-1.5, -11], [7.5, -15], [14, -8]);
}

/** Shown in front of a finished building while more work is done on it. */
function scaffold(g: G): void {
  for (const x of [-14, -4, 6]) line(g, "#c19a5f", 1.4, [x, 13], [x, -10]);
  for (const y of [5, -3]) line(g, "#dcbd84", 1.6, [-16, y], [8, y]);
  line(g, "#c19a5f", 1, [-14, 13], [-4, -3]);
  line(g, "#c19a5f", 1, [-4, 13], [6, -3]);
}

function castle(g: G): void {
  const tower = (x: number, y: number, w: number, h: number, roof: string): void => {
    shadow(g, x + 2, y, w);
    poly(g, "#d3cdbd", [x - w / 2, y], [x, y], [x, y - h], [x - w / 2, y - h]);
    poly(g, "#a59f90", [x, y], [x + w / 2, y], [x + w / 2, y - h], [x, y - h]);
    poly(g, roof, [x - w / 2 - 1.5, y - h], [x, y - h - w * 1.05], [x + w / 2 + 1.5, y - h]);
    g.fillStyle = "#4b4a50";
    g.fillRect(x - 1, y - h * 0.7, 2, 4);
  };
  const wall = (x: number, y: number, w: number, h: number): void => {
    g.fillStyle = "#bdb6a6";
    g.fillRect(x, y - h, w, h);
    g.fillStyle = "#cfc9ba";
    for (let i = 0; i < w; i += 5) g.fillRect(x + i, y - h - 2.5, 3, 2.5);
  };
  tower(-17, -8, 9, 20, "#3c6f8f");
  tower(17, -8, 9, 20, "#3c6f8f");
  wall(-17, -6, 34, 10);
  tower(0, -5, 15, 34, "#b5483c");
  line(g, "#5b4631", 1, [0, -54], [0, -65]);
  wall(-22, 8, 44, 11);
  tower(-22, 9, 10, 19, "#3c6f8f");
  tower(22, 9, 10, 19, "#3c6f8f");
  poly(g, "#4a3424", [-5, 8], [-5, 1], [0, -3], [5, 1], [5, 8]);
}

/** Everything standing on a hex. With `moving`, the parts drawMotion animates are left out. */
export function drawObjects(g: G, theme: Theme, stage: Stage, variant: number, moving: boolean): void {
  g.lineJoin = "round";
  if (theme === "capital") {
    castle(g);
    if (!moving) castleFlag(g, 0);
    return;
  }
  const { level, site: step } = stage;
  const home = level ? HOMES[theme][level - 1] : null;
  const rand = rng(variant * 7919 + theme.length * 31);
  // back to front, so nearer things overlap farther ones
  const items: { y: number; draw: () => void }[] = [];
  const put = (y: number, draw: () => void): void => void items.push({ y, draw });

  if (theme === "claude") {
    const spots: Pt[] = [[-22, -9], [-11, -15], [1, -18], [12, -14], [23, -8], [-28, 1], [28, 2], [-22, 9], [24, 11], [13, 17], [-11, 17]];
    // the forest thins out as the camp grows
    const cleared = [spots.length, 9, 7, 5][level];
    spots.forEach(([x, y], i) => {
      const [tx, ty] = [x + (rand() - 0.5) * 4, y + (rand() - 0.5) * 3];
      const h = 17 + rand() * 7;
      const leafy = rand() < 0.3 + variant * 0.12;
      put(ty, () => (level && i >= cleared ? stump(g, tx, ty) : leafy ? oak(g, tx, ty, h) : pine(g, tx, ty, h)));
    });
    if (level === 3) put(-3, () => house(g, 3, -3, 11, 8, LOG));
    if (level) put(14, () => logs(g, 10, 14, level === 1 ? 2 : 3));
  } else if (theme === "codex") {
    put(-14, () => oak(g, -25, -8, 16));
    if (variant !== 1) put(-15, () => oak(g, 19, -13, 15));
    if (level === 3)
      put(MILL[1], () => {
        windmill(g, ...MILL);
        if (!moving) millBlades(g, 0);
      });
    if (level) {
      put(12, () => hay(g, 19, 10));
      put(16, () => fence(g, -24, 13, 2 + level));
    }
    if (level > 1) put(16, () => hay(g, 12, 16));
  } else {
    put(-9, () => hill(g, -13, -5, 34, 27 + variant * 3, variant === 2));
    put(-8, () => hill(g, 14, -4, 30, 21 + variant * 2, false));
    put(12, () => rock(g, -25, 10, 4.5));
    put(13, () => rock(g, 25, 9, 3.6, "#e2b84a"));
    if (level) {
      put(1, () => mineMouth(g, ...MINE));
      put(14, () => cart(g, -8, 14));
    }
    if (level === 3) put(5, () => headframe(g, 13, 4));
  }
  if (home) put(home.y, () => house(g, home.x, home.y, home.w, home.h, home.style, home.chimney));
  if (step !== null) put(10, () => site(g, step));
  items.sort((a, b) => a.y - b.y);
  for (const item of items) item.draw();
  if (step === null && stage.busy) scaffold(g);
}

/** Triangular cloth waving from a pole at its left edge. */
function cloth(g: G, color: string, x: number, y: number, w: number, h: number, t: number): void {
  const steps = 4;
  const upper: Pt[] = [];
  const lower: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const sway = Math.sin(t * 4.5 - i * 1.1) * k * 1.7;
    upper.push([x + w * k, y + (h / 2) * k + sway]);
    lower.unshift([x + w * k, y + h - (h / 2) * k + sway]);
  }
  g.lineJoin = "round";
  line(g, "#1f1a20", 1.8, ...upper, ...lower, upper[0]);
  poly(g, color, ...upper, ...lower);
}

const castleFlag = (g: G, t: number): void => cloth(g, "#f2c14e", 0.6, -64.5, 11, 6.5, t);

/** Foot of the pole beside a finished building; its flag has the colour of the model that worked there. */
const PENNANT: Pt = [26, 7];
const pennantCloth = (g: G, color: string, t: number): void => cloth(g, color, PENNANT[0] + 0.8, PENNANT[1] - 24, 11, 8.4, t);

/** Drawn around the centre of the hex. With `moving`, drawMotion adds the flag. */
export function drawPennant(g: G, color: string, moving: boolean): void {
  const [x, y] = PENNANT;
  shadow(g, x, y, 3);
  line(g, "#1f1a20", 2.2, [x, y], [x, y - 25]);
  line(g, "#c9a36a", 1.2, [x, y], [x, y - 25]);
  if (!moving) pennantCloth(g, color, 0);
}

/** The few parts of a hex that move, drawn every frame around its centre. `inhabited`: somebody lives in the house. */
export function drawMotion(g: G, theme: Theme, level: Stage["level"], inhabited: boolean, accent: string | null, t: number): void {
  if (theme === "capital") return castleFlag(g, t);
  if (!level) return;
  if (theme === "codex" && level === 3) millBlades(g, t * 0.7);
  const home = HOMES[theme][level - 1];
  if (home && inhabited) {
    // firelight in the side window
    const [wx, wy] = [home.x + home.w * 1.3 + 1.2, home.y - home.w * 0.128 - home.h * 0.7 + 1.3];
    const flicker = 0.75 + Math.sin(t * 5.3) * 0.13 + Math.sin(t * 8.7) * 0.12;
    g.globalAlpha = 0.2 * flicker;
    disc(g, "#ffc55c", wx, wy, 6.5, 5.5);
    g.globalAlpha = 0.38 * flicker;
    disc(g, "#ffd98a", wx, wy, 3.4, 3);
    if (home.chimney) {
      const [cx, cy] = [home.x + home.w * 0.95 + 1.5, roofTop(home) - 1.5];
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.22 + i / 3) % 1;
        g.globalAlpha = 0.55 * (1 - k) * Math.min(1, k * 8);
        disc(g, "#efece4", cx + k * k * 9 + Math.sin(k * 7 + i) * 0.8, cy - k * 17, 1.2 + k * 2.9);
      }
    }
    g.globalAlpha = 1;
  }
  if (accent) pennantCloth(g, accent, t);
}

/** Two z's drifting up from x,y. */
export function drawSleep(g: G, x: number, y: number, t: number): void {
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const offset of [0, 0.5]) {
    const k = (t * 0.28 + offset) % 1;
    const s = 2.2 + k * 1.8; // smaller ones blur into other letters at normal zoom
    const [zx, zy] = [x + k * 7 + Math.sin(k * 6) * 0.8, y - k * 16];
    const z: Pt[] = [[zx - s, zy - s], [zx + s, zy - s], [zx - s, zy + s], [zx + s, zy + s]];
    g.globalAlpha = Math.sin(k * Math.PI);
    line(g, "#1f1a20", 2.6, ...z);
    line(g, "#f7f1ff", 1.2, ...z);
  }
  g.globalAlpha = 1;
}

export const variantOf = (q: number, r: number): number => hashText(`${q},${r}`) % 3;

// ------------------------------------------------------------------ units

export interface Pose {
  /** seconds, drives every cycle */
  t: number;
  walking: boolean;
  working: boolean;
  resting: boolean;
  /** 1 faces right, -1 left */
  facing: 1 | -1;
}

const HAT: Record<AgentKind, string> = { claude: "#5a7f3a", codex: "#e0c063", cursor: "#e8a53a" };

/** A worker about 20 units tall: tunic in its agent type's colour, tool of its trade, outfit of its model. */
export function drawUnit(g: G, x: number, y: number, kind: AgentKind, color: string, look: Look, pose: Pose): void {
  const has = (gear: Look["gear"][number]): boolean => look.gear.includes(gear);
  const hat = look.accent ?? HAT[kind];
  const trim = look.accent ?? "#e9d7a8";
  g.save();
  shadow(g, x, y, 5.5 * look.scale);
  g.translate(x, y);
  g.scale(pose.facing * look.scale, look.scale);
  g.lineCap = "round";
  const step = pose.walking ? Math.sin(pose.t * 11) : 0;
  const bob = pose.walking ? Math.abs(step) * 1.2 : pose.resting ? Math.sin(pose.t * 1.6) * 0.3 : 0;
  line(g, "#3f322b", 2.4, [-1.6, -6], [-1.6 - step * 2.4, -0.6]);
  line(g, "#3f322b", 2.4, [1.6, -6], [1.6 + step * 2.4, -0.6]);
  g.translate(0, -bob);
  if (has("cape")) {
    const sway = pose.walking ? 1.6 + step * 0.6 : 0;
    poly(g, "#1f1a20", [-1, -13.2], [-8.2 - sway, -2.6], [1, -2.6]);
    poly(g, hat, [-1.4, -12.4], [-7 - sway, -3.4], [0.4, -3.4]);
  }
  // tunic, with a dark outline so units stand out from the terrain
  poly(g, "#1f1a20", [-4.6, -4], [-3.6, -13], [3.6, -13], [4.6, -4]);
  poly(g, color, [-3.8, -4.8], [-3, -12.3], [3, -12.3], [3.8, -4.8]);
  g.fillStyle = trim;
  g.fillRect(-3.4, -7.6, 6.8, 1.4);
  disc(g, "#1f1a20", 0, -15.4, 3.9);
  disc(g, look.hair, 0, -15.4, 3.2);
  disc(g, look.skin, 0.7, -15.1, 2.6);
  disc(g, "#1f1a20", 1.8, -15.2, 0.6);
  if (has("beard")) poly(g, look.hair, [-1.8, -14.2], [3.3, -14.2], [2.4, -11.2], [0.8, -9.6], [-1, -11.4]);
  if (has("scarf")) line(g, trim, 1.9, [-5.6, -9], [-3, -12.2], [2.8, -12.2]);
  if (has("goggles")) {
    line(g, "#2a2730", 1, [-3, -15.8], [2, -15.6]);
    disc(g, "#2a2730", 1.8, -15.4, 1.8);
    disc(g, "#a9ecff", 2, -15.5, 1.1);
  }
  // headgear: a crown for the grandest models, otherwise the hat of the trade in the model's colour
  if (has("crown")) {
    poly(g, "#1f1a20", [-4.2, -16.2], [-4.6, -21.8], [-1.9, -20], [0, -23], [1.9, -20], [4.6, -21.8], [4.2, -16.2]);
    poly(g, hat, [-3.4, -17], [-3.7, -20.2], [-1.7, -18.9], [0, -21.4], [1.7, -18.9], [3.7, -20.2], [3.4, -17]);
  } else if (kind === "codex") {
    disc(g, hat, 0, -17.4, 5.6, 1.5);
    disc(g, hat, 0, -18.4, 2.9, 1.8);
  } else if (kind === "cursor") {
    poly(g, hat, [-3.6, -16.4], [-3, -19.2], [0, -20.2], [3, -19.2], [4.4, -16.4]);
    disc(g, "#fff6c8", 2.4, -17.9, 1.1);
  } else {
    poly(g, hat, [-3.7, -16.2], [-2.6, -19.4], [4, -20.4], [3.7, -16.2]);
    if (!has("plume")) line(g, "#d8483c", 1, [-2.6, -17.6], [-5.6, -20.6]);
  }
  if (has("plume")) {
    line(g, "#1f1a20", 2.6, [-2, -18.6], [-4.4, -22], [-7.4, -22.6]);
    line(g, "#fdf8ea", 1.4, [-2, -18.6], [-4.4, -22], [-7.4, -22.6]);
  }
  // tool: swung while working, shouldered otherwise
  g.translate(2.6, -10);
  g.rotate(pose.working ? -0.9 + Math.pow((Math.sin(pose.t * 6) + 1) / 2, 2) * 1.8 : -0.5);
  line(g, color, 2.2, [0, 0], [3, 1.4]);
  g.translate(3, 1.4);
  line(g, "#7a5530", 1.3, [0, 3], [0, -9]);
  if (kind === "claude") poly(g, "#dfe5ea", [-0.6, -9.4], [4.2, -10.6], [4.6, -5.6], [-0.6, -6.4]);
  else if (kind === "codex") line(g, "#c9d0d6", 1.6, [-0.4, -9], [4.4, -8.4], [4.6, -6.4]);
  else line(g, "#c9d0d6", 1.6, [-4.4, -6.8], [0, -9.4], [4.6, -6.8]);
  g.restore();
}
