import { handleApiRequest, type ApiEnv } from '../../../lib/server/apiRouter';
import type { RequestHandler } from './$types';

function resolveRuntimeEnv(platform: App.Platform | undefined): ApiEnv {
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  return {
    ANIMESCHEDULE_API_TOKEN:
      platform?.env?.ANIMESCHEDULE_API_TOKEN ?? procEnv?.ANIMESCHEDULE_API_TOKEN,
    TMDB_API_KEY: platform?.env?.TMDB_API_KEY ?? procEnv?.TMDB_API_KEY,
    TMDB_READ_ACCESS_TOKEN:
      platform?.env?.TMDB_READ_ACCESS_TOKEN ?? procEnv?.TMDB_READ_ACCESS_TOKEN,
    NYAA_APPS_SCRIPT_URL: platform?.env?.NYAA_APPS_SCRIPT_URL ?? procEnv?.NYAA_APPS_SCRIPT_URL,
    PUBLIC_SITE_URL: platform?.env?.PUBLIC_SITE_URL ?? procEnv?.PUBLIC_SITE_URL,
  };
}

export const GET: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(event.request, resolveRuntimeEnv(platform));
};

export const POST: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(event.request, resolveRuntimeEnv(platform));
};

export const OPTIONS: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  return handleApiRequest(event.request, resolveRuntimeEnv(platform));
};
