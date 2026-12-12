import { handleApiRequest, type ApiEnv } from '../../../lib/server/apiRouter';
import type { RequestHandler } from './$types';

function pickEnv(platform: App.Platform | undefined, key: keyof ApiEnv): string | undefined {
  const fromPlatform = platform?.env?.[key];
  if (typeof fromPlatform === 'string' && fromPlatform.trim()) return fromPlatform.trim();

  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const fromProc = procEnv?.[key];
  if (typeof fromProc === 'string' && fromProc.trim()) return fromProc.trim();

  return undefined;
}

function resolveRuntimeEnv(platform: App.Platform | undefined): ApiEnv {
  const platEnv = platform?.env as Record<string, unknown> | undefined;
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const googleClientId =
    pickEnv(platform, 'PUBLIC_GOOGLE_CLIENT_ID') ||
    (typeof platEnv?.GOOGLE_CLIENT_ID === 'string' && platEnv.GOOGLE_CLIENT_ID.trim()) ||
    procEnv?.GOOGLE_CLIENT_ID?.trim() ||
    undefined;

  return {
    ANIMESCHEDULE_API_TOKEN: pickEnv(platform, 'ANIMESCHEDULE_API_TOKEN'),
    MAL_CLIENT_ID: pickEnv(platform, 'MAL_CLIENT_ID'),
    PUBLIC_ADMIN_EMAIL: pickEnv(platform, 'PUBLIC_ADMIN_EMAIL'),
    PUBLIC_GOOGLE_CLIENT_ID: googleClientId,
    TMDB_API_KEY: pickEnv(platform, 'TMDB_API_KEY'),
    TMDB_READ_ACCESS_TOKEN: pickEnv(platform, 'TMDB_READ_ACCESS_TOKEN'),
    RESEND_API_KEY: pickEnv(platform, 'RESEND_API_KEY'),
    LEGAL_EMAIL_FROM: pickEnv(platform, 'LEGAL_EMAIL_FROM'),
    PUBLIC_SITE_URL: pickEnv(platform, 'PUBLIC_SITE_URL'),
    GITHUB_DATA_REPO: pickEnv(platform, 'GITHUB_DATA_REPO'),
    GITHUB_DATA_BRANCH: pickEnv(platform, 'GITHUB_DATA_BRANCH'),
    GITHUB_DATA_TOKEN: pickEnv(platform, 'GITHUB_DATA_TOKEN'),
    GITHUB_DATA_PATH_PREFIX: pickEnv(platform, 'GITHUB_DATA_PATH_PREFIX'),
    PUBLIC_GITHUB_DATA_REPO: pickEnv(platform, 'PUBLIC_GITHUB_DATA_REPO'),
    PUBLIC_GITHUB_DATA_BRANCH: pickEnv(platform, 'PUBLIC_GITHUB_DATA_BRANCH'),
    PUBLIC_GITHUB_DATA_PATH_PREFIX: pickEnv(platform, 'PUBLIC_GITHUB_DATA_PATH_PREFIX'),
    PUBLIC_GITHUB_DATA_URL: pickEnv(platform, 'PUBLIC_GITHUB_DATA_URL'),
    DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
    MEDIA_BUCKET: platform?.env?.MEDIA_BUCKET,
  };
}

function resolveWaitUntil(
  platform: App.Platform | undefined
): ((promise: Promise<unknown>) => void) | undefined {
  const ctx = platform?.ctx;
  if (ctx && typeof ctx.waitUntil === 'function') {
    return (promise: Promise<unknown>) => {
      ctx.waitUntil(promise);
    };
  }
  return undefined;
}

async function safeHandle(event: Parameters<RequestHandler>[0]): Promise<Response> {
  const platform = (event as { platform?: App.Platform }).platform;
  try {
    return await handleApiRequest(
      event.request,
      resolveRuntimeEnv(platform),
      resolveWaitUntil(platform)
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unexpected API error',
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }
}

export const GET: RequestHandler = safeHandle;
export const POST: RequestHandler = safeHandle;
export const PUT: RequestHandler = safeHandle;
export const DELETE: RequestHandler = safeHandle;
export const OPTIONS: RequestHandler = safeHandle;
