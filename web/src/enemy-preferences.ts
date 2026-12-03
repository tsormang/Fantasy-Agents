export interface EnemyPreferences { version: 1; disabled: string[] }
const KEY = "fantasy-agents.enemies.v1";

export function parseEnemyPreferences(value: unknown): EnemyPreferences {
  const v = value as Partial<EnemyPreferences> | null;
  if (!v || v.version !== 1 || !Array.isArray(v.disabled) || v.disabled.length > 256 ||
      !v.disabled.every((id) => typeof id === "string" && /^[a-z0-9_]{1,120}$/.test(id))) {
    throw new Error("This file does not contain valid enemy settings.");
  }
  return { version: 1, disabled: [...new Set(v.disabled)] };
}

function read(): EnemyPreferences {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return parseEnemyPreferences(JSON.parse(saved));
  } catch { /* Unavailable or corrupt browser storage: start with all enemies enabled. */ }
  return { version: 1, disabled: [] };
}

let preferences = read();
let disabled = new Set(preferences.disabled);
export const getEnemyPreferences = (): EnemyPreferences => ({ version: 1, disabled: [...preferences.disabled] });
export const isEnemyEnabled = (id: string): boolean => !disabled.has(id);

/** Returns false if browser storage is unavailable; in-memory choices still apply immediately. */
export function saveEnemyPreferences(value: unknown): boolean {
  preferences = parseEnemyPreferences(value);
  disabled = new Set(preferences.disabled);
  try { localStorage.setItem(KEY, JSON.stringify(preferences)); return true; }
  catch { return false; }
}

if (typeof window !== "undefined") window.addEventListener("storage", (event) => {
  if (event.key === KEY || event.key === null) {
    preferences = read();
    disabled = new Set(preferences.disabled);
  }
});
