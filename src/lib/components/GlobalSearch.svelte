<script lang="ts">
  import {loadClixIndex} from '../clixIndex';
  import {normalizeTitle,closeTitle} from '../shared/viewer';
  import { tick } from 'svelte';
  import { Film, Loader2, Search, Star, Tv, X } from 'lucide-svelte';
  import { fly } from 'svelte/transition';
  import { lockBodyScroll, portal } from '../actions/portal';
  import {
    resolveMalIdFromBrowser,
    searchMalSuggestionsFromBrowser,
  } from '../anilistClient';
  import { splitTitleSeasonPart } from '../utils/titleLogo';
  import type { GlobalSearchResponse, GlobalSearchSuggestion } from '../../types/anilist';

  interface Props {
    onSelectAnimeId: (id: number) => void;
    onSearchCatalog?: (query: string) => void;
  }

  let { onSelectAnimeId, onSearchCatalog }: Props = $props();

  let query = $state('');
  let suggestions = $state<GlobalSearchSuggestion[]>([]);
  let loading = $state(false);
  let resolvingId = $state<string | null>(null);
  let errorMsg = $state<string | null>(null);
  let dropdownOpen = $state(false);
  let mobileExpanded = $state(false);
  let activeIndex = $state(-1);
  let imageErrors = $state<Record<string, boolean>>({});

  let containerEl = $state<HTMLDivElement | null>(null);
  let mobileOverlayEl = $state<HTMLDivElement | null>(null);
  let desktopInputEl = $state<HTMLInputElement | null>(null);
  let mobileInputEl = $state<HTMLInputElement | null>(null);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let activeAbort: AbortController | null = null;

  $effect(() => {
    if (mobileExpanded) {
      return lockBodyScroll();
    }
  });

  function openMobileSearch() {
    mobileExpanded = true;
    dropdownOpen = true;
    void tick().then(() => {
      mobileInputEl?.focus();
    });
  }

  async function runSearch(searchText: string) {
    const trimmed = searchText.trim();
    if (trimmed.length < 2) {
      activeAbort?.abort();
      suggestions = [];
      loading = false;
      errorMsg = null;
      activeIndex = -1;
      return;
    }

    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;

    loading = true;
    errorMsg = null;

    try {
      let resolvedItems: GlobalSearchSuggestion[] = [];
      let needsBrowserSearch = false;

      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          signal: AbortSignal.any([controller.signal,AbortSignal.timeout(7000)]),
        });
        if (res.ok) {
          const data = (await res.json()) as GlobalSearchResponse;
          if (Array.isArray(data.items) && data.items.length > 0) {
            resolvedItems = data.items;
          } else if (data.needsClientFallback) {
            needsBrowserSearch = true;
          } else {
            resolvedItems = data.items ?? [];
          }
        } else {
          needsBrowserSearch = true;
        }
      } catch (fetchErr) {
        if (controller.signal.aborted) return;
        needsBrowserSearch = true;
        void fetchErr;
      }

      if (needsBrowserSearch) {
        resolvedItems = await searchMalSuggestionsFromBrowser(trimmed, controller.signal);
      }

      if (controller.signal.aborted) return;
      if (!resolvedItems.length && trimmed.length>=4 && trimmed.length<90) {
        const index=await loadClixIndex();
        const key=normalizeTitle(trimmed);
        if(controller.signal.aborted) return;
        if(index && key.length>=4){
          const matches=Object.values(index.n).filter(row=>row && [row[1],row[2]].some(title=>
            title && Math.abs(title.length-trimmed.length)<12 && closeTitle(key,normalizeTitle(title))));
          const corrected=matches.sort((a,b)=>b[8]-a[8])[0];
          if(corrected){
            const name=corrected[1]||corrected[2];
            if(name!==trimmed) resolvedItems=await searchMalSuggestionsFromBrowser(name,controller.signal);
          }
        }
      }
      if(controller.signal.aborted)return;
      suggestions = resolvedItems;
      activeIndex = resolvedItems.length > 0 ? 0 : -1;
    } catch (err) {
      if (controller.signal.aborted) return;
      suggestions = [];
      errorMsg = err instanceof Error ? err.message : 'Unable to fetch suggestions';
    } finally {
      if (!controller.signal.aborted) {
        loading = false;
      }
    }
  }

  $effect(() => {
    const current = query;
    activeAbort?.abort();
    clearTimeout(debounceTimer);
    if (current.trim().length < 2) {
      activeAbort?.abort();
      suggestions = [];
      loading = false;
      errorMsg = null;
      activeIndex = -1;
      return;
    }
    loading = true;
    debounceTimer = setTimeout(() => {
      void runSearch(current);
    }, 150);

    return () => clearTimeout(debounceTimer);
  });

  async function selectSuggestion(item: GlobalSearchSuggestion) {
    if (resolvingId) return;

    if (item.malId) {
      closeAll();
      onSelectAnimeId(item.malId);
      return;
    }

    resolvingId = item.id;
    errorMsg = null;
    try {
      const malId = await resolveMalIdFromBrowser({
        title: item.title,
        originalTitle: item.originalTitle,
        mediaType: item.mediaType,
        year: item.releaseYear,
      });
      closeAll();
      onSelectAnimeId(malId);
    } catch {
      if (onSearchCatalog) {
        const q = item.title;
        closeAll();
        onSearchCatalog(q);
      } else {
        errorMsg = `Unable to open details for "${item.title}"`;
      }
    } finally {
      resolvingId = null;
    }
  }

  function submitCatalogSearch() {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (activeIndex >= 0 && suggestions[activeIndex]) {
      void selectSuggestion(suggestions[activeIndex]);
      return;
    }
    if (onSearchCatalog) {
      closeAll();
      onSearchCatalog(trimmed);
    }
  }

  function closeAll() {
    dropdownOpen = false;
    mobileExpanded = false;
    activeIndex = -1;
  }

  function clearQuery() {
    query = '';
    suggestions = [];
    errorMsg = null;
    activeIndex = -1;
    if (mobileExpanded) {
      mobileInputEl?.focus();
    } else {
      desktopInputEl?.focus();
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAll();
      desktopInputEl?.blur();
      mobileInputEl?.blur();
      return;
    }

    if (e.key === 'ArrowDown') {
      if (suggestions.length === 0) return;
      e.preventDefault();
      dropdownOpen = true;
      activeIndex = (activeIndex + 1) % suggestions.length;
      return;
    }

    if (e.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      e.preventDefault();
      dropdownOpen = true;
      activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      submitCatalogSearch();
    }
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    const isTyping =
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT' ||
      target?.isContentEditable;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (window.innerWidth < 768) {
        openMobileSearch();
      } else {
        desktopInputEl?.focus();
        dropdownOpen = true;
      }
      return;
    }

    if (e.key === '/' && !isTyping) {
      e.preventDefault();
      if (window.innerWidth < 768) {
        openMobileSearch();
      } else {
        desktopInputEl?.focus();
        dropdownOpen = true;
      }
    }
  }
</script>

<svelte:window
  onkeydown={handleGlobalKeydown}
  onclick={(e) => {
    const target = e.target as Node;
    const insideContainer = containerEl ? containerEl.contains(target) : false;
    const insideMobileOverlay = mobileOverlayEl ? mobileOverlayEl.contains(target) : false;
    if (!insideContainer && !insideMobileOverlay) {
      dropdownOpen = false;
      mobileExpanded = false;
    }
  }}
/>

<div bind:this={containerEl} class="relative flex items-center">
  <!-- Desktop / Tablet Inline Search -->
  <div class="relative hidden md:block md:w-48 lg:w-64 xl:w-72">
    <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
    <input
      bind:this={desktopInputEl}
      type="text"
      bind:value={query}
      onfocus={() => (dropdownOpen = true)}
      oninput={() => (dropdownOpen = true)}
      onkeydown={handleKeydown}
      placeholder="Search anime..."
      aria-label="Global anime search"
      role="combobox"
      aria-expanded={dropdownOpen && query.trim().length >= 2}
      aria-controls="global-search-suggestions"
      aria-activedescendant={activeIndex >= 0 ? `global-search-opt-${activeIndex}` : undefined}
      class="w-full rounded-xl border border-sky-300/20 bg-[#0A1428]/85 py-2 pr-14 pl-9 text-xs text-white placeholder-slate-400 md:backdrop-blur-xl transition-colors focus:border-[#38BDF8]/65 focus:bg-[#0D1A35]"
    />
    {#if query}
      <button
        type="button"
        onclick={clearQuery}
        aria-label="Clear search query"
        class="absolute top-1/2 right-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-sky-300/15 hover:text-white"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    {:else}
      <kbd
        class="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded-md border border-sky-300/20 bg-[#0F2040]/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 lg:inline-block"
      >
        /
      </kbd>
    {/if}
  </div>

  <!-- Mobile Search Toggle Button (40px touch target) -->
  <button
    type="button"
    onclick={(e) => {
      e.stopPropagation();
      if (mobileExpanded) {
        closeAll();
      } else {
        openMobileSearch();
      }
    }}
    aria-label={mobileExpanded ? 'Close anime search' : 'Search anime'}
    aria-expanded={mobileExpanded}
    class="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-300/20 bg-[#0A1428]/90 text-sky-200 transition-colors hover:border-[#38BDF8]/50 hover:text-white active:scale-[0.97] md:hidden"
  >
    {#if mobileExpanded}
      <X class="h-4 w-4" />
    {:else}
      <Search class="h-4 w-4" />
    {/if}
  </button>

  <!-- Mobile Fullscreen Search Overlay (Portaled to document.body so header stacking/blur never traps it) -->
  {#if mobileExpanded}
    <div
      use:portal
      bind:this={mobileOverlayEl}
      role="dialog"
      aria-modal="true"
      aria-label="Search anime"
      tabindex="-1"
      transition:fly={{ y: -8, duration: 150 }}
      onclick={(e) => {
        if (e.target === mobileOverlayEl) {
          closeAll();
        }
      }}
      onkeydown={(e) => {
        if (e.key === 'Escape') closeAll();
      }}
      class="fixed inset-0 z-[95] flex flex-col bg-[#040814]/96 md:hidden"
    >
      <div class="flex items-center gap-2 border-b border-sky-300/15 bg-[#060E20] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#38BDF8]" />
          <input
            bind:this={mobileInputEl}
            type="text"
            inputmode="search"
            enterkeyhint="search"
            bind:value={query}
            onfocus={() => (dropdownOpen = true)}
            oninput={() => (dropdownOpen = true)}
            onkeydown={handleKeydown}
            placeholder="Search anime by title..."
            aria-label="Global anime search"
            class="h-11 w-full rounded-xl border border-sky-300/25 bg-[#0C1933] pr-10 pl-10 text-base text-white placeholder-slate-400 focus:border-[#38BDF8] focus:outline-none"
          />
          {#if query}
            <button
              type="button"
              onclick={clearQuery}
              aria-label="Clear search query"
              class="absolute top-1/2 right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X class="h-4 w-4" />
            </button>
          {/if}
        </div>

        <button
          type="button"
          onclick={closeAll}
          class="inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0B1936] px-3.5 text-xs font-semibold text-slate-200 active:bg-[#132952]"
        >
          Cancel
        </button>
      </div>

      <div class="flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {#if query.trim().length < 2}
          <div class="rounded-2xl border border-sky-300/12 bg-[#081228] px-4 py-6 text-center">
            <Search class="mx-auto h-6 w-6 text-[#38BDF8]/70" />
            <p class="mt-2 font-display text-sm font-semibold text-white">
              Search official MAL catalog
            </p>
            <p class="mt-1 text-xs text-slate-400">
              Type at least 2 characters to search anime series, movies, and seasons.
            </p>
          </div>
        {:else if loading && suggestions.length === 0}
          <div class="flex items-center gap-2.5 rounded-2xl border border-sky-300/12 bg-[#081228] px-4 py-5 text-xs text-slate-300">
            <Loader2 class="h-4 w-4 animate-spin text-[#38BDF8]" />
            <span>Searching anime titles...</span>
          </div>
        {:else if errorMsg}
          <div class="rounded-2xl border border-rose-400/20 bg-[#121629] px-4 py-4 text-xs text-rose-300">
            {errorMsg}
          </div>
        {:else if suggestions.length === 0}
          <div class="rounded-2xl border border-sky-300/12 bg-[#081228] px-4 py-5 text-center text-xs text-slate-400">
            No anime found matching "{query.trim()}".
          </div>
        {:else}
          <ul role="listbox" class="space-y-1.5">
            {#each suggestions as item, idx (item.id)}
              {@const parts = splitTitleSeasonPart(
                item.title,
                item.mediaType === 'MOVIE' ? 'MOVIE' : 'TV',
                item.originalTitle
              )}
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  onclick={() => selectSuggestion(item)}
                  disabled={Boolean(resolvingId)}
                  class="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-sky-300/10 bg-[#081228] px-3 py-2 text-left transition-colors active:bg-[#132952] {idx ===
                  activeIndex
                    ? 'border-cyan-300/35 bg-[#102348]'
                    : 'hover:bg-[#0E2044]'}"
                >
                  <div class="h-14 w-10 shrink-0 overflow-hidden rounded-lg border border-sky-300/15 bg-[#09152E]">
                    {#if item.posterImage && !imageErrors[item.posterImage]}
                      <img
                        src={item.posterImage}
                        alt={item.title}
                        referrerpolicy="no-referrer"
                        onerror={() => {
                          if (item.posterImage) imageErrors[item.posterImage] = true;
                        }}
                        class="h-full w-full object-cover"
                      />
                    {:else}
                      <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1D4ED8]/50 to-[#060E20] text-[#38BDF8]">
                        {#if item.mediaType === 'MOVIE'}
                          <Film class="h-4 w-4" />
                        {:else}
                          <Tv class="h-4 w-4" />
                        {/if}
                      </div>
                    {/if}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-display text-sm font-semibold text-white">
                      {parts.baseTitle || item.title}
                    </div>
                    {#if parts.seasonPart}
                      <div class="truncate text-[11px] font-bold tracking-wide text-[#38BDF8] uppercase">
                        {parts.seasonPart}
                      </div>
                    {/if}
                    <div class="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                      <span>{item.mediaType === 'MOVIE' ? 'Movie' : 'TV Series'}</span>
                      {#if item.releaseYear}
                        <span>·</span>
                        <span>{item.releaseYear}</span>
                      {/if}
                      {#if item.score}
                        <span>·</span>
                        <span class="inline-flex items-center gap-0.5 text-[#38BDF8]">
                          <Star class="h-3 w-3 fill-[#38BDF8]" />
                          {(item.score / 20).toFixed(1)}
                        </span>
                      {/if}
                    </div>
                  </div>
                  {#if resolvingId === item.id}
                    <Loader2 class="h-4 w-4 shrink-0 animate-spin text-[#38BDF8]" />
                  {/if}
                </button>
              </li>
            {/each}
          </ul>

          {#if onSearchCatalog}
            <button
              type="button"
              onclick={() => {
                const q = query.trim();
                closeAll();
                onSearchCatalog(q);
              }}
              class="mt-3 flex min-h-[44px] w-full items-center justify-between rounded-xl border border-cyan-300/25 bg-[#0B1B3B] px-4 py-2.5 text-xs font-semibold text-[#38BDF8] active:bg-[#132952]"
            >
              <span class="truncate">Browse all results for "{query.trim()}"</span>
              <span aria-hidden="true">→</span>
            </button>
          {/if}
        {/if}
      </div>
    </div>
  {/if}

  <!-- Desktop Floating Real-Time Suggestions Dropdown -->
  {#if dropdownOpen && query.trim().length >= 2}
    <div
      id="global-search-suggestions"
      transition:fly={{ y: -6, duration: 160 }}
      class="absolute top-full right-0 z-50 mt-2.5 hidden w-[390px] overflow-hidden rounded-2xl border border-sky-300/20 bg-[#071126]/95 shadow-[0_24px_60px_rgba(2,6,23,0.92)] md:block md:backdrop-blur-xl lg:w-[430px]"
    >
      {#if loading && suggestions.length === 0}
        <div class="flex items-center gap-2.5 px-4 py-5 text-xs text-slate-300">
          <Loader2 class="h-4 w-4 animate-spin text-[#38BDF8]" />
          <span>Finding anime titles...</span>
        </div>
      {:else if errorMsg}
        <div class="px-4 py-4 text-xs text-rose-300">{errorMsg}</div>
      {:else if suggestions.length === 0}
        <div class="px-4 py-5 text-xs text-slate-400">
          No anime found matching "{query.trim()}".
        </div>
      {:else}
        <ul role="listbox" class="max-h-[420px] divide-y divide-sky-300/10 overflow-y-auto p-1.5">
          {#each suggestions as item, idx (item.id)}
            {@const parts = splitTitleSeasonPart(
              item.title,
              item.mediaType === 'MOVIE' ? 'MOVIE' : 'TV',
              item.originalTitle
            )}
            <li>
              <button
                id={`global-search-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                onmouseenter={() => (activeIndex = idx)}
                onclick={() => selectSuggestion(item)}
                disabled={Boolean(resolvingId)}
                class="flex w-full items-center gap-3.5 rounded-xl px-2.5 py-2 text-left transition-colors {idx ===
                activeIndex
                  ? 'bg-[#12274F]'
                  : 'hover:bg-[#0D1E40]'}"
              >
                <div class="h-14 w-10 shrink-0 overflow-hidden rounded-lg border border-sky-300/15 bg-[#09152E]">
                  {#if item.posterImage && !imageErrors[item.posterImage]}
                    <img
                      src={item.posterImage}
                      alt={item.title}
                      loading="eager"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      onerror={() => {
                        if (item.posterImage) imageErrors[item.posterImage] = true;
                      }}
                      class="h-full w-full object-cover"
                    />
                  {:else}
                    <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1D4ED8]/50 to-[#060E20] text-[#38BDF8]">
                      {#if item.mediaType === 'MOVIE'}
                        <Film class="h-4 w-4" />
                      {:else}
                        <Tv class="h-4 w-4" />
                      {/if}
                    </div>
                  {/if}
                </div>

                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="truncate font-display text-sm font-semibold text-white">
                      {parts.baseTitle || item.title}
                    </span>
                  </div>
                  {#if parts.seasonPart}
                    <div class="truncate text-[11px] font-bold tracking-wide text-[#38BDF8] uppercase">
                      {parts.seasonPart}
                    </div>
                  {:else if item.originalTitle}
                    <div class="truncate text-[11px] text-slate-400">
                      {item.originalTitle}
                    </div>
                  {/if}
                  <div class="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                    <span>{item.mediaType === 'MOVIE' ? 'Movie' : 'TV Series'}</span>
                    {#if item.releaseYear}
                      <span aria-hidden="true">·</span>
                      <span>{item.releaseYear}</span>
                    {/if}
                    {#if item.score}
                      <span aria-hidden="true">·</span>
                      <span class="inline-flex items-center gap-0.5 font-semibold text-[#38BDF8]">
                        <Star class="h-3 w-3 fill-[#38BDF8]" />
                        {(item.score / 20).toFixed(1)}
                      </span>
                    {/if}
                  </div>
                </div>

                {#if resolvingId === item.id}
                  <Loader2 class="h-4 w-4 shrink-0 animate-spin text-[#38BDF8]" />
                {/if}
              </button>
            </li>
          {/each}
        </ul>

        {#if onSearchCatalog}
          <div class="border-t border-sky-300/12 bg-[#060E20]/80 px-3 py-2">
            <button
              type="button"
              onclick={() => {
                const q = query.trim();
                closeAll();
                onSearchCatalog(q);
              }}
              class="flex w-full items-center justify-between text-xs font-semibold text-[#38BDF8] transition-colors hover:text-white"
            >
              <span class="truncate">Browse all results for "{query.trim()}"</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>
