// Draws the saved panel layout over a photo: plane-local metres to photo pixels for a pose the user adjusts.
// No tracking and no measurement: the user lines the layout up with the roof by eye.
import type { ARLayout } from './roofToAr';
import type { P2 } from './simulatedCamera';

/** Where the layout sits on the photo: centre in photo pixels, size, turn about the roof normal and how far it leans away. */
export type PhotoPose = { cx: number; cy: number; pxPerM: number; yawDeg: number; tiltDeg: number };

export const TILT_LIMITS: [number, number] = [0, 75];
export const YAW_STEP_DEG = 15;
export const TILT_STEP_DEG = 10;
export const SIZE_STEP = 1.15;

const span = (layout: Pick<ARLayout, 'spanX_m' | 'spanZ_m'>) => Math.max(layout.spanX_m, layout.spanZ_m, 1);
const rad = (deg: number) => deg * Math.PI / 180;

/** Centred a little below the middle, about 60% of the photo wide, leaning back as a roof seen from the ground does. */
export function defaultPose(layout: Pick<ARLayout, 'spanX_m' | 'spanZ_m'>, width: number, height: number): PhotoPose {
  return { cx: width / 2, cy: height * 0.55, pxPerM: (width * 0.6) / span(layout), yawDeg: 0, tiltDeg: 45 };
}

/** Keeps the pose usable: tilt within limits, size between a sliver and several photos wide, yaw in [0, 360). */
export function clampPose(pose: PhotoPose, layout: Pick<ARLayout, 'spanX_m' | 'spanZ_m'>, width: number): PhotoPose {
  const s = span(layout);
  return {
    ...pose,
    pxPerM: Math.min(Math.max(pose.pxPerM, (width * 0.08) / s), (width * 4) / s),
    tiltDeg: Math.min(Math.max(pose.tiltDeg, TILT_LIMITS[0]), TILT_LIMITS[1]),
    yawDeg: ((pose.yawDeg % 360) + 360) % 360,
  };
}

/**
 * Plane point (x across, z toward the viewer, in metres) to photo pixels. The camera sits well back from the
 * layout so perspective stays mild: at tilt 0 it is a plain top-down drawing at pxPerM, and as tilt grows the
 * far edge shrinks and the layout foreshortens.
 */
export function photoProjector(layout: Pick<ARLayout, 'spanX_m' | 'spanZ_m'>, pose: PhotoPose) {
  const distance = span(layout) * 2.5;
  const yaw = rad(pose.yawDeg), tilt = rad(pose.tiltDeg);
  return (x: number, z: number): P2 => {
    const xr = x * Math.cos(yaw) - z * Math.sin(yaw);
    const zr = x * Math.sin(yaw) + z * Math.cos(yaw);
    const depth = distance - zr * Math.sin(tilt);
    const k = pose.pxPerM * distance / depth;
    return [pose.cx + xr * k, pose.cy + zr * Math.cos(tilt) * k];
  };
}

/** Each panel's four corners in photo pixels, farthest first so nearer panels are drawn on top. */
export function projectPanels(layout: ARLayout, pose: PhotoPose): Array<{ key: string; corners: P2[] }> {
  const project = photoProjector(layout, pose);
  const yaw = rad(pose.yawDeg);
  return layout.panels
    .map(p => {
      const [cx, , cz] = p.position;
      const w = p.width / 2, h = p.height / 2;
      const corners = [project(cx - w, cz - h), project(cx + w, cz - h), project(cx + w, cz + h), project(cx - w, cz + h)];
      return { key: p.key, corners, nearness: cx * Math.sin(yaw) + cz * Math.cos(yaw) };
    })
    .sort((a, b) => a.nearness - b.nearness)
    .map(({ key, corners }) => ({ key, corners }));
}
