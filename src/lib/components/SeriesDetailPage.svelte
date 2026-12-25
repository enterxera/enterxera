<script lang="ts">
  import {episodeCardImage, repeatedStills} from '../shared/episodeArt';
  import RegionGuide from './RegionGuide.svelte';
  import {preferences} from '../preferences';
  import ScrollRail from './ScrollRail.svelte';
  import {
    ArrowLeft,
    ArrowUpDown,
    Award,
    BookOpen,
    Bookmark,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Circle,
    Clock,
    ExternalLink,
    Film,
    Filter,
    Globe,
    HelpCircle,
    Layers,
    Play,
    Search,
    Share2,
    ShieldCheck,
    Star,
    Trophy,
    Users,
    X,
  } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import RichSynopsis from './RichSynopsis.svelte';

  function hasCustomRichSynopsis(text?: string | null): boolean {
    return /<(html|style|div|section|table|details|h[1-6]|ul|ol|p|blockquote)\b|<!doctype|\|\|/i.test(text || '');
  }
  import { lockBodyScroll, portal } from '../actions/portal';
  import {
    fetchSeasonEpisodesFromBrowser,
    repairSeasonStills,
    fetchWatchOrderFromBrowser,
    loadSeriesDossierWithSnapshot,
    persistAnimePageSnapshot,
  } from '../anilistClient';
  import type { AnimePageSnapshot } from '../shared/animeSnapshot';
  import {
    buildOfficialYouTubeSearchUrl,
    buildPlatformSearchFallbackUrl,
    cleanAnimeTitleForSearch,
    isGuidePlaceholderEpisode,
    pickPrimaryWatchProvider,
  } from '../shared/streamingHelpers';
  import { watchImg, episodeImage } from '../utils/imgAction';
  import { splitTitleSeasonPart } from '../utils/titleLogo';
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import AnimeReviewsSection from './AnimeReviewsSection.svelte';
  import FrameVMaxReviewsSection from './FrameVMaxReviewsSection.svelte';
  import CountdownClock from './CountdownClock.svelte';
  import MalBrandLogo from './MalBrandLogo.svelte';
  import MangaDossierModal from './MangaDossierModal.svelte';
  import WatchOrderSection from './WatchOrderSection.svelte';
  import WhereToWatchSection from './WhereToWatchSection.svelte';
  import YouTubeRegionPlayer from './YouTubeRegionPlayer.svelte';
  import { authStore } from '../stores/authStore.svelte';
  import {
    loadCloudSeriesNote,
    saveCloudSeriesNote,
    saveEpisodeWatchProgress,
    subscribeEpisodeProgress,
  } from '../communityStore';
  import type {
    AnimeDetail,
    AnimeSummary,
    EpisodeWatchProgressEntry,
    SeasonEpisodesResponse,
    WatchOrderResponse,
    WatchStatus,
  } from '../../types/anilist';

  interface Props {
    animeId: number;
    watchStatus: WatchStatus | null;
    watchlistIds: Set<number>;
    onBack: () => void;
    onSelectAnimeId: (id: number) => void;
    onSelectTag: (name: string) => void;
    onSelectCharacterId?: (characterId: number) => void;
    onDetailLoaded?: (detail: AnimeDetail) => void;
    onSetWatchStatus: (work: AnimeSummary, status: WatchStatus | null) => void;
    onToggleWatchlist: (work: AnimeSummary) => void;
  }

  let {
    animeId,
    watchStatus,
    watchlistIds,
    onBack,
    onSelectAnimeId,
    onSelectTag,
    onSelectCharacterId,
    onDetailLoaded,
    onSetWatchStatus,
    onToggleWatchlist,
  }: Props = $props();

  let detail = $state<AnimeDetail | null>(null);
  let loading = $state(true);
  let errorMsg = $state<string | null>(null);

  let showTrailer = $state(false);
  let showReferenceBlurb = $state(false);
  let showAllNominations = $state(false);
  let showAllThemes = $state(false);
  const EPISODE_PAGE_SIZE = 48;
  let episodeSortAsc = $state(true);
  let showAllEpisodes = $state(false);
  let rangeRail = $state<HTMLDivElement>();
  $effect(() => {
    const rail = rangeRail;
    const active = rail?.children[safeEpisodePage] as HTMLElement | undefined;
    if (!active || !rail) return;
    const rect = active.getBoundingClientRect();
    const viewport = rail.getBoundingClientRect();
    if (rect.left < viewport.left || rect.right > viewport.right) {
      rail.scrollBy({
        left: rect.left - viewport.left + (rect.width - viewport.width) / 2,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      });
    }
  });
  let episodePage = $state(0);
  let activeSubTab = $state<'cast' | 'staff' | 'relations'>('cast');
  let activeSection = $state<string>('detail-overview');
  let statusMenuOpen = $state(false);
  let statusMenuContainer = $state<HTMLDivElement | null>(null);
  let seasonMenuOpen = $state(false);
  let seasonMenuContainer = $state<HTMLDivElement | null>(null);
  let mobileSeasonSheetEl = $state<HTMLDivElement | null>(null);
  let activeEpisodeSeasonId = $state<number>(0);
  let seasonEpisodesData = $state<SeasonEpisodesResponse | null>(null);
  let loadingSeasonEpisodes = $state(false);
  let enrichingEpisodes = $state(false);
  let seasonEpisodesError = $state<string | null>(null);
  let copiedShare = $state(false);
  let bannerFailedMap = $state<Record<string, boolean>>({});
  let bannerLoadedMap = $state<Record<string, boolean>>({});
  let posterFailedMap = $state<Record<string, boolean>>({});
  let posterLoadedMap = $state<Record<string, boolean>>({});
  let logoFailedMap = $state<Record<string, boolean>>({});
  let logoLoadedMap = $state<Record<string, boolean>>({});
  let episodeFailedMap = $state<Record<string, boolean>>({});
  let personalNote = $state('');
  let noteSaved = $state(false);
  let seasonRequestSeq = 0;
  let watchOrder = $state<WatchOrderResponse | null>(null);
  let loadingWatchOrder = $state(true);
  let watchOrderError = $state<string | null>(null);
  let watchOrderRequestSeq = 0;
  let activeEmbedId = $state<string | null>(null);
  let activeEpisodeIndex = $state<number | null>(null);
  let currentSnapshot = $state<AnimePageSnapshot | null>(null);
  let expandedTagsFor = $state<number | null>(null);
  let episodeQuery = $state('');
  let episodeFilter = $state<'all' | 'canon' | 'filler'>('all');
  let episodeProgressMap = $state<Record<string, EpisodeWatchProgressEntry>>({});
  let framevmaxReviewMap = $state<Record<number, { episode: number; youtubeId: string; url: string; quality: string }>>({});
  let selectedReviewEp = $state<number | null>(null);

  $effect(() => {
    const targetMalId = Number(activeEpisodeSeasonId || detail?.id || 0);
    if (!targetMalId) return;
    let cancelled = false;
    fetch(`/api/video-reviews?malId=${targetMalId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const nextMap: Record<number, { episode: number; youtubeId: string; url: string; quality: string }> = {};
        if (data && Array.isArray(data.episodes)) {
          for (const item of data.episodes) {
            if (item && Number.isFinite(Number(item.episode)) && item.youtubeId) {
              nextMap[Number(item.episode)] = item;
            }
          }
        }
        framevmaxReviewMap = nextMap;
      })
      .catch(() => {
        if (!cancelled) framevmaxReviewMap = {};
      });
    return () => {
      cancelled = true;
    };
  });

  function watchEpisodeReview(epNum: number) {
    selectedReviewEp = epNum;
    const el = document.getElementById('framevmax-reviews');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  let sourceMangaModalOpen = $state(false);
  let sourceMangaTarget = $state<{
    malId?: number | null;
    title?: string | null;
  } | null>(null);

  $effect(() => {
    return subscribeEpisodeProgress(authStore.user?.uid, (map) => {
      episodeProgressMap = map;
    });
  });

  const NOTES_STORAGE_KEY = 'enterxera_series_notes_v1';

  function loadNoteForId(id: number): string {
    if (typeof window === 'undefined') return '';
    try {
      const raw = localStorage.getItem(NOTES_STORAGE_KEY);
      if (!raw) return '';
      const map = JSON.parse(raw) as Record<string, string>;
      return map[String(id)] ?? '';
    } catch {
      return '';
    }
  }

  async function savePersonalNote() {
    if (typeof window === 'undefined' || !detail) return;
    try {
      const raw = localStorage.getItem(NOTES_STORAGE_KEY);
      const map: Record<string, string> = raw ? JSON.parse(raw) : {};
      const trimmed = personalNote.trim();
      if (trimmed) {
        map[String(detail.id)] = trimmed;
      } else {
        delete map[String(detail.id)];
      }
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(map));
      if (authStore.user) {
        await saveCloudSeriesNote(authStore.user.uid, detail.id, trimmed);
      }
      noteSaved = true;
      setTimeout(() => (noteSaved = false), 1800);
    } catch {
      // Ignore storage quota errors
    }
  }

  $effect(() => {
    const id = animeId;
    let cancelled = false;

    seasonRequestSeq += 1;
    detail = null;
    loading = true;
    errorMsg = null;
    showTrailer = false;
    showReferenceBlurb = false;
    showAllNominations = false;
    showAllThemes = false;
    showAllEpisodes = false;
    episodePage = 0;
    episodeQuery = '';
    episodeFilter = 'all';
    sourceMangaModalOpen = false;
    sourceMangaTarget = null;
    statusMenuOpen = false;
    seasonMenuOpen = false;
    activeSection = 'detail-overview';
    activeEpisodeSeasonId = id;
    seasonEpisodesData = null;
    loadingSeasonEpisodes = false;
    enrichingEpisodes = true;
    seasonEpisodesError = null;
    bannerFailedMap = {};
    bannerLoadedMap = {};
    posterFailedMap = {};
    posterLoadedMap = {};
    logoFailedMap = {};
    logoLoadedMap = {};
    episodeFailedMap = {};
    personalNote = loadNoteForId(id);
    if (authStore.user) {
      loadCloudSeriesNote(authStore.user.uid, id)
        .then((cloudNote) => {
          if (!cancelled && cloudNote !== null) {
            personalNote = cloudNote;
          }
        })
        .catch(() => {});
    }
    noteSaved = false;

    loadingWatchOrder = true;
    watchOrderError = null;
    watchOrder = null;
    activeEmbedId = null;
    activeEpisodeIndex = null;
    currentSnapshot = null;
    const woSeq = ++watchOrderRequestSeq;

    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }

    loadSeriesDossierWithSnapshot(id, {
      isCancelled: () => cancelled,
      onSnapshot: (snap) => {
        if (!cancelled) {
          currentSnapshot = snap;
        }
      },
      onDetail: (data, meta) => {
        if (!cancelled) {
          detail = data;
          loading = false;
          if (meta.isFinal) {
            enrichingEpisodes = false;
          }
          onDetailLoaded?.(data);
        }
      },
      onWatchOrder: (data) => {
        if (!cancelled && woSeq === watchOrderRequestSeq) {
          watchOrder = data;
          loadingWatchOrder = false;
        }
      },
      onWatchOrderError: (err) => {
        if (!cancelled && woSeq === watchOrderRequestSeq && !watchOrder) {
          watchOrderError =
            err instanceof Error ? err.message : 'Failed to resolve franchise watch order';
          loadingWatchOrder = false;
        }
      },
    }).catch((err) => {
      if (!cancelled) {
        if (!detail) {
          errorMsg = err instanceof Error ? err.message : 'Failed to load series details';
        }
        loading = false;
        enrichingEpisodes = false;
        if (woSeq === watchOrderRequestSeq && !watchOrder) {
          loadingWatchOrder = false;
        }
      }
    });

    return () => {
      cancelled = true;
    };
  });

  async function retryWatchOrder() {
    const id = animeId;
    const woSeq = ++watchOrderRequestSeq;
    loadingWatchOrder = true;
    watchOrderError = null;
    try {
      const data = await fetchWatchOrderFromBrowser(id, { bypassCache: true });
      if (woSeq === watchOrderRequestSeq) {
        watchOrder = data;
        loadingWatchOrder = false;
        if (detail) {
          void persistAnimePageSnapshot({
            malId: id,
            detail,
            watchOrder: data,
            existingSnapshot: currentSnapshot,
            isComplete: true,
          });
        }
      }
    } catch (err) {
      if (woSeq === watchOrderRequestSeq) {
        watchOrderError =
          err instanceof Error ? err.message : 'Failed to resolve franchise watch order';
        loadingWatchOrder = false;
      }
    }
  }

  function formatSeasonLabel(d: AnimeDetail): string {
    if (d.season && d.seasonYear) {
      return `${d.season.charAt(0) + d.season.slice(1).toLowerCase()} ${d.seasonYear}`;
    }
    return d.seasonYear ? String(d.seasonYear) : 'Ongoing Index';
  }

  function formatSourceType(raw?: string | null): string {
    if (!raw) return 'Original';
    return raw
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function formatShortAgeRating(raw?: string | null): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const prefix = trimmed.split(' - ')[0]?.trim();
    return prefix || trimmed;
  }

  function parseThemeSongEntry(raw: string, fallbackIndex: number): {
    indexLabel: string;
    title: string;
    artist: string | null;
    episodesNote: string | null;
  } {
    let text = raw.trim();
    let indexNum = fallbackIndex + 1;

    const numPrefix = text.match(/^(?:S\d+\s+)?#?(\d+)\s*:\s*(.+)$/i);
    if (numPrefix) {
      indexNum = Number(numPrefix[1]) || indexNum;
      text = numPrefix[2].trim();
    }

    let episodesNote: string | null = null;
    const epMatch = text.match(/\((eps?[^)]+)\)\s*$/i);
    if (epMatch) {
      episodesNote = epMatch[1].trim();
      text = text.slice(0, epMatch.index).trim();
    }

    let title = text;
    let artist: string | null = null;
    const quotedByMatch = text.match(/^"([^"]+)"\s+by\s+(.+)$/i);
    if (quotedByMatch) {
      title = quotedByMatch[1].trim();
      artist = quotedByMatch[2].trim();
    } else {
      const byMatch = text.match(/^(.+?)\s+by\s+(.+)$/i);
      if (byMatch) {
        title = byMatch[1].replace(/^"|"$/g, '').trim();
        artist = byMatch[2].trim();
      } else {
        title = title.replace(/^"|"$/g, '').trim();
      }
    }

    return {
      indexLabel: String(indexNum).padStart(2, '0'),
      title,
      artist,
      episodesNote,
    };
  }

  let openingThemes = $derived(detail?.themeSongs?.openings ?? []);
  let endingThemes = $derived(detail?.themeSongs?.endings ?? []);
  let hasThemeSongs = $derived(openingThemes.length > 0 || endingThemes.length > 0);

  function scrollToEpisodes() {
    const el = document.getElementById('detail-episodes');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function scrollToWhereToWatch() {
    const el = document.getElementById('detail-where-to-watch');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function watchFreePlaylist(providerId: string) {
    activeEpisodeIndex = null;
    activeEmbedId = providerId;
    const el = document.getElementById('detail-where-to-watch');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let primaryFreeStream = $derived(
    (detail?.streamingProviders ?? []).find(
      (p) => p.accessTier === 'free' && !p.isTrailerOnly && Boolean(p.embedUrl)
    ) ?? null
  );

  let primaryWatchProvider = $derived(
    pickPrimaryWatchProvider(detail?.streamingProviders ?? [])
  );

  let activeStreamingProviders = $derived(
    activeEpisodeSeasonId === detail?.id
      ? (detail?.streamingProviders ?? [])
      : (seasonEpisodesData?.streamingProviders ?? detail?.streamingProviders ?? [])
  );

  let activeDirectPlatforms = $derived(
    activeStreamingProviders.filter((p) => !p.isTrailerOnly)
  );

  function scrollToWatchOrder() {
    const el = document.getElementById('detail-watch-order');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function scrollToAwards() {
    const el = document.getElementById('detail-awards');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function scrollToSection(sectionId: string) {
    activeSection = sectionId;
    const el = document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function formatAwardEditionLabel(ceremony: string, edition: number | null, year: number): string {
    if (!edition) return `${ceremony} · ${year}`;
    const mod100 = edition % 100;
    let suffix = 'th';
    if (mod100 < 11 || mod100 > 13) {
      if (edition % 10 === 1) suffix = 'st';
      else if (edition % 10 === 2) suffix = 'nd';
      else if (edition % 10 === 3) suffix = 'rd';
    }
    return `${edition}${suffix} ${ceremony} · ${year}`;
  }

  let awardsList = $derived(detail?.awards ?? []);
  let awardWins = $derived(awardsList.filter((a) => a.result === 'winner'));
  let awardNominations = $derived(awardsList.filter((a) => a.result === 'nominee'));

  let heroAwardBadge = $derived.by(() => {
    if (awardsList.length === 0) return null;

    const sortedWins = [...awardWins].sort((a, b) => {
      const aCr = /crunchyroll/i.test(a.ceremony) ? 1 : 0;
      const bCr = /crunchyroll/i.test(b.ceremony) ? 1 : 0;
      if (b.year !== a.year) return b.year - a.year;
      return bCr - aCr;
    });

    if (sortedWins.length > 0) {
      const top = sortedWins[0];
      let label: string;
      if (/crunchyroll/i.test(top.ceremony)) {
        label = `${top.year} Anime Awards Winner`;
      } else if (/japan academy/i.test(top.ceremony)) {
        label = `${top.year} Japan Academy Prize Winner`;
      } else {
        label = `${top.year} ${top.ceremony} Winner`;
      }
      return {
        label,
        isWinner: true,
        winsCount: awardWins.length,
        nominationsCount: awardNominations.length,
        totalCount: awardsList.length,
      };
    }

    const sortedNoms = [...awardNominations].sort((a, b) => {
      const aCr = /crunchyroll/i.test(a.ceremony) ? 1 : 0;
      const bCr = /crunchyroll/i.test(b.ceremony) ? 1 : 0;
      if (b.year !== a.year) return b.year - a.year;
      return bCr - aCr;
    });

    const topNom = sortedNoms[0];
    let label: string;
    if (/crunchyroll/i.test(topNom.ceremony)) {
      label = `${topNom.year} Anime Awards Nominee`;
    } else if (/japan academy/i.test(topNom.ceremony)) {
      label = `${topNom.year} Japan Academy Prize Nominee`;
    } else {
      label = `${topNom.year} ${topNom.ceremony} Nominee`;
    }
    return {
      label,
      isWinner: false,
      winsCount: 0,
      nominationsCount: awardNominations.length,
      totalCount: awardsList.length,
    };
  });

  let groupedAwards = $derived.by(() => {
    if (awardsList.length === 0) return [];
    const groups = new Map<
      string,
      {
        key: string;
        heading: string;
        year: number;
        wins: typeof awardsList;
        nominations: typeof awardsList;
      }
    >();

    for (const item of awardsList) {
      const key = `${item.year}|${item.ceremony}|${item.edition ?? ''}`;
      let grp = groups.get(key);
      if (!grp) {
        grp = {
          key,
          heading: formatAwardEditionLabel(item.ceremony, item.edition ?? null, item.year),
          year: item.year,
          wins: [],
          nominations: [],
        };
        groups.set(key, grp);
      }
      if (item.result === 'winner') {
        grp.wins.push(item);
      } else {
        grp.nominations.push(item);
      }
    }

    return [...groups.values()].sort((a, b) => b.year - a.year);
  });

  async function copyShareUrl() {
    if (typeof window === 'undefined' || !detail) return;
    const shareUrl = `${window.location.origin}/anime/${detail.id}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      copiedShare = true;
      setTimeout(() => (copiedShare = false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  }

  interface SeasonSwitcherOption {
    id: number;
    relationType: string;
    title: string;
    format: string | null;
    episodes: number | null;
    coverImage: string | null;
    isCurrent: boolean;
  }

  let franchiseRelations = $derived.by(() => {
    if (!detail) return [];
    return detail.relations.filter((r) =>
      ['PREQUEL', 'SEQUEL', 'SIDE STORY', 'PARENT STORY', 'SPIN OFF', 'ALTERNATIVE'].includes(
        r.relationType
      )
    );
  });

  let seasonSwitcherOptions = $derived.by((): SeasonSwitcherOption[] => {
    if (!detail) return [];
    const seen = new Set<number>([detail.id]);
    const currentOption: SeasonSwitcherOption = {
      id: detail.id,
      relationType: 'CURRENT SERIES',
      title: detail.title,
      format: detail.format,
      episodes: detail.episodes,
      coverImage: detail.coverImage,
      isCurrent: true,
    };
    const relatedOptions: SeasonSwitcherOption[] = [];
    for (const rel of franchiseRelations) {
      if (seen.has(rel.id)) continue;
      seen.add(rel.id);
      relatedOptions.push({
        id: rel.id,
        relationType: rel.relationType,
        title: rel.title,
        format: rel.format,
        episodes: rel.episodes ?? null,
        coverImage: rel.coverImage,
        isCurrent: false,
      });
    }
    return [currentOption, ...relatedOptions];
  });

  let activeSeasonOption = $derived(
    seasonSwitcherOptions.find((opt) => opt.id === activeEpisodeSeasonId) ??
      seasonSwitcherOptions[0] ??
      null
  );

  async function selectEpisodeSeason(seasonId: number, forceReload = false) {
    seasonMenuOpen = false;
    if (!detail) return;
    if (!forceReload && seasonId === activeEpisodeSeasonId && !seasonEpisodesError) return;

    activeEpisodeSeasonId = seasonId;
    activeEpisodeIndex = null;
    showAllEpisodes = false;
    episodePage = 0;
    episodeQuery = '';
    episodeFilter = 'all';
    seasonEpisodesError = null;

    if (seasonId === detail.id) {
      seasonRequestSeq += 1;
      seasonEpisodesData = null;
      loadingSeasonEpisodes = false;
      return;
    }

    const reqSeq = ++seasonRequestSeq;
    loadingSeasonEpisodes = true;

    try {
      let data = await fetchSeasonEpisodesFromBrowser(seasonId, forceReload);
      if (reqSeq === seasonRequestSeq && detail) {
        seasonEpisodesData = data;
        loadingSeasonEpisodes = false;
        // Show saved JSON while repairing only missing or duplicated artwork.
        const repaired = await repairSeasonStills(data).catch(() => null);
        if (reqSeq !== seasonRequestSeq || !detail) return;
        if (repaired) {
          data = repaired;
          seasonEpisodesData = repaired;
        }
        const key = String(seasonId);
        const existingSeason = currentSnapshot?.seasonEpisodes?.[key];
        if (!existingSeason || existingSeason.episodes.length !== data.episodes.length ||
            data.episodes.some((ep, i) => ep.thumbnail !== existingSeason.episodes[i]?.thumbnail)) {
          const nextSeasons = {
            ...(currentSnapshot?.seasonEpisodes ?? {}),
            [key]: data,
          };
          void persistAnimePageSnapshot({
            malId: detail.id,
            detail,
            watchOrder,
            seasonEpisodes: nextSeasons,
            existingSnapshot: currentSnapshot,
            isComplete: Boolean(watchOrder),
          });
        }
      }
    } catch (err) {
      if (reqSeq === seasonRequestSeq) {
        seasonEpisodesData = null;
        seasonEpisodesError =
          err instanceof Error ? err.message : 'Unable to fetch season episodes';
        loadingSeasonEpisodes = false;
      }
    }
  }

  let displayMalScore = $derived(
    detail?.malScore ??
      (detail?.averageScore ? Number((detail.averageScore / 10).toFixed(2)) : null)
  );
  let starScore = $derived(
    displayMalScore ? displayMalScore / 2 : detail?.averageScore ? detail.averageScore / 20 : 0
  );
  let scoreProgressPct = $derived(
    displayMalScore
      ? Math.min(100, Math.max(0, displayMalScore * 10))
      : (detail?.averageScore ?? 0)
  );
  let displayMalMembers = $derived(detail?.malMembers ?? detail?.popularity ?? null);
  let displayMalRaters = $derived(detail?.malScoringUsers ?? null);
  let displayMalRank = $derived(detail?.malRank ?? null);
  let displayMalPopularityRank = $derived(detail?.malPopularityRank ?? null);

  let activeEpisodesList = $derived.by(() => {
    if (!detail) return [];
    if (activeEpisodeSeasonId === detail.id) {
      return detail.streamingEpisodes;
    }
    return seasonEpisodesData?.episodes ?? [];
  });

  const duplicateArt = $derived(repeatedStills(activeEpisodesList));
  let trackedSeasonAnimeId = $derived(activeEpisodeSeasonId || detail?.id || animeId);

  let watchedEpisodeSet = $derived(
    new Set(episodeProgressMap[String(trackedSeasonAnimeId)]?.watchedEpisodes ?? [])
  );

  let hasFillerMetadata = $derived(
    activeEpisodesList.some((ep) => Boolean(ep.isFiller || ep.isRecap))
  );

  let canonEpisodeCount = $derived(
    activeEpisodesList.filter((ep) => !ep.isFiller && !ep.isRecap).length
  );

  let fillerEpisodeCount = $derived(
    activeEpisodesList.filter((ep) => Boolean(ep.isFiller || ep.isRecap)).length
  );

  let indexedStreamingEpisodes = $derived.by(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    const isFinished = detail?.status === 'FINISHED';
    const nextEp =
      detail?.nextAiringEpisode && detail.nextAiringEpisode.airingAt > nowSec
        ? detail.nextAiringEpisode
        : null;
    return activeEpisodesList.map((ep, idx) => {
      const epNum = idx + 1;
      let liveIsUpcoming = Boolean(ep.isUpcoming);
      if (isFinished) {
        liveIsUpcoming = false;
      } else if (nextEp && detail?.status === 'RELEASING') {
        liveIsUpcoming = epNum >= nextEp.episode;
      } else if (typeof ep.airingAt === 'number' && ep.airingAt > 0) {
        liveIsUpcoming = ep.airingAt > nowSec;
      }
      return {
        ...ep,
        isUpcoming: liveIsUpcoming,
        epNum,
        originalIndex: idx,
      };
    });
  });

  let filteredStreamingEpisodes = $derived.by(() => {
    const query = episodeQuery.trim().toLowerCase();
    const number = query.match(/^(?:ep(?:isode)?\s*|#)?(\d+)$/);
    return indexedStreamingEpisodes.filter((ep) => {
      const extra = ep.isFiller || ep.isRecap;
      if (episodeFilter === 'canon' && extra) return false;
      if (episodeFilter === 'filler' && !extra) return false;
      if (!query) return true;
      if (number) return ep.epNum === Number(number[1]);
      if ($preferences.shield && !watchedEpisodeSet.has(ep.epNum)) return false;
      return ep.title?.toLowerCase().includes(query);
    });
  });

  let sortedStreamingEpisodes = $derived.by(() => {
    const list = filteredStreamingEpisodes;
    if (episodeSortAsc) {
      return list;
    }
    // Descending sort (Newest first): Keep released/aired episodes newest-first at top, but pin upcoming/unreleased episodes at the very bottom
    const aired = list.filter((e) => !e.isUpcoming).reverse();
    const upcoming = list.filter((e) => e.isUpcoming);
    return [...aired, ...upcoming];
  });

  let isPaginatedEpisodes = $derived(sortedStreamingEpisodes.length > EPISODE_PAGE_SIZE);

  let episodeRangeBatches = $derived.by(() => {
    if (!isPaginatedEpisodes) return [];
    const total = sortedStreamingEpisodes.length;
    const pageCount = Math.ceil(total / EPISODE_PAGE_SIZE);
    return Array.from({ length: pageCount }, (_, pageIdx) => {
      const start = pageIdx * EPISODE_PAGE_SIZE;
      const end = Math.min(total, start + EPISODE_PAGE_SIZE);
      const firstEp = sortedStreamingEpisodes[start]?.epNum ?? start + 1;
      const lastEp = sortedStreamingEpisodes[end - 1]?.epNum ?? end;
      return {
        pageIdx,
        label: firstEp === lastEp ? `EP ${firstEp}` : `EP ${firstEp}–${lastEp}`,
      };
    });
  });

  let safeEpisodePage = $derived(
    episodeRangeBatches.length > 0
      ? Math.min(episodePage, episodeRangeBatches.length - 1)
      : 0
  );

  let orderedStreamingEpisodes = $derived.by(() => {
    if (isPaginatedEpisodes) {
      const start = safeEpisodePage * EPISODE_PAGE_SIZE;
      return sortedStreamingEpisodes.slice(start, start + EPISODE_PAGE_SIZE);
    }
    return showAllEpisodes ? sortedStreamingEpisodes : sortedStreamingEpisodes.slice(0, 12);
  });

  let activeEpisodePlayer = $derived.by(() => {
    if (activeEpisodeIndex === null) return null;
    const ep = activeEpisodesList[activeEpisodeIndex];
    if (!ep?.inSiteEmbedUrl) return null;
    return {
      ...ep,
      epNum: activeEpisodeIndex + 1,
      index: activeEpisodeIndex,
      hasPrev: activeEpisodeIndex > 0 && Boolean(activeEpisodesList[activeEpisodeIndex - 1]?.inSiteEmbedUrl),
      hasNext:
        activeEpisodeIndex < activeEpisodesList.length - 1 &&
        Boolean(activeEpisodesList[activeEpisodeIndex + 1]?.inSiteEmbedUrl),
    };
  });

  let firstPlayableEpisodeIndex = $derived(
    activeEpisodesList.findIndex((ep) => Boolean(ep.inSiteEmbedUrl))
  );

  function playEpisodeInSite(index: number) {
    activeEpisodeIndex = index;
    activeEmbedId = null;
    if (isPaginatedEpisodes) {
      const pos = sortedStreamingEpisodes.findIndex((e) => e.originalIndex === index);
      if (pos >= 0) {
        episodePage = Math.floor(pos / EPISODE_PAGE_SIZE);
      }
    }
    requestAnimationFrame(() => {
      const el = document.getElementById('detail-episodes-player');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        scrollToEpisodes();
      }
    });
  }

  let displayedSeasonTitle = $derived(
    activeEpisodeSeasonId === detail?.id
      ? detail?.title ?? ''
      : seasonEpisodesData?.title ?? activeSeasonOption?.title ?? detail?.title ?? ''
  );

  let displayedSeasonTotal = $derived(
    activeEpisodeSeasonId === detail?.id
      ? detail?.episodes ?? null
      : seasonEpisodesData?.episodesCount ?? activeSeasonOption?.episodes ?? null
  );

  let displayedSeasonFormat = $derived(
    activeEpisodeSeasonId === detail?.id
      ? detail?.format ?? 'TV'
      : seasonEpisodesData?.format ?? activeSeasonOption?.format ?? 'TV'
  );

  let displayedSeasonDuration = $derived(
    activeEpisodeSeasonId === detail?.id
      ? detail?.duration ?? null
      : seasonEpisodesData?.duration ?? detail?.duration ?? null
  );

  let totalEpisodeCountForProgress = $derived(
    displayedSeasonTotal ?? (activeEpisodesList.length > 0 ? activeEpisodesList.length : null)
  );
  let watchedEpisodeCount = $derived(watchedEpisodeSet.size);
  let watchedProgressPct = $derived(
    totalEpisodeCountForProgress && totalEpisodeCountForProgress > 0
      ? Math.min(100, Math.round((watchedEpisodeCount / totalEpisodeCountForProgress) * 100))
      : 0
  );

  async function toggleEpisodeWatched(epNum: number, e?: MouseEvent) {
    e?.stopPropagation();
    e?.preventDefault();
    if (!trackedSeasonAnimeId) return;
    const next = new Set(watchedEpisodeSet);
    if (e?.shiftKey && epNum > 1) {
      for (let i = 1; i <= epNum; i++) {
        next.add(i);
      }
    } else if (next.has(epNum)) {
      next.delete(epNum);
    } else {
      next.add(epNum);
    }
    await saveEpisodeWatchProgress(
      authStore.user?.uid,
      trackedSeasonAnimeId,
      [...next],
      totalEpisodeCountForProgress
    );
  }

  async function markWatchedUpTo(epNum: number, e?: MouseEvent) {
    e?.stopPropagation();
    e?.preventDefault();
    if (!trackedSeasonAnimeId || epNum < 1) return;
    const next = new Set(watchedEpisodeSet);
    for (let i = 1; i <= epNum; i++) {
      next.add(i);
    }
    await saveEpisodeWatchProgress(
      authStore.user?.uid,
      trackedSeasonAnimeId,
      [...next],
      totalEpisodeCountForProgress
    );
  }

  let titleParts = $derived(
    detail ? splitTitleSeasonPart(detail.title, detail.format, detail.romajiTitle) : null
  );

  let displayedSeasonFallbackImage = $derived(
    activeEpisodeSeasonId === detail?.id
      ? detail?.bannerImage || detail?.coverImage || ''
      : activeSeasonOption?.coverImage || detail?.bannerImage || detail?.coverImage || ''
  );

  let displayedSourceLabel = $derived.by(() => {
    if (!detail) return '';
    if (loadingSeasonEpisodes) {
      return `Loading verified episodes for ${displayedSeasonTitle}...`;
    }
    if (activeEpisodeSeasonId === detail.id) {
      return activeEpisodesList.length > 0
        ? 'Verified season episodes & official streaming links.'
        : 'Individual episode guide is not yet published for this entry.';
    }
    return (
      seasonEpisodesData?.sourceLabel ??
      'Verified season episodes & official streaming links.'
    );
  });
  let sectionNavTabs = $derived.by(() => {
    if (!detail) return [] as Array<{ id: string; label: string }>;
    const tabs: Array<{ id: string; label: string }> = [
      { id: 'detail-overview', label: 'Overview' },
    ];
    tabs.push({
      id: 'detail-episodes',
      label:
        activeEpisodesList.length > 0
          ? `Episodes (${activeEpisodesList.length})`
          : 'Episodes',
    });
    if (hasThemeSongs) {
      tabs.push({ id: 'detail-themes', label: 'Theme Songs' });
    }
    if (loadingWatchOrder || watchOrder) {
      tabs.push({ id: 'detail-watch-order', label: 'Watch Order' });
    }
    if (activeStreamingProviders.length > 0) {
      tabs.push({ id: 'detail-where-to-watch', label: 'Where to Watch' });
    }
    tabs.push({ id: 'detail-cast', label: 'Cast & Staff' });
    tabs.push({ id: 'detail-reviews', label: 'Reviews' });
    if (detail.recommendations.length > 0) {
      tabs.push({ id: 'detail-recommendations', label: 'More Like This' });
    }
    return tabs;
  });

  $effect(() => {
    if (!detail || typeof IntersectionObserver === 'undefined') return;
    const ids = sectionNavTabs.map((t) => t.id);
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) {
          activeSection = visible[0].target.id;
        }
      },
      { rootMargin: '-150px 0px -55% 0px', threshold: 0.01 }
    );

    for (const el of elements) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  });

  let tabsContainer = $state<HTMLElement | null>(null);
  let canScrollLeft = $state(false);
  let canScrollRight = $state(false);
  let isDraggingTabs = false;
  let dragStartX = 0;
  let dragScrollLeft = 0;
  let hasDraggedTabs = false;

  function updateTabsScrollState() {
    if (!tabsContainer) return;
    const { scrollLeft, scrollWidth, clientWidth } = tabsContainer;
    canScrollLeft = scrollLeft > 6;
    canScrollRight = scrollLeft + clientWidth < scrollWidth - 6;
  }

  function scrollTabs(direction: 'left' | 'right') {
    if (!tabsContainer) return;
    const delta = direction === 'left' ? -260 : 260;
    tabsContainer.scrollBy({ left: delta, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function handleTabsWheel(e: WheelEvent) {
    if (!tabsContainer) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && tabsContainer.scrollWidth > tabsContainer.clientWidth) {
      tabsContainer.scrollLeft += e.deltaY;
      e.preventDefault();
      updateTabsScrollState();
    }
  }

  function dragTabs(node:HTMLElement) {
    const events=new AbortController();
    const options={signal:events.signal};
    node.addEventListener('mousedown',handleTabsMouseDown,options);
    node.addEventListener('mousemove',handleTabsMouseMove,options);
    node.addEventListener('mouseup',handleTabsMouseUp,options);
    node.addEventListener('mouseleave',handleTabsMouseUp,options);
    return {destroy:()=>events.abort()};
  }

  function handleTabsMouseDown(e: MouseEvent) {
    if (!tabsContainer || e.button !== 0) return;
    isDraggingTabs = true;
    hasDraggedTabs = false;
    dragStartX = e.pageX - tabsContainer.offsetLeft;
    dragScrollLeft = tabsContainer.scrollLeft;
  }

  function handleTabsMouseMove(e: MouseEvent) {
    if (!isDraggingTabs || !tabsContainer) return;
    const x = e.pageX - tabsContainer.offsetLeft;
    const walk = (x - dragStartX) * 1.4;
    if (Math.abs(walk) > 4) {
      hasDraggedTabs = true;
    }
    tabsContainer.scrollLeft = dragScrollLeft - walk;
    updateTabsScrollState();
  }

  function handleTabsMouseUp() {
    isDraggingTabs = false;
  }

  $effect(() => {
    if (!tabsContainer) return;
    updateTabsScrollState();
    const handleResize = () => updateTabsScrollState();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  });

  $effect(() => {
    if (!activeSection || !tabsContainer) return;
    const activeBtn = tabsContainer.querySelector(`[data-tab-id="${activeSection}"]`) as HTMLElement | null;
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  });

  $effect(() => {
    if (seasonMenuOpen && typeof window !== 'undefined' && window.innerWidth < 640) {
      return lockBodyScroll();
    }
  });
</script>

<svelte:window
  onclick={(e) => {
    const target = e.target as Node;
    const insideDesktop = seasonMenuContainer ? seasonMenuContainer.contains(target) : false;
    const insideMobile = mobileSeasonSheetEl ? mobileSeasonSheetEl.contains(target) : false;
    if (seasonMenuOpen && !insideDesktop && !insideMobile) {
      seasonMenuOpen = false;
    }
    if (statusMenuOpen && !(statusMenuContainer && statusMenuContainer.contains(target))) {
      statusMenuOpen = false;
    }
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      if (seasonMenuOpen) seasonMenuOpen = false;
      if (statusMenuOpen) statusMenuOpen = false;
    }
  }}
/>

<div in:fade={{ duration: 220 }} class="min-h-screen pb-24">
  {#if loading && !detail}
    <AnimeSkeletonScreen variant="detail" label="Loading anime series dossier..." />
  {:else if errorMsg}
    <div class="mx-auto flex min-h-[70dvh] max-w-2xl flex-col items-center justify-center px-4 pt-24 text-center sm:px-6 sm:pt-28">
      <div class="w-full rounded-3xl border border-sky-300/20 bg-[#08132B]/94 p-6 md:bg-[#08132B]/75 md:backdrop-blur-2xl sm:p-10">
        <p class="font-display text-2xl font-bold text-white">Unable to Load Series</p>
        <p class="mt-2 text-sm text-slate-300/75">{errorMsg}</p>
        <button
          type="button"
          onclick={onBack}
          class="mt-6 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-3 text-xs font-bold tracking-wide text-white uppercase"
        >
          <ArrowLeft class="h-4 w-4" />
          <span>Back to Catalog</span>
        </button>
      </div>
    </div>
  {:else if detail}
    <!-- 1. CRUNCHYROLL FULL-BLEED CINEMATIC HERO STAGE -->
    <section class="relative w-full bg-[#040814] {statusMenuOpen ? 'z-[35]' : 'z-10'}">
      {#if showTrailer && detail.trailer?.site === 'youtube'}
        <div class="mx-auto max-w-[1440px] px-4 pt-[calc(6rem_+_env(safe-area-inset-top))] pb-7 sm:px-6 lg:px-10 lg:pt-28">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onclick={() => (showTrailer = false)}
              class="inline-flex items-center gap-2 rounded-xl bg-[#0D1E42]/92 px-4 py-2 text-xs font-semibold text-white md:bg-[#0D1E42]/85 md:backdrop-blur-xl transition-colors hover:bg-[#163066] hover:text-[#38BDF8]"
            >
              <ArrowLeft class="h-4 w-4" />
              <span>Back to Series Overview</span>
            </button>

            <span class="truncate font-mono text-xs text-[#38BDF8]">
              Official Trailer · {detail.title}
            </span>
          </div>

          <div class="cinema relative aspect-[16/9] max-h-[620px] w-full overflow-hidden rounded-3xl border border-sky-300/25 bg-black shadow-[0_28px_80px_rgba(3,12,35,0.9)]">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${detail.trailer.id}?rel=0`}
              title={`${detail.title} Official Trailer`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowfullscreen
              class="h-full w-full border-0"
            ></iframe>
          </div>
        </div>
      {:else}
        {@const detailBannerSrc = detail.bannerImage || detail.heroPoster || detail.coverImage}
        {@const detailPosterSrc = detail.heroPoster || detail.coverImage}
        {@const detailAccent = detail.coverColor || '#2563EB'}
        <div class="relative min-h-[540px] w-full lg:min-h-[620px]" style:box-shadow={'0 16px 60px '+(/^#[a-f0-9]{6}$/i.test(detailAccent)?detailAccent:'#2563eb')+'40'}>
          <!-- Clipped GPU-composited hero backdrop & scrims -->
          <div class="pointer-events-none absolute inset-0 overflow-hidden bg-[#040814]">
            {#if detailBannerSrc && !bannerFailedMap[detailBannerSrc]}
              {#if !bannerLoadedMap[detailBannerSrc]}
                <div class="exe-shimmer absolute inset-0"></div>
              {/if}
              <img
                use:watchImg={{
                  src: detailBannerSrc,
                  onLoad: () => (bannerLoadedMap[detailBannerSrc] = true),
                  onError: () => (bannerFailedMap[detailBannerSrc] = true),
                }}
                src={detailBannerSrc}
                srcset={detail.bannerImage && detail.bannerSrcSet ? detail.bannerSrcSet : undefined}
                sizes="100vw"
                fetchpriority="high"
                loading="eager"
                alt={`${detail.title} hero backdrop`}
                decoding="async"
                referrerpolicy="no-referrer"
                class="animate-ken-burns gpu-layer h-full w-full object-cover transition-opacity duration-300 {detail.bannerImage ? 'object-[55%_25%]' : 'object-[center_20%]'} {bannerLoadedMap[detailBannerSrc] ? 'opacity-60' : 'opacity-0'}"
              />
            {:else}
              <div
                class="h-full w-full"
                style={`background: radial-gradient(circle at 75% 30%, ${detailAccent}, #040814 78%);`}
              ></div>
            {/if}

            <!-- Subtle series color atmospheric glow -->
            <div
              class="absolute inset-0 opacity-40 mix-blend-screen"
              aria-hidden="true"
              style={`background: radial-gradient(58% 60% at 75% 30%, ${detailAccent}44 0%, transparent 72%);`}
            ></div>

            <!-- Deep sapphire glass vignette scrims -->
            <div
              class="absolute inset-0 bg-gradient-to-r from-[#040814] via-[#050D22]/85 via-45% to-[#040814]/25"
            ></div>
            <div
              class="absolute inset-0 bg-gradient-to-t from-[#040814] via-[#040814]/40 to-[#040814]/70"
            ></div>
          </div>

          <div class="relative z-10 mx-auto max-w-[1440px] px-4 pt-24 pb-10 sm:px-6 sm:pt-24 sm:pb-12 lg:px-10 lg:pt-28 lg:pb-12">
            <!-- Top Breadcrumb & Back Control -->
            <div class="flex flex-wrap items-center justify-between gap-4">
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  onclick={onBack}
                  class="inline-flex items-center gap-2 rounded-xl border border-sky-300/15 bg-[#0D1E42]/88 px-3.5 py-2 text-xs font-semibold text-white md:bg-[#0D1E42]/75 md:backdrop-blur-xl transition-colors hover:border-[#38BDF8]/50 hover:bg-[#163066] hover:text-[#38BDF8]"
                >
                  <ArrowLeft class="h-3.5 w-3.5" />
                  <span>Back to Browse</span>
                </button>

                <span class="hidden items-center gap-2 text-xs font-medium text-slate-300/75 sm:inline-flex">
                  <span class="text-[#38BDF8] uppercase">{detail.format}</span>
                  <span aria-hidden="true">·</span>
                  <span>{detail.status.replace(/_/g, ' ')}</span>
                  {#if detail.seasonYear}
                    <span aria-hidden="true">·</span>
                    <span class="tabular-nums">{detail.seasonYear}</span>
                  {/if}
                </span>
              </div>

              <a
                href={detail.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300/80 transition-colors hover:text-[#38BDF8]"
              >
                <MalBrandLogo variant="badge" size="xs" />
                <span class="font-mono tabular-nums">MAL #{detail.id}</span>
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>

            <!-- Main Crunchyroll Poster + Series Metadata Lockup -->
            <div class="mt-6 flex flex-col gap-5 sm:mt-8 sm:gap-7 lg:mt-10 lg:flex-row lg:items-end">
              <!-- Floating Crisp Poster -->
              <div class="flex items-center gap-4 sm:gap-6 lg:block lg:shrink-0">
                <div class="relative aspect-[2/3] w-[clamp(5rem,28vw,7rem)] shrink-0 overflow-hidden rounded-2xl border border-sky-300/25 bg-[#08132B] shadow-[0_24px_60px_rgba(2,10,30,0.9)] sm:w-36 lg:w-56 xl:w-64">
                  {#if detailPosterSrc && !posterFailedMap[detailPosterSrc]}
                    {#if !posterLoadedMap[detailPosterSrc]}
                      <div class="exe-shimmer absolute inset-0"></div>
                    {/if}
                    <img
                      use:watchImg={{
                        src: detailPosterSrc,
                        onLoad: () => (posterLoadedMap[detailPosterSrc] = true),
                        onError: () => (posterFailedMap[detailPosterSrc] = true),
                      }}
                      src={detailPosterSrc}
                      alt=""
                      loading="eager"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-full w-full object-cover transition-opacity duration-200 {posterLoadedMap[detailPosterSrc] ? 'opacity-100' : 'opacity-0'}"
                    />
                  {:else}
                    <div
                      class="flex h-full w-full items-end p-4"
                      style={`background: linear-gradient(135deg, ${detail.coverColor || '#2563EB'}, #061028);`}
                    >
                      <span class="font-display text-sm font-bold text-white">{detail.title}</span>
                    </div>
                  {/if}
                </div>

                <!-- Compact title beside the poster -->
                <div class="min-w-0 flex-1 [overflow-wrap:anywhere] lg:hidden">
                  <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
                    {detail.studios[0] ?? detail.format}
                  </div>
                  {#if detail.titleLogo && !logoFailedMap[detail.titleLogo]}
                    {@const mobLogoUrl = detail.titleLogo}
                    <h1 class="sr-only">{detail.title}</h1>
                    <div class="relative mt-2 min-h-[48px]">
                      {#if !logoLoadedMap[mobLogoUrl]}
                        <div class="exe-shimmer-soft h-12 w-48 max-w-full rounded-lg"></div>
                      {/if}
                      <img
                        use:watchImg={{
                          src: mobLogoUrl,
                          onLoad: () => (logoLoadedMap[mobLogoUrl] = true),
                          onError: () => (logoFailedMap[mobLogoUrl] = true),
                        }}
                        src={mobLogoUrl}
                        alt=""
                        referrerpolicy="no-referrer"
                        class="exe-carved-logo gpu-layer max-h-20 w-auto max-w-full object-contain object-left transition-opacity duration-200 sm:max-h-24 sm:max-w-[min(100%,280px)] {logoLoadedMap[mobLogoUrl] ? 'opacity-100' : 'absolute inset-0 opacity-0'}"
                      />
                    </div>
                    {#if titleParts?.seasonPart}
                      <div class="mt-1.5 flex items-center gap-2">
                        <span
                          class="h-3.5 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_10px_rgba(56,189,248,0.65)]"
                          aria-hidden="true"
                        ></span>
                        <span class="font-display text-xs font-bold tracking-[0.12em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)]">
                          {titleParts.seasonPart}
                        </span>
                      </div>
                    {/if}
                  {:else}
                    <h1 class="exe-carved-title mt-1 font-display text-2xl leading-tight font-bold sm:text-3xl">
                      {titleParts?.baseTitle || detail.title}
                    </h1>
                    {#if titleParts?.seasonPart}
                      <div class="mt-1.5 flex items-center gap-2">
                        <span
                          class="h-3.5 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_10px_rgba(56,189,248,0.65)]"
                          aria-hidden="true"
                        ></span>
                        <span class="font-display text-xs font-bold tracking-[0.12em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)]">
                          {titleParts.seasonPart}
                        </span>
                      </div>
                    {/if}
                  {/if}
                  {#if detail.romajiTitle && detail.romajiTitle !== detail.title}
                    <p class="mt-1.5 text-xs text-slate-300/75">{detail.romajiTitle}</p>
                  {/if}
                </div>
              </div>

              <!-- Desktop Title & Crunchyroll Controls -->
              <div class="flex-1 min-w-0">
                <div class="hidden lg:block">
                  {#if detail.studios.length > 0}
                    <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
                      {detail.studios.join(' · ')}
                    </div>
                  {/if}

                  {#if detail.titleLogo && !logoFailedMap[detail.titleLogo]}
                    {@const deskLogoUrl = detail.titleLogo}
                    <div in:fly={{ y: 14, duration: 300 }} class="mt-3">
                      <h1 class="sr-only">{detail.title}</h1>
                      <div class="relative min-h-[56px]">
                        {#if !logoLoadedMap[deskLogoUrl]}
                          <div class="exe-shimmer-soft h-14 w-72 max-w-full rounded-xl"></div>
                        {/if}
                        <img
                          use:watchImg={{
                            src: deskLogoUrl,
                            onLoad: () => (logoLoadedMap[deskLogoUrl] = true),
                            onError: () => (logoFailedMap[deskLogoUrl] = true),
                          }}
                          src={deskLogoUrl}
                          alt=""
                          referrerpolicy="no-referrer"
                          class="exe-carved-logo gpu-layer max-h-28 w-auto max-w-[440px] object-contain object-left transition-opacity duration-200 {logoLoadedMap[deskLogoUrl] ? 'opacity-100' : 'absolute inset-0 opacity-0'}"
                        />
                      </div>
                      {#if titleParts?.seasonPart}
                        <div class="mt-2.5 flex items-center gap-2.5">
                          <span
                            class="h-4 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_12px_rgba(56,189,248,0.65)]"
                            aria-hidden="true"
                          ></span>
                          <span class="font-display text-sm font-bold tracking-[0.14em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)]">
                            {titleParts.seasonPart}
                          </span>
                        </div>
                      {/if}
                    </div>
                  {:else}
                    <div in:fly={{ y: 14, duration: 300 }} class="mt-2">
                      <h1 class="exe-carved-title font-display text-[clamp(2.1rem,4vw,3.5rem)] leading-[1.06] font-bold tracking-tight [text-wrap:balance]">
                        {titleParts?.baseTitle || detail.title}
                      </h1>
                      {#if titleParts?.seasonPart}
                        <div class="mt-2.5 flex items-center gap-2.5">
                          <span
                            class="h-4 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_12px_rgba(56,189,248,0.65)]"
                            aria-hidden="true"
                          ></span>
                          <span class="font-display text-sm font-bold tracking-[0.14em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)]">
                            {titleParts.seasonPart}
                          </span>
                        </div>
                      {/if}
                    </div>
                  {/if}

                  <p class="mt-2.5 text-sm text-slate-300/80">
                    {detail.title}
                    {#if detail.romajiTitle && detail.romajiTitle !== detail.title}
                      · {detail.romajiTitle}
                    {/if}
                  </p>
                </div>

                <!-- Anime Awards Winner / Nominee Lockup (directly below title) -->
                {#if heroAwardBadge}
                  <div class="mt-3.5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onclick={scrollToAwards}
                      class="group inline-flex items-center gap-2.5 text-left transition-opacity hover:opacity-90"
                      title="View full awards & nominations breakdown"
                    >
                      <!-- Signature Crunchyroll-inspired sculpted geometric 'A' award emblem -->
                      <svg
                        viewBox="0 0 32 32"
                        class="h-6 w-6 shrink-0 drop-shadow-[0_2px_10px_rgba(245,158,11,0.45)]"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="exeAwardGold" x1="0%" y1="0%" x2="100%" y2="100%">
                            {#if heroAwardBadge.isWinner}
                              <stop offset="0%" stop-color="#FDBA74" />
                              <stop offset="45%" stop-color="#F97316" />
                              <stop offset="100%" stop-color="#EA580C" />
                            {:else}
                              <stop offset="0%" stop-color="#E2E8F0" />
                              <stop offset="55%" stop-color="#38BDF8" />
                              <stop offset="100%" stop-color="#0284C7" />
                            {/if}
                          </linearGradient>
                        </defs>
                        <path
                          fill="url(#exeAwardGold)"
                          d="M14.2 3.5h3.6l9.6 25h-4.7l-2.3-6.3-8.6 3.1-1.3 3.2H5.8L14.2 3.5Zm1.7 6.8-3.1 8.8 5.9-2.1-2.8-6.7Z"
                        />
                      </svg>
                      <span class="font-display text-sm font-semibold tracking-tight text-white transition-colors group-hover:text-amber-200 sm:text-[15px]">
                        {heroAwardBadge.label}
                      </span>
                      <span class="font-mono text-xs text-slate-300/80 tabular-nums">
                        {#if heroAwardBadge.isWinner}
                          · {heroAwardBadge.winsCount} {heroAwardBadge.winsCount === 1 ? 'Win' : 'Wins'}
                          {#if heroAwardBadge.totalCount > heroAwardBadge.winsCount}
                            · {heroAwardBadge.totalCount} Noms
                          {/if}
                        {:else}
                          · {heroAwardBadge.nominationsCount} {heroAwardBadge.nominationsCount === 1 ? 'Nomination' : 'Nominations'}
                        {/if}
                      </span>
                    </button>
                  </div>
                {/if}

                <!-- Clean Inline Rating, Rank & Series Specs Strip -->
                <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-200 sm:text-sm">
                  <button
                    type="button"
                    onclick={() => scrollToSection('detail-overview')}
                    class="inline-flex items-center gap-1.5 font-semibold text-white transition-colors hover:text-[#38BDF8]"
                    title="View full rating & stats breakdown"
                  >
                    <Star class="h-4 w-4 fill-[#22D3EE] text-[#22D3EE]" />
                    <span class="font-display text-base font-bold tabular-nums">
                      {displayMalScore !== null ? displayMalScore.toFixed(2) : 'N/A'}
                    </span>
                    <span class="font-mono text-[11px] font-semibold text-[#38BDF8]">MAL</span>
                  </button>

                  {#if displayMalRank !== null}
                    <span class="text-slate-500" aria-hidden="true">·</span>
                    <span class="font-mono text-xs font-semibold text-[#38BDF8] tabular-nums">
                      #{displayMalRank.toLocaleString()} Ranked
                    </span>
                  {/if}

                  {#if detail.episodes}
                    <span class="text-slate-500" aria-hidden="true">·</span>
                    <span class="font-mono text-xs text-slate-300/85 tabular-nums">
                      {detail.episodes} {detail.episodes === 1 ? 'Episode' : 'Episodes'}
                    </span>
                  {/if}

                  {#if formatShortAgeRating(detail.ageRating)}
                    <span class="text-slate-500" aria-hidden="true">·</span>
                    <span
                      title={detail.ageRating || undefined}
                      class="rounded border border-sky-300/25 bg-[#09152E]/85 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-100"
                    >
                      {formatShortAgeRating(detail.ageRating)}
                    </span>
                  {/if}

                  <span class="text-slate-500" aria-hidden="true">·</span>
                  <span class="text-xs font-medium text-slate-300/90">Japanese Audio</span>

                  {#if detail.genres.length > 0}
                    <span class="hidden text-slate-500 sm:inline" aria-hidden="true">·</span>
                    <span class="hidden text-xs font-medium text-[#38BDF8] sm:inline">
                      {detail.genres.slice(0, 3).join(' · ')}
                    </span>
                  {/if}
                </div>

                {#if detail.genres.length > 0}
                  <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium text-[#38BDF8] sm:hidden">
                    {detail.genres.slice(0, 4).join(' · ')}
                  </div>
                {/if}

                <!-- Live Airing Countdown Banner -->
                {#if detail.nextAiringEpisode}
                  <div class="mt-4 flex flex-wrap items-center gap-3">
                    <div class="inline-flex items-center gap-2 rounded-xl border border-cyan-300/25 bg-[#0A1A38]/92 px-3.5 py-2 text-xs md:bg-[#0A1A38]/75 md:backdrop-blur-xl">
                      <Clock class="h-3.5 w-3.5 text-[#22D3EE]" />
                      <span class="font-semibold text-white">
                        Episode {detail.nextAiringEpisode.episode} airs in
                      </span>
                    </div>
                    <CountdownClock targetUnixSec={detail.nextAiringEpisode.airingAt} size="sm" />
                  </div>
                {/if}

                <!-- Focused Single-Line Hero Action Bar -->
                <div class="mt-6 flex flex-wrap items-center gap-2.5 sm:gap-3">
                  {#if firstPlayableEpisodeIndex >= 0}
                    <button
                      type="button"
                      onclick={() => playEpisodeInSite(firstPlayableEpisodeIndex)}
                      class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#059669] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_10px_28px_rgba(16,185,129,0.38)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:w-auto"
                    >
                      <Play class="h-4 w-4 shrink-0 fill-white" />
                      <span class="truncate">
                        Watch Ep {firstPlayableEpisodeIndex + 1} Free ({primaryFreeStream?.youtubeChannelName || 'YouTube'})
                      </span>
                    </button>
                  {:else if primaryFreeStream}
                    <button
                      type="button"
                      onclick={() => watchFreePlaylist(primaryFreeStream.id)}
                      class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#059669] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_10px_28px_rgba(16,185,129,0.38)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:w-auto"
                    >
                      <Play class="h-4 w-4 shrink-0 fill-white" />
                      <span class="truncate">
                        Watch Free ({primaryFreeStream.youtubeChannelName || 'YouTube'})
                      </span>
                    </button>
                  {:else if primaryWatchProvider}
                    {@const providerSearchUrl = primaryWatchProvider.fallbackSearchUrl || buildPlatformSearchFallbackUrl(primaryWatchProvider.site, detail.title)}
                    <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <a
                        href={primaryWatchProvider.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_10px_28px_rgba(14,165,233,0.42)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:flex-initial"
                      >
                        <Play class="h-4 w-4 shrink-0 fill-white" />
                        <span class="truncate">Watch on {primaryWatchProvider.displayName}</span>
                        <ExternalLink class="h-3.5 w-3.5 shrink-0" />
                      </a>
                      <a
                        href={providerSearchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Search ${primaryWatchProvider.displayName} catalog in your country if direct link is region-locked`}
                        class="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0D1E42]/88 px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/40 hover:bg-[#163066] hover:text-white"
                      >
                        <Search class="h-3.5 w-3.5 text-[#38BDF8]" />
                        <span class="hidden sm:inline">Search Catalog</span>
                        <span class="sm:hidden">Catalog</span>
                      </a>
                    </div>
                  {:else}
                    <button
                      type="button"
                      onclick={scrollToEpisodes}
                      class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_10px_28px_rgba(14,165,233,0.42)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:w-auto"
                    >
                      <Play class="h-4 w-4 shrink-0 fill-white" />
                      <span>Episodes &amp; Where to Watch</span>
                    </button>
                  {/if}

                  {#if detail.trailer?.site === 'youtube'}
                    <button
                      type="button"
                      onclick={() => (showTrailer = true)}
                      class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-sky-200/20 bg-[#0D1E42]/88 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap md:bg-[#0D1E42]/75 md:backdrop-blur-xl transition-colors hover:border-sky-300/45 hover:bg-[#163066]"
                    >
                      <Film class="h-4 w-4 text-[#38BDF8]" />
                      <span>Official Trailer</span>
                    </button>
                  {/if}

                  <button
                    type="button"
                    onclick={() => onToggleWatchlist(detail!)}
                    class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-sky-200/20 bg-[#0D1E42]/88 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap md:bg-[#0D1E42]/75 md:backdrop-blur-xl transition-colors hover:border-sky-300/45 hover:bg-[#163066]"
                  >
                    {#if watchlistIds.has(detail.id)}
                      <Check class="h-4 w-4 text-[#22D3EE]" />
                      <span>In Watchlist</span>
                    {:else}
                      <Bookmark class="h-4 w-4 text-[#38BDF8]" />
                      <span>Watchlist</span>
                    {/if}
                  </button>

                  <!-- Compact Watch Status Dropdown -->
                  <div bind:this={statusMenuContainer} class="relative">
                    <button
                      type="button"
                      onclick={(e) => {
                        e.stopPropagation();
                        statusMenuOpen = !statusMenuOpen;
                      }}
                      aria-expanded={statusMenuOpen}
                      aria-haspopup="menu"
                      class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors md:backdrop-blur-xl {watchStatus
                        ? 'border-cyan-300/45 bg-[#102752]/90 text-white'
                        : 'border-sky-200/20 bg-[#0D1E42]/88 text-slate-200 md:bg-[#0D1E42]/75 hover:border-sky-300/45 hover:bg-[#163066] hover:text-white'}"
                    >
                      <span>{watchStatus === 'Plan to Watch' ? 'Planned' : watchStatus ?? 'Set Status'}</span>
                      <ChevronDown class="h-3.5 w-3.5 text-[#38BDF8] transition-transform duration-150 {statusMenuOpen ? 'rotate-180' : ''}" />
                    </button>

                    {#if statusMenuOpen}
                      <div
                        role="menu"
                        class="absolute bottom-full left-0 z-50 mb-2 w-48 overflow-hidden rounded-2xl border border-sky-300/25 bg-[#08132B] p-1.5 shadow-[0_20px_50px_rgba(2,8,24,0.95)] sm:top-full sm:right-0 sm:bottom-auto sm:left-auto sm:mt-2 sm:mb-0"
                      >
                        {#each ['Watching', 'Completed', 'Plan to Watch'] as statusOption (statusOption)}
                          {@const activeStatus = watchStatus === statusOption}
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={activeStatus}
                            onclick={() => {
                              statusMenuOpen = false;
                              onSetWatchStatus(
                                detail!,
                                activeStatus ? null : (statusOption as WatchStatus)
                              );
                            }}
                            class="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors {activeStatus
                              ? 'bg-[#2563EB]/25 text-white'
                              : 'text-slate-200 hover:bg-white/5'}"
                          >
                            <span>{statusOption === 'Plan to Watch' ? 'Planned' : statusOption}</span>
                            {#if activeStatus}
                              <Check class="h-3.5 w-3.5 text-[#22D3EE]" />
                            {/if}
                          </button>
                        {/each}
                      </div>
                    {/if}
                  </div>

                  <button
                    type="button"
                    onclick={copyShareUrl}
                    aria-label="Copy series share link"
                    title={copiedShare ? 'Link copied' : 'Copy series share link'}
                    class="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-sky-200/20 bg-[#0D1E42]/88 text-slate-200 md:bg-[#0D1E42]/75 md:backdrop-blur-xl transition-colors hover:border-sky-300/45 hover:bg-[#163066] hover:text-white"
                  >
                    {#if copiedShare}
                      <Check class="h-4 w-4 text-[#22D3EE]" />
                    {:else}
                      <Share2 class="h-4 w-4 text-[#38BDF8]" />
                    {/if}
                  </button>
                </div>

                <!-- Editorial Transparency & Territory Compliance Caption -->
                <div class="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300/80">
                  <span class="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                    <ShieldCheck class="h-3.5 w-3.5" />
                    <span>Official Rights Index</span>
                  </span>
                  <span class="text-slate-600" aria-hidden="true">·</span>
                  <span>Stream availability varies by territory.</span>
                  <button
                    type="button"
                    onclick={() => scrollToSection('detail-where-to-watch')}
                    class="font-semibold text-[#38BDF8] underline underline-offset-2 hover:text-white"
                  >
                    View legal platforms &amp; region guide
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      {/if}
    </section>

    <!-- 1b. STICKY SECTION JUMP NAVIGATION BAR -->
    <nav
      aria-label="Series sections"
      class="sticky top-[calc(72px+env(safe-area-inset-top))] z-30 border-b border-sky-300/15 bg-[#050C1D]/96 md:top-[calc(64px+env(safe-area-inset-top))] md:bg-[#050C1D]/85 md:backdrop-blur-xl"
    >
      <div class="relative mx-auto flex max-w-[1440px] items-center px-4 sm:px-6 lg:px-10">
        {#if canScrollLeft}
          <button
            type="button"
            onclick={() => scrollTabs('left')}
            aria-label="Scroll tabs left"
            class="absolute left-2 top-1/2 z-10 flex -translate-y-1/2 h-8 w-8 items-center justify-center rounded-full border border-sky-300/25 bg-[#061028]/95 text-slate-200 shadow-[0_4px_16px_rgba(2,8,24,0.8)] backdrop-blur transition-all hover:border-[#38BDF8] hover:bg-[#163066] hover:text-white hover:shadow-[0_0_16px_#22d3ee66]"
          >
            <ChevronLeft class="h-4 w-4" />
          </button>
          <div class="pointer-events-none absolute left-0 top-0 bottom-0 z-[5] hidden w-10 bg-gradient-to-r from-[#050C1D] to-transparent md:block"></div>
        {/if}

        <div
          bind:this={tabsContainer}
          role="region"
          aria-label="Series sections"
          onscroll={updateTabsScrollState}
          onwheel={handleTabsWheel}
          use:dragTabs
          class="no-scrollbar flex w-full items-center gap-6 overflow-x-auto py-0.5 select-none sm:gap-7 lg:gap-8 cursor-grab active:cursor-grabbing"
        >
          {#each sectionNavTabs as tab (tab.id)}
            {@const isActive = activeSection === tab.id}
            <button
              type="button"
              data-tab-id={tab.id}
              onclick={() => {
                if (!hasDraggedTabs) scrollToSection(tab.id);
              }}
              aria-current={isActive ? 'true' : undefined}
              class="relative shrink-0 py-3.5 text-xs font-semibold tracking-wide whitespace-nowrap transition-colors duration-150 sm:text-sm after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:bg-gradient-to-r after:from-[#2563EB] after:to-[#22D3EE] after:transition-transform after:duration-200 {isActive
                ? 'text-white after:scale-x-100'
                : 'text-slate-300/75 hover:text-white after:scale-x-0 hover:after:scale-x-100'}"
            >
              {tab.label}
            </button>
          {/each}
        </div>

        {#if canScrollRight}
          <div class="pointer-events-none absolute right-0 top-0 bottom-0 z-[5] hidden w-10 bg-gradient-to-l from-[#050C1D] to-transparent md:block"></div>
          <button
            type="button"
            onclick={() => scrollTabs('right')}
            aria-label="Scroll tabs right"
            class="absolute right-2 top-1/2 z-10 flex -translate-y-1/2 h-8 w-8 items-center justify-center rounded-full border border-sky-300/25 bg-[#061028]/95 text-slate-200 shadow-[0_4px_16px_rgba(2,8,24,0.8)] backdrop-blur transition-all hover:border-[#38BDF8] hover:bg-[#163066] hover:text-white hover:shadow-[0_0_16px_#22d3ee66]"
          >
            <ChevronRight class="h-4 w-4" />
          </button>
        {/if}
      </div>
    </nav>

    <!-- 2. SYNOPSIS, AWARDS, REVIEWS & STICKY RATING + NOTES SIDEBAR -->
    <section id="detail-overview" class="scroll-mt-36 mx-auto max-w-[1440px] px-4 pt-8 sm:px-6 sm:pt-10 lg:px-10">
      <div class="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-12">
        <!-- Main Editorial Column -->
        <div class="space-y-6 lg:col-span-8">
          <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/90 p-5 md:bg-[#08132B]/60 md:backdrop-blur-2xl sm:p-8">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="font-display text-lg font-bold tracking-tight text-white">
                {hasCustomRichSynopsis(detail.description) ? 'Synopsis' : 'Editorial Overview & Watch Guide'}
              </h2>
              {#if detail.editorialSynopsis && !hasCustomRichSynopsis(detail.description)}
                <span class="font-mono text-[11px] font-semibold text-[#38BDF8]">
                  {detail.editorialSynopsis.generatedBy}
                </span>
              {/if}
            </div>

            {#if hasCustomRichSynopsis(detail.description)}
              <div class="mt-3 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px]">
                <RichSynopsis publicCopy content={detail.description} />
              </div>
            {:else if detail.editorialSynopsis}
              <div class="mt-3.5 space-y-3.5 text-sm leading-[1.82] text-slate-200/90 sm:text-[15px]">
                <RichSynopsis publicCopy content={detail.editorialSynopsis.summary} />
                {#if detail.editorialSynopsis.productionBrief}
                  <p>{detail.editorialSynopsis.productionBrief}</p>
                {/if}
              </div>

              <!-- Watch Order Callout -->
              <div class="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-cyan-300/20 bg-[#050D22]/85 px-4 py-3.5 text-xs leading-relaxed text-slate-200 sm:text-sm">
                <div>
                  <span class="font-semibold text-[#38BDF8]">Viewing Continuity:</span>
                  {detail.editorialSynopsis.watchOrderGuide.replace(/^Watch Order Note:\s*/i, '')}
                </div>
                <button
                  type="button"
                  onclick={scrollToWatchOrder}
                  class="shrink-0 text-xs font-bold tracking-wide text-[#22D3EE] uppercase transition-colors hover:text-white"
                >
                  Full Watch Order ↓
                </button>
              </div>

              {#if detail.editorialSynopsis.highlights.length > 0}
                <ul class="mt-4 grid grid-cols-1 gap-2 text-xs text-slate-300/85 sm:grid-cols-2">
                  {#each detail.editorialSynopsis.highlights as point (point)}
                    <li class="flex items-start gap-2">
                      <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#22D3EE]" aria-hidden="true"></span>
                      <span>{point}</span>
                    </li>
                  {/each}
                </ul>
              {/if}

              {#if detail.description && detail.description !== 'No synopsis available for this title yet.' && detail.description.trim() !== (detail.editorialSynopsis.summary || '').trim()}
                <div class="mt-4">
                  <button
                    type="button"
                    onclick={() => (showReferenceBlurb = !showReferenceBlurb)}
                    class="text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:text-[#22D3EE]"
                  >
                    {showReferenceBlurb ? 'Hide Official Archive Note' : 'Read Official Archive Note'}
                  </button>
                  {#if showReferenceBlurb}
                    <div class="mt-2.5 rounded-xl border border-sky-300/10 bg-[#050C1E]/65 p-3.5 text-xs leading-relaxed text-slate-300/80">
                      <RichSynopsis publicCopy content={detail.description} />
                    </div>
                  {/if}
                </div>
              {/if}
            {:else}
              <div class="mt-3 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px]">
                <RichSynopsis publicCopy content={detail.description} />
              </div>
            {/if}

            <dl class="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-sky-300/15 pt-6 text-sm sm:grid-cols-3">
              <div>
                <dt class="text-xs text-slate-400">Publisher / Studio</dt>
                <dd class="mt-1 font-semibold text-white">
                  {detail.studios.length > 0 ? detail.studios.join(', ') : 'Original Production'}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Format &amp; Length</dt>
                <dd class="mt-1 font-mono text-white tabular-nums">
                  {detail.format} · {detail.episodes ?? 'Ongoing'} eps
                  {#if detail.duration}
                    ({detail.duration}m)
                  {/if}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Season</dt>
                <dd class="mt-1 font-semibold text-white">{formatSeasonLabel(detail)}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Audio</dt>
                <dd class="mt-1 font-semibold text-white">Japanese</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Source Material</dt>
                <dd class="mt-1">
                  <div class="font-semibold text-white">
                    {formatSourceType(detail.sourceMaterial?.source ?? detail.source)}
                  </div>
                  {#if detail.sourceMaterial && (detail.sourceMaterial.volumes || detail.sourceMaterial.chapters || detail.sourceMaterial.title)}
                    <div class="mt-1 space-y-0.5 text-xs text-slate-300/80">
                      {#if detail.sourceMaterial.title}
                        <div class="truncate">
                          {#if detail.sourceMaterial.malId}
                            <a
                              href={`https://myanimelist.net/manga/${detail.sourceMaterial.malId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onclick={(e) => {
                                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                                e.preventDefault();
                                sourceMangaTarget = {
                                  malId: detail!.sourceMaterial!.malId,
                                  title: detail!.sourceMaterial!.title,
                                };
                                sourceMangaModalOpen = true;
                              }}
                              class="inline-flex max-w-full items-center gap-1.5 text-[#38BDF8] transition-colors hover:text-white"
                              title={`Inspect ${detail.sourceMaterial.title} dossier`}
                            >
                              <BookOpen class="h-3 w-3 shrink-0" />
                              <span class="truncate">{detail.sourceMaterial.title}</span>
                            </a>
                          {:else}
                            <span title={detail.sourceMaterial.title}>{detail.sourceMaterial.title}</span>
                          {/if}
                        </div>
                      {/if}
                      {#if detail.sourceMaterial.volumes || detail.sourceMaterial.chapters || detail.sourceMaterial.status}
                        <div class="font-mono text-[11px] text-slate-400 tabular-nums">
                          {[
                            detail.sourceMaterial.volumes
                              ? `${detail.sourceMaterial.volumes} ${detail.sourceMaterial.volumes === 1 ? 'Vol' : 'Vols'}`
                              : null,
                            detail.sourceMaterial.chapters
                              ? `${detail.sourceMaterial.chapters} ${detail.sourceMaterial.chapters === 1 ? 'Ch' : 'Chs'}`
                              : null,
                            detail.sourceMaterial.status
                              ? formatSourceType(detail.sourceMaterial.status)
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Release Status</dt>
                <dd class="mt-1 font-mono text-xs font-semibold text-[#38BDF8] uppercase">
                  {detail.status.replace(/_/g, ' ')}
                </dd>
              </div>
              {#if detail.ageRating}
                <div>
                  <dt class="text-xs text-slate-400">Age Rating</dt>
                  <dd class="mt-1 font-semibold text-white">{detail.ageRating}</dd>
                </div>
              {/if}
            </dl>

            {#if detail.externalLinks && detail.externalLinks.length > 0}
              <div class="mt-6 border-t border-sky-300/15 pt-5">
                <div class="flex items-center gap-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                  <Globe class="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>Official &amp; Reference Links</span>
                </div>
                <div class="mt-3 flex flex-wrap gap-2">
                  {#each detail.externalLinks as link (link.url)}
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/15 bg-[#050D22]/85 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42] hover:text-white"
                    >
                      <span>{link.site}</span>
                      <ExternalLink class="h-3 w-3 text-[#38BDF8]" />
                    </a>
                  {/each}
                </div>
              </div>
            {/if}
          </div>

          <!-- Opening & Ending Theme Songs -->
          {#if hasThemeSongs}
            {@const visibleOpenings = showAllThemes ? openingThemes : openingThemes.slice(0, 5)}
            {@const visibleEndings = showAllThemes ? endingThemes : endingThemes.slice(0, 5)}
            {@const hasMoreThemes = openingThemes.length > 5 || endingThemes.length > 5}
            <div
              id="detail-themes"
              class="scroll-mt-36 rounded-3xl border border-sky-300/15 bg-[#08132B]/90 p-5 md:bg-[#08132B]/60 md:backdrop-blur-2xl sm:p-7"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 class="font-display text-base font-bold text-white sm:text-lg">
                    Theme Songs
                  </h3>
                  <p class="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                    {[
                      openingThemes.length > 0
                        ? `${openingThemes.length} ${openingThemes.length === 1 ? 'Opening' : 'Openings'}`
                        : null,
                      endingThemes.length > 0
                        ? `${endingThemes.length} ${endingThemes.length === 1 ? 'Ending' : 'Endings'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>

                {#if hasMoreThemes}
                  <button
                    type="button"
                    onclick={() => (showAllThemes = !showAllThemes)}
                    class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#050D22]/85 px-3.5 py-2 text-xs font-semibold text-[#38BDF8] transition-colors hover:border-[#38BDF8]/50 hover:text-white"
                  >
                    <span>
                      {showAllThemes
                        ? 'Show Fewer'
                        : `Show All (${openingThemes.length + endingThemes.length})`}
                    </span>
                    {#if showAllThemes}
                      <ChevronUp class="h-3.5 w-3.5" />
                    {:else}
                      <ChevronDown class="h-3.5 w-3.5" />
                    {/if}
                  </button>
                {/if}
              </div>

              <div
                class="mt-5 grid grid-cols-1 gap-6 {openingThemes.length > 0 && endingThemes.length > 0
                  ? 'md:grid-cols-2'
                  : ''}"
              >
                {#if openingThemes.length > 0}
                  <div>
                    <div class="pb-2 text-xs font-semibold tracking-wide text-[#38BDF8]">
                      Opening Themes
                    </div>
                    <ol class="divide-y divide-sky-300/10 border-t border-sky-300/15">
                      {#each visibleOpenings as rawTrack, idx (`op-${idx}-${rawTrack}`)}
                        {@const track = parseThemeSongEntry(rawTrack, idx)}
                        <li class="flex items-baseline gap-3 py-2.5">
                          <span class="w-6 shrink-0 font-mono text-xs font-semibold text-[#22D3EE] tabular-nums">
                            {track.indexLabel}
                          </span>
                          <div class="min-w-0 flex-1">
                            <div class="text-sm font-medium text-white">{track.title}</div>
                            {#if track.artist || track.episodesNote}
                              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                                {#if track.artist}
                                  <span>{track.artist}</span>
                                {/if}
                                {#if track.artist && track.episodesNote}
                                  <span aria-hidden="true">·</span>
                                {/if}
                                {#if track.episodesNote}
                                  <span class="font-mono text-[11px] tabular-nums">{track.episodesNote}</span>
                                {/if}
                              </div>
                            {/if}
                          </div>
                        </li>
                      {/each}
                    </ol>
                  </div>
                {/if}

                {#if endingThemes.length > 0}
                  <div>
                    <div class="pb-2 text-xs font-semibold tracking-wide text-[#38BDF8]">
                      Ending Themes
                    </div>
                    <ol class="divide-y divide-sky-300/10 border-t border-sky-300/15">
                      {#each visibleEndings as rawTrack, idx (`ed-${idx}-${rawTrack}`)}
                        {@const track = parseThemeSongEntry(rawTrack, idx)}
                        <li class="flex items-baseline gap-3 py-2.5">
                          <span class="w-6 shrink-0 font-mono text-xs font-semibold text-[#22D3EE] tabular-nums">
                            {track.indexLabel}
                          </span>
                          <div class="min-w-0 flex-1">
                            <div class="text-sm font-medium text-white">{track.title}</div>
                            {#if track.artist || track.episodesNote}
                              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                                {#if track.artist}
                                  <span>{track.artist}</span>
                                {/if}
                                {#if track.artist && track.episodesNote}
                                  <span aria-hidden="true">·</span>
                                {/if}
                                {#if track.episodesNote}
                                  <span class="font-mono text-[11px] tabular-nums">{track.episodesNote}</span>
                                {/if}
                              </div>
                            {/if}
                          </div>
                        </li>
                      {/each}
                    </ol>
                  </div>
                {/if}
              </div>
            </div>
          {/if}

          <!-- Official Awards & Recognition Breakdown -->
          {#if groupedAwards.length > 0}
            <div
              id="detail-awards"
              class="scroll-mt-36 rounded-3xl border border-amber-400/20 bg-[#08132B]/90 p-5 md:bg-[#08132B]/65 md:backdrop-blur-2xl sm:p-7"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-500/15 text-amber-300">
                    <Trophy class="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 class="font-display text-base font-bold text-white sm:text-lg">
                      Awards &amp; Official Recognition
                    </h3>
                    <p class="text-xs text-slate-400">
                      {#if awardWins.length > 0}
                        {awardWins.length} {awardWins.length === 1 ? 'Win' : 'Wins'}
                        {#if awardNominations.length > 0}
                          · {awardsList.length} Total Nominations
                        {/if}
                      {:else}
                        {awardNominations.length} Official {awardNominations.length === 1 ? 'Nomination' : 'Nominations'}
                      {/if}
                    </p>
                  </div>
                </div>

                {#if awardNominations.length > 0 && (awardWins.length > 0 || groupedAwards.some((g) => g.nominations.length > 4))}
                  <button
                    type="button"
                    onclick={() => (showAllNominations = !showAllNominations)}
                    class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#050D22]/85 px-3.5 py-2 text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:border-[#38BDF8]/50 hover:text-white"
                  >
                    <span>
                      {showAllNominations
                        ? awardWins.length > 0
                          ? 'Hide Nominations'
                          : 'Show Fewer'
                        : awardWins.length > 0
                          ? `Show ${awardNominations.length} ${awardNominations.length === 1 ? 'Nomination' : 'Nominations'}`
                          : `Show All ${awardNominations.length} Nominations`}
                    </span>
                    {#if showAllNominations}
                      <ChevronUp class="h-3.5 w-3.5" />
                    {:else}
                      <ChevronDown class="h-3.5 w-3.5" />
                    {/if}
                  </button>
                {/if}
              </div>

              <div class="mt-5 space-y-5">
                {#each groupedAwards as grp (grp.key)}
                  {@const visibleNoms = showAllNominations
                    ? grp.nominations
                    : grp.wins.length === 0
                      ? grp.nominations.slice(0, 4)
                      : []}
                  {#if grp.wins.length > 0 || visibleNoms.length > 0}
                    <div class="space-y-2.5">
                      <div class="flex items-center justify-between gap-2 text-xs font-bold tracking-wider text-slate-300/90 uppercase">
                        <span>{grp.heading}</span>
                        <span class="font-mono text-[11px] font-medium text-slate-400 tabular-nums">
                          {#if grp.wins.length > 0}
                            {grp.wins.length} {grp.wins.length === 1 ? 'Win' : 'Wins'}
                            {#if grp.nominations.length > 0}
                              · {grp.wins.length + grp.nominations.length} Noms
                            {/if}
                          {:else}
                            {grp.nominations.length} {grp.nominations.length === 1 ? 'Nomination' : 'Nominations'}
                          {/if}
                        </span>
                      </div>

                      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {#each grp.wins as win (`w-${grp.key}-${win.category}-${win.detail ?? ''}`)}
                          <div class="flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/14 via-[#0A1836]/90 to-[#060F24]/95 px-3.5 py-3">
                            <Trophy class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                            <div class="min-w-0 flex-1">
                              <div class="flex items-center gap-2">
                                <span class="font-mono text-[10px] font-bold tracking-wider text-amber-300 uppercase">
                                  Winner
                                </span>
                              </div>
                              <div class="mt-0.5 text-sm font-semibold text-white">
                                {win.category}
                              </div>
                              {#if win.detail}
                                <p class="mt-0.5 truncate text-xs text-amber-100/80" title={win.detail}>
                                  {win.detail}
                                </p>
                              {/if}
                            </div>
                          </div>
                        {/each}

                        {#each visibleNoms as nom (`n-${grp.key}-${nom.category}-${nom.detail ?? ''}`)}
                          <div class="flex items-start gap-3 rounded-2xl border border-sky-300/15 bg-[#060F24]/85 px-3.5 py-3">
                            <Award class="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]/80" />
                            <div class="min-w-0 flex-1">
                              <div class="font-mono text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                                Nominee
                              </div>
                              <div class="mt-0.5 text-sm font-medium text-slate-100">
                                {nom.category}
                              </div>
                              {#if nom.detail}
                                <p class="mt-0.5 truncate text-xs text-slate-400" title={nom.detail}>
                                  {nom.detail}
                                </p>
                              {/if}
                            </div>
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                {/each}
              </div>
            </div>
          {/if}

          <!-- FrameVMax Automated Episode Video Reviews -->
          <FrameVMaxReviewsSection
            animeId={activeEpisodeSeasonId || detail.id}
            animeTitle={detail.title}
            bind:selectedEpisode={selectedReviewEp}
          />

          <!-- Community Reviews & 1-10 Ratings -->
          <div id="detail-reviews" class="scroll-mt-36">
            <AnimeReviewsSection animeId={detail.id} animeTitle={detail.title} />
          </div>
        </div>

        <!-- Sticky Right Sidebar: MyAnimeList Score, Stats, Themes & Personal Notes -->
        <aside class="space-y-5 lg:col-span-4 lg:sticky lg:top-36 lg:self-start">
          <div class="rounded-3xl border border-sky-300/18 bg-[#09152E]/90 p-5 md:bg-[#09152E]/65 md:backdrop-blur-2xl sm:p-7">
            <div class="flex items-center justify-between gap-3 border-b border-sky-300/15 pb-4">
              <a
                href={detail.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2.5 transition-opacity hover:opacity-90"
              >
                <MalBrandLogo variant="full" size="md" />
              </a>
              <a
                href={detail.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#38BDF8] transition-colors hover:text-white tabular-nums"
              >
                <span>#{detail.id}</span>
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>

            <div class="mt-4 flex items-end justify-between gap-4">
              <div>
                <div class="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                  MAL Community Score
                </div>
                <div class="mt-1.5 flex items-baseline gap-2">
                  <span class="font-display text-4xl font-bold text-white tabular-nums">
                    {displayMalScore !== null ? displayMalScore.toFixed(2) : 'N/A'}
                  </span>
                  <span class="text-sm font-medium text-slate-400">/ 10</span>
                </div>
              </div>

              <div class="flex flex-col items-end">
                <div class="flex items-center gap-0.5" aria-hidden="true">
                  {#each [1, 2, 3, 4, 5] as starIdx (starIdx)}
                    <Star
                      class="h-4 w-4 {starScore >= starIdx - 0.3
                        ? 'fill-[#22D3EE] text-[#22D3EE]'
                        : 'text-sky-300/25'}"
                    />
                  {/each}
                </div>
                <span class="mt-1.5 font-mono text-[11px] text-slate-300/80 tabular-nums">
                  {#if displayMalRaters !== null}
                    {displayMalRaters.toLocaleString()} users scored
                  {:else}
                    Global user score
                  {/if}
                </span>
              </div>
            </div>

            <!-- Score meter bar -->
            <div class="mt-4 h-2 w-full overflow-hidden rounded-full bg-sky-300/15">
              <div
                class="h-full rounded-full bg-gradient-to-r from-[#2E51A2] via-[#2563EB] to-[#22D3EE]"
                style={`width: ${scoreProgressPct}%`}
              ></div>
            </div>

            <!-- Official MAL Rank, Members, Raters & Popularity Grid -->
            <dl class="mt-5 grid grid-cols-2 gap-2.5">
              <div class="rounded-2xl border border-sky-300/12 bg-[#050D22]/80 px-3.5 py-2.5">
                <dt class="text-[11px] font-medium text-slate-400">MAL Rank</dt>
                <dd class="mt-1 font-display text-lg font-bold text-white tabular-nums">
                  {displayMalRank !== null ? `#${displayMalRank.toLocaleString()}` : 'Unranked'}
                </dd>
              </div>
              <div class="rounded-2xl border border-sky-300/12 bg-[#050D22]/80 px-3.5 py-2.5">
                <dt class="text-[11px] font-medium text-slate-400">Members</dt>
                <dd class="mt-1 font-display text-lg font-bold text-white tabular-nums">
                  {displayMalMembers !== null ? displayMalMembers.toLocaleString() : '—'}
                </dd>
              </div>
              <div class="rounded-2xl border border-sky-300/12 bg-[#050D22]/80 px-3.5 py-2.5">
                <dt class="text-[11px] font-medium text-slate-400">Raters</dt>
                <dd class="mt-1 font-display text-lg font-bold text-[#22D3EE] tabular-nums">
                  {displayMalRaters !== null ? displayMalRaters.toLocaleString() : '—'}
                </dd>
              </div>
              <div class="rounded-2xl border border-sky-300/12 bg-[#050D22]/80 px-3.5 py-2.5">
                <dt class="text-[11px] font-medium text-slate-400">
                  {displayMalPopularityRank !== null ? 'Popularity Rank' : 'Favourites'}
                </dt>
                <dd class="mt-1 font-display text-lg font-bold text-white tabular-nums">
                  {#if displayMalPopularityRank !== null}
                    #{displayMalPopularityRank.toLocaleString()}
                  {:else}
                    {detail.favourites.toLocaleString()}
                  {/if}
                </dd>
              </div>
            </dl>

            <!-- AniList Theme Tags as clean meter rows -->
            {#if detail.tags.length > 0}
              <div class="mt-6 border-t border-sky-300/15 pt-5">
                <div class="text-xs font-bold tracking-wider text-slate-300 uppercase">
                  Series tags ({detail.tags.length})
                </div>
                <div class="mt-3 space-y-2.5">
                  {#each (expandedTagsFor === detail.id ? detail.tags : detail.tags.slice(0, 5)) as tag (tag.name)}
                    <button type="button" class="block min-h-11 w-full rounded-lg px-2 text-left hover:bg-sky-400/10 focus-visible:outline-cyan-300"
                      onclick={() => onSelectTag(tag.name)} aria-label={'Browse ' + tag.name + ', relevance ' + tag.rank + '%'}>
                      <div class="flex items-center justify-between text-xs">
                        <span class="font-medium text-slate-200">{tag.name}</span>
                        <span class="font-mono text-[#38BDF8] tabular-nums">{tag.rank}%</span>
                      </div>
                      <div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-sky-300/10">
                        <div
                          class="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#22D3EE]"
                          style={`width: ${tag.rank}%`}
                        ></div>
                      </div>
                    </button>
                  {/each}
                  {#if detail.tags.length > 5}
                    <button type="button" class="min-h-11 w-full text-sm font-semibold text-cyan-300 hover:underline"
                      aria-expanded={expandedTagsFor === detail.id}
                      onclick={() => (expandedTagsFor = expandedTagsFor === detail.id ? null : detail.id)}>
                      {expandedTagsFor === detail.id ? 'Show fewer tags' : 'Show all ' + detail.tags.length + ' tags'}
                    </button>
                  {/if}
                </div>
              </div>
            {/if}
          </div>

          <!-- Personal Watch Notes & Impressions -->
          <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/90 p-5 md:bg-[#08132B]/60 md:backdrop-blur-2xl sm:p-6">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display text-base font-bold text-white">
                Personal Watch Notes
              </h3>
              <button
                type="button"
                onclick={savePersonalNote}
                class="rounded-xl bg-sky-500/20 px-3.5 py-1.5 text-xs font-bold tracking-wide text-[#38BDF8] uppercase ring-1 ring-sky-300/30 transition-colors hover:bg-[#0EA5E9] hover:text-white"
              >
                {noteSaved ? 'Saved' : 'Save'}
              </button>
            </div>
            <p class="mt-1 text-xs text-slate-400">
              {authStore.user
                ? 'Synced to your account across devices.'
                : 'Saved on this device. Sign in to sync across devices.'}
            </p>
            <textarea
              bind:value={personalNote}
              rows="3"
              placeholder={`Write notes or episode reminders for ${detail.title}...`}
              aria-label={`Personal notes for ${detail.title}`}
              class="mt-3 w-full rounded-2xl border border-sky-300/18 bg-[#040B1B]/90 px-3.5 py-2.5 text-base text-slate-100 placeholder-slate-500 focus:border-[#38BDF8]/60 focus:outline-none sm:text-sm"
            ></textarea>
          </div>
        </aside>
      </div>
    </section>

    <!-- 2b. COMPLETE FRANCHISE WATCH ORDER SECTION -->
    <WatchOrderSection
      progress={episodeProgressMap}
      {watchOrder}
      loading={loadingWatchOrder}
      error={watchOrderError}
      currentTitle={detail.title}
      {watchlistIds}
      {onSelectAnimeId}
      onRetry={retryWatchOrder}
    />

    <!-- 2c. OFFICIAL FREE & LICENSED STREAMING PLATFORMS -->
    <RegionGuide id={activeEpisodeSeasonId || detail.id}/>
    <WhereToWatchSection
      providers={activeStreamingProviders}
      seriesTitle={displayedSeasonTitle || detail.title}
      {activeEmbedId}
      onSelectEmbed={(id) => {
        if (id) activeEpisodeIndex = null;
        activeEmbedId = id;
      }}
    />

    <!-- 3. CRUNCHYROLL-STYLE EPISODES & SEASON SWITCHER SECTION -->
    <section id="detail-episodes" class="scroll-mt-36 mx-auto max-w-[1440px] px-4 pt-10 sm:px-6 sm:pt-14 lg:px-10">
      <label class="mb-4 flex items-center gap-3 text-sm text-cyan-200"><input type="checkbox" bind:checked={$preferences.shield}/> Spoiler shield · Hide unwatched titles and summaries</label>
      <div class="flex flex-col justify-between gap-4 border-b border-sky-300/15 pb-5 sm:flex-row sm:items-center">
        <div>
          <div class="flex flex-wrap items-center gap-3">
            <h2 class="font-display text-2xl font-bold tracking-tight text-white">Episodes</h2>
            <span class="font-mono text-xs font-semibold text-[#38BDF8] tabular-nums">
              {#if loadingSeasonEpisodes}
                Syncing Season...
              {:else if activeEpisodesList.length > 0}
                {activeEpisodesList.length} Indexed
              {:else if displayedSeasonTotal}
                {displayedSeasonTotal} Listed · 0 Indexed
              {:else}
                0 Indexed
              {/if}
            </span>
            {#if watchedEpisodeCount > 0}
              <span class="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-emerald-300 tabular-nums">
                <CheckCircle2 class="h-3.5 w-3.5" />
                <span>
                  {watchedEpisodeCount}{totalEpisodeCountForProgress ? ` / ${totalEpisodeCountForProgress}` : ''} Watched
                </span>
              </span>
            {/if}
          </div>
          <p class="mt-1 text-xs text-slate-300/70">
            <span class="font-semibold text-slate-200">{displayedSeasonTitle}</span>
            <span class="mx-1.5 text-slate-500">·</span>
            <span>{displayedSourceLabel}</span>
          </p>
          {#if watchedEpisodeCount > 0 && totalEpisodeCountForProgress}
            <div class="mt-2.5 flex items-center gap-3">
              <div class="h-1.5 w-48 max-w-full overflow-hidden rounded-full bg-sky-300/15">
                <div
                  class="h-full rounded-full bg-gradient-to-r from-emerald-400 to-[#22D3EE] transition-all duration-300"
                  style={`width: ${watchedProgressPct}%`}
                ></div>
              </div>
              <span class="font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                {watchedProgressPct}%
              </span>
            </div>
          {/if}
        </div>

        <div class="flex flex-wrap items-center gap-2.5 sm:gap-3">
          {#if hasFillerMetadata}
            <div class="inline-flex items-center rounded-xl border border-sky-300/15 bg-[#08132B]/90 p-1" role="group" aria-label="Filter canon and filler episodes">
              <Filter class="mx-1.5 h-3.5 w-3.5 text-[#38BDF8]" />
              <button
                type="button"
                onclick={() => {
                  episodeFilter = 'all';
                  episodePage = 0;
                }}
                class="rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors {episodeFilter === 'all'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-300 hover:text-white'}"
              >
                All
              </button>
              <button
                type="button"
                onclick={() => {
                  episodeFilter = 'canon';
                  episodePage = 0;
                }}
                class="rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors {episodeFilter === 'canon'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'}"
              >
                Canon ({canonEpisodeCount})
              </button>
              <button
                type="button"
                onclick={() => {
                  episodeFilter = 'filler';
                  episodePage = 0;
                }}
                class="rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors {episodeFilter === 'filler'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-300 hover:text-white'}"
              >
                Filler ({fillerEpisodeCount})
              </button>
            </div>
          {/if}
          {#if activeEpisodeSeasonId !== detail.id}
            <button
              type="button"
              onclick={() => onSelectAnimeId(activeEpisodeSeasonId)}
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42]/92 px-3.5 py-2 text-xs font-semibold text-[#38BDF8] md:bg-[#0D1E42]/85 md:backdrop-blur-xl transition-colors hover:bg-[#163066] hover:text-white"
            >
              <span>Open Season Page</span>
              <ExternalLink class="h-3.5 w-3.5" />
            </button>
          {/if}

          <!-- Crunchyroll Season / Franchise Switcher Dropdown -->
          {#if seasonSwitcherOptions.length > 1}
            <div bind:this={seasonMenuContainer} class="relative max-w-full">
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  seasonMenuOpen = !seasonMenuOpen;
                }}
                aria-expanded={seasonMenuOpen}
                class="inline-flex max-w-full items-center gap-2 rounded-xl bg-[#0D1E42]/92 px-3.5 py-2 text-xs font-semibold text-white md:bg-[#0D1E42]/85 md:backdrop-blur-xl transition-colors hover:bg-[#163066] sm:px-4"
              >
                <Layers class="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                <span class="max-w-[180px] truncate sm:max-w-[220px]">{displayedSeasonTitle}</span>
                <ChevronDown
                  class="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 {seasonMenuOpen
                    ? 'rotate-180'
                    : ''}"
                />
              </button>

              {#if seasonMenuOpen}
                <!-- Desktop / Tablet Anchored Dropdown -->
                <div class="hidden sm:block sm:absolute sm:right-0 sm:z-30 sm:mt-2 sm:w-80 overflow-hidden rounded-2xl border border-sky-300/20 bg-[#08132B]/95 p-1.5 shadow-[0_20px_50px_rgba(3,12,35,0.9)] md:backdrop-blur-xl">
                  <div class="px-3 py-1.5 text-[10px] font-bold tracking-wider text-[#38BDF8] uppercase">
                    Switch Season / Related Entry
                  </div>
                  <div class="max-h-80 space-y-0.5 overflow-y-auto overscroll-contain">
                    {#each seasonSwitcherOptions as opt (opt.id + opt.relationType)}
                      {@const isSelected = opt.id === activeEpisodeSeasonId}
                      <button
                        type="button"
                        onclick={() => selectEpisodeSeason(opt.id)}
                        class="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors {isSelected
                          ? 'bg-sky-900/65'
                          : 'hover:bg-sky-900/45'}"
                      >
                        {#if opt.coverImage}
                          <img
                            src={opt.coverImage}
                            alt={opt.title}
                            referrerpolicy="no-referrer"
                            class="h-10 w-7 shrink-0 rounded object-cover"
                          />
                        {/if}
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-2 text-[10px] font-bold text-[#22D3EE] uppercase">
                            <span>{opt.relationType}</span>
                            {#if opt.episodes}
                              <span class="font-mono text-slate-400 tabular-nums">
                                · {opt.episodes} eps
                              </span>
                            {:else if opt.format}
                              <span class="font-mono text-slate-400">· {opt.format}</span>
                            {/if}
                          </div>
                          <div class="truncate text-xs font-semibold text-white">{opt.title}</div>
                        </div>
                        {#if isSelected}
                          <Check class="h-4 w-4 shrink-0 text-[#38BDF8]" />
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>

                <!-- Mobile Portaled Bottom Sheet Season Switcher (avoids horizontal clipping on narrow viewports) -->
                <div
                  use:portal
                  bind:this={mobileSeasonSheetEl}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Switch season"
                  tabindex="-1"
                  class="fixed inset-0 z-[95] flex items-end bg-[#02050E]/82 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden"
                  onclick={(e) => {
                    if (e.target === mobileSeasonSheetEl) {
                      seasonMenuOpen = false;
                    }
                  }}
                  onkeydown={(e) => {
                    if (e.key === 'Escape') {
                      seasonMenuOpen = false;
                    }
                  }}
                >
                  <div class="w-full overflow-hidden rounded-2xl border border-sky-300/25 bg-[#08132B] shadow-[0_24px_60px_rgba(2,6,23,0.95)]">
                    <div class="flex items-center justify-between border-b border-sky-300/15 px-4 py-3">
                      <span class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
                        Switch Season / Related Entry
                      </span>
                      <button
                        type="button"
                        onclick={() => (seasonMenuOpen = false)}
                        aria-label="Close season switcher"
                        class="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0D1E42] text-slate-300 hover:text-white"
                      >
                        <X class="h-4 w-4" />
                      </button>
                    </div>
                    <div class="max-h-[60dvh] space-y-1 overflow-y-auto overscroll-contain p-2">
                      {#each seasonSwitcherOptions as opt (opt.id + opt.relationType)}
                        {@const isSelected = opt.id === activeEpisodeSeasonId}
                        <button
                          type="button"
                          onclick={() => selectEpisodeSeason(opt.id)}
                          class="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors {isSelected
                            ? 'bg-sky-900/70'
                            : 'active:bg-sky-900/50'}"
                        >
                          {#if opt.coverImage}
                            <img
                              src={opt.coverImage}
                              alt={opt.title}
                              referrerpolicy="no-referrer"
                              class="h-11 w-8 shrink-0 rounded object-cover"
                            />
                          {/if}
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2 text-[10px] font-bold text-[#22D3EE] uppercase">
                              <span>{opt.relationType}</span>
                              {#if opt.episodes}
                                <span class="font-mono text-slate-400 tabular-nums">
                                  · {opt.episodes} eps
                                </span>
                              {:else if opt.format}
                                <span class="font-mono text-slate-400">· {opt.format}</span>
                              {/if}
                            </div>
                            <div class="truncate text-xs font-semibold text-white">{opt.title}</div>
                          </div>
                          {#if isSelected}
                            <Check class="h-4 w-4 shrink-0 text-[#38BDF8]" />
                          {/if}
                        </button>
                      {/each}
                    </div>
                  </div>
                </div>
              {/if}
            </div>
          {/if}

          {#if activeEpisodesList.length > 1}
            <button
              type="button"
              onclick={() => {
                episodeSortAsc = !episodeSortAsc;
                episodePage = 0;
              }}
              class="inline-flex items-center gap-2 rounded-xl bg-[#0D1E42]/92 px-4 py-2 text-xs font-semibold text-white md:bg-[#0D1E42]/85 md:backdrop-blur-xl transition-colors hover:bg-[#163066] hover:text-[#38BDF8]"
            >
              <ArrowUpDown class="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{episodeSortAsc ? 'Oldest First' : 'Newest First'}</span>
            </button>
          {/if}
        </div>
      </div>

      {#if activeEpisodePlayer}
        <div
          id="detail-episodes-player"
          class="mt-6 overflow-hidden rounded-3xl border border-cyan-300/35 bg-[#061026]/95 shadow-[0_24px_70px_rgba(2,10,30,0.88)]"
        >
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/15 px-4 py-3 sm:px-5 sm:py-3.5">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold tracking-wider text-emerald-300 uppercase">
                <ShieldCheck class="h-3.5 w-3.5" />
                <span>
                  Playing In-Site · {activeEpisodePlayer.inSiteProvider || activeEpisodePlayer.site}
                </span>
                <span class="font-mono text-[#22D3EE]">· Episode {activeEpisodePlayer.epNum}</span>
              </div>
              <div class="mt-0.5 truncate text-sm font-semibold text-white">
                {($preferences.shield&&!watchedEpisodeSet.has(activeEpisodePlayer.epNum))?'Episode '+activeEpisodePlayer.epNum:activeEpisodePlayer.title}
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onclick={(e) => activeEpisodePlayer && toggleEpisodeWatched(activeEpisodePlayer.epNum, e)}
                class="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors {activeEpisodePlayer &&
                watchedEpisodeSet.has(activeEpisodePlayer.epNum)
                  ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                  : 'bg-[#0D1E42] text-slate-200 hover:bg-[#163066] hover:text-white'}"
              >
                {#if activeEpisodePlayer && watchedEpisodeSet.has(activeEpisodePlayer.epNum)}
                  <CheckCircle2 class="h-3.5 w-3.5 text-emerald-300" />
                  <span>Watched</span>
                {:else}
                  <Circle class="h-3.5 w-3.5 text-slate-400" />
                  <span>Mark Watched</span>
                {/if}
              </button>
              {#if activeEpisodePlayer && activeEpisodePlayer.epNum > 1 && !watchedEpisodeSet.has(activeEpisodePlayer.epNum)}
                <button
                  type="button"
                  onclick={(e) => activeEpisodePlayer && markWatchedUpTo(activeEpisodePlayer.epNum, e)}
                  class="inline-flex items-center gap-1 rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-[#38BDF8] transition-colors hover:bg-[#163066] hover:text-white"
                  title={`Mark episodes 1 through ${activeEpisodePlayer.epNum} as watched`}
                >
                  <span>Mark 1–{activeEpisodePlayer.epNum}</span>
                </button>
              {/if}
              <button
                type="button"
                disabled={!activeEpisodePlayer.hasPrev}
                onclick={() =>
                  activeEpisodePlayer && playEpisodeInSite(activeEpisodePlayer.index - 1)}
                class="inline-flex items-center gap-1 rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#163066] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowLeft class="h-3.5 w-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={!activeEpisodePlayer.hasNext}
                onclick={() =>
                  activeEpisodePlayer && playEpisodeInSite(activeEpisodePlayer.index + 1)}
                class="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-3.5 py-2 text-xs font-bold text-white transition-transform hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>Next Episode</span>
              </button>
              <a
                href={activeEpisodePlayer.url}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-[#38BDF8] transition-colors hover:bg-[#163066] hover:text-white"
              >
                <span>YouTube</span>
                <ExternalLink class="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onclick={() => (activeEpisodeIndex = null)}
                aria-label="Close episode player"
                class="inline-flex items-center gap-1 rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-[#163066] hover:text-white"
              >
                <X class="h-3.5 w-3.5" />
                <span>Close</span>
              </button>
            </div>
          </div>

          {#if activeEpisodePlayer.inSiteEmbedUrl}
            <YouTubeRegionPlayer
              embedUrl={activeEpisodePlayer.inSiteEmbedUrl}
              youtubeWatchUrl={activeEpisodePlayer.url}
              title={`${displayedSeasonTitle} — ${($preferences.shield&&!watchedEpisodeSet.has(activeEpisodePlayer.epNum))?'Episode '+activeEpisodePlayer.epNum:activeEpisodePlayer.title}`}
              providerName={activeEpisodePlayer.inSiteProvider || activeEpisodePlayer.site}
            />
          {/if}
        </div>
      {/if}

      {#if activeEpisodesList.length}
        <div class="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-sky-300/15 bg-[#08152d] p-3 sm:px-4">
          <label class="flex min-h-11 w-full items-center gap-2 rounded-xl border border-sky-200/20 bg-[#040c1c] px-3 focus-within:border-cyan-300 sm:max-w-md sm:flex-1">
            <Search class="h-4 w-4 shrink-0 text-cyan-300" />
            <input type="search" aria-label="Find episode by number or title"
              placeholder="Episode number or title"
              class="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-slate-400 sm:text-sm"
              bind:value={episodeQuery} oninput={() => { episodePage = 0; showAllEpisodes = false; }} />
          </label>
          <span role="status" class="text-xs font-semibold text-sky-200 tabular-nums">
            {filteredStreamingEpisodes.length} of {activeEpisodesList.length} episodes
          </span>
          {#if $preferences.shield}
            <span class="text-xs text-slate-300 sm:ml-auto">Use numbers for unwatched episodes</span>
          {/if}
        </div>
      {/if}

      {#if loadingSeasonEpisodes || (activeEpisodeSeasonId === detail.id && enrichingEpisodes && activeEpisodesList.length === 0)}
        <AnimeSkeletonScreen variant="episodes" label="Loading episode guide..." />
      {:else if seasonEpisodesError}
        <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-6 text-center sm:p-8">
          <p class="font-display text-lg font-bold text-white">
            Unable to Load Episodes for {displayedSeasonTitle}
          </p>
          <p class="mt-1.5 text-xs text-slate-300/75">{seasonEpisodesError}</p>
          <div class="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onclick={() => selectEpisodeSeason(activeEpisodeSeasonId, true)}
              class="rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase"
            >
              Retry Season
            </button>
            <button
              type="button"
              onclick={() => detail && selectEpisodeSeason(detail.id)}
              class="rounded-xl bg-[#0D1E42]/85 px-5 py-2.5 text-xs font-bold tracking-wide text-slate-200 uppercase transition-colors hover:bg-[#163066] hover:text-white"
            >
              Back to {detail.title}
            </button>
          </div>
        </div>
      {:else if orderedStreamingEpisodes.length > 0}
        {#if activeDirectPlatforms.length > 0}
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Official Platforms:
            </span>
            {#each activeDirectPlatforms as platform (platform.id)}
              <a
                href={platform.url}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/15 bg-[#0D1E42]/80 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:bg-[#163066] hover:text-white"
              >
                <span>{platform.displayName}</span>
                <ExternalLink class="h-3 w-3 text-[#38BDF8]" />
              </a>
            {/each}
          </div>
        {/if}

        <label class="mt-4 flex items-center gap-2 text-sm text-sky-200">
          <input type="checkbox" bind:checked={$preferences.hideThumbnails} />
          Hide unwatched episode images
        </label>

        {#if isPaginatedEpisodes && episodeRangeBatches.length > 1}
          <div class="mt-5 flex items-center gap-2">
            <button
              type="button"
              onclick={() => (episodePage = Math.max(0, safeEpisodePage - 1))}
              disabled={safeEpisodePage <= 0}
              class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0D1E42]/90 text-slate-200 shadow-sm transition-colors hover:border-cyan-300/45 hover:bg-[#163066] hover:text-white disabled:pointer-events-none disabled:invisible"
              title="Previous Episode Range"
            >
              <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div bind:this={rangeRail} class="no-scrollbar flex flex-1 items-center gap-2 overflow-x-auto pb-1">
              {#each episodeRangeBatches as batch (batch.pageIdx)}
                <button
                  type="button"
                  onclick={() => (episodePage = batch.pageIdx)}
                  class="shrink-0 rounded-xl px-3.5 py-2 font-mono text-[11px] font-bold tracking-wide whitespace-nowrap tabular-nums transition-colors {safeEpisodePage ===
                  batch.pageIdx
                    ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.35)]'
                    : 'bg-[#0D1E42]/80 text-slate-300 hover:bg-[#163066] hover:text-white'}"
                >
                  {batch.label}
                </button>
              {/each}
            </div>
            <button
              type="button"
              onclick={() => (episodePage = Math.min(episodeRangeBatches.length - 1, safeEpisodePage + 1))}
              disabled={safeEpisodePage >= episodeRangeBatches.length - 1}
              class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0D1E42]/90 text-slate-200 shadow-sm transition-colors hover:border-cyan-300/45 hover:bg-[#163066] hover:text-white disabled:pointer-events-none disabled:invisible"
              title="Next Episode Range"
            >
              <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        {/if}

        <div class="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
          {#each orderedStreamingEpisodes as ep (`${activeEpisodeSeasonId}-${ep.epNum}-${ep.title}`)}
            {@const isCurrentlyPlaying = activeEpisodeIndex === ep.originalIndex}
            {@const isWatched = watchedEpisodeSet.has(ep.epNum)}
            {@const hiddenEpisode = $preferences.shield && !isWatched}
            {@const still = episodeCardImage(ep.thumbnail, $preferences.hideThumbnails === true && !isWatched, duplicateArt, episodeFailedMap)}
            {#if ep.inSiteEmbedUrl}
              <div
                class="gpu-layer group flex flex-col overflow-hidden rounded-2xl border text-left transition-transform duration-200 ease-out hover:-translate-y-1 {isCurrentlyPlaying
                  ? 'border-emerald-400/70 bg-[#0D2149] shadow-[0_0_28px_rgba(16,185,129,0.2)]'
                  : isWatched
                    ? 'border-emerald-400/35 bg-[#09152E]/75'
                    : 'border-sky-300/15 bg-[#09152E]/85 hover:border-emerald-300/55'}"
              >
                <button
                  type="button"
                  onclick={() => playEpisodeInSite(ep.originalIndex)}
                  class="relative aspect-[16/9] w-full overflow-hidden bg-[#040814] text-left"
                >
                  {#if still}
                    {@const epThumb = still}
                    {#key epThumb}
                      <img
                        use:episodeImage={() => (episodeFailedMap[epThumb] = true)}
                        src={epThumb}
                        alt={hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-full w-full object-cover transition-[transform,opacity] duration-300 group-hover:scale-105 {isWatched ? 'opacity-70' : 'opacity-100'}"
                      />
                    {/key}
                  {:else}
                    <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0F2347] to-[#040814]">
                      <span class="font-mono text-3xl font-bold text-sky-200">EP {ep.epNum}</span>
                    </div>
                  {/if}

                  <div class="absolute inset-0 bg-gradient-to-t from-[#040814]/85 via-transparent to-transparent"></div>

                  <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <span class="rounded-md bg-emerald-500/90 px-2 py-0.5 font-mono text-[10px] font-bold text-white uppercase shadow">
                      {isCurrentlyPlaying ? 'Playing' : 'Free · In-Site'}
                    </span>
                    {#if ep.isFiller}
                      <span class="rounded-md bg-amber-500/90 px-2 py-0.5 font-mono text-[10px] font-bold text-white uppercase shadow">
                        Filler
                      </span>
                    {:else if ep.isRecap}
                      <span class="rounded-md bg-slate-600/90 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-100 uppercase shadow">
                        Recap
                      </span>
                    {/if}
                  </div>

                  <div class="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                    <span class="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-r from-[#059669] to-[#06B6D4] text-white shadow-[0_8px_20px_rgba(16,185,129,0.45)]">
                      <Play class="ml-0.5 h-5 w-5 fill-white" />
                    </span>
                  </div>

                  <div class="absolute right-2.5 bottom-2.5 rounded-md bg-[#040814]/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-200 tabular-nums">
                    {ep.runtime || displayedSeasonDuration
                      ? `${ep.runtime || displayedSeasonDuration}m`
                      : 'HD'}
                  </div>
                </button>

                <div class="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div class="flex items-center justify-between gap-2 text-[11px] font-bold text-emerald-300 uppercase">
                      <span>{ep.inSiteProvider || ep.site}</span>
                      <span class="font-mono text-slate-400 tabular-nums">E{ep.epNum}</span>
                    </div>
                    <button
                      type="button"
                      onclick={() => playEpisodeInSite(ep.originalIndex)}
                      class="mt-1.5 block w-full text-left"
                    >
                      <h3 class="line-clamp-2 text-sm font-semibold text-white transition-colors group-hover:text-emerald-300">
                        {hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                      </h3>
                    </button>
                    {#if !hiddenEpisode && ep.overview}
                      <p class="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-300/70">
                        {ep.overview}
                      </p>
                    {/if}
                  </div>
                  <div class="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <button
                      type="button"
                      onclick={(e) => toggleEpisodeWatched(ep.epNum, e)}
                      title={isWatched ? 'Mark as unwatched' : `Mark watched (Shift+click to mark 1–${ep.epNum})`}
                      class="inline-flex items-center gap-1 font-semibold transition-colors {isWatched
                        ? 'text-emerald-300 hover:text-emerald-200'
                        : 'text-slate-400 hover:text-white'}"
                    >
                      {#if isWatched}
                        <CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
                        <span>Watched</span>
                      {:else}
                        <Circle class="h-3.5 w-3.5" />
                        <span>Mark</span>
                      {/if}
                    </button>
                    <div class="flex items-center gap-2">
                      {#if framevmaxReviewMap[ep.epNum]}
                        <button
                          type="button"
                          onclick={() => watchEpisodeReview(ep.epNum)}
                          class="inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/30 hover:text-white cursor-pointer"
                        >
                          <Play class="h-2.5 w-2.5 fill-cyan-300" />
                          <span>Review</span>
                        </button>
                      {/if}
                      <button
                        type="button"
                        onclick={() => playEpisodeInSite(ep.originalIndex)}
                        class="inline-flex items-center gap-1 font-semibold text-emerald-300 hover:text-white"
                      >
                        <Play class="h-3 w-3 fill-emerald-300" />
                        <span>{isCurrentlyPlaying ? 'Now Playing' : 'Play Here'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            {:else}
              {@const isGuideOnly = isGuidePlaceholderEpisode(ep)}
              {@const epFallbackSearch = ep.fallbackSearchUrl || buildOfficialYouTubeSearchUrl(displayedSeasonTitle, ep.epNum)}
              <div
                class="gpu-layer group flex flex-col overflow-hidden rounded-2xl border bg-[#09152E]/85 transition-transform duration-200 ease-out {ep.isUpcoming
                  ? 'border-sky-300/15 opacity-60 grayscale-[35%] pointer-events-none'
                  : isWatched
                    ? 'border-emerald-400/35 bg-[#09152E]/75 hover:-translate-y-1 hover:border-emerald-300/55'
                    : 'border-sky-300/15 hover:-translate-y-1 hover:border-cyan-300/45'}"
              >
                {#if ep.isUpcoming}
                  <div class="relative aspect-[16/9] w-full overflow-hidden bg-[#040814] cursor-not-allowed">
                    {#if still}
                      {@const epThumbOut = still}
                      {#key epThumbOut}
                        <img
                          use:episodeImage={() => (episodeFailedMap[epThumbOut] = true)}
                          src={epThumbOut}
                          alt={hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          class="h-full w-full object-cover opacity-75"
                        />
                      {/key}
                    {:else}
                      <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0F2347] to-[#040814]">
                        <span class="font-mono text-3xl font-bold text-sky-200">EP {ep.epNum}</span>
                      </div>
                    {/if}

                    <div class="absolute inset-0 bg-gradient-to-t from-[#040814]/90 via-[#040814]/40 to-transparent"></div>

                    <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      <span class="rounded-md bg-[#040814]/90 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400 ring-1 ring-slate-400/30 uppercase shadow">
                        Upcoming Episode
                      </span>
                      {#if ep.isFiller}
                        <span class="rounded-md bg-amber-500/80 px-2 py-0.5 font-mono text-[10px] font-bold text-white uppercase shadow">
                          Filler
                        </span>
                      {/if}
                    </div>

                    <div class="absolute right-2.5 bottom-2.5 rounded-md bg-[#040814]/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-400 tabular-nums">
                      {ep.runtime || displayedSeasonDuration
                        ? `${ep.runtime || displayedSeasonDuration}m`
                        : 'HD'}
                    </div>
                  </div>
                {:else}
                  <a
                    href={ep.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="relative aspect-[16/9] w-full overflow-hidden bg-[#040814]"
                  >
                    {#if still}
                      {@const epThumbOut = still}
                      {#key epThumbOut}
                        <img
                          use:episodeImage={() => (episodeFailedMap[epThumbOut] = true)}
                          src={epThumbOut}
                          alt={hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          class="h-full w-full object-cover transition-[transform,opacity] duration-300 group-hover:scale-105 {isWatched ? 'opacity-70' : 'opacity-100'}"
                        />
                      {/key}
                    {:else}
                      <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0F2347] to-[#040814]">
                        <span class="font-mono text-3xl font-bold text-sky-200">EP {ep.epNum}</span>
                      </div>
                    {/if}

                    <div class="absolute inset-0 bg-gradient-to-t from-[#040814]/85 via-transparent to-transparent"></div>

                    {#if ep.isFiller || ep.isRecap}
                      <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        {#if ep.isFiller}
                          <span class="rounded-md bg-amber-500/90 px-2 py-0.5 font-mono text-[10px] font-bold text-white uppercase shadow">
                            Filler
                          </span>
                        {:else if ep.isRecap}
                          <span class="rounded-md bg-slate-600/90 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-100 uppercase shadow">
                            Recap
                          </span>
                        {/if}
                      </div>
                    {/if}

                    <div class="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                      <span class="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_8px_20px_rgba(14,165,233,0.45)]">
                        <Play class="ml-0.5 h-5 w-5 fill-white" />
                      </span>
                    </div>

                    <div class="absolute right-2.5 bottom-2.5 rounded-md bg-[#040814]/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-200 tabular-nums">
                      {ep.runtime || displayedSeasonDuration
                        ? `${ep.runtime || displayedSeasonDuration}m`
                        : 'HD'}
                    </div>
                  </a>
                {/if}

                <div class="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div class="flex items-center justify-between gap-2 text-[11px] font-bold text-[#38BDF8] uppercase">
                      <span class="truncate">{ep.site}</span>
                      <span class="shrink-0 font-mono text-slate-400 tabular-nums">E{ep.epNum}</span>
                    </div>
                    {#if ep.isUpcoming}
                      <h3 class="mt-1.5 line-clamp-2 text-sm font-semibold text-slate-400">
                        {hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                      </h3>
                    {:else}
                      <a
                        href={ep.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="mt-1.5 block"
                      >
                        <h3 class="line-clamp-2 text-sm font-semibold text-white transition-colors hover:text-[#38BDF8]">
                          {hiddenEpisode ? 'Episode '+ep.epNum : ep.title}
                        </h3>
                      </a>
                    {/if}
                    {#if !hiddenEpisode && ep.overview}
                      <p class="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-300/70">
                        {ep.overview}
                      </p>
                    {/if}
                  </div>
                  <div class="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    {#if !ep.isUpcoming && framevmaxReviewMap[ep.epNum]}
                      <button
                        type="button"
                        onclick={() => watchEpisodeReview(ep.epNum)}
                        class="inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/30 hover:text-white cursor-pointer"
                      >
                        <Play class="h-2.5 w-2.5 fill-cyan-300" />
                        <span>Review</span>
                      </button>
                    {/if}
                    {#if !ep.isUpcoming}
                      <button
                        type="button"
                        onclick={(e) => toggleEpisodeWatched(ep.epNum, e)}
                        title={isWatched ? 'Mark as unwatched' : `Mark watched (Shift+click to mark 1–${ep.epNum})`}
                        class="inline-flex items-center gap-1 font-semibold transition-colors {isWatched
                          ? 'text-emerald-300 hover:text-emerald-200'
                          : 'text-slate-400 hover:text-white'}"
                      >
                        {#if isWatched}
                          <CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
                          <span>Watched</span>
                        {:else}
                          <Circle class="h-3.5 w-3.5" />
                          <span>Mark</span>
                        {/if}
                      </button>
                    {:else}
                      <span class="truncate">
                        {ep.airingAt
                          ? ep.airingAt % 86400 === 0
                            ? `Airs ${new Date(ep.airingAt * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}`
                            : `Airs ${new Date(ep.airingAt * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric' })}`
                          : 'Scheduled'}
                      </span>
                    {/if}
                    <div class="flex items-center gap-2">
                      {#if !isGuideOnly && !ep.isUpcoming}
                        <a
                          href={epFallbackSearch}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Search licensed stream for your territory"
                          class="inline-flex items-center gap-1 font-semibold text-slate-400 transition-colors hover:text-[#38BDF8]"
                        >
                          <Search class="h-3 w-3" />
                          <span>Search</span>
                        </a>
                      {/if}
                      {#if !ep.isUpcoming}
                        <a
                          href={ep.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 font-semibold text-[#22D3EE] transition-colors hover:text-white"
                        >
                          <span>{isGuideOnly ? 'Details' : 'Watch'}</span>
                          <ExternalLink class="h-3 w-3" />
                        </a>
                      {:else}
                        <span class="font-mono text-[10px] text-slate-500 italic">Locked</span>
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
            {/if}
          {/each}
        </div>

        {#if isPaginatedEpisodes && episodeRangeBatches.length > 1}
          <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={safeEpisodePage <= 0}
              onclick={() => {
                episodePage = Math.max(0, safeEpisodePage - 1);
                scrollToEpisodes();
              }}
              class="rounded-xl bg-[#0D1E42]/85 px-4 py-2 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-[#163066] hover:text-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Prev Range
            </button>
            <span class="font-mono text-xs font-semibold text-slate-300 tabular-nums">
              {episodeRangeBatches[safeEpisodePage]?.label} ({safeEpisodePage + 1} / {episodeRangeBatches.length})
            </span>
            <button
              type="button"
              disabled={safeEpisodePage >= episodeRangeBatches.length - 1}
              onclick={() => {
                episodePage = Math.min(episodeRangeBatches.length - 1, safeEpisodePage + 1);
                scrollToEpisodes();
              }}
              class="rounded-xl bg-[#0D1E42]/85 px-4 py-2 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-[#163066] hover:text-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next Range
            </button>
          </div>
        {:else if sortedStreamingEpisodes.length > 12}
          <div class="mt-6 flex justify-center">
            <button
              type="button"
              onclick={() => (showAllEpisodes = !showAllEpisodes)}
              class="rounded-xl bg-[#0D1E42]/85 px-6 py-2.5 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-[#163066] hover:text-[#38BDF8]"
            >
              {showAllEpisodes
                ? 'Show Fewer Episodes'
                : `Show All ${sortedStreamingEpisodes.length} Episodes`}
            </button>
          </div>
        {/if}
      {:else if activeEpisodesList.length}
        <div class="mt-6 rounded-2xl border border-sky-300/15 p-6 text-center">
          <p class="text-sm text-slate-200">No episodes match your search and filters.</p>
          <button type="button" class="mt-2 min-h-11 px-4 text-sm font-bold text-cyan-300 hover:underline"
            onclick={() => { episodeQuery = ''; episodeFilter = 'all'; episodePage = 0; showAllEpisodes = false; }}>
            Clear search and filters
          </button>
        </div>
      {:else}
        <!-- Honest 100% Real Empty State when no episode guide is published yet -->
        <div class="mt-6 flex flex-col items-start justify-between gap-6 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-6 sm:flex-row sm:items-center">
          <div class="flex items-center gap-4">
            {#if displayedSeasonFallbackImage}
              <img
                src={displayedSeasonFallbackImage}
                alt={displayedSeasonTitle}
                loading="lazy"
                decoding="async"
                referrerpolicy="no-referrer"
                class="h-20 w-14 shrink-0 rounded-xl object-cover"
              />
            {:else}
              <div class="flex h-20 w-14 shrink-0 items-center justify-center rounded-xl bg-[#0D1E42]/80">
                <Film class="h-6 w-6 text-[#38BDF8]" />
              </div>
            {/if}

            <div>
              <div class="text-[11px] font-bold tracking-wider text-[#22D3EE] uppercase">
                {displayedSeasonFormat}
                {#if displayedSeasonTotal}
                  · {displayedSeasonTotal} Episodes Listed
                {/if}
                {#if displayedSeasonDuration}
                  · {displayedSeasonDuration}m per ep
                {/if}
              </div>
              <h3 class="mt-1 font-display text-lg font-bold text-white">
                {displayedSeasonTitle}
              </h3>
              <p class="mt-1 max-w-xl text-xs leading-relaxed text-slate-300/75">
                An individual episode guide with titles and thumbnails has not been published for this entry yet.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            {#if activeEpisodeSeasonId !== detail.id}
              <button
                type="button"
                onclick={() => onSelectAnimeId(activeEpisodeSeasonId)}
                class="rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2.5 text-xs font-bold text-white"
              >
                Open Full Series Page
              </button>
            {/if}
          </div>
        </div>
      {/if}
    </section>

    <!-- 4. CHARACTERS, VOICE CAST, STAFF & FRANCHISE RELATIONS -->
    <section id="detail-cast" class="scroll-mt-36 mx-auto max-w-[1440px] px-4 pt-12 sm:px-6 sm:pt-16 lg:px-10">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-sky-300/15 pb-4">
        <ScrollRail label="series filters">
        <div class="no-scrollbar flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto sm:flex-wrap sm:overflow-visible">
          {#each [
            ['cast', `Characters & Cast (${detail.characters.length})`],
            ['staff', `Production Staff (${detail.staff.length})`],
            ['relations', `Related Seasons & Franchise (${detail.relations.length})`],
          ] as [tabKey, tabLabel] (tabKey)}
            <button
              type="button"
              onclick={() => (activeSubTab = tabKey as typeof activeSubTab)}
              class="shrink-0 rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap transition-colors {activeSubTab ===
              tabKey
                ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_20px_rgba(14,165,233,0.35)]'
                : 'bg-[#0D1E42]/80 text-slate-300/85 hover:bg-[#163066] hover:text-white'}"
            >
              {tabLabel}
            </button>
          {/each}
        </div>
        </ScrollRail>

        <span class="hidden items-center gap-1.5 text-xs text-slate-400 sm:inline-flex">
          <Users class="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>Verified Production Credits</span>
        </span>
      </div>

      <div class="mt-6">
        {#if activeSubTab === 'cast'}
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {#each detail.characters as ch (ch.characterId)}
              <a
                href={`/character/${ch.characterId}`}
                onclick={(e) => {
                  if (!onSelectCharacterId) return;
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onSelectCharacterId(ch.characterId);
                }}
                class="group flex items-center justify-between gap-3 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-3.5 transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42]"
              >
                <div class="flex items-center gap-3 min-w-0">
                  {#if ch.characterImage}
                    <img
                      src={ch.characterImage}
                      alt={ch.characterName}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-14 w-11 shrink-0 rounded-xl object-cover object-top transition-transform duration-200 group-hover:scale-105"
                    />
                  {:else}
                    <div class="flex h-14 w-11 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0D1E42] text-xs font-bold text-[#38BDF8]">
                      {ch.characterName.slice(0, 1)}
                    </div>
                  {/if}
                  <div class="min-w-0">
                    <div class="truncate text-sm font-bold text-white transition-colors group-hover:text-[#38BDF8]">
                      {ch.characterName}
                    </div>
                    <div class="mt-0.5 text-[11px] font-medium text-slate-400">{ch.role}</div>
                  </div>
                </div>

                {#if ch.voiceActorName}
                  <div class="flex items-center gap-2.5 text-right min-w-0">
                    <div class="min-w-0">
                      <div class="truncate text-xs font-semibold text-[#38BDF8]">
                        {ch.voiceActorName}
                      </div>
                      {#if ch.voiceActorNative}
                        <div class="truncate text-[10px] text-slate-400">
                          {ch.voiceActorNative}
                        </div>
                      {/if}
                    </div>
                    {#if ch.voiceActorImage}
                      <img
                        src={ch.voiceActorImage}
                        alt={ch.voiceActorName}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-12 w-10 shrink-0 rounded-xl object-cover object-top"
                      />
                    {/if}
                  </div>
                {/if}
              </a>
            {/each}
          </div>
        {:else if activeSubTab === 'staff'}
          <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {#each detail.staff as member (member.id + member.role)}
              <div class="rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-4">
                <div class="text-[11px] font-bold tracking-wider text-[#38BDF8] uppercase">
                  {member.role}
                </div>
                <div class="mt-1 text-sm font-bold text-white">{member.name}</div>
                {#if member.nativeName}
                  <div class="mt-0.5 text-xs text-slate-400">{member.nativeName}</div>
                {/if}
              </div>
            {/each}
          </div>
        {:else if activeSubTab === 'relations'}
          {#if detail.relations.length === 0}
            <div class="rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-10 text-center text-sm text-slate-300/75">
              No related anime entries indexed for this title.
            </div>
          {:else}
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {#each detail.relations as rel (rel.id + rel.relationType)}
                <button
                  type="button"
                  onclick={() => onSelectAnimeId(rel.id)}
                  class="group flex items-center gap-4 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-3.5 text-left transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42]"
                >
                  {#if rel.coverImage}
                    <img
                      src={rel.coverImage}
                      alt={rel.title}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-20 w-14 shrink-0 rounded-xl object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  {/if}
                  <div class="min-w-0 flex-1">
                    <div class="text-[10px] font-bold tracking-wider text-[#22D3EE] uppercase">
                      {rel.relationType}
                    </div>
                    <div class="mt-1 line-clamp-2 text-sm font-bold text-white group-hover:text-[#38BDF8]">
                      {rel.title}
                    </div>
                    <div class="mt-1 text-[11px] text-slate-400">{rel.format ?? 'ANIME'}</div>
                  </div>
                </button>
              {/each}
            </div>
          {/if}
        {/if}
    </div>
  </section>

  <!-- 5. CRUNCHYROLL-STYLE "MORE LIKE THIS" RECOMMENDATIONS SHELF -->
  {#if detail.recommendations.length > 0}
    <section id="detail-recommendations" class="scroll-mt-36 mx-auto max-w-[1440px] px-4 pt-12 sm:px-6 sm:pt-16 lg:px-10">
      <div class="mb-6 flex items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-2xl font-bold tracking-tight text-white">
            More Like This
          </h2>
          <p class="mt-1 text-sm text-slate-300/70">
            Highest-rated community recommendations paired with {detail.title}.
          </p>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 md:grid-cols-4 lg:grid-cols-6">
        {#each detail.recommendations as rec (rec.id)}
          <article class="group relative">
            <div class="gpu-layer relative aspect-[2/3] w-full overflow-hidden rounded-2xl border border-sky-300/15 bg-[#09152E] shadow-[0_12px_28px_rgba(4,12,32,0.55)] transition-colors duration-150 group-hover:border-cyan-300/45">
              <button
                type="button"
                onclick={() => onSelectAnimeId(rec.id)}
                class="block h-full w-full text-left"
              >
                {#if rec.coverImage}
                  <img
                    src={rec.coverImage}
                    alt={rec.title}
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover transition-transform duration-200 ease-out md:group-hover:scale-105"
                  />
                {:else}
                  <div
                    class="flex h-full w-full items-end p-3"
                    style={`background: linear-gradient(135deg, ${rec.coverColor || '#1D4ED8'}, #061028);`}
                  >
                    <span class="font-display text-xs font-bold text-white">{rec.title}</span>
                  </div>
                {/if}

                <!-- Sapphire Hover Synopsis Card (desktop only so mobile single-tap opens detail page cleanly) -->
                <div class="pointer-events-none absolute inset-0 hidden flex-col justify-between bg-[#061028]/92 p-3.5 opacity-0 transition-opacity duration-150 md:flex md:group-hover:opacity-100">
                  <div>
                    <div class="flex items-center justify-between text-[11px] font-bold text-[#38BDF8]">
                      <span>{rec.format}</span>
                      {#if rec.averageScore}
                        <span class="tabular-nums">★ {(rec.averageScore / 20).toFixed(1)}</span>
                      {/if}
                    </div>
                    <h3 class="mt-1.5 line-clamp-2 font-display text-sm leading-snug font-bold text-white">
                      {rec.title}
                    </h3>
                    <p class="mt-2 line-clamp-4 text-[11px] leading-relaxed text-slate-200/80">
                      {rec.description}
                    </p>
                  </div>
                  <span class="text-[11px] font-bold tracking-wide text-[#22D3EE] uppercase">
                    View Series →
                  </span>
                </div>
              </button>

              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onToggleWatchlist(rec);
                }}
                aria-label={watchlistIds.has(rec.id)
                  ? `Remove ${rec.title} from watchlist`
                  : `Add ${rec.title} to watchlist`}
                class="absolute top-2 right-2 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#040814]/85 text-white transition-colors hover:bg-[#0EA5E9] md:top-2.5 md:right-2.5 md:h-8 md:w-8"
              >
                  {#if watchlistIds.has(rec.id)}
                    <Check class="h-3.5 w-3.5 text-[#22D3EE]" />
                  {:else}
                    <Bookmark class="h-3.5 w-3.5" />
                  {/if}
                </button>
              </div>

              <button
                type="button"
                onclick={() => onSelectAnimeId(rec.id)}
                class="mt-2.5 block w-full text-left"
              >
                <div class="line-clamp-2 text-sm leading-snug font-semibold text-white transition-colors group-hover:text-[#38BDF8]">
                  {rec.title}
                </div>
                <div class="mt-0.5 text-xs text-slate-400">
                  {rec.format}
                  {#if rec.averageScore}
                    · ★ {(rec.averageScore / 20).toFixed(1)}
                  {/if}
                </div>
              </button>
            </article>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>

<MangaDossierModal
  open={sourceMangaModalOpen}
  malId={sourceMangaTarget?.malId ?? null}
  initialTitle={sourceMangaTarget?.title ?? null}
  onClose={() => (sourceMangaModalOpen = false)}
/>

<style>
  .cinema{box-shadow:0 0 90px #1e73be44;border-radius:18px}
  @media(prefers-reduced-motion:no-preference){.cinema{animation:theater .35s ease-out}@keyframes theater{from{opacity:0;transform:scale(.98)}}}
  @media(max-width:639px){
    h1,h2,dd{overflow-wrap:anywhere}
    dl>div{min-width:0}
    #detail-overview dl{column-gap:12px}
  }
</style>
