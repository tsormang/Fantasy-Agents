import * as THREE from "three";
import type { Store } from "../store";
import { observeSize } from "../resize";
import { ArenaAssets } from "./assets";
import { createIsoCamera, resizeIsoCamera } from "./camera";
import { ArenaSim } from "./sim";
import { buildArena, lightArena, makeLayout, type ArenaLayout } from "./world";

export class Game {
  readonly el: HTMLCanvasElement;
  readonly sim: ArenaSim;
  onSelect: (id: string | null) => void = () => {};

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private L: ArenaLayout;
  private assets = new ArenaAssets();
  private last = 0;
  private disposed = false;

  constructor(
    private root: HTMLElement,
    private store: Store,
  ) {
    this.el = document.createElement("canvas");
    this.el.className = "field arena-field";
    root.appendChild(this.el);

    this.scene = new THREE.Scene();
    this.L = makeLayout(14);
    // Procedural first so the frame isn't blank while glTFs load
    buildArena(this.scene, this.L, null);
    lightArena(this.scene);

    this.camera = createIsoCamera(1);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.el, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;

    this.sim = new ArenaSim(this.L, this.scene, null);

    const sync = () => store.ready && this.sim.sync(store.agents);
    sync();
    store.onChange(sync);

    this.layout();
    let pending = 0;
    let seen = `${root.clientWidth}x${root.clientHeight}`;
    observeSize(root, () => {
      const size = `${root.clientWidth}x${root.clientHeight}`;
      if (size === seen) return;
      seen = size;
      clearTimeout(pending);
      pending = window.setTimeout(() => this.layout(), 120);
    });

    const onPointer = (e: PointerEvent | MouseEvent) => {
      const r = this.el.getBoundingClientRect();
      this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const id = this.sim.pick(this.raycaster);
      this.select(id);
      this.onSelect(id);
    };
    this.el.addEventListener("PointerEvent" in window ? "pointerdown" : "mousedown", onPointer as EventListener);

    void this.assets.load().then(() => {
      if (this.disposed || !this.assets.hasKenney) return;
      buildArena(this.scene, this.L, this.assets);
      this.sim.setAssets(this.assets);
    });

    requestAnimationFrame((ts) => this.frame(ts));
  }

  select(id: string | null): void {
    this.sim.selected = id;
  }

  private layout(): void {
    const w = Math.max(160, this.root.clientWidth);
    const h = Math.max(160, this.root.clientHeight);
    this.renderer.setSize(w, h, false);
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    resizeIsoCamera(this.camera, w / h, this.L.size + 3.5);
  }

  private frame(ts: number): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, (ts - (this.last || ts)) / 1000);
    this.last = ts;
    if (this.store.ready) this.sim.update(dt, this.store.now());
    this.scene.traverse((obj) => {
      if (obj.name === "torchFlame" && obj instanceof THREE.Mesh) {
        const s = 1 + Math.sin(ts * 0.01 + obj.id) * 0.08;
        obj.scale.setScalar(s);
      }
    });
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((n) => this.frame(n));
  }
}
