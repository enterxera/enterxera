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
  fallbackSearchUrl?: string | null;
  isFiller?: boolean;
  isRecap?: boolean;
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

export interface AnimeAwardItem {
  ceremony: string;
  edition: number | null;
  year: number;
  category: string;
  result: 'winner' | 'nominee';
  detail?: string | null;
  source?: 'wikipedia' | 'wikidata' | 'manual';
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
  awards?: AnimeAwardItem[];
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
  fallbackSearchUrl?: string | null;
  regionalNotice?: string | null;
}

export interface AnimeExternalLinkItem {
  site: string;
  url: string;
  category: 'official' | 'social' | 'info' | 'streaming';
}

export interface EpisodeWatchProgressEntry {
  animeId: number;
  watchedEpisodes: number[];
  totalEpisodes: number | null;
  updatedAt: string;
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
  ageRating?: string | null;
  externalLinks?: AnimeExternalLinkItem[];
  themeSongs?: { openings: string[]; endings: string[] } | null;
  sourceMaterial?: {
    source: string | null;
    title?: string | null;
    format?: string | null;
    status?: string | null;
    volumes: number | null;
    chapters: number | null;
    malId?: number | null;
  } | null;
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
  animeTitle: string;
  mainSeriesTitle: string;
  seasonNumber: number | null;
  partNumber: number | null;
  seasonLabel: string | null;
  partLabel: string | null;
  episodeNumber: number | null;
  totalEpisodes?: number | null;
  episodeLabel: string | null;
  episodeTitle: string | null;
  episodeThumbnail: string | null;
  isEpisodeStill: boolean;
  thumbnailSource?: 'tmdb' | 'anizip' | 'anilist' | 'mal' | 'series-art' | null;
  isUpcoming?: boolean;
  isPremiere?: boolean;
  isFinale?: boolean;
  airingAt?: number | null;
  format?: string | null;
  duration?: number | null;
  streams?: string[];
  broadcastSource?: 'anilist-airing' | 'animeschedule';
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
  streamingEpisodesSeed?: Array<{
    title: string;
    thumbnail: string | null;
    url?: string;
    site?: string;
  }>;
}

export type ReleaseFeedSource = 'anilist-airing' | 'animeschedule' | 'official-hybrid';

export interface NewReleasesResponse {
  partial?: boolean;
  via: ReleaseFeedSource;
  totalFetched?: number;
  updatedAt: string;
  items: NewReleaseItem[];
  upcomingItems?: NewReleaseItem[];
}

export interface UserPublicProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  role: 'member' | 'moderator' | 'admin';
}

export interface AnimeReviewItem {
  id: string;
  animeId: number;
  authorUid: string;
  authorName: string;
  authorPhoto: string;
  rating: number;
  title: string;
  body: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface IndependentAnimeEntry {
  id: string;
  slug: string;
  malId: number;
  wikidataQid: string;
  title: string;
  romajiTitle: string;
  nativeTitle: string;
  format: AniListFormat;
  status: 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED' | 'CANCELLED';
  seasonYear: number;
  episodes: number;
  duration: number;
  studios: string[];
  genres: string[];
  coverImage: string;
  coverImageR2Key?: string;
  bannerImage: string;
  bannerImageR2Key?: string;
  officialSiteUrl: string;
  trailerYoutubeId: string;
  editorialSynopsis: string;
  submittedByUid: string;
  approvedByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CatalogSubmissionItem {
  id: string;
  targetEntryId: string;
  malId: number;
  wikidataQid: string;
  title: string;
  romajiTitle: string;
  nativeTitle: string;
  format: AniListFormat;
  status: 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED' | 'CANCELLED';
  seasonYear: number;
  episodes: number;
  duration: number;
  studios: string[];
  genres: string[];
  coverImage: string;
  coverImageR2Key?: string;
  bannerImage: string;
  bannerImageR2Key?: string;
  officialSiteUrl: string;
  trailerYoutubeId: string;
  editorialSynopsis: string;
  submitterUid: string;
  submitterName: string;
  moderationStatus: 'pending' | 'approved' | 'rejected';
  moderationNote: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WikidataLookupItem {
  wikidataQid: string;
  title: string;
  nativeTitle: string;
  description: string;
  malId: number;
  seasonYear: number | null;
  episodes: number | null;
  officialSiteUrl: string;
  studios: string[];
  wikimediaImage: string;
}

export interface CharacterVoiceActorEntry {
  id: number;
  name: string;
  nativeName: string | null;
  language: string;
  image: string | null;
  siteUrl: string | null;
  mediaTitles: string[];
}

export interface CharacterMediaAppearance {
  id: number;
  anilistId: number;
  malId: number | null;
  type: 'ANIME' | 'MANGA';
  title: string;
  romajiTitle: string;
  nativeTitle: string | null;
  format: string | null;
  status: string | null;
  seasonYear: number | null;
  averageScore: number | null;
  coverImage: string | null;
  coverColor: string | null;
  characterRole: string | null;
  popularity: number;
  siteUrl: string;
  voiceActors: Array<{
    id: number;
    name: string;
    nativeName: string | null;
    language: string;
    image: string | null;
    siteUrl: string | null;
  }>;
}

export interface CharacterDetail {
  id: number;
  name: string;
  nativeName: string | null;
  alternativeNames: string[];
  spoilerAliases: string[];
  image: string | null;
  imageMedium: string | null;
  description: string;
  gender: string | null;
  age: string | null;
  bloodType: string | null;
  dateOfBirth: {
    year: number | null;
    month: number | null;
    day: number | null;
  } | null;
  favourites: number;
  siteUrl: string;
  animeAppearances: CharacterMediaAppearance[];
  mangaAppearances: CharacterMediaAppearance[];
  voiceActors: CharacterVoiceActorEntry[];
  flagshipMedia: CharacterMediaAppearance | null;
}

export interface CharacterLoreEnrichment {
  characterId: number;
  qid: string | null;
  malCharacterId: number | null;
  abilities: string[];
  equipment: string[];
  occupations: string[];
  affiliations: string[];
  ranks: string[];
  clans: string[];
  creators: string[];
  mentors: string[];
  students: string[];
  eyeColor: string | null;
  hairColor: string | null;
  height: string | null;
  weight: string | null;
  originPlace: string | null;
  universe: string | null;
  wikipediaTitle: string | null;
  malFavorites: number | null;
  galleryImages: string[];
}

export interface MangaDetail {
  id: number;
  idMal: number | null;
  title: string;
  romajiTitle: string;
  nativeTitle: string | null;
  format: string | null;
  status: string | null;
  description: string;
  chapters: number | null;
  volumes: number | null;
  averageScore: number | null;
  popularity: number;
  favourites: number;
  startYear: number | null;
  endYear: number | null;
  genres: string[];
  coverImage: string | null;
  bannerImage: string | null;
  authors: Array<{ name: string; role: string }>;
  siteUrl: string;
  malUrl: string | null;
}
