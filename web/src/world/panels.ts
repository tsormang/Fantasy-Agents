// DOM around the world map: hex details, zoom buttons and the browser for saved maps.
import { MODEL_FAMILIES, modelFamily, modelLabel } from "../../../shared/models";
import type { AgentKind, WorldSave, WorldTile } from "../../../shared/protocol";
import { LEVELS, levelOf } from "../../../shared/world";
import { api, el } from "../dom";
import type { Store } from "../store";
import { BUILDING, LAND, ROLE, isField, landOf } from "./hex";
import type { Castle, Game } from "./game";
import { AGENT_COLOR, OUTFITS } from "./looks";

const PROGRAM: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", cursor: "Cursor" };

const date = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const line = (textContent: string, cls = ""): HTMLElement => el("p", { class: cls, textContent });

/** A line that starts with a colour: the key to tunics and borders (agent), and to hats and pennants (model). */
function colorLine(color: string, text: string): HTMLElement {
  const swatch = el("span", { class: "swatch" });
  swatch.style.background = color;
  return el("p", {}, swatch, text);
}

function fieldLines(t: WorldTile, name: string): HTMLElement[] {
  return [
    el("h2", { textContent: name }),
    line(t.state === "working" ? "Just sown, the task is still under way" : "Grown", "dim"),
    colorLine(AGENT_COLOR[t.agent], `Planted by a sub-agent of ${t.name} (${t.agent})`),
    ...(t.project ? [line(`Project: ${t.project}`)] : []),
    line(t.pc ? `PC: ${t.pc} · ${t.owner}` : "This PC was removed", t.pc ? "" : "dim"),
    line(`Founded ${date(t.founded)}`, "dim"),
  ];
}

function tileLines(t: WorldTile, game: Game): HTMLElement[] {
  const land = landOf(t, game.castleLayout);
  if (isField(land)) return fieldLines(t, LAND[land]);
  const rivals = game.rivalsOf(t);
  const family = modelFamily(t.model);
  const level = levelOf(t.work);
  const next = (LEVELS as readonly number[])[level]; // undefined at the top level
  const building = BUILDING[land][level - 1];
  const first = t.state === "working" && !t.tasks;
  return [
    el("h2", { textContent: first ? `${BUILDING[land][0]} (under construction)` : building }),
    line(`${LAND[land]} · ${first ? "first task under way" : `level ${level}${t.state === "working" ? ", being extended" : t.pcId ? ", worker asleep inside" : ""}`}`, "dim"),
    colorLine(AGENT_COLOR[t.agent], `${ROLE[t.agent]} ${t.name} (${t.agent})`),
    ...(rivals.length ? [line(`At the front against ${rivals.map((k) => PROGRAM[k]).join(" and ")}`)] : []),
    ...(family ? [colorLine(OUTFITS[family].accent, `Model: ${modelLabel(t.model)}`)] : []),
    ...(t.project ? [line(`Project: ${t.project}`)] : []),
    line(t.pc ? `PC: ${t.pc} · ${t.owner}` : "This PC was removed", t.pc ? "" : "dim"),
    line(`${count(t.work, "tool call")} · ${count(t.tasks, "finished task")}${next ? ` · next level at ${next}` : ""}`),
    line(`Founded ${date(t.founded)}${t.settled ? ` · last finished ${date(t.settled)}` : ""}`, "dim"),
  ];
}

/** One program's castle, or the capital all three shared on old saves. */
function castleLines({ kind }: Castle, game: Game): HTMLElement[] {
  const guests = game.castleGuests(kind);
  const land = [...game.shown.values()].filter((t) => !kind || t.agent === kind);
  const all = land.filter((t) => !t.parent);
  const kinds: AgentKind[] = ["claude", "codex", "cursor"];
  const models = MODEL_FAMILIES.map((f) => ({ f, n: all.filter((t) => modelFamily(t.model) === f).length }))
    .filter((m) => m.n)
    .map((m) => colorLine(OUTFITS[m.f].accent, `${modelLabel(m.f)}: ${count(m.n, "hex", "hexes")}`));
  return [
    el("h2", { textContent: kind ? `${PROGRAM[kind]} castle` : "Capital" }),
    line(kind ? `Every ${PROGRAM[kind]} session sets out from here.` : "Every session set out from here.", "dim"),
    ...(guests ? [line(`${count(guests, "worker")} without a hex asleep in the castle`)] : []),
    line(`${count(all.length, "claimed hex", "claimed hexes")} · ${count(all.reduce((n, t) => n + t.tasks, 0), "finished task")}`),
    ...(kind ? [line(`${count(land.length - all.length, "field")} planted by sub-agents`), line(`${count(all.filter((t) => game.rivalsOf(t).length).length, "hex", "hexes")} at the front`)] : []),
    ...kinds.map((k) => colorLine(AGENT_COLOR[k], `${PROGRAM[k]}: ${count([...game.shown.values()].filter((t) => t.agent === k).length, "hex", "hexes")}`)),
    ...(models.length ? [el("h2", { textContent: "Models" }), ...models] : []),
  ];
}

export function mountPanels(root: HTMLElement, store: Store, game: Game): void {
  // Details of the clicked hex. Only `body` is replaced, so the close button keeps keyboard focus.
  const body = el("div");
  const close = el("button", { type: "button", class: "quiet", textContent: "Close" });
  const info = el("div", { class: "tile-info box", hidden: true }, body, close);
  close.onclick = () => game.inspect(null);
  game.onInspect = (key) => {
    const tile = key ? game.shown.get(key) : undefined;
    const castle = game.castleAt(key);
    info.hidden = !tile && !castle;
    if (tile) body.replaceChildren(...tileLines(tile, game));
    else if (castle) body.replaceChildren(...castleLines(castle, game));
  };

  const control = (textContent: string, label: string, onclick: () => void): HTMLButtonElement => {
    const b = el("button", { type: "button", class: "quiet", textContent, title: label, onclick });
    b.setAttribute("aria-label", label);
    return b;
  };
  const extra: HTMLButtonElement[] = [];
  if (store.saves !== "none") {
    const saves = control("Saved maps", "Browse saved maps", () => savesModal(root, store, game));
    saves.setAttribute("aria-haspopup", "dialog");
    extra.push(saves);
  }
  if (store.saves === "manage") {
    const clear = control("Clear map", "Clear the live map and start a new one", () => clearMapModal(root, store, game));
    clear.setAttribute("aria-haspopup", "dialog");
    extra.push(clear);
  }
  const controls = el(
    "div",
    { class: "map-controls" },
    control("-", "Zoom out", () => game.zoom(0.8)),
    control("Fit", "Show the whole map", () => game.fitAll()),
    control("+", "Zoom in", () => game.zoom(1.25)),
    control("Redraw", "Redraw the map", () => game.redraw()),
    ...extra,
  );
  root.append(info, controls);

  // the roster can leave a saved map too, not only the banner's own button
  game.onView = (saved) => {
    if (!saved) root.querySelector(".save-banner")?.remove();
  };
}

function clearMapModal(root: HTMLElement, store: Store, game: Game): void {
  if (root.querySelector(".clear-map-modal")) return;
  const previousFocus = document.activeElement as HTMLElement | null;
  const keep = el("input", { type: "checkbox", checked: true });
  const label = el("input", { placeholder: "Save name (optional)", maxLength: 40 });
  label.setAttribute("aria-label", "Name of the saved copy");
  const labelRow = el("p", {}, label);
  keep.onchange = () => {
    labelRow.hidden = !keep.checked;
  };
  const status = el("p", { class: "err" });
  status.setAttribute("role", "status");
  const confirm = el("button", { type: "button", class: "danger", textContent: "Clear map" });
  const cancel = el("button", { type: "button", class: "quiet", textContent: "Cancel" });
  const panel = el(
    "div",
    { class: "box" },
    el("h1", { id: "clear-map-title", textContent: "Start a new map" }),
    el("p", { textContent: "Clear every claimed hex on the live map and start fresh around the three castles. Existing saved maps are kept." }),
    el("label", { class: "enemy-choice" }, keep, el("span", { textContent: "Save a copy in Saved maps first" })),
    labelRow,
    status,
    el("div", { class: "row" }, confirm, cancel),
  );
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "clear-map-title");
  const modal = el("div", { class: "modal clear-map-modal" }, panel);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && !confirm.disabled) dismiss();
  };
  function dismiss(): void {
    document.removeEventListener("keydown", onKey);
    modal.remove();
    previousFocus?.focus();
  }
  cancel.onclick = dismiss;
  modal.onclick = (e) => {
    if (e.target === modal && !confirm.disabled) dismiss();
  };
  confirm.onclick = async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    confirm.textContent = "Clearing...";
    status.textContent = "";
    try {
      await api("/world/clear", "POST", { save: keep.checked, label: label.value });
      if (!store.connected) store.apply({ t: "map", tiles: [], reset: true, done: true });
      game.view(null);
      game.fitAll();
      dismiss();
    } catch (e) {
      confirm.disabled = false;
      cancel.disabled = false;
      confirm.textContent = "Clear map";
      status.textContent = (e as Error).message;
    }
  };
  document.addEventListener("keydown", onKey);
  root.append(modal);
  cancel.focus();
}

function showSave(root: HTMLElement, game: Game, save: WorldSave, tiles: WorldTile[]): void {
  root.querySelector(".save-banner")?.remove();
  const back = el("button", { type: "button", textContent: "Back to live map" });
  const banner = el("div", { class: "save-banner box" }, el("span", { textContent: `Viewing save: ${save.label} (${date(save.created)})` }), back);
  back.onclick = () => game.view(null);
  game.view(tiles, save.layout);
  root.append(banner);
}

export function savesModal(root: HTMLElement, store: Store, game: Game): void {
  if (root.querySelector(".saves-modal")) return;
  const previousFocus = document.activeElement as HTMLElement | null;
  const watch = store.watchToken ? `?watch=${encodeURIComponent(store.watchToken)}` : "";
  const list = el("ul", { class: "list" });
  const status = el("p", { class: "dim", textContent: "Loading saves..." });
  status.setAttribute("role", "status");
  const say = (text: string, error = false): void => {
    status.className = error ? "err" : "dim";
    status.textContent = text;
  };

  const load = async (): Promise<void> => {
    const { saves } = await api<{ saves: WorldSave[] }>(`/world/saves${watch}`);
    say(saves.length ? "" : "No saves yet. The first is made when a new month begins.");
    list.replaceChildren(
      ...saves.map((s) => {
        const open = el("button", { type: "button", class: "quiet", textContent: "View" });
        open.setAttribute("aria-label", `View ${s.label}`);
        open.onclick = async () => {
          open.disabled = true;
          try {
            const data = await api<{ save: WorldSave; tiles: WorldTile[] }>(`/world/saves/${s.id}${watch}`);
            dismiss();
            showSave(root, game, data.save, data.tiles);
          } catch (e) {
            open.disabled = false;
            say((e as Error).message, true);
          }
        };
        return el("li", {}, el("span", { textContent: `${s.label} · ${date(s.created)} · ${count(s.tiles, "hex", "hexes")}` }), open);
      }),
    );
  };

  const manage: HTMLElement[] = [];
  if (store.saves === "manage") {
    const name = el("input", { placeholder: "Name (optional)", maxLength: 40 });
    name.setAttribute("aria-label", "Name of the new save");
    const save = el("button", { textContent: "Save now" });
    const form = el("form", { class: "row" }, el("div", { class: "grow" }, name), save);
    form.onsubmit = async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        await api("/world/saves", "POST", { label: name.value });
        name.value = "";
        await load();
      } catch (x) {
        say((x as Error).message, true);
      } finally {
        save.disabled = false;
      }
    };
    manage.push(form);
  }

  const close = el("button", { type: "button", class: "quiet", textContent: "Back to the map" });
  const panel = el(
    "div",
    { class: "box" },
    el("h1", { id: "saves-title", textContent: "Saved maps" }),
    el("p", { textContent: "A copy of the world is kept every month. Viewing one never changes the live map." }),
    ...manage,
    status,
    list,
    close,
  );
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "saves-title");
  const modal = el("div", { class: "modal saves-modal" }, panel);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") dismiss();
  };
  function dismiss(): void {
    document.removeEventListener("keydown", onKey);
    modal.remove();
    previousFocus?.focus();
  }
  close.onclick = dismiss;
  modal.onclick = (e) => {
    if (e.target === modal) dismiss();
  };
  document.addEventListener("keydown", onKey);
  root.append(modal);
  close.focus();
  load().catch((e: Error) => say(e.message, true));
}
