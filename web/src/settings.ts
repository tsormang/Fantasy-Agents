import { el } from "./dom";
import { creditsContent } from "./credits";
import { getEnemyPreferences, parseEnemyPreferences, saveEnemyPreferences } from "./enemy-preferences";
import { ENEMY_CATALOG } from "./game/enemy-catalog";
import { arena, lite, world } from "./mode";
import { effectsOn, setEffects } from "./world/effects";
import { type SettingsFolder, parseSettingsDocument, readFolderSettings, rememberedSettingsFolder, settingsDocument, writeFolderSettings } from "./settings-file";

const GROUPS = [
  { name: "Tiny Swords", options: [{ id: "raider", name: "Raider" }, { id: "lancer", name: "Lancer" }] },
  ...[...new Set(ENEMY_CATALOG.map((e) => e.pack))].map((pack) => ({ name: pack, options: ENEMY_CATALOG.filter((e) => e.pack === pack).map((e) => ({ id: e.id as string, name: e.name.replace(/[_-]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2") })) })),
  { name: "Timed bosses", options: [{ id: "slime", name: "Mystic Woods slime · after 5 minutes" }, { id: "boss", name: "Black knight · after 10 minutes" }] },
];
const IDS = GROUPS.flatMap((g) => g.options.map((e) => e.id));
type PickerWindow = Window & { showDirectoryPicker?: (options: { id: string; mode: "readwrite" }) => Promise<SettingsFolder> };

export function settingsModal(root: HTMLElement): void {
  if (root.querySelector(".settings-modal")) return;
  const previousFocus = document.activeElement as HTMLElement | null;
  let draft = new Set(getEnemyPreferences().disabled);
  let folder: SettingsFolder | null = null;
  let dirty = false;
  let editRevision = 0;
  let closed = false;
  let saving = false;
  const status = el("p", { class: "dim", textContent: "Changes apply to this browser's full-graphics battlefield when you save." });
  status.setAttribute("role", "status");
  const count = el("span", { class: "dim" });
  const controls = new Map<string, HTMLInputElement>();
  const groupControls: { input: HTMLInputElement; ids: string[] }[] = [];
  const names: { label: HTMLElement; text: string; details: HTMLDetailsElement }[] = [];
  const value = () => ({ version: 1 as const, disabled: [...draft] });
  const refresh = () => {
    controls.forEach((input, id) => { input.checked = !draft.has(id); });
    groupControls.forEach(({ input, ids }) => {
      const enabled = ids.filter((id) => !draft.has(id)).length;
      input.checked = enabled === ids.length;
      input.indeterminate = enabled > 0 && enabled < ids.length;
    });
    count.textContent = `${IDS.filter((id) => !draft.has(id)).length} / ${IDS.length} enabled`;
  };
  const changed = () => { editRevision++; dirty = true; refresh(); status.className = "dim"; status.textContent = "Unsaved changes. Save to apply your enemy selection."; };
  const groups = GROUPS.map((group) => {
    const details = el("details", { open: group.name !== "Ninja Adventure", class: "enemy-group" });
    const all = el("input", { type: "checkbox" });
    all.setAttribute("aria-label", `Enable all ${group.name} enemies`);
    all.onchange = () => { for (const e of group.options) all.checked ? draft.delete(e.id) : draft.add(e.id); changed(); };
    groupControls.push({ input: all, ids: group.options.map((e) => e.id) });
    const rows = group.options.map((enemy) => {
      const input = el("input", { type: "checkbox" });
      input.onchange = () => { input.checked ? draft.delete(enemy.id) : draft.add(enemy.id); changed(); };
      controls.set(enemy.id, input);
      const label = el("label", { class: "enemy-choice" }, input, el("span", { textContent: enemy.name }));
      names.push({ label, text: `${group.name} ${enemy.name}`.toLowerCase(), details });
      return label;
    });
    details.append(el("summary", { textContent: `${group.name} (${group.options.length})` }),
      el("label", { class: "enemy-choice enemy-group-all" }, all, "Enable whole group"), el("div", { class: "enemy-choices" }, ...rows));
    return details;
  });
  const all = el("button", { type: "button", class: "quiet", textContent: "Enable all" });
  const none = el("button", { type: "button", class: "quiet", textContent: "Disable all" });
  all.onclick = () => { draft.clear(); changed(); };
  none.onclick = () => { draft = new Set([...draft, ...IDS]); changed(); };
  const search = el("input", { type: "search", placeholder: "Search enemies" });
  search.setAttribute("aria-label", "Search enemies");
  search.oninput = () => {
    const term = search.value.trim().toLowerCase();
    for (const row of names) { row.label.hidden = !!term && !row.text.includes(term); if (term && !row.label.hidden) row.details.open = true; }
    for (const group of groups) group.hidden = !!term && !names.some((r) => r.details === group && !r.label.hidden);
  };
  const folderLabel = el("p", { class: "dim", textContent: "Local file: .fantasy-agents/settings.json in your home folder. Choose that folder once to enable local file saving." });
  const save = el("button", { type: "button", textContent: "Save changes" });
  const choose = el("button", { type: "button", class: "quiet", textContent: "Choose local folder" });
  const download = el("button", { type: "button", class: "quiet", textContent: "Export settings.json" });
  const load = el("input", { type: "file", accept: ".json,application/json" });
  load.setAttribute("aria-label", "Load settings.json");
  const reportError = (error: unknown) => { status.textContent = (error as Error).message || "Could not save settings."; status.className = "err"; };
  const apply = (selection = value()) => {
    const persisted = saveEnemyPreferences(selection); dirty = false; status.className = "dim"; return persisted;
  };
  const doSave = async (chooseFolder = false) => {
    if (saving) return;
    const selection = value();
    const revision = editRevision;
    saving = true; save.disabled = true; choose.disabled = true;
    try {
      if (chooseFolder) {
        const picker = (window as PickerWindow).showDirectoryPicker;
        if (!picker) throw new Error("This browser cannot save directly to folders. Export settings.json and save it in .fantasy-agents instead.");
        folder = await picker.call(window, { id: "fantasy-agents-settings", mode: "readwrite" });
      }
      const persisted = apply(selection);
      if (folder) {
        if (await folder.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("Applied in this browser. Folder permission was not granted; settings.json was not saved.");
        await writeFolderSettings(folder, selection);
        await rememberedSettingsFolder(folder).catch(() => null);
        folderLabel.textContent = `Local folder: ${folder.name} — settings.json`;
        status.textContent = `Applied and saved to ${folder.name}\\settings.json.`;
      } else {
        status.textContent = persisted ? "Saved in this browser. Choose local folder to also save settings.json in .fantasy-agents." : "Applied for this visit. Browser storage is unavailable; save to a folder or export settings.json to keep these choices.";
      }
    } catch (error) {
      if ((error as DOMException).name === "AbortError") status.textContent = "Folder selection cancelled. Choose a folder or save in this browser.";
      else reportError(error);
    } finally {
      if (editRevision !== revision) { dirty = true; status.textContent = "Previous selection saved. Your latest changes are still unsaved."; }
      saving = false; save.disabled = false; choose.disabled = false;
    }
  };
  save.onclick = () => void doSave();
  choose.onclick = () => void doSave(true);
  choose.hidden = !(window as PickerWindow).showDirectoryPicker;
  download.onclick = () => {
    const blob = new Blob([settingsDocument("{}", value())], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: "settings.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    apply(); status.textContent = "Applied in this browser. Save the exported settings.json in your .fantasy-agents folder.";
  };
  load.onchange = async () => {
    const file = load.files?.[0];
    if (!file) return;
    try {
      if (file.size > 100_000) throw new Error("Settings file is too large.");
      const doc = parseSettingsDocument(await file.text());
      draft = new Set(parseEnemyPreferences(doc.enemies).disabled);
      apply(); refresh(); status.textContent = "Enemy choices loaded and applied. Save changes to update your linked local file.";
    } catch (error) { reportError(error); }
    load.value = "";
  };
  const enemies = el("div", { id: "settings-enemies" },
    el("p", { textContent: "Choose the creatures that can appear. Disabled enemies already on the field disappear when you save. You can turn off normal enemies and timed bosses independently." }),
    ...(lite
      ? [el("p", { class: "dim", textContent: "These choices affect full graphics. Lite graphics keeps its original small enemy set." })]
      : []),
    ...(arena
      ? [el("p", { class: "dim", textContent: "These choices affect full graphics. Arena (3D) uses its own small procedural enemy set." })]
      : []),
    ...(world
      ? [el("p", { class: "dim", textContent: "These choices affect full graphics. The world map has no enemies." })]
      : []),
    el("div", { class: "row" }, search, all, none, count), ...groups,
    el("div", { class: "settings-save" }, el("div", { class: "row" }, save, choose, download), folderLabel,
      el("label", {}, "Import a saved selection: ", load), status),
  );
  const credits = el("div", { id: "settings-credits", hidden: true }, creditsContent());
  const enemyTab = el("button", { type: "button", textContent: "Enemies" });
  const creditsTab = el("button", { type: "button", class: "quiet", textContent: "Credits" });
  const tabs = [enemyTab, creditsTab]; const panels = [enemies, credits];
  const select = (selected: number) => tabs.forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i === selected)); tab.setAttribute("aria-pressed", String(i === selected));
    tab.tabIndex = i === selected ? 0 : -1; panels[i].hidden = i !== selected;
  });
  tabs.forEach((tab, i) => {
    tab.id = `settings-tab-${i}`;
    tab.setAttribute("role", "tab"); tab.setAttribute("aria-controls", panels[i].id);
    panels[i].setAttribute("role", "tabpanel"); panels[i].setAttribute("aria-labelledby", tab.id);
    tab.onclick = () => select(i);
    tab.onkeydown = (event) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - i; select(next); tabs[next].focus();
      }
    };
  });
  const tabBar = el("div", { class: "row setup-tabs" }, ...tabs); tabBar.setAttribute("role", "tablist");
  const close = el("button", { type: "button", class: "quiet", textContent: "Back to battlefield" });
  const effects = el("input", { type: "checkbox", checked: effectsOn() });
  effects.onchange = () => setEffects(effects.checked);
  const mapSettings = world
    ? [el("label", { class: "enemy-choice" }, effects, el("span", { textContent: "World map effects: waves, smoke, windmills, flags and other small movements. Turn off to save power, for example on a TV. Changes at once, in this browser only." }))]
    : [];
  const panel = el("div", { class: "box settings-box" }, el("h1", { id: "settings-title", textContent: "Settings" }), ...mapSettings, tabBar, enemies, credits, close);
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "settings-title");
  const modal = el("div", { class: "modal settings-modal" }, panel);
  const dismiss = () => { closed = true; document.removeEventListener("keydown", onKey); modal.remove(); previousFocus?.focus(); };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); dismiss(); }
    if (event.key === "Tab") {
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>("a, button, input, summary")).filter((c) => c.offsetParent !== null && c.tabIndex >= 0 && !(c as HTMLButtonElement).disabled);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  close.onclick = dismiss;
  modal.onclick = (event) => { if (event.target === modal) dismiss(); };
  select(0); refresh(); root.append(modal); document.addEventListener("keydown", onKey); enemyTab.focus();
  void rememberedSettingsFolder().then(async (saved) => {
    if (closed || !saved) return;
    folder = saved; folderLabel.textContent = `Local folder: ${folder.name} — settings.json`;
    if (await folder.queryPermission({ mode: "readwrite" }) !== "granted") return;
    const stored = await readFolderSettings(folder);
    if (stored && editRevision === 0 && !dirty && !closed && !saving) { draft = new Set(stored.disabled); apply(); refresh(); status.textContent = "Loaded enemy choices from your local settings.json."; }
  }).catch(() => { /* The dialog still works without remembered folder access. */ });
}
