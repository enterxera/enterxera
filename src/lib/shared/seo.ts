import type { AppView } from '../../types/anilist';

export interface RouteSeoMeta {
  title: string;
  description: string;
  path: string;
  image?: string;
}

export const DEFAULT_OG_IMAGE =
  '/assets/aistudio/enterxera_anime_logo_v2_1795659001765_7a258625.jpg';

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
  community: {
    title: 'Independent Anime Catalog & Community Studio | EnterXEra Anime',
    description:
      'Browse community-curated anime records, submit Wikidata-verified series metadata and original synopses, and sync your watchlist across devices.',
    path: '/community',
  },
  about: {
    title: 'About EnterXEra Anime — Metadata Sources & Mission',
    description:
      'Learn how EnterXEra Anime curates editorial overviews, watch-order guides, and live MyAnimeList, TMDB episode stills, and AnimeSchedule metadata.',
    path: '/about',
  },
  privacy: {
    title: 'Privacy Policy & Local Data Controls | EnterXEra Anime',
    description:
      'Review how EnterXEra Anime protects visitor privacy, manages localStorage watchlist/notes data, handles advertising cookies, and honors GDPR/CCPA rights.',
    path: '/privacy',
  },
  terms: {
    title: 'Terms of Service | EnterXEra Anime',
    description:
      'Terms of Service, acceptable use, intellectual property attribution, and liability disclaimers for EnterXEra Anime.',
    path: '/terms',
  },
  dmca: {
    title: 'DMCA Takedown & Copyright Compliance | EnterXEra Anime',
    description:
      'Official DMCA 17 U.S.C. § 512 compliance policy, designated copyright agent contact, and interactive takedown / counter-notice filing tool.',
    path: '/dmca',
  },
  contact: {
    title: 'Contact & Support Desk | EnterXEra Anime',
    description:
      'Submit metadata corrections, DMCA notices, privacy inquiries, or partnership questions to EnterXEra Anime.',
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
