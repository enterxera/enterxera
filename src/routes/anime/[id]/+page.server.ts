import { error } from '@sveltejs/kit';
import { ANILIST_ENDPOINT } from '../../../lib/shared/anilistHelpers';
import type { AnimePageSeo } from '../../../lib/shared/seo';
import type { PageServerLoad } from './$types';

const SEO_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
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
  const parsedId = Number(params.id);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    error(404, 'Anime series not found');
  }

  const cacheUrl = `https://edge-cache.enterxera.internal/ssr_anime_seo_v1_${parsedId}`;
  const edgeCache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) {
        const cachedSeo = (await hit.json()) as AnimePageSeo | null;
        return {
          animeId: parsedId,
          seo: cachedSeo,
          origin: url.origin,
        };
      }
    } catch {
      // Ignore edge cache read failures
    }
  }

  let seo: AnimePageSeo | null = null;
  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: SEO_QUERY,
        variables: { id: parsedId },
      }),
      signal: AbortSignal.timeout(2500),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          Media?: {
            id: number;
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
          media.title?.english || media.title?.romaji || media.title?.native || `Anime #${parsedId}`;
        const suffix = [media.format, media.seasonYear].filter(Boolean).join(' · ');
        seo = {
          animeId: parsedId,
          title: suffix ? `${titleText} (${suffix}) | EnterXEra Anime` : `${titleText} | EnterXEra Anime`,
          description: cleanDescription(media.description, titleText),
          image: media.bannerImage || media.coverImage?.extraLarge || media.coverImage?.large || null,
          path: `/anime/${parsedId}`,
        };

        if (edgeCache) {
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
      }
    }
  } catch {
    // Graceful fallback: client renders full dossier directly from user IP
  }

  return {
    animeId: parsedId,
    seo,
    origin: url.origin,
  };
};
