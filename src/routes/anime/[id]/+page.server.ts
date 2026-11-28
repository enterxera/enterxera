import { error } from '@sveltejs/kit';
import { ANILIST_ENDPOINT } from '../../../lib/shared/anilistHelpers';
import { readSnapshotForServer } from '../../../lib/server/snapshotStore';
import type { AnimePageSeo } from '../../../lib/shared/seo';
import type { PageServerLoad } from './$types';

const MAL_API_BASE = 'https://api.myanimelist.net/v2';

const SEO_MAL_FALLBACK_QUERY = `
query ($malId: Int) {
  Media(idMal: $malId, type: ANIME, isAdult: false) {
    id
    idMal
    format
    seasonYear
    title {
      english
      romaji
      native
    }
    description(asHtml: false)
    coverImage {
      extraLarge
      large
    }
    bannerImage
  }
}
`;

function cleanDescription(raw?: string | null, title?: string): string {
  if (!raw) {
    return title
      ? `Explore episode guides, studio credits, local airing countdowns, and watch order for ${title} on EnterXEra Anime.`
      : 'Explore anime episode guides, studio credits, and watch order on EnterXEra Anime.';
  }
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 165);
}

export const load: PageServerLoad = async ({ params, url, platform }) => {
  const parsedMalId = Number(params.id);
  if (!Number.isInteger(parsedMalId) || parsedMalId <= 0) {
    error(404, 'Anime series not found');
  }

  const cacheUrl = `https://edge-cache.enterxera.internal/ssr_mal_anime_seo_v1_${parsedMalId}`;
  const edgeCache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) {
        const cachedSeo = (await hit.json()) as AnimePageSeo | null;
        return {
          animeId: parsedMalId,
          seo: cachedSeo,
          origin: url.origin,
        };
      }
    } catch {
      // Ignore edge cache read failures
    }
  }

  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const malClientId = (platform?.env?.MAL_CLIENT_ID ?? procEnv?.MAL_CLIENT_ID ?? '').trim();

  let seo: AnimePageSeo | null = null;

  try {
    const snapHit = await readSnapshotForServer(
      {
        ...(platform?.env ?? {}),
        DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
      },
      parsedMalId
    );
    if (snapHit?.snapshot?.detail?.title) {
      const d = snapHit.snapshot.detail;
      const suffix = [d.format, d.seasonYear].filter(Boolean).join(' · ');
      const desc = d.editorialSynopsis?.summary || d.description;
      seo = {
        animeId: parsedMalId,
        title: suffix ? `${d.title} (${suffix}) | EnterXEra Anime` : `${d.title} | EnterXEra Anime`,
        description: cleanDescription(desc, d.title),
        image: d.bannerImage || d.heroPoster || d.coverImage || null,
        path: `/anime/${parsedMalId}`,
      };
    }
  } catch {
    // Fall through to live MAL / AniList SEO lookup
  }

  if (!seo && malClientId) {
    try {
      const malRes = await fetch(
        `${MAL_API_BASE}/anime/${parsedMalId}?fields=id,title,main_picture,alternative_titles,synopsis,media_type,start_season,start_date`,
        {
          headers: {
            'X-MAL-CLIENT-ID': malClientId,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(2500),
        }
      );

      if (malRes.ok) {
        const node = (await malRes.json()) as {
          id: number;
          title?: string;
          alternative_titles?: { en?: string; ja?: string };
          synopsis?: string;
          media_type?: string;
          start_season?: { year?: number };
          start_date?: string;
          main_picture?: { large?: string; medium?: string };
        };
        const titleText =
          node.alternative_titles?.en?.trim() || node.title?.trim() || `MAL #${parsedMalId}`;
        const fmt = node.media_type ? node.media_type.toUpperCase() : '';
        const yr =
          node.start_season?.year ??
          (node.start_date?.match(/^(\d{4})/) ? Number(node.start_date.slice(0, 4)) : null);
        const suffix = [fmt, yr].filter(Boolean).join(' · ');
        seo = {
          animeId: parsedMalId,
          title: suffix ? `${titleText} (${suffix}) | EnterXEra Anime` : `${titleText} | EnterXEra Anime`,
          description: cleanDescription(node.synopsis, titleText),
          image: node.main_picture?.large || node.main_picture?.medium || null,
          path: `/anime/${parsedMalId}`,
        };
      }
    } catch {
      // Fall through to minimal AniList idMal SEO lookup
    }
  }

  if (!seo) {
    try {
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query: SEO_MAL_FALLBACK_QUERY,
          variables: { malId: parsedMalId },
        }),
        signal: AbortSignal.timeout(2500),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            Media?: {
              id: number;
              idMal?: number | null;
              format?: string | null;
              seasonYear?: number | null;
              title?: { english?: string | null; romaji?: string | null; native?: string | null };
              description?: string | null;
              coverImage?: { extraLarge?: string | null; large?: string | null };
              bannerImage?: string | null;
            } | null;
          };
        };
        const media = json.data?.Media;
        if (media) {
          const titleText =
            media.title?.english || media.title?.romaji || media.title?.native || `MAL #${parsedMalId}`;
          const suffix = [media.format, media.seasonYear].filter(Boolean).join(' · ');
          seo = {
            animeId: parsedMalId,
            title: suffix ? `${titleText} (${suffix}) | EnterXEra Anime` : `${titleText} | EnterXEra Anime`,
            description: cleanDescription(media.description, titleText),
            image: media.bannerImage || media.coverImage?.extraLarge || media.coverImage?.large || null,
            path: `/anime/${parsedMalId}`,
          };
        }
      }
    } catch {
      // Graceful fallback: client renders full dossier directly from MAL / user IP
    }
  }

  if (seo && edgeCache) {
    const resToCache = new Response(JSON.stringify(seo), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
    const putPromise = edgeCache.put(cacheUrl, resToCache).catch(() => undefined);
    if (platform?.ctx && typeof platform.ctx.waitUntil === 'function') {
      platform.ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  return {
    animeId: parsedMalId,
    seo,
    origin: url.origin,
  };
};
