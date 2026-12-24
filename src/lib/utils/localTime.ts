export interface BrowserTimeZoneInfo {
  timeZone: string;
  shortName: string;
  cityLabel: string;
}

export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getBrowserLocale(): string | undefined {
  if (typeof document !== 'undefined' && document.documentElement.lang) return document.documentElement.lang;
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return undefined;
}

export function getBrowserTimeZoneInfo(): BrowserTimeZoneInfo {
  const timeZone = getBrowserTimeZone();
  const cityRaw = timeZone.split('/').pop() ?? timeZone;
  const cityLabel = cityRaw.replace(/_/g, ' ');

  let shortName = timeZone;
  try {
    const parts = new Intl.DateTimeFormat(getBrowserLocale(), {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) shortName = tzPart;
  } catch {
    // Keep IANA fallback
  }

  return { timeZone, shortName, cityLabel };
}

function getLocalDateKey(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  } catch {
    const d = new Date(ms);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }
}

export function formatExactLocalReleaseTime(ms: number, nowMs = Date.now()): string {
  if (!Number.isFinite(ms)) return 'Recently';
  try {
    const timeZone = getBrowserTimeZone();
    const locale = getBrowserLocale();
    const date = new Date(ms);

    const timeStr = new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);

    if (Number.isFinite(nowMs) && getLocalDateKey(ms, timeZone) === getLocalDateKey(nowMs, timeZone)) {
      return `Today · ${timeStr}`;
    }

    const dayStr = new Intl.DateTimeFormat(locale, {
      timeZone,
      month: 'short',
      day: 'numeric',
    }).format(date);

    return `${dayStr} · ${timeStr}`;
  } catch {
    return 'Recently';
  }
}

export function formatLocalAirTime(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds)) return 'TBA';
  const timeZone = getBrowserTimeZone();
  const locale = getBrowserLocale();
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(unixSeconds * 1000));
}

export function getLocalDayShort(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds)) return 'TBA';
  const timeZone = getBrowserTimeZone();
  return new Intl.DateTimeFormat(getBrowserLocale(), {
    timeZone,
    weekday: 'short',
  }).format(new Date(unixSeconds * 1000));
}

export function formatRelativeElapsed(ms: number, nowMs = Date.now()): string {
  if (!Number.isFinite(ms)) return 'Just now';
  const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const diffSec = Math.max(0, Math.floor((refNow - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `${hours}h ${remMins}m ago` : `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h ago` : `${days}d ago`;
}
