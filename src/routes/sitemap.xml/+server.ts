import { buildSitemapXml, type ApiEnv } from '../../lib/server/apiRouter';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const runtimeEnv: ApiEnv = {
    PUBLIC_SITE_URL: platform?.env?.PUBLIC_SITE_URL ?? procEnv?.PUBLIC_SITE_URL,
  };
  return new Response(buildSitemapXml(event.url.origin, runtimeEnv), {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
