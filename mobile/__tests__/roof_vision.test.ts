jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {} } }));

import { detectRoof, fromWire } from '../src/ar/roofVision';

const wire = {
  is_roof: true, roof_type: 'pitched' as const, best_surface: 1, note: 'Two faces.',
  surfaces: [
    { corners: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }], width_m: 6, height_m: 4 },
    { corners: [{ x: 0.5, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.5 }, { x: 0.5, y: 0.5 }], width_m: 7, height_m: 4 },
  ],
};
const reply = (status: number, body: any) => jest.fn(async () => ({ ok: status < 400, status, json: async () => body })) as any;

test('sends the photo to the server and reads its surfaces', async () => {
  const fetchImpl = reply(200, wire);
  const result = await detectRoof('BASE64', { base: 'https://api.example', fetchImpl });
  expect(fetchImpl).toHaveBeenCalledWith('https://api.example/api/v1/roof-vision/analyze', expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ image_base64: 'BASE64', mime_type: 'image/jpeg' });
  expect(result).toEqual({ ok: true, detection: expect.objectContaining({ kind: 'pitched', best: 1, note: 'Two faces.' }) });
  if (result.ok) expect(result.detection.surfaces[1]).toEqual({ corners: wire.surfaces[1].corners, widthM: 7, heightM: 4 });
});

test('a build without a server address falls back without a request', async () => {
  const fetchImpl = reply(200, wire);
  expect(await detectRoof('B', { base: null, fetchImpl })).toEqual({ ok: false, reason: 'AI roof detection is not available in this build.' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('server errors and lost connections become reasons, not exceptions', async () => {
  expect(await detectRoof('B', { base: 'x', fetchImpl: reply(503, { detail: 'The AI service is busy.' }) })).toEqual({ ok: false, reason: 'The AI service is busy.' });
  expect(await detectRoof('B', { base: 'x', fetchImpl: reply(500, null) })).toEqual({ ok: false, reason: 'AI roof detection failed.' });
  const offline = jest.fn(async () => { throw new TypeError('Network request failed'); }) as any;
  expect(await detectRoof('B', { base: 'x', fetchImpl: offline })).toEqual({ ok: false, reason: 'No connection to the AI roof detection.' });
});

test('a slow answer is abandoned', async () => {
  const hang = jest.fn((_url: string, init: any) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  })) as any;
  expect(await detectRoof('B', { base: 'x', fetchImpl: hang, timeoutMs: 5 })).toEqual({ ok: false, reason: 'AI roof detection took too long.' });
});

test('no roof found is a reason to mark it by hand', () => {
  expect(fromWire({ ...wire, is_roof: false })).toEqual({ ok: false, reason: 'The AI could not find a roof in this photo.' });
  expect(fromWire({ ...wire, surfaces: [] })).toMatchObject({ ok: false });
  expect(fromWire({ ...wire, best_surface: 9 })).toMatchObject({ ok: true, detection: { best: 0 } });
});
