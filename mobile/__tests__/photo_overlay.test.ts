import { clampPose, defaultPose, photoProjector, projectPanels } from '../src/ar/photoOverlay';
import { layoutToAR } from '../src/ar/roofToAr';

// Two 1.1 m x 2 m panels side by side, 0.1 m apart: a 2.3 m x 2 m layout.
const layout = layoutToAR({ meters_per_pixel: 0.01, panels: [{ x: 0, y: 0, width: 110, height: 200 }, { x: 120, y: 0, width: 110, height: 200 }] });
const flat = { cx: 200, cy: 300, pxPerM: 100, yawDeg: 0, tiltDeg: 0 };

test('at tilt 0 the layout is a plain top-down drawing at the chosen size', () => {
  const [a, b] = projectPanels(layout, flat);
  const xs = [...a.corners, ...b.corners].map(p => p[0]), ys = [...a.corners, ...b.corners].map(p => p[1]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(230);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(200);
  expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(200);
  expect((Math.max(...ys) + Math.min(...ys)) / 2).toBeCloseTo(300);
});

test('leaning the layout back foreshortens it and shrinks the far edge', () => {
  const project = photoProjector(layout, { ...flat, tiltDeg: 50 });
  const farWidth = project(1, -1)[0] - project(-1, -1)[0];
  const nearWidth = project(1, 1)[0] - project(-1, 1)[0];
  expect(farWidth).toBeLessThan(nearWidth);
  expect(project(0, 1)[1] - project(0, -1)[1]).toBeLessThan(200);
});

test('a quarter turn swaps the layout across and down', () => {
  const corners = projectPanels(layout, { ...flat, yawDeg: 90 }).flatMap(p => p.corners);
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(200);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(230);
});

test('the default pose centres the layout at about 60% of the photo width', () => {
  const pose = defaultPose(layout, 400, 600);
  expect(pose).toMatchObject({ cx: 200, cy: 330, tiltDeg: 45 });
  expect(pose.pxPerM * 2.3).toBeCloseTo(240);
});

test('poses are kept within usable limits', () => {
  const pose = clampPose({ cx: 0, cy: 0, pxPerM: 1e6, yawDeg: -30, tiltDeg: 120 }, layout, 400);
  expect(pose.tiltDeg).toBe(75);
  expect(pose.yawDeg).toBe(330);
  expect(pose.pxPerM).toBeCloseTo(400 * 4 / 2.3);
  expect(clampPose({ ...pose, pxPerM: 0 }, layout, 400).pxPerM).toBeCloseTo(400 * 0.08 / 2.3);
});
