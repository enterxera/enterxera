interface GoogleTokenResponse {
  access_token?: string;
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

function getGoogleClientId(): string {
  const fromViteEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta.env as Record<string, string | undefined>)?.PUBLIC_GOOGLE_CLIENT_ID?.trim()
      : '';
  return fromViteEnv || '';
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

const STORAGE_USER_KEY = 'enterxera_google_auth_user_v1';
let tokenClient: GoogleTokenClient | null = null;
let stateListener: ((user: GoogleAuthUser | null) => void) | null = null;
let lastAccessToken: string | null = null;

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
  if (typeof window === 'undefined') return;

  if (window.google?.accounts?.id) {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (res) => {
        const payload = parseJwt(res.credential);
        const email = String(payload.email ?? '');
        const uid = String(payload.sub ?? email);
        if (!uid || !email) return;
        const user: GoogleAuthUser = {
          uid,
          email,
          displayName: String(payload.name ?? email.split('@')[0] ?? 'Anime Fan'),
          photoURL: String(payload.picture ?? ''),
        };
        cacheGoogleUser(user);
        stateListener?.(user);
      },
    });
  }

  if (window.google?.accounts?.oauth2 && !tokenClient) {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      callback: async (tokenResponse) => {
        if (tokenResponse.error || !tokenResponse.access_token) return;
        lastAccessToken = tokenResponse.access_token;
        try {
          const user = await fetchGoogleUserInfo(tokenResponse.access_token);
          cacheGoogleUser(user);
          stateListener?.(user);
        } catch (err) {
          console.error('Google OAuth userinfo error:', err);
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

  const clientId = getGoogleClientId();
  if (!clientId) {
    onStateChange(cached ?? null);
    return () => {};
  }

  let attempts = 0;
  const loadGoogleScript = () => {
    if (window.google?.accounts?.id || window.google?.accounts?.oauth2) {
      setupGoogleClients(clientId);
      onStateChange(getCachedGoogleUser());
    } else if (attempts < 25) {
      attempts += 1;
      setTimeout(loadGoogleScript, 250);
    }
  };

  loadGoogleScript();

  return () => {
    stateListener = null;
  };
}

export function triggerGoogleSignInPrompt(): void {
  const clientId = getGoogleClientId();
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
    tokenClient.requestAccessToken({ prompt: 'select_account' });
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
