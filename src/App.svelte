<script lang="ts">
  import { page } from '$app/state';
  import { tick, untrack } from 'svelte';
  import { ArrowRight, Building2, CalendarDays, Compass, Radio } from 'lucide-svelte';
  import AnimeCardShelf from './lib/components/AnimeCardShelf.svelte';
  import {onMount} from 'svelte';
  import {preferences} from './lib/preferences';

  import ViewerHub from './lib/components/ViewerHub.svelte';
  import SiteFooter from './lib/components/SiteFooter.svelte';
  import CatalogSection from './lib/components/CatalogSection.svelte';
  import CharacterDetailPage from './lib/components/CharacterDetailPage.svelte';
  import CookieConsentBanner from './lib/components/CookieConsentBanner.svelte';
  import Discovery from './lib/components/Discovery.svelte';
  import HeroSpotlight from './lib/components/HeroSpotlight.svelte';
  import HomeFaqSection from './lib/components/HomeFaqSection.svelte';
  import Navbar from './lib/components/Navbar.svelte';
  import NewReleasesSection from './lib/components/NewReleasesSection.svelte';
  import PolicyPages from './lib/components/PolicyPages.svelte';
  import SeasonalMatrix from './lib/components/SeasonalMatrix.svelte';
  import SeriesDetailPage from './lib/components/SeriesDetailPage.svelte';
  import StreamingPartnersMarquee from './lib/components/StreamingPartnersMarquee.svelte';
  import StudioChronicles from './lib/components/StudioChronicles.svelte';
  import WatchlistDrawer from './lib/components/WatchlistDrawer.svelte';
  import { authStore } from './lib/stores/authStore.svelte';
  import {
    mergeLocalWatchlistToCloud,
    removeCloudWatchlistEntry,
    subscribeCloudWatchlist,
    subscribeEpisodeProgress,
    upsertCloudWatchlistEntry,
  } from './lib/communityStore';
  import {
    fetchCalendarFromAnimeSchedule,
    fetchHomeFeedFromBrowser,
    fetchStudiosFromBrowser,
    getCachedHomeFeedSnapshot,
    resolveMalIdByTitle,
  } from './lib/anilistClient';
  import { getClixAniToMalMap } from './lib/clixIndex';
  import { stripCharacterBioForSeo } from './lib/shared/characterMarkup';
  import {
    DEFAULT_OG_IMAGE,
    VIEW_SEO,
    type AnimePageSeo,
    type CharacterPageSeo,
  } from './lib/shared/seo';
  import type {
    AniListStudioItem,
    AnimeDetail,
    AnimeScheduleCalendarItem,
    AnimeSummary,
    AppView,
    CalendarAirType,
    CharacterDetail,
    EpisodeWatchProgressEntry,
    WatchStatus,
    WatchlistEntry,
  } from './types/anilist';

  interface Props {
    initialView?: AppView;
    initialAnimeId?: number | null;
    initialAnimeSeo?: AnimePageSeo | null;
    initialCharacterId?: number | null;
    initialCharacterSeo?: CharacterPageSeo | null;
  }

  let {
    initialView = 'home',
    initialAnimeId = null,
    initialAnimeSeo = null,
    initialCharacterId = null,
    initialCharacterSeo = null,
  }: Props = $props();

  import { WATCHLIST_KEY, WATCHLIST_CHANGED } from './lib/shared/airingAlerts';
  const VALID_VIEWS: AppView[] = [
    'home',
    'releases',
    'browse',
    'calendar',
    'studios',
    'about',
    'privacy',
    'terms',
    'dmca',
    'contact',
  ];

  $effect(()=>{
    const profile=navigator as Navigator & {deviceMemory?:number;connection?:{saveData?:boolean}};
    const lite=profile.connection?.saveData || (profile.deviceMemory??8)<=4 || (profile.hardwareConcurrency||8)<=4;
    document.documentElement.classList.toggle('light-effects',lite);
    return ()=>document.documentElement.classList.remove('light-effects');
  });
  let activeView = $state<AppView>(untrack(() => initialView));
  let trending = $state<AnimeSummary[]>([]);
  let simulcasts = $state<AnimeSummary[]>([]);
  let topRated = $state<AnimeSummary[]>([]);
  let calendarItems = $state<AnimeScheduleCalendarItem[]>([]);
  let calendarAirType = $state<CalendarAirType>('sub');
  let calendarUpdatedAt = $state<string | null>(null);
  let calendarError = $state<string | null>(null);
  let resolvingCalendarId = $state<string | null>(null);

  // Studios explorer state (20 per page, popularity sorted)
  let studios = $state<AniListStudioItem[]>([]);
  let studiosPage = $state(1);
  let studiosHasNext = $state(false);
  let studiosTotalEstimated = $state(0);
  let studioSearchQuery = $state('');
  let loadingStudios = $state(true);
  let loadingMoreStudios = $state(false);
  let studioSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let studioError = $state(false);
  let latestStudioRequestToken = 0;

  let loadingHome = $state(true);
  let loadingSchedule = $state(true);
  let apiError = $state<string | null>(null);

  let selectedAnimeId = $state<number | null>(untrack(() => initialAnimeId));
  let activeAnimeDetailSeo = $state<AnimePageSeo | null>(untrack(() => initialAnimeSeo));
  let selectedCharacterId = $state<number | null>(untrack(() => initialCharacterId));
  let activeCharacterSeo = $state<CharacterPageSeo | null>(untrack(() => initialCharacterSeo));
  let watchlistFilter = $state<WatchStatus | 'All'>('All');
  let watchlistOpen = $state(false);
  let catalogTag = $state<string | null>(null);
  let footerGenre = $state<string | null>(null);
  let globalSearchQuery = $state<string | null>(null);
  let watchlist = $state<WatchlistEntry[]>([]);
  let episodeProgressMap = $state<Record<string, EpisodeWatchProgressEntry>>({});
  let homeInitialized = false;
  let studiosInitialized = false;
  let calendarInitialized = false;
  let hasInternalNavigation = false;

  function readAnimeIdFromUrl(): number | null {
    if (typeof window === 'undefined') return initialAnimeId;
    const pathMatch = window.location.pathname.match(/^\/anime\/(\d+)\/?$/);
    if (pathMatch) {
      const parsed = Number(pathMatch[1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    const raw = new URLSearchParams(window.location.search).get('anime');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function readCharacterIdFromUrl(): number | null {
    if (typeof window === 'undefined') return initialCharacterId;
    const pathMatch = window.location.pathname.match(/^\/character\/(\d+)\/?$/);
    if (pathMatch) {
      const parsed = Number(pathMatch[1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    const raw = new URLSearchParams(window.location.search).get('character');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function readViewFromUrl(): AppView {
    if (typeof window === 'undefined') return initialView;
    const slug = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase() as AppView;
    if (slug && VALID_VIEWS.includes(slug)) {
      return slug;
    }
    const raw = new URLSearchParams(window.location.search).get('view') as AppView | null;
    return raw && VALID_VIEWS.includes(raw) ? raw : 'home';
  }

  function buildPathForState(
    view: AppView,
    animeId: number | null,
    characterId: number | null = null
  ): string {
    if (characterId !== null) return `/character/${characterId}`;
    if (animeId !== null) return `/anime/${animeId}`;
    return view === 'home' ? '/' : `/${view}`;
  }

  function syncUrl(
    view: AppView,
    animeId: number | null,
    characterId: number | null = null,
    replace = false
  ) {
    if (typeof window === 'undefined') return;
    const nextPath = buildPathForState(view, animeId, characterId);
    if (window.location.pathname !== nextPath || window.location.search) {
      if (replace) {
        window.history.replaceState({ view, animeId, characterId }, '', nextPath);
      } else {
        hasInternalNavigation = true;
        window.history.pushState({ view, animeId, characterId }, '', nextPath);
      }
    }
  }

  function openAnimeDetail(id: number) {
    selectedCharacterId = null;
    activeCharacterSeo = null;
    selectedAnimeId = id;
    if (activeAnimeDetailSeo?.animeId !== id) {
      const known =
        trending.find((w) => w.id === id) ??
        simulcasts.find((w) => w.id === id) ??
        topRated.find((w) => w.id === id);
      activeAnimeDetailSeo = known
        ? {
            animeId: id,
            title: `${known.title} | EnterXEra Anime`,
            description: (known.description || `Episode guide, watch order, and studio credits for ${known.title} on EnterXEra Anime.`).slice(0, 165),
            image: known.bannerImage || known.coverImage || null,
            path: `/anime/${id}`,
          }
        : null;
    }
    syncUrl(activeView, id, null);
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function openCharacterDetail(characterId: number) {
    selectedAnimeId = null;
    activeAnimeDetailSeo = null;
    selectedCharacterId = characterId;
    if (activeCharacterSeo?.characterId !== characterId) {
      activeCharacterSeo = null;
    }
    syncUrl(activeView, null, characterId);
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function handleDetailLoaded(detail: AnimeDetail) {
    activeAnimeDetailSeo = {
      animeId: detail.id,
      title: `${detail.title} | EnterXEra Anime`,
      description: (
        detail.editorialSynopsis?.summary ||
        detail.description ||
        `Full episode guide, franchise watch order, and studio metadata for ${detail.title}.`
      ).slice(0, 165),
      image: detail.bannerImage || detail.heroPoster || detail.coverImage || null,
      path: `/anime/${detail.id}`,
    };
  }

  function handleCharacterLoaded(detail: CharacterDetail) {
    const seriesName = detail.flagshipMedia?.title;
    activeCharacterSeo = {
      characterId: detail.id,
      title: seriesName
        ? `${detail.name} (${seriesName}) — Character Profile | EnterXEra Anime`
        : `${detail.name} — Character Profile & Voice Actors | EnterXEra Anime`,
      description: stripCharacterBioForSeo(detail.description, detail.name),
      image: detail.image || detail.imageMedium || null,
      path: `/character/${detail.id}`,
    };
  }

  function closeAnimeDetail() {
    selectedAnimeId = null;
    activeAnimeDetailSeo = null;
    syncUrl(activeView, null, null);
    ensureViewDataLoaded(activeView, null, null);
  }

  function closeCharacterDetail() {
    if (hasInternalNavigation && typeof window !== 'undefined') {
      window.history.back();
      return;
    }
    selectedCharacterId = null;
    activeCharacterSeo = null;
    syncUrl(activeView, null, null);
    ensureViewDataLoaded(activeView, null, null);
  }

  async function navigateToView(view: AppView, sectionId?: string) {
    const viewChanged =
      activeView !== view || selectedAnimeId !== null || selectedCharacterId !== null;
    activeView = view;
    if (selectedAnimeId !== null) {
      selectedAnimeId = null;
      activeAnimeDetailSeo = null;
    }
    if (selectedCharacterId !== null) {
      selectedCharacterId = null;
      activeCharacterSeo = null;
    }
    syncUrl(view, null, null);
    ensureViewDataLoaded(view, null, null);
    await tick();

    if (sectionId) {
      const target = document.getElementById(sectionId);
      if (target) {
        target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
        return;
      }
    }
    if (viewChanged || !sectionId) {
      window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }

  async function loadStudiosPage(pageNum: number, query: string, append: boolean) {
    const token = ++latestStudioRequestToken;
    studioError = false;
    if (append) {
      loadingMoreStudios = true;
    } else {
      loadingStudios = true;
    }

    try {
      const data = await fetchStudiosFromBrowser(pageNum, 20, query.trim());
      if (token !== latestStudioRequestToken) return;

      if (append) {
        const seen = new Set(studios.map((s) => s.id));
        const nextItems = data.items.filter((s) => !seen.has(s.id));
        studios = [...studios, ...nextItems];
      } else {
        studios = data.items;
      }

      studiosPage = data.page;
      studiosHasNext = data.hasNextPage;
      studiosTotalEstimated = data.totalEstimated;
    } catch {
      if (token !== latestStudioRequestToken) return;
      studioError = true;
      if (!append) {
        studios = [];
        studiosHasNext = false;
      }
    } finally {
      if (token === latestStudioRequestToken) {
        loadingStudios = false;
        loadingMoreStudios = false;
      }
    }
  }

  function handleLoadMoreStudios() {
    if (loadingMoreStudios || !studiosHasNext) return;
    loadStudiosPage(studiosPage + 1, studioSearchQuery, true);
  }

  function handleStudioSearchChange(nextQuery: string) {
    studioSearchQuery = nextQuery;
    latestStudioRequestToken++;
    loadingStudios = true;
    loadingMoreStudios = false;
    studioError = false;
    if (studioSearchTimer) clearTimeout(studioSearchTimer);
    studioSearchTimer = setTimeout(() => {
      loadStudiosPage(1, nextQuery, false);
    }, 280);
  }

  let latestCalendarToken = 0;

  async function loadCalendar(airType: CalendarAirType = calendarAirType, forceRefresh = false) {
    const token = ++latestCalendarToken;
    if (calendarAirType !== airType) {
      calendarItems = [];
      calendarUpdatedAt = null;
    }
    calendarAirType = airType;
    loadingSchedule = true;
    calendarError = null;

    try {
      const data = await fetchCalendarFromAnimeSchedule(airType, forceRefresh);
      if (token !== latestCalendarToken) return;
      calendarItems = data.items;
      calendarUpdatedAt = data.updatedAt;
    } catch (err) {
      if (token === latestCalendarToken) {
        calendarError =
          err instanceof Error ? err.message : 'Unable to reach AnimeSchedule calendar API';
      }
    } finally {
      if (token === latestCalendarToken) {
        loadingSchedule = false;
      }
    }
  }

  async function handleSelectCalendarEntry(entry: AnimeScheduleCalendarItem) {
    if (resolvingCalendarId === entry.id) return;
    resolvingCalendarId = entry.id;
    try {
      const malId = await resolveMalIdByTitle(entry.title, entry.romajiTitle);
      if (malId) {
        openAnimeDetail(malId);
      } else {
        globalSearchQuery = entry.title;
        await navigateToView('browse');
      }
    } finally {
      if (resolvingCalendarId === entry.id) {
        resolvingCalendarId = null;
      }
    }
  }

  async function loadHomeLiveData() {
    if (homeInitialized) return;
    homeInitialized = true;

    const cachedHome = getCachedHomeFeedSnapshot();
    if (cachedHome && cachedHome.trending.length > 0) {
      trending = cachedHome.trending;
      simulcasts = cachedHome.simulcasts;
      topRated = cachedHome.topRated;
      loadingHome = false;
    } else {
      loadingHome = true;
    }
    apiError = null;

    try {
      const home = await fetchHomeFeedFromBrowser((enrichedTrending, updatedSimulcasts) => {
        trending = enrichedTrending;
        if (updatedSimulcasts && updatedSimulcasts.length > 0) {
          simulcasts = updatedSimulcasts;
        }
      });

      trending = home.trending;
      simulcasts = home.simulcasts;
      topRated = home.topRated;
      loadingHome = false;
    } catch (err) {
      homeInitialized = false;
      if (trending.length === 0) {
        apiError = err instanceof Error ? err.message : 'Unable to reach anime catalog';
      }
      loadingHome = false;
    }
  }

  function ensureViewDataLoaded(
    view: AppView,
    animeId: number | null = null,
    characterId: number | null = null
  ) {
    if (animeId !== null || characterId !== null) return;
    if (view === 'home' || view === 'browse') {
      void loadHomeLiveData();
    } else if (view === 'calendar') {
      if (!calendarInitialized) {
        calendarInitialized = true;
        void loadCalendar(untrack(() => calendarAirType), false);
      }
    } else if (view === 'studios') {
      if (!studiosInitialized) {
        studiosInitialized = true;
        void loadStudiosPage(1, untrack(() => studioSearchQuery), false);
      }
    }
  }

  function loadAllLiveData() {
    homeInitialized = false;
    void loadHomeLiveData();
  }

  $effect(() => {
    untrack(() => {
      try {
        const savedMal = localStorage.getItem(WATCHLIST_KEY);
        if (savedMal) {
          watchlist = JSON.parse(savedMal) as WatchlistEntry[];
        } else {
          const legacySaved =
            localStorage.getItem('enterxera_watchlist_v1') ??
            localStorage.getItem('enterxera_anilist_watchlist_v1');
          if (legacySaved) {
            const legacyEntries = JSON.parse(legacySaved) as WatchlistEntry[];
            getClixAniToMalMap()
              .then((aniToMal) => {
                const seen = new Set<number>();
                const migrated: WatchlistEntry[] = [];
                for (const entry of legacyEntries) {
                  const resolvedId = aniToMal[String(entry.id)] ?? entry.id;
                  if (resolvedId > 0 && !seen.has(resolvedId)) {
                    seen.add(resolvedId);
                    migrated.push({ ...entry, id: resolvedId });
                  }
                }
                watchlist = migrated;
                try {
                  localStorage.setItem(WATCHLIST_KEY, JSON.stringify(migrated));
                  window.dispatchEvent(new Event(WATCHLIST_CHANGED));
                } catch {
                  // Ignore storage quota errors
                }
              })
              .catch(() => {
                watchlist = [];
              });
          }
        }
      } catch {
        watchlist = [];
      }

      const urlView = readViewFromUrl();
      const urlAnimeId = readAnimeIdFromUrl();
      const urlCharacterId = readCharacterIdFromUrl();
      activeView = urlView;
      selectedAnimeId = urlCharacterId !== null ? null : urlAnimeId;
      selectedCharacterId = urlCharacterId;
      if (window.location.search) {
        syncUrl(urlView, selectedAnimeId, urlCharacterId, true);
      }

      ensureViewDataLoaded(urlView, selectedAnimeId, urlCharacterId);
    });

    const handlePopState = () => {
      const nextView = readViewFromUrl();
      const nextCharacterId = readCharacterIdFromUrl();
      const nextAnimeId = nextCharacterId !== null ? null : readAnimeIdFromUrl();
      activeView = nextView;
      selectedAnimeId = nextAnimeId;
      selectedCharacterId = nextCharacterId;
      if (selectedAnimeId === null) {
        activeAnimeDetailSeo = null;
      }
      if (selectedCharacterId === null) {
        activeCharacterSeo = null;
      }
      ensureViewDataLoaded(nextView, nextAnimeId, nextCharacterId);
    };
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (studioSearchTimer) clearTimeout(studioSearchTimer);
    };
  });

  $effect(() => {
    const user = authStore.user;
    if (!user) return;
    const currentList = untrack(() => watchlist);
    void mergeLocalWatchlistToCloud(user.uid, currentList).catch(() => {});
    const unsub = subscribeCloudWatchlist(user.uid, (cloudItems) => {
      watchlist = cloudItems;
      try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(cloudItems));
        window.dispatchEvent(new Event(WATCHLIST_CHANGED));
      } catch {
        // ignore
      }
    });
    return () => {
      unsub();
    };
  });

  $effect(() => {
    return subscribeEpisodeProgress(authStore.user?.uid, (map) => {
      episodeProgressMap = map;
    });
  });

  let watchlistIds = $derived(new Set(watchlist.map((item) => item.id)));

  function getWatchStatus(id: number | null): WatchStatus | null {
    if (!id) return null;
    return watchlist.find((item) => item.id === id)?.status ?? null;
  }

  function persistWatchlist(next: WatchlistEntry[]) {
    watchlist = next;
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(WATCHLIST_CHANGED));
    } catch {
      // Ignore storage quota errors
    }
  }

  function setWatchStatusForWork(work: AnimeSummary, status: WatchStatus | null) {
    if (status === null) {
      persistWatchlist(watchlist.filter((item) => item.id !== work.id));
      if (authStore.user) {
        void removeCloudWatchlistEntry(authStore.user.uid, work.id).catch(() => {});
      }
      return;
    }
    const exists = watchlist.some((item) => item.id === work.id);
    const nextEntry: WatchlistEntry = {
      id: work.id,
      title: work.title,
      coverImage: work.coverImage,
      format: work.format,
      averageScore: work.averageScore,
      status,
      addedAt: new Date().toISOString(),
    };
    if (exists) {
      persistWatchlist(
        watchlist.map((item) => (item.id === work.id ? { ...item, status } : item))
      );
    } else {
      persistWatchlist([nextEntry, ...watchlist]);
    }
    if (authStore.user) {
      void upsertCloudWatchlistEntry(authStore.user.uid, nextEntry).catch(() => {});
    }
  }

  function updateWatchStatusById(id: number, status: WatchStatus | null) {
    const item = watchlist.find((w) => w.id === id);
    if (status === null) {
      persistWatchlist(watchlist.filter((item) => item.id !== id));
      if (authStore.user) {
        void removeCloudWatchlistEntry(authStore.user.uid, id).catch(() => {});
      }
    } else {
      persistWatchlist(
        watchlist.map((item) => (item.id === id ? { ...item, status } : item))
      );
      if (authStore.user && item) {
        void upsertCloudWatchlistEntry(authStore.user.uid, { ...item, status }).catch(() => {});
      }
    }
  }

  function toggleWatchlist(work: AnimeSummary) {
    if (watchlistIds.has(work.id)) {
      setWatchStatusForWork(work, null);
    } else {
      setWatchStatusForWork(work, 'Plan to Watch');
    }
  }

  async function jumpToGenre(genre: string) {
    globalSearchQuery = null;
    catalogTag = null;
    footerGenre = genre;
    await navigateToView('browse');
  }

  async function jumpToSearch(query: string) {
    footerGenre = null;
    catalogTag = null;
    globalSearchQuery = query;
    await navigateToView('browse');
  }
  let resolvedSeo = $derived.by(() => {
    const origin = page.data.siteOrigin ?? page.url.origin;

    if (selectedCharacterId !== null) {
      if (activeCharacterSeo && activeCharacterSeo.characterId === selectedCharacterId) {
        return {
          title: activeCharacterSeo.title,
          description: activeCharacterSeo.description,
          canonical: `${origin}${activeCharacterSeo.path}`,
          image: activeCharacterSeo.image || `${origin}${DEFAULT_OG_IMAGE}`,
        };
      }
      return {
        title: `Character #${selectedCharacterId} — Profile & Voice Actors | EnterXEra Anime`,
        description:
          'Explore anime character biography, voice actors (seiyuu & dub), and series appearances on EnterXEra Anime.',
        canonical: `${origin}/character/${selectedCharacterId}`,
        image: `${origin}${DEFAULT_OG_IMAGE}`,
      };
    }

    if (selectedAnimeId !== null) {
      if (activeAnimeDetailSeo && activeAnimeDetailSeo.animeId === selectedAnimeId) {
        return {
          title: activeAnimeDetailSeo.title,
          description: activeAnimeDetailSeo.description,
          canonical: `${origin}${activeAnimeDetailSeo.path}`,
          image: activeAnimeDetailSeo.image || `${origin}${DEFAULT_OG_IMAGE}`,
        };
      }
      return {
        title: `Anime MAL #${selectedAnimeId} — Episode Guide & Watch Order | EnterXEra Anime`,
        description:
          'Explore episode guides, studio credits, local airing countdowns, and franchise watch order on EnterXEra Anime.',
        canonical: `${origin}/anime/${selectedAnimeId}`,
        image: `${origin}${DEFAULT_OG_IMAGE}`,
      };
    }

    const viewMeta = VIEW_SEO[activeView] ?? VIEW_SEO.home;
    return {
      title: viewMeta.title,
      description: viewMeta.description,
      canonical: `${origin}${viewMeta.path}`,
      image: `${origin}${DEFAULT_OG_IMAGE}`,
    };
  });
</script>

<svelte:head>
  <title>{resolvedSeo.title}</title>
  <meta name="description" content={resolvedSeo.description} />
  <link rel="canonical" href={resolvedSeo.canonical} />
  <meta property="og:title" content={resolvedSeo.title} />
  <meta property="og:description" content={resolvedSeo.description} />
  <meta property="og:url" content={resolvedSeo.canonical} />
  <meta property="og:image" content={resolvedSeo.image} />
  <meta name="twitter:title" content={resolvedSeo.title} />
  <meta name="twitter:description" content={resolvedSeo.description} />
  <meta name="twitter:image" content={resolvedSeo.image} />
</svelte:head>

<div class="relative min-h-screen overflow-x-clip bg-[#040814] text-slate-50">
  <!-- Zero-Blur GPU-Friendly Sapphire & Cyan Ambient Backdrop -->
  <div
    class="pointer-events-none fixed inset-0 z-0"
    aria-hidden="true"
    style="background: radial-gradient(60% 45% at 28% 8%, rgba(37, 99, 235, 0.22), transparent 70%), radial-gradient(50% 42% at 88% 44%, rgba(14, 165, 233, 0.16), transparent 70%), radial-gradient(45% 40% at 18% 92%, rgba(59, 40, 204, 0.18), transparent 70%);"
  ></div>

  <div class="relative z-10 flex min-h-screen flex-col">
    <Navbar
      {activeView}
      solidBackground={selectedAnimeId !== null || selectedCharacterId !== null}
      entries={watchlist}
      progress={episodeProgressMap}
      onOpenWatchlist={(filter) => {
        watchlistFilter = filter ?? 'All';
        watchlistOpen = true;
      }}
      onNavigateView={(view) => navigateToView(view)}
      onSelectAnimeId={openAnimeDetail}
      onSearchCatalog={jumpToSearch}
    />

    <main class="flex-1" data-view={activeView}>
      {#if apiError}
        <div class="mt-20 flex flex-wrap items-center justify-center gap-3 bg-[#0B1730] px-4 py-2.5 text-center text-xs text-white md:mt-16 md:px-6">
          <span>Connection error: {apiError}</span>
          <button
            type="button"
            onclick={loadAllLiveData}
            class="font-bold text-[#38BDF8] underline"
          >
            Retry
          </button>
        </div>
      {/if}

      {#if selectedCharacterId !== null}
        <CharacterDetailPage
          characterId={selectedCharacterId}
          onBack={closeCharacterDetail}
          onSelectAnimeId={openAnimeDetail}
          onSelectCharacterId={openCharacterDetail}
          onCharacterLoaded={handleCharacterLoaded}
        />
      {:else if selectedAnimeId !== null}
        <SeriesDetailPage
          animeId={selectedAnimeId}
          watchStatus={getWatchStatus(selectedAnimeId)}
          {watchlistIds}
          onBack={closeAnimeDetail}
          onSelectAnimeId={openAnimeDetail}
          onSelectCharacterId={openCharacterDetail}
          onSelectTag={(name) => {
            footerGenre = null;
            globalSearchQuery = null;
            catalogTag = name;
            void navigateToView('browse');
          }}
          onDetailLoaded={handleDetailLoaded}
          onSetWatchStatus={setWatchStatusForWork}
          onToggleWatchlist={toggleWatchlist}
        />
      {:else if activeView === 'home'}
        <HeroSpotlight
          featuredWorks={trending}
          loading={loadingHome}
          {watchlistIds}
          onSelectAnime={(work) => openAnimeDetail(work.id)}
          onToggleWatchlist={toggleWatchlist}
        />

        <Discovery works={[...trending, ...simulcasts, ...topRated]} {watchlist} progress={episodeProgressMap} open={openAnimeDetail} />
        <StreamingPartnersMarquee />

        <!-- Quick Page Shortcuts Bar -->
        <section class="relative z-10 mx-auto -mt-2 max-w-[1440px] px-4 pb-4 sm:-mt-4 sm:px-6 lg:px-10">
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4">
            <button
              type="button"
              onclick={() => navigateToView('releases')}
              class="group flex items-center justify-between rounded-2xl border border-sky-300/15 bg-[#09152E]/92 px-5 py-4 text-left md:bg-[#09152E]/80 md:backdrop-blur-xl transition-colors hover:border-cyan-300/45 hover:bg-[#0D1D3B]"
            >
              <div class="flex items-center gap-3.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-[#38BDF8]">
                  <Radio class="h-5 w-5" />
                </div>
                <div>
                  <div class="font-display text-sm font-bold text-white">Latest Releases</div>
                  <div class="text-xs text-slate-400">Live episode drops & stills</div>
                </div>
              </div>
              <ArrowRight class="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-[#38BDF8]" />
            </button>

            <button
              type="button"
              onclick={() => navigateToView('browse')}
              class="group flex items-center justify-between rounded-2xl border border-sky-300/15 bg-[#09152E]/92 px-5 py-4 text-left md:bg-[#09152E]/80 md:backdrop-blur-xl transition-colors hover:border-cyan-300/45 hover:bg-[#0D1D3B]"
            >
              <div class="flex items-center gap-3.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-[#38BDF8]">
                  <Compass class="h-5 w-5" />
                </div>
                <div>
                  <div class="font-display text-sm font-bold text-white">Browse Catalog</div>
                  <div class="text-xs text-slate-400">Filter by genre, format & score</div>
                </div>
              </div>
              <ArrowRight class="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-[#38BDF8]" />
            </button>

            <button
              type="button"
              onclick={() => navigateToView('calendar')}
              class="group flex items-center justify-between rounded-2xl border border-sky-300/15 bg-[#09152E]/92 px-5 py-4 text-left md:bg-[#09152E]/80 md:backdrop-blur-xl transition-colors hover:border-cyan-300/45 hover:bg-[#0D1D3B]"
            >
              <div class="flex items-center gap-3.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-[#38BDF8]">
                  <CalendarDays class="h-5 w-5" />
                </div>
                <div>
                  <div class="font-display text-sm font-bold text-white">Release Calendar</div>
                  <div class="text-xs text-slate-400">Weekly simulcast schedule</div>
                </div>
              </div>
              <ArrowRight class="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-[#38BDF8]" />
            </button>

            <button
              type="button"
              onclick={() => navigateToView('studios')}
              class="group flex items-center justify-between rounded-2xl border border-sky-300/15 bg-[#09152E]/92 px-5 py-4 text-left md:bg-[#09152E]/80 md:backdrop-blur-xl transition-colors hover:border-cyan-300/45 hover:bg-[#0D1D3B]"
            >
              <div class="flex items-center gap-3.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-[#38BDF8]">
                  <Building2 class="h-5 w-5" />
                </div>
                <div>
                  <div class="font-display text-sm font-bold text-white">Animation Studios</div>
                  <div class="text-xs text-slate-400">All studios by popularity</div>
                </div>
              </div>
              <ArrowRight class="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-[#38BDF8]" />
            </button>
          </div>
        </section>

        <AnimeCardShelf
          id="trending"
          title={$preferences.lang==='si'?'දැන් ජනප්‍රිය':'Currently Trending Now'}
          subtitle="Live trending anime series, new seasons, and parts gaining momentum right now."
          showRank={true}
          loading={loadingHome}
          works={trending}
          {watchlistIds}
          onSelectAnime={(work) => openAnimeDetail(work.id)}
          onToggleWatchlist={toggleWatchlist}
        />

        <AnimeCardShelf
          id="simulcasts"
          title={$preferences.lang==='si'?'දැනට විකාශය වන ඇනිමේ':'Currently Airing Simulcasts'}
          subtitle="Weekly episodes currently broadcasting across Japan."
          loading={loadingHome}
          works={simulcasts}
          {watchlistIds}
          onSelectAnime={(work) => openAnimeDetail(work.id)}
          onToggleWatchlist={toggleWatchlist}
        />

        <AnimeCardShelf
          title="All-Time Top Ranked"
          subtitle="Highest-scored anime series and theatrical films."
          showRank={true}
          loading={loadingHome}
          works={topRated}
          {watchlistIds}
          onSelectAnime={(work) => openAnimeDetail(work.id)}
          onToggleWatchlist={toggleWatchlist}
        />

        <HomeFaqSection />
      {:else if activeView === 'releases'}
        <div class="pt-20 md:pt-14">
          <NewReleasesSection progress={episodeProgressMap} onSelectAnimeId={openAnimeDetail} />
        </div>
      {:else if activeView === 'browse'}
        <div class="pt-20 md:pt-14">
          <CatalogSection
            initialWorks={trending}
            bind:catalogTag
            externalGenre={footerGenre}
            externalQuery={globalSearchQuery}
            {watchlistIds}
            onSelectAnime={(work) => openAnimeDetail(work.id)}
            onToggleWatchlist={toggleWatchlist}
          />
        </div>
      {:else if activeView === 'calendar'}
        <div class="pt-20 md:pt-14">
          <SeasonalMatrix
            items={calendarItems}
            loading={loadingSchedule}
            error={calendarError}
            airType={calendarAirType}
            updatedAt={calendarUpdatedAt}
            resolvingId={resolvingCalendarId}
            onChangeAirType={(nextType) => loadCalendar(nextType, false)}
            onRefresh={() => loadCalendar(calendarAirType, true)}
            onSelectEntry={handleSelectCalendarEntry}
          />
        </div>
      {:else if activeView === 'studios'}
        <div class="pt-20 md:pt-16">
          <StudioChronicles
            error={studioError}
            {studios}
            loading={loadingStudios}
            loadingMore={loadingMoreStudios}
            hasNextPage={studiosHasNext}
            totalEstimated={studiosTotalEstimated}
            searchQuery={studioSearchQuery}
            onSearchChange={handleStudioSearchChange}
            onLoadMore={handleLoadMoreStudios}
            onSelectAnimeId={openAnimeDetail}
          />
        </div>
      {:else if activeView === 'about' || activeView === 'privacy' || activeView === 'terms' || activeView === 'dmca' || activeView === 'contact'}
        <div class="pt-20 md:pt-16">
          <PolicyPages
            view={activeView}
            onNavigateView={(view) => navigateToView(view)}
            onClearWatchlist={() => {
              watchlist = [];
            }}
          />
        </div>
      {/if}
    </main>

    <ViewerHub view={activeView} entries={watchlist} progress={episodeProgressMap}
      {trending} seasonal={simulcasts} navigate={navigateToView} select={openAnimeDetail}
      load={loadHomeLiveData} library={()=>{watchlistFilter='All';watchlistOpen=true}}/>
    <SiteFooter
      navigate={navigateToView}
      genre={jumpToGenre}
      count={watchlist.length}
      watchlist={() => {
        watchlistFilter = 'All';
        watchlistOpen = true;
      }}
    />
  </div>

  <WatchlistDrawer
    open={watchlistOpen}
    initialFilter={watchlistFilter}
    entries={watchlist}
    progressMap={episodeProgressMap}
    onClose={() => (watchlistOpen = false)}
    onSelectAnimeId={openAnimeDetail}
    onUpdateStatus={updateWatchStatusById}
  />

  <CookieConsentBanner onNavigatePrivacy={() => navigateToView('privacy')} />
</div>
