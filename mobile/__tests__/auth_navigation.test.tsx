// Where the root layout sends each kind of session: signed-in users skip the sign-in screens,
// guests may open them to sign in or register, signed-out users are sent to Welcome.
jest.mock('react-native', () => {
  const React = require('react');
  const host = (name: string) => (props: any) => React.createElement(name, props, props.children);
  return { View: host('View'), Text: host('Text'), ActivityIndicator: host('ActivityIndicator'), StyleSheet: { create: (s: any) => s } };
});
const mockReplace = jest.fn();
let mockSegments: string[] = [];
jest.mock('expo-router', () => {
  const React = require('react');
  const Stack: any = (props: any) => React.createElement('Stack', props, props.children);
  Stack.Screen = (props: any) => React.createElement('Screen', props);
  return { Stack, useRouter: () => ({ replace: mockReplace }), useSegments: () => mockSegments };
});
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: (props: any) => props.children }));
jest.mock('../src/components/SolvantaLogo', () => ({ SolvantaLogo: () => null }));
jest.mock('../src/theme/ThemeContext', () => {
  const { darkTokens } = require('../src/theme/tokens');
  return { ThemeProvider: (props: any) => props.children, useTheme: () => ({ tokens: darkTokens, isDark: true }) };
});
let mockAuthMode = 'none';
jest.mock('../src/auth/AuthContext', () => ({
  AuthProvider: (props: any) => props.children,
  useAuth: () => ({ authMode: mockAuthMode, isLoading: false }),
}));

import React from 'react';
import { act, create } from 'react-test-renderer';
import RootLayout from '../app/_layout';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function visit(authMode: string, segment: string) {
  mockAuthMode = authMode; mockSegments = [segment]; mockReplace.mockClear();
  let tree: any;
  await act(async () => { tree = create(<RootLayout />); });
  await act(async () => tree.unmount());
  return mockReplace.mock.calls.map(c => c[0]);
}

test('a guest can open Sign In and Create Account to link an account', async () => {
  expect(await visit('guest', 'login')).toEqual([]);
  expect(await visit('guest', 'register')).toEqual([]);
  expect(await visit('guest', '(tabs)')).toEqual([]);
});

test('a signed-in user is sent from the sign-in screens to the app', async () => {
  expect(await visit('mongodb', 'login')).toEqual(['/(tabs)']);
  expect(await visit('mongodb', 'welcome')).toEqual(['/(tabs)']);
});

test('a signed-out user is sent to Welcome, but email links still open', async () => {
  expect(await visit('none', '(tabs)')).toEqual(['/welcome']);
  expect(await visit('none', 'login')).toEqual([]);
  expect(await visit('none', 'verify-email')).toEqual([]);
  expect(await visit('mongodb', 'reset-password')).toEqual([]);
});
