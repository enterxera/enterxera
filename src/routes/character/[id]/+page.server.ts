import { error } from '@sveltejs/kit';
import { ANILIST_ENDPOINT } from '../../../lib/shared/anilistHelpers';
import { stripCharacterBioForSeo } from '../../../lib/shared/characterMarkup';
import { readCharacterSnapshotForServer } from '../../../lib/server/snapshotStore';
import type { CharacterPageSeo } from '../../../lib/shared/seo';
import type { PageServerLoad } from './$types';

const CHARACTER_SEO_QUERY = `
query ($id: Int!) {
  Character(id: $id) {
    id
    name {
      full
      native
    }
    image {
      large
      medium
    }
    description(asHtml: false)
    media(sort: [POPULARITY_DESC], page: 1, perPage: 1) {
      nodes {
        isAdult
        title {
          english
          romaji
        }
      }
    }
  }
}
`;

export const load: PageServerLoad = async ({ params, url, platform }) => {
  const parsedCharacterId = Number(params.id);
  if (!Number.isInteger(parsedCharacterId) || parsedCharacterId <= 0) {
    error(404, 'Character dossier not found');
  }

  const cacheUrl = `https://edge-cache.enterxera.internal/ssr_anilist_character_seo_v1_${parsedCharacterId}`;
  const edgeCache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) {
        const cachedSeo = (await hit.json()) as CharacterPageSeo | null;
        return {
          characterId: parsedCharacterId,
          seo: cachedSeo,
          origin: url.origin,
        };
      }
    } catch {
      // Ignore edge cache read errors
    }
  }

  let seo: CharacterPageSeo | null = null;

  try {
    const snapHit = await readCharacterSnapshotForServer(
      {
        ...(platform?.env ?? {}),
        DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
      },
      parsedCharacterId
    );
    if (snapHit?.snapshot?.detail?.name) {
      const d = snapHit.snapshot.detail;
      const seriesName = d.flagshipMedia?.title || null;
      seo = {
        characterId: parsedCharacterId,
        title: seriesName
          ? `${d.name} (${seriesName}) — Character Profile | EnterXEra Anime`
          : `${d.name} — Character Profile & Voice Actors | EnterXEra Anime`,
        description: stripCharacterBioForSeo(d.description, d.name),
        image: d.image || d.imageMedium || null,
        path: `/character/${parsedCharacterId}`,
      };
    }
  } catch {
    // Fall through to live AniList SEO lookup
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
          query: CHARACTER_SEO_QUERY,
          variables: { id: parsedCharacterId },
        }),
        signal: AbortSignal.timeout(2500),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            Character?: {
              id: number;
              name?: { full?: string | null; native?: string | null };
              image?: { large?: string | null; medium?: string | null };
              description?: string | null;
              media?: {
                nodes?: Array<{
                  isAdult?: boolean | null;
                  title?: { english?: string | null; romaji?: string | null };
                }>;
              };
            } | null;
          };
        };

        const ch = json.data?.Character;
        if (ch?.name?.full) {
          const topSeries = ch.media?.nodes?.find((m) => !m.isAdult);
          const seriesName = topSeries?.title?.english || topSeries?.title?.romaji || null;
          const charName = ch.name.full.trim();
          seo = {
            characterId: parsedCharacterId,
            title: seriesName
              ? `${charName} (${seriesName}) — Character Profile | EnterXEra Anime`
              : `${charName} — Character Profile & Voice Actors | EnterXEra Anime`,
            description: stripCharacterBioForSeo(ch.description, charName),
            image: ch.image?.large || ch.image?.medium || null,
            path: `/character/${parsedCharacterId}`,
          };
        }
      }
    } catch {
      // Client renders full character dossier cleanly from AniList GraphQL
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
    characterId: parsedCharacterId,
    seo,
    origin: url.origin,
  };
};
