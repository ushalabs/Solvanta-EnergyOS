import {
  bestOrientation, capacity, countChoices, defaultQuad, faceToPhoto, guessKind, guessSize, layoutPanels, panelFootprint,
  PANEL_LONG_M, PANEL_SHORT_M, Quad, settledOffset, squareToQuad, apply,
} from '../src/ar/autoPlace';

const rect: Quad = [{ x: 0.1, y: 0.2 }, { x: 0.9, y: 0.2 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }];

describe('capacity', () => {
  test('pitched roofs pack panels edge to edge; flat roofs space rows so they do not shade each other', () => {
    const pitched = capacity(10, 6, { kind: 'pitched', orientation: 'portrait' });
    // (10 - 0.6 + 0.03) / (1.13 + 0.03) = 8 across; (6 - 0.6 + 0.03) / (1.95 + 0.03) = 2 rows.
    expect(pitched).toEqual({ cols: 8, rows: 2, max: 16 });
    const flat = capacity(10, 6, { kind: 'flat', orientation: 'portrait' });
    expect(flat.max).toBeLessThan(pitched.max);
    expect(panelFootprint({ kind: 'flat', orientation: 'portrait' }).rowGap).toBeCloseTo(PANEL_LONG_M / 2);
  });

  test('nothing fits on a face smaller than one panel', () => {
    expect(capacity(1, 1, { kind: 'pitched', orientation: 'portrait' }).max).toBe(0);
  });

  test('the best orientation is the one that fits more', () => {
    // A long, shallow face holds landscape panels better.
    expect(bestOrientation(12, 2, 'pitched')).toBe('landscape');
    expect(bestOrientation(4.2, 9, 'pitched')).toBe('portrait');
  });

  test('count choices are a quarter, half, three quarters and the maximum, without repeats', () => {
    expect(countChoices(16)).toEqual([4, 8, 12, 16]);
    expect(countChoices(2)).toEqual([1, 2]);
    expect(countChoices(0)).toEqual([]);
  });
});

describe('layoutPanels', () => {
  const spec = { kind: 'pitched' as const, orientation: 'portrait' as const };

  test('balances rows and centres a short last row', () => {
    const l = layoutPanels(10, 6, spec, 10);
    expect(l.count).toBe(10);
    const rows = [...new Set(l.panels.map(p => p.v.toFixed(3)))];
    expect(rows).toHaveLength(2);
    expect(l.panels.filter(p => p.v.toFixed(3) === rows[0])).toHaveLength(5);
    const odd = layoutPanels(10, 6, spec, 9);
    const first = odd.panels.filter(p => p.v.toFixed(3) === rows[0]);
    const last = odd.panels.filter(p => p.v.toFixed(3) !== rows[0]);
    expect(first).toHaveLength(5);
    expect(last).toHaveLength(4);
    const centre = (ps: typeof first) => (ps[0].u + ps[ps.length - 1].u + ps[0].w) / 2;
    expect(centre(last)).toBeCloseTo(centre(first));
  });

  test('never places more than fit, and panels have real size', () => {
    const l = layoutPanels(10, 6, spec, 99);
    expect(l.count).toBe(16);
    expect(l.panels[0].w).toBeCloseTo(PANEL_SHORT_M);
    expect(l.panels[0].d).toBeCloseTo(PANEL_LONG_M);
  });

  test('is centred, moves with the offset, and stays inside the margins', () => {
    const centred = layoutPanels(10, 6, spec, 4);
    expect(centred.block.u + centred.block.w / 2).toBeCloseTo(5);
    const moved = layoutPanels(10, 6, spec, 4, { u: 1, v: 0 });
    expect(moved.block.u - centred.block.u).toBeCloseTo(1);
    const far = layoutPanels(10, 6, spec, 4, { u: 100, v: -100 });
    expect(far.block.u + far.block.w).toBeCloseTo(10 - 0.3);
    expect(far.block.v).toBeCloseTo(0.3);
    // A drag continues from where the block was stopped, not from the unreachable offset.
    const settled = settledOffset(10, 6, far);
    expect(layoutPanels(10, 6, spec, 4, settled).block.u).toBeCloseTo(far.block.u);
    expect(settled.u).toBeLessThan(100);
  });
});

describe('perspective', () => {
  test('maps the unit square onto the quadrilateral corners', () => {
    const q: Quad = [{ x: 10, y: 10 }, { x: 90, y: 20 }, { x: 100, y: 100 }, { x: 0, y: 80 }];
    const m = squareToQuad(q);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
      const p = apply(m, u, v);
      expect(p.x).toBeCloseTo(q[i].x);
      expect(p.y).toBeCloseTo(q[i].y);
    });
  });

  test('metres on the face go to the photo and back', () => {
    const narrowTop: Quad = [{ x: 0.4, y: 0.3 }, { x: 0.6, y: 0.3 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }];
    const f = faceToPhoto({ corners: narrowTop, widthM: 10, heightM: 5 }, 1000, 800);
    const p = f.toPhoto(2.5, 4);
    const back = f.toFace(p.x, p.y);
    expect(back.u).toBeCloseTo(2.5);
    expect(back.v).toBeCloseTo(4);
    // Farther up a narrowing face, the same metre covers fewer pixels.
    const near = f.toPhoto(6, 4.5).x - f.toPhoto(5, 4.5).x;
    const far = f.toPhoto(6, 0.5).x - f.toPhoto(5, 0.5).x;
    expect(far).toBeLessThan(near);
  });
});

describe('without the AI', () => {
  test('a rectangle reads as flat and a narrowing face as pitched', () => {
    expect(guessKind(rect, 1000, 1000)).toBe('flat');
    expect(guessKind(defaultQuad(), 1000, 1000)).toBe('flat');
    expect(guessKind([{ x: 0.4, y: 0.3 }, { x: 0.6, y: 0.3 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }], 1000, 1000)).toBe('pitched');
  });

  test('the guessed size keeps the outline proportions from an assumed width', () => {
    expect(guessSize(rect, 1000, 1000)).toEqual({ widthM: 10, heightM: 7.5 });
    expect(guessSize(rect, 1000, 1000, 16)).toEqual({ widthM: 16, heightM: 12 });
  });
});
