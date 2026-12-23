<script lang="ts">
  import ScrollRail from './ScrollRail.svelte';
  import {
    Bookmark,
    Check,
    Film,
    LayoutGrid,
    List,
    Loader2,
    Play,
    Search,
    Star,
    Tv,
    X,
  } from 'lucide-svelte';
  import { fly } from 'svelte/transition';
  import { reveal } from '../actions/reveal';
  import PlatformLogoBadge from './PlatformLogoBadge.svelte';
  import { fetchCatalogFromBrowser } from '../anilistClient';
  import { watchImg } from '../utils/imgAction';
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import type {
    AnimeSummary,
    GlobalSearchResponse,
    GlobalSearchSuggestion,
  } from '../../types/anilist';

  interface Props {
    initialWorks: AnimeSummary[];
    watchlistIds: Set<number>;
    externalGenre?: string | null;
    externalQuery?: string | null;
    onSelectAnime: (work: AnimeSummary) => void;
    onToggleWatchlist: (work: AnimeSummary) => void;
  }

  let {
    initialWorks,
    watchlistIds,
    externalGenre = null,
    externalQuery = null,
    onSelectAnime,
    onToggleWatchlist,
  }: Props = $props();

  const FORMATS = [
    { label: 'All', value: '' },
    { label: 'TV Series', value: 'TV' },
    { label: 'Movies', value: 'MOVIE' },
    { label: 'OVA', value: 'OVA' },
    { label: 'ONA', value: 'ONA' },
  ] as const;

  const GENRES = [
    'All Genres',
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Fantasy',
    'Horror',
    'Mecha',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
  ] as const;

  const PLATFORMS = [
    { label: 'All Platforms', value: '', badge: null },
    { label: 'All Free Licensed', value: 'FREE_ALL', badge: 'free' },
    { label: 'YouTube (Muse / Ani-One)', value: 'YouTube', badge: 'free' },
    { label: 'Tubi TV', value: 'Tubi TV', badge: 'free' },
    { label: 'RetroCrush', value: 'RetroCrush', badge: 'free' },
    { label: 'Bilibili', value: 'Bilibili', badge: 'freemium' },
    { label: 'iQIYI', value: 'iQ', badge: 'freemium' },
    { label: 'Crunchyroll', value: 'Crunchyroll', badge: 'freemium' },
    { label: 'Netflix', value: 'Netflix', badge: null },
  ] as const;

  let searchQuery = $state('');
  let selectedFormat = $state('');
  let selectedGenre = $state('All Genres');
  let selectedPlatform = $state('');
  let sortBy = $state('POPULARITY_DESC');
  let viewMode = $state<'grid' | 'table'>('grid');

  let items = $state<AnimeSummary[]>([]);
  let currentPage = $state(1);
  let hasNextPage = $state(false);
  let totalCount = $state(0);
  let loading = $state(false);
  let loadingMore = $state(false);
  let errorMsg = $state<string | null>(null);
  let imageErrors = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});

  let searchSuggestions = $state<GlobalSearchSuggestion[]>([]);
  let searchSuggestionsLoading = $state(false);
  let searchSuggestionsOpen = $state(false);
  let activeSuggestionIndex = $state(-1);
  let searchContainerEl = $state<HTMLDivElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let suggestionImageErrors = $state<Record<string, boolean>>({});
  let suggestionAbortController: AbortController | null = null;
  let suggestionDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  async function fetchSearchSuggestions(term: string) {
    const clean = term.trim();
    if (clean.length < 2) {
      suggestionAbortController?.abort();
      searchSuggestions = [];
      searchSuggestionsLoading = false;
      activeSuggestionIndex = -1;
      return;
    }

    suggestionAbortController?.abort();
    const controller = new AbortController();
    suggestionAbortController = controller;

    searchSuggestionsLoading = true;

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as GlobalSearchResponse;
        if (!controller.signal.aborted) {
          searchSuggestions = Array.isArray(data.items) ? data.items : [];
          activeSuggestionIndex = searchSuggestions.length > 0 ? 0 : -1;
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        searchSuggestions = [];
      }
    } finally {
      if (!controller.signal.aborted) {
        searchSuggestionsLoading = false;
      }
    }
  }

  function handleSearchInput(val: string) {
    searchQuery = val;
    searchSuggestionsOpen = true;
    clearTimeout(suggestionDebounceTimer);
    if (val.trim().length >= 2) {
      searchSuggestionsLoading = true;
      suggestionDebounceTimer = setTimeout(() => {
        void fetchSearchSuggestions(val);
      }, 160);
    } else {
      searchSuggestions = [];
      searchSuggestionsLoading = false;
      activeSuggestionIndex = -1;
    }
  }

  function handleSearchKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      searchSuggestionsOpen = false;
      searchInputEl?.blur();
      return;
    }

    if (e.key === 'ArrowDown') {
      if (searchSuggestions.length === 0) return;
      e.preventDefault();
      searchSuggestionsOpen = true;
      activeSuggestionIndex = (activeSuggestionIndex + 1) % searchSuggestions.length;
      return;
    }

    if (e.key === 'ArrowUp') {
      if (searchSuggestions.length === 0) return;
      e.preventDefault();
      searchSuggestionsOpen = true;
      activeSuggestionIndex =
        (activeSuggestionIndex - 1 + searchSuggestions.length) % searchSuggestions.length;
      return;
    }

    if (e.key === 'Enter') {
      if (
        searchSuggestionsOpen &&
        activeSuggestionIndex >= 0 &&
        searchSuggestions[activeSuggestionIndex]
      ) {
        e.preventDefault();
        selectSuggestion(searchSuggestions[activeSuggestionIndex]);
      } else {
        searchSuggestionsOpen = false;
      }
    }
  }

  function selectSuggestion(item: GlobalSearchSuggestion) {
    searchSuggestionsOpen = false;
    searchQuery = item.title;
    const targetId =
      item.malId ||
      (item.id.startsWith('mal:') ? Number(item.id.replace('mal:', '')) : item.anilistId || 0);

    if (targetId) {
      onSelectAnime({
        id: targetId,
        idMal: targetId,
        anilistId: item.anilistId ?? null,
        title: item.title,
        romajiTitle: item.originalTitle || item.title,
        nativeTitle: null,
        format: item.mediaType || 'TV',
        status: 'FINISHED',
        description: item.overview || '',
        season: null,
        seasonYear: item.releaseYear,
        episodes: null,
        duration: null,
        averageScore: item.score ? Math.round(item.score * 10) : null,
        meanScore: null,
        genres: [],
        studios: [],
        coverImage: item.posterImage || null,
        popularity: 0,
        favourites: 0,
        trending: 0,
        coverColor: null,
        nextAiringEpisode: null,
        siteUrl: `/anime/${targetId}`,
        bannerImage: null,
        source: null,
      });
    }
  }

  let spotlightWork = $derived(
    initialWorks.find((w) => w.bannerImage) ?? initialWorks[0]
  );

  async function fetchCatalog(pageToLoad: number, append: boolean) {
    if (append) {
      loadingMore = true;
    } else {
      loading = true;
    }
    errorMsg = null;

    try {
      const data = await fetchCatalogFromBrowser({
        q: searchQuery.trim() || undefined,
        format: selectedFormat || undefined,
        genre: selectedGenre !== 'All Genres' ? selectedGenre : undefined,
        platform: selectedPlatform || undefined,
        sort: sortBy,
        page: pageToLoad,
        perPage: 20,
      });
      items = append ? [...items, ...data.items] : data.items;
      currentPage = data.pageInfo.currentPage;
      hasNextPage = data.pageInfo.hasNextPage;
      totalCount = data.pageInfo.total;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Unable to query anime catalog';
    } finally {
      loading = false;
      loadingMore = false;
    }
  }

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    if (externalGenre && (GENRES as readonly string[]).includes(externalGenre)) {
      selectedGenre = externalGenre;
    }
  });

  $effect(() => {
    if (externalQuery && externalQuery.trim()) {
      searchQuery = externalQuery.trim();
    }
  });

  $effect(() => {
    const _q = searchQuery;
    const _f = selectedFormat;
    const _g = selectedGenre;
    const _p = selectedPlatform;
    const _s = sortBy;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void _q;
      void _f;
      void _g;
      void _p;
      void _s;
      fetchCatalog(1, false);
    }, 260);

    return () => clearTimeout(debounceTimer);
  });

  function resetFilters() {
    searchQuery = '';
    selectedFormat = '';
    selectedGenre = 'All Genres';
    selectedPlatform = '';
    sortBy = 'POPULARITY_DESC';
  }
</script>

<svelte:window
  onclick={(e) => {
    const target = e.target as Node;
    if (searchContainerEl && !searchContainerEl.contains(target)) {
      searchSuggestionsOpen = false;
    }
  }}
/>

<section id="browse" use:reveal class="relative py-8 sm:py-12 lg:py-16">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <!-- Frosted Sapphire Spotlight Card -->
    {#if spotlightWork}
      <div
        class="relative mb-10 grid grid-cols-1 overflow-hidden rounded-3xl border border-sky-300/15 bg-[#0A1428]/92 shadow-[0_24px_64px_rgba(3,10,28,0.8)] md:bg-[#0A1428]/55 md:backdrop-blur-2xl sm:mb-14 lg:grid-cols-12"
      >
        <div class="relative aspect-[16/9] overflow-hidden bg-[#050C1D] lg:col-span-7 lg:aspect-auto lg:min-h-[340px]">
          {#if (spotlightWork.bannerImage || spotlightWork.coverImage)}
            {@const spotSrc = spotlightWork.bannerImage || spotlightWork.coverImage || ''}
            {#if !imageLoaded[spotSrc]}
              <div class="exe-shimmer absolute inset-0"></div>
            {/if}
            <img
              use:watchImg={{
                src: spotSrc,
                onLoad: () => (imageLoaded[spotSrc] = true),
                onError: () => (imageErrors[spotSrc] = true),
              }}
              src={spotSrc}
              alt={`${spotlightWork.title} spotlight`}
              loading="eager"
              decoding="async"
              referrerpolicy="no-referrer"
              class="h-full w-full object-cover object-center transition-[transform,opacity] duration-700 hover:scale-[1.03] {imageLoaded[spotSrc] ? 'opacity-100' : 'opacity-0'}"
            />
          {/if}
          <div
            class="pointer-events-none absolute inset-0 hidden bg-gradient-to-r from-transparent via-transparent to-[#0A1428]/95 lg:block"
          ></div>
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A1428] via-transparent to-transparent lg:hidden"
          ></div>
        </div>

        <div class="flex flex-col justify-center p-5 sm:p-8 lg:col-span-5 lg:p-10">
          <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
            Featured Spotlight · {spotlightWork.format}
          </div>
          <h3 class="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {spotlightWork.title}
          </h3>
          <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300/75 tabular-nums">
            {#if spotlightWork.averageScore}
              <span class="font-semibold text-[#38BDF8]">
                ★ {(spotlightWork.averageScore / 20).toFixed(1)} ({spotlightWork.averageScore}%)
              </span>
              <span aria-hidden="true">·</span>
            {/if}
            <span>{spotlightWork.genres.slice(0, 3).join(', ')}</span>
            {#if spotlightWork.studios[0]}
              <span aria-hidden="true">·</span>
              <span>{spotlightWork.studios[0]}</span>
            {/if}
          </div>
          <p class="mt-4 line-clamp-3 text-sm leading-relaxed text-slate-200/80">
            {spotlightWork.description}
          </p>

          <div class="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onclick={() => onSelectAnime(spotlightWork)}
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_22px_rgba(14,165,233,0.3)] transition-transform hover:brightness-110"
            >
              <Play class="h-3.5 w-3.5 fill-white" />
              <span>View Full Dossier</span>
            </button>
            <button
              type="button"
              onclick={() => onToggleWatchlist(spotlightWork)}
              class="inline-flex items-center gap-2 rounded-xl bg-[#0F2147]/85 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#173066]"
            >
              {#if watchlistIds.has(spotlightWork.id)}
                <Check class="h-3.5 w-3.5 text-[#22D3EE]" />
                <span>In Watchlist</span>
              {:else}
                <Bookmark class="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Add to Watchlist</span>
              {/if}
            </button>
          </div>
        </div>
      </div>
    {/if}

    <!-- Browse Header -->
    <div class="flex flex-col justify-between gap-6 pb-6 lg:flex-row lg:items-end">
      <div>
        <h2 class="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Explore Full Anime Catalog
        </h2>
        <p class="mt-1 text-sm text-slate-300/65">
          Search thousands of anime series, theatrical films, OVAs, and seasonal releases.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5 sm:gap-3">
        <div bind:this={searchContainerEl} class="relative w-full sm:w-72 md:w-80">
          <Search
            class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-sky-300/60"
          />
          <input
            bind:this={searchInputEl}
            type="text"
            inputmode="search"
            enterkeyhint="search"
            value={searchQuery}
            oninput={(e) => handleSearchInput((e.currentTarget as HTMLInputElement).value)}
            onfocus={() => {
              if (searchQuery.trim().length >= 2) searchSuggestionsOpen = true;
            }}
            onkeydown={handleSearchKeydown}
            placeholder="Search any anime (e.g. Frieren, One Piece)..."
            aria-label="Search anime catalog"
            role="combobox"
            aria-expanded={searchSuggestionsOpen && searchQuery.trim().length >= 2}
            aria-controls="catalog-search-suggestions"
            aria-activedescendant={activeSuggestionIndex >= 0 ? `catalog-opt-${activeSuggestionIndex}` : undefined}
            class="w-full rounded-xl border border-sky-300/15 bg-[#0A1428]/90 py-2.5 pr-9 pl-10 text-base text-white md:bg-[#0A1428]/60 md:backdrop-blur-xl placeholder:text-slate-400 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
          />
          {#if searchQuery}
            <button
              type="button"
              onclick={() => {
                searchQuery = '';
                searchSuggestions = [];
                searchSuggestionsOpen = false;
                activeSuggestionIndex = -1;
                searchInputEl?.focus();
              }}
              aria-label="Clear search"
              class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X class="h-4 w-4" />
            </button>
          {/if}

          <!-- Autocomplete / Suggested Search Dropdown -->
          {#if searchSuggestionsOpen && searchQuery.trim().length >= 2}
            <div
              id="catalog-search-suggestions"
              transition:fly={{ y: -6, duration: 150 }}
              class="absolute top-full left-0 z-50 mt-2 w-full min-w-[300px] sm:min-w-[360px] md:min-w-[400px] overflow-hidden rounded-2xl border border-sky-300/20 bg-[#071126]/95 shadow-[0_20px_50px_rgba(2,6,23,0.95)] backdrop-blur-xl"
            >
              {#if searchSuggestionsLoading && searchSuggestions.length === 0}
                <div class="flex items-center gap-2.5 px-4 py-5 text-xs text-slate-300">
                  <Loader2 class="h-4 w-4 animate-spin text-[#38BDF8]" />
                  <span>Finding matching anime...</span>
                </div>
              {:else if searchSuggestions.length === 0}
                <div class="px-4 py-5 text-center text-xs text-slate-400">
                  No anime found matching "{searchQuery.trim()}".
                </div>
              {:else}
                <div class="flex items-center justify-between border-b border-sky-300/10 px-3.5 py-2 text-[11px] font-semibold tracking-wider text-sky-400/80 uppercase">
                  <span>Suggested Titles</span>
                  {#if searchSuggestionsLoading}
                    <Loader2 class="h-3 w-3 animate-spin text-[#38BDF8]" />
                  {:else}
                    <span class="font-mono text-[10px] text-slate-400">{searchSuggestions.length} found</span>
                  {/if}
                </div>

                <ul role="listbox" class="max-h-[360px] divide-y divide-sky-300/10 overflow-y-auto p-1.5 no-scrollbar">
                  {#each searchSuggestions as item, idx (item.id)}
                    <li>
                      <button
                        id={`catalog-opt-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={idx === activeSuggestionIndex}
                        onmouseenter={() => (activeSuggestionIndex = idx)}
                        onclick={() => selectSuggestion(item)}
                        class="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors {idx === activeSuggestionIndex ? 'bg-[#12274F]' : 'hover:bg-[#0D1E40]'}"
                      >
                        <div class="h-13 w-9.5 shrink-0 overflow-hidden rounded-lg border border-sky-300/15 bg-[#09152E]">
                          {#if item.posterImage && !suggestionImageErrors[item.posterImage]}
                            <img
                              src={item.posterImage}
                              alt={item.title}
                              loading="eager"
                              decoding="async"
                              referrerpolicy="no-referrer"
                              onerror={() => {
                                if (item.posterImage) suggestionImageErrors[item.posterImage] = true;
                              }}
                              class="h-full w-full object-cover"
                            />
                          {:else}
                            <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1D4ED8]/50 to-[#060E20] text-[#38BDF8]">
                              {#if item.mediaType === 'MOVIE'}
                                <Film class="h-3.5 w-3.5" />
                              {:else}
                                <Tv class="h-3.5 w-3.5" />
                              {/if}
                            </div>
                          {/if}
                        </div>

                        <div class="min-w-0 flex-1">
                          <div class="truncate font-display text-sm font-semibold text-white">
                            {item.title}
                          </div>
                          {#if item.originalTitle && item.originalTitle !== item.title}
                            <div class="truncate text-[11px] text-slate-400">
                              {item.originalTitle}
                            </div>
                          {/if}
                          <div class="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                            <span class="rounded bg-sky-950/60 px-1.5 py-0.5 border border-sky-400/20 text-[10px] text-sky-300 font-medium">
                              {item.mediaType === 'MOVIE' ? 'Movie' : 'TV'}
                            </span>
                            {#if item.releaseYear}
                              <span>{item.releaseYear}</span>
                            {/if}
                            {#if item.score}
                              <span aria-hidden="true">·</span>
                              <span class="inline-flex items-center gap-0.5 font-semibold text-[#38BDF8]">
                                <Star class="h-3 w-3 fill-[#38BDF8]" />
                                {item.score}
                              </span>
                            {/if}
                          </div>
                        </div>
                      </button>
                    </li>
                  {/each}
                </ul>

                <div class="border-t border-sky-300/10 bg-[#060E20]/90 px-3.5 py-2">
                  <button
                    type="button"
                    onclick={() => {
                      searchSuggestionsOpen = false;
                    }}
                    class="flex w-full items-center justify-between text-xs font-medium text-sky-400 transition-colors hover:text-white"
                  >
                    <span>Filter catalog for "{searchQuery.trim()}"</span>
                    <span class="text-[10px] text-slate-400 font-mono">↵ Enter</span>
                  </button>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <select
          bind:value={sortBy}
          aria-label="Sort catalog"
          class="min-w-0 flex-1 rounded-xl border border-sky-300/15 bg-[#0A1428]/90 px-3 py-2.5 text-base text-white md:bg-[#0A1428]/60 md:backdrop-blur-xl focus:border-[#38BDF8] focus:outline-none sm:flex-initial sm:px-3.5 sm:text-sm"
        >
          <option value="POPULARITY_DESC" class="bg-[#0A1428]">Sort: Most Popular</option>
          <option value="TRENDING_DESC" class="bg-[#0A1428]">Sort: Trending Now</option>
          <option value="SCORE_DESC" class="bg-[#0A1428]">Sort: Highest Score</option>
          <option value="START_DATE_DESC" class="bg-[#0A1428]">Sort: Release Date</option>
          <option value="TITLE_ROMAJI" class="bg-[#0A1428]">Sort: Title A–Z</option>
        </select>

        <div class="flex shrink-0 items-center rounded-xl border border-sky-300/15 bg-[#0A1428]/90 p-1 md:bg-[#0A1428]/60 md:backdrop-blur-xl">
          <button
            type="button"
            onclick={() => (viewMode = 'grid')}
            aria-label="Poster grid view"
            class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors {viewMode ===
            'grid'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
              : 'text-slate-300/70 hover:text-white'}"
          >
            <LayoutGrid class="h-3.5 w-3.5" />
            <span>Grid</span>
          </button>
          <button
            type="button"
            onclick={() => (viewMode = 'table')}
            aria-label="Index table view"
            class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors {viewMode ===
            'table'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
              : 'text-slate-300/70 hover:text-white'}"
          >
            <List class="h-3.5 w-3.5" />
            <span>Index</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Glassy Format & Genre Filters -->
    <div class="flex flex-col gap-2.5 sm:gap-3">
      <ScrollRail label="formats">
      <div class="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-sky-300/15 bg-[#0A1428]/90 p-1 md:bg-[#0A1428]/55 md:backdrop-blur-xl sm:w-fit sm:flex-wrap sm:overflow-visible">
        {#each FORMATS as format (format.label)}
          <button
            type="button"
            onclick={() => (selectedFormat = format.value)}
            class="rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors {selectedFormat ===
            format.value
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-sm'
              : 'text-slate-300/75 hover:text-white'}"
          >
            {format.label}
          </button>
        {/each}
      </div>
      </ScrollRail>

      <ScrollRail label="categories">
      <div class="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        {#each GENRES as genre (genre)}
          <button
            type="button"
            onclick={() => (selectedGenre = genre)}
            class="rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors {selectedGenre ===
            genre
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white font-semibold'
              : 'bg-[#0C1B3D]/85 text-slate-300/85 hover:bg-[#142B5E] hover:text-white'}"
          >
            {genre}
          </button>
        {/each}
      </div>
      </ScrollRail>
      <ScrollRail label="platforms">
      <div class="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        <span class="mr-1 shrink-0 font-mono text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
          Streaming:
        </span>
        {#each PLATFORMS as plat (plat.label)}
          <button
            type="button"
            onclick={() => (selectedPlatform = plat.value)}
            class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors {selectedPlatform ===
            plat.value
              ? plat.badge === 'free'
                ? 'bg-gradient-to-r from-[#059669] to-[#06B6D4] font-semibold text-white'
                : 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] font-semibold text-white'
              : 'bg-[#0C1B3D]/85 text-slate-300/85 hover:bg-[#142B5E] hover:text-white'}"
          >
            {#if plat.value}
              <PlatformLogoBadge platform={plat.value} label={plat.label} compact={true} iconOnly={true} />
            {/if}
            <span>{plat.label}</span>
          </button>
        {/each}
      </div>
      </ScrollRail>
    </div>

    <div class="mt-5 flex items-center justify-between text-xs text-slate-400">
      <span class="tabular-nums">
        {#if loading}
          Searching catalog...
        {:else}
          Showing {items.length} of {totalCount.toLocaleString()} anime titles
        {/if}
      </span>
      {#if searchQuery || selectedFormat || selectedGenre !== 'All Genres' || selectedPlatform}
        <button
          type="button"
          onclick={resetFilters}
          class="font-semibold text-[#38BDF8] hover:underline"
        >
          Reset filters
        </button>
      {/if}
    </div>

    {#if errorMsg}
      <div class="mt-8 rounded-2xl border border-sky-300/15 bg-[#0A1428]/90 px-6 py-12 text-center md:bg-[#0A1428]/60 md:backdrop-blur-xl">
        <p class="font-display text-lg font-bold text-white">Unable to load catalog results</p>
        <p class="mt-1 text-xs text-slate-300/65">{errorMsg}</p>
        <button
          type="button"
          onclick={() => fetchCatalog(1, false)}
          class="mt-5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2 text-xs font-bold text-white uppercase"
        >
          Retry
        </button>
      </div>
    {:else if loading && items.length === 0}
      <AnimeSkeletonScreen
        variant={viewMode === 'table' ? 'catalog-table' : 'catalog-grid'}
        label="Loading anime catalog..."
      />
    {:else if items.length === 0}
      <div class="mt-8 rounded-2xl border border-sky-300/15 bg-[#0A1428]/90 px-6 py-16 text-center md:bg-[#0A1428]/60 md:backdrop-blur-xl">
        <p class="font-display text-xl font-bold text-white">No matching anime found</p>
        <p class="mt-2 text-sm text-slate-300/65">
          Try adjusting your search keywords or clearing genre and format filters.
        </p>
        <button
          type="button"
          onclick={resetFilters}
          class="mt-6 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase"
        >
          Reset All Filters
        </button>
      </div>
    {:else if viewMode === 'grid'}
      <div class="mt-6 grid grid-cols-2 gap-3.5 sm:mt-7 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">
        {#each items as work (work.id)}
          <article class="group relative flex flex-col">
            <div
              class="gpu-layer relative aspect-[3/4] w-full overflow-hidden rounded-2xl border border-sky-300/15 bg-[#09152E]/85 shadow-[0_12px_28px_rgba(3,10,28,0.65)] transition-transform duration-200 ease-out md:group-hover:-translate-y-1 md:group-hover:border-cyan-300/45"
            >
              <button
                type="button"
                onclick={() => onSelectAnime(work)}
                aria-label={`Open ${work.title}`}
                class="block h-full w-full text-left"
              >
                {#if work.coverImage && !imageErrors[work.coverImage]}
                  {@const coverSrc = work.coverImage}
                  {#if !imageLoaded[coverSrc]}
                    <div class="exe-shimmer absolute inset-0"></div>
                  {/if}
                  <img
                    use:watchImg={{
                      src: coverSrc,
                      onLoad: () => (imageLoaded[coverSrc] = true),
                      onError: () => (imageErrors[coverSrc] = true),
                    }}
                    src={coverSrc}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover object-center transition-[transform,opacity] duration-300 ease-out group-hover:scale-105 {imageLoaded[coverSrc] ? 'opacity-100' : 'opacity-0'}"
                  />
                {:else}
                  <div
                    class="flex h-full w-full items-center justify-center p-4 text-center"
                    style={`background: linear-gradient(155deg, ${work.coverColor || '#1D4ED8'}, #060E20);`}
                  >
                    <span class="font-display text-base font-bold text-white">{work.title}</span>
                  </div>
                {/if}
              </button>

              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onToggleWatchlist(work);
                }}
                aria-label={watchlistIds.has(work.id)
                  ? `Remove ${work.title} from watchlist`
                  : `Add ${work.title} to watchlist`}
                class="absolute top-2 right-2 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#040814]/90 text-white transition-colors hover:bg-[#0EA5E9] md:hidden"
              >
                {#if watchlistIds.has(work.id)}
                  <Check class="h-3.5 w-3.5 text-[#22D3EE]" />
                {:else}
                  <Bookmark class="h-3.5 w-3.5" />
                {/if}
              </button>

              <div
                class="pointer-events-none absolute inset-0 hidden flex-col justify-between bg-gradient-to-t from-[#040917]/95 via-[#07122B]/90 to-[#0A1836]/82 p-4 opacity-0 transition-opacity duration-150 md:flex md:group-hover:pointer-events-auto md:group-hover:opacity-100"
              >
                <div>
                  <button
                    type="button"
                    onclick={() => onSelectAnime(work)}
                    class="text-left"
                  >
                    <h3 class="font-display text-sm leading-snug font-bold text-white hover:text-[#38BDF8]">
                      {work.title}
                    </h3>
                  </button>
                  <div class="mt-1.5 flex items-center gap-1.5 text-xs text-slate-200/80 tabular-nums">
                    {#if work.averageScore}
                      <span class="font-bold text-[#38BDF8]">
                        ★ {(work.averageScore / 20).toFixed(1)}
                      </span>
                      <span>({work.averageScore}%)</span>
                    {:else}
                      <span>{work.format}</span>
                    {/if}
                  </div>
                  <div class="mt-1 text-[11px] text-slate-300/70 tabular-nums">
                    {work.episodes ? `${work.episodes} Eps` : work.status}
                    {#if work.seasonYear}
                      · {work.seasonYear}
                    {/if}
                  </div>
                  <p class="mt-2.5 line-clamp-4 text-xs leading-relaxed text-slate-200/85">
                    {work.description}
                  </p>
                </div>

                <div class="flex items-center gap-2 pt-3">
                  <button
                    type="button"
                    onclick={() => onSelectAnime(work)}
                    class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] py-2 text-xs font-bold text-white uppercase hover:opacity-90"
                  >
                    <Play class="h-3.5 w-3.5 fill-white" />
                    <span>Details</span>
                  </button>
                  <button
                    type="button"
                    onclick={() => onToggleWatchlist(work)}
                    aria-label={watchlistIds.has(work.id)
                      ? `Remove ${work.title} from watchlist`
                      : `Add ${work.title} to watchlist`}
                    class="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0F234D] text-white transition-colors hover:bg-[#0EA5E9]"
                  >
                    {#if watchlistIds.has(work.id)}
                      <Check class="h-4 w-4 text-[#22D3EE]" />
                    {:else}
                      <Bookmark class="h-4 w-4" />
                    {/if}
                  </button>
                </div>
              </div>
            </div>

            <div class="mt-3">
              <button
                type="button"
                onclick={() => onSelectAnime(work)}
                class="block w-full truncate text-left font-display text-sm font-semibold text-white transition-colors hover:text-[#38BDF8]"
              >
                {work.title}
              </button>
              <div class="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                <span>{work.format}</span>
                {#if work.averageScore}
                  <span aria-hidden="true">·</span>
                  <span class="text-[#38BDF8]">★ {(work.averageScore / 20).toFixed(1)}</span>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>
    {:else}
      <ScrollRail label="catalog table">
      <div class="no-scrollbar mt-7 overflow-x-auto rounded-2xl border border-sky-300/15 bg-[#0A1428]/90 md:bg-[#0A1428]/60 md:backdrop-blur-xl">
        <table class="w-full min-w-[780px] border-collapse text-left text-sm">
          <thead>
            <tr class="border-b border-sky-300/15 text-xs font-semibold text-slate-400">
              <th class="px-5 py-4">Catalog #</th>
              <th class="px-5 py-4">Title</th>
              <th class="px-5 py-4">Studio</th>
              <th class="px-5 py-4">Format</th>
              <th class="px-5 py-4">Year</th>
              <th class="px-5 py-4 text-right">Episodes</th>
              <th class="px-5 py-4 text-right">Score</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-sky-300/10">
            {#each items as work (work.id)}
              <tr
                onclick={() => onSelectAnime(work)}
                class="cursor-pointer transition-colors hover:bg-sky-400/[0.06]"
              >
                <td class="px-5 py-4 font-mono text-xs text-[#38BDF8] tabular-nums">
                  #{work.id}
                </td>
                <td class="px-5 py-4">
                  <div class="font-display font-semibold text-white">{work.title}</div>
                  <div class="text-xs text-slate-400">{work.genres.slice(0, 3).join(' · ')}</div>
                </td>
                <td class="px-5 py-4 text-slate-200/85">{work.studios[0] ?? '—'}</td>
                <td class="px-5 py-4 text-xs text-slate-300">{work.format}</td>
                <td class="px-5 py-4 font-mono text-slate-200/85 tabular-nums">
                  {work.seasonYear ?? '—'}
                </td>
                <td class="px-5 py-4 text-right font-mono text-slate-200/85 tabular-nums">
                  {work.episodes ?? '—'}
                </td>
                <td class="px-5 py-4 text-right font-mono font-semibold text-[#38BDF8] tabular-nums">
                  {work.averageScore ? `${work.averageScore}%` : '—'}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      </ScrollRail>
    {/if}

    {#if hasNextPage && !loading}
      <div class="mt-10 flex justify-center">
        <button
          type="button"
          disabled={loadingMore}
          onclick={() => fetchCatalog(currentPage + 1, true)}
          class="rounded-xl bg-[#0E1E40] px-6 py-3 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-gradient-to-r hover:from-[#2563EB] hover:to-[#06B6D4] disabled:opacity-50"
        >
          {loadingMore ? 'Loading More...' : 'Load More Anime'}
        </button>
      </div>
    {/if}
  </div>
</section>
