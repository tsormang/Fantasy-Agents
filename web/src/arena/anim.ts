import * as THREE from "three";
import type { EnemyKind, HeroClass } from "./classes";

export type AnimState = "idle" | "walk" | "attack";

const HERO_CLIP: Record<HeroClass, Record<AnimState, string[]>> = {
  monk: {
    idle: ["Idle", "Unarmed_Idle", "2H_Melee_Idle"],
    walk: ["Walking_A", "Walking_B", "Walking_C", "Running_A"],
    attack: ["Spellcast_Shoot", "Spellcast_Long", "Spellcasting", "1H_Ranged_Shoot", "1H_Melee_Attack_Chop"],
  },
  warrior: {
    idle: ["Idle", "Unarmed_Idle", "2H_Melee_Idle"],
    walk: ["Walking_A", "Walking_B", "Running_A"],
    attack: ["1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Stab", "2H_Melee_Attack_Chop"],
  },
  archer: {
    idle: ["Idle", "Unarmed_Idle"],
    walk: ["Walking_A", "Walking_B", "Running_A"],
    attack: ["2H_Ranged_Shoot", "1H_Ranged_Shoot", "2H_Ranged_Shooting", "1H_Melee_Attack_Stab"],
  },
};

/** KayKit Skeletons share the same clip names as Adventurers. */
const ENEMY_CLIP: Record<EnemyKind, Record<AnimState, string[]>> = {
  raider: {
    idle: ["Idle", "Unarmed_Idle", "2H_Melee_Idle"],
    walk: ["Walking_A", "Walking_B", "Running_A"],
    attack: ["1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Stab"],
  },
  lancer: {
    idle: ["Idle", "Unarmed_Idle"],
    walk: ["Walking_A", "Walking_B", "Running_A"],
    attack: ["1H_Melee_Attack_Stab", "1H_Melee_Attack_Chop", "Dualwield_Melee_Attack_Stab"],
  },
  slime: {
    idle: ["Idle", "Unarmed_Idle"],
    walk: ["Walking_A", "Walking_B", "Running_A"],
    attack: ["Unarmed_Melee_Attack_Punch_A", "1H_Melee_Attack_Chop", "Unarmed_Melee_Attack_Kick"],
  },
  boss: {
    // Quaternius Giant/Orc clip names are nested ("…|Idle"); fuzzy match still hits.
    idle: ["Idle", "Spellcasting", "2H_Melee_Idle"],
    walk: ["Walk", "Walking_A", "Run", "Running_A"],
    attack: ["Attack", "Punch", "Spellcast_Shoot", "1H_Melee_Attack_Chop"],
  },
};

function pickClip(clips: THREE.AnimationClip[], names: string[]): THREE.AnimationClip | null {
  for (const want of names) {
    const hit = clips.find((c) => c.name === want || c.name.toLowerCase() === want.toLowerCase());
    if (hit) return hit;
  }
  for (const want of names) {
    const hit = clips.find((c) => c.name.toLowerCase().includes(want.toLowerCase()));
    if (hit) return hit;
  }
  // Never fall back to T-Pose / basepose as the only action.
  const usable = clips.find((c) => !/t[-_]?pose|basepose/i.test(c.name));
  return usable ?? clips[0] ?? null;
}

export interface CharAnimator {
  mixer: THREE.AnimationMixer;
  setState(state: AnimState, force?: boolean): void;
  update(dt: number): void;
}

/** @deprecated alias — heroes and enemies share the same mixer helper */
export type HeroAnimator = CharAnimator;

function createAnimator(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
  prefs: Record<AnimState, string[]>,
): CharAnimator | null {
  if (!clips.length) return null;
  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map<AnimState, THREE.AnimationAction>();
  let current: AnimState | null = null;

  for (const state of ["idle", "walk", "attack"] as AnimState[]) {
    const clip = pickClip(clips, prefs[state]);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    action.enabled = true;
    if (state === "attack") {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
    }
    actions.set(state, action);
  }

  if (!actions.size) return null;

  const setState = (state: AnimState, force = false) => {
    if (!force && current === state) return;
    const next = actions.get(state) ?? actions.get("idle");
    if (!next) return;
    const prev = current ? actions.get(current) : null;
    if (prev && prev !== next) prev.fadeOut(0.15);
    next.reset().fadeIn(0.15).play();
    current = state;
    if (state === "attack") {
      const onFinished = (e: { action: THREE.AnimationAction }) => {
        if (e.action === next) {
          mixer.removeEventListener("finished", onFinished);
          setState("idle", true);
        }
      };
      mixer.addEventListener("finished", onFinished);
    }
  };

  setState("idle", true);

  return {
    mixer,
    setState,
    update(dt: number) {
      mixer.update(dt);
    },
  };
}

export function createHeroAnimator(root: THREE.Object3D, clips: THREE.AnimationClip[], cls: HeroClass): CharAnimator | null {
  return createAnimator(root, clips, HERO_CLIP[cls]);
}

export function createEnemyAnimator(root: THREE.Object3D, clips: THREE.AnimationClip[], kind: EnemyKind): CharAnimator | null {
  return createAnimator(root, clips, ENEMY_CLIP[kind]);
}
