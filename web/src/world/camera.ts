// Pan/zoom state and conversions between hexes, world units and CSS pixels.
import type { Hex } from "../../../shared/world";
import { SIZE, TILT } from "./draw";

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 3;

const COL = Math.sqrt(3) * SIZE;
const ROW = 1.5 * SIZE * TILT;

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

  /** Glide towards showing all of `b`. Returns whether the view changed. */
  fit(b: Bounds, ease: number): boolean {
    const zoom = Math.max(MIN_ZOOM, Math.min(1.6, this.width / (b.right - b.left), this.height / (b.bottom - b.top)));
    const x = (b.left + b.right) / 2;
    const y = (b.top + b.bottom) / 2;
    const far = Math.abs(zoom - this.zoom) / zoom > 0.002 || Math.abs(x - this.x) + Math.abs(y - this.y) > 0.5;
    if (!far) return false;
    this.zoom += (zoom - this.zoom) * ease;
    this.x += (x - this.x) * ease;
    this.y += (y - this.y) * ease;
    return true;
  }
}
