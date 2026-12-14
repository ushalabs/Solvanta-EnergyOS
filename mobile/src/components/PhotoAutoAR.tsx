// Solar on a photo: the user adds a picture of a roof, the app finds the roof (AI when online, the user's outline
// otherwise), asks how many panels, places them in perspective, and lets the user adjust, retry and save the picture.
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, PanResponder, Text, View } from 'react-native';
import Svg, { Circle, Line, Polygon } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { captureRef } from 'react-native-view-shot';
import * as MediaLibrary from 'expo-media-library/legacy';
import { Camera, Download, ImagePlus, Minus, PencilRuler, Plus, RefreshCw, Sparkles } from 'lucide-react-native';
import { Action, ActionRow, Card, CardHeader, Chip, ChipGroup, Label, Message } from './TwinControls';
import { useTheme } from '../theme/ThemeContext';
import { RADIUS } from '../theme/tokens';
import {
  bestOrientation, capacity, clampSize, countChoices, defaultQuad, faceToPhoto, guessKind, guessSize, layoutPanels,
  Orientation, PANEL_KW, Pt, Quad, RoofKind, RoofSurface, settledOffset,
} from '../ar/autoPlace';
import { detectRoof } from '../ar/roofVision';

type Photo = { uri: string; width: number; height: number; base64?: string };
export type Step = 'pick' | 'detecting' | 'mark' | 'count' | 'result';

/** Long side of the photo sent to the AI and drawn on: enough to see a roof, small enough to upload quickly. */
const MAX_SIDE = 1280;
const HANDLE_HIT_PX = 44;

const pts = (list: Pt[]) => list.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const kindName = (k: RoofKind) => (k === 'pitched' ? 'Sloped roof' : 'Flat roof');

async function preparePhoto(asset: ImagePicker.ImagePickerAsset): Promise<Photo> {
  const scale = Math.min(1, MAX_SIDE / Math.max(asset.width || MAX_SIDE, asset.height || MAX_SIDE));
  const resize = asset.width >= asset.height ? { width: Math.round((asset.width || MAX_SIDE) * scale) } : { height: Math.round((asset.height || MAX_SIDE) * scale) };
  // Re-encoding also applies the camera's rotation, so the AI and the screen see the same upright picture.
  const out = await ImageManipulator.manipulateAsync(asset.uri, [{ resize }], { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG, base64: true });
  return { uri: out.uri, width: out.width, height: out.height, base64: out.base64 };
}

export function PhotoAutoAR() {
  const { tokens: t } = useTheme();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [step, setStep] = useState<Step>('pick');
  const [frameW, setFrameW] = useState(0);
  const [surfaces, setSurfaces] = useState<RoofSurface[]>([]);
  const [face, setFace] = useState(0);
  const [kind, setKind] = useState<RoofKind>('pitched');
  /** The type the AI reported, and whether the user picked one: either way it is no longer guessed from the outline. */
  const [aiKind, setAiKind] = useState<RoofKind | null>(null);
  const [kindChosen, setKindChosen] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState({ u: 0, v: 0 });
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'success'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const frameRef = useRef<View>(null);

  const frameH = photo && frameW ? frameW * (photo.height / photo.width) : 0;
  const surface = surfaces[face] ?? null;
  const spec = { kind, orientation };
  const fit = surface ? capacity(surface.widthM, surface.heightM, spec) : { cols: 0, rows: 0, max: 0 };
  const layout = surface && step === 'result' ? layoutPanels(surface.widthM, surface.heightM, spec, count, offset) : null;
  const mapping = surface && frameW && frameH ? faceToPhoto(surface, frameW, frameH) : null;

  // The gesture handler is made once, so it reads the latest values through this ref.
  const live = useRef({ step, surface, face, mapping, frameW, frameH, layout });
  live.current = { step, surface, face, mapping, frameW, frameH, layout };
  const drag = useRef<{ corner: number; startQuad: Quad } | { block: true; start: { u: number; v: number }; offset0: { u: number; v: number } } | null>(null);

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => live.current.step === 'mark' || live.current.step === 'result',
    onMoveShouldSetPanResponder: () => live.current.step === 'mark' || live.current.step === 'result',
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const { step: s, surface: sf, mapping: mp, frameW: w, frameH: h, layout: ly } = live.current;
      const x = e.nativeEvent.locationX, y = e.nativeEvent.locationY;
      drag.current = null;
      if (!sf || !w || !h) return;
      if (s === 'mark') {
        let best = -1, bestD = HANDLE_HIT_PX;
        sf.corners.forEach((c, i) => { const d = Math.hypot(c.x * w - x, c.y * h - y); if (d < bestD) { best = i; bestD = d; } });
        if (best >= 0) drag.current = { corner: best, startQuad: sf.corners.map(c => ({ ...c })) as Quad };
      } else if (s === 'result' && mp && ly?.panels.length) {
        const start = mp.toFace(x, y);
        // Drag works from anywhere on the photo, so small arrays are easy to grab.
        drag.current = { block: true, start, offset0: settledOffset(sf.widthM, sf.heightM, ly) };
      }
    },
    onPanResponderMove: (e, g) => {
      const d = drag.current;
      const { surface: sf, face: fi, mapping: mp, frameW: w, frameH: h } = live.current;
      if (!d || !sf || !w || !h) return;
      if ('corner' in d) {
        const c = d.startQuad[d.corner];
        const moved = { x: Math.min(1, Math.max(0, c.x + g.dx / w)), y: Math.min(1, Math.max(0, c.y + g.dy / h)) };
        const corners = d.startQuad.map((p, i) => (i === d.corner ? moved : p)) as Quad;
        setSurfaces(list => list.map((s2, i) => (i === fi ? { ...s2, corners } : s2)));
      } else if (mp) {
        const x0 = e.nativeEvent.locationX - g.dx, y0 = e.nativeEvent.locationY - g.dy;
        const a = mp.toFace(x0, y0), b = mp.toFace(x0 + g.dx, y0 + g.dy);
        if (!Number.isFinite(b.u) || !Number.isFinite(b.v)) return;
        setOffset({ u: d.offset0.u + (b.u - a.u), v: d.offset0.v + (b.v - a.v) });
      }
    },
    onPanResponderRelease: () => { drag.current = null; },
  }), []);

  const reset = () => { setSurfaces([]); setFace(0); setOffset({ u: 0, v: 0 }); setCount(0); setNote(''); setMessage(null); setAiUsed(false); setAiKind(null); setKindChosen(false); };

  const pick = async (camera: boolean) => {
    setMessage(null);
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error('Camera permission is needed to take a photo. You can choose one from the gallery instead.');
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets?.length) return;
      const prepared = await preparePhoto(result.assets[0]);
      reset();
      setPhoto(prepared);
      await detect(prepared);
    } catch (e: any) { setMessage({ tone: 'warning', text: e?.message ?? 'The photo could not be opened.' }); }
  };

  const detect = async (p: Photo) => {
    setStep('detecting');
    const result = p.base64 ? await detectRoof(p.base64) : { ok: false as const, reason: 'The photo could not be prepared for AI detection.' };
    if (result.ok) {
      const { detection } = result;
      setSurfaces(detection.surfaces);
      setFace(detection.best);
      setKind(detection.kind);
      setAiKind(detection.kind);
      setAiUsed(true);
      setNote(detection.note);
      enterCount(detection.surfaces[detection.best], detection.kind);
    } else {
      // Offline, not set up, or nothing found: the user marks the roof face instead.
      const quad = defaultQuad();
      const size = guessSize(quad, p.width, p.height);
      setSurfaces([{ corners: quad, ...size }]);
      setFace(0);
      setKind(guessKind(quad, p.width, p.height));
      setAiUsed(false);
      setMessage({ tone: 'info', text: `${result.reason} Drag the four corners onto the roof face where panels should go.` });
      setStep('mark');
    }
  };

  const enterCount = (s: RoofSurface, k: RoofKind) => {
    const o = bestOrientation(s.widthM, s.heightM, k);
    setOrientation(o);
    const max = capacity(s.widthM, s.heightM, { kind: k, orientation: o }).max;
    setCount(c => (c > 0 && c <= max ? c : countChoices(max)[1] ?? max));
    setOffset({ u: 0, v: 0 });
    setStep('count');
  };

  const finishMarking = () => {
    if (!surface || !photo) return;
    let s = surface;
    if (!aiUsed) {
      // The size follows the outline's proportions; the guessed type follows its shape unless the AI said otherwise.
      s = { ...surface, ...guessSize(surface.corners, photo.width, photo.height, surface.widthM) };
      setSurfaces(list => list.map((x, i) => (i === face ? s : x)));
    }
    const k = aiKind || kindChosen ? kind : guessKind(s.corners, photo.width, photo.height);
    setKind(k);
    setMessage(null);
    enterCount(s, k);
  };

  const resize = (dw: number, dh: number) => setSurfaces(list => list.map((x, i) => (i === face ? { ...x, widthM: clampSize(x.widthM + dw), heightM: clampSize(x.heightM + dh) } : x)));

  const savePicture = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const permission = await MediaLibrary.requestPermissionsAsync(true);
      if (!permission.granted) throw new Error('Allow photo access to save the picture.');
      const uri = await captureRef(frameRef, { format: 'jpg', quality: 0.92 });
      await MediaLibrary.saveToLibraryAsync(uri);
      setMessage({ tone: 'success', text: 'Saved to your photos.' });
    } catch (e: any) {
      setMessage({ tone: 'warning', text: e?.message ?? 'The picture could not be saved.' });
    } finally { setSaving(false); }
  };

  // ---- Drawing ------------------------------------------------------------------------------------------------
  const outline = surface && frameW ? surface.corners.map(c => ({ x: c.x * frameW, y: c.y * frameH })) : [];
  const panelShapes = layout && mapping ? layout.panels.map((p, i) => {
    const corners = [mapping.toPhoto(p.u, p.v), mapping.toPhoto(p.u + p.w, p.v), mapping.toPhoto(p.u + p.w, p.v + p.d), mapping.toPhoto(p.u, p.v + p.d)];
    // Racked panels on a flat roof cast a short shadow behind them.
    const shadow = kind === 'flat' ? [corners[3], corners[2], mapping.toPhoto(p.u + p.w, p.v + p.d * 1.3), mapping.toPhoto(p.u, p.v + p.d * 1.3)] : null;
    const [a, b, c, d] = corners;
    const rows = orientation === 'portrait' ? 6 : 3, cols = orientation === 'portrait' ? 3 : 6;
    const lines: Array<[Pt, Pt]> = [];
    for (let r = 1; r < rows; r++) lines.push([lerp(a, d, r / rows), lerp(b, c, r / rows)]);
    for (let k = 1; k < cols; k++) lines.push([lerp(a, b, k / cols), lerp(d, c, k / cols)]);
    return { key: i, corners, shadow, lines };
  }) : [];

  const placed = layout?.count ?? 0;
  const max = fit.max;
  const kw = (n: number) => `${(n * PANEL_KW).toFixed(1)} kW`;

  return (
    <>
      {!photo && (
        <Card>
          <CardHeader title="Solar on your photo" subtitle="Add a picture of a roof and the app places panels on it" icon={<Sparkles size={18} color={t.limeText} />} />
          <Label tone="secondary" caption>Use a clear photo of the whole roof: a drone or satellite view works best, a photo from the street works too. The app finds the roof, asks how many panels you want, and places them.</Label>
          <ActionRow>
            <Action title="Choose Photo" icon={<ImagePlus size={16} color={t.onLime} />} onPress={() => pick(false)} />
            <Action title="Take Photo" variant="secondary" icon={<Camera size={16} color={t.textPrimary} />} onPress={() => pick(true)} />
          </ActionRow>
        </Card>
      )}

      {photo && (
        <View onLayout={e => setFrameW(e.nativeEvent.layout.width)} style={{ borderRadius: RADIUS.card, overflow: 'hidden', borderWidth: 1, borderColor: t.border, backgroundColor: '#000' }}>
          {frameH > 0 && (
            <View ref={frameRef} collapsable={false} testID="photo-auto-frame" style={{ width: frameW, height: frameH }}>
              <Image source={{ uri: photo.uri }} style={{ width: frameW, height: frameH }} resizeMode="cover" accessibilityIgnoresInvertColors />
              <View {...responder.panHandlers} accessible accessibilityLabel={step === 'result' ? `${placed} panels placed on the roof. Drag to move them.` : step === 'mark' ? 'Roof outline. Drag its four corners onto the roof.' : 'Your roof photo'} style={{ position: 'absolute', top: 0, left: 0, width: frameW, height: frameH }}>
                <Svg width={frameW} height={frameH}>
                  {outline.length === 4 && step !== 'result' && step !== 'detecting' && (
                    <Polygon testID="roof-outline" points={pts(outline)} fill={t.limeMark} fillOpacity={step === 'mark' ? 0.12 : 0.18} stroke={t.limeMark} strokeWidth={2} strokeDasharray={step === 'mark' ? '8 5' : undefined} />
                  )}
                  {panelShapes.map(s => (
                    <React.Fragment key={s.key}>
                      {s.shadow && <Polygon points={pts(s.shadow)} fill="#000" fillOpacity={0.28} />}
                      <Polygon testID="auto-panel" points={pts(s.corners)} fill="#12355A" fillOpacity={0.9} stroke="#C9D6E2" strokeOpacity={0.95} strokeWidth={0.8} />
                      {s.lines.map(([p, q], i) => <Line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#8FB3D9" strokeOpacity={0.45} strokeWidth={0.5} />)}
                    </React.Fragment>
                  ))}
                  {step === 'mark' && outline.map((c, i) => <Circle key={i} testID="outline-handle" cx={c.x} cy={c.y} r={11} fill={t.limeMark} stroke="#000" strokeWidth={2} />)}
                </Svg>
              </View>
              {step === 'detecting' && (
                <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)', gap: 10 }}>
                  <ActivityIndicator color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '700' }}>Finding the roof…</Text>
                </View>
              )}
              {step === 'result' && placed > 0 && (
                <View pointerEvents="none" style={{ position: 'absolute', left: 10, bottom: 10, paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADIUS.pill, backgroundColor: 'rgba(0,0,0,0.6)' }}>
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700', letterSpacing: 0.5 }}>{`${placed} PANELS • ~${kw(placed).toUpperCase()} • SOLVANTA`}</Text>
                </View>
              )}
            </View>
          )}
        </View>
      )}

      {message && <Message tone={message.tone}>{message.text}</Message>}

      {photo && step === 'mark' && (
        <Card>
          <CardHeader title="Mark the roof" subtitle="Drag the 4 corners onto the roof face for the panels" icon={<PencilRuler size={18} color={t.limeText} />} />
          <ChipGroup>
            {(['pitched', 'flat'] as const).map(k => <Chip key={k} label={kindName(k)} selected={kind === k} onPress={() => { setKind(k); setKindChosen(true); }} />)}
          </ChipGroup>
          <Label tone="secondary" caption>{aiKind && !kindChosen ? 'Roof type found by the AI.' : kindChosen ? 'Roof type set.' : `Guessed from the outline's shape: ${kindName(kind).toLowerCase()}. Tap the other type if that is wrong.`}</Label>
          <Action title="Use This Outline" onPress={finishMarking} />
        </Card>
      )}

      {photo && step === 'count' && surface && (
        <Card>
          <CardHeader title="How many panels?" subtitle={`${kindName(kind)}${aiKind === kind ? ' (detected)' : ''} · about ${surface.widthM} × ${surface.heightM} m`} />
          {!!note && <Label tone="secondary" caption>{note}</Label>}
          <ChipGroup>
            {(['pitched', 'flat'] as const).map(k => <Chip key={k} label={kindName(k)} selected={kind === k} onPress={() => { setKind(k); setKindChosen(true); enterCount(surface, k); }} />)}
          </ChipGroup>
          {max > 0 ? (
            <>
              <Label tone="secondary" caption>{`Up to ${max} panels fit on this ${kind === 'pitched' ? 'roof face' : 'roof'} (about ${kw(max)} at 550 W each).`}</Label>
              <ChipGroup>{countChoices(max).map(n => <Chip key={n} label={n === max ? `${n} (max)` : String(n)} selected={count === n} onPress={() => setCount(n)} />)}</ChipGroup>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1 }}><Action title="Fewer" label="Fewer panels" variant="secondary" icon={<Minus size={16} color={t.textPrimary} />} disabled={count <= 1} onPress={() => setCount(c => Math.max(1, c - 1))} /></View>
                <Text accessibilityLabel={`${count} panels`} style={{ minWidth: 64, textAlign: 'center', color: t.textPrimary, fontSize: 22, fontWeight: '700' }}>{count}</Text>
                <View style={{ flex: 1 }}><Action title="More" label="More panels" variant="secondary" icon={<Plus size={16} color={t.textPrimary} />} disabled={count >= max} onPress={() => setCount(c => Math.min(max, c + 1))} /></View>
              </View>
              <Action title={`Place ${count} Panels`} icon={<Sparkles size={16} color={t.onLime} />} disabled={count < 1} onPress={() => { setOffset({ u: 0, v: 0 }); setStep('result'); }} />
            </>
          ) : <Message tone="warning">No panel fits on this outline at its estimated size. Make the roof bigger, or edit the outline.</Message>}
          <ActionRow>
            <Action title="Edit Roof Outline" variant="secondary" onPress={() => setStep('mark')} />
            {surfaces.length > 1 && <Action title="Other Roof Face" variant="secondary" onPress={() => { const next = (face + 1) % surfaces.length; setFace(next); enterCount(surfaces[next], kind); }} />}
          </ActionRow>
        </Card>
      )}

      {photo && step === 'result' && surface && layout && (
        <Card>
          <CardHeader title={`${placed} panels placed`} subtitle={`About ${kw(placed)} · ${kindName(kind).toLowerCase()} · drag on the photo to move them`} />
          {count > placed && <Message tone="warning">{`Only ${placed} fit at this size and orientation.`}</Message>}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}><Action title="Fewer" label="Fewer panels" variant="secondary" icon={<Minus size={16} color={t.textPrimary} />} disabled={placed <= 1} onPress={() => setCount(Math.max(1, placed - 1))} /></View>
            <Text accessibilityLabel={`${placed} panels`} style={{ minWidth: 64, textAlign: 'center', color: t.textPrimary, fontSize: 22, fontWeight: '700' }}>{placed}</Text>
            <View style={{ flex: 1 }}><Action title="More" label="More panels" variant="secondary" icon={<Plus size={16} color={t.textPrimary} />} disabled={placed >= max} onPress={() => setCount(Math.min(max, placed + 1))} /></View>
          </View>
          <ChipGroup>
            {(['portrait', 'landscape'] as const).map(o => <Chip key={o} label={o === 'portrait' ? 'Portrait' : 'Landscape'} selected={orientation === o} onPress={() => { setOrientation(o); setOffset({ u: 0, v: 0 }); }} />)}
            {(['pitched', 'flat'] as const).map(k => <Chip key={k} label={kindName(k)} selected={kind === k} onPress={() => { setKind(k); setKindChosen(true); setOffset({ u: 0, v: 0 }); }} />)}
          </ChipGroup>
          <Label tone="secondary" caption strong>{`Roof face size: about ${surface.widthM} × ${surface.heightM} m`}</Label>
          <Label tone="secondary" caption>{aiUsed ? 'Estimated by the AI from the photo. Correct it if you know the real size.' : 'Estimated from your outline. Set the real width if you know it.'}</Label>
          <ActionRow>
            <Action title="Narrower" variant="secondary" onPress={() => resize(-0.5, 0)} />
            <Action title="Wider" variant="secondary" onPress={() => resize(0.5, 0)} />
          </ActionRow>
          <ActionRow>
            <Action title="Shorter" variant="secondary" onPress={() => resize(0, -0.5)} />
            <Action title="Longer" variant="secondary" onPress={() => resize(0, 0.5)} />
          </ActionRow>
          <ActionRow>
            <Action title="Edit Roof Outline" variant="secondary" icon={<PencilRuler size={16} color={t.textPrimary} />} onPress={() => setStep('mark')} />
            {surfaces.length > 1 && <Action title="Other Roof Face" variant="secondary" onPress={() => { const next = (face + 1) % surfaces.length; setFace(next); setOffset({ u: 0, v: 0 }); }} />}
          </ActionRow>
          <Action title="Save Picture" icon={<Download size={16} color={t.onLime} />} loading={saving} onPress={savePicture} />
          <ActionRow>
            <Action title="Try Again" variant="secondary" icon={<RefreshCw size={16} color={t.textPrimary} />} onPress={() => { reset(); detect(photo); }} />
            <Action title="New Photo" variant="secondary" icon={<ImagePlus size={16} color={t.textPrimary} />} onPress={() => pick(false)} />
          </ActionRow>
          <Label tone="secondary" caption>A visualization from one photo, not a survey. Sizes are estimates; an installer measures the roof before quoting.</Label>
        </Card>
      )}

      {photo && (step === 'count' || step === 'mark') && (
        <ActionRow>
          <Action title="New Photo" variant="secondary" icon={<ImagePlus size={16} color={t.textPrimary} />} onPress={() => pick(false)} />
          <Action title="Take Photo" variant="secondary" icon={<Camera size={16} color={t.textPrimary} />} onPress={() => pick(true)} />
        </ActionRow>
      )}
    </>
  );
}
