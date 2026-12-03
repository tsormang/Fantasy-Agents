import type { Activity, AgentKind, AgentState } from "../../shared/protocol";
import type { Store } from "./store";

const CAST: [AgentKind, string, string, string][] = [
  ["claude", "Forge-PC", "George", "fantasy-agents"],
  ["claude", "Forge-PC", "George", "storefront"],
  ["codex", "Forge-PC", "George", "billing-api"],
  ["cursor", "Laptop", "George", "mobile-app"],
  ["claude", "Tower", "Maria", "data-pipeline"],
  ["codex", "Tower", "Maria", "infra"],
  ["cursor", "Studio-Mac", "Nikos", "landing-page"],
];
const ACTS: Activity[] = ["edit", "edit", "command", "search", "read", "web", "subagent", "think"];

/** Scripted fake agents so the battlefield can be seen without any connected PC. */
export function startDemo(store: Store): void {
  const now = Date.now();
  const agents: AgentState[] = CAST.map(([agent, pc, owner, project], i) => ({
    id: `demo-${i}`,
    agent,
    pc,
    pcId: `pc-${pc}`,
    owner,
    project,
    // Keep everyone working so enemies (and bosses) stay on the field.
    status: "working",
    activity: "think",
    // First three are past the 10-minute boss timer so Quaternius giants appear in /arena?demo.
    // Next two are past the 5-minute slime timer.
    since: now - (i < 3 ? 12 * 60_000 : i < 5 ? 6 * 60_000 : 90_000),
    last: now,
    kills: 8 + i * 2,
  }));
  store.connected = true;
  store.apply({ t: "snapshot", agents, now });

  setInterval(() => {
    const a = agents[(Math.random() * agents.length) | 0]!;
    const t = Date.now();
    const roll = Math.random();
    const bossCast = a.id === "demo-0" || a.id === "demo-1" || a.id === "demo-2";

    // Boss showcase agents never idle — otherwise their giants flee and the timer resets.
    if (!bossCast && a.status === "working" && roll < 0.04) {
      a.status = "waiting";
    } else if (a.status === "waiting" && roll < 0.55) {
      a.status = "working";
    } else {
      a.activity = ACTS[(Math.random() * ACTS.length) | 0]!;
      a.kills += 1;
    }
    // Never rewrite `since` — that is what gates slime/boss spawns.
    a.last = t;
    store.apply({ t: "agent", agent: { ...a }, now: t });
  }, 900);
}
