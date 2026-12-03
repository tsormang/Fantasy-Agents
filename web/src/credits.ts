import { el } from "./dom";

export function creditsContent(): HTMLElement {
  const entries = [
    ["Tiny Swords by Pixel Frog", "https://pixelfrog-assets.itch.io/tiny-swords", "Heroes, scenery, buildings and black-faction enemies. Free-pack license."],
    ["Mystic Woods by Game Endeavor", "https://game-endeavor.itch.io/mystic-woods", "Slime mini-boss. Free edition: non-commercial use only."],
    ["Ninja Adventure by Pixel-boy and AAA", "https://pixel-boy.itch.io/ninja-adventure-asset-pack", "Monsters and creatures. Creative Commons Zero (CC0)."],
    ["Tiny Questers by Bobddadoo", "https://bobddadoo.itch.io/free-starter-pack", "Bat and slime. Free starter-pack license."],
    ["Art by N3XUS - n3xus.dev", "https://samura133.itch.io/n3xus-starter-free", "Six monsters. N3XUS Starter Free license; attribution required."],
    ["Frakassets", "https://frakassets.itch.io/free-monster-pack", "Ten monsters. Creative Commons Attribution 4.0 (CC BY 4.0)."],
    ["Mini Arena by Kenney", "https://kenney.nl/assets/mini-arena", "Arena pieces for /arena mode. Creative Commons Zero (CC0)."],
    ["Modular Dungeon Kit by Kenney", "https://kenney.nl/assets/modular-dungeon-kit", "Dungeon tiles for /arena mode. Creative Commons Zero (CC0)."],
    ["Blocky Characters by Kenney", "https://kenney.nl/assets/blocky-characters", "Fallback models for /arena mode. Creative Commons Zero (CC0)."],
    ["KayKit Adventurers by Kay Lousberg", "https://kaylousberg.itch.io/kaykit-adventurers", "Mage, Knight and Rogue heroes for /arena mode (animated). Creative Commons Zero (CC0)."],
    ["KayKit Skeletons by Kay Lousberg", "https://kaylousberg.itch.io/kaykit-skeletons", "Warrior, Rogue, Minion and Mage skeletons as animated enemies for /arena mode. Creative Commons Zero (CC0)."],
    ["KayKit Dungeon Pack by Kay Lousberg", "https://kaylousberg.itch.io/kaykit-dungeon-pack", "Modular dungeon floors, walls and props for /arena mode. Creative Commons Zero (CC0)."],
    ["Giant & Orc by Quaternius", "https://poly.pizza/u/Quaternius", "Animated boss models for /arena mode (Ultimate Monsters). Creative Commons Zero (CC0)."],
  ];
  return el("div", {},
    el("h2", { textContent: "Credits" }),
    el("p", { textContent: "Fantasy Agents brings your coding agents to life with art from these creators." }),
    el("ul", { class: "credits-list" }, ...entries.map(([name, href, detail]) => el("li", {},
      el("a", { href, target: "_blank", rel: "noopener noreferrer", textContent: name }),
      el("p", { textContent: detail }),
    ))),
    el("p", { class: "dim", textContent: "Enemy sprites are resized and aligned for this battlefield. Ninja Adventure's articulated dragons are assembled from the supplied parts. Original licenses still apply." }),
    el("p", {}, el("a", { href: "https://creativecommons.org/licenses/by/4.0/", target: "_blank", rel: "noopener noreferrer", textContent: "CC BY 4.0 license" }),
      " · ", el("a", { href: "/art-credits.html", target: "_blank", rel: "noopener", textContent: "Open credits in a new tab" })),
  );
}
