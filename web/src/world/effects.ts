// Whether /world shows moving details (waves, smoke, windmills, flags, drifting z's, flickering windows). Kept per browser, so a TV can
// turn them off without changing anyone else's map.
const KEY = "fantasy-agents-world-effects";

function initial(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved === "on";
  } catch {
    /* storage may be blocked; use the default */
  }
  return !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

let on: boolean | null = null;

export const effectsOn = (): boolean => (on ??= initial());

export function setEffects(value: boolean): void {
  on = value;
  try {
    localStorage.setItem(KEY, value ? "on" : "off");
  } catch {
    /* applies to this visit only */
  }
}
