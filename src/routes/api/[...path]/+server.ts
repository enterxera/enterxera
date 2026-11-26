import { env as workerEnv, waitUntil as workerWaitUntil } from 'cloudflare:workers';
import { handleApiRequest, type ApiEnv } from '../../../lib/server/apiRouter';
import type { RequestHandler } from './$types';

function pickEnv(platform: App.Platform | undefined, key: keyof ApiEnv): string | undefined {
  try {
    const fromWorker = workerEnv?.[key];
    if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  } catch {
    // Ignore outside request/worker runtime context
  }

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
    TMDB_API_KEY: pickEnv(platform, 'TMDB_API_KEY'),
    TMDB_READ_ACCESS_TOKEN: pickEnv(platform, 'TMDB_READ_ACCESS_TOKEN'),
    NYAA_APPS_SCRIPT_URL: pickEnv(platform, 'NYAA_APPS_SCRIPT_URL'),
    PUBLIC_SITE_URL: pickEnv(platform, 'PUBLIC_SITE_URL'),
    SG_YOUTUBE_PROXY_URL: pickEnv(platform, 'SG_YOUTUBE_PROXY_URL'),
  };
}

function resolveWaitUntil(
  platform: App.Platform | undefined
): ((promise: Promise<unknown>) => void) | undefined {
  return (promise: Promise<unknown>) => {
    try {
      workerWaitUntil(promise);
      return;
    } catch {
      // Fallback to platform.ctx if available
    }
    const ctx = platform?.ctx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(promise);
    }
  };
}

function resolveCf(
  request: Request,
  platform: App.Platform | undefined
): App.Platform['cf'] | undefined {
  const reqCf = (request as Request & { cf?: App.Platform['cf'] }).cf;
  return reqCf ?? platform?.cf;
}

export const GET: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(
    event.request,
    resolveRuntimeEnv(platform),
    resolveWaitUntil(platform),
    resolveCf(event.request, platform)
  );
};

export const POST: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(
    event.request,
    resolveRuntimeEnv(platform),
    resolveWaitUntil(platform),
    resolveCf(event.request, platform)
  );
};

export const OPTIONS: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(
    event.request,
    resolveRuntimeEnv(platform),
    resolveWaitUntil(platform),
    resolveCf(event.request, platform)
  );
};
