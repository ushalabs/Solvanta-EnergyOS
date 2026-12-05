import React from 'react';
import { act, create } from 'react-test-renderer';
import { AuthProvider, useAuth, AuthContextType } from '../src/auth/AuthContext';

const mocks = {
  mode: 'none' as string,
  access: null as string | null,
  refresh: null as string | null,
  profile: null as any,
  user: {
    id: 'usr-1', email: 'person@example.com', full_name: 'Test User', role: 'customer',
    organization_id: null, is_active: true, is_superuser: false, email_verified: false,
    provider: 'password', created_at: '', updated_at: '',
  },
  token: { access_token: 'access', refresh_token: 'refresh', token_type: 'bearer', expires_in: 900, user: null as any },
  googleResult: { idToken: 'google-id-token' } as any,
  me: jest.fn(), login: jest.fn(), register: jest.fn(), google: jest.fn(), refreshSession: jest.fn(),
  logout: jest.fn(), resend: jest.fn(), forgot: jest.fn(), verify: jest.fn(), reset: jest.fn(),
};
mocks.token.user = mocks.user;

jest.mock('../src/auth/authApi', () => ({
  AuthApiError: class AuthApiError extends Error { constructor(public status: number, message: string) { super(message); } },
  authApi: {
    me: (...args: any[]) => mocks.me(...args), login: (...args: any[]) => mocks.login(...args),
    register: (...args: any[]) => mocks.register(...args), google: (...args: any[]) => mocks.google(...args),
    refresh: (...args: any[]) => mocks.refreshSession(...args), logout: (...args: any[]) => mocks.logout(...args),
    resendVerification: (...args: any[]) => mocks.resend(...args), forgotPassword: (...args: any[]) => mocks.forgot(...args),
    verifyEmail: (...args: any[]) => mocks.verify(...args), resetPassword: (...args: any[]) => mocks.reset(...args),
  },
}));
jest.mock('../src/auth/authStorage', () => ({ authStorage: {
  getAccessToken: async () => mocks.access, getRefreshToken: async () => mocks.refresh,
  saveTokens: async (a: string, r: string) => { mocks.access = a; mocks.refresh = r; },
  clearTokens: async () => { mocks.access = null; mocks.refresh = null; mocks.profile = null; },
  getProfile: async () => mocks.profile, saveProfile: async (p: any) => { mocks.profile = p; },
} }));
jest.mock('../src/auth/guestMode', () => ({
  getStoredAuthMode: async () => mocks.mode,
  setStoredAuthMode: async (mode: string) => { mocks.mode = mode; },
  getOrCreateGuestIdentity: async () => ({ guestId: 'guest-1', displayName: 'Offline Guest User', createdAt: '', isGuest: true }),
}));
jest.mock('../src/auth/googleSignIn', () => ({
  isGoogleSignInAvailable: () => true,
  signInWithGoogleNative: async () => mocks.googleResult,
  signOutGoogleNative: jest.fn(),
}));

let consumer!: AuthContextType;
function Consumer() { consumer = useAuth(); return null; }
function mount() { return create(<AuthProvider><Consumer /></AuthProvider>); }

beforeEach(() => {
  mocks.mode = 'none'; mocks.access = null; mocks.refresh = null; mocks.profile = null; mocks.googleResult = { idToken: 'google-id-token' };
  Object.values({ me: mocks.me, login: mocks.login, register: mocks.register, google: mocks.google,
    refreshSession: mocks.refreshSession, logout: mocks.logout, resend: mocks.resend, forgot: mocks.forgot,
    verify: mocks.verify, reset: mocks.reset }).forEach(fn => fn.mockReset());
  mocks.token.user = mocks.user;
  mocks.me.mockResolvedValue(mocks.user); mocks.login.mockResolvedValue(mocks.token);
  mocks.google.mockResolvedValue(mocks.token); mocks.refreshSession.mockResolvedValue(mocks.token);
});

test('restores an authenticated MongoDB session by validating /me', async () => {
  mocks.mode = 'mongodb'; mocks.access = 'stored-access';
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(mocks.me).toHaveBeenCalledWith('stored-access');
  expect(consumer.authMode).toBe('mongodb');
  expect(consumer.user?.id).toBe('usr-1');
  tree.unmount();
});

test('offline launch keeps a signed-in user signed in with the saved profile and tokens', async () => {
  const { AuthApiError } = require('../src/auth/authApi');
  mocks.mode = 'mongodb'; mocks.access = 'stored-access'; mocks.refresh = 'stored-refresh'; mocks.profile = mocks.user;
  mocks.me.mockRejectedValue(new AuthApiError(0, 'Unable to reach Solvanta.'));
  mocks.refreshSession.mockRejectedValue(new AuthApiError(0, 'Unable to reach Solvanta.'));
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(consumer.authMode).toBe('mongodb');
  expect(consumer.user?.email).toBe('person@example.com');
  expect(mocks.access).toBe('stored-access'); expect(mocks.refresh).toBe('stored-refresh'); expect(mocks.mode).toBe('mongodb');
  tree.unmount();
});

test('offline launch without a saved profile shows signed out but keeps the session for the next online launch', async () => {
  const { AuthApiError } = require('../src/auth/authApi');
  mocks.mode = 'mongodb'; mocks.access = 'stored-access'; mocks.refresh = 'stored-refresh';
  mocks.me.mockRejectedValue(new AuthApiError(0, 'Unable to reach Solvanta.'));
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(consumer.authMode).toBe('none');
  expect(mocks.access).toBe('stored-access'); expect(mocks.mode).toBe('mongodb');
  tree.unmount();
});

test('a session the server rejects is cleared even when a profile was saved', async () => {
  const { AuthApiError } = require('../src/auth/authApi');
  mocks.mode = 'mongodb'; mocks.access = 'revoked'; mocks.refresh = 'revoked-refresh'; mocks.profile = mocks.user;
  mocks.me.mockRejectedValue(new AuthApiError(401, 'revoked'));
  mocks.refreshSession.mockRejectedValue(new AuthApiError(401, 'revoked'));
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(consumer.authMode).toBe('none');
  expect(mocks.access).toBeNull(); expect(mocks.profile).toBeNull(); expect(mocks.mode).toBe('none');
  tree.unmount();
});

test('rotates expired access sessions and stores the replacement refresh token', async () => {
  const { AuthApiError } = require('../src/auth/authApi');
  mocks.mode = 'mongodb'; mocks.access = 'expired'; mocks.refresh = 'old-refresh';
  mocks.me.mockRejectedValue(new AuthApiError(401, 'expired'));
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(mocks.refreshSession).toHaveBeenCalledWith('old-refresh');
  expect(mocks.access).toBe('access'); expect(mocks.refresh).toBe('refresh');
  expect(consumer.authMode).toBe('mongodb');
  tree.unmount();
});

test('login persists backend tokens and activates the MongoDB identity', async () => {
  let tree: any;
  await act(async () => { tree = mount(); });
  await act(async () => { await consumer.signInWithEmail('person@example.com', 'secret'); });
  expect(mocks.login).toHaveBeenCalledWith('person@example.com', 'secret');
  expect(mocks.access).toBe('access'); expect(consumer.authMode).toBe('mongodb');
  tree.unmount();
});

test('restores guest identity without backend calls and retains it after guest logout', async () => {
  mocks.mode = 'guest';
  let tree: any;
  await act(async () => { tree = mount(); });
  expect(consumer.isGuest).toBe(true); expect(mocks.me).not.toHaveBeenCalled();
  await act(async () => { await consumer.signOut(); });
  expect(consumer.authMode).toBe('none');
  expect(mocks.mode).toBe('none');
  tree.unmount();
});

test('sends native Google ID token to the backend for Solvanta credentials', async () => {
  let tree: any;
  await act(async () => { tree = mount(); });
  let response: any;
  await act(async () => { response = await consumer.signInWithGoogle(); });
  expect(response.success).toBe(true); expect(mocks.google).toHaveBeenCalledWith('google-id-token');
  expect(consumer.authMode).toBe('mongodb');
  tree.unmount();
});

test('sign out revokes the backend session and clears local credentials', async () => {
  let tree: any;
  await act(async () => { tree = mount(); });
  await act(async () => { await consumer.signInWithEmail('person@example.com', 'secret'); });
  await act(async () => { await consumer.signOut(); });
  expect(mocks.logout).toHaveBeenCalledWith('access'); expect(mocks.access).toBeNull();
  expect(consumer.authMode).toBe('none');
  tree.unmount();
});
