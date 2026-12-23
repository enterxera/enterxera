export function airingProgress(item: {airingAt:number; isDelayed?: boolean | null}, now:number) {
  const remaining = item.airingAt * 1000 - now;
  if (item.isDelayed || !Number.isFinite(remaining) || item.airingAt <= 0) return null;
  return Math.max(0, Math.min(100, (86400000 - remaining) / 864000));
}

export function calendarDays(now: number) {
  const noon = new Date(now);
  noon.setHours(12, 0, 0, 0);
  return Array.from({length: 7}, (_, offset) => {
    const date = new Date(noon);
    date.setDate(date.getDate() + offset);
    return date.getTime() / 1000;
  });
}

export function broadcastStatus(item: {airingAt:number; isDelayed?: boolean | null}, now: number) {
  if (item.isDelayed) return 'Delayed';
  return item.airingAt * 1000 > now ? 'Upcoming' : 'Aired';
}

export function calendarWeeks(now: number) {
  const weeks = new Set<string>();
  for (let offset = -2; offset <= 8; offset++) {
    const date = new Date(now + offset * 86400000);
    date.setUTCHours(0,0,0,0);
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
    const year = date.getUTCFullYear();
    const week = Math.floor((date.getTime() - Date.UTC(year,0,1)) / 604800000) + 1;
    weeks.add(`year=${year}&week=${week}`);
  }
  return [...weeks];
}
