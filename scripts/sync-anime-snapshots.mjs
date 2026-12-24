import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Batch sync helper for generating / refreshing permanent per-MAL-ID anime snapshots.
 * Usage:
 *   node scripts/sync-anime-snapshots.mjs --ids=52991,57334 --base=http://localhost:3000
 *   node scripts/sync-anime-snapshots.mjs --top=20 --base=http://localhost:3000
 *
 * Requires the EnterXEra dev/preview server (or deployed site) to be reachable at --base,
 * OR can fetch top airing/popular MAL IDs from AniList/MAL APIs and enrich them via /api/enrich/detail.
 */

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const DEFAULT_BASE_URL = process.env.SYNC_BASE_URL || 'http://127.0.0.1:3000';

function parseArgs(argv) {
  const args = {
    ids: [],
    top: 0,
    base: DEFAULT_BASE_URL,
    delayMs: 900,
    outDir: '',
  };
  for (const raw of argv) {
    if (raw.startsWith('--ids=')) {
      args.ids = raw
        .slice(6)
        .split(',')
        .map((n) => Math.trunc(Number(n.trim())))
        .filter((n) => Number.isInteger(n) && n > 0);
    } else if (raw.startsWith('--top=')) {
      args.top = Math.max(1, Math.min(100, Math.trunc(Number(raw.slice(6))) || 20));
    } else if (raw.startsWith('--base=')) {
      args.base = raw.slice(7).replace(/\/+$/, '');
    } else if (raw.startsWith('--delay=')) {
      args.delayMs = Math.max(250, Math.trunc(Number(raw.slice(8))) || 900);
    } else if (raw.startsWith('--out=')) {
      args.outDir = raw.slice(6).trim();
    }
  }
  return args;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function queryAniList(query, variables) {
  const res = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`AniList HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors[0].message || 'AniList GraphQL error');
  }
  return json.data;
}

async function fetchTopMalIds(limit) {
  const query = `
    query ($perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: [TRENDING_DESC, POPULARITY_DESC]) {
          idMal
        }
      }
    }
  `;
  const data = await queryAniList(query, { perPage: Math.min(50, limit) });
  return (data?.Page?.media ?? [])
    .map((m) => Number(m.idMal))
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, limit);
}

async function buildAndSaveSnapshot(malId, baseUrl, outDir) {
  const detailQuery = `
    query ($idMal: Int!) {
      Media(idMal: $idMal, type: ANIME, isAdult: false) {
        id
        idMal
        title { english romaji native }
        synonyms
        format
        status
        description(asHtml: false)
        season
        seasonYear
        episodes
        duration
        averageScore
        meanScore
        popularity
        favourites
        trending
        genres
        source
        coverImage { extraLarge large color }
        bannerImage
        studios(isMain: true) { nodes { name } }
        startDate { year month day }
        nextAiringEpisode { airingAt episode timeUntilAiring }
        siteUrl
        tags { name rank isMediaSpoiler }
        trailer { id site thumbnail }
        staff(perPage: 12, sort: RELEVANCE) {
          edges { role node { id name { full native } } }
        }
        characters(perPage: 12, sort: ROLE) {
          edges {
            role
            node { id name { full native } image { medium } }
            voiceActors(language: JAPANESE, sort: RELEVANCE) {
              id name { full native } image { medium }
            }
          }
        }
        relations {
          edges {
            relationType
            node { id idMal type isAdult title { english romaji } format episodes coverImage { large } }
          }
        }
        streamingEpisodes { title url site }
        externalLinks { id url site type language color icon }
      }
    }
  `;

  const [malRes, aniRes] = await Promise.all([
    fetch(`${baseUrl}/api/mal/anime/${malId}`, { signal: AbortSignal.timeout(10000) })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    queryAniList(detailQuery, { idMal: malId }).catch(() => ({ Media: null })),
  ]);

  const m = aniRes?.Media;
  const malSummary = malRes?.configured ? malRes.summary : null;
  const malNode = malRes?.configured ? malRes.node : null;
  const malStats = malRes?.malStats ?? null;
  if (!m && !malSummary) {
    return { malId, status: 'not-found' };
  }

  const title =
    malSummary?.title || m?.title?.english || m?.title?.romaji || m?.title?.native || `MAL #${malId}`;
  const romajiTitle = malSummary?.romajiTitle || m?.title?.romaji || title;
  const format = malSummary?.format || m?.format || 'TV';
  const status = malSummary?.status || m?.status || 'UNKNOWN';
  const seasonYear = malSummary?.seasonYear ?? m?.seasonYear ?? null;
  const episodes = malSummary?.episodes ?? m?.episodes ?? null;
  const duration = malSummary?.duration ?? m?.duration ?? null;
  const airedEpisodes =
    m?.nextAiringEpisode?.episode && m.nextAiringEpisode.episode > 1
      ? m.nextAiringEpisode.episode - 1
      : null;

  const enrichRes = await fetch(`${baseUrl}/api/enrich/detail`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(22000),
    body: JSON.stringify({
      id: malId,
      anilistId: m?.id ?? null,
      title,
      romajiTitle,
      synonyms: [...(m?.synonyms ?? []), ...(malNode?.alternative_titles?.synonyms ?? [])],
      format,
      status,
      duration,
      episodes,
      seasonYear,
      startDate: malNode?.start_date ?? null,
      airedEpisodes,
      nextAiringEpisode: m?.nextAiringEpisode ?? null,
      streamingEpisodes: (m?.streamingEpisodes ?? []).map((ep) => ({ ...ep, thumbnail: null })),
      externalLinks: m?.externalLinks ?? [],
    }),
  });

  const enriched = enrichRes.ok ? await enrichRes.json() : null;
  const detail = {
    id: malId,
    idMal: malId,
    anilistId: m?.id ?? null,
    title,
    romajiTitle,
    nativeTitle: malSummary?.nativeTitle ?? m?.title?.native ?? null,
    titleLogo: enriched?.titleLogo ?? null,
    format,
    status,
    description: malSummary?.description || m?.description || '',
    season: malSummary?.season ?? m?.season ?? null,
    seasonYear,
    episodes,
    duration,
    averageScore: malSummary?.averageScore ?? m?.averageScore ?? null,
    meanScore: m?.meanScore ?? null,
    malScore: malSummary?.malScore ?? malStats?.malScore ?? null,
    malRank: malSummary?.malRank ?? malStats?.malRank ?? null,
    malPopularityRank: malSummary?.malPopularityRank ?? malStats?.malPopularityRank ?? null,
    malMembers: malSummary?.malMembers ?? malStats?.malMembers ?? null,
    malScoringUsers: malSummary?.malScoringUsers ?? malStats?.malScoringUsers ?? null,
    popularity: malSummary?.popularity ?? m?.popularity ?? 0,
    favourites: m?.favourites ?? 0,
    trending: m?.trending ?? 0,
    genres: malSummary?.genres?.length ? malSummary.genres : m?.genres ?? [],
    source: malSummary?.source ?? m?.source ?? null,
    coverImage: malSummary?.coverImage || m?.coverImage?.extraLarge || m?.coverImage?.large || null,
    heroPoster:
      enriched?.heroPoster ||
      malSummary?.coverImage ||
      m?.coverImage?.extraLarge ||
      m?.coverImage?.large ||
      null,
    coverColor: m?.coverImage?.color ?? null,
    bannerImage: enriched?.heroBackdrop || m?.bannerImage || null,
    bannerSrcSet: enriched?.bannerSrcSet ?? null,
    studios: malSummary?.studios?.length
      ? malSummary.studios
      : (m?.studios?.nodes ?? []).map((n) => n.name).filter(Boolean),
    nextAiringEpisode: m?.nextAiringEpisode ?? null,
    siteUrl: `https://myanimelist.net/anime/${malId}`,
    tags: (m?.tags ?? [])
      .filter((t) => !t.isMediaSpoiler)
      .slice(0, 8)
      .map((t) => ({ name: t.name, rank: t.rank })),
    trailer: m?.trailer ?? null,
    staff: (m?.staff?.edges ?? []).map((e) => ({
      id: e.node.id,
      role: e.role,
      name: e.node.name.full,
      nativeName: e.node.name.native ?? null,
    })),
    characters: (m?.characters?.edges ?? []).map((e) => ({
      characterId: e.node.id,
      characterName: e.node.name.full,
      characterNative: e.node.name.native ?? null,
      characterImage: e.node.image?.medium ?? null,
      role: e.role,
      voiceActorName: e.voiceActors?.[0]?.name.full ?? null,
      voiceActorNative: e.voiceActors?.[0]?.name.native ?? null,
      voiceActorImage: e.voiceActors?.[0]?.image?.medium ?? null,
    })),
    relations: [],
    streamingEpisodes: enriched?.streamingEpisodes ?? [],
    streamingProviders: enriched?.streamingProviders ?? [],
    awards: Array.isArray(enriched?.awards) ? enriched.awards : [],
    recommendations: [],
  };

  const payload = {
    schemaVersion: 1,
    malId,
    anilistId: detail.anilistId,
    status: detail.status,
    isComplete: false,
    detail,
    watchOrder: null,
    seasonEpisodes: {},
  };

  const saveRes = await fetch(`${baseUrl}/api/snapshots/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const saveJson = await saveRes.json();
  if(!saveRes.ok || !saveJson.ok)throw new Error('Snapshot save failed: '+(saveJson.reason||saveRes.status));
  if(!saveJson.saved && ['created','updated'].includes(saveJson.reason)) {
    throw new Error('No configured snapshot store accepted the update');
  }

  if (outDir && saveJson.ok) {
    const absDir = path.resolve(outDir);
    await fs.mkdir(absDir, { recursive: true });
    const fetchedSnap = await fetch(`${baseUrl}/api/snapshots/${malId}`).then((r) =>
      r.ok ? r.json() : payload
    );
    await fs.writeFile(
      path.join(absDir, `${malId}.json`),
      JSON.stringify(fetchedSnap, null, 2),
      'utf-8'
    );
  }

  return { malId, title, ...saveJson };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let ids = [...args.ids];
  if (args.top > 0) {
    const topIds = await fetchTopMalIds(args.top);
    ids = [...new Set([...ids, ...topIds])];
  }
  if (ids.length === 0) {
    console.log('Usage: node scripts/sync-anime-snapshots.mjs --ids=52991,57334 [--top=20] [--base=http://127.0.0.1:3000]');
    process.exit(args.top ? 1 : 0);
  }

  let failures=0;

  console.log(`[snapshot-sync] Syncing ${ids.length} anime entries via ${args.base}...`);
  for (const malId of ids) {
    try {
      const result = await buildAndSaveSnapshot(malId, args.base, args.outDir);
      console.log(`[snapshot-sync] #${malId}:`, JSON.stringify(result));
    } catch (err) {
      failures++;
      console.error(`[snapshot-sync] #${malId} failed:`, err instanceof Error ? err.message : err);
    }
    await sleep(args.delayMs);
  }
  if(failures)process.exitCode=1;
}

main().catch((err) => {
  console.error('[snapshot-sync] Fatal error:', err);
  process.exit(1);
});
