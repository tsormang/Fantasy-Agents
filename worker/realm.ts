import { DurableObject } from "cloudflare:workers";
import {
  type AgentState,
  type AgentKind,
  type ServerMsg,
  type WorldTile,
  AGENT_KINDS,
  DROP_BUSY_AFTER_MS,
  DROP_IDLE_AFTER_MS,
  PROTO,
  STALE_AFTER_MS,
  cleanName,
  parseEvent,
} from "../shared/protocol";
import { COOKIE, bearer, hashToken, newId, newToken, readCookie, sameOrigin, sessionCookie } from "./auth";
import type { Env } from "./index";
import { NAME_CATEGORIES, nameCategory, randomAgentName, type NameCategory } from "../shared/names";
import { isPcColor } from "../shared/colors";
import { LAYOUT, MAX_FIELDS, type PlacedTile, placeField, placeTile } from "../shared/world";
import { RequestError, SESSION_MAX_AGE_S, readBody as body } from "./security";

const PAIR_TTL_MS = 10 * 60_000;
const ALARM_EVERY_MS = 60_000;
const MAX_SOCKETS_PER_VIEWER = 16;
/** Tag of the live connections that show the world map. */
const MAP_TAG = "map";
/** Tiles per message and per stored row, well under the size limits of both. */
const TILE_CHUNK = 1000;

interface Member {
  id: string;
  name: string;
  role: "owner" | "member";
}
type Session = { member: Member; hash: string; expiresAt: number };
type Viewer = { kind: "member"; session: Session } | { kind: "spectator" };
type SocketAccess = { kind: "member"; hash: string; expiresAt: number } | { kind: "spectator"; id: string };

const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
const err = (status: number, message: string): Response => json({ error: message }, status);

export class Realm extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS rate_limits_window ON rate_limits (window);
      CREATE INDEX IF NOT EXISTS sessions_created ON sessions (created);
      CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, note TEXT NOT NULL, expires INTEGER NOT NULL, used_by TEXT);
      CREATE TABLE IF NOT EXISTS pairings (hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, member_id TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS device_agents (device_id TEXT NOT NULL, agent TEXT NOT NULL, installed INTEGER NOT NULL, seen INTEGER, PRIMARY KEY (device_id, agent));
      CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, agent TEXT NOT NULL, project TEXT NOT NULL,
        status TEXT NOT NULL, activity TEXT, since INTEGER NOT NULL, last INTEGER NOT NULL, kills INTEGER NOT NULL);
    `);
    for (const column of ["hero_name TEXT NOT NULL DEFAULT ''", "name_category TEXT NOT NULL DEFAULT ''"]) {
      try { this.sql.exec(`ALTER TABLE agents ADD COLUMN ${column}`); } catch { /* already migrated */ }
    }
    this.sql.exec("CREATE TABLE IF NOT EXISTS dismissed_agents (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, removed INTEGER NOT NULL, hero_name TEXT NOT NULL, name_category TEXT NOT NULL)");
    for (const table of ["devices", "pairings"]) {
      try { this.sql.exec(`ALTER TABLE ${table} ADD COLUMN color TEXT`); } catch { /* already migrated */ }
    }
    try {
      // Added after the first release: whether the connector told us which tools it set up.
      this.sql.exec("ALTER TABLE devices ADD COLUMN reported INTEGER NOT NULL DEFAULT 0");
    } catch {
      /* column already exists */
    }
    try {
      // Connector wire version last seen from this PC: 0 = not heard yet, 1 = old connector that reports every folder.
      this.sql.exec("ALTER TABLE devices ADD COLUMN proto INTEGER NOT NULL DEFAULT 0");
    } catch {
      /* column already exists */
    }
    // The world map: unlike agents, tiles stay after their session ends.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS tiles (q INTEGER NOT NULL, r INTEGER NOT NULL, agent_id TEXT NOT NULL UNIQUE, device_id TEXT NOT NULL, agent TEXT NOT NULL,
        state TEXT NOT NULL, hero_name TEXT NOT NULL, name_category TEXT NOT NULL, project TEXT NOT NULL, work INTEGER NOT NULL, task_work INTEGER NOT NULL,
        tasks INTEGER NOT NULL, founded INTEGER NOT NULL, settled INTEGER, PRIMARY KEY (q, r));
      CREATE TABLE IF NOT EXISTS world_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS world_saves (id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL, tiles INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS world_save_chunks (save_id TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (save_id, n));
    `);
    for (const table of ["agents", "tiles"]) {
      try { this.sql.exec(`ALTER TABLE ${table} ADD COLUMN model TEXT`); } catch { /* already migrated */ }
    }
    // The session a sub-agent's field belongs to, and the castle layout a save was made under.
    for (const column of ["tiles ADD COLUMN parent TEXT", "world_saves ADD COLUMN layout INTEGER NOT NULL DEFAULT 1"]) {
      try { this.sql.exec(`ALTER TABLE ${column}`); } catch { /* already migrated */ }
    }
    this.moveToCurrentLayout();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // ---------------------------------------------------------------- routing

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api/, "");
    const m = req.method;
    try {
      const rate = await this.limitRequest(req, path);
      if (rate) return rate;
      if (path === "/events" && m === "POST") return await this.postEvent(req);
      if (path === "/connect" && m === "POST") return await this.connectDevice(req);
      if (path === "/ping" && m === "POST") return await this.ping(req);
      if (path === "/ws" && m === "GET") return await this.openSocket(req, url);

      if (m !== "GET" && !sameOrigin(req)) return err(403, "Cross-origin request refused");

      if (path === "/admin/login" && m === "POST") return await this.adminLogin(req);
      if (path === "/join" && m === "POST") return await this.join(req);
      if (path === "/logout" && m === "POST") return await this.logout(req);
      if (path === "/me" && m === "GET") {
        const me = await this.member(req);
        return me ? json({ member: me }) : err(401, "Not signed in");
      }
      // Old maps are open to everyone who may watch the live one, spectator links included.
      const save = path.match(/^\/world\/saves(?:\/([\w-]+))?$/);
      if (save && m === "GET") {
        if (!(await this.viewer(req, url))) return err(401, "Not allowed to watch");
        return save[1] ? this.readSave(save[1]) : this.listSaves();
      }

      const me = await this.member(req);
      if (!me) return err(401, "Not signed in");

      if (path === "/pair" && m === "POST") return await this.createPairing(me, req);
      if (path === "/devices" && m === "GET") return this.listDevices(me);
      const dev = path.match(/^\/devices\/([\w-]+)$/);
      if (dev && m === "DELETE") return this.deleteDevice(me, dev[1]);
      if (dev && m === "PATCH") return await this.updateDevice(me, dev[1], req);
      const agent = path.match(/^\/agents\/([^/]+)$/);
      if (agent && m === "DELETE") return this.dismissAgent(me, decodeURIComponent(agent[1]));

      if (me.role !== "owner") return err(403, "Owner only");

      if (path === "/world/saves" && m === "POST") return await this.createSave(req);
      if (path === "/world/clear" && m === "POST") return await this.clearMap(req);
      if (path === "/invites" && m === "GET") return this.listInvites();
      if (path === "/invites" && m === "POST") return await this.createInvite(req);
      const inv = path.match(/^\/invites\/([\w-]+)$/);
      if (inv && m === "DELETE") {
        this.sql.exec("DELETE FROM invites WHERE id = ?", inv[1]);
        return json({ ok: true });
      }
      if (path === "/shares" && m === "GET")
        return json({ shares: this.sql.exec("SELECT id, label, created FROM shares ORDER BY created DESC").toArray() });
      if (path === "/shares" && m === "POST") return await this.createShare(req);
      const sh = path.match(/^\/shares\/([\w-]+)$/);
      if (sh && m === "DELETE") {
        this.sql.exec("DELETE FROM shares WHERE id = ?", sh[1]);
        this.closeSockets((tag) => tag === `share:${sh[1]}`);
        return json({ ok: true });
      }
      if (path === "/members" && m === "GET")
        return json({ members: this.sql.exec("SELECT id, name, role, created FROM members ORDER BY created").toArray() });
      const mem = path.match(/^\/members\/([\w-]+)$/);
      if (mem && m === "DELETE") return this.deleteMember(me, mem[1]);

      return err(404, "Not found");
    } catch (e) {
      if (e instanceof RequestError) return err(e.status, e.message);
      console.error(e);
      return err(500, "Internal error");
    }
  }

  // ------------------------------------------------------------------- auth

  /** Fixed one-minute windows persist through hibernation; raw client IPs are not stored. */
  private async limitRequest(req: Request, path: string): Promise<Response | null> {
    const auth = req.method === "POST" && ["/admin/login", "/join", "/connect"].includes(path);
    const group = auth ? "auth" : path === "/ws" ? "socket" : "api";
    const limit = auth ? 20 : group === "socket" ? 60 : 600;
    const now = Date.now();
    const window = Math.floor(now / 60_000) * 60_000;
    const key = await hashToken(`${group}:${req.headers.get("CF-Connecting-IP") ?? "local"}`);
    this.sql.exec("DELETE FROM rate_limits WHERE window < ?", window);
    const row = this.sql.exec(
      `INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET window = excluded.window, count = MIN(rate_limits.count + 1, ?)
       RETURNING count`, key, window, limit + 1,
    ).one();
    return Number(row.count) > limit
      ? json({ error: "Too many requests; try again shortly" }, 429, { "Retry-After": String(Math.ceil((window + 60_000 - now) / 1000)) })
      : null;
  }

  private async session(req: Request): Promise<Session | null> {
    const token = readCookie(req, COOKIE);
    if (!token) return null;
    const hash = await hashToken(token);
    const rows = this.sql
      .exec(
        "SELECT m.id, m.name, m.role, s.created FROM sessions s JOIN members m ON m.id = s.member_id WHERE s.hash = ?",
        hash,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;
    const expiresAt = Number(row.created) + SESSION_MAX_AGE_S * 1000;
    if (expiresAt <= Date.now()) {
      this.revokeSession(hash);
      return null;
    }
    return { member: { id: String(row.id), name: String(row.name), role: row.role as Member["role"] }, hash, expiresAt };
  }

  private async member(req: Request): Promise<Member | null> {
    return (await this.session(req))?.member ?? null;
  }

  private revokeSession(hash: string): void {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
    this.closeSockets((tag) => tag === `session:${hash}`);
  }

  private async viewer(req: Request, url: URL): Promise<(Viewer & { tag: string }) | null> {
    const watch = url.searchParams.get("watch");
    if (watch) {
      const rows = this.sql.exec("SELECT id FROM shares WHERE hash = ?", await hashToken(watch)).toArray();
      return rows.length ? { kind: "spectator", tag: `share:${rows[0].id}` } : null;
    }
    const session = await this.session(req);
    return session ? { kind: "member", session, tag: `member:${session.member.id}` } : null;
  }

  private async startSession(memberId: string): Promise<string> {
    const token = newToken();
    this.sql.exec("INSERT INTO sessions (hash, member_id, created) VALUES (?, ?, ?)", await hashToken(token), memberId, Date.now());
    return sessionCookie(token, SESSION_MAX_AGE_S);
  }

  private async adminLogin(req: Request): Promise<Response> {
    const secret = this.env.ADMIN_TOKEN;
    if (!secret) return err(503, "ADMIN_TOKEN is not configured on the server");
    const { token } = await body(req);
    if (typeof token !== "string" || (await hashToken(token)) !== (await hashToken(secret))) return err(401, "Wrong token");
    let owner = this.sql.exec("SELECT id, name, role FROM members WHERE role = 'owner' LIMIT 1").toArray()[0] as unknown as Member | undefined;
    if (!owner) {
      owner = { id: newId(), name: "Owner", role: "owner" };
      this.sql.exec("INSERT INTO members (id, name, role, created) VALUES (?, ?, 'owner', ?)", owner.id, owner.name, Date.now());
    }
    return json({ member: owner }, 200, { "Set-Cookie": await this.startSession(owner.id) });
  }

  private async join(req: Request): Promise<Response> {
    const b = await body(req);
    const name = cleanName(b.name);
    if (typeof b.code !== "string" || !name) return err(400, "Invite code and a name are required");
    const rows = this.sql.exec("SELECT id, expires, used_by FROM invites WHERE hash = ?", await hashToken(b.code)).toArray();
    const inv = rows[0];
    if (!inv || inv.used_by || (inv.expires as number) < Date.now()) return err(403, "This invite is invalid, used or expired");
    const member: Member = { id: newId(), name, role: "member" };
    this.sql.exec("INSERT INTO members (id, name, role, created) VALUES (?, ?, 'member', ?)", member.id, name, Date.now());
    this.sql.exec("UPDATE invites SET used_by = ? WHERE id = ?", member.id, inv.id);
    return json({ member }, 200, { "Set-Cookie": await this.startSession(member.id) });
  }

  private async logout(req: Request): Promise<Response> {
    const token = readCookie(req, COOKIE);
    if (token) this.revokeSession(await hashToken(token));
    await this.scheduleAlarm();
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }

  // ------------------------------------------------- invites, shares, members

  private listInvites(): Response {
    const invites = this.sql
      .exec(
        "SELECT i.id, i.note, i.expires, m.name AS used_by FROM invites i LEFT JOIN members m ON m.id = i.used_by ORDER BY i.expires DESC",
      )
      .toArray();
    return json({ invites });
  }

  private async createInvite(req: Request): Promise<Response> {
    const b = await body(req);
    const days = Math.min(Math.max(Number(b.days) || 7, 1), 90);
    const code = newToken(18);
    const id = newId();
    this.sql.exec(
      "INSERT INTO invites (id, hash, note, expires, used_by) VALUES (?, ?, ?, ?, NULL)",
      id,
      await hashToken(code),
      cleanName(b.note, 40),
      Date.now() + days * 86_400_000,
    );
    return json({ id, code });
  }

  private async createShare(req: Request): Promise<Response> {
    const b = await body(req);
    const token = newToken(18);
    const id = newId();
    this.sql.exec("INSERT INTO shares (id, hash, label, created) VALUES (?, ?, ?, ?)", id, await hashToken(token), cleanName(b.label, 40), Date.now());
    return json({ id, token });
  }

  private deleteMember(me: Member, id: string): Response {
    if (id === me.id) return err(400, "You cannot remove yourself");
    const devices = this.sql.exec("SELECT id FROM devices WHERE member_id = ?", id).toArray();
    for (const d of devices) this.dropDevice(d.id as string);
    this.sql.exec("DELETE FROM sessions WHERE member_id = ?", id);
    this.sql.exec("DELETE FROM pairings WHERE member_id = ?", id);
    this.sql.exec("DELETE FROM members WHERE id = ?", id);
    this.closeSockets((tag) => tag === `member:${id}`);
    return json({ ok: true });
  }

  // ---------------------------------------------------------------- devices

  private async createPairing(me: Member, req: Request): Promise<Response> {
    const b = await body(req);
    if (b.color != null && !isPcColor(b.color)) return err(400, "Choose a valid PC color");
    this.sql.exec("DELETE FROM pairings WHERE expires < ?", Date.now());
    const code = newToken(15);
    const expires = Date.now() + PAIR_TTL_MS;
    this.sql.exec("INSERT INTO pairings (hash, member_id, expires, color) VALUES (?, ?, ?, ?)", await hashToken(code), me.id, expires, b.color ?? null);
    return json({ code, expires });
  }

  /** Called by the connector: trade a single-use pairing code for a device token. */
  private async connectDevice(req: Request): Promise<Response> {
    const b = await body(req);
    const pc = cleanName(b.pc) || "Unnamed PC";
    if (typeof b.code !== "string") return err(400, "Pairing code required");
    const hash = await hashToken(b.code);
    const row = this.sql.exec("SELECT member_id, expires, color FROM pairings WHERE hash = ?", hash).toArray()[0];
    this.sql.exec("DELETE FROM pairings WHERE hash = ?", hash);
    if (!row || (row.expires as number) < Date.now()) return err(403, "Pairing code is invalid or expired");
    const token = newToken();
    const id = newId();
    const now = Date.now();
    this.sql.exec(
      "INSERT INTO devices (id, hash, member_id, name, created, last_seen, proto, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      await hashToken(token),
      row.member_id,
      pc,
      now,
      now,
      b.v === PROTO ? PROTO : 1,
      row.color,
    );
    // Which agent tools the connector is installing hooks for, so the UI can offer a per-agent test.
    this.reportAgents(id, b.agents);
    return json({ token, deviceId: id, pc });
  }

  /** Lets the connector prove that its saved token and the network path work. */
  private async ping(req: Request): Promise<Response> {
    const token = bearer(req);
    const device = token ? this.sql.exec("SELECT id, name FROM devices WHERE hash = ?", await hashToken(token)).toArray()[0] : null;
    if (!device) return err(401, "Unknown or revoked device");
    const b = await body(req);
    this.sql.exec("UPDATE devices SET last_seen = ?, proto = ? WHERE id = ?", Date.now(), b.v === PROTO ? PROTO : 1, device.id);
    this.reportAgents(device.id as string, b.agents);
    return json({ ok: true, pc: device.name });
  }

  /** The connector's list of tools it has hooks in. Without it we cannot tell "not set up" from "not heard from yet". */
  private reportAgents(deviceId: string, agents: unknown): void {
    if (!Array.isArray(agents)) return;
    for (const k of AGENT_KINDS.filter((x) => agents.includes(x)))
      this.sql.exec("INSERT OR IGNORE INTO device_agents (device_id, agent, installed, seen) VALUES (?, ?, 1, NULL)", deviceId, k);
    this.sql.exec("UPDATE devices SET reported = 1 WHERE id = ?", deviceId);
  }

  private listDevices(me: Member): Response {
    const q =
      "SELECT d.id, d.name, d.color, d.member_id, d.created, d.last_seen, d.reported, d.proto, m.name AS owner FROM devices d JOIN members m ON m.id = d.member_id";
    const devices =
      me.role === "owner"
        ? this.sql.exec(`${q} ORDER BY d.created`).toArray()
        : this.sql.exec(`${q} WHERE d.member_id = ? ORDER BY d.created`, me.id).toArray();
    const hooks = this.sql.exec("SELECT device_id, agent, seen FROM device_agents WHERE installed = 1").toArray();
    return json({
      now: Date.now(),
      devices: devices.map((d) => ({
        id: d.id, name: d.name, color: d.color, created: d.created, last_seen: d.last_seen,
        reported: d.reported, proto: d.proto, owner: d.owner,
        editable: d.member_id === me.id,
        agents: hooks.filter((h) => h.device_id === d.id).map((h) => ({ agent: h.agent, seen: h.seen })),
      })),
    });
  }

  private deleteDevice(me: Member, id: string): Response {
    const row = this.sql.exec("SELECT member_id FROM devices WHERE id = ?", id).toArray()[0];
    if (!row) return err(404, "No such device");
    if (me.role !== "owner" && row.member_id !== me.id) return err(403, "Not your device");
    this.dropDevice(id);
    return json({ ok: true });
  }

  private async updateDevice(me: Member, id: string, req: Request): Promise<Response> {
    const device = this.sql.exec("SELECT member_id FROM devices WHERE id = ?", id).toArray()[0];
    if (!device) return err(404, "No such PC");
    if (device.member_id !== me.id) return err(403, "You can edit only your own PCs");
    const b = await body(req);
    if (b.color !== null && !isPcColor(b.color)) return err(400, "Choose a valid PC color");
    this.sql.exec("UPDATE devices SET color = ? WHERE id = ?", b.color, id);
    const now = Date.now();
    this.sendTiles("WHERE t.device_id = ?", id);
    for (const agent of this.agents().filter((a) => a.pcId === id)) this.broadcast({ t: "agent", agent, now });
    return json({ ok: true, color: b.color });
  }

  private dropDevice(id: string): void {
    this.dropAgents(id);
    this.forgetPcOnMap(id);
    this.sql.exec("DELETE FROM device_agents WHERE device_id = ?", id);
    this.sql.exec("DELETE FROM devices WHERE id = ?", id);
  }

  private dropAgents(deviceId: string): void {
    this.sql.exec("DELETE FROM dismissed_agents WHERE device_id = ?", deviceId);
    const agents = this.sql.exec("SELECT id FROM agents WHERE device_id = ?", deviceId).toArray();
    if (!agents.length) return;
    for (const a of agents) this.settleTile(a.id as string);
    this.sql.exec("DELETE FROM agents WHERE device_id = ?", deviceId);
    for (const a of agents) this.broadcast({ t: "gone", id: a.id as string });
  }

  // ----------------------------------------------------------------- events

  private dismissAgent(me: Member, id: string): Response {
    const row = this.sql.exec("SELECT a.status, a.device_id, a.hero_name, a.name_category, d.member_id FROM agents a JOIN devices d ON d.id = a.device_id WHERE a.id = ?", id).toArray()[0];
    if (!row) return err(404, "No such agent");
    if (row.member_id !== me.id) return err(403, "You can remove only your own resting agents");
    if (row.status !== "idle") return err(409, "Only resting agents can be removed");
    this.sql.exec("INSERT OR REPLACE INTO dismissed_agents (id, device_id, removed, hero_name, name_category) VALUES (?, ?, ?, ?, ?)", id, row.device_id, Date.now(), row.hero_name, row.name_category);
    this.sql.exec("DELETE FROM agents WHERE id = ?", id);
    this.broadcast({ t: "gone", id });
    return json({ ok: true });
  }

  private async postEvent(req: Request): Promise<Response> {
    const token = bearer(req);
    if (!token) return err(401, "Device token required");
    const device = this.sql.exec("SELECT id, last_seen, proto FROM devices WHERE hash = ?", await hashToken(token)).toArray()[0];
    if (!device) return err(401, "Unknown or revoked device");
    const raw = await body(req);
    if (raw.v === 1) {
      // An old connector reports every folder on its PC. Keep nothing from it, forget what it sent before,
      // and remember that this PC needs updating so its owner is told.
      if (device.proto !== 1) this.sql.exec("UPDATE devices SET proto = 1 WHERE id = ?", device.id);
      this.dropAgents(device.id as string);
      return err(426, "This connector is out of date: run the update command shown under Connect PC");
    }
    const ev = parseEvent(raw);
    if (!ev) return err(400, "Malformed event");
    if (device.proto !== PROTO) this.sql.exec("UPDATE devices SET proto = ? WHERE id = ?", PROTO, device.id);

    const now = Date.now();
    this.saveFinishedMonth(now);
    if (now - (device.last_seen as number) > 60_000) this.sql.exec("UPDATE devices SET last_seen = ? WHERE id = ?", now, device.id);

    // Record that this agent's hooks really fire on this PC (drives the setup checklist).
    const seen = this.sql.exec("SELECT seen FROM device_agents WHERE device_id = ? AND agent = ?", device.id, ev.agent).toArray()[0];
    if (!seen || !seen.seen || now - (seen.seen as number) > 5_000) {
      this.sql.exec(
        "INSERT INTO device_agents (device_id, agent, installed, seen) VALUES (?, ?, 1, ?) ON CONFLICT(device_id, agent) DO UPDATE SET installed = 1, seen = excluded.seen",
        device.id,
        ev.agent,
        now,
      );
    }

    const id = `${device.id}:${ev.agent}:${ev.session}`;
    const dismissed = this.sql.exec("SELECT id, hero_name, name_category FROM dismissed_agents WHERE id = ?", id).toArray()[0];
    if (dismissed) {
      if (ev.event === "working" || ev.event === "activity" || ev.event === "end") this.sql.exec("DELETE FROM dismissed_agents WHERE id = ?", id);
      else return json({ ok: true });
    }
    if (ev.event === "end") {
      this.settleTile(id);
      this.sql.exec("DELETE FROM agents WHERE id = ?", id);
      this.broadcast({ t: "gone", id });
      return json({ ok: true });
    }

    const prev = this.sql.exec("SELECT project, status, activity, since, kills, hero_name, name_category, model FROM agents WHERE id = ?", id).toArray()[0] ?? dismissed;
    let status = (prev?.status as string) ?? "idle";
    let activity = (prev?.activity as string | null) ?? null;
    let since = (prev?.since as number) ?? now;
    let kills = (prev?.kills as number) ?? 0;
    const wasBusy = status === "working" || status === "waiting";

    switch (ev.event) {
      case "start":
        if (status === "stale") status = "idle";
        break;
      case "working":
        status = "working";
        activity = "think";
        since = now;
        kills = 0;
        break;
      case "activity":
        if (!wasBusy) {
          since = now;
          kills = 0;
        }
        status = "working";
        activity = ev.activity ?? "think";
        // "think" is a heartbeat between tool calls, not a blow landed
        if (activity !== "think") kills += 1;
        break;
      case "waiting":
        if (!wasBusy) since = now;
        status = "waiting";
        break;
      case "idle":
        status = "idle";
        activity = null;
        since = now;
        break;
    }
    // A session whose hero already left the village keeps the name and model written on its hex.
    const onMap = prev?.model ? undefined : this.sql.exec("SELECT hero_name, name_category, model FROM tiles WHERE agent_id = ?", id).toArray()[0];
    const known = prev ?? onMap;
    // Not every hook names the model, so the last one heard of stands.
    const model = ev.model ?? (prev?.model as string | null | undefined) ?? (onMap?.model as string | null | undefined) ?? null;
    const requestedCategory = nameCategory(ev.project);
    const category: NameCategory = requestedCategory ?? ((known?.name_category as NameCategory) || "fantasy");
    const project = requestedCategory ? NAME_CATEGORIES.find((c) => c.id === category)!.label : ev.project ?? (prev?.project as string) ?? "";
    const used = new Set(this.sql.exec("SELECT hero_name FROM agents WHERE name_category = ? UNION SELECT hero_name FROM dismissed_agents WHERE name_category = ?", category, category).toArray().map((a) => a.hero_name as string));
    const heroName = known?.hero_name && known.name_category === category ? known.hero_name as string : randomAgentName(category, used);

    this.sql.exec(
      `INSERT INTO agents (id, device_id, agent, project, status, activity, since, last, kills) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET project = excluded.project, status = excluded.status, activity = excluded.activity,
         since = excluded.since, last = excluded.last, kills = excluded.kills`,
      id,
      device.id,
      ev.agent,
      project,
      status,
      activity,
      since,
      now,
      kills,
    );
    this.sql.exec("UPDATE agents SET hero_name = ?, name_category = ?, model = ? WHERE id = ?", heroName, category, model, id);
    // Tiles go out before the agent, so the map knows where a new unit is heading.
    if (status === "working" || status === "waiting") {
      const toolCall = ev.event === "activity" && activity !== "think";
      const session = { id, pcId: device.id as string, agent: ev.agent, heroName, category, project, model };
      this.workTile(session, toolCall, now);
      if (ev.sub) this.plantField(session, ev.sub, now);
    } else if (status === "idle") this.settleTile(id);
    const agent = this.agents(id)[0];
    if (agent) this.broadcast({ t: "agent", agent, now });
    await this.scheduleAlarm();
    return json({ ok: true });
  }

  // -------------------------------------------------------------- world map

  private tiles(where = "", ...args: (string | number)[]): WorldTile[] {
    return this.sql
      .exec(
        `SELECT t.q, t.r, t.agent_id AS agentId, t.parent, t.agent, t.state, t.model, t.hero_name AS name, t.project, COALESCE(d.name, '') AS pc, COALESCE(d.id, '') AS pcId,
           d.color AS pcColor, COALESCE(m.name, '') AS owner, t.work, t.tasks, t.founded, t.settled
         FROM tiles t LEFT JOIN devices d ON d.id = t.device_id LEFT JOIN members m ON m.id = d.member_id ${where}`,
        ...args,
      )
      .toArray() as unknown as WorldTile[];
  }

  private sendTiles(where: string, ...args: (string | number)[]): void {
    if (!this.ctx.getWebSockets(MAP_TAG).length) return;
    const tiles = this.tiles(where, ...args);
    for (let i = 0; i < tiles.length; i += TILE_CHUNK)
      this.broadcast({ t: "map", tiles: tiles.slice(i, i + TILE_CHUNK), reset: false, done: true }, MAP_TAG);
  }

  private placed(): PlacedTile[] {
    return this.sql.exec("SELECT q, r, device_id, agent, state FROM tiles").toArray()
      .map((t) => ({ q: t.q as number, r: t.r as number, pcId: t.device_id as string, agent: t.agent as AgentKind, settled: t.state === "settled" }));
  }

  /** A map from before the castles moved is kept as a save, and its hexes are claimed again, oldest first, around the current castles. */
  private moveToCurrentLayout(): void {
    const layout = Number(this.sql.exec("SELECT value FROM world_meta WHERE key = 'layout'").toArray()[0]?.value ?? 1);
    if (layout === LAYOUT) return;
    this.ctx.storage.transactionSync(() => {
      this.storeSave("Before the three castles", "auto", Date.now(), layout);
      const old = this.sql.exec("SELECT agent_id, device_id, agent, parent FROM tiles ORDER BY founded, agent_id").toArray();
      const placed: PlacedTile[] = [];
      // out of the way first, because no two hexes may share a place at any moment
      this.sql.exec("UPDATE tiles SET q = q + 1000000");
      const homes = new Map<string, PlacedTile>();
      for (const t of old) {
        const [pcId, agent] = [t.device_id as string, t.agent as AgentKind];
        const home = t.parent ? homes.get(t.parent as string) : undefined;
        const tile: PlacedTile = { ...(home ? placeField(placed, agent, home) : placeTile(placed, pcId, agent)), pcId, agent, settled: true };
        placed.push(tile);
        homes.set(t.agent_id as string, tile);
        this.sql.exec("UPDATE tiles SET q = ?, r = ? WHERE agent_id = ?", tile.q, tile.r, t.agent_id);
      }
      this.sql.exec("INSERT OR REPLACE INTO world_meta (key, value) VALUES ('layout', ?)", String(LAYOUT));
    });
  }

  /** A sub-agent leaves a field beside the hex of its session. It counts as finished together with the session's task. */
  private plantField(s: { id: string; pcId: string; agent: AgentKind; heroName: string; category: string; project: string; model: string | null }, sub: string, now: number): void {
    const id = `${s.id}:${sub}`;
    const fields = this.sql.exec("SELECT agent_id FROM tiles WHERE parent = ?", s.id).toArray();
    if (fields.length >= MAX_FIELDS || fields.some((f) => f.agent_id === id)) return;
    const home = this.sql.exec("SELECT q, r FROM tiles WHERE agent_id = ?", s.id).one();
    const spot = placeField(this.placed(), s.agent, { q: home.q as number, r: home.r as number });
    this.sql.exec(
      `INSERT INTO tiles (q, r, agent_id, parent, device_id, agent, state, hero_name, name_category, project, model, work, task_work, tasks, founded, settled)
       VALUES (?, ?, ?, ?, ?, ?, 'working', ?, ?, ?, ?, 0, 0, 0, ?, NULL)`,
      spot.q, spot.r, id, s.id, s.pcId, s.agent, s.heroName, s.category, s.project, s.model, now,
    );
    this.broadcast({ t: "tile", tile: this.tiles("WHERE t.agent_id = ?", id)[0] }, MAP_TAG);
  }

  /** The session is busy: claim a hex on its first task, return to the same one on later tasks. */
  private workTile(
    s: { id: string; pcId: string; agent: AgentKind; heroName: string; category: string; project: string; model: string | null },
    toolCall: boolean,
    now: number,
  ): void {
    const add = toolCall ? 1 : 0;
    const tile = this.sql.exec("SELECT state, hero_name, project, model FROM tiles WHERE agent_id = ?", s.id).toArray()[0];
    if (!tile) {
      const spot = placeTile(this.placed(), s.pcId, s.agent);
      this.sql.exec(
        `INSERT INTO tiles (q, r, agent_id, device_id, agent, state, hero_name, name_category, project, model, work, task_work, tasks, founded, settled)
         VALUES (?, ?, ?, ?, ?, 'working', ?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
        spot.q, spot.r, s.id, s.pcId, s.agent, s.heroName, s.category, s.project, s.model, add, add, now,
      );
    } else {
      // Heartbeats between tool calls change nothing on the map.
      if (!add && tile.state === "working" && tile.hero_name === s.heroName && tile.project === s.project && tile.model === s.model) return;
      this.sql.exec(
        "UPDATE tiles SET state = 'working', hero_name = ?, name_category = ?, project = ?, model = ?, work = work + ?, task_work = task_work + ? WHERE agent_id = ?",
        s.heroName, s.category, s.project, s.model, add, add, s.id,
      );
    }
    this.broadcast({ t: "tile", tile: this.tiles("WHERE t.agent_id = ?", s.id)[0] }, MAP_TAG);
  }

  /** The task is over: the hex is settled for good, or released when no tool was ever used on it. */
  private settleTile(agentId: string): void {
    const tile = this.sql.exec("SELECT q, r, state, work FROM tiles WHERE agent_id = ?", agentId).toArray()[0];
    if (!tile || tile.state !== "working") return;
    if (!tile.work) {
      this.sql.exec("DELETE FROM tiles WHERE agent_id = ?", agentId);
      this.broadcast({ t: "tileGone", q: tile.q as number, r: tile.r as number }, MAP_TAG);
      return;
    }
    this.sql.exec(
      `UPDATE tiles SET state = 'settled', tasks = tasks + (task_work > 0), settled = CASE WHEN task_work > 0 THEN ? ELSE settled END, task_work = 0
       WHERE agent_id = ?`,
      Date.now(), agentId,
    );
    this.broadcast({ t: "tile", tile: this.tiles("WHERE t.agent_id = ?", agentId)[0] }, MAP_TAG);
    const fields = this.sql.exec("UPDATE tiles SET state = 'settled', settled = ? WHERE parent = ? AND state = 'working' RETURNING agent_id", Date.now(), agentId).toArray();
    for (const f of fields) this.broadcast({ t: "tile", tile: this.tiles("WHERE t.agent_id = ?", f.agent_id as string)[0] }, MAP_TAG);
  }

  /** A removed PC leaves its buildings behind, but no PC, project or member name, on the live map and in old saves. */
  private forgetPcOnMap(deviceId: string): void {
    const spots = this.sql.exec("SELECT q, r FROM tiles WHERE device_id = ?", deviceId).toArray();
    this.sql.exec("UPDATE tiles SET device_id = '', project = '', agent_id = 'gone:' || q || ',' || r, parent = CASE WHEN parent IS NULL THEN NULL ELSE 'gone' END WHERE device_id = ?", deviceId);
    for (const s of spots) this.sendTiles("WHERE t.q = ? AND t.r = ?", s.q as number, s.r as number);
    const chunks = this.sql.exec("SELECT save_id, n FROM world_save_chunks").toArray();
    for (const c of chunks) {
      const data = this.sql.exec("SELECT data FROM world_save_chunks WHERE save_id = ? AND n = ?", c.save_id, c.n).one().data as string;
      if (!data.includes(deviceId)) continue;
      const tiles = (JSON.parse(data) as WorldTile[]).map((t) =>
        t.pcId === deviceId ? { ...t, agentId: `gone:${t.q},${t.r}`, parent: t.parent ? "gone" : null, pc: "", pcId: "", pcColor: null, owner: "", project: "" } : t,
      );
      this.sql.exec("UPDATE world_save_chunks SET data = ? WHERE save_id = ? AND n = ?", JSON.stringify(tiles), c.save_id, c.n);
    }
  }

  /** The first event of a new month keeps a copy of the map as the previous month left it. */
  private saveFinishedMonth(now: number): void {
    const month = new Date(now).toISOString().slice(0, 7);
    const last = this.sql.exec("SELECT value FROM world_meta WHERE key = 'month'").toArray()[0]?.value as string | undefined;
    if (last === month) return;
    if (last) {
      const label = new Date(`${last}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      this.storeSave(label, "auto", now);
    }
    this.sql.exec("INSERT OR REPLACE INTO world_meta (key, value) VALUES ('month', ?)", month);
  }

  /** Returns the id, or null when there is no claimed land to keep. */
  private storeSave(label: string, kind: "auto" | "manual", now: number, layout: number = LAYOUT): string | null {
    const tiles = this.tiles();
    if (!tiles.length) return null;
    const id = newId();
    for (let i = 0; i < tiles.length; i += TILE_CHUNK)
      this.sql.exec("INSERT INTO world_save_chunks (save_id, n, data) VALUES (?, ?, ?)", id, i / TILE_CHUNK, JSON.stringify(tiles.slice(i, i + TILE_CHUNK)));
    this.sql.exec("INSERT INTO world_saves (id, label, kind, created, tiles, layout) VALUES (?, ?, ?, ?, ?, ?)", id, label, kind, now, tiles.length, layout);
    return id;
  }

  private listSaves(): Response {
    return json({ saves: this.sql.exec("SELECT id, label, kind, created, tiles, layout FROM world_saves ORDER BY created DESC").toArray() });
  }

  private readSave(id: string): Response {
    const save = this.sql.exec("SELECT id, label, kind, created, tiles, layout FROM world_saves WHERE id = ?", id).toArray()[0];
    if (!save) return err(404, "No such save");
    const chunks = this.sql.exec("SELECT data FROM world_save_chunks WHERE save_id = ? ORDER BY n", id).toArray();
    return json({ save, tiles: chunks.flatMap((c) => JSON.parse(c.data as string) as WorldTile[]) });
  }

  private async createSave(req: Request): Promise<Response> {
    const b = await body(req);
    const now = Date.now();
    const id = this.storeSave(cleanName(b.label, 40) || "Saved map", "manual", now);
    return id ? json({ id }) : err(409, "There is no claimed land to save yet");
  }

  private async clearMap(req: Request): Promise<Response> {
    const b = await body(req);
    const now = Date.now();
    let saveId: string | null = null;
    this.ctx.storage.transactionSync(() => {
      if (b.save === true) saveId = this.storeSave(cleanName(b.label, 40) || "Before clear", "manual", now);
      this.sql.exec("DELETE FROM tiles");
    });
    this.broadcast({ t: "map", tiles: [], reset: true, done: true }, MAP_TAG);
    return json({ ok: true, saveId });
  }

  private agents(id?: string): AgentState[] {
    const q = `SELECT a.id, a.agent, d.name AS pc, d.id AS pcId, d.color AS pcColor, m.name AS owner, m.id AS ownerId, a.hero_name AS name, a.name_category AS nameCategory, a.model, a.project, a.status, a.activity, a.since, a.last, a.kills
               FROM agents a JOIN devices d ON d.id = a.device_id JOIN members m ON m.id = d.member_id`;
    const cur = id ? this.sql.exec(`${q} WHERE a.id = ?`, id) : this.sql.exec(`${q} ORDER BY a.since`);
    return cur.toArray() as unknown as AgentState[];
  }

  /** Heroes whose PC went quiet fade to "stale", then leave. */
  async alarm(): Promise<void> {
    const now = Date.now();
    this.sql.exec("DELETE FROM sessions WHERE created <= ?", now - SESSION_MAX_AGE_S * 1000);
    this.sql.exec("DELETE FROM rate_limits WHERE window < ?", Math.floor(now / 60_000) * 60_000);
    for (const ws of this.ctx.getWebSockets()) this.socketAuthorized(ws);
    this.sql.exec("DELETE FROM dismissed_agents WHERE removed < ?", now - DROP_IDLE_AFTER_MS);
    for (const a of this.agents()) {
      const quiet = now - a.last;
      const busy = a.status !== "idle";
      if ((busy && quiet > DROP_BUSY_AFTER_MS) || (!busy && quiet > DROP_IDLE_AFTER_MS)) {
        this.settleTile(a.id);
        this.sql.exec("DELETE FROM agents WHERE id = ?", a.id);
        this.broadcast({ t: "gone", id: a.id });
      } else if ((a.status === "working" || a.status === "waiting") && quiet > STALE_AFTER_MS) {
        this.sql.exec("UPDATE agents SET status = 'stale' WHERE id = ?", a.id);
        this.broadcast({ t: "agent", agent: { ...a, status: "stale" }, now });
      }
    }
    await this.scheduleAlarm();
  }

  // ------------------------------------------------------------- websockets

  private async openSocket(req: Request, url: URL): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return err(426, "WebSocket expected");
    if (!sameOrigin(req)) return err(403, "Cross-origin request refused");
    const viewer = await this.viewer(req, url);
    if (!viewer) return err(401, "Not allowed to watch");
    const connections = this.ctx.getWebSockets(viewer.tag).filter((ws) => this.socketAuthorized(ws) && ws.readyState === WebSocket.OPEN);
    if (connections.length >= MAX_SOCKETS_PER_VIEWER) return err(429, "Too many live connections");
    const pair = new WebSocketPair();
    const access: SocketAccess = viewer.kind === "member"
      ? { kind: "member", hash: viewer.session.hash, expiresAt: viewer.session.expiresAt }
      : { kind: "spectator", id: viewer.tag.slice("share:".length) };
    const map = url.searchParams.get("map") === "1";
    this.ctx.acceptWebSocket(pair[1], [viewer.tag, ...(access.kind === "member" ? [`session:${access.hash}`] : []), ...(map ? [MAP_TAG] : [])]);
    pair[1].serializeAttachment(access);
    await this.scheduleAlarm();
    const snapshot: ServerMsg = { t: "snapshot", agents: this.agents(), now: Date.now() };
    pair[1].send(JSON.stringify(snapshot));
    if (map) {
      const tiles = this.tiles();
      let i = 0;
      do {
        const part: ServerMsg = { t: "map", tiles: tiles.slice(i, i + TILE_CHUNK), reset: i === 0, done: i + TILE_CHUNK >= tiles.length };
        pair[1].send(JSON.stringify(part));
        i += TILE_CHUNK;
      } while (i < tiles.length);
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws: WebSocket): void {
    // Viewers are read-only; "ping" is answered by the auto-response without waking us.
    this.socketAuthorized(ws);
  }

  webSocketClose(ws: WebSocket, code: number): void {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      /* already closed */
    }
  }

  private broadcast(msg: ServerMsg, tag?: string): void {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets(tag)) {
      if (!this.socketAuthorized(ws)) continue;
      try {
        ws.send(text);
      } catch {
        /* socket is gone */
      }
    }
  }

  /** Attachments survive hibernation. Legacy sockets must reconnect to acquire session tags. */
  private socketAuthorized(ws: WebSocket): boolean {
    const access = ws.deserializeAttachment() as SocketAccess | null;
    let valid = false;
    if (access?.kind === "member" && access.expiresAt > Date.now()) {
      valid = this.sql.exec("SELECT hash FROM sessions WHERE hash = ? AND created > ?", access.hash, Date.now() - SESSION_MAX_AGE_S * 1000).toArray().length > 0;
    } else if (access?.kind === "spectator") {
      valid = this.sql.exec("SELECT id FROM shares WHERE id = ?", access.id).toArray().length > 0;
    }
    if (!valid) {
      try { ws.close(access ? 4001 : 1012, "Authentication expired; reconnect"); } catch { /* already closed */ }
    }
    return valid;
  }

  private async scheduleAlarm(): Promise<void> {
    const now = Date.now();
    const activeAgents = Number(this.sql.exec("SELECT COUNT(*) AS n FROM agents").one().n) > 0;
    let next = activeAgents ? now + ALARM_EVERY_MS : Infinity;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const access = ws.deserializeAttachment() as SocketAccess | null;
      if (access?.kind === "member") next = Math.min(next, Math.max(now + 1, access.expiresAt));
    }
    const current = await this.ctx.storage.getAlarm();
    if (!Number.isFinite(next)) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
    } else if (current === null || current <= now || current > next) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  private closeSockets(match: (tag: string) => boolean): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (this.ctx.getTags(ws).some(match)) {
        try {
          ws.close(4001, "Access revoked");
        } catch {
          /* already closed */
        }
      }
    }
  }
}
