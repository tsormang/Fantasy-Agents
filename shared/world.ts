// Rules of the /world map shared by the Worker, the client and the demo: hex maths, where new land is claimed
// and how buildings grow. Axial coordinates (q, r), pointy-top hexes; the capital is always 0,0.

export interface Hex {
  q: number;
  r: number;
}

export interface PlacedTile extends Hex {
  pcId: string;
  agent: string;
  settled: boolean;
}

/** Neighbours clockwise from east. The client draws edge `i` of a hex towards HEX_DIRS[i]. */
export const HEX_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export const hexKey = (q: number, r: number): string => `${q},${r}`;

export const hexDistance = (a: Hex, b: Hex): number => {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
};

/** FNV-1a: stable variety without storing it. */
export function hashText(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const CAPITAL: Hex = { q: 0, r: 0 };

/** Keep only the items with the lowest cost. */
function cheapest<T>(items: T[], cost: (item: T) => number): T[] {
  let best = Infinity;
  let kept: T[] = [];
  for (const item of items) {
    const c = cost(item);
    if (c < best) {
      best = c;
      kept = [item];
    } else if (c === best) kept.push(item);
  }
  return kept;
}

const nearest = (h: Hex, list: readonly Hex[]): number => {
  let d = Infinity;
  for (const t of list) d = Math.min(d, hexDistance(h, t));
  return d;
};

/** Free hexes touching land that will stay. Unfinished claims count only when nothing else is left. */
function frontier(tiles: readonly PlacedTile[]): Hex[] {
  const taken = new Set([hexKey(0, 0), ...tiles.map((t) => hexKey(t.q, t.r))]);
  const around = (anchors: readonly Hex[]): Hex[] => {
    const free = new Map<string, Hex>();
    for (const a of anchors)
      for (const [dq, dr] of HEX_DIRS) {
        const h = { q: a.q + dq, r: a.r + dr };
        const key = hexKey(h.q, h.r);
        if (!taken.has(key)) free.set(key, h);
      }
    return [...free.values()];
  };
  const lasting = around([CAPITAL, ...tiles.filter((t) => t.settled)]);
  return lasting.length ? lasting : around([CAPITAL, ...tiles]);
}

/**
 * Pick the hex a new session works on. Each PC grows one territory out of the capital; inside it, land prefers
 * to sit beside the same agent type. A PC with no free hex next to its land takes the nearest free one.
 */
export function placeTile(tiles: readonly PlacedTile[], pcId: string, agent: string): Hex {
  const free = frontier(tiles);
  const own = tiles.filter((t) => t.pcId === pcId);
  let pool: Hex[];
  if (own.length) {
    pool = cheapest(free, (h) => nearest(h, own));
  } else {
    // A newcomer starts as close to the capital, and then as far from everyone else, as it can.
    pool = cheapest(free, (h) => hexDistance(h, CAPITAL));
    pool = cheapest(pool, (h) => -nearest(h, tiles));
  }
  const score = (h: Hex): number => {
    const kin = own.filter((t) => hexDistance(h, t) === 1);
    const same = kin.filter((t) => t.agent === agent).length;
    return Math.min(same, 2) * 2 + Math.min(kin.length, 3) - hexDistance(h, CAPITAL) * 1.5;
  };
  pool = cheapest(pool, (h) => -score(h));
  return cheapest(pool, (h) => hashText(`${pcId}:${h.q},${h.r}`))[0];
}

/** Tool calls needed for building levels 1, 2 and 3. */
export const LEVELS = [1, 25, 100] as const;

export const levelOf = (work: number): 1 | 2 | 3 => (work >= LEVELS[2] ? 3 : work >= LEVELS[1] ? 2 : 1);
