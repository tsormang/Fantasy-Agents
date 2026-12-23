// Prefix routes preserve spectator/invite codes and query options when switching.
export type GraphicsMode = "full" | "lite" | "arena" | "world";

const PREFIX: Record<Exclude<GraphicsMode, "full">, string> = {
  lite: "/lite",
  arena: "/arena",
  world: "/world",
};

/** The switch button walks through the modes in this order. */
const NEXT: Record<GraphicsMode, GraphicsMode> = { full: "lite", lite: "arena", arena: "world", world: "full" };

function detectMode(pathname: string): GraphicsMode {
  if (/^\/lite(?:\/|$)/.test(pathname)) return "lite";
  if (/^\/arena(?:\/|$)/.test(pathname)) return "arena";
  if (/^\/world(?:\/|$)/.test(pathname)) return "world";
  return "full";
}

export const mode: GraphicsMode = detectMode(location.pathname);
export const lite = mode === "lite";
export const arena = mode === "arena";
export const world = mode === "world";

export const path = location.pathname.replace(/^\/(?:lite|arena|world)(?=\/|$)/, "") || "/";

export function modePath(target: string, forMode: GraphicsMode = mode): string {
  if (forMode === "full") return target;
  const prefix = PREFIX[forMode];
  return `${prefix}${target === "/" ? "" : target}`;
}

/** Cycle full → lite → arena → world → full, keeping path/query/hash. */
export function alternateModePath(): string {
  return modePath(path, NEXT[mode]) + location.search + location.hash;
}

export function modeSwitchLabel(from: GraphicsMode = mode): string {
  if (from === "full") return "Lite graphics";
  if (from === "lite") return "Arena (3D)";
  if (from === "arena") return "World map";
  return "Full graphics";
}

export function modeSwitchTitle(from: GraphicsMode = mode): string {
  if (from === "full") return "Original pixel graphics for older TVs";
  if (from === "lite") return "Low-poly isometric dungeon arena";
  if (from === "arena") return "Hex map that grows as agents finish work";
  return "Switch to Tiny Swords graphics";
}
