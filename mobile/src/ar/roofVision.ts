// Roof detection by the Solvanta server (which asks Gemini). Any failure returns a reason instead of throwing,
// so the photo AR screen can fall back to the user marking the roof.
import { apiBase } from '../auth/authApi';
import type { Quad, RoofKind, RoofSurface } from './autoPlace';

export const DETECT_TIMEOUT_MS = 45_000;

export type Detection = { kind: RoofKind; surfaces: RoofSurface[]; best: number; note: string };
export type DetectResult = { ok: true; detection: Detection } | { ok: false; reason: string };

type Wire = {
  is_roof: boolean; roof_type: RoofKind; surfaces: Array<{ corners: Array<{ x: number; y: number }>; width_m: number; height_m: number }>;
  best_surface: number; note: string;
};

export async function detectRoof(imageBase64: string, options: { base?: string | null; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<DetectResult> {
  const base = options.base === undefined ? apiBase() : options.base;
  if (!base) return { ok: false, reason: 'AI roof detection is not available in this build.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DETECT_TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl ?? fetch)(`${base}/api/v1/roof-vision/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: imageBase64, mime_type: 'image/jpeg' }),
      signal: controller.signal,
    });
    const body: any = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, reason: typeof body?.detail === 'string' ? body.detail : 'AI roof detection failed.' };
    return fromWire(body as Wire);
  } catch (e: any) {
    return { ok: false, reason: e?.name === 'AbortError' ? 'AI roof detection took too long.' : 'No connection to the AI roof detection.' };
  } finally {
    clearTimeout(timer);
  }
}

export function fromWire(body: Wire): DetectResult {
  const surfaces: RoofSurface[] = (body?.surfaces ?? [])
    .filter(s => s.corners?.length === 4)
    .map(s => ({ corners: s.corners.map(c => ({ x: Number(c.x), y: Number(c.y) })) as Quad, widthM: Number(s.width_m), heightM: Number(s.height_m) }));
  if (!body?.is_roof || !surfaces.length) return { ok: false, reason: 'The AI could not find a roof in this photo.' };
  const best = body.best_surface >= 0 && body.best_surface < surfaces.length ? body.best_surface : 0;
  return { ok: true, detection: { kind: body.roof_type === 'pitched' ? 'pitched' : 'flat', surfaces, best, note: body.note ?? '' } };
}
