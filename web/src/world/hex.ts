// Shapes and names of the /world map that its art, camera and panels share.
// World units: 0,0 is the centre of a hex (or a unit's feet), y points down.
import type { AgentKind, WorldTile } from "../../../shared/protocol";
import { hashText, levelOf } from "../../../shared/world";
import type { Box, Pt } from "./pixel";

/** Distance between hex centres in a row, and between rows. Both stay whole in art pixels at every detail level. */
export const COL = 72;
export const ROW = 36;
/** Thickness of the land above the water. */
export const DEPTH = 8;

/** Corner i and i+1 span the edge towards HEX_DIRS[i]. The slanted edges fall 1 in 3, which makes clean pixel steps. */
export const CORNERS: readonly Pt[] = [[36, -12], [36, 12], [0, 24], [-36, 12], [-36, -12], [0, -24]];

/** Area around a hex centre its art may cover; tall enough for the castle flag. */
export const BOX: Box = { left: 48, right: 48, top: 76, bottom: 44 };

export const ROLE: Record<AgentKind, string> = { claude: "Woodcutter", codex: "Farmer", cursor: "Miner" };

/** What a session can settle. Which one is up to chance, for every AI program alike. */
export const LANDS = ["forest", "farm", "hills", "lake", "snow", "desert", "orchard", "marsh"] as const;
export type Land = (typeof LANDS)[number];
/** What a sub-agent leaves behind: flat land without a building. */
export const FIELDS = ["wheat", "vegetables", "flowers", "pumpkins", "pasture"] as const;
export type Field = (typeof FIELDS)[number];
export type Theme = Land | Field | "castle";

export const LAND: Record<Land | Field, string> = {
  forest: "Forest", farm: "Farmland", hills: "Hills", lake: "Lakeside", snow: "Snowfield", desert: "Desert", orchard: "Orchard", marsh: "Marsh",
  wheat: "Wheat field", vegetables: "Vegetable garden", flowers: "Flower garden", pumpkins: "Pumpkin patch", pasture: "Sheep pasture",
};
export const BUILDING: Record<Land, readonly [string, string, string]> = {
  forest: ["Lumber camp", "Woodcutter's lodge", "Sawmill"],
  farm: ["Homestead", "Barn", "Windmill"],
  hills: ["Mine", "Quarry", "Deep mine"],
  lake: ["Fishing hut", "Boathouse", "Lighthouse"],
  snow: ["Trapper's cabin", "Winter lodge", "Beacon tower"],
  desert: ["Nomad tent", "Adobe house", "Pyramid"],
  orchard: ["Fruit picker's hut", "Cider house", "Winery"],
  marsh: ["Herbalist's hut", "Alchemist's house", "Witch tower"],
};

export const isField = (theme: Theme): theme is Field => (FIELDS as readonly Theme[]).includes(theme);

/** On maps from before the three castles, the land showed the agent type. */
const OLD_LAND: Record<AgentKind, Land> = { claude: "forest", codex: "farm", cursor: "hills" };

/** Repeatable pick for a hex, with the bits stirred so neighbours do not follow a pattern. */
function pick<T>(list: readonly T[], salt: string, q: number, r: number): T {
  let h = hashText(`${salt}:${q},${r}`);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return list[((h ^ (h >>> 15)) >>> 0) % list.length];
}

export function landOf(t: WorldTile, layout: number): Land | Field {
  if (t.parent) return pick(FIELDS, "field", t.q, t.r);
  return layout < 2 ? OLD_LAND[t.agent] : pick(LANDS, "land", t.q, t.r);
}

/** What stands on a hex: a site (0-2, first task under way), or building level 1-3, scaffolded while being extended. */
export interface Stage {
  site: number | null;
  level: 0 | 1 | 2 | 3;
  busy: boolean;
}

export function stageOf(t: WorldTile): Stage {
  const busy = t.state === "working";
  if (t.parent) return { site: null, level: 0, busy };
  if (busy && !t.tasks) return { site: t.work < 3 ? 0 : t.work < 10 ? 1 : 2, level: 0, busy };
  return { site: null, level: levelOf(t.work), busy };
}

export const variantOf = (q: number, r: number): number => pick([0, 1, 2], "variant", q, r);
