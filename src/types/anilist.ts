export type AniListFormat = 'TV' | 'MOVIE' | 'OVA' | 'ONA' | 'SPECIAL' | 'TV_SHORT';

export type AppView =
  | 'home'
  | 'releases'
  | 'browse'
  | 'calendar'
  | 'studios'
  | 'about'
  | 'privacy'
  | 'terms'
  | 'dmca'
  | 'contact';

export type WatchStatus = 'Watching' | 'Completed' | 'Plan to Watch';

export interface AnimeTitle {
  english: string | null;
  romaji: string;
  native: string | null;
}

export interface AiringCountdown {
  airingAt: number;
  episode: number;
  timeUntilAiring: number;
}

export interface AnimeTrailer {
  id: string;
  site: string;
  thumbnail: string | null;
}

export interface AnimeStaffMember {
  id: number;
  role: string;
  name: string;
  nativeName: string | null;
}

export interface AnimeCharacterVoice {
  characterId: number;
  characterName: string;
  characterNative: string | null;
  characterImage: string | null;
  role: string;
  voiceActorName: string | null;
  voiceActorNative: string | null;
  voiceActorImage: string | null;
}

export interface AnimeRelationItem {
  id: number;
  relationType: string;
  title: string;
  format: string | null;
  episodes?: number | null;
  coverImage: string | null;
}

export interface StreamingEpisodeItem {
  title: string;
  thumbnail: string | null;
  url: string;
  site: string;
  overview?: string | null;
  runtime?: number | null;
  airingAt?: number | null;
  isUpcoming?: boolean;
  inSiteEmbedUrl?: string | null;
  inSiteProvider?: string | null;
}

export interface SeasonEpisodesResponse {
  id: number;
  title: string;
  titleLogo?: string | null;
  format: string;
  status: string;
  episodesCount: number | null;
  duration: number | null;
  sourceLabel: string;
  siteUrl: string;
  streamingProviders?: StreamingProviderItem[];
  episodes: StreamingEpisodeItem[];
}

export interface AnimeSummary {
  id: number;
  idMal: number | null;
  anilistId?: number | null;
  title: string;
  romajiTitle: string;
  nativeTitle: string | null;
  titleLogo?: string | null;
  format: string;
  status: string;
  description: string;
  season: string | null;
  seasonYear: number | null;
  episodes: number | null;
  duration: number | null;
  averageScore: number | null;
  meanScore: number | null;
  malScore?: number | null;
  malRank?: number | null;
  malPopularityRank?: number | null;
  malMembers?: number | null;
  malScoringUsers?: number | null;
  popularity: number;
  favourites: number;
  trending: number;
  genres: string[];
  source: string | null;
  coverImage: string | null;
  heroPoster?: string | null;
  coverColor: string | null;
  bannerImage: string | null;
  bannerSrcSet?: string | null;
  studios: string[];
  nextAiringEpisode: AiringCountdown | null;
  siteUrl: string;
}

export interface EditorialSynopsis {
  summary: string;
  productionBrief: string;
  watchOrderGuide: string;
  highlights: string[];
  generatedBy: 'EnterXEra Editorial Engine';
}

export interface YouTubeEpisodeVideo {
  videoId: string;
  title: string;
  thumbnail: string | null;
  episodeStart: number | null;
  episodeEnd: number | null;
  seasonEpisode?: number | null;
  embedUrl: string;
  watchUrl: string;
}

export interface StreamingProviderItem {
  id: string;
  site: string;
  displayName: string;
  url: string;
  accessTier: 'free' | 'freemium' | 'subscription';
  tierLabel: string;
  color: string | null;
  icon: string | null;
  language: string | null;
  youtubePlaylistId: string | null;
  youtubeChannelName: string | null;
  youtubePlaylistTitle: string | null;
  embedUrl: string | null;
  isTrailerOnly?: boolean;
  playlistVideos?: YouTubeEpisodeVideo[];
}

export interface AnimeDetail extends AnimeSummary {
  tags: Array<{ name: string; rank: number }>;
  trailer: AnimeTrailer | null;
  staff: AnimeStaffMember[];
  characters: AnimeCharacterVoice[];
  relations: AnimeRelationItem[];
  streamingEpisodes: StreamingEpisodeItem[];
  streamingProviders?: StreamingProviderItem[];
  recommendations: AnimeSummary[];
  editorialSynopsis?: EditorialSynopsis;
}

export interface WatchOrderStep {
  id: number;
  anilistId?: number | null;
  malId?: number | null;
  stepNumber: number;
  parallelLabel: string | null;
  title: string;
  romajiTitle: string;
  format: string;
  status: string;
  episodes: number | null;
  duration: number | null;
  season: string | null;
  seasonYear: number | null;
  startYear: number | null;
  startMonth: number | null;
  startDay: number | null;
  averageScore: number | null;
  coverImage: string | null;
  siteUrl: string;
  isCurrent: boolean;
  isUpcoming: boolean;
  relationToCurrent: string;
}

export interface WatchOrderCompanionItem {
  id: number;
  anilistId: number | null;
  malId: number | null;
  title: string;
  romajiTitle: string;
  format: string;
  status: string;
  episodes: number | null;
  duration: number | null;
  seasonYear: number | null;
  averageScore: number | null;
  coverImage: string | null;
  relationType:
    | 'MOVIE'
    | 'OVA'
    | 'ONA'
    | 'SPECIAL'
    | 'TV SPECIAL'
    | 'SIDE STORY'
    | 'SPIN OFF'
    | 'ALTERNATIVE'
    | 'SUMMARY'
    | 'PARENT'
    | 'OTHER';
  relatedToTitle: string;
  isCurrent: boolean;
  inMainOrder?: boolean;
}

export interface WatchOrderResponse {
  animeId: number;
  anchorMalId?: number | null;
  anchorAnilistId?: number | null;
  franchiseTitle: string;
  isStandalone: boolean;
  ordersDiffer: boolean;
  defaultOrder: 'release' | 'chronological';
  attachedViaParentTitle: string | null;
  releaseOrder: WatchOrderStep[];
  chronologicalOrder: WatchOrderStep[];
  movies: WatchOrderCompanionItem[];
  ovas: WatchOrderCompanionItem[];
  onas: WatchOrderCompanionItem[];
  specials: WatchOrderCompanionItem[];
  sideStories: WatchOrderCompanionItem[];
  alternatives: WatchOrderCompanionItem[];
  summaries: WatchOrderCompanionItem[];
  companions: WatchOrderCompanionItem[];
}

export interface AiringScheduleItem {
  id: number;
  airingAt: number;
  episode: number;
  media: AnimeSummary;
}

export type CalendarAirType = 'sub' | 'raw' | 'dub';

export interface AnimeScheduleCalendarItem {
  id: string;
  route: string;
  title: string;
  romajiTitle: string;
  nativeTitle: string | null;
  airingAt: number;
  episode: number;
  totalEpisodes: number | null;
  lengthMin: number | null;
  format: string;
  season: string | null;
  coverImage: string | null;
  dominantColor: string | null;
  averageScore: number | null;
  trackedCount: number;
  studios: string[];
  genres: string[];
  streams: string[];
  subExists: boolean;
  dubExists: boolean;
  airType: CalendarAirType;
  isDelayed: boolean;
  delayedUntil: string | null;
  hasAired: boolean;
}

export interface AnimeScheduleCalendarResponse {
  source: 'animeschedule-v3' | 'animeschedule-timetable';
  airType: CalendarAirType;
  updatedAt: string;
  items: AnimeScheduleCalendarItem[];
}

export interface StudioMediaPreview {
  id: number;
  title: string;
  coverImage: string | null;
  averageScore: number | null;
  seasonYear: number | null;
  format: string | null;
}

export interface AniListStudioItem {
  id: number;
  name: string;
  favourites: number;
  isAnimationStudio: boolean;
  siteUrl: string;
  logoUrl?: string | null;
  topMedia: StudioMediaPreview[];
}

export interface StudiosPageResponse {
  page: number;
  perPage: number;
  hasNextPage: boolean;
  totalEstimated: number;
  items: AniListStudioItem[];
}

export interface HomeFeedResponse {
  trending: AnimeSummary[];
  simulcasts: AnimeSummary[];
  topRated: AnimeSummary[];
  upcoming: AnimeSummary[];
  source: string;
}

export interface CatalogPageResponse {
  pageInfo: {
    total: number;
    currentPage: number;
    lastPage: number;
    hasNextPage: boolean;
  };
  items: AnimeSummary[];
}

export interface WatchlistEntry {
  id: number;
  title: string;
  coverImage: string | null;
  format: string;
  averageScore: number | null;
  status: WatchStatus;
  addedAt: string;
}

export interface GlobalSearchSuggestion {
  id: string;
  malId: number | null;
  tmdbId: number | null;
  anilistId: number | null;
  mediaType: 'TV' | 'MOVIE';
  title: string;
  originalTitle: string | null;
  releaseYear: number | null;
  posterImage: string | null;
  score: number | null;
  overview: string | null;
  source: 'mal' | 'tmdb' | 'anilist';
}

export interface GlobalSearchResponse {
  query: string;
  source: 'mal' | 'tmdb' | 'anilist';
  items: GlobalSearchSuggestion[];
  needsClientFallback?: boolean;
}

export interface NewReleaseItem {
  id: string;
  rawTitle: string;
  animeTitle: string;
  mainSeriesTitle: string;
  releaseGroup: string | null;
  seasonNumber: number | null;
  partNumber: number | null;
  seasonLabel: string | null;
  partLabel: string | null;
  episodeNumber: number | null;
  episodeLabel: string | null;
  episodeTitle: string | null;
  episodeThumbnail: string | null;
  isEpisodeStill: boolean;
  thumbnailSource?: 'tmdb' | 'anizip' | 'anilist' | 'mal' | 'series-art' | null;
  isUpcoming?: boolean;
  airingAt?: number | null;
  resolution: string | null;
  videoCodec: string | null;
  audioType: 'English Dub' | 'Dual Audio' | 'Multi-Sub' | 'Sub' | null;
  sourceTag: string | null;
  pubDate: string;
  publishedAt: number;
  category: string;
  anime: {
    id: number;
    anilistId?: number | null;
    title: string;
    romajiTitle: string;
    coverImage: string | null;
    bannerImage: string | null;
    coverColor: string | null;
    format: string;
    averageScore: number | null;
    seasonYear: number | null;
    studios: string[];
    nextAiringEpisode?: AiringCountdown | null;
  } | null;
}

export interface NewReleasesResponse {
  via: 'apps-script' | 'nyaa-direct';
  scriptConfigured: boolean;
  uploader?: string | null;
  totalFetched?: number;
  updatedAt: string;
  items: NewReleaseItem[];
  upcomingItems?: NewReleaseItem[];
}

export interface ParsedNyaaReleaseEntry {
  id: string;
  rawTitle: string;
  animeTitle: string;
  releaseGroup: string | null;
  seasonNumber: number | null;
  partNumber: number | null;
  yearHint: number | null;
  episodeNumber: number | null;
  episodeLabel: string | null;
  resolution: string | null;
  videoCodec: string | null;
  audioType: 'English Dub' | 'Dual Audio' | 'Multi-Sub' | 'Sub' | null;
  sourceTag: string | null;
  pubDate: string;
  publishedAt: number;
  category: string;
  seriesKey: string;
}

export interface ParsedNyaaReleasesResponse {
  via: 'apps-script' | 'nyaa-direct';
  scriptConfigured: boolean;
  uploader?: string | null;
  totalFetched: number;
  updatedAt: string;
  entries: ParsedNyaaReleaseEntry[];
  seriesRequests: Array<{
    key: string;
    animeTitle: string;
    seasonNumber: number | null;
    partNumber: number | null;
    yearHint: number | null;
  }>;
}

