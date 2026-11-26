import firebaseConfig from '../../../firebase-applet-config.json';

export const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'masterdushangana@gmail.com',
  'clixarenaofficial@gmail.com',
]);

export interface VerifiedFirebaseUser {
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

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks: { keys: Map<string, CryptoKey>; expiresAt: number } | null = null;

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

async function getFirebaseSigningKeys(forceRefresh = false): Promise<Map<string, CryptoKey>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public keys (HTTP ${res.status})`);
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
    throw new Error('No valid Firebase RSA signing keys returned');
  }

  cachedJwks = { keys: map, expiresAt: now + ttlSec * 1000 };
  return map;
}

export async function verifyFirebaseBearerToken(
  request: Request
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = request.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const token = match[1].trim();
  const segments = token.split('.');
  if (segments.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = segments;

  try {
    const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) return null;

    let keys = await getFirebaseSigningKeys(false);
    let key = keys.get(header.kid);
    if (!key) {
      keys = await getFirebaseSigningKeys(true);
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
      auth_time?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    }>(payloadB64);

    const projectId = firebaseConfig.projectId;
    const nowSec = Math.floor(Date.now() / 1000);

    if (claims.aud !== projectId) return null;
    if (claims.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!claims.sub || !/^[a-zA-Z0-9_-]{1,128}$/.test(claims.sub)) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return null;
    if (typeof claims.iat !== 'number' || claims.iat > nowSec + 300) return null;

    const email = String(claims.email ?? '').trim();
    const emailVerified = claims.email_verified === true;
    const isAdmin =
      emailVerified && BOOTSTRAPPED_ADMIN_EMAILS.has(email.toLowerCase());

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
