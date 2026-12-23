import type { AgentState } from "../../shared/protocol";
import { ago, api, el } from "./dom";
import { describe } from "./game/describe";
import type { Store } from "./store";
import { observeSize } from "./resize";

export interface Battlefield {
  select(id: string | null): void;
  onSelect: (id: string | null) => void;
}

export interface Appearance {
  portrait(agent: AgentState): HTMLCanvasElement;
  classLabel(agent: AgentState): string;
  /** Wording for modes that are not a battle. */
  describe?(agent: AgentState): string;
  stats?(busy: number, resting: number): string;
  kills?(count: number): string;
}

const RANK: Record<string, number> = { waiting: 0, working: 1, stale: 2, idle: 3 };

export class Hud {
  private roster: HTMLElement;
  private stats: HTMLElement;
  private dot: HTMLElement;
  private selected: string | null = null;
  private selectionPanel: HTMLElement;
  private removing = false;
  private removeError = "";

  constructor(
    root: HTMLElement,
    private store: Store,
    private game: Battlefield,
    private appearance: Appearance,
    actions: HTMLElement[] = [],
  ) {
    this.dot = el("span", { class: "dot", title: "Connection" });
    this.stats = el("span", { class: "stats dim" });
    const toggle = el("button", { class: "quiet", textContent: "Heroes" });
    this.roster = el("div", { class: "roster box" });
    this.roster.hidden = window.innerWidth < 700;
    toggle.setAttribute("aria-expanded", String(!this.roster.hidden));
    toggle.onclick = () => {
      this.roster.hidden = !this.roster.hidden;
      toggle.setAttribute("aria-expanded", String(!this.roster.hidden));
    };
    const bar = el(
      "div",
      { class: "topbar" },
      el("div", { class: "title box" }, this.dot, el("b", { textContent: "FANTASY AGENTS" }), this.stats),
      ...actions,
      toggle,
    );
    this.selectionPanel = el("div", { class: "agent-actions box", hidden: true });
    root.append(bar, this.roster, this.selectionPanel);
    // The bar wraps onto a second row on narrow screens, so the roster hangs below wherever it ends.
    const place = () => root.style.setProperty("--hud-top", `${bar.offsetTop + bar.offsetHeight}px`);
    observeSize(bar, place);
    place();
    game.onSelect = (id) => {
      this.selected = id;
      this.removeError = "";
      // on phones the roster would cover the hero's speech bubble, so it stays as it was
      if (id && window.innerWidth >= 700) this.roster.hidden = false;
      this.render();
    };
    store.onChange(() => this.render());
    setInterval(() => this.render(), 1000);
    this.render();
  }

  private render(): void {
    const list = [...this.store.agents.values()].sort(
      (a, b) => RANK[a.status] - RANK[b.status] || a.pc.localeCompare(b.pc) || a.since - b.since,
    );
    const fighting = list.filter((a) => a.status === "working" || a.status === "waiting").length;
    this.dot.classList.toggle("on", this.store.connected);
    this.dot.title = this.store.connected ? "Connected" : "Reconnecting";
    this.stats.textContent = this.store.denied
      ? "access revoked"
      : this.appearance.stats?.(fighting, list.length - fighting) ?? `${fighting} in battle / ${list.length - fighting} in village`;

    const now = this.store.now();
    const rows = list.map((a) => {
      const icon = this.appearance.portrait(a);
      const doing = this.appearance.describe?.(a) ?? describe(a);
      const kills = this.appearance.kills?.(a.kills) ?? `${a.kills} slain`;
      const row = el(
        "button",
        { class: `hero${a.id === this.selected ? " sel" : ""}` },
        icon,
        el("span", { class: "name", textContent: `${a.name || a.project || "unknown"} @ ${a.pc}` }),
        el("span", { class: "time", textContent: ago(now - a.since) }),
        el("span", {
          class: `what ${a.status}`,
          textContent: `${this.appearance.classLabel(a)} (${a.agent}) - ${doing}${a.status === "working" && a.kills ? ` - ${kills}` : ""}`,
        }),
      );
      row.title = `Owner: ${a.owner} · ${a.project}`;
      row.onclick = () => {
        this.selected = this.selected === a.id ? null : a.id;
        this.removeError = "";
        this.game.select(this.selected);
        this.render();
      };
      return row;
    });
    this.roster.replaceChildren(
      ...(rows.length ? rows : [el("div", { class: "empty", textContent: "The village is quiet. Connect a PC to summon heroes." })]),
    );
    const selected = this.selected ? this.store.agents.get(this.selected) : undefined;
    const canRemove = !!selected && selected.status === "idle" && !!this.store.memberId && selected.ownerId === this.store.memberId;
    this.selectionPanel.hidden = !canRemove;
    if (canRemove && selected) {
      const remove = el("button", { class: "danger", textContent: this.removing ? "Removing..." : "Remove resting agent", disabled: this.removing });
      remove.onclick = async () => {
        if (this.removing) return;
        this.removing = true;
        this.removeError = "";
        this.render();
        try {
          await api(`/agents/${encodeURIComponent(selected.id)}`, "DELETE");
          this.store.agents.delete(selected.id);
          this.selected = null;
          this.game.select(null);
          this.store.emit();
        } catch (error) { this.removeError = (error as Error).message; }
        finally { this.removing = false; this.render(); }
      };
      this.selectionPanel.replaceChildren(
        el("p", {}, el("b", { textContent: selected.name || selected.project || selected.pc })),
        el("p", { class: "dim", textContent: "Resting in the village. If this session starts working again, its hero returns." }),
        remove,
        ...(this.removeError ? [el("p", { class: "err", textContent: this.removeError })] : []),
      );
    }
  }
}
