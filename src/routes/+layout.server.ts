import { redirect } from '@sveltejs/kit';
import { canonicalOrigin, legacyDestination } from '../lib/shared/seo';
import type { LayoutServerLoad } from './$types';
import { getSnapshotPublicConfig } from '../lib/server/snapshotStore';

function readServerEnv(
  platform: App.Platform | undefined,
  keys: string[]
): string {
  const platEnv = platform?.env as Record<string, unknown> | undefined;
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;

  for (const key of keys) {
    const fromPlat = platEnv?.[key];
    if (typeof fromPlat === 'string' && fromPlat.trim()) return fromPlat.trim();

    const fromProc = procEnv?.[key];
    if (typeof fromProc === 'string' && fromProc.trim()) return fromProc.trim();
  }
  return '';
}

export const load: LayoutServerLoad = ({ platform, url }) => {
  const destination = legacyDestination(url);
  if (destination) redirect(308, destination);
  const siteOrigin = canonicalOrigin(url.origin, readServerEnv(platform, ['PUBLIC_SITE_URL']));
  const googleClientId = readServerEnv(platform, [
    'PUBLIC_GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_ID',
  ]);
  const adminEmail = readServerEnv(platform, ['PUBLIC_ADMIN_EMAIL', 'ADMIN_EMAIL']);
  const snapshotConfig = getSnapshotPublicConfig({
    ...(platform?.env ?? {}),
    DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
  });

  return {
    siteOrigin,
    googleClientId,
    adminEmail,
    snapshotConfig,
  };
};
