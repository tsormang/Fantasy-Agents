// Pixel art of war: the castle of each AI program, the walls and towers where rivals meet, and what flies between them.
import type { AgentKind } from "../../../shared/protocol";
import { BOX, CORNERS } from "./hex";
import { AGENT_COLOR } from "./looks";
import { type Pix, type Pt, type Ramp, type Sprite, ink, shades, sprite, tone } from "./pixel";
import { type Blit, DARK, LIGHT, LINE, STONE, WOOD, crenels, edge, flag, flagAt, masonry, turret } from "./scenery";

// ---------------------------------------------------------------- castles

const SLATE = "#3f7ba0";
/** The capital of maps from before each program had its own castle. */
const OLD = { roof: "#bd4a3c", flag: "#f2c14e" };

/** Foot of the cloth on the castle's flagpole. */
const POLE: Record<AgentKind, Pt> = { claude: [1.5, -64.5], codex: [10.5, -55.5], cursor: [1.5, -53.5] };
const poleOf = (kind: AgentKind | null): Pt => POLE[kind ?? "claude"];

function drawCastle(p: Pix, kind: AgentKind | null): void {
  const { d } = p;
  const side = shades(SLATE);
  const main = shades(kind ? AGENT_COLOR[kind] : OLD.roof);
  const wallOf = (x: number, y: number, w: number, h: number): void =>
    p.part(edge(p, LINE), () => {
      p.rect(masonry(p, STONE, 0, y, w / 2, 0.12), x, y - h, w, h);
      crenels(p, STONE, x, y - h, w);
    });
  const pole = (): void => {
    const [x, y] = poleOf(kind);
    p.part(edge(p, LINE), () => p.rect(WOOD[3], x - 1.5, y - 0.5, 1, 11));
  };
  // the keep tells the castles apart from afar: one spire, two spires, or a square battlement
  if (kind === "codex") {
    turret(p, 0, -14, 12, 20, STONE, side);
    wallOf(-17, -6, 34, 12);
    pole();
    for (const x of [-9, 9]) turret(p, x, -4, 12, 27, STONE, main);
  } else if (kind === "cursor") {
    for (const x of [-18, 18]) turret(p, x, -8, 9, 22, STONE, main);
    wallOf(-18, -6, 36, 10);
    pole();
    p.shadow(3, -5, 16);
    wallOf(-13, -5, 26, 34);
    if (d >= 1) {
      p.rect(main[1], -4, -35, 8, 12);
      p.rect(main[2], -3, -35, 6, 11);
      p.rect(LIGHT, -1, -31, 2, 3);
    }
  } else {
    for (const x of [-17, 17]) turret(p, x, -8, 9, 20, STONE, side);
    wallOf(-17, -6, 34, 10);
    turret(p, 0, -5, 15, 33, STONE, main);
    pole();
  }
  if (d >= 1) for (const u of [-5, 4]) p.rect(LIGHT, u, -22, 1.5, 2.5);
  p.shadow(4, 9, 26);
  wallOf(-22, 8, 44, 11);
  if (d >= 1)
    for (const u of [-13, 10]) {
      // banners beside the gate
      p.rect((_x, _y, a) => main[a < u + 1 ? 3 : 2], u, -2, 3, 6);
      p.dot(LIGHT, u + 1, 0.5);
    }
  p.part(edge(p, LINE), () => {
    p.poly((px, _py, _u, v) => (d >= 1 && (px % 3 === 0 || Math.floor((v + 60) * d) % 4 === 0) && v < 5 ? WOOD[1] : DARK), [-5, 8], [-5, 0], [-3, -3], [3, -3], [5, 0], [5, 8]);
  });
  for (const x of [-22, 22]) turret(p, x, 9, 10, 19, STONE, kind === "cursor" ? null : side);
}

/** `kind` null is the shared capital of old saves. */
export const castle = (d: number, kind: AgentKind | null): Sprite => sprite(d, `castle:${kind}`, BOX, (p) => drawCastle(p, kind));

/** `t` null keeps the flag still. */
export function castleFlag(d: number, kind: AgentKind | null, t: number | null, blit: Blit, u: number, v: number): void {
  const [x, y] = poleOf(kind);
  blit(flag(d, kind ? AGENT_COLOR[kind] : OLD.flag, t === null ? 0 : flagAt(t)), u + x, v + y);
}

// ------------------------------------------------------------------ fronts

/** What one side has built along an edge it shares with a rival. */
export interface Fort {
  /** the edge, as in HEX_DIRS */
  dir: number;
  /** 0 stakes going up, 1 palisade, 2 stone. Follows the building on the hex. */
  tier: 0 | 1 | 2;
  /** Fields have only a low fence and never a tower. */
  part: "wall" | "tower" | "fence";
}

/** Edges at the back of a hex are drawn before what stands on it. */
export const behind = (f: Fort): boolean => f.dir > 3;

const INSET = 0.84;
/** Middle of an edge, `k` of the way from the centre of the hex. */
export const edgeAt = (dir: number, k: number): Pt => {
  const [a, b] = [CORNERS[dir], CORNERS[(dir + 1) % 6]];
  return [((a[0] + b[0]) / 2) * k, ((a[1] + b[1]) / 2) * k];
};

function stakes(p: Pix, a: Pt, b: Pt, gap: number, h: number, rail: boolean): void {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / gap));
  const at = (i: number): Pt => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
  if (rail) p.line(WOOD[1], 1, [a[0], a[1] - h * 0.55], [b[0], b[1] - h * 0.55]);
  for (let i = 0; i <= n; i++) {
    const [x, y] = at(i);
    p.rect((_x, _y, u) => WOOD[u < x ? 3 : 2], x - 1, y - h, 2, h);
    if (p.d >= 1) p.rect(WOOD[4], x - 0.5, y - h - 1, 1, 1); // sharpened
  }
}

function stoneWall(p: Pix, a: Pt, b: Pt, h: number): void {
  const upright = a[0] === b[0];
  const surface = masonry(p, STONE, 0, 0, 60, 0.3);
  if (upright) {
    p.rect(surface, a[0] - 2, a[1] - h, 4, b[1] - a[1] + h);
    for (let y = a[1] - h; y < b[1] - h; y += 4) p.rect(STONE[5], a[0] - 2, y, 4, 1.6);
    return;
  }
  p.poly(surface, a, b, [b[0], b[1] - h], [a[0], a[1] - h]);
  const n = Math.round(Math.abs(b[0] - a[0]) / 4.5);
  for (let i = 0; i <= n; i++) p.rect(STONE[5], a[0] + ((b[0] - a[0]) * i) / n - 1.1, a[1] + ((b[1] - a[1]) * i) / n - h - 2, 2.2, 2.2);
}

function woodTower(p: Pix, x: number, y: number, cloth: Ramp): void {
  p.shadow(x + 1, y, 6);
  p.part(edge(p, LINE), () => {
    for (const u of [x - 4, x + 2.6]) p.rect((_x, _y, a) => WOOD[a < u + 0.7 ? 3 : 1], u, y - 17, 1.6, 17);
    if (p.d >= 1) {
      p.line(WOOD[2], 0.8, [x - 3.5, y - 1], [x + 3.5, y - 8]);
      p.line(WOOD[2], 0.8, [x + 3.5, y - 1], [x - 3.5, y - 8]);
    }
    p.rect((px) => WOOD[p.d >= 1 && px % 3 === 0 ? 1 : 3], x - 5.5, y - 14, 11, 4.5);
    p.poly((px, py, u) => tone(cloth, 0.7 - (u - x) * 0.05, px, py, 0.2), [x - 6.5, y - 17], [x, y - 23], [x + 6.5, y - 17]);
  });
}

/** One stretch of fortification, around the centre of its hex. */
export function fort(d: number, f: Fort, kind: AgentKind): Sprite {
  const { dir, tier, part } = f;
  return sprite(d, `fort:${dir}:${tier}:${part}:${kind}`, BOX, (p) => {
    const [a, b] = [CORNERS[dir], CORNERS[(dir + 1) % 6]].map(([u, v]) => [u * INSET, v * INSET] as const);
    const cloth = shades(AGENT_COLOR[kind]);
    if (part === "fence") return p.part(edge(p, LINE), () => stakes(p, a, b, 6, 4, true));
    if (tier === 2) p.part(edge(p, LINE), () => stoneWall(p, a, b, 7));
    else p.part(edge(p, LINE), () => stakes(p, a, b, tier ? 2.6 : 7, tier ? 7 : 5, !!tier));
    const [x, y] = edgeAt(dir, INSET);
    if (part === "tower" && tier === 2) turret(p, x, y + 1.5, 9, 17, STONE, cloth);
    else if (part === "tower" && tier) woodTower(p, x, y + 1.5, cloth);
    else if (tier) {
      // a shield in the side's colour marks whose wall it is
      p.part(d < 1 ? 0 : LINE, () => p.poly(cloth[2], [x - 2, y - 6], [x + 2, y - 6], [x + 2, y - 3], [x, y - 1], [x - 2, y - 3]));
    }
  });
}

// ------------------------------------------------------------------ battle

/** Two rivals side by side. `a` and `b` say which of them shoots: fields only get shot at. */
export interface Front {
  /** centre of the first hex; the rival lies towards `dir` */
  x: number;
  y: number;
  dir: number;
  a: AgentKind | null;
  b: AgentKind | null;
  phase: number;
}

const missile = (d: number, kind: AgentKind): Sprite =>
  sprite(d, `missile:${kind}`, { left: 4, right: 4, top: 4, bottom: 4 }, (p) =>
    p.part(LINE, () => {
      const c = shades(AGENT_COLOR[kind]);
      p.oval((_x, _y, a, b) => c[a + b < -0.2 ? 4 : 3], 0, 0, 1.3);
    }),
  );

const burst = (d: number, step: number): Sprite =>
  sprite(d, `burst:${step}`, { left: 9, right: 9, top: 9, bottom: 9 }, (p) => {
    const [r, hot, cool] = [2 + step * 1.6, ink("#fff0a8"), ink(step < 2 ? "#ff9d3c" : "#b9a58c")];
    for (let i = 0; i < 7; i++) {
      const k = (i / 7) * Math.PI * 2 + step;
      p.oval(i % 2 ? hot : cool, Math.cos(k) * r, Math.sin(k) * r * 0.6 - step, step < 2 ? 1.2 : 0.8);
    }
    if (!step) p.oval(hot, 0, 0, 2);
  });

/** Seconds between two salvos of the same side. */
const ROUND = 6;
const FLIGHT = 0.9;
const BLAST = 0.36;

/** Shots over the walls of one front at time `t`: first one side, then the other. */
export function battle(d: number, f: Front, t: number, blit: Blit): void {
  const mid = edgeAt(f.dir, 1);
  [f.a, f.b].forEach((kind, i) => {
    if (!kind) return;
    const side = i ? -1 : 1;
    // the shared edge is the origin here; each side stands on its own half
    const [from, to] = [-side * (1 - INSET), side * 0.7];
    for (let n = 0; n < 2; n++) {
      const s = (((t + f.phase + i * (ROUND / 2) - n * 0.35) % ROUND) + ROUND) % ROUND;
      if (s >= FLIGHT + BLAST) continue;
      const k = Math.min(1, s / FLIGHT);
      const along = from + (to - from) * k;
      const aside = (n - 0.5) * 7 * k;
      const [x, y] = [f.x + mid[0] * (1 + along) + (mid[0] ? 0 : aside), f.y + mid[1] * (1 + along) + (mid[0] ? aside : 0)];
      if (k < 1) blit(missile(d, kind), x, y - 15 * (1 - k) - Math.sin(k * Math.PI) * 13);
      else blit(burst(d, Math.min(2, Math.floor(((s - FLIGHT) / BLAST) * 3))), x, y);
    }
  });
}
