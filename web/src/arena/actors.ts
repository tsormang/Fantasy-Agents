import * as THREE from "three";
import { createEnemyAnimator, createHeroAnimator, type CharAnimator } from "./anim";
import { fitToHeight, tintGroup, type ArenaAssets } from "./assets";
import { CLASS_COLOR, type EnemyKind, type HeroClass } from "./classes";

export type { EnemyKind };

export type HeroAnimator = CharAnimator;

const ENEMY_COLOR: Record<EnemyKind, number> = {
  raider: 0x4a3038,
  lancer: 0x3a2840,
  slime: 0x5ecf6a,
  boss: 0x1a1218,
};

/** KayKit Adventurers: Mage→monk, Knight→warrior, Rogue→archer */
const KAYKIT_HERO: Record<HeroClass, string> = {
  monk: "mage",
  warrior: "knight",
  archer: "rogue",
};

/** KayKit Skeletons — same art family as Adventurers */
const KAYKIT_ENEMY: Record<Exclude<EnemyKind, "boss">, string> = {
  raider: "skeleton_warrior",
  lancer: "skeleton_rogue",
  slime: "skeleton_minion",
};

const ENEMY_FALLBACK: Record<EnemyKind, string> = {
  raider: "character-n",
  lancer: "character-o",
  slime: "character-p",
  boss: "character-r",
};

export function makeHeroMesh(
  cls: HeroClass,
  accentHex: string,
  assets?: ArenaAssets | null,
): { mesh: THREE.Group; animator: CharAnimator | null } {
  const kaykit = assets?.clone("kaykit", KAYKIT_HERO[cls]);
  if (kaykit) {
    const g = new THREE.Group();
    g.name = "hero";
    fitToHeight(kaykit, 1.55);
    tintGroup(kaykit, accentHex, 0.22);
    g.add(kaykit);
    g.add(hitProxy(1.55));
    const clips = assets?.clipsFor("kaykit", KAYKIT_HERO[cls]) ?? [];
    const animator = createHeroAnimator(kaykit, clips, cls);
    return { mesh: g, animator };
  }

  const blocky = assets?.clone("blocky-characters", cls === "monk" ? "character-c" : cls === "archer" ? "character-e" : "character-a");
  if (blocky) {
    const g = new THREE.Group();
    g.name = "hero";
    fitToHeight(blocky, 1.35);
    tintGroup(blocky, accentHex, 0.35);
    g.add(blocky);
    g.add(hitProxy());
    return { mesh: g, animator: null };
  }

  return { mesh: makeProceduralHero(cls, accentHex), animator: null };
}

export function makeEnemyMesh(
  kind: EnemyKind,
  assets?: ArenaAssets | null,
): { mesh: THREE.Group; animator: CharAnimator | null } {
  // Bosses: Quaternius Giant (primary) or Orc — distinctly larger than skeleton fodder.
  if (kind === "boss" && assets) {
    const bossName = assets.has("quaternius", "giant")
      ? "giant"
      : assets.has("quaternius", "orc")
        ? "orc"
        : null;
    if (bossName) {
      const model = assets.clone("quaternius", bossName)!;
      const g = new THREE.Group();
      g.name = "enemy";
      fitToHeight(model, bossName === "giant" ? 3.15 : 2.55);
      tintGroup(model, "#3a1840", 0.18);
      g.add(model);
      g.add(hitProxy(bossName === "giant" ? 3.0 : 2.4));
      const clips = assets.clipsFor("quaternius", bossName);
      const animator = createEnemyAnimator(model, clips, kind);
      return { mesh: g, animator };
    }
    // Fallback: oversized skeleton mage / barbarian
    const skel = assets?.clone("kaykit-skeletons", "skeleton_mage");
    if (skel) {
      const g = new THREE.Group();
      g.name = "enemy";
      fitToHeight(skel, 2.6);
      tintGroup(skel, "#3a1840", 0.28);
      g.add(skel);
      g.add(hitProxy(2.5));
      const clips = assets?.clipsFor("kaykit-skeletons", "skeleton_mage") ?? [];
      return { mesh: g, animator: createEnemyAnimator(skel, clips, kind) };
    }
    const barb = assets?.clone("kaykit", "barbarian");
    if (barb) {
      const g = new THREE.Group();
      g.name = "enemy";
      fitToHeight(barb, 2.5);
      tintGroup(barb, "#2a1520", 0.35);
      g.add(barb);
      return { mesh: g, animator: null };
    }
  }

  const skelName = KAYKIT_ENEMY[kind as Exclude<EnemyKind, "boss">];
  const skel = skelName ? assets?.clone("kaykit-skeletons", skelName) : null;
  if (skel && skelName) {
    const g = new THREE.Group();
    g.name = "enemy";
    const height = kind === "slime" ? 1.15 : 1.45;
    fitToHeight(skel, height);
    if (kind === "slime") tintGroup(skel, "#5ecf6a", 0.35);
    else if (kind === "raider") tintGroup(skel, "#5a3038", 0.2);
    g.add(skel);
    const clips = assets?.clipsFor("kaykit-skeletons", skelName) ?? [];
    const animator = createEnemyAnimator(skel, clips, kind);
    return { mesh: g, animator };
  }

  const name = ENEMY_FALLBACK[kind];
  const kenney =
    assets?.clone("blocky-characters", name) ||
    (kind === "lancer" ? assets?.clone("mini-arena", "character-soldier") : null);
  if (kenney) {
    const g = new THREE.Group();
    g.name = "enemy";
    fitToHeight(kenney, kind === "slime" ? 1.1 : 1.3);
    if (kind === "slime") {
      kenney.scale.x *= 1.25;
      kenney.scale.z *= 1.25;
      tintGroup(kenney, "#5ecf6a", 0.55);
    } else if (kind === "raider") tintGroup(kenney, "#5a3038", 0.4);
    g.add(kenney);
    return { mesh: g, animator: null };
  }

  return { mesh: makeProceduralEnemy(kind), animator: null };
}

function hitProxy(height = 1.4): THREE.Mesh {
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, height, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = height / 2;
  hit.name = "hitProxy";
  hit.userData.pickable = true;
  return hit;
}

function makeProceduralHero(cls: HeroClass, accentHex: string): THREE.Group {
  const g = new THREE.Group();
  g.name = "hero";
  const bodyCol = new THREE.Color(CLASS_COLOR[cls]);
  const accent = new THREE.Color(accentHex);
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8b592, roughness: 0.8 });
  const cloth = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.75 });
  const trim = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.6 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.35), cloth);
  body.position.y = 0.7;
  body.castShadow = true;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), skin);
  head.position.y = 1.2;
  head.castShadow = true;
  const cape = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.55, 0.12), trim);
  cape.position.set(0, 0.75, -0.22);
  cape.castShadow = true;

  if (cls === "warrior") {
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.35), trim);
    shield.position.set(-0.38, 0.7, 0.05);
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.08), new THREE.MeshStandardMaterial({ color: 0xc0c8d4 }));
    sword.position.set(0.4, 0.85, 0.1);
    g.add(shield, sword);
  } else if (cls === "archer") {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.04, 4, 10, Math.PI), trim);
    bow.rotation.y = Math.PI / 2;
    bow.position.set(0.35, 0.75, 0);
    g.add(bow);
  } else {
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.1, 5), new THREE.MeshStandardMaterial({ color: 0x8a5a34 }));
    staff.position.set(0.4, 0.7, 0);
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 6, 6),
      new THREE.MeshStandardMaterial({ color: 0xb46cff, emissive: 0xb46cff, emissiveIntensity: 0.6 }),
    );
    orb.position.set(0.4, 1.3, 0);
    g.add(staff, orb);
  }

  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 0.28), cloth);
  legs.position.y = 0.2;
  g.add(body, head, cape, legs, hitProxy());
  return g;
}

function makeProceduralEnemy(kind: EnemyKind): THREE.Group {
  const g = new THREE.Group();
  g.name = "enemy";
  const col = ENEMY_COLOR[kind];
  const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 });
  const scale = kind === "boss" ? 1.6 : kind === "slime" ? 1.35 : 1;

  if (kind === "slime") {
    const blob = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), mat);
    blob.scale.set(1.2, 0.85, 1.2);
    blob.position.y = 0.35;
    blob.castShadow = true;
    g.add(blob);
  } else {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.65, 0.35), mat);
    body.position.y = 0.65;
    body.castShadow = true;
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.36, 0.36),
      new THREE.MeshStandardMaterial({ color: kind === "boss" ? 0x2a2030 : 0x5a4050 }),
    );
    head.position.y = 1.15;
    head.castShadow = true;
    if (kind === "lancer" || kind === "boss") {
      const spear = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 1.2, 4),
        new THREE.MeshStandardMaterial({ color: 0xaaa8b0 }),
      );
      spear.position.set(0.35, 0.9, 0.1);
      spear.rotation.z = -0.4;
      g.add(spear);
    }
    g.add(body, head);
  }

  g.scale.setScalar(scale);
  return g;
}

export function makeProjectile(arrow: boolean): THREE.Mesh {
  if (arrow) {
    return new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.35, 4), new THREE.MeshStandardMaterial({ color: 0xd8c090 }));
  }
  return new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 6, 6),
    new THREE.MeshStandardMaterial({ color: 0xb9f06a, emissive: 0x88cc44, emissiveIntensity: 0.8 }),
  );
}

export function makeSpark(color: string): THREE.Mesh {
  return new THREE.Mesh(new THREE.SphereGeometry(0.08, 4, 4), new THREE.MeshBasicMaterial({ color }));
}

const STATUS_INK: Record<string, string> = {
  working: "#ffe9a8",
  waiting: "#ff9a80",
  idle: "#e8eef6",
  stale: "#9aa3ad",
};

/** Flat name tab sprite that always faces the camera. */
export function makeNameTab(text: string, accentHex: string, status = "idle"): THREE.Sprite {
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: paintNameTab(text, accentHex, status),
      transparent: true,
      depthTest: true,
      depthWrite: false,
    }),
  );
  sprite.name = "nameTab";
  sprite.center.set(0.5, 0);
  sprite.position.y = 1.85;
  sprite.scale.set(1.8, 0.48, 1);
  sprite.userData.tabKey = "";
  refreshNameTab(sprite, text, accentHex, status);
  return sprite;
}

export function refreshNameTab(sprite: THREE.Sprite, text: string, accentHex: string, status = "idle"): void {
  const key = `${text}|${accentHex}|${status}`;
  if (sprite.userData.tabKey === key) return;
  sprite.userData.tabKey = key;
  const map = paintNameTab(text, accentHex, status);
  const prev = sprite.material.map;
  sprite.material.map = map;
  sprite.material.needsUpdate = true;
  prev?.dispose();
  // Keep readable width for longer names without dwarfing short ones.
  const w = Math.min(2.6, Math.max(1.4, 0.11 * text.length + 0.9));
  sprite.scale.set(w, w * 0.28, 1);
}

function paintNameTab(text: string, accentHex: string, status: string): THREE.CanvasTexture {
  const label = (text || "unknown").slice(0, 22);
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, canvas.width, canvas.height);

  const padX = 14;
  const tabH = 36;
  const tabY = 14;
  g.font = "700 22px 'Segoe UI', system-ui, sans-serif";
  const tw = Math.ceil(g.measureText(label).width);
  const tabW = Math.min(canvas.width - 8, Math.max(72, tw + padX * 2));
  const tabX = (canvas.width - tabW) / 2;
  const r = 8;

  // Tab body
  g.fillStyle = "rgba(18, 14, 22, 0.88)";
  roundRect(g, tabX, tabY, tabW, tabH, r);
  g.fill();

  // Accent top strip (tab feel)
  g.fillStyle = accentHex;
  roundRect(g, tabX, tabY, tabW, 7, { tl: r, tr: r, br: 0, bl: 0 });
  g.fill();

  // Soft border
  g.strokeStyle = accentHex;
  g.globalAlpha = 0.55;
  g.lineWidth = 2;
  roundRect(g, tabX + 1, tabY + 1, tabW - 2, tabH - 2, r - 1);
  g.stroke();
  g.globalAlpha = 1;

  g.fillStyle = STATUS_INK[status] ?? STATUS_INK.idle!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, canvas.width / 2, tabY + tabH * 0.58);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number | { tl: number; tr: number; br: number; bl: number },
): void {
  const r = typeof radius === "number" ? { tl: radius, tr: radius, br: radius, bl: radius } : radius;
  g.beginPath();
  g.moveTo(x + r.tl, y);
  g.lineTo(x + w - r.tr, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r.tr);
  g.lineTo(x + w, y + h - r.br);
  g.quadraticCurveTo(x + w, y + h, x + w - r.br, y + h);
  g.lineTo(x + r.bl, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r.bl);
  g.lineTo(x, y + r.tl);
  g.quadraticCurveTo(x, y, x + r.tl, y);
  g.closePath();
}

export function paintPortrait(cls: HeroClass, accentHex: string, size = 48): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1b1622";
  g.fillRect(0, 0, size, size);
  g.fillStyle = accentHex;
  g.fillRect(4, 28, 40, 16);
  g.fillStyle = CLASS_COLOR[cls];
  g.fillRect(12, 14, 24, 22);
  g.fillStyle = "#e8b592";
  g.fillRect(16, 6, 16, 14);
  g.strokeStyle = "#f4efe6";
  g.lineWidth = 2;
  g.strokeRect(2, 2, size - 4, size - 4);
  g.fillStyle = "#f4efe6";
  g.font = "bold 10px monospace";
  g.textAlign = "center";
  g.fillText(cls[0]!.toUpperCase(), size / 2, size - 6);
  return c;
}
