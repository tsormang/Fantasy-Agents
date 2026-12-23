import { SELF, env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ServerMsg, WorldTile } from "../shared/protocol";
import { isModel, modelLabel } from "../shared/models";
import { type PlacedTile, HEX_DIRS, hexDistance, hexKey, levelOf, placeTile } from "../shared/world";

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
  const grow = (order: [pc: string, agent: string][]): PlacedTile[] => {
    const tiles: PlacedTile[] = [];
    for (const [pcId, agent] of order) tiles.push({ ...placeTile(tiles, pcId, agent), pcId, agent, settled: true });
    return tiles;
  };
  const touches = (a: PlacedTile, list: PlacedTile[]) => list.some((b) => b !== a && hexDistance(a, b) === 1);

  it("starts beside the capital, never reuses a hex and always touches claimed land", () => {
    const tiles = grow(Array.from({ length: 60 }, (_, i) => [`pc${i % 3}`, ["claude", "codex", "cursor"][i % 3]]));
    expect(new Set([hexKey(0, 0), ...tiles.map((t) => hexKey(t.q, t.r))]).size).toBe(61);
    expect(hexDistance(tiles[0], { q: 0, r: 0 })).toBe(1);
    tiles.forEach((t, i) => {
      const before = new Set([hexKey(0, 0), ...tiles.slice(0, i).map((b) => hexKey(b.q, b.r))]);
      expect(HEX_DIRS.some(([dq, dr]) => before.has(hexKey(t.q + dq, t.r + dr)))).toBe(true);
    });
  });

  it("gives newcomers their own side of the capital and keeps each PC's land together", () => {
    const tiles = grow([["a", "claude"], ["b", "claude"], ["a", "claude"], ["b", "claude"], ["a", "claude"], ["b", "claude"]]);
    expect(hexDistance(tiles[0], tiles[1])).toBe(2);
    for (const t of tiles) expect(touches(t, tiles.filter((o) => o.pcId === t.pcId))).toBe(true);
  });

  it("prefers land beside the same agent type", () => {
    const tiles: PlacedTile[] = [
      { q: 1, r: 0, pcId: "a", agent: "claude", settled: true },
      { q: 0, r: 1, pcId: "a", agent: "claude", settled: true },
      { q: -1, r: 1, pcId: "a", agent: "codex", settled: true },
    ];
    const near = (agent: string) => {
      const spot = placeTile(tiles, "a", agent);
      return tiles.filter((t) => t.agent === agent && hexDistance(t, spot) === 1).length;
    };
    expect(near("claude")).toBeGreaterThan(0);
    expect(near("codex")).toBeGreaterThan(0);
  });

  it("still finds land for a PC that is boxed in", () => {
    const ring = HEX_DIRS.map(([q, r], i) => ({ q, r, pcId: i ? "b" : "a", agent: "claude", settled: true }));
    const outer: PlacedTile[] = [];
    for (let i = 0; i < 12; i++) outer.push({ ...placeTile([...ring, ...outer], "b", "claude"), pcId: "b", agent: "claude", settled: true });
    const all = [...ring, ...outer];
    expect(all.some((t) => hexKey(t.q, t.r) === hexKey(placeTile(all, "a", "claude").q, placeTile(all, "a", "claude").r))).toBe(false);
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
  });
});
