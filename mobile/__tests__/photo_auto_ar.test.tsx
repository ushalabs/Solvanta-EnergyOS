// AR on a photo: detection by the server or the user's outline, the panel count, placement, adjusting and saving.
// The picker, image resizing, capture and photo library are stubs, so this covers the screen's logic, not a device.
jest.mock('react-native', () => {
  const React = require('react');
  const host = (name: string) => (props: any) => React.createElement(name, props, props.children);
  return {
    Text: host('Text'), View: host('View'), TouchableOpacity: host('TouchableOpacity'), ScrollView: host('ScrollView'),
    ActivityIndicator: host('ActivityIndicator'), Image: host('Image'), Pressable: host('Pressable'), TextInput: host('TextInput'),
    StyleSheet: { create: (s: any) => s }, Platform: { OS: 'android', select: (o: any) => o.android ?? o.default },
    PanResponder: { create: (c: any) => ({ panHandlers: { onGrant: c.onPanResponderGrant, onMove: c.onPanResponderMove, onRelease: c.onPanResponderRelease } }) },
  };
});
jest.mock('react-native-svg', () => {
  const React = require('react');
  const host = (name: string) => (props: any) => React.createElement(name, props, props.children);
  return new Proxy({ __esModule: true, default: host('Svg') }, { get: (target: any, key) => (key in target ? target[key] : host(String(key))) });
});
jest.mock('lucide-react-native', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : (props: any) => require('react').createElement('Icon', props)) }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: (props: any) => require('react').createElement('Gradient', props, props.children) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {} } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaView: (props: any) => require('react').createElement('Safe', props, props.children) }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => true }, useLocalSearchParams: () => ({}) }));
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined), removeItem: jest.fn(async () => undefined) } }));
jest.mock('../src/theme/ThemeContext', () => {
  const { darkTokens } = require('../src/theme/tokens');
  return { useTheme: () => ({ tokens: darkTokens, isDark: true }) };
});
const mockLibrary = jest.fn();
const mockCamera = jest.fn();
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (...a: any[]) => mockLibrary(...a),
  launchCameraAsync: (...a: any[]) => mockCamera(...a),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///small.jpg', width: 1000, height: 800, base64: 'BASE64' })),
}));
const mockCapture = jest.fn(async () => 'file:///shot.jpg');
jest.mock('react-native-view-shot', () => ({ captureRef: (...a: any[]) => (mockCapture as any)(...a) }));
const mockSave = jest.fn(async () => undefined);
const mockPermission = jest.fn(async () => ({ granted: true }));
jest.mock('expo-media-library/legacy', () => ({ requestPermissionsAsync: (...a: any[]) => (mockPermission as any)(...a), saveToLibraryAsync: (...a: any[]) => (mockSave as any)(...a) }));
const mockDetect = jest.fn();
jest.mock('../src/ar/roofVision', () => ({ detectRoof: (...a: any[]) => mockDetect(...a) }));

import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import RooftopARScreen from '../app/rooftop-ar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const photo = { canceled: false, assets: [{ uri: 'file:///roof.jpg', width: 4000, height: 3200 }] };
const twoFaces = {
  ok: true,
  detection: {
    kind: 'pitched', best: 0, note: 'A hip roof with two large faces.',
    surfaces: [
      { corners: [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.3 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }], widthM: 10, heightM: 6 },
      { corners: [{ x: 0.3, y: 0.1 }, { x: 0.7, y: 0.1 }, { x: 0.7, y: 0.3 }, { x: 0.3, y: 0.3 }], widthM: 5, heightM: 3 },
    ],
  },
};

let tree: ReactTestRenderer;
const texts = () => tree.root.findAll(n => (n.type as any) === 'Text').map(n => [n.props.children].flat(Infinity).filter(c => typeof c === 'string' || typeof c === 'number').join('')).join(' | ');
const labels = () => tree.root.findAll(n => (n.type as any) === 'TouchableOpacity').map(n => n.props.accessibilityLabel);
const press = async (label: string) => {
  const b = tree.root.findAll(n => (n.type as any) === 'TouchableOpacity' && n.props.accessibilityLabel === label)[0];
  if (!b) throw new Error(`No button ${label}; found ${labels().join(', ')}`);
  await act(async () => { b.props.onPress(); });
};
const panels = () => tree.root.findAll(n => n.props.testID === 'auto-panel' && (n.type as any) === 'Polygon');
const handles = () => tree.root.findAll(n => n.props.testID === 'outline-handle' && (n.type as any) === 'Circle');
const surfaceLayer = () => tree.root.findAll(n => typeof n.props.onGrant === 'function')[0];
const layOut = async () => {
  const frame = tree.root.findAll(n => (n.type as any) === 'View' && typeof n.props.onLayout === 'function')[0];
  await act(async () => { frame.props.onLayout({ nativeEvent: { layout: { width: 500 } } }); });
};
const choosePhoto = async () => { await press('Choose Photo'); await layOut(); };
const dragOnPhoto = async (x: number, y: number, dx: number, dy: number) => {
  const layer = surfaceLayer();
  await act(async () => {
    layer.props.onGrant({ nativeEvent: { locationX: x, locationY: y } });
    layer.props.onMove({ nativeEvent: { locationX: x + dx, locationY: y + dy } }, { dx, dy });
    layer.props.onRelease();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLibrary.mockResolvedValue(photo);
  mockDetect.mockResolvedValue(twoFaces);
});
beforeEach(async () => { await act(async () => { tree = create(<RooftopARScreen />); }); });
afterEach(async () => { await act(async () => tree.unmount()); });

test('starts by asking for a photo, without any camera AR', () => {
  expect(labels()).toEqual(expect.arrayContaining(['Choose Photo', 'Take Photo', 'Back to Rooftop']));
  expect(texts()).toMatch(/finds the roof, asks how many panels you want/);
  expect(texts()).not.toMatch(/surface|ARCore/i);
});

test('the photo is shrunk and sent for detection, then the user picks a count from what fits', async () => {
  await choosePhoto();
  const manipulate = require('expo-image-manipulator').manipulateAsync;
  expect(manipulate).toHaveBeenCalledWith('file:///roof.jpg', [{ resize: { width: 1280 } }], expect.objectContaining({ base64: true }));
  expect(mockDetect).toHaveBeenCalledWith('BASE64');
  expect(texts()).toMatch(/How many panels\?/);
  expect(texts()).toMatch(/Sloped roof \(detected\) · about 10 × 6 m/);
  expect(texts()).toMatch(/A hip roof with two large faces/);
  expect(texts()).toMatch(/Up to 16 panels fit on this roof face \(about 8\.8 kW/);
  expect(labels()).toEqual(expect.arrayContaining(['4', '8', '12', '16 (max)']));
  expect(tree.root.findAll(n => n.props.testID === 'roof-outline' && (n.type as any) === 'Polygon')).toHaveLength(1);
  await press('12');
  await press('Place 12 Panels');
  expect(panels()).toHaveLength(12);
  expect(texts()).toMatch(/12 panels placed/);
  expect(texts()).toMatch(/12 PANELS • ~6\.6 KW/);
});

test('after placing, the count, orientation, roof type and size can be changed', async () => {
  await choosePhoto();
  await press('Place 8 Panels');
  expect(panels()).toHaveLength(8);
  await press('More panels');
  expect(panels()).toHaveLength(9);
  await press('Fewer panels');
  await press('Fewer panels');
  expect(panels()).toHaveLength(7);
  await press('Flat roof');
  expect(texts()).toMatch(/flat roof/);
  // Flat-roof panels sit on racks and cast a shadow, so each has a second, dark polygon.
  expect(tree.root.findAll(n => (n.type as any) === 'Polygon' && n.props.fill === '#000')).toHaveLength(panels().length);
  await press('Wider');
  expect(texts()).toMatch(/about 10\.5 × 6 m/);
  await press('Landscape');
  expect(panels().length).toBeGreaterThan(0);
});

test('dragging on the photo moves the panels, and they stay on the roof face', async () => {
  await choosePhoto();
  await press('4');
  await press('Place 4 Panels');
  const xs = () => panels().map(p => Number(String(p.props.points).split(',')[0]));
  const before = xs();
  await dragOnPhoto(250, 300, 40, 0);
  const after = xs();
  expect(after[0]).toBeGreaterThan(before[0] + 20);
  await dragOnPhoto(250, 300, 5000, 0);
  // Pushed far right, the block stops at the face's edge instead of leaving the roof.
  const right = Math.max(...panels().flatMap(p => String(p.props.points).split(' ').map(pt => Number(pt.split(',')[0]))));
  expect(right).toBeLessThan(0.9 * 500 + 1);
});

test('another detected face can be used', async () => {
  await choosePhoto();
  await press('Other Roof Face');
  expect(texts()).toMatch(/about 5 × 3 m/);
});

test('the result is saved to the photo library as a picture', async () => {
  await choosePhoto();
  await press('Place 8 Panels');
  await press('Save Picture');
  expect(mockPermission).toHaveBeenCalledWith(true);
  expect(mockCapture).toHaveBeenCalledWith(expect.anything(), { format: 'jpg', quality: 0.92 });
  expect(mockSave).toHaveBeenCalledWith('file:///shot.jpg');
  expect(texts()).toMatch(/Saved to your photos/);
});

test('a refused photo permission explains itself and saves nothing', async () => {
  mockPermission.mockResolvedValueOnce({ granted: false });
  await choosePhoto();
  await press('Place 8 Panels');
  await press('Save Picture');
  expect(mockSave).not.toHaveBeenCalled();
  expect(texts()).toMatch(/Allow photo access/);
});

test('Try Again runs detection again', async () => {
  await choosePhoto();
  await press('Place 8 Panels');
  await press('Try Again');
  expect(mockDetect).toHaveBeenCalledTimes(2);
  expect(texts()).toMatch(/How many panels\?/);
});

describe('offline or without AI', () => {
  beforeEach(() => { mockDetect.mockResolvedValue({ ok: false, reason: 'No connection to the AI roof detection.' }); });

  test('the user drags four corners onto the roof, the type is guessed from the shape, then panels are placed', async () => {
    await choosePhoto();
    expect(texts()).toMatch(/No connection to the AI roof detection\. Drag the four corners onto the roof face/);
    expect(handles()).toHaveLength(4);
    expect(texts()).toMatch(/Guessed from the outline's shape: flat roof/);
    // Pull the two top corners inward: the outline now narrows like a sloped face.
    await dragOnPhoto(100, 120, 120, 0);
    await dragOnPhoto(400, 120, -120, 0);
    expect(handles()[0].props.cx).toBeCloseTo(220);
    await press('Use This Outline');
    expect(texts()).toMatch(/Sloped roof · about 10 ×/);
    await press(labels().find(l => /^Place \d+ Panels$/.test(l))!);
    expect(panels().length).toBeGreaterThan(0);
    expect(texts()).toMatch(/Estimated from your outline/);
  });

  test('a roof type the user picks is kept', async () => {
    await choosePhoto();
    await press('Sloped roof');
    await press('Use This Outline');
    expect(texts()).toMatch(/Sloped roof · about/);
  });

  test('a tap away from the corners moves nothing', async () => {
    await choosePhoto();
    const before = handles().map(h => [h.props.cx, h.props.cy]);
    await dragOnPhoto(250, 200, 50, 50);
    expect(handles().map(h => [h.props.cx, h.props.cy])).toEqual(before);
  });
});

test('a cancelled picker changes nothing', async () => {
  mockLibrary.mockResolvedValueOnce({ canceled: true, assets: [] });
  await press('Choose Photo');
  expect(mockDetect).not.toHaveBeenCalled();
  expect(labels()).toContain('Choose Photo');
});
