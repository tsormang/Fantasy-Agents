// Rules of the /world map shared by the Worker, the client and the demo: hex maths, where the castles stand, where new
// land is claimed and how buildings grow. Axial coordinates (q, r), pointy-top hexes; 0,0 is the middle of the map.
import type { AgentKind } from "./protocol";

export interface Hex {
  q: number;
  r: number;
}

export interface PlacedTile extends Hex {
  pcId: string;
  agent: AgentKind;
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

const MIDDLE: Hex = { q: 0, r: 0 };

/** Every AI program sets out from its own castle. They stand 5 hexes from each other and 3 from the middle. */
export const CASTLES: Readonly<Record<AgentKind, Hex>> = { claude: { q: -2, r: -1 }, codex: { q: 3, r: -2 }, cursor: { q: -1, r: 3 } };
const CASTLE_LIST = Object.entries(CASTLES) as [AgentKind, Hex][];

/** Goes up when the castles move. Hexes placed under an older layout do not fit around the current castles. */
export const LAYOUT = 2;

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

/**
 * Free hexes where `agent` can claim land: beside land of its own that will stay, else beside unfinished claims, else
 * (when rivals have closed it in) the nearest free ones. The hexes around a castle are kept for its own side.
 */
function frontier(tiles: readonly PlacedTile[], agent: AgentKind): Hex[] {
  const taken = new Set([...Object.values(CASTLES), ...tiles].map((t) => hexKey(t.q, t.r)));
  const around = (anchors: readonly Hex[]): Hex[] => {
    const free = new Map<string, Hex>();
    for (const a of anchors)
      for (const [dq, dr] of HEX_DIRS) {
        const h = { q: a.q + dq, r: a.r + dr };
        const key = hexKey(h.q, h.r);
        if (!taken.has(key) && !CASTLE_LIST.some(([kind, c]) => kind !== agent && hexDistance(h, c) === 1)) free.set(key, h);
      }
    return [...free.values()];
  };
  const own = tiles.filter((t) => t.agent === agent);
  const lasting = around([CASTLES[agent], ...own.filter((t) => t.settled)]);
  if (lasting.length) return lasting;
  const any = around([CASTLES[agent], ...own]);
  return any.length ? any : cheapest(around([...Object.values(CASTLES), ...tiles]), (h) => nearest(h, [CASTLES[agent], ...own]));
}

const keysOf = (tiles: readonly PlacedTile[]): Set<string> => new Set(tiles.map((t) => hexKey(t.q, t.r)));
/** How many of the six neighbours of a hex are in `keys`. */
const beside = (h: Hex, keys: Set<string>): number => HEX_DIRS.filter(([dq, dr]) => keys.has(hexKey(h.q + dq, h.r + dr))).length;

/** 0 to 1, always the same for one hex and salt. */
const chance = (salt: string, h: Hex): number => (hashText(`${salt}:${h.q},${h.r}`) % 1000) / 1000;

/**
 * Pick the hex a new session works on. Each AI program grows one territory out of its castle, a little faster towards
 * the middle, where it meets its rivals. Chance keeps the coast uneven, and land of one PC tends to stay together.
 */
export function placeTile(tiles: readonly PlacedTile[], pcId: string, agent: AgentKind): Hex {
  const own = keysOf(tiles.filter((t) => t.agent === agent && t.pcId === pcId));
  const cost = (h: Hex): number => {
    const kin = beside(h, own);
    return hexDistance(h, CASTLES[agent]) + hexDistance(h, MIDDLE) * 0.6 + chance(agent, h) * 1.5 - Math.min(kin, 2) * 0.4;
  };
  return cheapest(frontier(tiles, agent), cost)[0];
}

/** Pick the hex for the field of a sub-agent: as near its session's hex as possible, and behind it rather than at the front. */
export function placeField(tiles: readonly PlacedTile[], agent: AgentKind, parent: Hex): Hex {
  const rivals = keysOf(tiles.filter((t) => t.agent !== agent));
  const here: PlacedTile = { ...parent, pcId: "", agent, settled: true };
  return cheapest(frontier([...tiles, here], agent), (h) => hexDistance(h, parent) * 10 + beside(h, rivals) * 2 + hexDistance(h, MIDDLE) * 0.3 + chance("field", h))[0];
}

/** Fields one session can have; sub-agents beyond that leave no new land. */
export const MAX_FIELDS = 6;

/** Tool calls needed for building levels 1, 2 and 3. */
export const LEVELS = [1, 25, 100] as const;

export const levelOf = (work: number): 1 | 2 | 3 => (work >= LEVELS[2] ? 3 : work >= LEVELS[1] ? 2 : 1);
