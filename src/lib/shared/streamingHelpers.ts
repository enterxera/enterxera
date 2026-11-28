import type {
  StreamingEpisodeItem,
  StreamingProviderItem,
} from '../../types/anilist';
import type { RawExternalLinkData } from './anilistHelpers';

export const FREE_STREAMING_SITES = new Set([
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

export const FREEMIUM_STREAMING_SITES = new Set([
  'Bilibili TV',
  'Bilibili',
  'iQ',
  'iQIYI',
  'Crunchyroll',
  'ABEMA',
  'TVer',
  'Aniplus',
]);

const HTTPS_UPGRADE_HOSTS = [
  'crunchyroll.com',
  'netflix.com',
  'hidive.com',
  'bilibili.tv',
  'bilibili.com',
  'iq.com',
  'hulu.com',
  'disneyplus.com',
  'primevideo.com',
  'amazon.com',
  'youtube.com',
  'youtu.be',
  'tubitv.com',
  'retrocrush.tv',
  'pluto.tv',
  'abema.tv',
  'tver.jp',
  'plex.tv',
  'hoopladigital.com',
  'contv.com',
  'therokuchannel.roku.com',
];

// Global / broad-availability platforms sort ahead of region-locked domestic outlets when in the same tier
const SITE_PRIORITY_SCORE: Record<string, number> = {
  YouTube: 95,
  'Tubi TV': 85,
  RetroCrush: 80,
  'Pluto TV': 75,
  Plex: 70,
  'The Roku Channel': 68,
  'Roku Channel': 68,
  CONtv: 65,
  Hoopla: 60,
  Crunchyroll: 90,
  'Bilibili TV': 78,
  Bilibili: 78,
  iQ: 70,
  iQIYI: 70,
  Aniplus: 60,
  ABEMA: 30,
  TVer: 25,
  Netflix: 92,
  HIDIVE: 85,
  Hulu: 80,
  'Disney Plus': 78,
  'Amazon Prime Video': 76,
};

export function normalizeStreamingUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      if (HTTPS_UPGRADE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
        parsed.protocol = 'https:';
        return parsed.toString();
      }
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function extractYouTubePlaylistId(rawUrl: string): string | null {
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

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const seg = parsed.pathname.split('/').filter(Boolean)[0];
      return seg && /^[A-Za-z0-9_-]{6,}$/.test(seg) ? seg : null;
    }
    if (host.includes('youtube.com')) {
      const v = parsed.searchParams.get('v')?.trim();
      if (v && /^[A-Za-z0-9_-]{6,}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live')) {
        return /^[A-Za-z0-9_-]{6,}$/.test(parts[1]) ? parts[1] : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isYouTubeChannelOnlyUrl(rawUrl: string): boolean {
  const isYt = /youtube\.com|youtu\.be/i.test(rawUrl);
  if (!isYt) return false;
  return !extractYouTubePlaylistId(rawUrl) && !extractYouTubeVideoId(rawUrl);
}

export function classifyAccessTier(site: string): {
  accessTier: StreamingProviderItem['accessTier'];
  tierLabel: string;
} {
  if (FREE_STREAMING_SITES.has(site)) {
    if (site === 'Hoopla') {
      return { accessTier: 'free', tierLabel: 'Free · Library Card' };
    }
    if (site === 'YouTube') {
      return { accessTier: 'free', tierLabel: 'Free · Official YouTube' };
    }
    return { accessTier: 'free', tierLabel: 'Free · Ad-Supported' };
  }

  if (FREEMIUM_STREAMING_SITES.has(site)) {
    return { accessTier: 'freemium', tierLabel: 'Free Tier / Ads' };
  }

  return { accessTier: 'subscription', tierLabel: 'Subscription' };
}

export function formatBaseDisplayName(site: string): string {
  if (site === 'iQ') return 'iQIYI';
  if (site === 'Bilibili TV') return 'Bilibili';
  return site;
}

const TIER_ORDER: Record<StreamingProviderItem['accessTier'], number> = {
  free: 0,
  freemium: 1,
  subscription: 2,
};

export function compareStreamingProviders(a: StreamingProviderItem, b: StreamingProviderItem): number {
  const aTrailer = a.isTrailerOnly ? 1 : 0;
  const bTrailer = b.isTrailerOnly ? 1 : 0;
  if (aTrailer !== bTrailer) return aTrailer - bTrailer;

  const tierDiff = TIER_ORDER[a.accessTier] - TIER_ORDER[b.accessTier];
  if (tierDiff !== 0) return tierDiff;

  const aYtEmbed = a.embedUrl ? 0 : 1;
  const bYtEmbed = b.embedUrl ? 0 : 1;
  if (aYtEmbed !== bYtEmbed) return aYtEmbed - bYtEmbed;

  const aScore = SITE_PRIORITY_SCORE[a.site] ?? 50;
  const bScore = SITE_PRIORITY_SCORE[b.site] ?? 50;
  if (aScore !== bScore) return bScore - aScore;

  return a.displayName.localeCompare(b.displayName);
}

export function cleanAnimeTitleForSearch(rawTitle: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*Season\s+\d+/i, '')
    .replace(/\s*2nd\s+Season/i, '')
    .replace(/\s*3rd\s+Season/i, '')
    .replace(/\s*4th\s+Season/i, '')
    .replace(/\s*Part\s+\d+/i, '')
    .replace(/[:：].*$/, '')
    .trim();
}

export function buildPlatformSearchFallbackUrl(site: string, seriesTitle: string): string {
  const cleanTitle = cleanAnimeTitleForSearch(seriesTitle) || seriesTitle.trim();
  const lowerSite = site.toLowerCase();

  if (lowerSite.includes('crunchyroll')) {
    return `https://www.crunchyroll.com/search?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('netflix')) {
    return `https://www.netflix.com/search?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('bilibili')) {
    return `https://www.bilibili.tv/en/search-result?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('hidive')) {
    return `https://www.hidive.com/search?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('hulu')) {
    return `https://www.hulu.com/search?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('youtube')) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${cleanTitle} official anime episode`)}`;
  }
  if (lowerSite.includes('disney')) {
    return `https://www.disneyplus.com/search?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('prime') || lowerSite.includes('amazon')) {
    return `https://www.amazon.com/s?k=${encodeURIComponent(`${cleanTitle} anime`)}`;
  }
  if (lowerSite.includes('tubi')) {
    return `https://tubitv.com/search/${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('pluto')) {
    return `https://pluto.tv/en/search/details/channels?q=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  if (lowerSite.includes('iq') || lowerSite.includes('iqiyi')) {
    return `https://www.iq.com/search?query=${encodeURIComponent(cleanTitle || 'anime')}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(`watch ${cleanTitle} official anime license`)}`;
}

export function buildOfficialYouTubeSearchUrl(
  seriesTitle: string,
  episodeNum?: number | null
): string {
  const cleanTitle = cleanAnimeTitleForSearch(seriesTitle) || seriesTitle.trim();
  const epPart = episodeNum ? ` episode ${episodeNum}` : ' episode 1';
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${cleanTitle}${epPart} official anime Muse Asia AniOne`
  )}`;
}

export function buildBaselineStreamingProviders(
  rawLinks: RawExternalLinkData[],
  seriesTitle: string = ''
): StreamingProviderItem[] {
  const streamingLinks = rawLinks.filter(
    (link) =>
      link.type === 'STREAMING' &&
      typeof link.url === 'string' &&
      /^https?:\/\//i.test(link.url.trim())
  );

  if (streamingLinks.length === 0) return [];

  const dedupedByUrl = new Map<string, RawExternalLinkData>();
  for (const link of streamingLinks) {
    const cleanUrl = normalizeStreamingUrl(link.url!);
    if (!dedupedByUrl.has(cleanUrl)) {
      dedupedByUrl.set(cleanUrl, { ...link, url: cleanUrl });
    }
  }

  const items: StreamingProviderItem[] = [...dedupedByUrl.values()].map((link) => {
    const url = link.url!;
    const isYouTube = link.site === 'YouTube' || /youtube\.com|youtu\.be/i.test(url);
    const siteName = isYouTube ? 'YouTube' : link.site;
    const youtubePlaylistId = isYouTube ? extractYouTubePlaylistId(url) : null;
    const youtubeVideoId = isYouTube ? extractYouTubeVideoId(url) : null;
    const channelOnly = isYouTube && !youtubePlaylistId && !youtubeVideoId;

    const baseTier = classifyAccessTier(siteName);
    const accessTier = channelOnly ? 'freemium' : baseTier.accessTier;
    const tierLabel = channelOnly ? 'Official YouTube Channel' : baseTier.tierLabel;

    let embedUrl: string | null = null;
    if (isYouTube && !channelOnly) {
      if (youtubeVideoId && youtubePlaylistId) {
        embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(youtubeVideoId)}?list=${encodeURIComponent(youtubePlaylistId)}&autoplay=1&rel=0`;
      } else if (youtubeVideoId) {
        embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(youtubeVideoId)}?autoplay=1&rel=0`;
      } else if (youtubePlaylistId) {
        embedUrl = `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(youtubePlaylistId)}&autoplay=1&rel=0`;
      }
    }

    const fallbackSearchUrl = buildPlatformSearchFallbackUrl(siteName, seriesTitle);
    const regionalNotice = isYouTube
      ? 'Official YouTube stream. Licensing territories vary by publisher.'
      : 'Official distributor catalog. Territorial availability applies.';

    return {
      id: `${link.id}-${siteName}`,
      site: siteName,
      displayName: isYouTube
        ? channelOnly
          ? 'YouTube Official Channel'
          : 'YouTube Official'
        : formatBaseDisplayName(siteName),
      url,
      accessTier,
      tierLabel,
      color: link.color ?? null,
      icon: link.icon ?? null,
      language: link.language ?? null,
      youtubePlaylistId,
      youtubeChannelName: null,
      youtubePlaylistTitle: null,
      embedUrl,
      isTrailerOnly: channelOnly || undefined,
      fallbackSearchUrl,
      regionalNotice,
    };
  });

  items.sort(compareStreamingProviders);
  return items;
}

export function isGuidePlaceholderEpisode(
  ep: Pick<StreamingEpisodeItem, 'url' | 'site'>
): boolean {
  if (!ep.url || !/^https?:\/\//i.test(ep.url)) return true;
  if (/^https?:\/\/(?:www\.)?myanimelist\.net\/anime\//i.test(ep.url)) return true;
  return ep.site === 'Episode Guide' || ep.site === 'TMDB Episode Guide';
}

export function pickPrimaryWatchProvider(
  providers: StreamingProviderItem[]
): StreamingProviderItem | null {
  if (!providers || providers.length === 0) return null;
  return providers.find((p) => !p.isTrailerOnly) ?? null;
}

export function attachPlatformFallbackToEpisodes(
  episodes: StreamingEpisodeItem[],
  providers: StreamingProviderItem[],
  seriesTitle: string = ''
): StreamingEpisodeItem[] {
  const primaryProvider = pickPrimaryWatchProvider(providers);
  if (episodes.length === 0) return episodes;

  return episodes.map((ep, idx) => {
    const cleanUrl = ep.url ? normalizeStreamingUrl(ep.url) : ep.url;
    const epNum = idx + 1;
    const fallbackSearchUrl =
      ep.fallbackSearchUrl ||
      buildOfficialYouTubeSearchUrl(seriesTitle, epNum) ||
      primaryProvider?.fallbackSearchUrl ||
      null;

    if (!isGuidePlaceholderEpisode({ url: cleanUrl, site: ep.site })) {
      return {
        ...ep,
        url: cleanUrl || fallbackSearchUrl || '#',
        fallbackSearchUrl,
      };
    }

    if (primaryProvider) {
      return {
        ...ep,
        url: primaryProvider.url,
        site: primaryProvider.displayName,
        fallbackSearchUrl,
      };
    }

    return {
      ...ep,
      url: cleanUrl || fallbackSearchUrl || '#',
      fallbackSearchUrl,
    };
  });
}
