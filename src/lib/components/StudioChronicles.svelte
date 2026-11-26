<script lang="ts">
  import { ArrowRight, ExternalLink, Loader2, Search, X } from 'lucide-svelte';
  import { fade } from 'svelte/transition';
  import { reveal } from '../actions/reveal';
  import { watchImg } from '../utils/imgAction';
  import type { AniListStudioItem } from '../../types/anilist';

  interface Props {
    studios: AniListStudioItem[];
    loading: boolean;
    loadingMore: boolean;
    hasNextPage: boolean;
    totalEstimated: number;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    onLoadMore: () => void;
    onSelectAnimeId: (id: number) => void;
  }

  let {
    studios,
    loading,
    loadingMore,
    hasNextPage,
    totalEstimated,
    searchQuery,
    onSearchChange,
    onLoadMore,
    onSelectAnimeId,
  }: Props = $props();

  let selectedStudioId = $state<number>(0);
  let logoErrors = $state<Record<string, boolean>>({});
  let logoLoaded = $state<Record<string, boolean>>({});
  let spotlightEl: HTMLDivElement | undefined = $state();

  $effect(() => {
    if (studios.length > 0 && !studios.some((s) => s.id === selectedStudioId)) {
      selectedStudioId = studios[0].id;
    }
  });

  let activeIndex = $derived(
    Math.max(
      0,
      studios.findIndex((s) => s.id === selectedStudioId)
    )
  );

  let activeStudio = $derived(studios[activeIndex] ?? studios[0]);

  function selectStudio(studioId: number) {
    selectedStudioId = studioId;
    if (spotlightEl) {
      const rect = spotlightEl.getBoundingClientRect();
      if (rect.top < 80 || rect.bottom > window.innerHeight) {
        spotlightEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }

  function studioMonogram(name: string): string {
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
  }
</script>

<section id="studios" use:reveal class="relative py-8 sm:py-10 lg:py-14">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <!-- Header + Search Control -->
    <div class="flex flex-col gap-5 pb-8 md:flex-row md:items-end md:justify-between">
      <div>
        <h1 class="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Animation Studios
        </h1>
        <p class="mt-1.5 text-sm text-slate-300/70">
          Japanese animation studios ordered by popularity, official marks, and flagship works.
          {#if studios.length > 0}
            <span class="ml-1 font-mono text-xs text-[#38BDF8] tabular-nums">
              ({studios.length}{totalEstimated > studios.length && !searchQuery.trim()
                ? ` / ${totalEstimated.toLocaleString()}+`
                : ''} loaded)
            </span>
          {/if}
        </p>
      </div>

      <!-- Studio Search Bar -->
      <div class="relative w-full md:w-80">
        <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={searchQuery}
          oninput={(e) => onSearchChange((e.currentTarget as HTMLInputElement).value)}
          placeholder="Search studios (e.g. MAPPA, ufotable)..."
          aria-label="Search animation studios"
          class="w-full rounded-xl border border-sky-300/20 bg-[#09152E]/85 py-2.5 pr-9 pl-10 text-base text-white placeholder-slate-400/75 outline-none transition-colors focus:border-cyan-300/55 focus:bg-[#0D1C3A] sm:text-sm"
        />
        {#if searchQuery.trim()}
          <button
            type="button"
            onclick={() => onSearchChange('')}
            aria-label="Clear studio search"
            class="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        {/if}
      </div>
    </div>

    {#if loading && studios.length === 0}
      <div class="space-y-6">
        <div class="h-64 animate-pulse rounded-3xl bg-[#0A1428]/60"></div>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {#each Array(8) as _, i (i)}
            <div class="h-24 animate-pulse rounded-2xl bg-[#0A1428]/50"></div>
          {/each}
        </div>
      </div>
    {:else if studios.length === 0}
      <div class="rounded-3xl border border-sky-300/15 bg-[#09152E]/92 px-6 py-16 text-center md:bg-[#09152E]/75 md:backdrop-blur-xl">
        <p class="font-display text-lg font-bold text-white">
          No studios matched "{searchQuery.trim()}"
        </p>
        <p class="mt-1.5 text-sm text-slate-400">
          Try a different studio name or clear the search filter to browse all studios by popularity.
        </p>
        {#if searchQuery.trim()}
          <button
            type="button"
            onclick={() => onSearchChange('')}
            class="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase transition-transform hover:brightness-110 active:scale-[0.98]"
          >
            Reset Filter
          </button>
        {/if}
      </div>
    {:else}
      <!-- Prominent Selected Studio Spotlight -->
      {#if activeStudio}
        <div id="studio-spotlight" bind:this={spotlightEl} class="scroll-mt-24 pb-8">
          {#key activeStudio.id}
            <div
              in:fade={{ duration: 150 }}
              class="rounded-3xl border border-sky-300/18 bg-[#09152E]/92 p-4 shadow-[0_20px_54px_rgba(3,10,28,0.68)] md:bg-[#09152E]/80 md:backdrop-blur-xl sm:p-8"
            >
              <div class="flex flex-wrap items-center justify-between gap-4 border-b border-sky-300/12 pb-6">
                <div class="flex flex-wrap items-center gap-4">
                  <!-- Prominent Official Studio PNG Logo Plaque -->
                  <div class="relative flex h-14 max-w-[152px] min-w-[92px] items-center justify-center overflow-hidden rounded-xl bg-white/95 px-3 py-2 shadow-[0_8px_24px_rgba(2,6,23,0.55)] ring-1 ring-sky-200/40 sm:h-16 sm:max-w-[190px] sm:min-w-[104px] sm:px-4">
                    {#if activeStudio.logoUrl && !logoErrors[activeStudio.logoUrl]}
                      {@const activeLogoUrl = activeStudio.logoUrl}
                      {#if !logoLoaded[activeLogoUrl]}
                        <div class="h-8 w-24 animate-pulse rounded bg-slate-200"></div>
                      {/if}
                      <img
                        use:watchImg={{
                          src: activeLogoUrl,
                          onLoad: () => (logoLoaded[activeLogoUrl] = true),
                          onError: () => (logoErrors[activeLogoUrl] = true),
                        }}
                        src={activeLogoUrl}
                        alt=""
                        class="max-h-10 max-w-[128px] object-contain transition-opacity duration-200 sm:max-h-12 sm:max-w-[160px] {logoLoaded[activeLogoUrl] ? 'opacity-100' : 'absolute opacity-0'}"
                      />
                    {:else}
                      <span class="font-display text-lg font-extrabold tracking-tight text-slate-900">
                        {studioMonogram(activeStudio.name)}
                      </span>
                    {/if}
                  </div>

                  <div>
                    <div class="flex flex-wrap items-center gap-2.5">
                      {#if !searchQuery.trim()}
                        <span class="font-mono text-xs font-bold text-[#38BDF8] tabular-nums">
                          #{activeIndex + 1} Popular
                        </span>
                        <span class="text-sky-300/30" aria-hidden="true">·</span>
                      {/if}
                      <span class="font-mono text-xs text-slate-400 tabular-nums">
                        Profile #{activeStudio.id}
                      </span>
                    </div>
                    <h2 class="mt-0.5 font-display text-2xl font-bold text-white sm:text-3xl">
                      {activeStudio.name}
                    </h2>
                  </div>
                </div>

                <div class="flex items-center gap-4">
                  <div class="text-right">
                    <div class="font-mono text-sm font-bold text-[#38BDF8] tabular-nums">
                      {activeStudio.favourites.toLocaleString()}
                    </div>
                    <div class="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                      Favorites
                    </div>
                  </div>
                  {#if activeStudio.siteUrl}
                    <a
                      href={activeStudio.siteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0D1D3B] px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
                    >
                      <span>AniList</span>
                      <ExternalLink class="h-3.5 w-3.5" />
                    </a>
                  {/if}
                </div>
              </div>

              <div class="pt-5">
                <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
                  Popular Productions
                </div>
                {#if activeStudio.topMedia.length === 0}
                  <p class="mt-3 text-sm text-slate-400">
                    No flagship anime productions indexed for this studio yet.
                  </p>
                {:else}
                  <div class="mt-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                    {#each activeStudio.topMedia as media (media.id)}
                      <button
                        type="button"
                        onclick={() => onSelectAnimeId(media.id)}
                        class="group flex items-center gap-3.5 rounded-xl border border-sky-300/12 bg-[#060F24]/88 p-3 text-left transition-colors hover:border-cyan-300/40 hover:bg-[#0B1938]"
                      >
                        {#if media.coverImage}
                          <img
                            src={media.coverImage}
                            alt={media.title}
                            loading="lazy"
                            decoding="async"
                            referrerpolicy="no-referrer"
                            class="h-16 w-12 shrink-0 rounded-lg object-cover"
                          />
                        {/if}
                        <div class="min-w-0 flex-1">
                          <div class="line-clamp-2 font-display text-sm font-bold leading-snug text-white group-hover:text-[#38BDF8]">
                            {media.title}
                          </div>
                          <div class="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                            {media.format ?? 'TV'}
                            {#if media.seasonYear}
                              · {media.seasonYear}
                            {/if}
                            {#if media.averageScore}
                              · ★ {(media.averageScore / 20).toFixed(1)}
                            {/if}
                          </div>
                        </div>
                        <ArrowRight
                          class="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-hover:translate-x-1 group-hover:text-[#38BDF8]"
                        />
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            </div>
          {/key}
        </div>
      {/if}

      <!-- Full Studios Grid Sorted by Popularity -->
      <div>
        <div class="flex items-center justify-between pb-4">
          <h2 class="font-display text-lg font-bold text-white sm:text-xl">
            {searchQuery.trim() ? 'Matching Studios' : 'Studios by Popularity'}
          </h2>
          <span class="font-mono text-xs text-slate-400 tabular-nums">
            Showing {studios.length} {studios.length === 1 ? 'Studio' : 'Studios'}
          </span>
        </div>

        <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {#each studios as studio, idx (studio.id)}
            {@const isSelected = activeStudio?.id === studio.id}
            <button
              type="button"
              onclick={() => selectStudio(studio.id)}
              class="group flex items-center gap-3.5 rounded-2xl border p-3.5 text-left transition-all duration-150 {isSelected
                ? 'border-cyan-300/50 bg-[#0E1E3D]/95 text-white shadow-[0_10px_28px_rgba(14,165,233,0.2)]'
                : 'border-sky-300/12 bg-[#09152E]/75 text-slate-200 hover:border-sky-300/30 hover:bg-[#0D1B36]/90 hover:text-white'}"
            >
              <!-- Official Studio Logo PNG Plaque -->
              <div class="relative flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/95 p-1.5 shadow-[0_4px_14px_rgba(2,6,23,0.45)] ring-1 ring-sky-200/30">
                {#if studio.logoUrl && !logoErrors[studio.logoUrl]}
                  {@const gridLogoUrl = studio.logoUrl}
                  {#if !logoLoaded[gridLogoUrl]}
                    <div class="h-6 w-11 animate-pulse rounded bg-slate-200"></div>
                  {/if}
                  <img
                    use:watchImg={{
                      src: gridLogoUrl,
                      onLoad: () => (logoLoaded[gridLogoUrl] = true),
                      onError: () => (logoErrors[gridLogoUrl] = true),
                    }}
                    src={gridLogoUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class="max-h-full max-w-full object-contain transition-opacity duration-200 {logoLoaded[gridLogoUrl] ? 'opacity-100' : 'absolute opacity-0'}"
                  />
                {:else}
                  <span class="font-display text-xs font-extrabold text-slate-900">
                    {studioMonogram(studio.name)}
                  </span>
                {/if}
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono text-[11px] font-semibold tabular-nums {isSelected ? 'text-[#22D3EE]' : 'text-slate-400'}">
                    #{idx + 1}
                  </span>
                  <span
                    class="h-2 w-2 shrink-0 rounded-full transition-colors {isSelected
                      ? 'bg-[#22D3EE] shadow-[0_0_8px_#22D3EE]'
                      : 'bg-transparent'}"
                    aria-hidden="true"
                  ></span>
                </div>
                <div class="mt-0.5 truncate font-display text-sm font-bold text-white">
                  {studio.name}
                </div>
                <div class="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  {studio.favourites.toLocaleString()} Favorites
                </div>
              </div>
            </button>
          {/each}
        </div>

        <!-- Show More (+20) Pagination Control -->
        {#if hasNextPage}
          <div class="mt-10 flex flex-col items-center gap-3">
            <button
              type="button"
              disabled={loadingMore}
              onclick={onLoadMore}
              class="inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-7 py-3 text-xs font-bold tracking-wider text-white uppercase shadow-[0_10px_28px_rgba(14,165,233,0.35)] transition-all duration-150 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-65"
            >
              {#if loadingMore}
                <Loader2 class="h-4 w-4 animate-spin" />
                <span>Loading Next 20 Studios...</span>
              {:else}
                <span>Show More (+20 Studios)</span>
              {/if}
            </button>
            <p class="font-mono text-xs text-slate-400 tabular-nums">
              {studios.length} loaded · Sorted descending by AniList favorites
            </p>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</section>
