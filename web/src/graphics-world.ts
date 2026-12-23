// Separate chunk: the hex world map, drawn entirely in code.
import { modelLabel } from "../../shared/models";
import type { AgentState } from "../../shared/protocol";
import { pcHex } from "./arena/classes";
import { el } from "./dom";
import { Hud, type Appearance } from "./hud";
import type { Store } from "./store";
import { LAND, ROLE, drawUnit } from "./world/draw";
import { Game } from "./world/game";
import { lookOf } from "./world/looks";
import { mountPanels, savesModal } from "./world/panels";

const DOING: Record<string, string> = {
  edit: "Building",
  command: "Working the land",
  search: "Surveying",
  read: "Studying maps",
  web: "Sending scouts abroad",
  subagent: "Calling for helpers",
  think: "Planning",
};

const appearance: Appearance = {
  classLabel: (a) => [ROLE[a.agent], modelLabel(a.model)].filter(Boolean).join(", "),
  portrait(a) {
    const icon = el("canvas", { width: 64, height: 64 });
    const g = icon.getContext("2d")!;
    g.setTransform(2.35, 0, 0, 2.35, 30, 59);
    drawUnit(g, 0, 0, a.agent, pcHex(a.pcColor, a.pcId), lookOf(a.model, a.id), { t: 0, walking: false, working: false, resting: false, facing: 1 });
    return icon;
  },
  describe(a: AgentState) {
    if (a.status === "idle") return "Resting";
    if (a.status === "waiting") return "Awaits your word";
    if (a.status === "stale") return "Lost in the fog";
    return `${DOING[a.activity ?? "think"] ?? "Working"} (${LAND[a.agent].toLowerCase()})`;
  },
  stats: (busy, resting) => `${busy} working / ${resting} resting`,
  kills: (n) => `${n} tool ${n === 1 ? "call" : "calls"}`,
};

export function loadSkins(): void {
  document.documentElement.classList.add("world");
}

export function mount(root: HTMLElement, store: Store, actions: HTMLElement[]): void {
  const game = new Game(root, store);
  mountPanels(root, game);
  if (store.saves !== "none") {
    const saves = el("button", { class: "quiet", type: "button", textContent: "Saved maps" });
    saves.setAttribute("aria-haspopup", "dialog");
    saves.onclick = () => savesModal(root, store, game);
    actions.push(saves);
  }
  new Hud(root, store, game, appearance, actions);
}
