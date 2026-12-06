import Constants from 'expo-constants';

export interface SolvantaUser {
  id: string;
  email: string;
  full_name: string;
  role: 'admin' | 'engineer' | 'customer' | 'technician' | string;
  organization_id: string | null;
  is_active: boolean;
  is_superuser: boolean;
  email_verified: boolean;
  provider: 'password' | 'google' | string;
  created_at: string;
  updated_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
  user: SolvantaUser;
}

export interface RegisterResponse extends SolvantaUser {
  verification_email_sent: boolean;
}

/** How long a background account check (launch, token refresh, sign-out) may take before the app treats the server as unreachable. */
export const AUTH_REQUEST_TIMEOUT_MS = 10_000;
/** Actions the user waits on (sign in, register, email links) get longer: a sleeping free-tier server takes up to a minute to wake. */
export const AUTH_ACTION_TIMEOUT_MS = 60_000;
export const SERVER_NOT_CONFIGURED = 'This build has no Solvanta server address. Set EXPO_PUBLIC_API_BASE_URL when building the app.';

/** Server origin, or null for a release build without EXPO_PUBLIC_API_BASE_URL (it would only reach the phone itself). */
export function apiBase(isDev: boolean = typeof __DEV__ === 'undefined' || __DEV__): string | null {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '').replace(/\/api\/v1$/, '');
  if (!isDev) return null;
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return `http://${window.location.hostname}:8000`;
  }
  const hostUri = Constants.expoConfig?.hostUri;
  const hostname = hostUri?.split(':')[0];
  return hostname ? `http://${hostname}:8000` : 'http://127.0.0.1:8000';
}

export class AuthApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'AuthApiError';
  }
}

async function request<T>(path: string, options: RequestInit = {}, accessToken?: string, timeoutMs = AUTH_REQUEST_TIMEOUT_MS): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body instanceof URLSearchParams) headers.set('Content-Type', 'application/x-www-form-urlencoded');
  else if (options.body) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const base = apiBase();
  if (!base) throw new AuthApiError(0, SERVER_NOT_CONFIGURED);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1/auth${path}`, { ...options, headers, signal: controller.signal });
  } catch {
    throw new AuthApiError(0, 'Unable to reach Solvanta. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.detail === 'string' ? payload.detail : 'Authentication request failed.';
    throw new AuthApiError(response.status, detail);
  }
  return payload as T;
}

export const authApi = {
  register(fullName: string, email: string, password: string) {
    return request<RegisterResponse>('/register', {
      method: 'POST',
      body: JSON.stringify({ full_name: fullName, email: email.trim().toLowerCase(), password }),
    }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
  login(email: string, password: string) {
    const form = new URLSearchParams({ username: email.trim().toLowerCase(), password });
    return request<TokenResponse>('/login', { method: 'POST', body: form }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
  google(idToken: string) {
    return request<TokenResponse>('/google', { method: 'POST', body: JSON.stringify({ id_token: idToken }) }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
  me(accessToken: string) {
    return request<SolvantaUser>('/me', {}, accessToken);
  },
  refresh(refreshToken: string) {
    return request<TokenResponse>('/refresh', { method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }) });
  },
  logout(accessToken: string) {
    return request<{ message: string }>('/logout', { method: 'POST' }, accessToken);
  },
  resendVerification(accessToken: string) {
    return request<{ message: string }>('/verification-email', { method: 'POST' }, accessToken, AUTH_ACTION_TIMEOUT_MS);
  },
  forgotPassword(email: string) {
    return request<{ message: string }>('/forgot-password', {
      method: 'POST', body: JSON.stringify({ email: email.trim().toLowerCase() }),
    }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
  verifyEmail(token: string) {
    return request<{ message: string; email_verified: boolean }>('/verify-email', {
      method: 'POST', body: JSON.stringify({ token }),
    }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
  resetPassword(token: string, newPassword: string) {
    return request<{ message: string }>('/reset-password', {
      method: 'POST', body: JSON.stringify({ token, new_password: newPassword }),
    }, undefined, AUTH_ACTION_TIMEOUT_MS);
  },
};

