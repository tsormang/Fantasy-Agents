import * as THREE from "three";
import type { ArenaAssets } from "./assets";

export interface Pt {
  x: number;
  z: number;
}

export interface Rect extends Pt {
  w: number;
  d: number;
}

export interface ArenaLayout {
  size: number;
  plaza: Rect;
  field: Rect;
  gateIn: Pt;
  gateOut: Pt;
  portal: Pt;
  spawns: Pt[];
  heroGate: Pt;
  enemyGates: Pt[];
}

const STONE = 0x8a8498;
const STONE_DARK = 0x5c5668;
const FLOOR = 0xb8895a;
const FLOOR_DARK = 0x8f6840;
const WOOD = 0x6b4428;
const TORCH = 0xff9a3c;

export function makeLayout(size = 14): ArenaLayout {
  const half = size / 2;
  const fieldPad = 1.6;
  return {
    size,
    plaza: { x: -3, z: -half - 1.1, w: 6, d: 2.6 },
    field: { x: -half + fieldPad, z: -half + fieldPad + 0.6, w: size - fieldPad * 2, d: size - fieldPad * 2 - 1.2 },
    gateIn: { x: 0, z: -half + 0.35 },
    gateOut: { x: 0, z: -half + 1.7 },
    portal: { x: 0, z: -half - 2.2 },
    heroGate: { x: 0, z: -half },
    enemyGates: [
      { x: 0, z: half },
      { x: -half, z: 1.2 },
      { x: half, z: 1.2 },
    ],
    spawns: [
      { x: 0, z: half + 0.9 },
      { x: -half - 0.9, z: 1.2 },
      { x: half + 0.9, z: 1.2 },
      { x: -half * 0.55, z: half + 0.6 },
      { x: half * 0.55, z: half + 0.6 },
    ],
  };
}

export function buildArena(scene: THREE.Scene, L: ArenaLayout, assets?: ArenaAssets | null): THREE.Group {
  // Clear previous arena group if rebuilding
  const existing = scene.getObjectByName("arena");
  if (existing) scene.remove(existing);

  const root = (() => {
    if (assets?.has("kaykit-dungeon", "floor_tile_small")) return buildKayKitDungeon(L, assets);
    if (assets?.hasKenney && assets.has("mini-arena", "floor")) return buildKenneyArena(L, assets);
    return buildProceduralArena(L);
  })();

  scene.background = new THREE.Color(0x221a28);
  scene.fog = new THREE.Fog(0x221a28, 16, 32);
  scene.add(root);
  return root;
}

function placeClone(
  assets: ArenaAssets,
  pack: string,
  name: string,
  parent: THREE.Group,
  x: number,
  z: number,
  rotY = 0,
  scale = 1,
): THREE.Group | null {
  const m = assets.clone(pack, name);
  if (!m) return null;
  m.position.set(x, 0, z);
  m.rotation.y = rotY;
  if (scale !== 1) m.scale.multiplyScalar(scale);
  parent.add(m);
  return m;
}

function floorVariant(assets: ArenaAssets, x: number, z: number): string {
  const h = ((Math.floor(x) * 73856093) ^ (Math.floor(z) * 19349663)) >>> 0;
  if (h % 11 === 0 && assets.has("kaykit-dungeon", "floor_tile_small_decorated")) return "floor_tile_small_decorated";
  if (h % 13 === 0 && assets.has("kaykit-dungeon", "floor_tile_small_broken_a")) return "floor_tile_small_broken_a";
  if (h % 17 === 0 && assets.has("kaykit-dungeon", "floor_tile_small_weeds_a")) return "floor_tile_small_weeds_a";
  if (h % 19 === 0 && assets.has("kaykit-dungeon", "floor_tile_small_broken_b")) return "floor_tile_small_broken_b";
  return "floor_tile_small";
}

function wallVariant(assets: ArenaAssets, i: number): string {
  if (i % 7 === 0 && assets.has("kaykit-dungeon", "wall_cracked")) return "wall_cracked";
  if (i % 11 === 0 && assets.has("kaykit-dungeon", "wall_window_closed")) return "wall_window_closed";
  if (i % 13 === 0 && assets.has("kaykit-dungeon", "wall_broken")) return "wall_broken";
  return "wall";
}

/** KayKit Dungeon Remastered — matches Adventurers/Skeletons art direction. */
function buildKayKitDungeon(L: ArenaLayout, assets: ArenaAssets): THREE.Group {
  const root = new THREE.Group();
  root.name = "arena";
  const half = L.size / 2;
  const tile = 1;

  const outer = new THREE.Mesh(
    new THREE.BoxGeometry(L.size + 6, 0.08, L.size + 6),
    new THREE.MeshStandardMaterial({ color: 0x1e1824, roughness: 1 }),
  );
  outer.position.y = -0.12;
  outer.receiveShadow = true;
  root.add(outer);

  for (let x = -half; x < half; x += tile) {
    for (let z = -half; z < half; z += tile) {
      placeClone(assets, "kaykit-dungeon", floorVariant(assets, x, z), root, x + tile / 2, z + tile / 2, 0, 1);
    }
  }

  // Accent tiles kept off the fight floor (tucked to the edges)
  placeClone(assets, "kaykit-dungeon", "floor_tile_large", root, -half + 2.2, -half + 2.2, 0, 1);
  if (assets.has("kaykit-dungeon", "floor_tile_large_rocks")) {
    placeClone(assets, "kaykit-dungeon", "floor_tile_large_rocks", root, half - 2.2, half - 2.2, Math.PI / 2, 1);
  }

  const gateW = 2.6;
  const sideGateZ = L.enemyGates.find((g) => Math.abs(g.x) > Math.abs(g.z))?.z ?? 1.2;
  let wallI = 0;
  const addWallRun = (axis: "x" | "z", fixed: number, from: number, to: number, rot: number) => {
    for (let p = from; p < to - 0.01; p += 1) {
      const cx = axis === "x" ? p + 0.5 : fixed;
      const cz = axis === "z" ? p + 0.5 : fixed;
      if (axis === "x" && Math.abs(fixed) >= half - 0.1 && Math.abs(cx) < gateW / 2) continue;
      if (axis === "z" && Math.abs(fixed) >= half - 0.1 && Math.abs(cz) < gateW / 2) continue;
      if (axis === "z" && Math.abs(fixed) >= half - 0.1 && Math.abs(cz - sideGateZ) < gateW / 2) continue;
      placeClone(assets, "kaykit-dungeon", wallVariant(assets, wallI++), root, cx, cz, rot);
    }
  };

  // Keep back/left walls only — drop the two camera-facing (east + north) runs for visibility.
  addWallRun("x", -half, -half, half, 0);
  addWallRun("z", -half, -half, half, Math.PI / 2);

  for (const [x, z, rot] of [
    [-half, -half, 0],
    [half, -half, -Math.PI / 2],
    [-half, half, Math.PI / 2],
  ] as const) {
    placeClone(assets, "kaykit-dungeon", "wall_corner", root, x, z, rot);
    placeClone(assets, "kaykit-dungeon", "pillar", root, x, z, 0, 1);
  }

  // Strong overhead light at the top of the back-wall corner, aimed into the room.
  {
    const lx = -half + 1.1;
    const lz = -half + 1.1;
    const ly = 5.2;
    const fixture = new THREE.Group();
    fixture.name = "cornerLamp";
    fixture.position.set(lx, ly, lz);
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.05, 0.7, 6),
      new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.85, metalness: 0.2 }),
    );
    arm.rotation.z = Math.PI / 5;
    arm.position.set(0.15, 0.2, 0.15);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 12),
      new THREE.MeshStandardMaterial({
        color: 0xfff0c8,
        emissive: 0xffd090,
        emissiveIntensity: 5,
        roughness: 0.25,
      }),
    );
    fixture.add(arm, bulb);
    root.add(fixture);

    const key = new THREE.PointLight(0xfff0d8, 18, 32, 0.9);
    key.position.set(lx, ly - 0.15, lz);
    key.name = "cornerKey";
    root.add(key);

    const spot = new THREE.SpotLight(0xfff6e0, 14, 36, Math.PI / 2.4, 0.35, 0.85);
    spot.position.set(lx, ly, lz);
    spot.target.position.set(2, 0, 2);
    spot.name = "cornerSpot";
    spot.castShadow = true;
    root.add(spot);
    root.add(spot.target);
  }

  placeClone(assets, "kaykit-dungeon", "wall_doorway", root, L.heroGate.x, L.heroGate.z, 0) ||
    placeClone(assets, "kaykit-dungeon", "wall_gated", root, L.heroGate.x, L.heroGate.z, 0);

  // Only the west enemy gate still sits on a wall; north/east stay open for the camera.
  for (const g of L.enemyGates) {
    if (g.x > 0 || g.z > half - 0.5) continue;
    const rot = Math.abs(g.x) > Math.abs(g.z) ? (Math.PI / 2) * Math.sign(g.x || 1) : Math.PI;
    placeClone(assets, "kaykit-dungeon", "wall_gated", root, g.x, g.z, rot) ||
      placeClone(assets, "kaykit-dungeon", "wall_doorway", root, g.x, g.z, rot);
  }

  // Props — wall edges only (no center chest)
  placeClone(assets, "kaykit-dungeon", "banner_red", root, -2.2, -half + 0.85, 0);
  placeClone(assets, "kaykit-dungeon", "banner_shield_red", root, 2.2, -half + 0.85, 0);
  placeClone(assets, "kaykit-dungeon", "pillar_decorated", root, -half + 1.2, -half + 1.2, Math.PI / 4);
  placeClone(assets, "kaykit-dungeon", "column", root, half - 1.2, -half + 1.2, -Math.PI / 4);
  placeClone(assets, "kaykit-dungeon", "barrel_large", root, -half + 1.05, half - 1.15, 0.4);
  placeClone(assets, "kaykit-dungeon", "barrel_small", root, -half + 1.55, half - 1.05, -0.3);
  placeClone(assets, "kaykit-dungeon", "crates_stacked", root, half - 1.05, half - 1.15, Math.PI / 5);
  placeClone(assets, "kaykit-dungeon", "box_stacked", root, half - 1.15, -half + 1.6, -0.35);
  placeClone(assets, "kaykit-dungeon", "barrier", root, half - 1.3, half - 2.4, 0.15);

  // Wood plaza outside hero gate
  for (let i = 0; i < 5; i++) {
    placeClone(assets, "kaykit-dungeon", "floor_wood_small", root, -2.6 + i * 1.3, -half - 1.5, 0) ||
      placeClone(assets, "kaykit-dungeon", "floor_tile_small", root, -2.6 + i * 1.3, -half - 1.5, 0);
  }

  // KayKit torches + warm point lights
  for (const t of [
    { x: -half + 1.0, z: -half + 2.6 },
    { x: half - 1.0, z: -half + 2.6 },
    { x: -half + 1.0, z: half - 2.6 },
    { x: half - 1.0, z: half - 2.6 },
    { x: -2.6, z: -half + 0.4 },
    { x: 2.6, z: -half + 0.4 },
  ]) {
    const torch =
      placeClone(assets, "kaykit-dungeon", "torch_mounted", root, t.x, t.z, 0) ||
      placeClone(assets, "kaykit-dungeon", "torch_lit", root, t.x, t.z, 0);
    if (torch) {
      const light = new THREE.PointLight(TORCH, 2.2, 9, 1.7);
      light.position.set(0, 1.4, 0);
      torch.add(light);
    } else {
      root.add(makeTorch(t.x, t.z));
    }
  }

  return root;
}

function buildKenneyArena(L: ArenaLayout, assets: ArenaAssets): THREE.Group {
  const root = new THREE.Group();
  root.name = "arena";
  const half = L.size / 2;
  const tile = 1;

  // Outer void pad
  const outer = new THREE.Mesh(
    new THREE.BoxGeometry(L.size + 6, 0.08, L.size + 6),
    new THREE.MeshStandardMaterial({ color: 0x2a2433, roughness: 1 }),
  );
  outer.position.y = -0.12;
  outer.receiveShadow = true;
  root.add(outer);

  // Floor grid — Mini Arena tiles
  for (let x = -half; x < half; x += tile) {
    for (let z = -half; z < half; z += tile) {
      const detail = (Math.floor(x) + Math.floor(z)) % 5 === 0 && assets.has("mini-arena", "floor-detail");
      placeClone(
        assets,
        "mini-arena",
        detail ? "floor-detail" : "floor",
        root,
        x + tile / 2,
        z + tile / 2,
        0,
        1,
      );
    }
  }

  // Perimeter walls with gate gaps
  const gateW = 3;
  const addWallRun = (axis: "x" | "z", fixed: number, from: number, to: number, rot: number) => {
    for (let p = from; p < to - 0.01; p += 1) {
      const cx = axis === "x" ? p + 0.5 : fixed;
      const cz = axis === "z" ? p + 0.5 : fixed;
      // skip gate openings
      if (axis === "x" && Math.abs(fixed) >= half - 0.1 && Math.abs(cx) < gateW / 2) continue;
      if (axis === "z" && Math.abs(fixed) >= half - 0.1 && Math.abs(cz) < gateW / 2) continue;
      // side gates on east/west around z≈2
      if (axis === "z" && Math.abs(fixed) >= half - 0.1 && Math.abs(cz - 2) < gateW / 2) continue;
      placeClone(assets, "mini-arena", "wall", root, cx, cz, rot);
    }
  };

  addWallRun("x", -half, -half, half, 0);
  addWallRun("x", half, -half, half, Math.PI);
  addWallRun("z", -half, -half, half, Math.PI / 2);
  addWallRun("z", half, -half, half, -Math.PI / 2);

  // Corners
  for (const [x, z, rot] of [
    [-half, -half, 0],
    [half, -half, -Math.PI / 2],
    [-half, half, Math.PI / 2],
    [half, half, Math.PI],
  ] as const) {
    placeClone(assets, "mini-arena", "wall-corner", root, x, z, rot);
    placeClone(assets, "mini-arena", "column", root, x, z, 0, 1);
  }

  // Gates
  const heroGate =
    placeClone(assets, "mini-arena", "wall-gate", root, L.heroGate.x, L.heroGate.z, 0) ||
    placeClone(assets, "modular-dungeon", "gate", root, L.heroGate.x, L.heroGate.z, 0, 1.2);
  void heroGate;

  for (const g of L.enemyGates) {
    const rot = Math.abs(g.x) > Math.abs(g.z) ? Math.PI / 2 * Math.sign(g.x || 1) : Math.PI;
    placeClone(assets, "mini-arena", "wall-gate", root, g.x, g.z, rot) ||
      placeClone(assets, "modular-dungeon", "gate-metal-bars", root, g.x, g.z, rot, 1.1);
  }

  // Props (scaled to compact footprint)
  placeClone(assets, "mini-arena", "banner", root, -2.4, -half + 0.9, 0);
  placeClone(assets, "mini-arena", "banner", root, 2.4, -half + 0.9, 0);
  placeClone(assets, "mini-arena", "statue", root, -half + 1.6, -half + 1.6, Math.PI / 4);
  placeClone(assets, "mini-arena", "statue", root, half - 1.6, -half + 1.6, -Math.PI / 4);
  placeClone(assets, "mini-arena", "tree", root, -half - 1.4, -half - 1.0, 0);
  placeClone(assets, "mini-arena", "tree", root, half + 1.4, -half - 1.0, 0);
  placeClone(assets, "mini-arena", "weapon-rack", root, -half + 1.1, half - 1.6, Math.PI);
  placeClone(assets, "mini-arena", "trophy", root, 0, 0, 0);
  placeClone(assets, "mini-arena", "stairs", root, -half + 2.0, half - 0.8, Math.PI);
  placeClone(assets, "mini-arena", "column-damaged", root, half - 2.0, half - 2.0, 0);
  placeClone(assets, "mini-arena", "bricks", root, -2.6, half - 1.1, 0);

  // Plaza pads outside hero gate
  for (let i = 0; i < 5; i++) {
    placeClone(assets, "mini-arena", "floor", root, -2.6 + i * 1.3, -half - 1.6, 0) ||
      (() => {
        const pad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.45, 0.12, 6),
          new THREE.MeshStandardMaterial({ color: 0x6a5a48, roughness: 0.95 }),
        );
        pad.position.set(-2.6 + i * 1.3, 0.02, -half - 1.6);
        root.add(pad);
      })();
  }

  // Torches (procedural lights — Kenney packs don't include torch props)
  for (const t of [
    { x: -half + 1.0, z: -half + 2.8 },
    { x: half - 1.0, z: -half + 2.8 },
    { x: -half + 1.0, z: half - 2.8 },
    { x: half - 1.0, z: half - 2.8 },
    { x: -2.8, z: -half + 0.45 },
    { x: 2.8, z: -half + 0.45 },
  ]) {
    root.add(makeTorch(t.x, t.z));
  }

  return root;
}

function buildProceduralArena(L: ArenaLayout): THREE.Group {
  const root = new THREE.Group();
  root.name = "arena";
  const half = L.size / 2;
  const wallH = 2.4;

  const floorMat = new THREE.MeshStandardMaterial({ color: FLOOR, roughness: 0.92, metalness: 0.05 });
  const floorAlt = new THREE.MeshStandardMaterial({ color: FLOOR_DARK, roughness: 0.92, metalness: 0.05 });
  const tile = 1;
  for (let x = -half; x < half; x += tile) {
    for (let z = -half; z < half; z += tile) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(tile * 0.98, 0.18, tile * 0.98),
        (Math.floor(x) + Math.floor(z)) % 2 === 0 ? floorMat : floorAlt,
      );
      mesh.position.set(x + tile / 2, -0.09, z + tile / 2);
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }

  const outer = new THREE.Mesh(
    new THREE.BoxGeometry(L.size + 8, 0.12, L.size + 8),
    new THREE.MeshStandardMaterial({ color: 0x3a3544, roughness: 1 }),
  );
  outer.position.y = -0.2;
  outer.receiveShadow = true;
  root.add(outer);

  const wallMat = new THREE.MeshStandardMaterial({ color: STONE, roughness: 0.85 });
  const wallDark = new THREE.MeshStandardMaterial({ color: STONE_DARK, roughness: 0.9 });
  const woodMat = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.9 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x9a94a8, roughness: 0.7 });

  const addWall = (cx: number, cz: number, w: number, d: number, h = wallH) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    m.position.set(cx, h / 2, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  };

  const gateW = 3.2;
  const northSpan = (L.size - gateW) / 2;
  addWall(-half + northSpan / 2, -half, northSpan, 0.6);
  addWall(half - northSpan / 2, -half, northSpan, 0.6);
  addWall(-half + northSpan / 2, half, northSpan, 0.6);
  addWall(half - northSpan / 2, half, northSpan, 0.6);
  const sideSpan = (L.size - gateW) / 2;
  addWall(-half, -half + sideSpan / 2 + 1, 0.6, sideSpan);
  addWall(-half, half - sideSpan / 2 - 1, 0.6, sideSpan);
  addWall(half, -half + sideSpan / 2 + 1, 0.6, sideSpan);
  addWall(half, half - sideSpan / 2 - 1, 0.6, sideSpan);

  for (const g of [L.heroGate, ...L.enemyGates]) {
    const arch = makeGateArch(gateW, wallH, wallDark as THREE.Material, woodMat as THREE.Material);
    arch.position.set(g.x, 0, g.z);
    if (Math.abs(g.x) > Math.abs(g.z)) arch.rotation.y = Math.PI / 2;
    root.add(arch);
  }

  for (const [x, z] of [
    [-half, -half],
    [half, -half],
    [-half, half],
    [half, half],
  ] as const) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.9, wallH + 0.6, 0.9), pillarMat);
    p.position.set(x, (wallH + 0.6) / 2, z);
    p.castShadow = true;
    root.add(p);
  }

  for (const t of [
    { x: -half + 1.0, z: -half + 2.8 },
    { x: half - 1.0, z: -half + 2.8 },
    { x: -half + 1.0, z: half - 2.8 },
    { x: half - 1.0, z: half - 2.8 },
    { x: -2.8, z: -half + 0.45 },
    { x: 2.8, z: -half + 0.45 },
  ]) {
    root.add(makeTorch(t.x, t.z));
  }

  for (let i = 0; i < 5; i++) {
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.45, 0.12, 6),
      new THREE.MeshStandardMaterial({ color: 0x6a5a48, roughness: 0.95 }),
    );
    pad.position.set(-2.6 + i * 1.3, 0.02, -half - 1.6);
    root.add(pad);
  }

  return root;
}

function makeGateArch(width: number, height: number, stone: THREE.Material, wood: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const postL = new THREE.Mesh(new THREE.BoxGeometry(0.5, height, 0.5), stone);
  postL.position.set(-width / 2, height / 2, 0);
  const postR = postL.clone();
  postR.position.x = width / 2;
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(width + 0.6, 0.45, 0.55), stone);
  lintel.position.set(0, height + 0.1, 0);
  const door = new THREE.Mesh(new THREE.BoxGeometry(width - 0.4, height * 0.85, 0.12), wood);
  door.position.set(0, (height * 0.85) / 2, 0.05);
  door.name = "gateDoor";
  for (const m of [postL, postR, lintel, door]) {
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function makeTorch(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const stick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 0.7, 5),
    new THREE.MeshStandardMaterial({ color: WOOD }),
  );
  stick.position.y = 1.1;
  const flame = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 6, 6),
    new THREE.MeshStandardMaterial({ color: TORCH, emissive: TORCH, emissiveIntensity: 2.2 }),
  );
  flame.position.y = 1.55;
  flame.name = "torchFlame";
  const light = new THREE.PointLight(TORCH, 2.4, 10, 1.6);
  light.position.y = 1.55;
  g.add(stick, flame, light);
  g.position.set(x, 0, z);
  return g;
}

export function lightArena(scene: THREE.Scene): void {
  const existing = scene.getObjectByName("arenaLights");
  if (existing) scene.remove(existing);
  const group = new THREE.Group();
  group.name = "arenaLights";
  const ambient = new THREE.AmbientLight(0xfff0e0, 0.45);
  group.add(ambient);
  const hemi = new THREE.HemisphereLight(0xfff2e4, 0x3a2a38, 1.05);
  group.add(hemi);
  const dir = new THREE.DirectionalLight(0xfff0d8, 1.55);
  dir.position.set(6, 14, 5);
  dir.castShadow = true;
  dir.shadow.mapSize.set(1024, 1024);
  dir.shadow.camera.left = -12;
  dir.shadow.camera.right = 12;
  dir.shadow.camera.top = 12;
  dir.shadow.camera.bottom = -12;
  group.add(dir);
  const fill = new THREE.DirectionalLight(0xa8b8ff, 0.55);
  fill.position.set(-5, 7, -3);
  group.add(fill);
  const rim = new THREE.DirectionalLight(0xffc080, 0.4);
  rim.position.set(0, 4, -8);
  group.add(rim);
  // Persistent back-corner wash (complements the dungeon fixture light).
  const corner = new THREE.PointLight(0xffe6c0, 12, 28, 1);
  corner.position.set(-5.5, 5.0, -5.5);
  corner.name = "arenaCornerWash";
  group.add(corner);
  scene.add(group);
}
