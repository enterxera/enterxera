interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }) => void;
          prompt: () => void;
          renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
          disableAutoSelect?: () => void;
        };
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export interface GoogleAuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}

const STORAGE_USER_KEY = 'enterxera_google_auth_user_v1';

let runtimeClientId = '';
let configuredClientId = '';
let idInitializedClientId = '';
let tokenClient: GoogleTokenClient | null = null;
let stateListener: ((user: GoogleAuthUser | null) => void) | null = null;
const tokenListeners = new Set<(token: string) => void>();

// Bearer token is held exclusively in JS memory (never localStorage/sessionStorage)
let lastAccessToken: string | null = null;
let lastBearerToken: string | null = null;
let lastBearerExpiresAt = 0;
let inflightConfigFetch: Promise<string> | null = null;

let pendingTokenRequest: {
  resolve: (token: string | null) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
} | null = null;

function notifyTokenListeners(token: string) {
  for (const listener of tokenListeners) {
    try {
      listener(token);
    } catch {
      // Ignore listener errors
    }
  }
}

export function subscribeGoogleToken(listener: (token: string) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getGoogleAuthToken(): string | null {
  if (!lastBearerToken) return null;
  if (Date.now() >= lastBearerExpiresAt - 30_000) return null;
  return lastBearerToken;
}

function setInMemoryBearerToken(token: string, ttlSeconds: number, isOAuthAccessToken: boolean) {
  const safeTtl = Number.isFinite(ttlSeconds) && ttlSeconds > 60 ? ttlSeconds : 3300;
  lastBearerToken = token;
  lastBearerExpiresAt = Date.now() + safeTtl * 1000;
  if (isOAuthAccessToken) {
    lastAccessToken = token;
  }
  notifyTokenListeners(token);
}

function clearPendingTokenRequest() {
  if (pendingTokenRequest) {
    clearTimeout(pendingTokenRequest.timeoutId);
    pendingTokenRequest = null;
  }
}

function getSyncGoogleClientId(): string {
  if (runtimeClientId) return runtimeClientId;

  const fromViteEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta.env as Record<string, string | undefined>)?.PUBLIC_GOOGLE_CLIENT_ID?.trim()
      : '';
  return fromViteEnv || '';
}

export function setRuntimeGoogleClientId(clientId: string | null | undefined): void {
  const clean = (clientId ?? '').trim();
  if (!clean) return;
  if (runtimeClientId === clean && configuredClientId === clean) return;
  runtimeClientId = clean;
  if (typeof window !== 'undefined' && (window.google?.accounts?.id || window.google?.accounts?.oauth2)) {
    setupGoogleClients(clean);
  }
}

async function resolveGoogleClientId(): Promise<string> {
  const syncId = getSyncGoogleClientId();
  if (syncId) return syncId;
  if (typeof window === 'undefined') return '';

  if (!inflightConfigFetch) {
    inflightConfigFetch = fetch('/api/auth/config', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return '';
        const data = (await res.json()) as { googleClientId?: string };
        const clean = (data.googleClientId ?? '').trim();
        if (clean) {
          runtimeClientId = clean;
        }
        return clean;
      })
      .catch(() => '')
      .finally(() => {
        inflightConfigFetch = null;
      });
  }

  return inflightConfigFetch;
}

function parseJwt(token: string): Record<string, unknown> {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return {};
  }
}

export function getCachedGoogleUser(): GoogleAuthUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_USER_KEY);
    return raw ? (JSON.parse(raw) as GoogleAuthUser) : null;
  } catch {
    return null;
  }
}

export function cacheGoogleUser(user: GoogleAuthUser | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (user) {
      localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_USER_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function fetchGoogleUserInfo(accessToken: string): Promise<GoogleAuthUser> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error('Failed to verify Google user profile.');
  }
  const profile = (await res.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };
  const email = String(profile.email ?? '');
  const uid = String(profile.sub ?? email);
  if (!uid || !email) {
    throw new Error('Google profile did not return a verified email.');
  }
  return {
    uid,
    email,
    displayName: String(profile.name ?? email.split('@')[0] ?? 'Anime Fan'),
    photoURL: String(profile.picture ?? ''),
  };
}

function setupGoogleClients(clientId: string) {
  if (typeof window === 'undefined' || !clientId) return;

  if (configuredClientId !== clientId) {
    tokenClient = null;
    configuredClientId = clientId;
  }

  if (window.google?.accounts?.id && idInitializedClientId !== clientId) {
    idInitializedClientId = clientId;
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (res) => {
        const payload = parseJwt(res.credential);
        const email = String(payload.email ?? '');
        const uid = String(payload.sub ?? email);
        if (!uid || !email) return;
        const expSec = typeof payload.exp === 'number' ? payload.exp : 0;
        const ttlSec = expSec > 0 ? Math.max(60, expSec - Math.floor(Date.now() / 1000)) : 3300;
        const user: GoogleAuthUser = {
          uid,
          email,
          displayName: String(payload.name ?? email.split('@')[0] ?? 'Anime Fan'),
          photoURL: String(payload.picture ?? ''),
        };
        cacheGoogleUser(user);
        setInMemoryBearerToken(res.credential, ttlSec, false);
        stateListener?.(user);
        if (pendingTokenRequest) {
          const resolver = pendingTokenRequest.resolve;
          clearPendingTokenRequest();
          resolver(res.credential);
        }
      },
    });
  }

  if (window.google?.accounts?.oauth2 && !tokenClient) {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      callback: async (tokenResponse) => {
        if (tokenResponse.error || !tokenResponse.access_token) {
          if (pendingTokenRequest) {
            const rejecter = pendingTokenRequest.reject;
            clearPendingTokenRequest();
            rejecter(
              new Error(tokenResponse.error_description || tokenResponse.error || 'Sign-in cancelled.')
            );
          }
          return;
        }
        const token = tokenResponse.access_token;
        const ttlSec = Number(tokenResponse.expires_in ?? 3500);
        try {
          const user = await fetchGoogleUserInfo(token);
          cacheGoogleUser(user);
          setInMemoryBearerToken(token, ttlSec, true);
          stateListener?.(user);
          if (pendingTokenRequest) {
            const resolver = pendingTokenRequest.resolve;
            clearPendingTokenRequest();
            resolver(token);
          }
        } catch (err) {
          if (pendingTokenRequest) {
            const rejecter = pendingTokenRequest.reject;
            clearPendingTokenRequest();
            rejecter(err instanceof Error ? err : new Error('Unable to verify Google profile.'));
          }
        }
      },
      error_callback: (err) => {
        if (pendingTokenRequest) {
          const rejecter = pendingTokenRequest.reject;
          clearPendingTokenRequest();
          rejecter(new Error(err?.message || 'Google sign-in popup was closed or blocked.'));
        }
      },
    });
  }
}

export function initGoogleAuthService(
  onStateChange: (user: GoogleAuthUser | null) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  stateListener = onStateChange;

  const cached = getCachedGoogleUser();
  if (cached) {
    onStateChange(cached);
  }

  let attempts = 0;
  const initWhenReady = async () => {
    const clientId = await resolveGoogleClientId();
    if (!clientId) {
      onStateChange(getCachedGoogleUser());
      return;
    }

    const waitForGsi = () => {
      if (window.google?.accounts?.id || window.google?.accounts?.oauth2) {
        setupGoogleClients(clientId);
        onStateChange(getCachedGoogleUser());
      } else if (attempts < 25) {
        attempts += 1;
        setTimeout(waitForGsi, 250);
      } else {
        onStateChange(getCachedGoogleUser());
      }
    };
    waitForGsi();
  };

  void initWhenReady();

  return () => {
    stateListener = null;
  };
}

export async function ensureGoogleAuthToken(interactive = false): Promise<string | null> {
  const existing = getGoogleAuthToken();
  if (existing) return existing;
  if (typeof window === 'undefined') return null;

  const clientId = await resolveGoogleClientId();
  if (!clientId || !window.google?.accounts) {
    if (interactive) {
      throw new Error('Google Sign-In is not configured or still loading.');
    }
    return null;
  }

  setupGoogleClients(clientId);
  if (!tokenClient) {
    if (interactive && window.google.accounts.id) {
      window.google.accounts.id.prompt();
    }
    return null;
  }

  clearPendingTokenRequest();

  return new Promise<string | null>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      clearPendingTokenRequest();
      if (interactive) {
        reject(new Error('Google verification timed out. Please try again.'));
      } else {
        resolve(null);
      }
    }, interactive ? 90_000 : 8_000);

    pendingTokenRequest = {
      resolve,
      reject: (err) => {
        if (interactive) reject(err);
        else resolve(null);
      },
      timeoutId,
    };

    tokenClient!.requestAccessToken({
      prompt: interactive ? 'select_account' : '',
    });
  });
}

export async function triggerGoogleSignInPrompt(): Promise<void> {
  const clientId = await resolveGoogleClientId();
  if (!clientId) {
    throw new Error(
      'Google Cloud Console Client ID (PUBLIC_GOOGLE_CLIENT_ID) is not configured yet.'
    );
  }

  if (typeof window === 'undefined' || !window.google?.accounts) {
    throw new Error('Google Identity Services script is still loading. Please try again.');
  }

  setupGoogleClients(clientId);

  if (tokenClient) {
    await ensureGoogleAuthToken(true);
    return;
  }

  if (window.google.accounts.id) {
    window.google.accounts.id.prompt();
    return;
  }

  throw new Error('Google OAuth client could not be initialized.');
}

export function signOutGoogleUser(): void {
  cacheGoogleUser(null);
  clearPendingTokenRequest();
  lastBearerToken = null;
  lastBearerExpiresAt = 0;
  if (typeof window !== 'undefined' && window.google?.accounts) {
    try {
      if (lastAccessToken && window.google.accounts.oauth2?.revoke) {
        window.google.accounts.oauth2.revoke(lastAccessToken);
      }
      lastAccessToken = null;
      window.google.accounts.id?.disableAutoSelect?.();
    } catch {
      // Ignore
    }
  }
}
