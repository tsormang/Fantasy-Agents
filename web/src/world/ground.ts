// Pixel art of everything flat: sea, unexplored land, ground, borders and hex outlines.
import { rng } from "../game/pix";
import { CORNERS, DEPTH, type Theme, isField } from "./hex";
import { type Box, type Fill, type Ink, type Pix, type Pt, type Ramp, type Sprite, dither, ink, noise, ramp, shades, speck, sprite, tone } from "./pixel";

const TILE: Box = { left: 46, right: 46, top: 34, bottom: 44 };

export const SEA = "#1f4c55"; // also the page background in style.css
const SEA_INK = { deep: ink("#1b444e"), glint: ink("#2a616a"), spark: ink("#3b777d") };

const GRASS = ramp("#4c8042", "#61964a", "#79ad53", "#93c162", "#b2d57b");
const ACRE = ramp("#6d8436", "#82983c", "#98ac47", "#afbf58", "#cbd373");
const LOAM = ramp("#33232a", "#50372c", "#6f4e34", "#8c673f", "#a98451");
const TURF: Record<Theme, Ramp> = {
  forest: ramp("#2c5434", "#376539", "#457a3e", "#588e45", "#73a552"),
  farm: ACRE,
  hills: ramp("#5e5d4d", "#74725c", "#8a876d", "#a09c80", "#b9b597"),
  lake: ramp("#3c7a4c", "#4d9156", "#63a65f", "#80bb6c", "#a4d083"),
  snow: ramp("#9db4c6", "#bccfdb", "#d8e5ec", "#edf4f7", "#ffffff"),
  desert: ramp("#b38a4e", "#c99f5b", "#dcb66d", "#ebcb86", "#f7e0a6"),
  orchard: ramp("#5c8a35", "#739f3d", "#8bb34a", "#a5c65c", "#c3d97a"),
  marsh: ramp("#33483a", "#435a40", "#556d47", "#6c8151", "#899a62"),
  wheat: ACRE,
  vegetables: GRASS,
  flowers: GRASS,
  pumpkins: ACRE,
  pasture: ramp("#4f8f45", "#64a54e", "#7dba59", "#98cc69", "#b9de84"),
  castle: GRASS,
};
const SOIL: Record<Theme, Ramp> = {
  forest: ramp("#2b2027", "#44302b", "#5e4333", "#7a5a3e", "#97744d"),
  farm: LOAM,
  hills: ramp("#2c2a32", "#403c42", "#575154", "#706866", "#8c837c"),
  lake: ramp("#30252b", "#4c3a33", "#685140", "#846a4e", "#a18763"),
  snow: ramp("#3a4658", "#54657a", "#72869b", "#94a8ba", "#bccbd8"),
  desert: ramp("#6b4128", "#8c5835", "#ab7344", "#c79057", "#dfb074"),
  orchard: LOAM,
  marsh: ramp("#1f2024", "#30302e", "#444239", "#5a5746", "#737056"),
  wheat: LOAM,
  vegetables: LOAM,
  flowers: LOAM,
  pumpkins: LOAM,
  pasture: LOAM,
  castle: ramp("#30252b", "#4c3a33", "#685140", "#846a4e", "#a18763"),
};
const WHEAT = ramp("#7d5626", "#b98a33", "#dcb54a", "#f3d873");
const GREENS = ramp("#5b4028", "#4c7a35", "#6d9c40", "#9cc455");
const PLOUGH = ramp("#5e4028", "#7a5532", "#976d40", "#b08852");
const PETALS = ramp("#4a6b3a", "#b55c8c", "#e283ac", "#f7b4cd");
const LAVENDER = ramp("#4a5f3f", "#7657a8", "#9a7bd0", "#c4adec");
const VINES = ramp("#4a3826", "#3f6b30", "#588537", "#7fa648");
/** The two crops on a sub-agent's land; a pasture has none. */
const CROPS: Partial<Record<Theme, readonly [Ramp, Ramp]>> = { wheat: [WHEAT, WHEAT], vegetables: [GREENS, PLOUGH], flowers: [PETALS, LAVENDER], pumpkins: [VINES, VINES] };
const WATER = { deep: ink("#2c6f8e"), mid: ink("#3f8dab"), glint: ink("#8fd0de"), bog: ink("#3b5a52"), scum: ink("#7d9a55") };
const COBBLE = ramp("#7d7364", "#a39884", "#bfb59d", "#d8cfb8");
const STONE = { l: ink("#c4bfad"), m: ink("#928d7e"), d: ink("#5f5b55") };

/** How far below the upper edge of the cliff a point is. */
const drop = (u: number, v: number): number => v - (24 - Math.abs(u) / 3);

function cliff(p: Pix, theme: Theme, seed: number): void {
  const [, c1, c2, c3] = CORNERS;
  const wall =
    (light: number): Fill =>
    (x, y, u, v) => {
      const deep = drop(u, v);
      const row = Math.floor(deep * p.d);
      // turf hangs over the edge in uneven tufts
      if (row < (p.d < 0.5 ? 0 : 1) + Math.floor(speck(x, 0, seed) * 2.6 * p.d)) return TURF[theme][row ? 0 : 1];
      const stone = speck(x >> 1, y >> 1, seed + 5) > 0.93 ? 0.25 : 0;
      const layer = Math.floor(deep / 2.7) % 2 ? 0.1 : 0;
      return tone(SOIL[theme], light - (deep / DEPTH) * 0.38 + layer + stone + (noise(u, v * 2, 5, seed) - 0.5) * 0.35, x, y, 0.4);
    };
  p.poly(wall(0.78), c3, c2, [c2[0], c2[1] + DEPTH], [c3[0], c3[1] + DEPTH]);
  p.poly(wall(0.5), c2, c1, [c1[0], c1[1] + DEPTH], [c2[0], c2[1] + DEPTH]);
}

/** Two fields meeting at a path, with rows of crops that follow the edges of the hex. */
function field(p: Pix, theme: Theme, crops: readonly [Ramp, Ramp], seed: number): Fill {
  const period = p.d < 0.5 ? 8 : 6;
  return (x, y, u, v) => {
    if (Math.abs(u) < 1.5) return tone(TURF[theme], 0.55 + noise(u, v, 3, seed) * 0.4, x, y);
    const left = u < 0;
    const crop = crops[left ? 0 : 1];
    const k = v + (left ? u : -u) / 3 + 60;
    const row = Math.floor(k / period);
    const within = k / period - row; // 0 is the back of the ridge, 1 the furrow in front of it
    const along = Math.floor((u * p.d) / (p.d > 1 ? 3 : 2));
    const plant = speck(along, row, seed);
    if (within > 0.8) return crop[0];
    if (crop === PLOUGH) return tone(crop, 0.92 - within * 0.7 + (plant - 0.5) * 0.25, x, y, 0.3);
    // bushy tops: every plant ends at a slightly different height
    if (within < 0.16 && plant > 0.55) return tone(crop, 0.35, x, y, 0.3);
    return tone(crop, 1 - within * 0.75 + (plant - 0.5) * 0.45, x, y, 0.25);
  };
}

const wild =
  (theme: Theme, seed: number): Fill =>
  (x, y, u, v) =>
    tone(TURF[theme], 0.5 + (noise(u, v * 1.5, 13, seed) - 0.5) * 0.7 + (noise(u, v * 1.4, 4, seed + 1) - 0.5) * 0.35 - (u + v * 1.6) * 0.0032, x, y, 0.35);

/** Low dunes, combed by the wind. */
const dunes =
  (seed: number): Fill =>
  (x, y, u, v) =>
    tone(TURF.desert, 0.52 + Math.sin(v * 0.95 + u * 0.16 + noise(u, v, 11, seed) * 7) * 0.17 + (noise(u, v, 6, seed + 1) - 0.5) * 0.3 - (u + v * 1.6) * 0.0032, x, y, 0.35);

function pond(p: Pix, theme: Theme, cu: number, cv: number, ru: number, rv: number): void {
  const bog = theme === "marsh";
  p.oval(SOIL[theme][3], cu, cv, ru + 1.4, rv + 1.2);
  p.oval(
    (x, y, a, b) => {
      if (b < -0.62) return SOIL[theme][1]; // the far bank, seen from the front
      const wave = speck(x >> 2, y, 9);
      if (bog) return wave > 0.72 ? WATER.scum : WATER.bog;
      return wave > 0.92 ? WATER.glint : Math.hypot(a, b) < 0.66 && !dither(x, y, 0.2) ? WATER.deep : WATER.mid;
    },
    cu, cv, ru, rv,
  );
}

const TUFT = [["a"], ["a.b", ".a."], ["a...b.", ".a.ab.", ".ab.a.", "..aa.."]];
const FLOWER = [["f"], [".f.", "fyf", ".s."], [".ff.", "fyyf", ".ff.", "..s.", ".ss."]];
const PEBBLE = [["m"], ["lm.", "mdd"], [".llm..", "llmmd.", "mmmddd"]];
const MUSHROOM = [["r"], ["rr", "w."], [".rr.", "rwrr", ".ww.", ".ww."]];
const BLOOMS: Record<Theme, readonly string[]> = {
  forest: ["#f2eee2", "#c79bf0"],
  farm: ["#e4573f", "#f2eee2"],
  hills: ["#ecd374"],
  lake: ["#f2eee2", "#8fc4f0"],
  snow: [],
  desert: ["#e4573f"],
  orchard: ["#f2eee2", "#f39abb"],
  marsh: ["#c79bf0", "#d8e07a"],
  wheat: ["#e4573f"],
  vegetables: ["#f2eee2"],
  flowers: ["#f8d34c", "#e4573f", "#f2eee2"],
  pumpkins: ["#f8d34c"],
  pasture: ["#f2eee2", "#f8d34c"],
  castle: ["#f8d34c", "#f39abb", "#f2eee2"],
};

/** Small things on the ground, only at the detail levels where they are more than noise. */
function cover(p: Pix, theme: Theme, rand: () => number): void {
  if (p.d < 0.5) return;
  const size = p.d < 1 ? 0 : p.d < 2 ? 1 : 2;
  const spot = (): Pt => {
    const u = (rand() - 0.5) * 62;
    return [u, (rand() - 0.5) * 2 * (20 - Math.abs(u) / 3)];
  };
  const [turf, rocky] = [TURF[theme], theme === "hills" || theme === "desert"];
  const count = theme === "farm" || CROPS[theme] ? 5 : theme === "desert" ? 3 : theme === "snow" ? 6 : rocky ? 9 : 22;
  for (let i = 0; i < count; i++) p.stencil(TUFT[size], { a: turf[0], b: turf[1] }, ...spot());
  for (let i = 0; i < (rocky ? 13 : 3); i++) p.stencil(PEBBLE[size], STONE, ...spot());
  if (BLOOMS[theme].length) for (let i = 0; i < (rocky ? 2 : 6); i++) p.stencil(FLOWER[size], { f: ink(BLOOMS[theme][i % BLOOMS[theme].length]), y: ink("#fff0a8"), s: turf[0] }, ...spot());
  if (theme === "forest" || theme === "marsh") for (let i = 0; i < 3; i++) p.stencil(MUSHROOM[size], { r: ink("#d5503f"), w: ink("#f4e6cf") }, ...spot());
}

/** `young`: the field of a sub-agent whose crop is not up yet. */
export function ground(d: number, theme: Theme, variant: number, young = false): Sprite {
  return sprite(d, `ground:${theme}:${variant}:${young}`, TILE, (p) => {
    const seed = variant * 97 + theme.length * 13;
    cliff(p, theme, seed);
    const farmed = [WHEAT, GREENS, PLOUGH];
    const sown = CROPS[theme];
    const crops = theme === "farm" ? ([farmed[variant % 3], farmed[(variant + 1) % 3]] as const) : sown && young && isField(theme) ? ([PLOUGH, PLOUGH] as const) : sown;
    p.poly(crops ? field(p, theme, crops, seed) : theme === "desert" ? dunes(seed) : wild(theme, seed), ...CORNERS);
    if (theme === "lake") pond(p, theme, 13, 8, 17, 7);
    if (theme === "marsh") for (const [u, v, r] of [[-14, 14, 9], [22, 3, 8], [-22, 0, 6]]) pond(p, theme, u, v, r, r * 0.42);
    cover(p, theme, rng(variant * 977 + theme.length));
    if (theme === "castle") {
      // the square in front of the gate
      p.oval(COBBLE[0], 0, 13, 16, 7.5);
      p.oval((x, y) => (p.d >= 1 && ((y & 3) === 0 || ((x + ((y >> 2) & 1) * 3) % 5 === 0)) ? COBBLE[1] : COBBLE[2 + (speck(x >> 2, y >> 2) > 0.6 ? 1 : 0)]), 0, 13, 14.6, 6.3);
    }
    // light on the far edges and shade on the near ones, which also shows the grid
    const [c0, c1, c2, c3, c4, c5] = CORNERS;
    const inset = 1 / p.d;
    const rim: Fill = (x, y) => (dither(x, y, 0.7) ? TURF[theme][4] : 0);
    const dark: Fill = (x, y) => (dither(x, y, 0.7) ? TURF[theme][0] : 0);
    p.poly(rim, c4, c5, c0, [c0[0], c0[1] + inset], [c5[0], c5[1] + inset], [c4[0], c4[1] + inset]);
    p.poly(dark, c3, c2, c1, [c1[0], c1[1] - inset], [c2[0], c2[1] - inset], [c3[0], c3[1] - inset]);
  });
}

// ------------------------------------------------------------------- water

/** Side of the repeating sea pattern in art pixels. */
export const SEA_TILE = 64;

/** Open water, which keeps still. Waves are sized in art pixels, so the sea looks the same at every zoom. */
export function sea(): Sprite {
  return sprite(1, "sea", { left: 0, right: SEA_TILE, top: 0, bottom: SEA_TILE }, (p) => {
    p.rect(ink(SEA), 0, 0, SEA_TILE, SEA_TILE);
    const rand = rng(11);
    const wave = (x: number, y: number, n: number, color: Ink): void => {
      // an arc one pixel high, wrapped so the pattern has no seam
      for (let i = 0; i < n; i++) p.px((x + i) % SEA_TILE, (y + (i === 0 || i === n - 1 ? 1 : 0)) % SEA_TILE, color);
    };
    for (let i = 0; i < 34; i++) {
      const [x, y, n] = [Math.floor(rand() * SEA_TILE), Math.floor(rand() * SEA_TILE), 4 + Math.floor(rand() * 5)];
      const age = i % 4; // a wave swells, breaks and fades; every fourth is already gone
      if (i % 3 === 0) wave(x, y, n + 2, SEA_INK.deep);
      else if (age < 3) wave(x + (age === 2 ? 1 : 0), y, n - (age === 1 ? 0 : 2), age === 1 && i % 4 === 1 ? SEA_INK.spark : SEA_INK.glint);
    }
  });
}

const grown = (k: number, lower: number): Pt[] => CORNERS.map(([u, v]) => [u * k, v * k + lower] as const);

/** Opaque, so where the shallows of neighbours overlap they do not add up. */
export function shallows(d: number): Sprite {
  const [near, far] = [ink("#3b838a"), ink("#2c6770")];
  return sprite(d, "shallows", TILE, (p) => {
    p.poly((x, y) => (dither(x, y, 0.5) ? far : 0), ...grown(1.2, DEPTH));
    p.poly(far, ...grown(1.15, DEPTH));
    p.poly((x, y) => (dither(x, y, 0.5) ? near : 0), ...grown(1.13, DEPTH));
    p.poly(near, ...grown(1.09, DEPTH));
  });
}

export function foam(d: number): Sprite {
  return sprite(d, "foam", TILE, (p) => p.poly((x, y, u, v) => (noise(u, v, 3, 7) > 0.34 ? ink("#bfe6dc") : 0), ...grown(1.045, DEPTH)));
}

/** A hex nobody has claimed: mist over the water. */
export function mist(d: number, variant: number): Sprite {
  return sprite(d, `mist:${variant}`, TILE, (p) => {
    const [haze, edge] = [ink("#2d6068"), ink("#4d868a")];
    p.poly((x, y, u, v) => (dither(x, y, 0.12 + noise(u, v * 2, 12, variant) * 0.75) ? haze : 0), ...grown(0.93, 0));
    const ring = grown(0.93, 0);
    p.part(0, () => p.line(edge, 0.5, ...ring, ring[0]));
    if (d < 0.5) return;
    // dashes: water shows through every third step of the outline
    const gap = p.d < 1 ? 3 : 6;
    p.poly((x, y, u, v) => (Math.abs(Math.abs(u) / 3 + Math.abs(v) - 22.3) < 1.6 && Math.floor((x + 600) / gap) % 3 === 0 ? ink(SEA) : 0), ...grown(0.96, 0));
  });
}

// ----------------------------------------------------------------- borders

/** The border of a territory along edge `dir`. The dark underlay of every edge goes below all colours. */
export function border(d: number, color: string, dir: number, under: boolean): Sprite {
  return sprite(d, `border:${color}:${dir}:${under}`, TILE, (p) => {
    const [a, b] = [CORNERS[dir], CORNERS[(dir + 1) % 6]].map(([u, v]) => [u * 0.92, v * 0.92] as const);
    if (under) {
      if (d >= 0.5) p.part(ink("#1a1722"), () => p.line(ink("#1a1722"), 1.6, a, b));
      return;
    }
    const c = shades(color);
    p.line(c[2], d < 1 ? 1 / d : 1.6, a, b);
    if (d >= 1) p.line(c[3], 0.5, [a[0], a[1] - 0.5], [b[0], b[1] - 0.5]);
  });
}

/** Outline of a whole hex, for the one under the mouse and the selected one. */
export function outline(d: number, color: string): Sprite {
  return sprite(d, `outline:${color}`, TILE, (p) => {
    const ring = grown(0.98, 0);
    const draw = (): void => p.line(ink(color), d < 1 ? 1 / d : 1.5, ...ring, ring[0]);
    p.part(d < 0.5 ? 0 : ink("#1a1722"), draw);
  });
}
