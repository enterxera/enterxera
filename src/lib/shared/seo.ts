import type { AppView } from '../../types/anilist';

export interface RouteSeoMeta {
  title: string;
  description: string;
  path: string;
  image?: string;
}

export const DEFAULT_OG_IMAGE =
  '/assets/aistudio/enterxera_logo.png';

export const VIEW_SEO: Record<AppView, RouteSeoMeta> = {
  home: {
    title: 'EnterXEra Anime — Curated Anime Metadata Archive',
    description:
      'Explore trending anime series, seasonal simulcasts, live release trackers, animation studio dossiers, and watch-order guides on EnterXEra Anime.',
    path: '/',
  },
  releases: {
    title: 'Latest Anime Episode Broadcasts & Releases | EnterXEra Anime',
    description:
      'Track newly aired and upcoming official anime episodes with exact local broadcast times, TMDB episode stills, studio credits, licensed streaming platforms, and MAL links.',
    path: '/releases',
  },
  browse: {
    title: 'Browse Anime Catalog by Genre, Format & Score | EnterXEra Anime',
    description:
      'Filter and discover thousands of anime titles by genre, broadcast format, score, and popularity on EnterXEra Anime.',
    path: '/browse',
  },
  calendar: {
    title: 'Weekly Anime Broadcast Calendar (Sub, Raw & Dub) | EnterXEra Anime',
    description:
      'Live AnimeSchedule weekly broadcast calendar with Sub, JP Raw, and Dub timetables, streaming platforms, and real-time next episode countdowns.',
    path: '/calendar',
  },
  studios: {
    title: 'Japanese Animation Studios Directory | EnterXEra Anime',
    description:
      'Browse renowned Japanese animation studios sorted by popularity with official marks, filmographies, and top-rated productions.',
    path: '/studios',
  },
  about: {
    title: 'About EnterXEra Anime — Anime Catalog & Discovery Guide',
    description:
      'Discover how EnterXEra Anime helps fans explore anime series, seasonal airing calendars, animation studios, watch-order guides, awards, and community reviews.',
    path: '/about',
  },
  privacy: {
    title: 'Privacy Policy & Data Controls | EnterXEra Anime',
    description:
      'Learn how EnterXEra Anime handles browser storage, optional Google Sign-In, community reviews, cookies, and your privacy rights.',
    path: '/privacy',
  },
  terms: {
    title: 'Terms of Service | EnterXEra Anime',
    description:
      'Terms of Service, acceptable use guidelines, intellectual property notices, and disclaimers for EnterXEra Anime.',
    path: '/terms',
  },
  dmca: {
    title: 'DMCA Takedown & Copyright Policy | EnterXEra Anime',
    description:
      'Copyright policy, designated DMCA agent contact details, and online takedown and counter-notice submission portal for EnterXEra Anime.',
    path: '/dmca',
  },
  contact: {
    title: 'Contact Us | EnterXEra Anime',
    description:
      'Contact EnterXEra Anime for catalog corrections, general feedback, privacy inquiries, or copyright requests.',
    path: '/contact',
  },
};

export interface AnimePageSeo {
  animeId: number;
  title: string;
  description: string;
  image: string | null;
  path: string;
}

export interface CharacterPageSeo {
  characterId: number;
  title: string;
  description: string;
  image: string | null;
  path: string;
}


/** Keep server HTML, hydrated metadata and discovery endpoints on one origin. */
export function canonicalOrigin(requestOrigin: string, configured?: string) {
  if (configured?.trim()) {
    try {
      const url = new URL(configured.trim());
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.origin;
    } catch {
      // An invalid deployment setting must not break page rendering.
    }
  }
  return requestOrigin;
}

export function legacyDestination(url: URL): string | null {
  const path = url.pathname;
  const detail = /^\/(anime|character)\/(\d+)$/.exec(path);
  const isView = Object.values(VIEW_SEO).some(view => view.path === path);
  if (!detail && !isView) return null;

  const params = new URLSearchParams(url.search);
  let target = path;
  const view = params.get('view');
  if (path === '/' && view && Object.hasOwn(VIEW_SEO, view)) {
    target = VIEW_SEO[view as AppView].path;
  }
  for (const kind of ['anime', 'character']) {
    const raw = detail?.[1] === kind ? detail[2] : params.get(kind);
    if (raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0) {
      target = '/' + kind + '/' + Number(raw);
    }
  }
  if (target === path && !['anime','character','view'].some(key => params.has(key))) return null;
  for (const key of ['anime','character','view']) params.delete(key);
  return target + (params.size ? '?' + params.toString() : '');
}
