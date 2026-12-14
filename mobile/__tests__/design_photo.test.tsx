// The saved 2D design over a photo, opened from Design.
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
let mockParams: any = { buildingId: 'b1' };
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => true }, useLocalSearchParams: () => mockParams }));
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined), removeItem: jest.fn(async () => undefined) } }));
jest.mock('../src/theme/ThemeContext', () => {
  const { darkTokens } = require('../src/theme/tokens');
  return { useTheme: () => ({ tokens: darkTokens, isDark: true }) };
});
const mockLibrary = jest.fn();
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (...a: any[]) => mockLibrary(...a),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
}));

import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { router } from 'expo-router';
import DesignPhotoScreen from '../app/design-photo';
import { api, SolvantaApiError } from '../src/api/client';
import { emptyRoof, RoofRecord } from '../src/api/roof';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const savedRoof: RoofRecord = {
  geometry: emptyRoof(),
  layout: { roof_area_m2: 42, usable_area_m2: 30, panel_count: 2, meters_per_pixel: 0.015, method: 'Fixed grid', panels: [{ x: 100, y: 100, width: 100, height: 200 }, { x: 300, y: 100, width: 100, height: 200 }] },
};
let tree: ReactTestRenderer;
let getRoof: jest.SpyInstance;
const texts = () => tree.root.findAll(n => (n.type as any) === 'Text').map(n => [n.props.children].flat(Infinity).filter(c => typeof c === 'string' || typeof c === 'number').join('')).join(' | ');
const press = async (label: string) => {
  const b = tree.root.findAll(n => (n.type as any) === 'TouchableOpacity' && n.props.accessibilityLabel === label)[0];
  if (!b) throw new Error(`No button ${label}`);
  await act(async () => { b.props.onPress(); });
};
const render = async () => { await act(async () => { tree = create(<DesignPhotoScreen />); }); };
const photoPanels = () => tree.root.findAll(n => n.props.testID === 'photo-ar-panel' && (n.type as any) === 'Polygon');

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { buildingId: 'b1' };
  getRoof = jest.spyOn(api, 'get').mockResolvedValue(savedRoof as any);
  mockLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///roof.jpg', width: 1000, height: 750 }] });
});
afterEach(async () => { await act(async () => tree.unmount()); jest.restoreAllMocks(); });

test('draws the saved panels over the chosen photo', async () => {
  await render();
  expect(getRoof).toHaveBeenCalledWith('/buildings/b1/roof');
  await press('Choose Photo');
  const frame = tree.root.findAll(n => n.props.testID === 'photo-ar-frame' && (n.type as any) === 'View')[0];
  await act(async () => { frame.props.onLayout({ nativeEvent: { layout: { width: 400 } } }); });
  expect(photoPanels()).toHaveLength(2);
  await press('Larger');
  expect(texts()).toMatch(/Turn 0°/);
});

test('a missing layout says so instead of asking for a photo', async () => {
  getRoof.mockRejectedValue(new SolvantaApiError(404, { detail: 'Not found' }));
  await render();
  expect(texts()).toMatch(/No saved panel layout/);
  expect(tree.root.findAll(n => n.props.accessibilityLabel === 'Choose Photo')).toHaveLength(0);
  await press('Back to Design');
  expect(router.back).toHaveBeenCalled();
});
