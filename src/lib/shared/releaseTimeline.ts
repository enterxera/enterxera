import type { NewReleaseItem } from '../../types/anilist';

export function releaseTimeline(items: NewReleaseItem[], upcoming: NewReleaseItem[], now: number) {
  const seen = new Set<string>();
  const past: NewReleaseItem[] = [];
  const next: NewReleaseItem[] = [];
  for (const item of [...items, ...upcoming]) {
    const key = item.id.replace(/^(aired|upcoming):/, '');
    const time = item.publishedAt || (item.airingAt ?? 0) * 1000;
    if (!Number.isFinite(time) || time <= 0 || seen.has(key)) continue;
    seen.add(key);
    const isUpcoming = time > now;
    const streams = [...new Set((item.streams ?? []).map(s => s.trim()).filter(Boolean))];
    (isUpcoming ? next : past).push({
      ...item, streams, publishedAt: time, airingAt: time / 1000, isUpcoming,
      episodeTitle: !isUpcoming && item.episodeTitle === 'Scheduled Broadcast' ? null : item.episodeTitle
    });
  }
  past.sort((a,b) => b.publishedAt - a.publishedAt);
  next.sort((a,b) => a.publishedAt - b.publishedAt);
  return {past, next};
}

export function filterSchedule(items: NewReleaseItem[], mode: string, platform: string, query: string, now: number) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(item => {
    if (mode === '24h' && item.publishedAt < now - 86400000) return false;
    if (mode === 'matched' && !item.anime?.id) return false;
    if (platform !== 'ALL' && !item.streams?.includes(platform)) return false;
    if (!terms.length) return true;
    const text = [item.mainSeriesTitle, item.animeTitle, item.anime?.title, item.anime?.romajiTitle,
      item.episodeTitle, item.episodeLabel, item.seasonLabel, item.partLabel, item.anime?.id,
      ...(item.anime?.studios ?? []), ...(item.streams ?? [])].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

export function trackerArtwork(item?: NewReleaseItem): string[] {
  if (!item) return [];
  const still = item.episodeThumbnail;
  const banner = item.anime?.bannerImage;
  const original = (src?: string | null) =>
    src?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/[wh]\d+\//, 'https://image.tmdb.org/t/p/original/');
  const fullStill = original(still);
  const sources = [
    item.isEpisodeStill && fullStill?.startsWith('https://image.tmdb.org/t/p/original/') ? fullStill : null,
    original(banner), banner, fullStill, still, original(item.anime?.coverImage), item.anime?.coverImage
  ];
  return [...new Set(sources.filter((src): src is string => !!src))];
}

/** Fit within the source pixel budget, including browser zoom and high-DPI displays. */
export function trackerFit(width: number, height: number, dpr: number, w: number, h: number) {
  const density = dpr > 0 ? dpr : 1;
  const scale = Math.min(1 / density, Math.max(width / w, height / h));
  const shownWidth = Math.min(width, w * scale);
  const shownHeight = Math.min(height, h * scale);
  return {
    width: shownWidth,
    height: shownHeight,
    coverage: (shownWidth * shownHeight) / (width * height)
  };
}
