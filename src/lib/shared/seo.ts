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
    title: 'Latest Anime Releases & Episode Drops | EnterXEra Anime',
    description:
      'Track newly released anime episodes with verified titles, episode stills, resolution badges, and instant series metadata lookup.',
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
    title: 'About EnterXEra Anime — Metadata Sources & Mission',
    description:
      'Learn how EnterXEra Anime curates editorial overviews, watch-order guides, and live MyAnimeList, TMDB episode stills, and AnimeSchedule metadata.',
    path: '/about',
  },
  privacy: {
    title: 'Privacy Policy | EnterXEra Anime',
    description:
      'Read how EnterXEra Anime handles local browser storage, timezone formatting, and third-party services.',
    path: '/privacy',
  },
  terms: {
    title: 'Terms of Service | EnterXEra Anime',
    description:
      'Terms of Service and acceptable use guidelines for EnterXEra Anime.',
    path: '/terms',
  },
  dmca: {
    title: 'DMCA & Copyright Compliance | EnterXEra Anime',
    description:
      'Copyright compliance policy and takedown request instructions for EnterXEra Anime.',
    path: '/dmca',
  },
  contact: {
    title: 'Contact Us | EnterXEra Anime',
    description:
      'Get in touch with EnterXEra Anime for metadata corrections, copyright inquiries, or partnership questions.',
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
