// Pan/zoom state and conversions between hexes, world units and CSS pixels.
import type { Hex } from "../../../shared/world";
import { COL, ROW } from "./hex";

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 4;

/** Detail level at a zoom: art pixels per world unit. Closer views are redrawn with more detail, not enlarged. */
export const detailOf = (zoom: number): number => (zoom < 0.45 ? 0.25 : zoom < 1.15 ? 0.5 : zoom < 2.7 ? 1 : 2);

/** A slightly smaller zoom at which every art pixel covers whole screen pixels, if there is one nearby. */
export function crisp(zoom: number, dpr: number): number {
  const d = detailOf(zoom);
  const snapped = (Math.floor((zoom * dpr) / d + 1e-6) * d) / dpr;
  return snapped > zoom * 0.87 && detailOf(snapped) === d ? snapped : zoom;
}

export const hexCenter = (q: number, r: number): { x: number; y: number } => ({ x: COL * (q + r / 2), y: ROW * r });

/** The hex under a point in world units. */
export function hexAt(x: number, y: number): Hex {
  const r = y / ROW;
  const q = x / COL - r / 2;
  // round in cube coordinates, then repair the axis that moved the most
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(-q - r);
  const [dq, dr, ds] = [Math.abs(rq - q), Math.abs(rr - r), Math.abs(rs + q + r)];
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  // avoid -0, which would otherwise leak into comparisons
  return { q: rq || 0, r: rr || 0 };
}

export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  width = 1;
  height = 1;
  /** device pixels per CSS pixel */
  dpr = 1;
  /** Keeps the whole map in view until the viewer moves the camera. */
  auto = true;

  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: this.x + (px - this.width / 2) / this.zoom, y: this.y + (py - this.height / 2) / this.zoom };
  }

  pan(dx: number, dy: number): void {
    this.auto = false;
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
  }

  /** Zoom while keeping the point under the cursor in place. */
  zoomAt(px: number, py: number, factor: number): void {
    this.auto = false;
    const before = this.toWorld(px, py);
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    const after = this.toWorld(px, py);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  }

  centerOn(x: number, y: number): void {
    this.auto = false;
    this.x = x;
    this.y = y;
    this.zoom = Math.max(this.zoom, 1);
  }

  /** Move to show all of `b`, or glide towards it when `ease < 1`. Returns whether the view changed. */
  fit(b: Bounds, ease = 1): boolean {
    const zoom = Math.max(MIN_ZOOM, crisp(Math.min(2, this.width / (b.right - b.left), this.height / (b.bottom - b.top)), this.dpr));
    const x = (b.left + b.right) / 2;
    const y = (b.top + b.bottom) / 2;
    const far = Math.abs(zoom - this.zoom) / zoom > 0.002 || Math.abs(x - this.x) + Math.abs(y - this.y) > 0.5;
    if (!far) {
      if (zoom === this.zoom && x === this.x && y === this.y) return false;
      ease = 1; // land exactly, so the art pixels stay even
    }
    this.zoom = ease === 1 ? zoom : this.zoom + (zoom - this.zoom) * ease;
    this.x = ease === 1 ? x : this.x + (x - this.x) * ease;
    this.y = ease === 1 ? y : this.y + (y - this.y) * ease;
    return true;
  }
}
