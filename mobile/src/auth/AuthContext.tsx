/** Backend authentication state with persistent MongoDB sessions and offline guest mode. */

import React, { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react';
import { AuthApiError, authApi, RegisterResponse, SolvantaUser, TokenResponse } from './authApi';
import { authStorage } from './authStorage';
import { normalizeAuthError } from './authErrors';
import {
  AuthMode, GuestIdentity, getStoredAuthMode, setStoredAuthMode, getOrCreateGuestIdentity, GUEST_MODE_ENABLED,
} from './guestMode';
import { signInWithGoogleNative, signOutGoogleNative, isGoogleSignInAvailable } from './googleSignIn';

export interface AuthContextType {
  user: SolvantaUser | null;
  guestIdentity: GuestIdentity | null;
  authMode: AuthMode;
  isLoading: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  emailVerified: boolean;
  isGoogleAvailable: boolean;
  signUpWithEmail: (fullName: string, email: string, password: string) => Promise<RegisterResponse>;
  signInWithEmail: (email: string, password: string) => Promise<SolvantaUser>;
  signInWithGoogle: () => Promise<{ success: boolean; error?: string; cancelled?: boolean }>;
  sendVerificationEmail: () => Promise<void>;
  reloadUser: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resetPassword: (token: string, password: string) => Promise<void>;
  verifyEmail: (token: string) => Promise<void>;
  continueAsGuest: () => Promise<GuestIdentity>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Status 0 means the server was not reached (no connection, timeout): not a verdict on the session. */
const isUnreachable = (error: unknown) => error instanceof AuthApiError && error.status === 0;

export interface AuthProviderProps { children: ReactNode }

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<SolvantaUser | null>(null);
  const [guestIdentity, setGuestIdentity] = useState<GuestIdentity | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('none');
  const [isLoading, setIsLoading] = useState(true);
  const operationId = useRef(0);

  const activateUser = useCallback(async (response: TokenResponse) => {
    await authStorage.saveTokens(response.access_token, response.refresh_token);
    await authStorage.saveProfile(response.user);
    await setStoredAuthMode('mongodb');
    setGuestIdentity(null);
    setUser(response.user);
    setAuthMode('mongodb');
  }, []);

  // Returns the confirmed profile, null when the server rejected the session, or the saved profile when the
  // server cannot be reached, so a signed-in user stays signed in offline.
  const restoreProfile = useCallback(async (): Promise<SolvantaUser | null> => {
    try {
      const access = await authStorage.getAccessToken();
      if (access) {
        try {
          const profile = await authApi.me(access);
          await authStorage.saveProfile(profile);
          return profile;
        } catch (error) {
          if (!(error instanceof AuthApiError) || error.status !== 401) throw error;
        }
      }
      const refresh = await authStorage.getRefreshToken();
      if (!refresh) return null;
      const renewed = await authApi.refresh(refresh);
      await authStorage.saveTokens(renewed.access_token, renewed.refresh_token);
      await authStorage.saveProfile(renewed.user);
      return renewed.user;
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      const saved = await authStorage.getProfile<SolvantaUser>();
      if (!saved) throw error;
      return saved;
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const restore = async () => {
      const id = operationId.current;
      try {
        const mode = await getStoredAuthMode();
        if (!mounted || operationId.current !== id) return;
        if (mode === 'guest') {
          const guest = await getOrCreateGuestIdentity();
          if (mounted && operationId.current === id) {
            setGuestIdentity(guest); setUser(null); setAuthMode('guest');
          }
          return;
        }
        if (mode === 'mongodb') {
          const restored = await restoreProfile();
          if (!mounted || operationId.current !== id) return;
          if (restored?.is_active) {
            setUser(restored); setGuestIdentity(null); setAuthMode('mongodb');
          } else {
            await authStorage.clearTokens(); await setStoredAuthMode('none');
          }
        } else {
          // Drop orphaned tokens without changing any local guest/application data.
          await authStorage.clearTokens();
        }
      } catch (error) {
        if (mounted && operationId.current === id) {
          // Unreachable with no saved profile: show signed out now, but keep the session for the next online launch.
          if (!isUnreachable(error)) { await authStorage.clearTokens(); await setStoredAuthMode('none'); }
          setUser(null); setGuestIdentity(null); setAuthMode('none');
        }
      } finally {
        if (mounted && operationId.current === id) setIsLoading(false);
      }
    };
    void restore();
    return () => { mounted = false; };
  }, [restoreProfile]);

  const signUpWithEmail = useCallback(async (fullName: string, email: string, password: string) => {
    try { return await authApi.register(fullName, email, password); }
    catch (error) { throw new Error(normalizeAuthError(error)); }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const id = ++operationId.current;
    try {
      const response = await authApi.login(email, password);
      if (operationId.current !== id) throw new Error('Sign-in was cancelled.');
      await activateUser(response);
      return response.user;
    } catch (error) { throw new Error(normalizeAuthError(error)); }
  }, [activateUser]);

  const signInWithGoogle = useCallback(async () => {
    const id = ++operationId.current;
    try {
      const result = await signInWithGoogleNative();
      if (result.cancelled) return { success: false, cancelled: true };
      if (result.error || !result.idToken) return { success: false, error: normalizeAuthError(result.error || 'Google sign-in failed.') };
      const response = await authApi.google(result.idToken);
      if (operationId.current !== id) return { success: false, cancelled: true };
      await activateUser(response);
      return { success: true };
    } catch (error) { return { success: false, error: normalizeAuthError(error) }; }
  }, [activateUser]);

  const sendVerificationEmail = useCallback(async () => {
    const access = await authStorage.getAccessToken();
    if (!access) throw new Error('Sign in to request a verification email.');
    try { await authApi.resendVerification(access); }
    catch (error) { throw new Error(normalizeAuthError(error)); }
  }, []);

  const reloadUser = useCallback(async () => {
    try { setUser(await restoreProfile()); }
    catch (error) { throw new Error(normalizeAuthError(error)); }
  }, [restoreProfile]);

  const sendPasswordReset = useCallback(async (email: string) => {
    try { await authApi.forgotPassword(email); }
    catch (error) { throw new Error(normalizeAuthError(error)); }
  }, []);

  const resetPassword = useCallback(async (token: string, password: string) => {
    try { await authApi.resetPassword(token, password); }
    catch (error) { throw new Error(normalizeAuthError(error)); }
  }, []);

  const verifyEmail = useCallback(async (token: string) => {
    try {
      await authApi.verifyEmail(token);
      if (authMode === 'mongodb') await reloadUser();
    } catch (error) { throw new Error(normalizeAuthError(error)); }
  }, [authMode, reloadUser]);

  const continueAsGuest = useCallback(async () => {
    if (!GUEST_MODE_ENABLED) throw new Error('Guest mode is only available in development builds. Sign in to continue.');
    const id = ++operationId.current;
    const guest = await getOrCreateGuestIdentity();
    await authStorage.clearTokens();
    await setStoredAuthMode('guest');
    if (operationId.current === id) {
      setGuestIdentity(guest); setUser(null); setAuthMode('guest');
    }
    return guest;
  }, []);

  const signOut = useCallback(async () => {
    const id = ++operationId.current;
    const previousMode = authMode;
    let access = previousMode === 'mongodb' ? await authStorage.getAccessToken() : null;
    if (previousMode === 'mongodb') {
      try {
        if (access) await authApi.logout(access);
      } catch {
        // If the access token expired, rotate once so the backend can revoke the session.
        try {
          const refresh = await authStorage.getRefreshToken();
          if (refresh) {
            const renewed = await authApi.refresh(refresh);
            access = renewed.access_token;
            await authApi.logout(access);
          }
        } catch { /* Local cleanup still proceeds when offline or revoked. */ }
      }
      await signOutGoogleNative();
    }
    await authStorage.clearTokens();
    await setStoredAuthMode('none');
    if (operationId.current === id) {
      setUser(null); setGuestIdentity(null); setAuthMode('none');
    }
  }, [authMode]);

  const value: AuthContextType = {
    user, guestIdentity, authMode, isLoading,
    isAuthenticated: authMode !== 'none', isGuest: authMode === 'guest',
    emailVerified: user?.email_verified ?? false,
    isGoogleAvailable: isGoogleSignInAvailable(),
    signUpWithEmail, signInWithEmail, signInWithGoogle, sendVerificationEmail,
    reloadUser, sendPasswordReset, resetPassword, verifyEmail, continueAsGuest, signOut,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
