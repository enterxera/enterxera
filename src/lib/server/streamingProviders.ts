import type {
  StreamingEpisodeItem,
  StreamingProviderItem,
  YouTubeEpisodeVideo,
} from '../../types/anilist';

export interface RawExternalLink {
  id: number;
  url: string | null;
  site: string;
  type: string | null;
  language: string | null;
  color: string | null;
  icon: string | null;
}

interface YouTubeOEmbedMeta {
  channelName: string | null;
  playlistTitle: string | null;
}

interface YouTubePlaylistFeedResult {
  ok: boolean;
  videos: YouTubeEpisodeVideo[];
  rawEntryCount: number;
}

const YOUTUBE_OEMBED_TTL_MS = 24 * 60 * 60 * 1000;
const YOUTUBE_FEED_TTL_MS = 12 * 60 * 60 * 1000;
const YOUTUBE_TRANSIENT_ERR_TTL_MS = 15 * 1000;

const youtubeOEmbedCache = new Map<
  string,
  { expiresAt: number; value: YouTubeOEmbedMeta }
>();
const youtubePlaylistFeedCache = new Map<
  string,
  { expiresAt: number; value: YouTubePlaylistFeedResult }
>();
const youtubePlaylistLastGood = new Map<string, YouTubePlaylistFeedResult>();
const inflightFeedRequests = new Map<string, Promise<YouTubePlaylistFeedResult>>();

const FREE_SITES = new Set([
  'YouTube',
  'Tubi TV',
  'Pluto TV',
  'RetroCrush',
  'CONtv',
  'Plex',
  'Hoopla',
  'The Roku Channel',
  'Roku Channel',
]);

const FREEMIUM_SITES = new Set([
  'Bilibili TV',
  'Bilibili',
  'iQ',
  'iQIYI',
  'Crunchyroll',
  'ABEMA',
  'TVer',
  'Aniplus',
]);

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'");
}

function extractYouTubePlaylistId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const listId = parsed.searchParams.get('list')?.trim();
    if (listId && /^[A-Za-z0-9_-]{8,}$/.test(listId)) {
      return listId;
    }
    return null;
  } catch {
    return null;
  }
}

function isNonEpisodeYouTubeVideo(title: string): boolean {
  const t = title.trim();
  if (!t) return true;

  // Reject previews ("Preview of Episode 01"), PVs ("... PV【Ani-One Asia】"), trailers, teasers, OP/ED, clips, recaps
  if (
    /\b(pv|teaser|trailer|previews?|promo|cm|commercial|spotlight|digest|recap|highlights?|clips?|opening|ending|creditless|ncop|nced|ost|music video|mv|interview|special announcement|character intro)\b/i.test(
      t
    )
  ) {
    return true;
  }

  if (/previews?\s+of/i.test(t)) return true;
  if (/預告|特報|宣傳|精華/i.test(t)) return true;
  if (/(?:Episode|Ep\.?|EP|#)\s*0*\d+\.5\b/i.test(t)) return true;
  if (/^(?:【[^】]*】\s*)?(?:OP|ED)\s*\d*\b/i.test(t)) return true;

  return false;
}

function parseEpisodeRangeFromYouTubeTitle(
  title: string
): { episodeStart: number | null; episodeEnd: number | null; seasonEpisode: number | null } {
  const seasonEpMatch = title.match(/\bS\d+\s*E\s*0*(\d{1,3})\b/i);
  const seasonEpisode =
    seasonEpMatch && Number.isFinite(Number(seasonEpMatch[1])) && Number(seasonEpMatch[1]) > 0
      ? Number(seasonEpMatch[1])
      : null;

  // Match multi-episode premieres like "Episode 01～04", "Episode 1-4", "EP 01~03"
  const rangeMatch = title.match(
    /(?:Episode|Ep\.?|EP|#)\s*0*(\d{1,4})\s*[～~\-–—]\s*0*(\d{1,4})/i
  );
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      return { episodeStart: start, episodeEnd: end, seasonEpisode };
    }
  }

  // Match single episode markers like "Episode 05", "EP05", "Ep. 5", "#5", "第05話"
  const singleMatch =
    title.match(/(?:Episode|Ep\.?|EP)\s*0*(\d{1,4})\b/i) ??
    title.match(/(?:^|\s|》|】|\]|-)#0*(\d{1,4})\b/) ??
    title.match(/第\s*0*(\d{1,4})\s*[話集]/);
  if (singleMatch) {
    const num = Number(singleMatch[1]);
    if (Number.isFinite(num) && num > 0) {
      return { episodeStart: num, episodeEnd: num, seasonEpisode };
    }
  }

  return { episodeStart: null, episodeEnd: null, seasonEpisode };
}

function normalizeEpisodeTitleForMatch(rawTitle: string): string {
  return rawTitle
    .toLowerCase()
    .replace(/^【[^】]*】\s*/g, '')
    .replace(/^(?:episode|ep\.?)\s*\d+(?:\.\d+)?\s*[-–—:.|]?\s*/i, '')
    .replace(/\s*[\[(](?:english|en|eng)\s*(?:sub|dub)(?:bed|titled)?[\])]\s*/gi, ' ')
    .replace(/\s*\|\s*(?:muse|ani-one|viz).*$/i, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, ' ')
    .trim();
}

async function fetchYouTubeOEmbed(url: string): Promise<YouTubeOEmbedMeta> {
  const cached = youtubeOEmbedCache.get(url);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const empty: YouTubeOEmbedMeta = { channelName: null, playlistTitle: null };
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const res = await fetch(oembedUrl, {
      signal: AbortSignal.timeout(2500),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      youtubeOEmbedCache.set(url, {
        expiresAt: Date.now() + 30 * 60 * 1000,
        value: empty,
      });
      return empty;
    }

    const json = (await res.json()) as {
      author_name?: string;
      title?: string;
    };
    const meta: YouTubeOEmbedMeta = {
      channelName: json.author_name?.trim() || null,
      playlistTitle: json.title?.trim() || null,
    };
    if (youtubeOEmbedCache.size > 400) {
      const firstKey = youtubeOEmbedCache.keys().next().value;
      if (firstKey) youtubeOEmbedCache.delete(firstKey);
    }
    youtubeOEmbedCache.set(url, {
      expiresAt: Date.now() + YOUTUBE_OEMBED_TTL_MS,
      value: meta,
    });
    return meta;
  } catch {
    return empty;
  }
}

export async function fetchYouTubePlaylistFeed(
  playlistId: string
): Promise<YouTubePlaylistFeedResult> {
  const cached = youtubePlaylistFeedCache.get(playlistId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const existingInflight = inflightFeedRequests.get(playlistId);
  if (existingInflight) {
    return existingInflight;
  }

  const runFetch = async (): Promise<YouTubePlaylistFeedResult> => {
    const fetchXml = async () =>
      fetch(
        `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
        {
          signal: AbortSignal.timeout(4000),
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; EnterXEraAnime/1.0)',
            Accept: 'application/atom+xml,application/xml,text/xml',
          },
        }
      );

    try {
      let res = await fetchXml();
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 400));
        res = await fetchXml();
      }

      if (!res.ok) {
        const lastGood = youtubePlaylistLastGood.get(playlistId);
        if (lastGood) return lastGood;
        const transient: YouTubePlaylistFeedResult = {
          ok: false,
          videos: [],
          rawEntryCount: 0,
        };
        youtubePlaylistFeedCache.set(playlistId, {
          expiresAt: Date.now() + YOUTUBE_TRANSIENT_ERR_TTL_MS,
          value: transient,
        });
        return transient;
      }

      const xml = await res.text();
      const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
      const videos: YouTubeEpisodeVideo[] = [];

      for (const entry of entries) {
        const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim();
        const rawTitle = entry.match(/<title>([^<]+)<\/title>/)?.[1]?.trim();
        if (!videoId || !rawTitle) continue;

        const title = decodeXmlEntities(rawTitle);
        if (isNonEpisodeYouTubeVideo(title)) {
          continue;
        }

        const thumbnail =
          entry.match(/<media:thumbnail\s+url="([^"]+)"/)?.[1]?.trim() ??
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

        const { episodeStart, episodeEnd, seasonEpisode } =
          parseEpisodeRangeFromYouTubeTitle(title);

        videos.push({
          videoId,
          title,
          thumbnail,
          episodeStart,
          episodeEnd,
          seasonEpisode,
          embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`,
          watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}`,
        });
      }

      const result: YouTubePlaylistFeedResult = {
        ok: true,
        videos,
        rawEntryCount: entries.length,
      };

      if (youtubePlaylistFeedCache.size > 300) {
        const firstKey = youtubePlaylistFeedCache.keys().next().value;
        if (firstKey) youtubePlaylistFeedCache.delete(firstKey);
      }
      youtubePlaylistFeedCache.set(playlistId, {
        expiresAt: Date.now() + YOUTUBE_FEED_TTL_MS,
        value: result,
      });
      if (youtubePlaylistLastGood.size > 300) {
        const firstKey = youtubePlaylistLastGood.keys().next().value;
        if (firstKey) youtubePlaylistLastGood.delete(firstKey);
      }
      youtubePlaylistLastGood.set(playlistId, result);
      return result;
    } catch {
      return (
        youtubePlaylistLastGood.get(playlistId) ?? {
          ok: false,
          videos: [],
          rawEntryCount: 0,
        }
      );
    } finally {
      inflightFeedRequests.delete(playlistId);
    }
  };

  const promise = runFetch();
  inflightFeedRequests.set(playlistId, promise);
  return promise;
}

function classifyAccessTier(site: string): {
  accessTier: StreamingProviderItem['accessTier'];
  tierLabel: string;
} {
  if (FREE_SITES.has(site)) {
    if (site === 'Hoopla') {
      return { accessTier: 'free', tierLabel: 'Free · Library Card' };
    }
    if (site === 'YouTube') {
      return { accessTier: 'free', tierLabel: 'Free · Official YouTube' };
    }
    return { accessTier: 'free', tierLabel: 'Free · Ad-Supported' };
  }

  if (FREEMIUM_SITES.has(site)) {
    return { accessTier: 'freemium', tierLabel: 'Free Tier / Ads' };
  }

  return { accessTier: 'subscription', tierLabel: 'Subscription' };
}

function formatBaseDisplayName(site: string): string {
  if (site === 'iQ') return 'iQIYI';
  if (site === 'Bilibili TV') return 'Bilibili';
  return site;
}

function scoreYouTubeEnglishPreference(item: StreamingProviderItem): number {
  let score = 0;
  if (item.isTrailerOnly) return -500;

  const videoCount = item.playlistVideos?.length ?? 0;
  if (videoCount > 0) score += 100;

  const channel = (item.youtubeChannelName ?? '').toLowerCase();
  const title = (item.youtubePlaylistTitle ?? '').toLowerCase();
  const firstVidTitle = (item.playlistVideos?.[0]?.title ?? '').toLowerCase();
  const combined = `${channel} ${title} ${firstVidTitle}`;

  if (/\b(english sub|en sub|eng sub|subbed|dub)\b/i.test(combined)) score += 40;
  if (channel.includes('muse asia')) score += 35;
  else if (channel.includes('ani-one asia')) score += 25;
  else if (channel.includes('muse india')) score += 20;
  else if (
    channel.includes('vizmedia') ||
    channel.includes('tms') ||
    channel.includes('gundam') ||
    channel.includes("it's anime")
  ) {
    score += 25;
  }

  if (channel.includes('indonesia') || channel.includes('vietnam') || channel.includes('thailand')) {
    score -= 25;
  }
  if (/繁中|簡中|中文|bahasa|tiếng việt/i.test(combined)) score -= 30;

  score += Math.min(20, videoCount);
  return score;
}

const TIER_ORDER: Record<StreamingProviderItem['accessTier'], number> = {
  free: 0,
  freemium: 1,
  subscription: 2,
};

export async function resolveStreamingProviders(
  rawLinks: RawExternalLink[]
): Promise<StreamingProviderItem[]> {
  const streamingLinks = rawLinks.filter(
    (link) => link.type === 'STREAMING' && typeof link.url === 'string' && link.url.startsWith('http')
  );

  if (streamingLinks.length === 0) return [];

  const dedupedByUrl = new Map<string, RawExternalLink>();
  for (const link of streamingLinks) {
    const cleanUrl = link.url!.trim();
    if (!dedupedByUrl.has(cleanUrl)) {
      dedupedByUrl.set(cleanUrl, { ...link, url: cleanUrl });
    }
  }

  const candidates = [...dedupedByUrl.values()];

  const enriched = await Promise.all(
    candidates.map(async (link): Promise<StreamingProviderItem> => {
      const url = link.url!;
      const isYouTube = link.site === 'YouTube' || /youtube\.com|youtu\.be/i.test(url);

      let youtubePlaylistId: string | null = null;
      let youtubeChannelName: string | null = null;
      let youtubePlaylistTitle: string | null = null;
      let embedUrl: string | null = null;
      let playlistVideos: YouTubeEpisodeVideo[] = [];
      let isTrailerOnly = false;

      if (isYouTube) {
        youtubePlaylistId = extractYouTubePlaylistId(url);
        const [oembed, feed] = await Promise.all([
          fetchYouTubeOEmbed(url),
          youtubePlaylistId
            ? fetchYouTubePlaylistFeed(youtubePlaylistId)
            : Promise.resolve<YouTubePlaylistFeedResult>({
                ok: false,
                videos: [],
                rawEntryCount: 0,
              }),
        ]);
        youtubeChannelName = oembed.channelName;
        youtubePlaylistTitle = oembed.playlistTitle;
        playlistVideos = feed.videos;

        const titleLooksLikeTrailers =
          Boolean(youtubePlaylistTitle) &&
          /\b(pv|trailers?|teasers?|clips?|highlights?|music videos?|openings?|endings?)\b/i.test(
            youtubePlaylistTitle!
          );

        if (
          (feed.ok && feed.rawEntryCount > 0 && playlistVideos.length === 0) ||
          (titleLooksLikeTrailers && playlistVideos.length === 0)
        ) {
          isTrailerOnly = true;
          embedUrl = null;
        } else if (youtubePlaylistId && playlistVideos.length > 0) {
          // Start playlist embed directly on the first verified full episode (skipping any leading PV/Preview)
          embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(playlistVideos[0].videoId)}?list=${encodeURIComponent(youtubePlaylistId)}&autoplay=1&rel=0`;
        } else if (youtubePlaylistId && !feed.ok && !titleLooksLikeTrailers) {
          // Transient RSS rate limit: keep official playlist embed available for Where to Watch
          embedUrl = `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(youtubePlaylistId)}&autoplay=1&rel=0`;
        }
      }

      const siteName = isYouTube ? 'YouTube' : link.site;
      const baseTier = classifyAccessTier(siteName);
      const accessTier = isTrailerOnly ? 'freemium' : baseTier.accessTier;
      const tierLabel = isTrailerOnly ? 'Official Trailers / PVs' : baseTier.tierLabel;

      let displayName = formatBaseDisplayName(siteName);
      if (isYouTube && youtubeChannelName) {
        displayName = `${youtubeChannelName} · YouTube`;
      } else if (isYouTube) {
        displayName = 'YouTube Official';
      }

      return {
        id: `${link.id}-${siteName}`,
        site: siteName,
        displayName,
        url,
        accessTier,
        tierLabel,
        color: link.color ?? null,
        icon: link.icon ?? null,
        language: link.language ?? null,
        youtubePlaylistId,
        youtubeChannelName,
        youtubePlaylistTitle,
        embedUrl,
        isTrailerOnly: isTrailerOnly || undefined,
        playlistVideos: playlistVideos.length > 0 ? playlistVideos : undefined,
      };
    })
  );

  enriched.sort((a, b) => {
    const tierDiff = TIER_ORDER[a.accessTier] - TIER_ORDER[b.accessTier];
    if (tierDiff !== 0) return tierDiff;

    const aYtEmbed = a.embedUrl ? 0 : 1;
    const bYtEmbed = b.embedUrl ? 0 : 1;
    if (aYtEmbed !== bYtEmbed) return aYtEmbed - bYtEmbed;

    if (a.site === 'YouTube' && b.site === 'YouTube') {
      const scoreDiff =
        scoreYouTubeEnglishPreference(b) - scoreYouTubeEnglishPreference(a);
      if (scoreDiff !== 0) return scoreDiff;
    }

    return a.displayName.localeCompare(b.displayName);
  });

  return enriched;
}

function parseEpisodeNumber(title: string, fallbackNum: number): number {
  const m = title.match(/(?:Episode|Ep\.?)\s*0*(\d+)/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallbackNum;
}

function extractSeasonTag(title: string | null | undefined): number | null {
  if (!title) return null;
  const sMatch = title.match(/\b(?:Season|Cour|Part|S)\s*0*(\d+)\b/i);
  if (sMatch) {
    const n = Number(sMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function attachInSiteEpisodeStreams(
  episodes: StreamingEpisodeItem[],
  providers: StreamingProviderItem[],
  defaultDuration: number | null,
  seriesTitle?: string | null,
  tmdbEpisodesByNum?: Map<number, { title?: string | null; thumbnail: string | null; overview?: string | null; runtime?: number | null }>
): StreamingEpisodeItem[] {
  const seriesSeasonTag = extractSeasonTag(seriesTitle);

  const ytCandidates = providers.filter(
    (p) =>
      p.accessTier === 'free' &&
      p.site === 'YouTube' &&
      !p.isTrailerOnly &&
      (p.playlistVideos?.length ?? 0) > 0
  );

  if (ytCandidates.length === 0) return episodes;

  // Prefer providers whose playlist title doesn't mismatch Season 2+ with Season 1
  const matchingProviders = ytCandidates.filter((p) => {
    const plSeasonTag = extractSeasonTag(p.youtubePlaylistTitle);
    if (seriesSeasonTag && seriesSeasonTag >= 2 && plSeasonTag === 1) {
      return false;
    }
    return true;
  });

  const activeProviders =
    matchingProviders.length > 0 ? matchingProviders : ytCandidates;
  const primaryYt = activeProviders[0];
  const primaryLabel = primaryYt.youtubeChannelName || 'YouTube Official';

  // If TMDB/AniZip episode entries weren't built, synthesize playable episodes while keeping 100% TMDB episode thumbnails only
  if (episodes.length === 0) {
    const videos = primaryYt.playlistVideos ?? [];
    return videos.map((v, idx) => {
      const epNum = v.seasonEpisode ?? v.episodeStart ?? idx + 1;
      const tmdbEp = tmdbEpisodesByNum?.get(epNum);
      return {
        title: tmdbEp?.title ? `Episode ${epNum} - ${tmdbEp.title}` : v.title,
        thumbnail: tmdbEp?.thumbnail ?? null,
        url: v.watchUrl,
        site: primaryLabel,
        overview: tmdbEp?.overview ?? null,
        runtime: tmdbEp?.runtime ?? defaultDuration,
        inSiteEmbedUrl: v.embedUrl,
        inSiteProvider: primaryLabel,
      };
    });
  }

  return episodes.map((ep, idx) => {
    const epNum = parseEpisodeNumber(ep.title, idx + 1);
    const normEpTitle = normalizeEpisodeTitleForMatch(ep.title);

    for (const provider of activeProviders) {
      const providerLabel = provider.youtubeChannelName || 'YouTube Official';
      const videos = provider.playlistVideos ?? [];

      // 1. Exact episode number match (e.g. Episode 05 or range Episode 01-04)
      let matchedVideo =
        videos.find(
          (v) =>
            v.episodeStart !== null &&
            v.episodeEnd !== null &&
            epNum >= v.episodeStart &&
            epNum <= v.episodeEnd
        ) ?? null;

      // 2. Season-relative tag match (e.g. "Episode 49 (S3E01)" matches Episode 1)
      if (!matchedVideo) {
        matchedVideo =
          videos.find((v) => v.seasonEpisode !== null && v.seasonEpisode === epNum) ??
          null;
      }

      // 3. Normalized title match (e.g. VIZ playlists "Rebirth" == "Episode 1 - Rebirth")
      if (!matchedVideo && normEpTitle.length >= 4) {
        matchedVideo =
          videos.find((v) => {
            const normVid = normalizeEpisodeTitleForMatch(v.title);
            return (
              normVid.length >= 4 &&
              (normVid === normEpTitle ||
                normVid.includes(normEpTitle) ||
                normEpTitle.includes(normVid))
            );
          }) ?? null;
      }

      if (matchedVideo) {
        return {
          ...ep,
          url: matchedVideo.watchUrl,
          inSiteEmbedUrl: matchedVideo.embedUrl,
          inSiteProvider: providerLabel,
        };
      }
    }

    return ep;
  });
}
