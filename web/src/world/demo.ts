// Scripted sessions for /world?demo. They follow the same claim, settle and level rules as the server.
import type { Activity, AgentKind, AgentState, WorldTile } from "../../../shared/protocol";
import { randomAgentName } from "../../../shared/names";
import { MAX_FIELDS, type PlacedTile, hexKey, placeField, placeTile } from "../../../shared/world";
import type { Store } from "../store";

const CAST: [AgentKind, string, string, string][] = [
  ["claude", "Forge-PC", "George", "fantasy-agents"],
  ["codex", "Forge-PC", "George", "billing-api"],
  ["cursor", "Laptop", "George", "mobile-app"],
  ["claude", "Tower", "Maria", "data-pipeline"],
  ["codex", "Tower", "Maria", "infra"],
  ["cursor", "Studio-Mac", "Nikos", "landing-page"],
];
/** Cursor runs models from every vendor; the last entry of each list shows the look of an unknown model. */
const MODELS: Record<AgentKind, (string | null)[]> = {
  claude: ["opus-5.6", "sonnet-5.6", "fable-5.2", "haiku-4.5", null],
  codex: ["sol-6.2", "astra-6.3", "terra-6.1", "luna-6", "gpt-5.5", null],
  cursor: ["composer-2.5", "grok-4.7", "gemini-4", "muse-1.0", "opus-5.6", "sol-6.2", null],
};
const COLORS: Record<string, string> = { "Forge-PC": "blue", Laptop: "yellow", Tower: "red", "Studio-Mac": "purple" };
const ACTS: Activity[] = ["edit", "edit", "command", "search", "read", "web", "subagent"];
/** Finished sessions already on the map, and the size at which sessions reuse their hex instead of claiming more. */
const SEEDED = 30;
const MAX_TILES = 90;

export function startWorldDemo(store: Store): void {
  const names = new Set<string>();
  const tiles = new Map<string, WorldTile>();
  let serial = 0;

  const newAgent = (slot: number, status: AgentState["status"]): AgentState => {
    const [agent, pc, owner, project] = CAST[slot % CAST.length];
    const name = randomAgentName("fantasy", names);
    names.add(name);
    const now = Date.now();
    const models = MODELS[agent];
    return {
      id: `demo-${serial}`, model: models[serial++ % models.length], agent, pc, pcId: `pc-${pc}`, pcColor: COLORS[pc], owner, name, project,
      status, activity: null, since: now, last: now, kills: 0,
    };
  };
  const placed = (): PlacedTile[] => [...tiles.values()].map((t) => ({ q: t.q, r: t.r, pcId: t.pcId, agent: t.agent, settled: t.state === "settled" }));
  const fieldsOf = (home: WorldTile): WorldTile[] => [...tiles.values()].filter((t) => t.parent === home.agentId);
  /** A sub-agent of the session on `home` leaves a field. */
  const plant = (home: WorldTile): WorldTile | null => {
    const n = fieldsOf(home).length;
    if (n >= MAX_FIELDS || tiles.size >= MAX_TILES) return null;
    const tile: WorldTile = { ...home, ...placeField(placed(), home.agent, home), agentId: `${home.agentId}:${n}`, parent: home.agentId, work: 0, tasks: 0 };
    tiles.set(hexKey(tile.q, tile.r), tile);
    return tile;
  };
  const claim = (a: AgentState, daysAgo = 0): WorldTile => {
    const spot = placeTile(placed(), a.pcId, a.agent);
    const tile: WorldTile = {
      ...spot, agentId: a.id, agent: a.agent, model: a.model, state: "working", name: a.name ?? "", project: a.project, pc: a.pc, pcId: a.pcId,
      pcColor: a.pcColor ?? null, owner: a.owner, work: 0, tasks: 0, founded: Date.now() - daysAgo * 86_400_000, settled: null,
    };
    tiles.set(hexKey(tile.q, tile.r), tile);
    return tile;
  };

  for (let i = 0; i < SEEDED; i++) {
    const tile = claim(newAgent(i * 5 + (i >> 2), "idle"), SEEDED - i);
    Object.assign(tile, { state: "settled", work: [6, 14, 38, 60, 130][(i * 3) % 5], tasks: 1 + (i % 6), settled: tile.founded + 3_600_000 });
    for (let n = i % 3; n > 0; n--) plant(tile);
  }
  const agents = CAST.map((_, i) => newAgent(i, "working"));
  const homes = agents.map((a, i) => Object.assign(claim(a), { work: i * 3 }));

  store.connected = true;
  store.apply({ t: "snapshot", agents: agents.map((a) => ({ ...a })), now: Date.now() });
  store.apply({ t: "map", tiles: [...tiles.values()].map((t) => ({ ...t })), reset: true, done: true });

  const publish = (i: number): void => {
    store.apply({ t: "tile", tile: { ...homes[i] } });
    store.apply({ t: "agent", agent: { ...agents[i] }, now: Date.now() });
  };

  setInterval(() => {
    const i = Math.floor(Math.random() * agents.length);
    const a = agents[i];
    const now = Date.now();
    a.last = now;
    if (a.status === "idle") {
      if (Math.random() < 0.6) return;
      if (tiles.size < MAX_TILES) {
        // this session ends, its hex stays, and a new one sets out from its castle
        store.apply({ t: "gone", id: a.id });
        agents[i] = newAgent(i, "working");
        homes[i] = claim(agents[i]);
      } else {
        Object.assign(a, { status: "working", activity: "think", since: now, kills: 0 });
        homes[i].state = "working";
      }
    } else if (a.status === "waiting") {
      if (Math.random() < 0.5) return;
      a.status = "working";
    } else if (Math.random() < 0.05) {
      a.status = "waiting";
    } else if (a.kills > 9 && Math.random() < 0.3) {
      Object.assign(a, { status: "idle", activity: null, since: now });
      Object.assign(homes[i], { state: "settled", tasks: homes[i].tasks + 1, settled: now });
      for (const f of fieldsOf(homes[i])) if (f.state === "working") store.apply({ t: "tile", tile: { ...Object.assign(f, { state: "settled", settled: now }) } });
    } else {
      a.activity = ACTS[Math.floor(Math.random() * ACTS.length)];
      a.kills += 1;
      homes[i].work += 1;
      const field = a.activity === "subagent" ? plant(homes[i]) : null;
      if (field) store.apply({ t: "tile", tile: { ...field } });
    }
    publish(i);
  }, 450);
}
