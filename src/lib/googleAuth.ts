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

export function initGoogleAuthService(
  onStateChange: (user: GoogleAuthUser | null) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const clientId =
    (typeof import.meta !== 'undefined' && (import.meta.env as Record<string, string>)?.PUBLIC_GOOGLE_CLIENT_ID) ||
    '';

  if (!clientId) {
    console.warn('PUBLIC_GOOGLE_CLIENT_ID is not configured. Google Sign-In requires a Google Cloud Console Client ID.');
    return () => {};
  }

  const cached = getCachedGoogleUser();
  if (cached) {
    onStateChange(cached);
  }

  const loadGoogleScript = () => {
    if (window.google?.accounts?.id) {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (res) => {
          const payload = parseJwt(res.credential);
          const email = String(payload.email ?? '');
          const uid = String(payload.sub ?? email);
          const displayName = String(payload.name ?? email.split('@')[0] ?? 'Anime Fan');
          const photoURL = String(payload.picture ?? '');
          const user: GoogleAuthUser = { uid, email, displayName, photoURL };
          cacheGoogleUser(user);
          onStateChange(user);
        },
      });
    } else {
      setTimeout(loadGoogleScript, 350);
    }
  };

  loadGoogleScript();

  return () => {};
}

export function triggerGoogleSignInPrompt(): void {
  if (typeof window !== 'undefined' && window.google?.accounts?.id) {
    window.google.accounts.id.prompt();
  } else {
    console.warn('Google Identity Services script not yet loaded or client ID not configured.');
  }
}

export function signOutGoogleUser(): void {
  cacheGoogleUser(null);
  if (typeof window !== 'undefined' && window.google?.accounts?.id) {
    try {
      window.google.accounts.id.disableAutoSelect?.();
    } catch {
      // Ignore
    }
  }
}
