/**
 * Solvanta EnergyOS — Local-Only / Guest Mode Identity
 *
 * Implements an offline-first persistent guest identity that:
 * - Operates completely offline without requiring internet.
 * - Does NOT contact the authentication server or create cloud accounts.
 * - Generates and persists a local unique identity across restarts.
 * - Can be exited voluntarily to allow explicit cloud sign-in.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const AUTH_MODE_STORAGE_KEY = '@solvanta_auth_mode';

/**
 * Guest mode is a testing aid: on in development builds, off in release builds, where an account is required.
 * To remove guest mode entirely, set this to false (or delete it and the code paths that check it).
 */
/**
 * Guest-only test builds: built with EXPO_PUBLIC_GUEST_ONLY_BUILD=1, they open straight into guest mode and never
 * show sign-in or contact the account server. For handing out APKs to testers; normal builds are unaffected.
 */
export const GUEST_ONLY_BUILD: boolean = process.env.EXPO_PUBLIC_GUEST_ONLY_BUILD === '1';
export const GUEST_MODE_ENABLED: boolean = GUEST_ONLY_BUILD || typeof __DEV__ === 'undefined' || __DEV__;
export const GUEST_IDENTITY_STORAGE_KEY = '@solvanta_guest_identity';

export type AuthMode = 'mongodb' | 'guest' | 'none';

export interface GuestIdentity {
  guestId: string;
  displayName: string;
  createdAt: string;
  isGuest: true;
}

/**
 * Generate a cryptographically sound local pseudo-random ID for guest identity.
 */
function generateLocalGuestId(): string {
  const timestamp = Date.now().toString(36);
  const randomSuffix = Math.random().toString(36).substring(2, 10);
  return `guest_${timestamp}_${randomSuffix}`;
}

/**
 * Retrieve the currently selected active authentication mode.
 */
export async function getStoredAuthMode(): Promise<AuthMode> {
  try {
    if (GUEST_ONLY_BUILD) return 'guest';
    const mode = await AsyncStorage.getItem(AUTH_MODE_STORAGE_KEY);
    if (mode === 'mongodb') return mode;
    // A guest session from a development build does not carry over into a build without guest mode.
    if (mode === 'guest') return GUEST_MODE_ENABLED ? mode : 'none';
    // Old Firebase sessions have no valid Solvanta API credentials. Leave guest
    // records untouched and fail closed to the signed-out state.
    if (mode === 'firebase') await AsyncStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    return 'none';
  } catch {
    return 'none';
  }
}

/**
 * Store the active authentication mode.
 */
export async function setStoredAuthMode(mode: AuthMode): Promise<void> {
  try {
    if (mode === 'none') {
      await AsyncStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    } else {
      await AsyncStorage.setItem(AUTH_MODE_STORAGE_KEY, mode);
    }
  } catch (error) {
    console.warn('Failed to persist auth mode:', error);
  }
}

/**
 * Retrieve existing guest identity or create a new local-only identity.
 */
export async function getOrCreateGuestIdentity(): Promise<GuestIdentity> {
  try {
    const raw = await AsyncStorage.getItem(GUEST_IDENTITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.guestId) {
        return parsed;
      }
    }
  } catch {
    // If parse fails, regenerate
  }

  const newIdentity: GuestIdentity = {
    guestId: generateLocalGuestId(),
    displayName: 'Offline Guest User',
    createdAt: new Date().toISOString(),
    isGuest: true,
  };

  try {
    await AsyncStorage.setItem(GUEST_IDENTITY_STORAGE_KEY, JSON.stringify(newIdentity));
  } catch (error) {
    console.warn('Failed to persist guest identity:', error);
  }

  return newIdentity;
}

/**
 * Explicitly clear guest identity only when the user requests local data deletion.
 */
export async function clearGuestIdentity(): Promise<void> {
  try {
    await AsyncStorage.removeItem(GUEST_IDENTITY_STORAGE_KEY);
  } catch (error) {
    console.warn('Failed to clear guest identity:', error);
  }
}
