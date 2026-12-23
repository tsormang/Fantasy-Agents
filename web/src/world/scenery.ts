// Pixel art of everything that stands on a hex, and the few parts of it that move.
import type { AgentKind, WorldTile } from "../../../shared/protocol";
import { levelOf } from "../../../shared/world";
import { rng } from "../game/pix";
import { BOX, type Stage, type Theme } from "./hex";
import { type Fill, type Ink, type Pix, type Pt, type Ramp, type Sprite, dither, ink, noise, ramp, shades, speck, sprite, tone } from "./pixel";

/** Puts a drawing on the map, its anchor at u,v in world units. */
export type Blit = (s: Sprite, u: number, v: number, alpha?: number) => void;

const LINE = ink("#231a27");
const LEAF_LINE = ink("#132c2b");
const ROCK_LINE = ink("#2b2830");
/** From far away an outline would be all there is to see. */
const edge = (p: Pix, color: Ink): Ink => (p.d < 0.5 ? 0 : color);

const PINE = ramp("#17403a", "#1f5540", "#2c6d45", "#43894d", "#6cab5c");
const OAK = ramp("#1f4d35", "#2f6a38", "#46873e", "#67a549", "#97c65f");
const WOOD = ramp("#3f2a24", "#5f4030", "#84593a", "#ab7b4b", "#cfa269");
const CUT = ramp("#9a6f42", "#c79a5f", "#e6c288");
const STONE = ramp("#403d45", "#5b5759", "#7b766f", "#9d978a", "#bfb9a7", "#dcd7c5");
const SNOW = ramp("#8fa6bd", "#b9cbd8", "#e2ecf0", "#ffffff");
const STRAW = ramp("#8f6426", "#c29236", "#e2ba50", "#f7dc80");
const IRON = ramp("#25262d", "#43464f", "#6b707a", "#a3a9b0");
const EARTH = ramp("#6b4a30", "#8d6a43", "#ab8757", "#c5a472");
const DARK = ink("#17131a");
const LIGHT = ink("#ffe08a");
const BRIGHT = ink("#fff6cf");

// ---------------------------------------------------------------- nature

function pine(p: Pix, x: number, y: number, h: number, seed: number): void {
  const { d } = p;
  p.shadow(x + 1.5, y, h * 0.32);
  p.part(d < 1 ? 0 : LEAF_LINE, () => {
    p.rect(WOOD[1], x - 1, y - h * 0.2, 2, h * 0.2);
    const [cx, base] = [Math.round(x * d), Math.round((y - h * 0.12) * d)];
    const rows = Math.max(3, Math.round(h * 0.88 * d));
    const tiers = d < 0.5 ? 1 : d < 1 ? 2 : h > 20 ? 4 : 3;
    for (let j = 0; j < rows; j++) {
      const k = ((j + 0.5) / rows) * tiers;
      const tier = Math.floor(k);
      const within = k - tier;
      const wide = h * (0.13 + (0.21 * (tier + 1)) / tiers) * d;
      const half = Math.max(0, Math.round(wide * (0.3 + 0.7 * within) - 0.4));
      const last = Math.floor(((j + 1.5) / rows) * tiers) > tier;
      for (let i = -half; i <= half; i++) {
        if (last && Math.abs(i) > 1 && speck(i, tier, seed) < 0.3) continue; // ragged tips of the branches
        const across = half ? i / half : 0;
        const t = 0.66 - across * 0.3 - (tier && within < 0.3 ? 0.24 : 0) - (last ? 0.12 : 0) + (speck(i, j, seed) - 0.5) * 0.34;
        p.px(cx + i, base - rows + j, tone(PINE, t, cx + i, j, 0.2));
      }
    }
  });
}

function oak(p: Pix, x: number, y: number, h: number, seed: number): void {
  p.shadow(x + 1.5, y, h * 0.36);
  p.part(p.d < 1 ? 0 : LEAF_LINE, () => {
    p.rect((_x, _y, u) => WOOD[u < x ? 2 : 1], x - 1.2, y - h * 0.4, 2.4, h * 0.4);
    if (p.d > 1) p.line(WOOD[1], 0.8, [x, y - h * 0.3], [x + h * 0.14, y - h * 0.45]);
    const clump = (cx: number, cy: number, r: number, light: number): void =>
      p.oval((px, py, a, b) => tone(OAK, light - a * 0.2 - b * 0.34 + (noise(px / p.d, py / p.d, 1.7, seed) - 0.5) * 0.55, px, py, 0.25), x + cx * h, y + cy * h, r * h, r * h * 0.9);
    clump(0.17, -0.46, 0.21, 0.36);
    clump(-0.2, -0.48, 0.2, 0.46);
    clump(0.12, -0.68, 0.24, 0.5);
    clump(-0.09, -0.7, 0.25, 0.6);
  });
}

function stump(p: Pix, x: number, y: number): void {
  p.part(p.d < 1 ? 0 : LINE, () => {
    p.rect((_x, _y, u) => WOOD[u < x ? 2 : 1], x - 2, y - 3, 4, 3);
    p.oval((_x, _y, a, b) => CUT[p.d > 1 && a * a + b * b < 0.3 ? 1 : 2], x, y - 3, 2, 1);
  });
}

function hill(p: Pix, x: number, y: number, w: number, h: number, snow: boolean, seed: number): void {
  const { d } = p;
  p.shadow(x + 4, y, w * 0.6);
  p.part(edge(p, ROCK_LINE), () => {
    const rows = Math.round(h * d);
    const [cx, top] = [Math.round((x - w * 0.05) * d), Math.round(y * d) - rows];
    for (let j = 0; j < rows; j++) {
      const k = (j + 0.5) / rows;
      const v = j / d;
      const half = (side: number): number => Math.round((Math.pow(k, 0.86) * w * 0.5 + (noise(v, side * 9, 3.2, seed) - 0.5) * w * 0.12 * Math.min(1, k * 4)) * d);
      const ridge = cx + Math.round((k * w * 0.1 + (noise(v, 40, 4.5, seed) - 0.5) * w * 0.24 * k) * d);
      const right = cx + half(2);
      for (let i = cx - half(1); i <= right; i++) {
        const lit = i < ridge;
        const u = i / d;
        // cracks run down the slope, away from the ridge
        const slab = noise(u + (lit ? v : -v) * 0.55, v * 0.35, 2.6, seed);
        const t = (lit ? 0.8 : 0.4) - k * 0.14 + (slab - 0.5) * 0.52 - (Math.abs(i - ridge) < 1 && !lit ? 0.12 : 0);
        const cap = snow && k < 0.36 + (noise(u, 3, 2.2, seed) - 0.5) * 0.3;
        const moss = k > 0.8 + noise(u, 7, 3, seed) * 0.26;
        p.px(i, top + j, cap ? tone(SNOW, lit ? 0.9 : 0.4, i, j, 0.3) : moss ? tone(OAK, lit ? 0.55 : 0.25, i, j, 0.5) : tone(STONE, t, i, j, 0.35));
      }
    }
  });
}

function rock(p: Pix, x: number, y: number, s: number, ore?: Ink): void {
  p.shadow(x + 0.5, y, s * 1.25);
  p.part(edge(p, ROCK_LINE), () => {
    p.poly((px, py, u) => tone(STONE, (u < x + s * 0.25 ? 0.78 : 0.4) + (speck(px, py) - 0.5) * 0.2, px, py, 0.3), [x - s, y], [x - s * 0.7, y - s * 0.8], [x, y - s * 1.2], [x + s * 0.7, y - s * 0.8], [x + s, y]);
    if (ore) for (const [a, b] of [[-0.4, 0.5], [0.1, 0.85], [0.35, 0.3]]) p.rect(ore, x + a * s, y - b * s, 0.9, 0.9);
  });
}

function hay(p: Pix, x: number, y: number): void {
  p.shadow(x, y, 5.4);
  p.part(edge(p, LINE), () =>
    p.poly((px, py, u, v) => tone(STRAW, 0.85 - (u - x + 5) * 0.06 - (v - y + 7) * 0.03 + (speck(px, py >> 1) - 0.5) * 0.35, px, py, 0.2), [x - 5, y], [x - 4.4, y - 4], [x - 2, y - 7], [x + 2, y - 7], [x + 4.4, y - 4], [x + 5, y]),
  );
}

function logs(p: Pix, x: number, y: number, rows: number): void {
  p.shadow(x + 4, y, rows * 3 + 4);
  p.part(edge(p, LINE), () => {
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < rows - r; i++) {
        const [lx, ly] = [x - (rows - r) * 2 + i * 4 + 2, y - 2 - r * 3];
        p.poly((px, py, u, v) => tone(WOOD, 0.85 - (v - ly + (u - lx) / 2 + 2) * 0.17, px, py, 0.2), [lx, ly - 2], [lx + 8, ly - 6], [lx + 8, ly - 2], [lx, ly + 2]);
        p.oval((_x, _y, a, b) => CUT[a * a + b * b < 0.2 ? 0 : 2], lx, ly, 2);
      }
  });
}

function fence(p: Pix, x: number, y: number, n: number): void {
  if (p.d < 0.5) return;
  for (const h of [1.6, 3.8]) p.line(WOOD[3], 0.6, [x, y - h], [x + n * 5, y - h + (n * 5) / 3]);
  for (let i = 0; i <= n; i++) {
    const [u, v] = [x + i * 5, y + (i * 5) / 3];
    p.rect(WOOD[1], u, v - 5, 1, 5);
    if (p.d >= 1) p.dot(WOOD[4], u, v - 5);
  }
}

// -------------------------------------------------------------- buildings

interface Style {
  build: "log" | "plaster" | "board" | "brick";
  wall: Ramp;
  roof: Ramp;
  door: Ramp;
}

const LOG: Style = { build: "log", wall: ramp("#4a3024", "#6e4932", "#946840", "#b98a55", "#d9b179"), roof: shades("#5e8a45"), door: WOOD };
const LODGE: Style = { ...LOG, roof: shades("#a34e38") };
const COTTAGE: Style = { build: "plaster", wall: ramp("#8a7159", "#b39a75", "#d8c59b", "#efe2bd", "#fdf6dc"), roof: shades("#bd5239"), door: WOOD };
const BARN: Style = { build: "board", wall: ramp("#5a1f27", "#7f2c2b", "#a83c31", "#c5523d", "#dd7a57"), roof: shades("#6d5550"), door: ramp("#b89c79", "#dccaa2", "#f6ebcd") };
const STONEWORK: Style = { build: "brick", wall: STONE, roof: shades("#4f6f8c"), door: WOOD };

interface Home {
  x: number;
  y: number;
  /** even, so the gable has a middle */
  w: number;
  h: number;
  style: Style;
  chimney?: boolean;
}

/** The house a worker lives in, per building level. Its door, window and chimney are derived from this. */
const HOMES: Record<AgentKind, readonly (Home | null)[]> = {
  claude: [
    { x: -10, y: 9, w: 12, h: 8, style: LOG },
    { x: -13, y: 9, w: 14, h: 10, style: LOG, chimney: true },
    { x: -17, y: 10, w: 16, h: 11, style: LODGE, chimney: true },
  ],
  codex: [
    { x: -10, y: 8, w: 12, h: 8, style: COTTAGE, chimney: true },
    { x: -13, y: 9, w: 16, h: 10, style: BARN },
    { x: -19, y: 10, w: 16, h: 10, style: BARN },
  ],
  // a first-level miner has no house yet and sleeps in the mine
  cursor: [null, { x: 5, y: 11, w: 12, h: 8, style: STONEWORK, chimney: true }, { x: 4, y: 17, w: 12, h: 9, style: STONEWORK, chimney: true }],
};
const MINE: Pt = [-4, 3];
const MILL: Pt = [12, 0];
const MILL_HUB: Pt = [MILL[0], MILL[1] - 25];

/** How far a house runs back; it rises half as much. */
const deep = (b: Home): number => 2 * Math.round(b.w * 0.36);
const gable = (b: Home): Pt => [b.x + b.w / 2, b.y - b.h - b.w / 2];
const chimneyTop = (b: Home): Pt => [gable(b)[0] + deep(b) * 0.6, gable(b)[1] - deep(b) * 0.3 - 5];
const sideWindow = (b: Home): Pt => [b.x + b.w + Math.round(deep(b) / 2), b.y - Math.round(deep(b) / 4 + b.h * 0.5)];

/** The door a finished worker goes in by, and the height its snoring rises from. */
export function bedOf(t: WorldTile): { x: number; y: number; top: number } {
  const home = HOMES[t.agent][levelOf(t.work) - 1];
  return home ? { x: home.x + home.w / 2, y: home.y, top: gable(home)[1] - deep(home) / 2 - 4 } : { x: MINE[0], y: MINE[1], top: MINE[1] - 17 };
}

/** Surface of a wall standing on the line from x0,y0 that rises by `slope`. */
function wall(p: Pix, style: Style, x0: number, y0: number, slope: number, light: number): Fill {
  const { d } = p;
  const course = d < 1 ? 2 : 3;
  return (x, y, u, v) => {
    const a = Math.floor((u - x0) * d);
    const b = Math.max(0, Math.floor((y0 - v - (u - x0) * slope) * d));
    const row = Math.floor(b / course);
    let t = light;
    if (style.build === "log") t += (b % course === 0 ? -0.26 : b % course === course - 1 ? 0.14 : 0) + (speck(a >> 2, row) - 0.5) * 0.18;
    else if (style.build === "board") t += (a % course === 0 ? -0.2 : 0.04) + (speck(Math.floor(a / course), b >> 3) - 0.5) * 0.14;
    else if (style.build === "plaster") t += (noise(u, v, 2.5) - 0.5) * 0.24;
    else {
      const brick = a + (row & 1) * 2;
      t += d >= 1 && (b % 3 === 0 || brick % 5 === 0) ? -0.2 : (speck(Math.floor(brick / 5), row) - 0.5) * 0.28;
    }
    return tone(style.wall, b === 0 ? t - 0.2 : t, x, y, 0.15);
  };
}

function window(p: Pix, u: number, v: number, frame: Ink): void {
  if (p.d < 1) return p.rect(LIGHT, u - 1, v - 1, 2, 2);
  p.rect(frame, u - 2, v - 2, 4, 4);
  p.rect((_x, _y, a, b) => (a + b < u + v ? BRIGHT : LIGHT), u - 1, v - 1, 2, 2);
  if (p.d > 1) {
    p.rect(frame, u - 2.5, v + 1.5, 5, 0.5);
    p.px(Math.round(u * p.d), Math.round(v * p.d), frame);
    p.px(Math.round(u * p.d) - 1, Math.round(v * p.d), frame);
  }
}

/** Gabled house seen from the front left corner. */
function house(p: Pix, b: Home): void {
  const { x, y, w, h, style } = b;
  const { d } = p;
  const [s, rise] = [deep(b), deep(b) / 2];
  const [gx, gy] = gable(b);
  p.shadow(x + w * 0.95, y - 0.5, w * 1.08);
  p.part(edge(p, LINE), () => {
    if (b.chimney) {
      const [cu, cv] = chimneyTop(b);
      p.part(d < 1 ? 0 : LINE, () => {
        p.rect((px, py, u) => tone(STONE, (u < cu ? 0.7 : 0.4) - (d >= 1 && py % 3 === 0 ? 0.15 : 0), px, py, 0.2), cu - 1.5, cv, 3, 9);
        p.rect(STONE[4], cu - 2, cv, 4, 1);
      });
    }
    p.poly(wall(p, style, x + w, y, 0.5, 0.36), [x + w, y], [x + w + s, y - rise], [x + w + s, y - rise - h], [x + w, y - h]);
    p.poly(wall(p, style, x, y, 0, 0.7), [x, y], [x + w, y], [x + w, y - h], [gx, gy], [x, y - h]);
    if (style.build === "plaster" && d >= 1) {
      // half-timbering
      for (const u of [x, x + w - 1]) p.rect(WOOD[1], u, y - h, 1, h);
      p.rect(WOOD[1], x, y - h, w, 1);
      p.rect(WOOD[1], gx - 0.5, gy + 1, 1, w / 2 - 1);
    }
    if (style === BARN && d >= 1) p.rect(style.door[1], x, y - h, w, 1);

    // shingles, in rows along the ridge
    const roof: Fill = (px, py, u, v) => {
      const [du, dv] = [u - gx, v - (gy - 1)];
      const along = (du - dv) / 1.5;
      const down = Math.floor((du - along) * d);
      const size = d < 1 ? 2 : 3;
      const row = Math.floor(down / size);
      const col = Math.floor(along * d + (row & 1) * 2);
      const gap = d >= 1 && (down % size === size - 1 || (col % 4 === 0 && down % size > 0));
      return tone(style.roof, down < 1 ? 0.84 : gap ? 0.26 : 0.52 + (speck(col >> 2, row, w) - 0.5) * 0.34, px, py, 0.12);
    };
    p.poly(roof, [gx, gy - 1], [gx + s, gy - 1 - rise], [x + w + s + 1, y - h - rise + 1], [x + w + 1, y - h + 1]);
    // the verge along the front gable
    const verge = d < 1 ? 1 / d : 1.2;
    p.line(style.roof[1], verge, [gx, gy - 1], [x + w, y - h]);
    p.line(style.roof[3], verge, [x - 1, y - h], [gx, gy - 1]);

    const [dw, dh] = [style === BARN ? 6 : 4, style === BARN ? 6.5 : 5.5];
    p.rect(LINE, gx - dw / 2 - (d > 1 ? 0.5 : 0), y - dh - (d > 1 ? 0.5 : 0), dw + (d > 1 ? 1 : 0), dh + (d > 1 ? 0.5 : 0));
    p.rect((px) => style.door[d >= 1 && Math.abs(px - Math.round(gx * d)) % 3 === 2 ? 0 : 1], gx - dw / 2 + (d < 1 ? 0 : 0.5), y - dh + (d < 1 ? 0 : 0.5), dw - (d < 1 ? 0 : 1), dh - (d < 1 ? 0 : 0.5));
    if (style === BARN && d >= 1) {
      p.line(BARN.wall[2], 0.5, [gx - 2.5, y - 1], [gx + 2, y - 5.5]);
      p.line(BARN.wall[2], 0.5, [gx + 2, y - 1], [gx - 2.5, y - 5.5]);
    } else if (d > 1) p.dot(LIGHT, gx + 1, y - 2.5);
    if (w > 12 && d >= 1) p.rect(style === BARN ? DARK : LIGHT, gx - 1, y - h - 2.5, 2, 2);
    window(p, ...sideWindow(b), style === BARN ? BARN.door[1] : WOOD[0]);
  });
}

function windmill(p: Pix): void {
  const [x, y] = MILL;
  p.shadow(x + 3, y, 10);
  p.part(edge(p, LINE), () => {
    const plaster: Fill = (px, py, u, v) => {
      const across = (u - x) / (6.5 - ((y - v) / 25) * 2.5);
      const stone = v > y - 5 - speck(px >> 1, 0) * 2;
      if (stone) return tone(STONE, 0.68 - across * 0.32 - (p.d >= 1 && py % 3 === 0 ? 0.14 : 0), px, py, 0.3);
      return tone(COTTAGE.wall, 0.74 - across * 0.34 + (noise(u, v, 2.5) - 0.5) * 0.2, px, py, 0.3);
    };
    p.poly(plaster, [x - 6.5, y], [x - 4, y - 25], [x + 4, y - 25], [x + 6.5, y]);
    p.poly((px, py, u, v) => tone(COTTAGE.roof, 0.66 - (u - x) * 0.07 - (p.d >= 1 && (Math.floor((v - y) * p.d) & 3) === 0 ? 0.2 : 0), px, py, 0.2), [x - 6, y - 24], [x - 4, y - 29], [x, y - 33], [x + 4, y - 29], [x + 6, y - 24]);
    p.rect(LINE, x - 2, y - 6, 4, 6);
    p.rect(WOOD[2], x - 1.5, y - 5.5, 3, 5.5);
    if (p.d >= 1) p.rect(LIGHT, x - 1, y - 14, 2, 2.5);
  });
}

const BLADE_FRAMES = 8;
function blades(d: number, frame: number): Sprite {
  const reach = 20;
  return sprite(d, `blades:${frame}`, { left: reach, right: reach, top: reach, bottom: reach }, (p) => {
    p.part(d < 1 ? 0 : LINE, () => {
      for (let i = 0; i < 4; i++) {
        const a = 0.35 + ((i + frame / BLADE_FRAMES) * Math.PI) / 2;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const at = (along: number, side: number): Pt => [c * along - s * side, s * along + c * side];
        const cloth: Fill = (px, py, u, v) => {
          const [along, side] = [u * c + v * s, v * c - u * s];
          const lattice = d >= 1 && (Math.floor(along * d) % 4 === 0 || side > 3.6);
          return lattice ? COTTAGE.wall[1] : COTTAGE.wall[side < 2 ? 4 : 3];
        };
        p.poly(cloth, at(4, 0), at(18, 0), at(18, 4.6), at(4, 4.6));
        p.line(WOOD[1], 1, [0, 0], at(18, 0));
      }
      p.oval(WOOD[3], 0, 0, 1.5);
    });
  });
}

function mineMouth(p: Pix): void {
  const [x, y] = MINE;
  p.part(edge(p, LINE), () => {
    p.poly((px, py, _u, v) => (v < y - 8 || dither(px, py, 0.2) ? DARK : ink("#262029")), [x - 6, y], [x - 6, y - 8], [x - 3, y - 12], [x + 3, y - 12], [x + 6, y - 8], [x + 6, y]);
    for (const u of [x - 7, x + 5]) p.rect((_x, _y, a) => WOOD[a < u + 1 ? 3 : 2], u, y - 11, 2, 11);
    p.rect((_x, _y, _u, v) => WOOD[v < y - 12 ? 4 : 2], x - 8, y - 13, 16, 2.5);
  });
  if (p.d >= 1) {
    // a lamp under the beam
    p.rect(LIGHT, x + 2, y - 10, 1.5, 2);
    p.dot(BRIGHT, x + 2, y - 9.5);
  }
  if (p.d < 0.5) return;
  for (let i = 0; i < 4; i++) p.line(WOOD[1], 0.8, [x - 3.5 - i * 1.1, y + 1.5 + i * 2.5], [x + 2.5 - i * 0.9, y + 1.5 + i * 2.5]);
  p.line(IRON[2], 0.5, [x - 2, y], [x - 6, y + 10]);
  p.line(IRON[2], 0.5, [x + 2, y], [x - 1.5, y + 10]);
}

function cart(p: Pix, x: number, y: number): void {
  p.shadow(x, y, 6);
  p.part(edge(p, LINE), () => {
    p.oval((px, py) => STRAW[2 + (speck(px, py) > 0.6 ? 1 : 0)], x, y - 7, 4, 2);
    p.poly((_x, _y, u, v) => IRON[v < y - 6 ? 3 : u < x ? 2 : 1], [x - 5, y - 7], [x + 5, y - 7], [x + 4, y - 2], [x - 4, y - 2]);
    for (const u of [x - 2.5, x + 2.5]) {
      p.oval(IRON[0], u, y - 1, 1.5);
      if (p.d > 1) p.dot(IRON[3], u, y - 1);
    }
  });
}

function headframe(p: Pix, x: number, y: number): void {
  p.shadow(x, y, 9);
  p.part(edge(p, LINE), () => {
    p.line(WOOD[1], 1.6, [x + 1, y - 27], [x + 14, y - 3]);
    p.line(WOOD[3], 1.6, [x - 7, y], [x - 1.5, y - 28]);
    p.line(WOOD[2], 1.6, [x + 7, y], [x + 1.5, y - 28]);
    for (const k of [0.28, 0.6]) p.line(WOOD[3], 1, [x - 7 + 5.5 * k, y - 28 * k], [x + 7 - 5.5 * k, y - 28 * k]);
    if (p.d >= 1) p.line(WOOD[2], 0.8, [x - 5.5, y - 8], [x + 3.7, y - 17]);
    p.oval((_x, _y, a, b) => (a * a + b * b > 0.42 ? IRON[a + b < 0 ? 3 : 1] : p.d >= 1 && Math.min(Math.abs(a), Math.abs(b)) < 0.16 ? IRON[2] : 0), x, y - 29, 4.5);
  });
}

function site(p: Pix, step: number): void {
  p.poly((px, py, u, v) => tone(EARTH, 0.55 + (noise(u, v * 1.6, 4, 3) - 0.5) * 0.9, px, py, 0.5), [-15, 5], [2, -4], [17, 4], [0, 14]);
  const stakes: Pt[] = [[-13, 5], [2, -3], [15, 4], [0, 12]];
  if (step === 0) {
    stakes.forEach(([u, v], i) => {
      const [nu, nv] = stakes[(i + 1) % 4];
      p.line(CUT[2], 0.5, [u, v - 4], [nu, nv - 4]);
    });
    for (const [u, v] of stakes) p.part(edge(p, LINE), () => p.rect(WOOD[3], u - 0.5, v - 6, 1.5, 6));
    return;
  }
  p.shadow(4, 8, 12);
  if (step === 2) {
    p.part(edge(p, LINE), () => {
      p.poly(wall(p, LOG, 4, 9, 0.5, 0.42), [4, 9], [14, 4], [14, -3], [4, 2]);
      p.poly(wall(p, LOG, -8, 9, 0, 0.78), [-8, 9], [4, 9], [4, 2], [-8, 2]);
    });
  }
  p.part(edge(p, LINE), () => {
    for (const [u, v] of [[-8, 9], [4, 9], [14, 4]]) p.rect((_x, _y, a) => WOOD[a < u + 0.5 ? 4 : 2], u - 0.5, v - 13, 1.6, 13);
    p.line(WOOD[3], 1.2, [-8, -4], [4, -4], [14, -9]);
    if (step === 2) p.line(WOOD[3], 1.2, [-8, -4], [-2, -10], [4, -4], [-2, -10], [8, -15], [14, -9]);
  });
}

/** Shown in front of a finished building while more work is done on it. */
function scaffold(p: Pix): void {
  p.part(edge(p, LINE), () => {
    for (const u of [-16, -6, 4]) p.rect((_x, _y, a) => WOOD[a < u + 0.5 ? 4 : 3], u, -12, 1.4, 26);
    for (const v of [4, -5]) p.rect((px, _y, _u, b) => (b < v + 0.6 ? CUT[2] : WOOD[(px >> 2) & 1 ? 3 : 2]), -18, v, 25, 1.6);
    p.line(WOOD[3], 0.8, [-15, 13], [-6, -4]);
    p.line(WOOD[3], 0.8, [-5, 13], [4, -4]);
  });
}

function castle(p: Pix): void {
  const { d } = p;
  const brick = (x: number, y: number, half: number, round: number): Fill => (px, py, u, v) => {
    const across = (u - x) / half;
    const row = Math.floor((y - v) * d / 3);
    const col = px + 200 + (row & 1) * 2;
    const joint = d >= 1 && (Math.floor((y - v) * d) % 3 === 0 || col % 5 === 0);
    return tone(STONE, 0.86 - (across + 0.35) * round + (joint ? -0.13 : (speck(Math.floor(col / 5), row, 2) - 0.5) * 0.14), px, py, 0.25);
  };
  const crenels = (x: number, y: number, w: number): void => {
    for (let i = 0; i < w; i += 4) p.rect(STONE[5], x + i, y - 2.5, Math.min(2.2, w - i), 2.5);
  };
  const tower = (x: number, y: number, w: number, h: number, roof: Ramp): void => {
    p.shadow(x + 3, y, w * 0.9);
    p.part(edge(p, LINE), () => {
      p.rect(brick(x, y, w / 2, 0.36), x - w / 2, y - h, w, h);
      p.rect(brick(x, y, w / 2 + 1, 0.3), x - w / 2 - 1, y - h, w + 2, 2.5);
      p.part(d < 1 ? 0 : LINE, () =>
        p.poly((px, py, u, v) => tone(roof, 0.66 - ((u - x) / w) * 0.62 - (d >= 1 && (Math.floor((v - y) * d) % 3 === 0) ? 0.16 : 0) + (speck(px >> 1, py) - 0.5) * 0.1, px, py, 0.25), [x - w / 2 - 2, y - h], [x, y - h - w * 1.15], [x + w / 2 + 2, y - h]),
      );
      p.rect(LINE, x - 1, y - h * 0.68, 2, 4.5);
      if (d >= 1) p.rect(LIGHT, x - 0.5, y - h * 0.68 + 1.5, 1, 2);
    });
  };
  const wallOf = (x: number, y: number, w: number, h: number): void =>
    p.part(edge(p, LINE), () => {
      p.rect(brick(0, y, w / 2, 0.12), x, y - h, w, h);
      crenels(x, y - h, w);
    });
  const [slate, red] = [shades("#3f7ba0"), shades("#bd4a3c")];
  tower(-17, -8, 9, 20, slate);
  tower(17, -8, 9, 20, slate);
  wallOf(-17, -6, 34, 10);
  tower(0, -5, 15, 33, red);
  p.part(edge(p, LINE), () => p.rect(WOOD[3], 0, -65, 1, 11));
  if (d >= 1) for (const u of [-5, 4]) p.rect(LIGHT, u, -27, 1.5, 2.5);
  p.shadow(4, 9, 26);
  wallOf(-22, 8, 44, 11);
  if (d >= 1)
    for (const u of [-13, 10]) {
      // banners beside the gate
      p.rect((_x, _y, a) => red[a < u + 1 ? 3 : 2], u, -2, 3, 6);
      p.dot(LIGHT, u + 1, 0.5);
    }
  p.part(edge(p, LINE), () => {
    p.poly((px, py, u, v) => (d >= 1 && (px % 3 === 0 || Math.floor((v + 60) * d) % 4 === 0) && v < 5 ? WOOD[1] : DARK), [-5, 8], [-5, 0], [-3, -3], [3, -3], [5, 0], [5, 8]);
  });
  tower(-22, 9, 10, 19, slate);
  tower(22, 9, 10, 19, slate);
}

/** Everything standing on a hex, without the parts that motion() animates. */
export function objects(d: number, theme: Theme, stage: Stage, variant: number): Sprite {
  const { level, site: step, busy } = stage;
  return sprite(d, `objects:${theme}:${variant}:${step}:${level}:${busy}`, BOX, (p) => {
    if (theme === "capital") return castle(p);
    const home = level ? HOMES[theme][level - 1] : null;
    const rand = rng(variant * 7919 + theme.length * 31);
    // back to front, so nearer things overlap farther ones
    const items: { y: number; draw: () => void }[] = [];
    const put = (y: number, draw: () => void): void => void items.push({ y, draw });

    if (theme === "claude") {
      const spots: Pt[] = [[-23, -9], [-12, -14], [1, -17], [13, -13], [24, -8], [-29, 1], [29, 2], [-24, 9], [25, 11], [13, 17], [-12, 18]];
      // the forest thins out as the camp grows
      const cleared = [spots.length, 9, 7, 5][level];
      spots.forEach(([x, y], i) => {
        const [tx, ty] = [x + (rand() - 0.5) * 4, y + (rand() - 0.5) * 3];
        const h = 18 + rand() * 7;
        const leafy = rand() < 0.3 + variant * 0.12;
        put(ty, () => (level && i >= cleared ? stump(p, tx, ty) : leafy ? oak(p, tx, ty, h, i) : pine(p, tx, ty, h, i)));
      });
      if (level === 3) put(-3, () => house(p, { x: 4, y: -3, w: 12, h: 8, style: LOG }));
      if (level) put(15, () => logs(p, 11, 15, level === 1 ? 2 : 3));
    } else if (theme === "codex") {
      put(-14, () => oak(p, -26, -7, 17, 1));
      if (variant !== 1) put(-15, () => oak(p, 21, -12, 16, 2));
      if (level === 3) put(MILL[1], () => windmill(p));
      if (level) {
        put(12, () => hay(p, 20, 11));
        put(16, () => fence(p, -27, 12, 2 + level));
      }
      if (level > 1) put(17, () => hay(p, 11, 17));
    } else {
      put(-9, () => hill(p, -13, -4, 36, 28 + variant * 3, variant === 2, 3 + variant));
      put(-8, () => hill(p, 15, -3, 32, 22 + variant * 2, false, 11 + variant));
      put(12, () => rock(p, -26, 10, 4.5));
      put(13, () => rock(p, 26, 9, 3.8, STRAW[2]));
      if (level) {
        put(1, () => mineMouth(p));
        put(14, () => cart(p, -10, 16));
      }
      if (level === 3) put(5, () => headframe(p, 13, 5));
    }
    if (home) put(home.y, () => house(p, home));
    if (step !== null) put(10, () => site(p, step));
    items.sort((a, b) => a.y - b.y);
    for (const item of items) item.draw();
    if (step === null && busy) scaffold(p);
  });
}

// ---------------------------------------------------------- moving details

const FLAG_FRAMES = 6;
/** Triangular cloth waving from a pole at its left edge. */
function flag(d: number, color: string, frame: number): Sprite {
  return sprite(d, `flag:${color}:${frame}`, { left: 2, right: 15, top: 4, bottom: 12 }, (p) => {
    const c = shades(color);
    const [w, h] = [Math.round(11 * d), Math.round(7.5 * d)];
    p.part(edge(p, LINE), () => {
      for (let i = 0; i < w; i++) {
        const k = i / w;
        const wave = (frame / FLAG_FRAMES) * Math.PI * 2 - (i / d) * 0.75;
        const top = Math.round((h / 2) * k + Math.sin(wave) * k * 1.7 * d);
        const rows = Math.max(1, Math.round(h * (1 - k)));
        const shade = i === 0 ? 1 : Math.cos(wave) > 0.35 ? 3 : Math.cos(wave) < -0.5 ? 1 : 2;
        for (let j = 0; j < rows; j++) p.px(i, top + j, c[shade]);
      }
    });
  });
}

const flagAt = (t: number): number => Math.floor(t * 7) % FLAG_FRAMES;
const CASTLE_FLAG: Pt = [1.5, -64.5];
const GOLD = "#f2c14e";

/** Foot of the pole beside a finished building; its flag has the colour of the model that worked there. */
const PENNANT: Pt = [27, 7];

const pole = (d: number): Sprite =>
  sprite(d, "pole", { left: 5, right: 6, top: 27, bottom: 4 }, (p) => {
    p.shadow(0.5, 0, 3);
    p.part(edge(p, LINE), () => {
      p.rect(WOOD[3], 0, -25, d < 1 ? 1 / d : 1, 25);
      if (d >= 1) p.rect(LIGHT, 0, -26, 1, 1);
    });
  });

/** The still parts that depend on the hex and not only on its kind. Around u,v, the centre of the hex. */
export function fixtures(d: number, theme: Theme, level: Stage["level"], accent: string | null, moving: boolean, blit: Blit, u: number, v: number): void {
  if (theme === "codex" && level === 3 && !moving) blit(blades(d, 0), u + MILL_HUB[0], v + MILL_HUB[1]);
  if (theme === "capital" && !moving) blit(flag(d, GOLD, 0), u + CASTLE_FLAG[0], v + CASTLE_FLAG[1]);
  if (!accent || !level) return;
  blit(pole(d), u + PENNANT[0], v + PENNANT[1]);
  if (!moving) blit(flag(d, accent, 0), u + PENNANT[0] + 1.5, v + PENNANT[1] - 25);
}

const PUFFS = 4;
const puff = (d: number, age: number): Sprite =>
  sprite(d, `puff:${age}`, { left: 6, right: 6, top: 6, bottom: 6 }, (p) => {
    const cloud = (u: number, v: number, r: number): void => p.oval((_x, _y, a, b) => ink(a + b < 0.2 ? "#f3f0ea" : "#c3c2c6"), u, v, r);
    // swells as it rises, then breaks up
    if (age < 2) return cloud(0, 0, 1.2 + age * 0.7);
    cloud(-0.6, 0.4, age < 3 ? 1.8 : 1);
    cloud(1.4, -0.8, age < 3 ? 1.4 : 0.5);
  });

/** Firelight around a window. */
const glow = (d: number): Sprite =>
  sprite(d, "glow", { left: 10, right: 10, top: 9, bottom: 9 }, (p) => {
    p.oval((x, y, a, b) => (dither(x, y, 1.05 - Math.hypot(a, b)) ? ink("#ffb648", 0.62) : 0), 0, 0, 7.5, 6.5);
    p.rect(BRIGHT, -1, -1, 2, 2);
  });

/** The few parts of a hex that move, placed every frame. `inhabited`: somebody lives in the house. */
export function motion(d: number, theme: Theme, level: Stage["level"], inhabited: boolean, accent: string | null, t: number, blit: Blit, u: number, v: number): void {
  if (theme === "capital") return blit(flag(d, GOLD, flagAt(t)), u + CASTLE_FLAG[0], v + CASTLE_FLAG[1]);
  if (!level) return;
  if (theme === "codex" && level === 3) blit(blades(d, Math.floor(t * 5) % BLADE_FRAMES), u + MILL_HUB[0], v + MILL_HUB[1]);
  const home = HOMES[theme][level - 1];
  if (home && inhabited) {
    const [wu, wv] = sideWindow(home);
    blit(glow(d), u + wu, v + wv, 0.72 + Math.round(Math.sin(t * 5.3) + Math.sin(t * 8.7)) * 0.12);
    if (home.chimney) {
      const [cu, cv] = chimneyTop(home);
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.22 + i / 3) % 1;
        blit(puff(d, Math.floor(k * PUFFS)), u + cu + k * k * 9 + Math.sin(k * 7 + i) * 0.8, v + cv - 1 - k * 17);
      }
    }
  }
  if (accent) blit(flag(d, accent, flagAt(t)), u + PENNANT[0] + 1.5, v + PENNANT[1] - 25);
}

const Z = [
  ["zzz", ".z.", "zzz"],
  ["zzzz", "..z.", ".z..", "zzzz"],
  ["zzzzz", "...z.", "..z..", ".z...", "zzzzz"],
];
const letter = (d: number, size: number): Sprite =>
  sprite(d, `z:${size}`, { left: 5, right: 5, top: 8, bottom: 4 }, (p) => p.part(LINE, () => p.stencil(Z[size], { z: ink("#f7f1ff") }, 0, 0)));

/** Two z's drifting up from u,v. */
export function sleep(d: number, t: number, blit: Blit, u: number, v: number): void {
  if (d < 0.5) return;
  const big = d > 1 ? 1 : 0;
  for (const offset of [0, 0.5]) {
    const k = (t * 0.28 + offset) % 1;
    blit(letter(d, big + (k > 0.5 && d >= 1 ? 1 : 0)), u + k * 5 + Math.sin(k * 6) * 0.6, v - k * 12, Math.min(1, Math.sin(k * Math.PI) * 1.6));
  }
}
