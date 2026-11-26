export const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'masterdushangana@gmail.com',
  'clixarenaofficial@gmail.com',
]);

export interface VerifiedGoogleUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  photoURL: string;
  isAdmin: boolean;
}

interface GoogleJwk extends JsonWebKey {
  kid: string;
  alg?: string;
  use?: string;
}

export interface GoogleTokenVerifyEnv {
  PUBLIC_GOOGLE_CLIENT_ID?: string;
  PUBLIC_ADMIN_EMAIL?: string;
}

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

let cachedJwks: { keys: Map<string, CryptoKey>; expiresAt: number } | null = null;

function isAdminEmail(email: string, env?: GoogleTokenVerifyEnv): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (BOOTSTRAPPED_ADMIN_EMAILS.has(normalized)) return true;
  const customAdmin = env?.PUBLIC_ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(customAdmin && normalized === customAdmin);
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function getGoogleSigningKeys(forceRefresh = false): Promise<Map<string, CryptoKey>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google OAuth public keys (HTTP ${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(300, Number(maxAgeMatch[1])) : 3600;

  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const map = new Map<string, CryptoKey>();

  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      map.set(jwk.kid, cryptoKey);
    } catch {
      // Skip unparseable key
    }
  }

  if (map.size === 0) {
    throw new Error('No valid Google RSA signing keys returned');
  }

  cachedJwks = { keys: map, expiresAt: now + ttlSec * 1000 };
  return map;
}

async function verifyGoogleIdToken(
  token: string,
  env?: GoogleTokenVerifyEnv
): Promise<VerifiedGoogleUser | null> {
  const segments = token.split('.');
  if (segments.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = segments;

  try {
    const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) return null;

    let keys = await getGoogleSigningKeys(false);
    let key = keys.get(header.kid);
    if (!key) {
      keys = await getGoogleSigningKeys(true);
      key = keys.get(header.kid);
    }
    if (!key) return null;

    const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureBytes = base64UrlToUint8Array(sigB64);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      signatureBytes.buffer as ArrayBuffer,
      signedBytes
    );
    if (!valid) return null;

    const claims = decodeJwtPart<{
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    }>(payloadB64);

    const expectedClientId = env?.PUBLIC_GOOGLE_CLIENT_ID?.trim();
    if (expectedClientId && claims.aud !== expectedClientId) return null;
    if (!claims.iss || !GOOGLE_ISSUERS.has(claims.iss)) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims.sub || !/^[a-zA-Z0-9_-]{1,128}$/.test(claims.sub)) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return null;
    if (typeof claims.iat !== 'number' || claims.iat > nowSec + 300) return null;

    const email = String(claims.email ?? '').trim();
    const emailVerified = claims.email_verified === true;
    const isAdmin = emailVerified && isAdminEmail(email, env);

    return {
      uid: claims.sub,
      email,
      emailVerified,
      displayName: String(claims.name ?? email.split('@')[0] ?? 'Member').slice(0, 80),
      photoURL: String(claims.picture ?? '').slice(0, 600),
      isAdmin,
    };
  } catch {
    return null;
  }
}

async function verifyGoogleAccessToken(
  accessToken: string,
  env?: GoogleTokenVerifyEnv
): Promise<VerifiedGoogleUser | null> {
  try {
    const infoRes = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!infoRes.ok) return null;

    const info = (await infoRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      expires_in?: string | number;
    };

    const expectedClientId = env?.PUBLIC_GOOGLE_CLIENT_ID?.trim();
    if (expectedClientId && info.aud && info.aud !== expectedClientId) return null;
    if (Number(info.expires_in ?? 0) <= 0) return null;

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!userRes.ok) return null;

    const profile = (await userRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    const uid = String(profile.sub ?? info.sub ?? '').trim();
    const email = String(profile.email ?? info.email ?? '').trim();
    if (!uid || !email) return null;

    const emailVerified =
      profile.email_verified === true ||
      info.email_verified === true ||
      info.email_verified === 'true';

    return {
      uid,
      email,
      emailVerified,
      displayName: String(profile.name ?? email.split('@')[0] ?? 'Member').slice(0, 80),
      photoURL: String(profile.picture ?? '').slice(0, 600),
      isAdmin: emailVerified && isAdminEmail(email, env),
    };
  } catch {
    return null;
  }
}

export async function verifyGoogleBearerToken(
  request: Request,
  env?: GoogleTokenVerifyEnv
): Promise<VerifiedGoogleUser | null> {
  const authHeader = request.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const token = match[1].trim();
  if (!token) return null;

  if (token.split('.').length === 3) {
    return verifyGoogleIdToken(token, env);
  }
  return verifyGoogleAccessToken(token, env);
}
