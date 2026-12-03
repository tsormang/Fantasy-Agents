import * as THREE from "three";

/** Fixed isometric orthographic camera fitted to arena bounds. */
export function createIsoCamera(aspect: number): THREE.OrthographicCamera {
  const frustum = 14;
  const cam = new THREE.OrthographicCamera(
    (-frustum * aspect) / 2,
    (frustum * aspect) / 2,
    frustum / 2,
    -frustum / 2,
    0.1,
    200,
  );
  placeIso(cam, frustum);
  return cam;
}

export function resizeIsoCamera(cam: THREE.OrthographicCamera, aspect: number, worldSize = 14): void {
  const frustum = worldSize * 0.9;
  cam.left = (-frustum * aspect) / 2;
  cam.right = (frustum * aspect) / 2;
  cam.top = frustum / 2;
  cam.bottom = -frustum / 2;
  placeIso(cam, frustum);
  cam.updateProjectionMatrix();
}

function placeIso(cam: THREE.OrthographicCamera, frustum: number): void {
  // ~35° pitch, 45° yaw — classic isometric
  const dist = frustum * 1.6;
  const yaw = Math.PI / 4;
  const pitch = Math.atan(1 / Math.SQRT2);
  cam.position.set(
    Math.sin(yaw) * Math.cos(pitch) * dist,
    Math.sin(pitch) * dist,
    Math.cos(yaw) * Math.cos(pitch) * dist,
  );
  cam.lookAt(0, 0, 0);
  cam.up.set(0, 1, 0);
}
