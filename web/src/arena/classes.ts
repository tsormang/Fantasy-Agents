import type { AgentKind } from "../../../shared/protocol";
import { PC_COLOR_OPTIONS } from "../../../shared/colors";

export type HeroClass = "monk" | "warrior" | "archer";
export type EnemyKind = "raider" | "lancer" | "slime" | "boss";

export const CLASS_OF: Record<AgentKind, HeroClass> = {
  claude: "monk",
  codex: "warrior",
  cursor: "archer",
};

export const CLASS_LABEL: Record<HeroClass, string> = {
  monk: "Monk",
  warrior: "Warrior",
  archer: "Archer",
};

export const RANGED: Record<HeroClass, boolean> = {
  monk: true,
  archer: true,
  warrior: false,
};

/** Distinct body hues for the three classes when using procedural meshes. */
export const CLASS_COLOR: Record<HeroClass, string> = {
  monk: "#c4783a",
  warrior: "#6b7380",
  archer: "#4a8a55",
};

export const PC_HEX = PC_COLOR_OPTIONS.map((c) => c.hex);

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pcHex(color: string | null | undefined, pcId: string): string {
  const named = PC_COLOR_OPTIONS.find((c) => c.id === color);
  if (named) return named.hex;
  return PC_HEX[hash(pcId) % PC_HEX.length];
}
