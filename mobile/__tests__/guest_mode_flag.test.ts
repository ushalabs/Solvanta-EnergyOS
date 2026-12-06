// Guest mode is a testing aid: available in development builds, off in release builds.
const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockStore[k] ?? null),
    setItem: jest.fn(async (k: string, v: string) => { mockStore[k] = v; }),
    removeItem: jest.fn(async (k: string) => { delete mockStore[k]; }),
  },
}));

function loadAs(dev: boolean, guestOnlyBuild = false) {
  let mod: typeof import('../src/auth/guestMode') | undefined;
  (globalThis as any).__DEV__ = dev;
  if (guestOnlyBuild) process.env.EXPO_PUBLIC_GUEST_ONLY_BUILD = '1';
  jest.isolateModules(() => { mod = require('../src/auth/guestMode'); });
  delete (globalThis as any).__DEV__;
  delete process.env.EXPO_PUBLIC_GUEST_ONLY_BUILD;
  return mod!;
}

beforeEach(() => { for (const k of Object.keys(mockStore)) delete mockStore[k]; });

test('development builds offer guest mode and restore a guest session', async () => {
  const guest = loadAs(true);
  expect(guest.GUEST_MODE_ENABLED).toBe(true);
  mockStore[guest.AUTH_MODE_STORAGE_KEY] = 'guest';
  expect(await guest.getStoredAuthMode()).toBe('guest');
});

test('release builds turn guest mode off, and a guest session from a test build does not carry over', async () => {
  const guest = loadAs(false);
  expect(guest.GUEST_MODE_ENABLED).toBe(false);
  mockStore[guest.AUTH_MODE_STORAGE_KEY] = 'guest';
  expect(await guest.getStoredAuthMode()).toBe('none');
  mockStore[guest.AUTH_MODE_STORAGE_KEY] = 'mongodb';
  expect(await guest.getStoredAuthMode()).toBe('mongodb');
});

test('a guest-only test build opens as a guest even in release mode, whatever was stored', async () => {
  const guest = loadAs(false, true);
  expect(guest.GUEST_ONLY_BUILD).toBe(true);
  expect(guest.GUEST_MODE_ENABLED).toBe(true);
  expect(await guest.getStoredAuthMode()).toBe('guest');
  mockStore[guest.AUTH_MODE_STORAGE_KEY] = 'mongodb';
  expect(await guest.getStoredAuthMode()).toBe('guest');
});

test('normal builds are not guest-only', () => {
  expect(loadAs(false).GUEST_ONLY_BUILD).toBe(false);
  expect(loadAs(true).GUEST_ONLY_BUILD).toBe(false);
});
