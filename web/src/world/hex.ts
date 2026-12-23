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

export const variantOf = (q: number, r: number): number => hashText(`${q},${r}`) % 3;
