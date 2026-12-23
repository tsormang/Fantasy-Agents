// Pixel art of the workers: tunic in their agent type's colour, tool of their trade, outfit of their model.
import type { AgentKind } from "../../../shared/protocol";
import type { Look } from "./looks";
import { type Ink, type Pix, type Pt, type Sprite, ink, ramp, shades, sprite, tone } from "./pixel";

const LINE = ink("#1b1622");
const EYE = ink("#231a27");
const BOOT = ramp("#2c201f", "#4a3429", "#694a35");
const PANTS = ramp("#3a2f3a", "#544450", "#6f5a62");
const HANDLE = ramp("#5b3d28", "#8a603a", "#b98a55");
const STEEL = ramp("#6d7885", "#aeb8c2", "#e6edf2");
const LENS = ink("#a9ecff");
const LAMP = ink("#fff3b0");
const HAT: Record<AgentKind, string> = { claude: "#5a7f3a", codex: "#e0c063", cursor: "#e8a53a" };

export type Act = "idle" | "walk" | "work";
/** Frames per second and number of frames of each movement. */
const CYCLE: Record<Act, readonly [fps: number, frames: number]> = { idle: [1.1, 2], walk: [8, 4], work: [6, 6] };
/** Work: lift, hold, strike, and stay down for a moment. */
const SWING = [0, 1, 1, 2, 3, 3];

function tool(p: Pix, kind: AgentKind, hand: Pt, angle: number): void {
  const [s, c] = [Math.sin(angle), Math.cos(angle)];
  /** `along` the handle from the hand, `side` towards the front */
  const at = (along: number, side: number): Pt => [hand[0] + s * along + c * side, hand[1] - c * along + s * side];
  p.part(p.d < 1 ? 0 : LINE, () => {
    p.line(HANDLE[1], 1, at(-3, 0), at(9, 0));
    if (p.d < 1) return p.line(STEEL[1], 1 / p.d, at(8, 0), at(8, 3));
    if (kind === "claude") {
      p.poly(STEEL[1], at(5.5, 0.5), at(9.5, 0.5), at(10.5, 4.5), at(4.5, 4.5));
      p.line(STEEL[2], 0.8, at(10, 4.2), at(5, 4.2));
    } else if (kind === "codex") {
      p.line(STEEL[1], 1.2, at(9, 0), at(9, 4.5), at(6.5, 5.5));
      p.line(STEEL[2], 0.5, at(9.5, 0), at(9.5, 4));
    } else {
      p.line(STEEL[1], 1.2, at(7, -4.5), at(8.8, -2.5), at(9.2, 0), at(8.8, 2.5), at(7, 4.5));
      p.line(STEEL[2], 0.5, at(9.3, -2.5), at(9.7, 0), at(9.3, 2.5));
    }
  });
}

function hat(p: Pix, kind: AgentKind, look: Look, color: string, x: number, y: number): void {
  const c = shades(color);
  const fine = p.d > 1;
  const cloth = (px: number, py: number, u: number): Ink => tone(c, 0.72 - (u - x) * 0.07, px, py, 0.2);
  const has = (g: Look["gear"][number]): boolean => look.gear.includes(g);
  // x,y is the middle of the forehead
  p.part(p.d < 1 ? 0 : LINE, () => {
    if (has("crown")) {
      p.rect(cloth, x - 4, y - 2.5, 8, 2.5);
      for (const u of [-4, -0.5, 3]) p.rect(c[3], x + u, y - 5, 1, 3);
      if (p.d >= 1) p.dot(ink("#d8483c"), x, y - 1.5);
      if (fine) for (const u of [-3, 2.5]) p.dot(LENS, x + u, y - 1.5);
    } else if (kind === "codex") {
      p.oval(cloth, x, y - 3, 3.5, 2.5);
      p.rect(c[1], x - 3.5, y - 2, 7, 1);
      p.oval((px, py, a) => tone(c, 0.76 - a * 0.25, px, py, 0.2), x, y - 0.5, 6.5, 1);
    } else if (kind === "cursor") {
      p.oval(cloth, x, y - 1.5, 4.5, 3.5);
      p.rect(cloth, x - 4.5, y - 1, 10, 1.2);
      if (p.d >= 1) p.rect(LAMP, x + 1.5, y - 3.5, 2, 2);
    } else {
      p.poly(cloth, [x - 4.5, y], [x - 4, y - 3], [x - 1, y - 5], [x + 3, y - 4], [x + 4.5, y]);
      p.rect(c[1], x - 4.5, y - 1, 9.5, 1.2);
    }
  });
  if (has("plume"))
    p.part(p.d < 1 ? 0 : LINE, () => {
      p.line(ink("#fffaf0"), 1.4, [x - 2.5, y - 3], [x - 4.5, y - 7], [x - 7, y - 7.5]);
      if (p.d >= 1) p.line(c[2], 0.5, [x - 2.5, y - 2.5], [x - 4.5, y - 6]);
    });
}

function body(p: Pix, kind: AgentKind, color: string, look: Look, act: Act, frame: number): void {
  const { d } = p;
  const has = (g: Look["gear"][number]): boolean => look.gear.includes(g);
  const [tunic, skin, hair] = [shades(color), shades(look.skin), shades(look.hair)];
  const accent = look.accent ?? HAT[kind];
  const trim = shades(look.accent ?? "#e9d7a8");
  const small = look.scale < 0.95;
  const inner = d < 1 ? 0 : LINE;

  if (d < 0.5) {
    p.part(LINE, () => {
      p.rect(tunic[2], -4, -9, 8, 8);
      p.rect(skin[2], -4, -13, 8, 4);
      p.rect(shades(accent)[2], -4, -17, 8, 4);
    });
    return;
  }

  const swing = act === "work" ? SWING[frame] : 0;
  const stride = act === "walk" ? [2, 0, -2, 0][frame] : 0;
  const up = act === "walk" ? frame & 1 : act === "idle" && frame && d >= 1 ? -1 / d : 0;
  const lean = act === "work" ? [0, -0.5, 1, 1][swing] : 0;
  const hips = -(small ? 4 : 5);
  const chest = hips - (small ? 6 : look.scale > 1.05 ? 9 : 8) - up; // top of the torso
  const face: Pt = [0.5 + lean, chest - 3];

  p.part(LINE, () => {
    if (has("cape")) {
      const c = shades(accent);
      const sway = act === "walk" ? 2 + (frame & 1) : 0;
      p.part(inner, () => p.poly((px, py, u, v) => tone(c, 0.5 + (u + 4) * 0.05 - (v - hips) * 0.025, px, py, 0.4), [-1 + lean, chest + 0.5], [-6.5 - sway, hips + 3.5], [2, hips + 3.5], [3 + lean, chest + 0.5]));
    }
    // far arm
    p.line(tunic[1], 2, [-3 + lean, chest + 2.5], [-4.5 - stride * 0.6 + lean, hips - 1.5]);
    [[1, -stride, frame === 3 ? 1 : 0], [-3, stride, frame === 1 ? 1 : 0]].forEach(([x, move, lift], i) => {
      const raise = act === "walk" ? lift : 0;
      p.rect(PANTS[i], x + move, hips - 1, 2, -hips - 0.5 - raise);
      p.rect(BOOT[i ? 1 : 0], x + move, -2 - raise, d >= 1 ? 3 : 2, 2);
    });
    p.poly((px, py, u, v) => tone(tunic, 0.7 - (u - lean) * 0.055 - (v > hips - 0.6 ? 0.16 : 0), px, py, 0.25), [-4, hips + 1], [4, hips + 1], [3.5 + lean, chest], [-3.5 + lean, chest]);
    if (d > 1) {
      // a fold, a collar and a row of buttons
      p.line(tunic[1], 0.5, [-1.5, hips], [-1 + lean, chest + 4]);
      p.rect(trim[2], -2 + lean, chest + 0.5, 5, 0.5);
      for (let v = chest + 2; v < hips - 3; v += 1.5) p.dot(trim[3], 1 + lean, v);
    }
    p.rect((_x, _y, u) => trim[u < 0 ? 2 : 1], -4 + lean * 0.4, hips - 2, 8, d < 1 ? 2 : 1.2);
    if (d >= 1) p.rect(LAMP, 0.5 + lean * 0.4, hips - 2, 1, 1);

    // head
    p.part(inner, () => {
      p.oval((px, py, a, b) => tone(hair, 0.6 - a * 0.2 - b * 0.2, px, py, 0.3), face[0], face[1], 4, 4);
      p.oval((px, py, a, b) => tone(skin, 0.66 - a * 0.14 - b * 0.16, px, py, 0.2), face[0] + 1, face[1] + 0.5, 3, 3.2);
      if (d < 1) return;
      const tallEyes = d > 1 ? 1.5 : 1;
      for (const u of [0.5, 2.5]) p.rect(EYE, face[0] + u, face[1] - 0.5, d > 1 ? 0.5 : 1, tallEyes);
      if (d > 1) {
        p.dot(skin[1], face[0] + 2, face[1] + 1.5); // nose
        p.dot(ink("#e07a68"), face[0], face[1] + 1.5);
        p.rect(skin[1], face[0] + 1, face[1] + 2.5, 1.5, 0.5);
        p.rect(skin[1], face[0] - 2, face[1], 1, 1.5); // ear
      }
    });
    if (has("beard"))
      p.part(inner, () => p.poly((px, py, u) => tone(hair, 0.62 - (u - face[0]) * 0.07, px, py, 0.4), [face[0] - 2, face[1] + 1.5], [face[0] + 4, face[1] + 1.5], [face[0] + 3, face[1] + 5], [face[0] + 1, face[1] + 7], [face[0] - 1, face[1] + 5]));
    if (has("scarf"))
      p.part(inner, () => {
        p.rect((_x, _y, u) => trim[u < face[0] ? 3 : 2], face[0] - 4, face[1] + 3.5, 8, 2);
        p.rect(trim[2], face[0] - 5.5 - (act === "walk" ? 1 : 0), face[1] + 4, 2, 5);
      });
    if (has("goggles") && d >= 1) {
      p.rect(LINE, face[0] - 3, face[1] - 1, 7, 2);
      for (const u of [0, 2.5]) p.rect(LENS, face[0] + u, face[1] - 1, 1.5, 1.5);
    }
    hat(p, kind, look, accent, face[0], face[1] - 1.5);

    // near arm and tool
    const hand: Pt = act === "work" ? ([[5.5, chest + 3], [6, chest - 1], [6.5, chest + 4], [6, chest + 6]] as Pt[])[swing] : [(kind === "cursor" ? 7 : 5.5) - stride * 0.4, hips - 2.5 - up];
    const angle = act === "work" ? [0.15, -0.15, 1, 1.65][swing] : kind === "cursor" ? 0.35 : 0.12; // a pick is wide, so it is held clear of the face
    tool(p, kind, hand, angle);
    p.part(inner, () => {
      p.line(tunic[3], 1.6, [2.5 + lean, chest + 2.5], hand);
      p.rect(skin[2], hand[0] - 0.5, hand[1] - 0.5, 1.5, 1.5);
    });
  });
}

const id = (look: Look): string => `${look.accent}${look.gear}${look.scale}${look.skin}${look.hair}`;

function figure(d: number, kind: AgentKind, color: string, look: Look, act: Act, frame: number, facing: 1 | -1): Sprite {
  return sprite(d, `unit:${kind}:${color}:${id(look)}:${act}:${frame}:${facing}`, { left: 18, right: 18, top: 38, bottom: 6 }, (p) => {
    body(p, kind, color, look, act, frame);
    if (facing < 0) p.mirror();
  });
}

/** A worker about 22 units tall, its feet at the anchor. `t` in seconds drives its movement. */
export function unit(d: number, kind: AgentKind, color: string, look: Look, act: Act, t: number, facing: 1 | -1): Sprite {
  const [fps, frames] = CYCLE[act];
  return figure(d, kind, color, look, act, Math.floor(t * fps) % frames, facing);
}

export const shadow = (d: number): Sprite => sprite(d, "unit-shadow", { left: 8, right: 8, top: 4, bottom: 4 }, (p) => p.shadow(0, 0, 6));

export const ring = (d: number, color: string): Sprite =>
  sprite(d, `ring:${color}`, { left: 12, right: 12, top: 7, bottom: 7 }, (p) =>
    p.part(d < 0.5 ? 0 : LINE, () => p.oval((_x, _y, a, b) => (Math.hypot(a, b) > (d > 1 ? 0.84 : 0.72) ? ink(color) : 0), 0, 0, 9, 5)),
  );

/** "!" above a worker that waits for its person. */
export const alert = (d: number): Sprite =>
  sprite(d, "alert", { left: 9, right: 9, top: 9, bottom: 12 }, (p) => {
    p.part(LINE, () => {
      const c = shades("#ffc93d");
      p.oval((x, y, a, b) => tone(c, 0.62 - a * 0.14 - b * 0.2, x, y, 0.2), 0, 0, 6, 6);
      p.poly(c[2], [-2, 5], [2, 5], [0, 8.5]);
      p.rect(LINE, -1, -4, 2, 5);
      p.rect(LINE, -1, 2.5, 2, 1.6);
    });
  });

/** Chips and dust thrown up by work. */
export const chip = (d: number, big: boolean): Sprite =>
  sprite(d, `chip:${big}`, { left: 2, right: 2, top: 2, bottom: 2 }, (p) => p.rect(ink(big ? "#f6e8c4" : "#cfa56a"), 0, 0, big ? 1.5 : 1, big ? 1.5 : 1));

/** Head and shoulders for the Heroes list, one art pixel per canvas pixel. */
export function portrait(kind: AgentKind, color: string, look: Look): HTMLCanvasElement {
  const s = figure(2, kind, color, look, "idle", 0, 1);
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  c.className = "pixels";
  // the crop starts just above the tallest hat
  const top = look.scale < 0.95 ? -44 : look.scale > 1.05 ? -51 : -48;
  c.getContext("2d")!.drawImage(s.c, s.x + 15, s.y - top);
  return c;
}
