// Automatic panel placement on a roof face found in a photo.
// The face is a quadrilateral on the photo with an estimated real size in metres. Panels are laid out in metres on
// that face, then drawn onto the photo through the perspective (homography) that maps the face's rectangle to the
// quadrilateral, so they shrink with distance like the roof does. It is a visualization, not a survey.

export type Pt = { x: number; y: number };
/** Corners in order: top-left, top-right, bottom-right, bottom-left, as seen in the photo. */
export type Quad = [Pt, Pt, Pt, Pt];
export type RoofKind = 'flat' | 'pitched';
export type Orientation = 'portrait' | 'landscape';
/** corners are fractions (0-1) of the photo's width and height. */
export type RoofSurface = { corners: Quad; widthM: number; heightM: number };

export const PANEL_LONG_M = 1.95;
export const PANEL_SHORT_M = 1.13;
export const PANEL_KW = 0.55;
export const SIZE_LIMITS_M: [number, number] = [2, 60];

/** Kept clear at the roof's edges: fire-access and wind margin. Flat roofs keep more. */
const EDGE_M: Record<RoofKind, number> = { pitched: 0.3, flat: 0.6 };
/** Between panels in a row. */
const GAP_M = 0.03;

export type Spec = { kind: RoofKind; orientation: Orientation };

/** A panel's footprint on the roof. On a flat roof panels sit tilted on racks, so their footprint is shorter, and rows
 *  are spaced apart so one row does not shade the next. */
export function panelFootprint({ kind, orientation }: Spec) {
  const across = orientation === 'portrait' ? PANEL_SHORT_M : PANEL_LONG_M;
  const along = orientation === 'portrait' ? PANEL_LONG_M : PANEL_SHORT_M;
  if (kind === 'pitched') return { w: across, d: along, rowGap: GAP_M };
  // Racked at about 15°: cos(15°) of the length shows from above, and rows sit about half a panel apart.
  return { w: across, d: along * 0.966, rowGap: along * 0.5 };
}

export function capacity(widthM: number, heightM: number, spec: Spec) {
  const { w, d, rowGap } = panelFootprint(spec);
  const edge = EDGE_M[spec.kind];
  const cols = Math.max(0, Math.floor((widthM - 2 * edge + GAP_M) / (w + GAP_M)));
  const rows = Math.max(0, Math.floor((heightM - 2 * edge + rowGap) / (d + rowGap)));
  return { cols, rows, max: cols * rows };
}

/** The orientation that fits more panels on this face; portrait on a tie for pitched roofs, landscape for flat. */
export function bestOrientation(widthM: number, heightM: number, kind: RoofKind): Orientation {
  const p = capacity(widthM, heightM, { kind, orientation: 'portrait' }).max;
  const l = capacity(widthM, heightM, { kind, orientation: 'landscape' }).max;
  if (p === l) return kind === 'pitched' ? 'portrait' : 'landscape';
  return p > l ? 'portrait' : 'landscape';
}

/** Count choices to offer: a quarter, a half, three quarters and all of what fits, without repeats. */
export function countChoices(max: number): number[] {
  if (max <= 0) return [];
  return [...new Set([0.25, 0.5, 0.75, 1].map(f => Math.max(1, Math.round(max * f))))];
}

export type PanelRect = { u: number; v: number; w: number; d: number };
export type Layout = { panels: PanelRect[]; block: { u: number; v: number; w: number; d: number }; max: number; count: number };

/**
 * Lays out `count` panels on the face, in balanced rows (10 on an 8-wide face is 5 + 5, not 8 + 2), as one block
 * centred on the face and moved by `offset` metres. The block is kept inside the face's margins.
 */
export function layoutPanels(widthM: number, heightM: number, spec: Spec, count: number, offset: { u: number; v: number } = { u: 0, v: 0 }): Layout {
  const { w, d, rowGap } = panelFootprint(spec);
  const { cols, max } = capacity(widthM, heightM, spec);
  const n = Math.max(0, Math.min(Math.round(count), max));
  if (!n) return { panels: [], block: { u: 0, v: 0, w: 0, d: 0 }, max, count: 0 };
  const rows = Math.ceil(n / cols);
  const perRow = Math.ceil(n / rows);
  const blockW = perRow * w + (perRow - 1) * GAP_M;
  const blockD = rows * d + (rows - 1) * rowGap;
  const edge = EDGE_M[spec.kind];
  const clamp = (value: number, lo: number, hi: number) => Math.min(Math.max(value, lo), Math.max(lo, hi));
  const u0 = clamp((widthM - blockW) / 2 + offset.u, edge, widthM - edge - blockW);
  const v0 = clamp((heightM - blockD) / 2 + offset.v, edge, heightM - edge - blockD);
  const panels: PanelRect[] = [];
  let left = n;
  for (let r = 0; r < rows; r++) {
    const inRow = Math.min(perRow, left);
    left -= inRow;
    // A shorter last row is centred under the others.
    const rowStart = u0 + ((perRow - inRow) * (w + GAP_M)) / 2;
    for (let c = 0; c < inRow; c++) panels.push({ u: rowStart + c * (w + GAP_M), v: v0 + r * (d + rowGap), w, d });
  }
  return { panels, block: { u: u0, v: v0, w: blockW, d: blockD }, max, count: n };
}

/** The offset that puts the block where it was clamped to, so later drags start from what the user sees. */
export function settledOffset(widthM: number, heightM: number, layout: Layout): { u: number; v: number } {
  return { u: layout.block.u - (widthM - layout.block.w) / 2, v: layout.block.v - (heightM - layout.block.d) / 2 };
}

// ---- Perspective -------------------------------------------------------------------------------------------------

export type Homography = [number, number, number, number, number, number, number, number, number];

/** Maps the unit square (0,0) (1,0) (1,1) (0,1) to the quadrilateral's corners, in order. */
export function squareToQuad(q: Quad): Homography {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const det = dx1 * dy2 - dx2 * dy1 || 1e-12;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

export function apply(m: Homography, u: number, v: number): Pt {
  const z = m[6] * u + m[7] * v + m[8] || 1e-12;
  return { x: (m[0] * u + m[1] * v + m[2]) / z, y: (m[3] * u + m[4] * v + m[5]) / z };
}

export function invert(m: Homography): Homography {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** The face's mapping from metres on the roof (u across, v down the face) to pixels on the photo. */
export function faceToPhoto(surface: RoofSurface, photoW: number, photoH: number) {
  const px = surface.corners.map(p => ({ x: p.x * photoW, y: p.y * photoH })) as Quad;
  const m = squareToQuad(px);
  const back = invert(m);
  return {
    toPhoto: (u: number, v: number) => apply(m, u / surface.widthM, v / surface.heightM),
    toFace: (x: number, y: number) => { const s = apply(back, x, y); return { u: s.x * surface.widthM, v: s.y * surface.heightM }; },
  };
}

// ---- Without the AI ----------------------------------------------------------------------------------------------

/** A starting outline the user drags onto the roof when there is no detection. */
export function defaultQuad(): Quad {
  return [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.3 }, { x: 0.85, y: 0.7 }, { x: 0.15, y: 0.7 }];
}

const dist = (a: Pt, b: Pt, w: number, h: number) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);

/**
 * A guess at the roof type from the outline the user drew: a face that narrows to the top (the trapezoid of a hip
 * roof, or a slope seen from below) reads as pitched; a near-rectangle reads as flat. The user can change it.
 */
export function guessKind(q: Quad, photoW: number, photoH: number): RoofKind {
  const top = dist(q[0], q[1], photoW, photoH), bottom = dist(q[3], q[2], photoW, photoH);
  const left = dist(q[0], q[3], photoW, photoH), right = dist(q[1], q[2], photoW, photoH);
  const narrowing = Math.min(top, bottom) / Math.max(top, bottom, 1e-9);
  const sides = Math.min(left, right) / Math.max(left, right, 1e-9);
  return narrowing < 0.8 || sides < 0.8 ? 'pitched' : 'flat';
}

/** A size for a face the user drew: an assumed width, and a height in the outline's proportions. */
export function guessSize(q: Quad, photoW: number, photoH: number, widthM = 10): { widthM: number; heightM: number } {
  const across = (dist(q[0], q[1], photoW, photoH) + dist(q[3], q[2], photoW, photoH)) / 2;
  const down = (dist(q[0], q[3], photoW, photoH) + dist(q[1], q[2], photoW, photoH)) / 2;
  const heightM = across > 0 ? widthM * (down / across) : widthM / 2;
  return { widthM, heightM: Math.round(Math.min(SIZE_LIMITS_M[1], Math.max(SIZE_LIMITS_M[0], heightM)) * 2) / 2 };
}

export function clampSize(m: number): number {
  return Math.min(SIZE_LIMITS_M[1], Math.max(SIZE_LIMITS_M[0], Math.round(m * 2) / 2));
}
