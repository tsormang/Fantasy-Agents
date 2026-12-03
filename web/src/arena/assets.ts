import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/** Vite resolves only files that exist at build time; missing packs simply omit keys. */
const modelUrls = import.meta.glob("../assets/arena/*/*.glb", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

const textureUrls = import.meta.glob("../assets/arena/*/Textures/*.{png,jpg,jpeg,webp}", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

function resolveModelUrl(pack: string, name: string): string | null {
  const hit = Object.entries(modelUrls).find(([p]) => {
    const norm = p.replace(/\\/g, "/");
    return norm.includes(`/${pack}/`) && norm.endsWith(`/${name}.glb`);
  });
  return hit ? hit[1] : null;
}

function resolveTextureUrl(pack: string | null, fileName: string): string | null {
  const lower = fileName.toLowerCase();
  const entries = Object.entries(textureUrls);
  if (pack) {
    const packHit = entries.find(([p]) => {
      const norm = p.replace(/\\/g, "/").toLowerCase();
      return norm.includes(`/${pack.toLowerCase()}/`) && norm.endsWith(`/textures/${lower}`);
    });
    if (packHit) return packHit[1];
  }
  const any = entries.find(([p]) => p.replace(/\\/g, "/").toLowerCase().endsWith(`/textures/${lower}`));
  return any ? any[1] : null;
}

export class ArenaAssets {
  private templates = new Map<string, THREE.Group>();
  private clips = new Map<string, THREE.AnimationClip[]>();
  ready = false;
  /** True when at least one Kenney glb loaded. */
  hasKenney = false;

  async load(): Promise<void> {
    const wanted: [string, string][] = [
      ["mini-arena", "floor"],
      ["mini-arena", "floor-detail"],
      ["mini-arena", "wall"],
      ["mini-arena", "wall-corner"],
      ["mini-arena", "wall-gate"],
      ["mini-arena", "column"],
      ["mini-arena", "column-damaged"],
      ["mini-arena", "banner"],
      ["mini-arena", "statue"],
      ["mini-arena", "tree"],
      ["mini-arena", "trophy"],
      ["mini-arena", "weapon-rack"],
      ["mini-arena", "bricks"],
      ["mini-arena", "border-straight"],
      ["mini-arena", "border-corner"],
      ["mini-arena", "stairs"],
      ["mini-arena", "character-soldier"],
      ["modular-dungeon", "gate"],
      ["modular-dungeon", "gate-door"],
      ["modular-dungeon", "gate-metal-bars"],
      ["modular-dungeon", "template-wall"],
      ["modular-dungeon", "template-wall-corner"],
      ["modular-dungeon", "template-floor"],
      ["kaykit", "mage"],
      ["kaykit", "knight"],
      ["kaykit", "rogue"],
      ["kaykit", "barbarian"],
      ["kaykit-skeletons", "skeleton_warrior"],
      ["kaykit-skeletons", "skeleton_rogue"],
      ["kaykit-skeletons", "skeleton_minion"],
      ["kaykit-skeletons", "skeleton_mage"],
      ["kaykit-dungeon", "floor_tile_small"],
      ["kaykit-dungeon", "floor_tile_small_decorated"],
      ["kaykit-dungeon", "floor_tile_small_broken_a"],
      ["kaykit-dungeon", "floor_tile_small_broken_b"],
      ["kaykit-dungeon", "floor_tile_small_weeds_a"],
      ["kaykit-dungeon", "floor_tile_large"],
      ["kaykit-dungeon", "floor_tile_large_rocks"],
      ["kaykit-dungeon", "floor_wood_small"],
      ["kaykit-dungeon", "wall"],
      ["kaykit-dungeon", "wall_corner"],
      ["kaykit-dungeon", "wall_cracked"],
      ["kaykit-dungeon", "wall_broken"],
      ["kaykit-dungeon", "wall_doorway"],
      ["kaykit-dungeon", "wall_gated"],
      ["kaykit-dungeon", "wall_window_closed"],
      ["kaykit-dungeon", "wall_arched"],
      ["kaykit-dungeon", "wall_pillar"],
      ["kaykit-dungeon", "pillar"],
      ["kaykit-dungeon", "pillar_decorated"],
      ["kaykit-dungeon", "column"],
      ["kaykit-dungeon", "torch_lit"],
      ["kaykit-dungeon", "torch_mounted"],
      ["kaykit-dungeon", "banner_red"],
      ["kaykit-dungeon", "banner_shield_red"],
      ["quaternius", "giant"],
      ["quaternius", "orc"],
      ["kaykit-dungeon", "barrel_large"],
      ["kaykit-dungeon", "barrel_small"],
      ["kaykit-dungeon", "crates_stacked"],
      ["kaykit-dungeon", "box_stacked"],
      ["kaykit-dungeon", "stairs"],
      ["kaykit-dungeon", "stairs_wood"],
      ["kaykit-dungeon", "barrier"],
      ["kaykit-dungeon", "barrier_column"],
      ["blocky-characters", "character-n"],
      ["blocky-characters", "character-o"],
      ["blocky-characters", "character-p"],
      ["blocky-characters", "character-r"],
    ];

    // Load packs sequentially per-model so the URL modifier knows which Textures/ folder to use.
    for (const [pack, name] of wanted) {
      const url = resolveModelUrl(pack, name);
      if (!url) continue;
      try {
        const manager = new THREE.LoadingManager();
        manager.setURLModifier((raw) => {
          const clean = raw.split("?")[0]!.replace(/\\/g, "/");
          const base = clean.split("/").pop()!;
          if (/\.(png|jpe?g|webp)$/i.test(base)) {
            return resolveTextureUrl(pack, base) ?? raw;
          }
          return raw;
        });
        const loader = new GLTFLoader(manager);
        const gltf = await loader.loadAsync(url);
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        const id = `${pack}/${name}`;
        this.templates.set(id, root);
        if (gltf.animations?.length) this.clips.set(id, gltf.animations);
        this.hasKenney = true;
      } catch {
        /* missing or corrupt — procedural fallback */
      }
    }
    this.ready = true;
  }

  has(pack: string, name: string): boolean {
    return this.templates.has(`${pack}/${name}`);
  }

  clone(pack: string, name: string): THREE.Group | null {
    const t = this.templates.get(`${pack}/${name}`);
    if (!t) return null;
    // SkeletonUtils keeps SkinnedMesh ↔ skeleton bindings (Group.clone breaks animations → T-pose).
    const c = cloneSkinned(t) as THREE.Group;
    c.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material) {
        if (Array.isArray(obj.material)) obj.material = obj.material.map((m) => m.clone());
        else obj.material = obj.material.clone();
      }
    });
    return c;
  }

  clipsFor(pack: string, name: string): THREE.AnimationClip[] {
    return this.clips.get(`${pack}/${name}`) ?? [];
  }
}

/** Tint materials toward an accent color (PC faction). */
export function tintGroup(root: THREE.Object3D, hex: string, strength = 0.45): void {
  const accent = new THREE.Color(hex);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat && "color" in mat && mat.color instanceof THREE.Color) {
        mat.color.lerp(accent, strength);
      }
    }
  });
}

export function fitToHeight(root: THREE.Object3D, height: number): void {
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (size.y < 0.001) return;
  const s = height / size.y;
  root.scale.multiplyScalar(s);
  box.setFromObject(root);
  root.position.y -= box.min.y;
}
