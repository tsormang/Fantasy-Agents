// A small pixel-art rasteriser. Shapes are given in world units and land on a grid of `d` art pixels per unit, with
// hard edges and palette colours only, so one drawing gives crisp art at every detail level.

/** A packed canvas pixel, 0xAABBGGRR. 0 is transparent. */
export type Ink = number;
/** Shades of one material, dark to light. */
export type Ramp = readonly Ink[];
export type Pt = readonly [number, number];
/** Colour by art pixel (x, y) and position (u, v): world units, or -1..1 inside an oval. */
export type Fill = Ink | ((x: number, y: number, u: number, v: number) => Ink);

/** A baked drawing; x,y is where its top left goes, in art pixels from the anchor. */
export interface Sprite {
  c: HTMLCanvasElement;
  x: number;
  y: number;
}

/** World units around the anchor that a drawing may cover. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const channels = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const pack = (r: number, g: number, b: number, a = 255): Ink => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;

export const ink = (hex: string, alpha = 1): Ink => pack(...channels(hex), Math.round(alpha * 255));
export const ramp = (...hex: string[]): Ramp => hex.map((h) => ink(h));

const made = new Map<string, Ramp>();
/** Five shades of a colour. Shadows lean to violet and lights to warm yellow, as in hand-made palettes. */
export function shades(hex: string): Ramp {
  let r = made.get(hex);
  if (!r) {
    const from = channels(hex);
    const mix = (to: string, k: number): Ink => {
      const c = channels(to);
      return pack(...(from.map((v, i) => Math.round(v + (c[i] - v) * k)) as [number, number, number]));
    };
    r = [mix("#1d1433", 0.62), mix("#2a1a48", 0.34), ink(hex), mix("#fff0b8", 0.28), mix("#fffbe8", 0.58)];
    made.set(hex, r);
  }
  return r;
}

// Ordered dithering, the classic way to blend two colours of a small palette.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);
const bayer = (x: number, y: number): number => BAYER[(y & 3) * 4 + (x & 3)];

/** The shade at `t` (0 dark, 1 light). `spread` is how wide the dithered band between two shades is. */
export function tone(r: Ramp, t: number, x: number, y: number, spread = 0.5): Ink {
  const i = Math.floor(t * r.length + bayer(x, y) * spread);
  return r[i < 0 ? 0 : i >= r.length ? r.length - 1 : i];
}

/** True for a share `k` of the pixels, in an even pattern. */
export const dither = (x: number, y: number, k: number): boolean => bayer(x, y) + 0.5 < k;

/** Repeatable random number for a grid cell. */
export function speck(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise with blobs about `size` units wide. */
export function noise(u: number, v: number, size: number, seed = 0): number {
  const [x, y] = [u / size, v / size];
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  const [sx, sy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const top = speck(x0, y0, seed) * (1 - sx) + speck(x0 + 1, y0, seed) * sx;
  const low = speck(x0, y0 + 1, seed) * (1 - sx) + speck(x0 + 1, y0 + 1, seed) * sx;
  return top * (1 - sy) + low * sy;
}

/** Keeps a pixel centre that lies exactly on an edge on the same side for both shapes sharing that edge. */
const EDGE = 1e-6;

export class Pix {
  private data: Uint32Array;
  /** empty layers, kept for the next part() */
  private spare: Uint32Array[] = [];
  /** art pixels between the top left corner and the anchor */
  private ox: number;
  private oy: number;
  private w: number;
  private h: number;
  /** what was painted since the innermost part() began */
  private x0 = Infinity;
  private y0 = Infinity;
  private x1 = -Infinity;
  private y1 = -Infinity;

  constructor(
    readonly d: number,
    box: Box,
  ) {
    this.ox = Math.ceil(box.left * d);
    this.oy = Math.ceil(box.top * d);
    this.w = this.ox + Math.ceil(box.right * d);
    this.h = this.oy + Math.ceil(box.bottom * d);
    this.data = new Uint32Array(this.w * this.h);
  }

  /** One art pixel, counted from the anchor. */
  px(x: number, y: number, color: Ink): void {
    const [i, j] = [x + this.ox, y + this.oy];
    if (!color || i < 0 || j < 0 || i >= this.w || j >= this.h) return;
    this.data[j * this.w + i] = color;
    if (i < this.x0) this.x0 = i;
    if (i > this.x1) this.x1 = i;
    if (j < this.y0) this.y0 = j;
    if (j > this.y1) this.y1 = j;
  }

  /** The art pixel at a position in world units. */
  dot(color: Ink, u: number, v: number): void {
    this.px(Math.round(u * this.d), Math.round(v * this.d), color);
  }

  poly(fill: Fill, ...pts: Pt[]): void {
    const { d } = this;
    const p = pts.map(([u, v]) => [Math.round(u * d), Math.round(v * d)] as const);
    const ys = p.map((q) => q[1]);
    for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
      const cy = y + 0.5;
      const cuts: number[] = [];
      p.forEach(([ax, ay], i) => {
        const [bx, by] = p[(i + 1) % p.length];
        if (ay <= cy !== by <= cy) cuts.push(ax + ((cy - ay) * (bx - ax)) / (by - ay));
      });
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const end = Math.ceil(cuts[i + 1] - 0.5 - EDGE);
        for (let x = Math.ceil(cuts[i] - 0.5 - EDGE); x < end; x++) this.px(x, y, typeof fill === "number" ? fill : fill(x, y, (x + 0.5) / d, cy / d));
      }
    }
  }

  /** Never thinner than one art pixel. Keeps its left and bottom edges when that rounds it up. */
  rect(fill: Fill, u: number, v: number, w: number, h: number): void {
    const { d } = this;
    const x0 = Math.round(u * d);
    const y1 = Math.round((v + h) * d);
    const x1 = x0 + Math.max(1, Math.round(w * d));
    for (let y = y1 - Math.max(1, Math.round(h * d)); y < y1; y++)
      for (let x = x0; x < x1; x++) this.px(x, y, typeof fill === "number" ? fill : fill(x, y, (x + 0.5) / d, (y + 0.5) / d));
  }

  oval(fill: Fill, cu: number, cv: number, ru: number, rv = ru): void {
    const { d } = this;
    const [rx, ry] = [Math.max(0.5, Math.round(ru * d * 2) / 2), Math.max(0.5, Math.round(rv * d * 2) / 2)];
    // whole radii are centred between pixels and half ones on a pixel, so the shape is symmetric
    const cx = Math.round(cu * d - (rx % 1)) + (rx % 1);
    const cy = Math.round(cv * d - (ry % 1)) + (ry % 1);
    for (let y = Math.floor(cy - ry); y < cy + ry; y++)
      for (let x = Math.floor(cx - rx); x < cx + rx; x++) {
        const [nx, ny] = [(x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry];
        if (nx * nx + ny * ny <= 1.04) this.px(x, y, typeof fill === "number" ? fill : fill(x, y, nx, ny));
      }
  }

  line(color: Ink, width: number, ...pts: Pt[]): void {
    const { d } = this;
    const n = Math.max(1, Math.round(width * d));
    const off = (n - 1) >> 1;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay, bx, by] = [pts[i][0] * d, pts[i][1] * d, pts[i + 1][0] * d, pts[i + 1][1] * d].map(Math.round);
      const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(ax + ((bx - ax) * s) / steps) - off;
        const y = Math.round(ay + ((by - ay) * s) / steps) - off;
        for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) this.px(x + k, y + j, color);
      }
    }
  }

  /** A hand-placed pattern: each character is one art pixel. u,v is the middle of its bottom row. */
  stencil(rows: readonly string[], colors: Record<string, Ink>, u: number, v: number): void {
    const x = Math.round(u * this.d) - (rows[0].length >> 1);
    const y = Math.round(v * this.d) - rows.length + 1;
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) this.px(x + i, y + j, colors[row[i]] ?? 0);
    });
  }

  /** Shade on the ground. Never covers anything drawn before it. */
  shadow(u: number, v: number, ru: number): void {
    const { d } = this;
    this.oval((x, y) => (this.data[(y + this.oy) * this.w + x + this.ox] ? 0 : SHADE), u, v, ru, Math.max(ru * 0.42, 0.5 / d));
  }

  /** Draws one object with an outline around its silhouette, on top of what is already there. 0 means no outline. */
  part(outline: Ink, draw: () => void): void {
    const { w, h, data, x0, y0, x1, y1 } = this;
    const layer = this.spare.pop() ?? new Uint32Array(w * h);
    this.data = layer;
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
    draw();
    this.data = data;
    const [l, t, r, b] = [this.x0, this.y0, this.x1, this.y1];
    [this.x0, this.y0, this.x1, this.y1] = [x0, y0, x1, y1];
    for (let j = Math.max(0, t - 1); j <= Math.min(h - 1, b + 1); j++)
      for (let i = Math.max(0, l - 1); i <= Math.min(w - 1, r + 1); i++) {
        const at = j * w + i;
        const edge = outline && ((i > 0 && layer[at - 1]) || (i < w - 1 && layer[at + 1]) || (j > 0 && layer[at - w]) || (j < h - 1 && layer[at + w]));
        const color = layer[at] || (edge ? outline : 0);
        if (color) this.px(i - this.ox, j - this.oy, color);
      }
    for (let j = t; j <= b; j++) layer.fill(0, j * w + l, j * w + r + 1);
    this.spare.push(layer);
  }

  /** Faces the other way. For boxes as wide to the left as to the right. */
  mirror(): void {
    for (let j = 0; j < this.h; j++) this.data.subarray(j * this.w, (j + 1) * this.w).reverse();
  }

  bake(): Sprite {
    const c = document.createElement("canvas");
    c.width = this.w;
    c.height = this.h;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(this.data.buffer as ArrayBuffer), this.w, this.h), 0, 0);
    return { c, x: -this.ox, y: -this.oy };
  }
}

const SHADE = ink("#14202c", 0.36);

const baked = new Map<string, Sprite>();

export function clearSprites(): void {
  baked.clear();
}

/** The drawing called `key` at `d` art pixels per unit, made on first use. */
export function sprite(d: number, key: string, box: Box, draw: (p: Pix) => void): Sprite {
  const id = `${d}|${key}`;
  let s = baked.get(id);
  if (!s) {
    const p = new Pix(d, box);
    draw(p);
    s = p.bake();
    if (baked.size > 1200) baked.clear();
    baked.set(id, s);
  }
  return s;
}
