import { authApi, AuthApiError } from '../src/auth/authApi';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { hostUri: '127.0.0.1:8081' } } }));

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  Object.assign(globalThis, { fetch: fetchMock });
});

test('uses the OAuth2 form contract and normalizes the email for password login', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ access_token: 'a', refresh_token: 'r' }) });
  await authApi.login(' Test@Example.COM ', 'secret');
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/api\/v1\/auth\/login$/);
  expect(options.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
  expect(options.body.toString()).toBe('username=test%40example.com&password=secret');
});

test('sends bearer tokens to profile and logout endpoints', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 'user-1' }) });
  await authApi.me('access-token');
  expect(fetchMock.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer access-token');
  await authApi.logout('access-token');
  expect(fetchMock.mock.calls[1][1].method).toBe('POST');
});

test('sends Google ID tokens only to the backend token verification endpoint', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ access_token: 'api-access' }) });
  await authApi.google('google-id-token-value');
  expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/auth\/google$/);
  expect(fetchMock.mock.calls[0][1].body).toContain('google-id-token-value');
});

test('returns safe server validation details and handles offline requests', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ detail: 'A user with this email address already exists.' }) });
  await expect(authApi.login('person@example.com', 'secret')).rejects.toMatchObject({ status: 409 });
  fetchMock.mockRejectedValue(new Error('network offline'));
  await expect(authApi.me('token')).rejects.toMatchObject({ status: 0, message: expect.stringContaining('reach Solvanta') });
});

test('a request the server never answers times out as unreachable', async () => {
  jest.useFakeTimers();
  const { authApi, AUTH_REQUEST_TIMEOUT_MS } = require('../src/auth/authApi');
  fetchMock.mockImplementation((_url: string, options: any) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }));
  const pending = authApi.me('access-token');
  jest.advanceTimersByTime(AUTH_REQUEST_TIMEOUT_MS);
  await expect(pending).rejects.toMatchObject({ status: 0 });
  jest.useRealTimers();
});

test('sign-in waits long enough for a sleeping server to wake, background checks do not', async () => {
  jest.useFakeTimers();
  const { authApi, AUTH_REQUEST_TIMEOUT_MS, AUTH_ACTION_TIMEOUT_MS } = require('../src/auth/authApi');
  const aborted: string[] = [];
  fetchMock.mockImplementation((url: string, options: any) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => { aborted.push(url.split('/').pop()!); reject(new Error('aborted')); });
  }));
  const login = authApi.login('a@b.co', 'pw').catch((e: any) => e);
  const me = authApi.me('access').catch((e: any) => e);
  jest.advanceTimersByTime(AUTH_REQUEST_TIMEOUT_MS);
  await me;
  expect(aborted).toEqual(['me']);
  jest.advanceTimersByTime(AUTH_ACTION_TIMEOUT_MS - AUTH_REQUEST_TIMEOUT_MS);
  expect(await login).toMatchObject({ status: 0 });
  expect(aborted).toEqual(['me', 'login']);
  jest.useRealTimers();
});

test('release builds need an explicit server address instead of calling the phone itself', () => {
  const { apiBase } = require('../src/auth/authApi');
  const saved = process.env.EXPO_PUBLIC_API_BASE_URL;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  expect(apiBase(false)).toBeNull();
  expect(apiBase(true)).toMatch(/^http:\/\/.+:8000$/);
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.solvanta.example/api/v1/';
  expect(apiBase(false)).toBe('https://api.solvanta.example');
  process.env.EXPO_PUBLIC_API_BASE_URL = saved;
});
