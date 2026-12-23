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
