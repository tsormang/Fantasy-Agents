// Separate chunk so full/lite never load Three.js.
import { Game } from "./arena/game";
import { CLASS_LABEL, CLASS_OF, pcHex } from "./arena/classes";
import { paintPortrait } from "./arena/actors";
import { Hud, type Appearance } from "./hud";
import type { Store } from "./store";

const appearance: Appearance = {
  classLabel: (a) => CLASS_LABEL[CLASS_OF[a.agent]],
  portrait(a) {
    return paintPortrait(CLASS_OF[a.agent], pcHex(a.pcColor, a.pcId), 48);
  },
};

export function loadSkins(): void {
  document.documentElement.classList.add("arena");
}

export function mount(root: HTMLElement, store: Store, actions: HTMLElement[]): void {
  new Hud(root, store, new Game(root, store), appearance, actions);
}
