// Prefix routes preserve spectator/invite codes and query options when switching.
export type GraphicsMode = "full" | "lite" | "arena";

const PREFIX: Record<Exclude<GraphicsMode, "full">, string> = {
  lite: "/lite",
  arena: "/arena",
};

function detectMode(pathname: string): GraphicsMode {
  if (/^\/lite(?:\/|$)/.test(pathname)) return "lite";
  if (/^\/arena(?:\/|$)/.test(pathname)) return "arena";
  return "full";
}

export const mode: GraphicsMode = detectMode(location.pathname);
export const lite = mode === "lite";
export const arena = mode === "arena";

export const path = location.pathname.replace(/^\/(?:lite|arena)(?=\/|$)/, "") || "/";

export function modePath(target: string, forMode: GraphicsMode = mode): string {
  if (forMode === "full") return target;
  const prefix = PREFIX[forMode];
  return `${prefix}${target === "/" ? "" : target}`;
}

/** Cycle full → lite → arena → full, keeping path/query/hash. */
export function alternateModePath(): string {
  const next: GraphicsMode = mode === "full" ? "lite" : mode === "lite" ? "arena" : "full";
  return modePath(path, next) + location.search + location.hash;
}

export function modeSwitchLabel(from: GraphicsMode = mode): string {
  if (from === "full") return "Lite graphics";
  if (from === "lite") return "Arena (3D)";
  return "Full graphics";
}

export function modeSwitchTitle(from: GraphicsMode = mode): string {
  if (from === "full") return "Original pixel graphics for older TVs";
  if (from === "lite") return "Low-poly isometric dungeon arena";
  return "Switch to Tiny Swords graphics";
}
