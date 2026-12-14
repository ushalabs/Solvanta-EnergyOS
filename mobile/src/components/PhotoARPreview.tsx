// AR over a photo: the saved panel layout drawn over a picture of the roof, for any phone, with or without ARCore.
// The user drags it into place and adjusts size, turn and lean. It is a visualization, not a measurement.
import React, { useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Text, View } from 'react-native';
import Svg, { Line, Polygon } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import { Camera, ImagePlus, RotateCcw, RotateCw } from 'lucide-react-native';
import { Action, ActionRow, Card, CardHeader, Label, Message } from './TwinControls';
import { useTheme } from '../theme/ThemeContext';
import { RADIUS } from '../theme/tokens';
import type { ARLayout } from '../ar/roofToAr';
import type { P2 } from '../ar/simulatedCamera';
import { clampPose, defaultPose, PhotoPose, projectPanels, SIZE_STEP, TILT_STEP_DEG, YAW_STEP_DEG } from '../ar/photoOverlay';

type Photo = { uri: string; width: number; height: number };

const pts = (list: P2[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function PhotoARPreview({ layout }: { layout: ARLayout }) {
  const { tokens: t } = useTheme();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const [pose, setPose] = useState<PhotoPose | null>(null);
  const [message, setMessage] = useState('');
  const dragStart = useRef<PhotoPose | null>(null);
  const poseRef = useRef<PhotoPose | null>(null);

  const frameHeight = photo && frameWidth ? frameWidth * (photo.height / photo.width) : 0;

  const pick = async (camera: boolean) => {
    setMessage('');
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error('Camera permission is needed to take a photo. You can choose one from the gallery instead.');
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets?.length) return;
      const a = result.assets[0];
      if (!a.width || !a.height) throw new Error('That image could not be read. Try another photo.');
      setPhoto({ uri: a.uri, width: a.width, height: a.height });
      setPose(null);
    } catch (e: any) { setMessage(e?.message ?? 'The photo could not be opened.'); }
  };

  // The first time the photo has a size on screen, start from the default pose.
  const activePose = pose ?? (frameWidth && frameHeight ? defaultPose(layout, frameWidth, frameHeight) : null);
  // The drag handler is created once, so it reads the current pose through this ref.
  poseRef.current = activePose;
  const update = (next: (p: PhotoPose) => PhotoPose) => {
    const current = poseRef.current;
    if (current) setPose(clampPose(next(current), layout, frameWidth));
  };

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { dragStart.current = poseRef.current; },
    onPanResponderMove: (_e, g) => {
      const start = dragStart.current;
      if (start) setPose({ ...start, cx: start.cx + g.dx, cy: start.cy + g.dy });
    },
    onPanResponderRelease: () => { dragStart.current = null; },
    onPanResponderTerminationRequest: () => false,
  }), []);

  const panels = activePose ? projectPanels(layout, activePose) : [];
  const count = layout.panels.length;

  return (
    <>
      <Card>
        <CardHeader title="AR on a photo" subtitle="Your saved layout drawn over a picture of the roof" icon={<ImagePlus size={18} color={t.limeText} />} />
        <Label tone="secondary" caption>Works on any phone, without live AR. Take or choose a photo of the roof, then drag the panels into place and adjust them with the buttons.</Label>
        <ActionRow>
          <Action title={photo ? 'Choose Another Photo' : 'Choose Photo'} variant={photo ? 'secondary' : 'primary'} icon={<ImagePlus size={16} color={photo ? t.textPrimary : t.onLime} />} onPress={() => pick(false)} />
          <Action title="Take Photo" variant="secondary" icon={<Camera size={16} color={t.textPrimary} />} onPress={() => pick(true)} />
        </ActionRow>
        {message ? <Message tone="warning">{message}</Message> : null}
      </Card>

      {photo && (
        <View
          testID="photo-ar-frame"
          onLayout={e => setFrameWidth(e.nativeEvent.layout.width)}
          style={{ borderRadius: RADIUS.card, overflow: 'hidden', borderWidth: 1, borderColor: t.border, backgroundColor: '#000' }}
        >
          {frameHeight > 0 && (
            <View style={{ width: frameWidth, height: frameHeight }}>
              <Image source={{ uri: photo.uri }} style={{ width: frameWidth, height: frameHeight }} resizeMode="cover" accessibilityIgnoresInvertColors />
              <View
                {...responder.panHandlers}
                accessible
                accessibilityLabel={`${count} saved ${count === 1 ? 'panel' : 'panels'} drawn over your photo. Drag to move them.`}
                style={{ position: 'absolute', top: 0, left: 0, width: frameWidth, height: frameHeight }}
              >
                <Svg width={frameWidth} height={frameHeight}>
                  {panels.map(({ key, corners }) => {
                    const [a, b, c, d] = corners;
                    const cells: Array<[P2, P2]> = [];
                    for (let r = 1; r < 6; r++) cells.push([lerp(a, d, r / 6), lerp(b, c, r / 6)]);
                    for (let k = 1; k < 3; k++) cells.push([lerp(a, b, k / 3), lerp(d, c, k / 3)]);
                    return (
                      <React.Fragment key={key}>
                        <Polygon testID="photo-ar-panel" points={pts(corners)} fill="#12355A" fillOpacity={0.82} stroke="#C9D6E2" strokeOpacity={0.9} strokeWidth={1} />
                        {cells.map(([p, q], i) => <Line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="#8FB3D9" strokeOpacity={0.45} strokeWidth={0.6} />)}
                      </React.Fragment>
                    );
                  })}
                </Svg>
              </View>
              <View pointerEvents="none" style={{ position: 'absolute', top: 10, left: 10, paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADIUS.pill, backgroundColor: 'rgba(0,0,0,0.55)' }}>
                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700', letterSpacing: 0.6 }}>{count} PANELS • DRAG TO MOVE</Text>
              </View>
            </View>
          )}
        </View>
      )}

      {photo && activePose && (
        <Card>
          <CardHeader title="Adjust the layout" subtitle="Line it up with the roof by eye" />
          <ActionRow>
            <Action title="Smaller" variant="secondary" onPress={() => update(p => ({ ...p, pxPerM: p.pxPerM / SIZE_STEP }))} />
            <Action title="Larger" variant="secondary" onPress={() => update(p => ({ ...p, pxPerM: p.pxPerM * SIZE_STEP }))} />
          </ActionRow>
          <ActionRow>
            <Action title="Turn Left" variant="secondary" icon={<RotateCcw size={16} color={t.textPrimary} />} onPress={() => update(p => ({ ...p, yawDeg: p.yawDeg - YAW_STEP_DEG }))} />
            <Action title="Turn Right" variant="secondary" icon={<RotateCw size={16} color={t.textPrimary} />} onPress={() => update(p => ({ ...p, yawDeg: p.yawDeg + YAW_STEP_DEG }))} />
          </ActionRow>
          <ActionRow>
            <Action title="Lean Back" variant="secondary" onPress={() => update(p => ({ ...p, tiltDeg: p.tiltDeg + TILT_STEP_DEG }))} />
            <Action title="Lean Forward" variant="secondary" onPress={() => update(p => ({ ...p, tiltDeg: p.tiltDeg - TILT_STEP_DEG }))} />
          </ActionRow>
          <Action title="Reset Position" variant="secondary" onPress={() => setPose(defaultPose(layout, frameWidth, frameHeight))} />
          <Label tone="secondary" caption>{`Turn ${Math.round(activePose.yawDeg)}° · lean ${Math.round(activePose.tiltDeg)}°. A visualization only: the photo has no scale, so this is not a measurement.`}</Label>
        </Card>
      )}
    </>
  );
}
