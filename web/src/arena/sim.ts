import * as THREE from "three";
import type { Activity, AgentState } from "../../../shared/protocol";
import { makeEnemyMesh, makeHeroMesh, makeNameTab, makeProjectile, makeSpark, refreshNameTab } from "./actors";
import type { CharAnimator } from "./anim";
import type { ArenaAssets } from "./assets";
import { CLASS_OF, RANGED, hash, pcHex, type EnemyKind, type HeroClass } from "./classes";
import type { ArenaLayout, Pt } from "./world";

function heroLabel(a: { name?: string; project: string; pc: string }): string {
  return (a.name || a.project || a.pc || "unknown").slice(0, 22);
}

const BOSS_AFTER_MS = 10 * 60_000;
const SLIME_AFTER_MS = 5 * 60_000;
const SLIME_HP = 12;

interface Hero {
  id: string;
  a: AgentState;
  cls: HeroClass;
  accent: string;
  x: number;
  z: number;
  path: Pt[];
  home: Pt;
  slot: Pt;
  inField: boolean;
  facing: number;
  moving: boolean;
  walkT: number;
  atkT: number;
  pending: { target: Enemy; act: Activity | null } | null;
  cooldown: number;
  spawnT: number;
  wanderT: number;
  specials: Activity[];
  seenKills: number;
  slimeSince: number | null;
  mesh: THREE.Group;
  animator: CharAnimator | null;
  nameTab: THREE.Sprite;
}

interface Enemy {
  owner: string;
  kind: EnemyKind;
  x: number;
  z: number;
  hp: number;
  angle: number;
  state: "approach" | "fight" | "flee";
  fleeTo: Pt;
  facing: number;
  walkT: number;
  flashT: number;
  atkT: number;
  cooldown: number;
  mesh: THREE.Group;
  animator: CharAnimator | null;
  moving: boolean;
}

interface Shot {
  x: number;
  z: number;
  y: number;
  target: Enemy;
  from: Hero;
  arrow: boolean;
  act: Activity | null;
  mesh: THREE.Mesh;
}

interface Particle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

const busy = (a: AgentState) => a.status === "working" || a.status === "waiting";
const dist = (a: { x: number; z: number }, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);

export class ArenaSim {
  heroes = new Map<string, Hero>();
  enemies: Enemy[] = [];
  shots: Shot[] = [];
  particles: Particle[] = [];
  selected: string | null = null;
  private first = true;
  private actorRoot: THREE.Group;
  private ringPool: THREE.Mesh[] = [];

  constructor(
    public L: ArenaLayout,
    private scene: THREE.Scene,
    private assets: ArenaAssets | null = null,
  ) {
    this.actorRoot = new THREE.Group();
    this.actorRoot.name = "actors";
    scene.add(this.actorRoot);
  }

  setAssets(assets: ArenaAssets | null): void {
    this.assets = assets;
    // Rebuild living meshes with Kenney models when assets arrive mid-session.
    for (const h of this.heroes.values()) {
      const next = makeHeroMesh(h.cls, h.accent, this.assets);
      next.mesh.userData.heroId = h.id;
      this.actorRoot.remove(h.mesh);
      next.mesh.add(h.nameTab);
      this.actorRoot.add(next.mesh);
      h.mesh = next.mesh;
      h.animator = next.animator;
      this.place(h);
    }
    for (const e of this.enemies) {
      const next = makeEnemyMesh(e.kind, this.assets);
      this.actorRoot.remove(e.mesh);
      this.actorRoot.add(next.mesh);
      e.mesh = next.mesh;
      e.animator = next.animator;
      e.mesh.position.set(e.x, 0, e.z);
      e.mesh.rotation.y = e.facing;
    }
  }

  setLayout(L: ArenaLayout): void {
    this.L = L;
    this.enemies.forEach((e) => this.actorRoot.remove(e.mesh));
    this.enemies = [];
    this.shots.forEach((s) => this.actorRoot.remove(s.mesh));
    this.shots = [];
    for (const h of this.heroes.values()) {
      h.home = this.homeFor(h.id);
      h.path = [];
    }
    this.assignSlots();
    for (const h of this.heroes.values()) {
      const p = h.inField ? h.slot : h.home;
      h.x = p.x;
      h.z = p.z;
      this.place(h);
    }
  }

  sync(agents: Map<string, AgentState>): void {
    for (const [id, h] of this.heroes) {
      if (!agents.has(id)) {
        this.poof(h.x, h.z, "#b46cff");
        this.actorRoot.remove(h.mesh);
        this.heroes.delete(id);
      }
    }
    for (const a of agents.values()) {
      let h = this.heroes.get(a.id);
      if (!h) {
        const home = this.homeFor(a.id);
        const start = this.first ? home : { x: this.L.portal.x, z: this.L.portal.z };
        const cls = CLASS_OF[a.agent] ?? "warrior";
        const accent = pcHex(a.pcColor, a.pcId);
        const made = makeHeroMesh(cls, accent, this.assets);
        made.mesh.userData.heroId = a.id;
        const nameTab = makeNameTab(heroLabel(a), accent, a.status);
        made.mesh.add(nameTab);
        this.actorRoot.add(made.mesh);
        h = {
          id: a.id,
          a,
          cls,
          accent,
          x: start.x,
          z: start.z,
          path: [],
          home,
          slot: home,
          inField: false,
          facing: 0,
          moving: false,
          walkT: 0,
          atkT: 0,
          pending: null,
          cooldown: 0.5,
          spawnT: 0.3,
          wanderT: 1 + Math.random() * 3,
          specials: [],
          seenKills: a.kills,
          slimeSince: null,
          mesh: made.mesh,
          animator: made.animator,
          nameTab,
        };
        this.heroes.set(a.id, h);
        this.place(h);
        if (!this.first && !busy(a)) h.path = [home];
      } else {
        if (h.a.pcColor !== a.pcColor) {
          h.accent = pcHex(a.pcColor, a.pcId);
        }
        if (a.kills > h.seenKills && a.activity) {
          for (let i = 0; i < Math.min(3, a.kills - h.seenKills); i++) {
            if (h.specials.length < 3) h.specials.push(a.activity);
          }
        }
        h.seenKills = a.kills;
        h.a = a;
        refreshNameTab(h.nameTab, heroLabel(a), h.accent, a.status);
      }
    }
    this.assignSlots();
    for (const h of this.heroes.values()) {
      const want = busy(h.a);
      if (want !== h.inField) {
        h.inField = want;
        if (this.first && want) {
          h.x = h.slot.x;
          h.z = h.slot.z;
          this.place(h);
        } else this.route(h);
      } else if (want && h.path.length) {
        h.path[h.path.length - 1] = h.slot;
      } else if (want && dist(h, h.slot) > 0.4) {
        h.path = [h.slot];
      }
    }
    this.first = false;
  }

  update(dt: number, now: number): void {
    for (const h of this.heroes.values()) {
      h.atkT = Math.max(0, h.atkT - dt);
      if (h.pending && h.atkT <= 0.25) this.release(h);
      h.moving = false;
      if (h.path.length) {
        const speed = h.inField ? 5.5 : 4;
        this.stepToward(h, h.path[0], speed * dt);
        h.moving = true;
        h.walkT += dt;
        if (dist(h, h.path[0]) < 0.15) h.path.shift();
        this.place(h);
        this.bob(h, dt);
        continue;
      }
      if (!h.inField) {
        h.wanderT -= dt;
        if (h.wanderT <= 0) {
          h.wanderT = 3 + Math.random() * 6;
          const p = this.L.plaza;
          h.path = [
            {
              x: Math.max(p.x, Math.min(p.x + p.w, h.home.x + (Math.random() - 0.5) * 2)),
              z: Math.max(p.z, Math.min(p.z + p.d, h.home.z + (Math.random() - 0.5) * 1.2)),
            },
          ];
        }
        this.bob(h, dt);
        continue;
      }
      if (h.a.status === "working") this.fight(h, dt, now);
      this.bob(h, dt);
      this.highlight(h);
    }

    this.updateEnemies(dt);
    this.updateShots(dt);
    this.updateParticles(dt);
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObjects(this.actorRoot.children, true);
    for (const hit of hits) {
      let o: THREE.Object3D | null = hit.object;
      while (o) {
        if (o.userData.heroId) return o.userData.heroId as string;
        o = o.parent;
      }
    }
    return null;
  }

  private homeFor(id: string): Pt {
    const p = this.L.plaza;
    const hsh = hash(id);
    return {
      x: p.x + 0.6 + ((hsh % 1000) / 1000) * (p.w - 1.2),
      z: p.z + 0.4 + (((hsh >>> 9) % 1000) / 1000) * (p.d - 0.8),
    };
  }

  private assignSlots(): void {
    const f = this.L.field;
    const list = [...this.heroes.values()].filter((h) => busy(h.a)).sort((a, b) => a.a.since - b.a.since || (a.id < b.id ? -1 : 1));
    const n = list.length;
    const cols = Math.max(1, Math.min(n, Math.floor(f.w / 2.2)));
    const rows = Math.ceil(n / cols) || 1;
    list.forEach((h, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const inRow = row === rows - 1 ? n - row * cols : cols;
      h.slot = {
        x: f.x + (f.w * (col + 0.5)) / inRow,
        z: f.z + f.d * (rows === 1 ? 0.42 : (row + 0.5) / rows),
      };
    });
  }

  private route(h: Hero): void {
    const { gateIn, gateOut } = this.L;
    const inVillage = h.z < gateIn.z;
    if (h.inField) h.path = inVillage ? [gateIn, gateOut, h.slot] : [h.slot];
    else h.path = inVillage ? [h.home] : [gateOut, gateIn, h.home];
  }

  private stepToward(o: { x: number; z: number; facing: number }, to: Pt, step: number): void {
    const dx = to.x - o.x;
    const dz = to.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d <= step) {
      o.x = to.x;
      o.z = to.z;
    } else {
      o.x += (dx / d) * step;
      o.z += (dz / d) * step;
    }
    if (d > 0.01) o.facing = Math.atan2(dx, dz);
  }

  private place(h: Hero): void {
    h.mesh.position.set(h.x, 0, h.z);
    h.mesh.rotation.y = h.facing;
  }

  private bob(h: Hero, dt: number): void {
    if (h.animator) {
      if (h.atkT > 0) h.animator.setState("attack");
      else if (h.moving) h.animator.setState("walk");
      else h.animator.setState("idle");
      h.animator.update(dt);
      h.mesh.position.y = 0;
      h.mesh.rotation.z = 0;
      return;
    }
    const y = h.moving ? Math.abs(Math.sin(h.walkT * 10)) * 0.06 : 0;
    h.mesh.position.y = y;
    if (h.atkT > 0) h.mesh.rotation.z = Math.sin(h.atkT * 20) * 0.12;
    else h.mesh.rotation.z = 0;
  }

  private bobEnemy(e: Enemy, dt: number): void {
    if (e.animator) {
      if (e.atkT > 0) e.animator.setState("attack");
      else if (e.moving) e.animator.setState("walk");
      else e.animator.setState("idle");
      e.animator.update(dt);
      e.mesh.position.y = 0;
      return;
    }
    e.mesh.position.y = e.moving ? Math.abs(Math.sin(e.walkT * 8)) * 0.04 : 0;
  }

  private highlight(h: Hero): void {
    const sel = h.id === this.selected;
    h.mesh.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material && "emissive" in obj.material) {
        const m = obj.material as THREE.MeshStandardMaterial;
        if (m.emissive) m.emissive.set(sel ? 0x445566 : 0x000000);
      }
    });
  }

  private fight(h: Hero, dt: number, now: number): void {
    const mine = this.enemies.filter((e) => e.owner === h.id && e.state !== "flee");
    if (now - h.a.since >= SLIME_AFTER_MS && h.slimeSince !== h.a.since && !mine.some((e) => e.kind === "slime")) {
      this.spawn(h, "slime");
      h.slimeSince = h.a.since;
    }
    const wantBoss = now - h.a.since > BOSS_AFTER_MS;
    // Spawn the boss immediately once the timer is met (don't wait for the regular cadence).
    if (wantBoss && !mine.some((e) => e.kind === "boss")) {
      this.spawn(h, "boss");
      h.spawnT = 0.8;
    }
    const want = 1 + Math.min(2, Math.floor(h.a.kills / 6)) + (wantBoss ? 1 : 0);
    h.spawnT -= dt;
    if (mine.filter((e) => e.kind !== "slime").length < want && h.spawnT <= 0) {
      h.spawnT = 0.7 + Math.random() * 0.9;
      this.spawn(h, wantBoss && !mine.some((e) => e.kind === "boss") ? "boss" : null);
    }

    let target: Enemy | null = null;
    let best = Infinity;
    for (const e of mine) {
      const d = dist(h, e);
      if (d < best) {
        best = d;
        target = e;
      }
    }
    h.cooldown -= dt;
    if (!target) return;
    h.facing = Math.atan2(target.x - h.x, target.z - h.z);
    h.mesh.rotation.y = h.facing;
    const ranged = RANGED[h.cls];
    if (best > (ranged ? 6 : 1.6) || h.cooldown > 0) return;

    const act = h.specials.shift() ?? null;
    h.cooldown = (act ? 0.65 : h.a.activity === "think" ? 1.5 : 1.0) + Math.random() * 0.3;
    h.atkT = 0.45;
    h.pending = { target, act };
  }

  private spawn(h: Hero, force: EnemyKind | null): void {
    const sp = this.L.spawns;
    const order = sp.map((p, i) => ({ i, d: dist(p, h) + Math.random() * 4 })).sort((a, b) => a.d - b.d);
    const kind: EnemyKind = force ?? (Math.random() < 0.35 ? "lancer" : "raider");
    // Bosses appear near the hero so they are visible in the camera frustum right away.
    const p = kind === "boss" ? { x: h.x, z: h.z } : sp[order[0]!.i]!;
    const made = makeEnemyMesh(kind, this.assets);
    this.actorRoot.add(made.mesh);
    const e: Enemy = {
      owner: h.id,
      kind,
      x: p.x + (Math.random() - 0.5) * (kind === "boss" ? 1.8 : 0.6),
      z: p.z + (Math.random() - 0.5) * (kind === "boss" ? 1.8 : 0.6) + (kind === "boss" ? 1.2 : 0),
      hp: kind === "boss" ? 1e9 : kind === "slime" ? SLIME_HP : kind === "lancer" ? 3 : 2,
      angle: Math.random() * Math.PI * 2,
      state: "approach",
      fleeTo: p,
      facing: 0,
      walkT: Math.random(),
      flashT: 0,
      atkT: 0,
      cooldown: 1 + Math.random(),
      mesh: made.mesh,
      animator: made.animator,
      moving: false,
    };
    made.mesh.position.set(e.x, 0, e.z);
    this.enemies.push(e);
  }

  private release(h: Hero): void {
    const { target, act } = h.pending!;
    h.pending = null;
    if (!this.enemies.includes(target)) return;
    if (RANGED[h.cls]) {
      const mesh = makeProjectile(h.cls === "archer");
      this.actorRoot.add(mesh);
      this.shots.push({
        x: h.x,
        z: h.z,
        y: 0.9,
        target,
        from: h,
        arrow: h.cls === "archer",
        act,
        mesh,
      });
      mesh.position.set(h.x, 0.9, h.z);
    } else {
      this.hit(h, target, act);
    }
  }

  private updateEnemies(dt: number): void {
    const keep: Enemy[] = [];
    for (const e of this.enemies) {
      e.flashT = Math.max(0, e.flashT - dt);
      e.atkT = Math.max(0, e.atkT - dt);
      const h = this.heroes.get(e.owner);
      const wanted = h && h.inField && (h.a.status === "working" || h.a.status === "waiting");
      if (!wanted && e.state !== "flee") {
        e.state = "flee";
        e.fleeTo = this.L.spawns.reduce((a, b) => (dist(b, e) < dist(a, e) ? b : a));
      }
      const base = e.kind === "boss" || e.kind === "slime" ? 2.2 : e.kind === "lancer" ? 3 : 3.8;
      if (e.state === "flee") {
        this.stepToward(e, e.fleeTo, base * 2.2 * dt);
        e.walkT += dt * 2;
        e.moving = true;
        e.mesh.position.set(e.x, 0, e.z);
        e.mesh.rotation.y = e.facing;
        this.bobEnemy(e, dt);
        if (dist(e, e.fleeTo) < 0.3) {
          this.actorRoot.remove(e.mesh);
          continue;
        }
        keep.push(e);
        continue;
      }
      const waiting = h!.a.status === "waiting";
      if (waiting) e.angle += dt * 0.9;
      const reach = (e.kind === "boss" ? 2.8 : e.kind === "slime" ? 1.8 : 1.3) + (waiting ? 0.8 : 0);
      const goal = { x: h!.x + Math.cos(e.angle) * reach, z: h!.z + Math.sin(e.angle) * reach };
      const d = dist(e, goal);
      if (d > 0.2) {
        this.stepToward(e, goal, base * dt);
        e.walkT += dt;
        e.moving = true;
        e.state = d > 0.8 ? "approach" : "fight";
      } else {
        e.moving = false;
        e.state = "fight";
      }
      e.mesh.position.set(e.x, 0, e.z);
      e.mesh.rotation.y = e.facing;
      if (e.flashT > 0) {
        e.mesh.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material && "emissive" in obj.material) {
            (obj.material as THREE.MeshStandardMaterial).emissive?.set(0xffffff);
          }
        });
      } else {
        e.mesh.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material && "emissive" in obj.material) {
            (obj.material as THREE.MeshStandardMaterial).emissive?.set(0x000000);
          }
        });
      }
      if (e.state === "fight") {
        e.facing = Math.atan2(h!.x - e.x, h!.z - e.z);
        e.cooldown -= dt;
        if (e.cooldown <= 0 && e.atkT <= 0 && !waiting) {
          e.cooldown = 1.1 + Math.random() * 0.9;
          e.atkT = 0.4;
        }
      }
      this.bobEnemy(e, dt);
      keep.push(e);
    }
    this.enemies = keep;
  }

  private updateShots(dt: number): void {
    const keep: Shot[] = [];
    for (const s of this.shots) {
      if (!this.enemies.includes(s.target)) {
        this.actorRoot.remove(s.mesh);
        continue;
      }
      const to = { x: s.target.x, z: s.target.z };
      const d = dist(s, to);
      const step = 12 * dt;
      if (d <= step + 0.2) {
        this.hit(s.from, s.target, s.act);
        this.actorRoot.remove(s.mesh);
        continue;
      }
      s.x += ((to.x - s.x) / d) * step;
      s.z += ((to.z - s.z) / d) * step;
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.lookAt(to.x, s.y, to.z);
      keep.push(s);
    }
    this.shots = keep;
  }

  private hit(h: Hero, e: Enemy, act: Activity | null): void {
    e.flashT = 0.12;
    const dx = e.x - h.x;
    const dz = e.z - h.z;
    const d = Math.hypot(dx, dz) || 1;
    if (e.kind !== "boss") {
      e.x += (dx / d) * 0.25;
      e.z += (dz / d) * 0.25;
    }
    const color =
      act === "edit"
        ? "#ffd23c"
        : act === "command"
          ? "#ff9d3c"
          : act === "search" || act === "read"
            ? "#7fe3ff"
            : act === "web"
              ? "#b46cff"
              : "#f4efe6";
    this.poof(e.x, e.z, color, act ? 10 : 4);
    if (act === "command") this.ring(e.x, e.z, "#ff9d3c");
    e.hp -= act ? (e.kind === "slime" ? 3 : 99) : 1;
    if (e.hp <= 0) {
      this.poof(e.x, e.z, "#f4efe6", 14);
      this.actorRoot.remove(e.mesh);
      this.enemies = this.enemies.filter((x) => x !== e);
    }
  }

  private poof(x: number, z: number, color: string, n = 8): void {
    for (let i = 0; i < n; i++) {
      const mesh = makeSpark(color);
      this.actorRoot.add(mesh);
      mesh.position.set(x, 0.8, z);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 3,
        vy: 1 + Math.random() * 2,
        vz: (Math.random() - 0.5) * 3,
        life: 0.35 + Math.random() * 0.25,
      });
    }
  }

  private ring(x: number, z: number, color: string): void {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.2, 0.35, 16),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.05, z);
    this.actorRoot.add(mesh);
    this.ringPool.push(mesh);
    setTimeout(() => {
      this.actorRoot.remove(mesh);
      this.ringPool = this.ringPool.filter((r) => r !== mesh);
    }, 350);
  }

  private updateParticles(dt: number): void {
    const keep: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy -= 6 * dt;
      if (p.life <= 0) {
        this.actorRoot.remove(p.mesh);
        continue;
      }
      keep.push(p);
    }
    this.particles = keep;
  }
}
