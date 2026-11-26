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
  return {
    ANIMESCHEDULE_API_TOKEN: pickEnv(platform, 'ANIMESCHEDULE_API_TOKEN'),
    MAL_CLIENT_ID: pickEnv(platform, 'MAL_CLIENT_ID'),
    TMDB_API_KEY: pickEnv(platform, 'TMDB_API_KEY'),
    TMDB_READ_ACCESS_TOKEN: pickEnv(platform, 'TMDB_READ_ACCESS_TOKEN'),
    NYAA_APPS_SCRIPT_URL: pickEnv(platform, 'NYAA_APPS_SCRIPT_URL'),
    PUBLIC_SITE_URL: pickEnv(platform, 'PUBLIC_SITE_URL'),
  };
}

function resolveWaitUntil(
  platform: App.Platform | undefined
): ((promise: Promise<unknown>) => void) | undefined {
  return (promise: Promise<unknown>) => {
    const ctx = platform?.ctx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(promise);
    }
  };
}

async function safeHandleApi(event: Parameters<RequestHandler>[0]): Promise<Response> {
  try {
    const platform = (event as { platform?: App.Platform }).platform;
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

export const GET: RequestHandler = async (event) => safeHandleApi(event);

export const POST: RequestHandler = async (event) => safeHandleApi(event);

export const OPTIONS: RequestHandler = async (event) => safeHandleApi(event);
