import { buildSitemapXml, type ApiEnv } from '../../lib/server/apiRouter';
import { listFrameVMaxReviewedMalIds } from '../../lib/server/framevmaxReviews';
import { listCatalogMalIds } from '../../lib/server/storage';
import type { RequestHandler } from './$types';

const FEATURED_FALLBACK_IDS = [
  52991, // Frieren: Beyond Journey's End
  52299, // Solo Leveling
  57334, // DAN DA DAN
  5114,  // Fullmetal Alchemist: Brotherhood
  9253,  // Steins;Gate
  11061, // Hunter x Hunter (2011)
  16498, // Attack on Titan
  21,    // One Piece
  38000, // Demon Slayer
  40748, // Jujutsu Kaisen
  30276, // One-Punch Man
  28851, // A Silent Voice
];

interface ClixSitemapShape {
  n?: Record<string, [number, string, string, string, string, number, number, number, number, string]>;
}

async function loadTopClixMalIds(eventFetch: typeof fetch, limit = 400): Promise<number[]> {
  let rawData: ClixSitemapShape | null = null;

  const isNode = Boolean((globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node);
  if (isNode) {
    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const filePath = path.resolve(process.cwd(), 'static/data/clix-index.json');
      const raw = await fs.readFile(filePath, 'utf-8');
      rawData = JSON.parse(raw) as ClixSitemapShape;
    } catch {
      rawData = null;
    }
  }

  if (!rawData) {
    try {
      const res = await eventFetch('/data/clix-index.json', {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        rawData = (await res.json()) as ClixSitemapShape;
      }
    } catch {
      rawData = null;
    }
  }

  if (!rawData?.n) return [];

  const scored: Array<{ id: number; score: number }> = [];
  for (const [malKey, tuple] of Object.entries(rawData.n)) {
    const id = Math.trunc(Number(malKey));
    if (!Number.isInteger(id) || id <= 0 || !Array.isArray(tuple)) continue;
    const score = typeof tuple[8] === 'number' && Number.isFinite(tuple[8]) ? tuple[8] : 0;
    const format = String(tuple[3] ?? '').toUpperCase();
    if (format === 'MUSIC' || format === 'PV' || format === 'CM') continue;
    scored.push({ id, score });
  }

  scored.sort((a, b) => b.score - a.score || a.id - b.id);
  return scored.slice(0, limit).map((item) => item.id);
}

export const GET: RequestHandler = async (event) => {
  const platform = (event as { platform?: App.Platform }).platform;
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const runtimeEnv: ApiEnv = {
    PUBLIC_SITE_URL: platform?.env?.PUBLIC_SITE_URL ?? procEnv?.PUBLIC_SITE_URL,
    DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
  };

  const [reviewedIds, catalogIds, clixIds] = await Promise.all([
    listFrameVMaxReviewedMalIds().catch(()=>[]),
    listCatalogMalIds(runtimeEnv, 300).catch(()=>[]),
    loadTopClixMalIds(event.fetch, 1500).catch(()=>[]),
  ]);

  const animeIds = [...reviewedIds, ...catalogIds, ...FEATURED_FALLBACK_IDS, ...clixIds];

  return new Response(buildSitemapXml(event.url.origin, runtimeEnv, animeIds), {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
