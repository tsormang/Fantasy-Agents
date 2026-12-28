// Wire protocol shared by the Worker, the web client and (by convention) the connector.
import { isModel } from "./models";

export const AGENT_KINDS = ["claude", "codex", "cursor"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export const EVENT_KINDS = ["start", "working", "activity", "waiting", "idle", "end"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const ACTIVITIES = ["edit", "command", "search", "read", "web", "subagent", "think"] as const;
export type Activity = (typeof ACTIVITIES)[number];

export type AgentStatus = "idle" | "working" | "waiting" | "stale";

/**
 * Wire format version. Version 1 connectors reported every folder on the PC; from version 2 the connector
 * only reports folders its owner allowed, so the server refuses version 1 outright.
 */
export const PROTO = 2;

/** What a connected PC posts to /api/events. Nothing else is accepted. */
export interface AgentEvent {
  v: typeof PROTO;
  agent: AgentKind;
  session: string;
  event: EventKind;
  activity?: Activity;
  project?: string;
  /** Model family and version, see models.ts. Missing from older connectors and for unrecognised models. */
  model?: string;
  /** Keyed hash of the sub-agent that just started, only with activity "subagent". Missing from older connectors. */
  sub?: string;
}

/** One hero on the battlefield. */
export interface AgentState {
  id: string;
  agent: AgentKind;
  pc: string;
  pcId: string;
  pcColor?: string | null;
  owner: string;
  ownerId?: string;
  name?: string;
  nameCategory?: string;
  model?: string | null;
  project: string;
  status: AgentStatus;
  activity: Activity | null;
  /** ms epoch when the current status began */
  since: number;
  /** ms epoch of the last event */
  last: number;
  /** tool calls seen during the current task */
  kills: number;
}

/** One claimed hex of the /world map. It outlives the session that claimed it. */
export interface WorldTile {
  q: number;
  r: number;
  /** AgentState.id of the session that works here; an opaque placeholder once its PC was removed */
  agentId: string;
  /** Only on the field of a sub-agent: the agentId of the session that sent it out, or a placeholder once its PC was removed */
  parent?: string | null;
  agent: AgentKind;
  state: "working" | "settled";
  /** Model last seen working here. Missing from saves made before models were reported. */
  model?: string | null;
  name: string;
  project: string;
  /** Empty, like pcId and owner, once the PC was removed */
  pc: string;
  pcId: string;
  pcColor: string | null;
  owner: string;
  /** tool calls over the life of the hex */
  work: number;
  /** finished tasks; 0 while the first one is still under way */
  tasks: number;
  /** ms epoch */
  founded: number;
  /** ms epoch of the last finished task */
  settled: number | null;
}

/** A read-only copy of the map kept from an earlier moment. */
export interface WorldSave {
  id: string;
  label: string;
  kind: "auto" | "manual";
  created: number;
  tiles: number;
  /** Where the castles stood, see LAYOUT in world.ts. 1 is the single capital of the first maps. */
  layout: number;
}

export type ServerMsg =
  | { t: "snapshot"; agents: AgentState[]; now: number }
  | { t: "agent"; agent: AgentState; now: number }
  | { t: "gone"; id: string }
  // The rest is sent only to viewers that asked for the map (?map=1).
  /** `reset` starts a fresh map; otherwise the tiles are merged into it. `done` is false while more are coming. */
  | { t: "map"; tiles: WorldTile[]; reset: boolean; done: boolean }
  | { t: "tile"; tile: WorldTile }
  | { t: "tileGone"; q: number; r: number };

const clean = (s: unknown, max: number): string =>
  typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "";

export function parseEvent(raw: unknown): AgentEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== PROTO) return null;
  if (!AGENT_KINDS.includes(o.agent as AgentKind)) return null;
  if (!EVENT_KINDS.includes(o.event as EventKind)) return null;
  const session = clean(o.session, 64);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(session)) return null;
  const ev: AgentEvent = { v: PROTO, agent: o.agent as AgentKind, session, event: o.event as EventKind };
  if (ACTIVITIES.includes(o.activity as Activity)) ev.activity = o.activity as Activity;
  const project = clean(o.project, 40);
  if (project) ev.project = project;
  if (isModel(o.model)) ev.model = o.model;
  if (ev.activity === "subagent" && typeof o.sub === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.sub)) ev.sub = o.sub;
  return ev;
}

export const cleanName = (s: unknown, max = 24): string => clean(s, max);

export const STALE_AFTER_MS = 10 * 60_000;
export const DROP_BUSY_AFTER_MS = 30 * 60_000;
export const DROP_IDLE_AFTER_MS = 12 * 60 * 60_000;
