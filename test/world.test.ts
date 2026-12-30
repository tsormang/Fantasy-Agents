import { SELF, env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_KINDS, type AgentKind, type ServerMsg, type WorldTile } from "../shared/protocol";
import { isModel, modelLabel } from "../shared/models";
import { type PlacedTile, CASTLES, LAYOUT, MAX_FIELDS, hexDistance, hexKey, levelOf, placeField, placeTile } from "../shared/world";

const BASE = "https://world.test";
const realm = () => env.REALM.get(env.REALM.idFromName("realm"));
let client = 0;
beforeEach(() => { client++; });

async function api(path: string, init: { method?: string; cookie?: string; bearer?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "CF-Connecting-IP": `198.51.100.${client}` };
  if (init.cookie) headers.Cookie = init.cookie;
  if (init.bearer) headers.Authorization = `Bearer ${init.bearer}`;
  const res = await SELF.fetch(`${BASE}/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: res.status, data: (await res.json()) as any, cookie: res.headers.get("Set-Cookie")?.split(";")[0] };
}

async function setup(pc = "Map-PC") {
  const cookie = (await api("/admin/login", { body: { token: "test-admin-token" } })).cookie!;
  const pair = await api("/pair", { cookie, method: "POST" });
  const device = (await api("/connect", { body: { code: pair.data.code, pc } })).data as { token: string; deviceId: string };
  const send = (session: string, event: string, extra: object = {}) =>
    api("/events", { bearer: device.token, body: { v: 2, agent: "claude", session, event, project: "map-project", ...extra } });
  const id = (session: string) => `${device.deviceId}:claude:${session}`;
  const tile = async (session: string): Promise<WorldTile | undefined> => (await liveMap(cookie)).find((t) => t.agentId === id(session));
  return { cookie, device, send, id, tile };
}

async function watch(query: string, cookie?: string) {
  const res = await SELF.fetch(`${BASE}/api/ws${query}`, { headers: { Upgrade: "websocket", ...(cookie ? { Cookie: cookie } : {}) } });
  const ws = res.webSocket!;
  const msgs: ServerMsg[] = [];
  ws.addEventListener("message", (e) => { msgs.push(JSON.parse(e.data as string)); });
  ws.accept();
  await tick();
  return { msgs, ws };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

async function liveMap(cookie: string): Promise<WorldTile[]> {
  const v = await watch("?map=1", cookie);
  v.ws.close();
  return v.msgs.flatMap((m) => (m.t === "map" ? m.tiles : []));
}

const TOOL = { activity: "edit" };

describe("placement", () => {
  const castles = Object.values(CASTLES);
  const grow = (count: number, kinds: readonly AgentKind[] = AGENT_KINDS): PlacedTile[] => {
    const tiles: PlacedTile[] = [];
    for (let i = 0; i < count; i++) {
      const [pcId, agent] = [`pc${i % 2}`, kinds[i % kinds.length]];
      tiles.push({ ...placeTile(tiles, pcId, agent), pcId, agent, settled: true });
    }
    return tiles;
  };

  it("puts the castles 4 to 6 hexes apart", () => {
    for (const a of castles) for (const b of castles) if (a !== b) expect([4, 5, 6]).toContain(hexDistance(a, b));
  });

  it("grows each program's land out of its own castle, without reusing a hex", () => {
    const tiles = grow(90);
    expect(new Set([...castles, ...tiles].map((t) => hexKey(t.q, t.r))).size).toBe(93);
    tiles.forEach((t, i) => {
      const own = [CASTLES[t.agent], ...tiles.slice(0, i).filter((b) => b.agent === t.agent)];
      expect(own.some((b) => hexDistance(b, t) === 1)).toBe(true);
      // nobody settles at the foot of a rival's castle
      for (const kind of AGENT_KINDS) if (kind !== t.agent) expect(hexDistance(CASTLES[kind], t)).toBeGreaterThan(1);
    });
  });

  it("makes every pair of rivals meet early", () => {
    const tiles = grow(45);
    for (const [a, b] of [["claude", "codex"], ["codex", "cursor"], ["claude", "cursor"]])
      expect(tiles.some((s) => s.agent === a && tiles.some((t) => t.agent === b && hexDistance(s, t) === 1)), `${a} and ${b}`).toBe(true);
  });

  it("still finds land for a program that rivals have closed in", () => {
    const wall: PlacedTile[] = [];
    for (let q = -6; q <= 6; q++)
      for (let r = -6; r <= 6; r++) {
        const n = hexDistance({ q, r }, CASTLES.claude);
        if (n === 1 || n === 2) wall.push({ q, r, pcId: "a", agent: n === 1 ? "claude" : "codex", settled: true });
      }
    const spot = placeTile(wall, "a", "claude");
    expect([...castles, ...wall].some((t) => hexKey(t.q, t.r) === hexKey(spot.q, spot.r))).toBe(false);
  });

  it("puts a sub-agent's field beside the hex of its session when there is room", () => {
    const home = placeTile([], "a", "claude");
    const tiles: PlacedTile[] = [{ ...home, pcId: "a", agent: "claude", settled: false }];
    for (let i = 0; i < 3; i++) {
      const field = placeField(tiles, "claude", home);
      expect(hexDistance(field, home)).toBe(1);
      expect([...castles, ...tiles].some((t) => hexKey(t.q, t.r) === hexKey(field.q, field.r))).toBe(false);
      tiles.push({ ...field, pcId: "a", agent: "claude", settled: false });
    }
  });

  it("levels up with tool calls", () => {
    expect([1, 24, 25, 99, 100].map(levelOf)).toEqual([1, 1, 2, 2, 3]);
  });
});

describe("world map", () => {
  it("claims one hex per session, settles it, and upgrades the same hex when the session resumes", async () => {
    const m = await setup();
    await m.send("one", "working");
    const claimed = (await m.tile("one"))!;
    expect(claimed).toMatchObject({ state: "working", work: 0, tasks: 0, agent: "claude", project: "map-project", pc: "Map-PC" });
    await m.send("one", "activity", TOOL);
    await m.send("one", "activity", { activity: "think" });
    await m.send("one", "idle");
    expect(await m.tile("one")).toMatchObject({ q: claimed.q, r: claimed.r, state: "settled", work: 1, tasks: 1 });

    // the hero leaves; the land and the hero's name stay
    await m.send("one", "end");
    expect(await m.tile("one")).toMatchObject({ state: "settled", name: claimed.name });
    await m.send("one", "activity", TOOL);
    expect(await m.tile("one")).toMatchObject({ q: claimed.q, r: claimed.r, state: "working", work: 2, tasks: 1, name: claimed.name });
    await m.send("one", "end");
    expect(await m.tile("one")).toMatchObject({ state: "settled", work: 2, tasks: 2 });
  });

  it("keeps the last known model on the hex, through events and sessions that do not name one", async () => {
    const m = await setup();
    await m.send("model", "working");
    expect((await m.tile("model"))!.model).toBeNull();
    await m.send("model", "activity", { ...TOOL, model: "sonnet-5.6" });
    await m.send("model", "activity", TOOL);
    expect((await m.tile("model"))!.model).toBe("sonnet-5.6");
    // a switch reaches the map even when it arrives with a heartbeat
    await m.send("model", "activity", { activity: "think", model: "opus-5.6" });
    expect((await m.tile("model"))!.model).toBe("opus-5.6");
    await m.send("model", "end");
    await m.send("model", "working");
    expect((await m.tile("model"))!.model).toBe("opus-5.6");
    // anything that is not a known public name is dropped, not stored
    await m.send("model", "activity", { ...TOOL, model: "acme-secret-model" });
    expect((await m.tile("model"))!.model).toBe("opus-5.6");
  });

  it("accepts and labels only known model names", () => {
    expect(["opus-5.6", "sol-6.2", "gpt-5.5", "haiku"].map(modelLabel)).toEqual(["Opus 5.6", "GPT-6.2 Sol", "GPT-5.5", "Haiku"]);
    for (const bad of ["", "acme", "opus-", "opus-5.6-acme", "Opus-5", "opus-123", null, 5]) {
      expect(isModel(bad)).toBe(false);
      expect(modelLabel(bad)).toBe("");
    }
  });

  it("releases a hex when the task finished without using a tool", async () => {
    const m = await setup();
    await m.send("chat", "working");
    expect(await m.tile("chat")).toBeDefined();
    const v = await watch("?map=1", m.cookie);
    await m.send("chat", "idle");
    await tick();
    expect(v.msgs.some((x) => x.t === "tileGone")).toBe(true);
    v.ws.close();
    expect(await m.tile("chat")).toBeUndefined();
  });

  it("settles the hex of a session that went silent", async () => {
    const m = await setup();
    await m.send("silent", "activity", TOOL);
    await runInDurableObject(realm(), (_o, state) => {
      state.storage.sql.exec("UPDATE agents SET last = ? WHERE id = ?", Date.now() - 31 * 60_000, m.id("silent"));
    });
    await runDurableObjectAlarm(realm());
    expect(await m.tile("silent")).toMatchObject({ state: "settled", tasks: 1 });
  });

  it("plants one field per sub-agent, up to a limit, and finishes them with the task", async () => {
    const m = await setup();
    const sub = (name: string) => m.send("boss", "activity", { activity: "subagent", sub: name });
    const fields = async () => (await liveMap(m.cookie)).filter((t) => t.parent === m.id("boss"));
    // the activity alone also covers tools that only manage sub-agents
    await m.send("boss", "activity", { activity: "subagent" });
    expect(await fields()).toHaveLength(0);
    await sub("one");
    await sub("one");
    await sub("two");
    expect(await fields()).toHaveLength(2);
    for (const f of await fields()) expect(f).toMatchObject({ state: "working", agent: "claude", project: "map-project" });
    for (let i = 0; i < MAX_FIELDS + 2; i++) await sub(`more-${i}`);
    expect(await fields()).toHaveLength(MAX_FIELDS);
    await m.send("boss", "end");
    expect((await fields()).every((f) => f.state === "settled")).toBe(true);
    expect(await m.tile("boss")).toMatchObject({ state: "settled", parent: null });

    await api(`/devices/${m.device.deviceId}`, { cookie: m.cookie, method: "DELETE" });
    const live = await liveMap(m.cookie);
    expect(JSON.stringify(live)).not.toContain(m.device.deviceId);
    expect(live.filter((t) => t.parent === "gone").length).toBeGreaterThanOrEqual(MAX_FIELDS);
  });

  it("moves an older map around the castles once, and keeps the old one as a save", async () => {
    const m = await setup();
    for (const s of ["old-a", "old-b"]) await m.send(s, "activity", TOOL);
    await m.send("old-a", "activity", { activity: "subagent", sub: "helper" });
    const before = await liveMap(m.cookie);
    await runInDurableObject(realm(), (o, state) => {
      const { sql } = state.storage;
      sql.exec("DELETE FROM world_meta WHERE key = 'layout'");
      // on the old map this was ordinary land
      sql.exec("UPDATE tiles SET q = ?, r = ? WHERE agent_id = ?", CASTLES.codex.q, CASTLES.codex.r, m.id("old-a"));
      (o as any).moveToCurrentLayout();
      (o as any).moveToCurrentLayout();
    });
    const after = await liveMap(m.cookie);
    expect(after.map((t) => t.agentId).sort()).toEqual(before.map((t) => t.agentId).sort());
    const spots = [...Object.values(CASTLES), ...after].map((t) => hexKey(t.q, t.r));
    expect(new Set(spots).size).toBe(spots.length);
    expect(Math.max(...after.map((t) => t.q))).toBeLessThan(1000);
    const saves = (await api("/world/saves", { cookie: m.cookie })).data.saves.filter((s: any) => s.label === "Before the three castles");
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ layout: 1, tiles: before.length });
    const manual = await api("/world/saves", { cookie: m.cookie, body: { label: "now" } });
    expect((await api(`/world/saves/${manual.data.id}`, { cookie: m.cookie })).data.save.layout).toBe(LAYOUT);
  });

  it("sends map messages only to viewers that asked for the map", async () => {
    const m = await setup();
    const plain = await watch("", m.cookie);
    const map = await watch("?map=1", m.cookie);
    await m.send("quiet", "activity", TOOL);
    await tick();
    expect(plain.msgs.every((x) => ["snapshot", "agent", "gone"].includes(x.t))).toBe(true);
    // the tile comes first, so the unit knows where to go
    expect(map.msgs.slice(-2).map((x) => x.t)).toEqual(["tile", "agent"]);
    plain.ws.close();
    map.ws.close();
  });

  it("keeps buildings but forgets names when a PC is removed, in old saves too", async () => {
    const m = await setup("Secret-PC");
    await m.send("gone", "activity", { ...TOOL, project: "secret-project" });
    await m.send("gone", "idle");
    const before = (await m.tile("gone"))!;
    const save = await api("/world/saves", { cookie: m.cookie, body: { label: "Before removal" } });
    expect(save.status).toBe(200);
    expect(JSON.stringify((await api(`/world/saves/${save.data.id}`, { cookie: m.cookie })).data)).toContain("secret-project");

    expect((await api(`/devices/${m.device.deviceId}`, { cookie: m.cookie, method: "DELETE" })).status).toBe(200);
    const live = await liveMap(m.cookie);
    expect(live.find((t) => t.q === before.q && t.r === before.r)).toMatchObject({ state: "settled", pc: "", pcId: "", owner: "", project: "" });
    const saved = (await api(`/world/saves/${save.data.id}`, { cookie: m.cookie })).data;
    for (const text of [JSON.stringify(live), JSON.stringify(saved)]) {
      expect(text).not.toContain("secret-project");
      expect(text).not.toContain("Secret-PC");
      expect(text).not.toContain(m.device.deviceId);
    }
  });
});

describe("saved maps", () => {
  it("keeps the finished month once, as it was before the first event of the new one", async () => {
    const m = await setup();
    await m.send("old-month", "activity", TOOL);
    await m.send("old-month", "idle");
    await runInDurableObject(realm(), (_o, state) => {
      state.storage.sql.exec("INSERT OR REPLACE INTO world_meta (key, value) VALUES ('month', '2020-02')");
    });
    await m.send("new-month", "working");
    await m.send("new-month", "activity", TOOL);
    const saves = (await api("/world/saves", { cookie: m.cookie })).data.saves.filter((s: any) => s.label === "February 2020");
    expect(saves).toHaveLength(1);
    expect(saves[0].kind).toBe("auto");
    const ids = (await api(`/world/saves/${saves[0].id}`, { cookie: m.cookie })).data.tiles.map((t: WorldTile) => t.agentId);
    expect(ids).toContain(m.id("old-month"));
    expect(ids).not.toContain(m.id("new-month"));
  });

  it("lets spectators read saves, but only the owner make them", async () => {
    const m = await setup();
    await m.send("seen", "activity", TOOL);
    const share = await api("/shares", { cookie: m.cookie, body: { label: "TV" } });
    expect((await api(`/world/saves?watch=${share.data.token}`)).status).toBe(200);
    expect((await api("/world/saves")).status).toBe(401);
    expect((await api("/world/saves?watch=wrong")).status).toBe(401);
    expect((await api("/world/saves", { body: { label: "x" } })).status).toBe(401);

    const invite = await api("/invites", { cookie: m.cookie, body: { note: "friend" } });
    const friend = await api("/join", { body: { code: invite.data.code, name: "Friend" } });
    expect((await api("/world/saves", { cookie: friend.cookie, body: { label: "x" } })).status).toBe(403);
    expect((await api("/world/saves/none", { cookie: friend.cookie })).status).toBe(404);
    expect((await api("/world/clear", { body: {} })).status).toBe(401);
    expect((await api("/world/clear", { cookie: friend.cookie, body: {} })).status).toBe(403);
  });

  it("lets the owner clear the live map, optionally saving a copy first", async () => {
    const m = await setup();
    await m.send("old", "activity", TOOL);
    await m.send("old", "idle");
    const v = await watch("?map=1", m.cookie);

    const cleared = await api("/world/clear", { cookie: m.cookie, body: { save: true, label: "Before restart" } });
    expect(cleared.status).toBe(200);
    expect(cleared.data.saveId).toBeTruthy();
    await tick();
    expect(v.msgs.some((x) => x.t === "map" && x.reset && x.done && x.tiles.length === 0)).toBe(true);
    v.ws.close();

    expect(await liveMap(m.cookie)).toEqual([]);
    const saved = await api(`/world/saves/${cleared.data.saveId}`, { cookie: m.cookie });
    expect(saved.status).toBe(200);
    expect(saved.data.save.label).toBe("Before restart");
    expect(saved.data.tiles.map((t: WorldTile) => t.agentId)).toContain(m.id("old"));

    // New work grows a fresh map and clearing without saving leaves saves untouched.
    await m.send("fresh", "activity", TOOL);
    expect(await liveMap(m.cookie)).toHaveLength(1);
    const plain = await api("/world/clear", { cookie: m.cookie, body: { save: false } });
    expect(plain.status).toBe(200);
    expect(plain.data.saveId).toBeNull();
    expect(await liveMap(m.cookie)).toEqual([]);
  });
});
