import type { Cookies } from '@sveltejs/kit';

export const ADMIN_COOKIE_NAME = 'enterxera_admin_session';
const SESSION_TTL_SEC = 60 * 60 * 24; // 24 hours

export interface AdminEnvLike {
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  [key: string]: unknown;
}

function readEnv(env: AdminEnvLike | undefined, key: string): string {
  const fromPlatform = env?.[key];
  if (typeof fromPlatform === 'string' && fromPlatform.trim()) {
    return fromPlatform.trim();
  }
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const fromProc = procEnv?.[key];
  return typeof fromProc === 'string' && fromProc.trim() ? fromProc.trim() : '';
}

export function getAdminCredentials(env?: AdminEnvLike): {
  configured: boolean;
  username: string;
  password: string;
  secret: string;
} {
  const username = readEnv(env, 'ADMIN_USERNAME');
  const password = readEnv(env, 'ADMIN_PASSWORD');
  const explicitSecret = readEnv(env, 'ADMIN_SESSION_SECRET');
  const secret = explicitSecret || (username && password ? `enterxera:${username}:${password}` : '');
  return {
    configured: Boolean(username && password),
    username,
    password,
    secret,
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createAdminSessionToken(username: string, secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = `${username}|${exp}`;
  const sig = await hmacSha256Hex(secret, payload);
  return `${payload}|${sig}`;
}

export async function verifyAdminSession(
  cookies: Cookies,
  env?: AdminEnvLike
): Promise<{ authenticated: boolean; username: string | null; configured: boolean }> {
  const creds = getAdminCredentials(env);
  if (!creds.configured) {
    return { authenticated: false, username: null, configured: false };
  }

  const raw = cookies.get(ADMIN_COOKIE_NAME);
  if (!raw) {
    return { authenticated: false, username: null, configured: true };
  }

  const parts = raw.split('|');
  if (parts.length !== 3) {
    return { authenticated: false, username: null, configured: true };
  }

  const [user, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!user || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return { authenticated: false, username: null, configured: true };
  }

  if (!constantTimeEqual(user, creds.username)) {
    return { authenticated: false, username: null, configured: true };
  }

  const expectedSig = await hmacSha256Hex(creds.secret, `${user}|${expStr}`);
  if (!constantTimeEqual(sig, expectedSig)) {
    return { authenticated: false, username: null, configured: true };
  }

  return { authenticated: true, username: user, configured: true };
}

export function verifyLoginInput(
  usernameInput: string,
  passwordInput: string,
  env?: AdminEnvLike
): { ok: boolean; configured: boolean; secret: string; username: string } {
  const creds = getAdminCredentials(env);
  if (!creds.configured) {
    return { ok: false, configured: false, secret: '', username: '' };
  }
  const userOk = constantTimeEqual(usernameInput.trim(), creds.username);
  const passOk = constantTimeEqual(passwordInput, creds.password);
  return {
    ok: userOk && passOk,
    configured: true,
    secret: creds.secret,
    username: creds.username,
  };
}
