import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const ACCESS_TOKEN_KEY = 'solvanta_access_token';
const REFRESH_TOKEN_KEY = 'solvanta_refresh_token';
/** The last profile the server confirmed, so a signed-in user can open the app without a connection. */
const PROFILE_KEY = 'solvanta_user_profile';

async function get(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof window === 'undefined' ? null : window.sessionStorage.getItem(key);
  }
  return SecureStore.getItemAsync(key);
}

async function set(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') throw new Error('Secure session storage is unavailable.');
    window.sessionStorage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export const authStorage = {
  getAccessToken: () => get(ACCESS_TOKEN_KEY),
  getRefreshToken: () => get(REFRESH_TOKEN_KEY),
  async getProfile<T>(): Promise<T | null> {
    const raw = await get(PROFILE_KEY);
    if (!raw) return null;
    try { return JSON.parse(raw) as T; } catch { return null; }
  },
  saveProfile: (profile: unknown) => set(PROFILE_KEY, JSON.stringify(profile)),
  async saveTokens(accessToken: string, refreshToken: string): Promise<void> {
    await set(ACCESS_TOKEN_KEY, accessToken);
    await set(REFRESH_TOKEN_KEY, refreshToken);
  },
  async clearTokens(): Promise<void> {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
        window.sessionStorage.removeItem(REFRESH_TOKEN_KEY);
        window.sessionStorage.removeItem(PROFILE_KEY);
      }
      return;
    }
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
      SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
      SecureStore.deleteItemAsync(PROFILE_KEY),
    ]);
  },
};

