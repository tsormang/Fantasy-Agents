// How a worker is dressed. Tool and tunic show the agent type, and hat, trim and gear the model.
// Skin and hair differ per session, so two workers on the same model are still two people.
import { type ModelFamily, modelFamily } from "../../../shared/models";
import type { AgentKind } from "../../../shared/protocol";
import { hashText } from "../../../shared/world";

/** Tunics and land borders. Only /world uses these; the other modes colour heroes by PC. */
export const AGENT_COLOR: Record<AgentKind, string> = { claude: "#f0832e", codex: "#2fb563", cursor: "#3d7ff0" };

export type Gear = "cape" | "crown" | "beard" | "scarf" | "plume" | "goggles";

interface Outfit {
  /** Hat, trim and the pennant on the building */
  accent: string;
  gear: readonly Gear[];
  scale?: number;
}

export interface Look {
  /** null when the model is unknown: the plain outfit of the trade */
  accent: string | null;
  gear: readonly Gear[];
  scale: number;
  skin: string;
  hair: string;
}

export const OUTFITS: Record<ModelFamily, Outfit> = {
  fable: { accent: "#efbf3a", gear: ["cape", "crown"], scale: 1.08 },
  opus: { accent: "#9a5fe0", gear: ["cape", "beard"], scale: 1.06 },
  sonnet: { accent: "#35b0a5", gear: ["scarf"] },
  haiku: { accent: "#f28fb8", gear: ["plume"], scale: 0.86 },
  astra: { accent: "#5470f0", gear: ["cape", "crown"], scale: 1.08 },
  sol: { accent: "#f58a2a", gear: ["beard"], scale: 1.03 },
  terra: { accent: "#a06a3c", gear: ["scarf"] },
  luna: { accent: "#bccbea", gear: ["plume"], scale: 0.86 },
  gpt: { accent: "#cfe04a", gear: [] },
  composer: { accent: "#f1ede2", gear: ["plume", "scarf"] },
  grok: { accent: "#59606e", gear: ["goggles", "cape"] },
  gemini: { accent: "#86dcff", gear: ["goggles"] },
  muse: { accent: "#e2529c", gear: ["plume", "cape"] },
};

const SKIN = ["#f3cda4", "#dfa878", "#b97f52", "#7f5235"];
const HAIR = ["#2b2320", "#6b4226", "#b5622d", "#d9b465", "#8f8f94"];

export const accentOf = (model: unknown): string | null => {
  const family = modelFamily(model);
  return family && OUTFITS[family].accent;
};

export function lookOf(model: unknown, id: string): Look {
  const family = modelFamily(model);
  const outfit = family && OUTFITS[family];
  const h = hashText(id);
  return {
    accent: outfit ? outfit.accent : null,
    gear: outfit ? outfit.gear : [],
    scale: outfit ? (outfit.scale ?? 1) : 1,
    skin: SKIN[h % SKIN.length],
    hair: HAIR[(h >>> 8) % HAIR.length],
  };
}
