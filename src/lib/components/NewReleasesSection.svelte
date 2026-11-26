<script lang="ts">
  import { untrack } from 'svelte';
  import {
    Clock,
    ExternalLink,
    Film,
    Loader2,
    Radio,
    RefreshCw,
    Search,
    X,
  } from 'lucide-svelte';
  import { reveal } from '../actions/reveal';
  import {
    enrichReleaseItemsViaBrowser,
    fetchReleasesViaBrowser,
    persistReleasesSnapshot,
  } from '../anilistClient';
  import { watchImg } from '../utils/imgAction';
  import {
    formatExactLocalReleaseTime,
    formatRelativeElapsed,
    getBrowserTimeZoneInfo,
  } from '../utils/localTime';
  import type { NewReleaseItem } from '../../types/anilist';

  interface Props {
    onSelectAnimeId: (id: number) => void;
  }

  let { onSelectAnimeId }: Props = $props();

  const LEGACY_SCRIPT_URL_STORAGE_KEY = 'enterxera_nyaa_script_url_v1';
  const RELEASE_PAGE_SIZE = 6;
  const BASE_RELEASE_PARAMS = new URLSearchParams({
    c: '1_2',
    f: '0',
    u: 'Erai-raws',
    limit: '75',
  });

  let releases = $state<NewReleaseItem[]>([]);
  let upcomingReleases = $state<NewReleaseItem[]>([]);
  let loading = $state(true);
  let refreshing = $state(false);
  let enrichingMore = $state(false);
  let errorMsg = $state<string | null>(null);
  let viaSource = $state<'apps-script' | 'nyaa-direct'>('nyaa-direct');
  let scriptConfigured = $state(false);
  let updatedAt = $state<string | null>(null);

  let activeFilter = $state<'all' | '24h' | 'matched' | 'upcoming'>('all');
  let searchFilter = $state('');
  let visibleCount = $state(RELEASE_PAGE_SIZE);
  let imageErrors = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});

  let nowMs = $state(Date.now());
  const tzInfo = getBrowserTimeZoneInfo();

  let releaseReqSeq = 0;
  const attemptedEnrichIds = new Set<string>();

  function formatCountdownBadge(airingAtSec: number | null | undefined, refNowMs: number): string {
    if (!airingAtSec || !Number.isFinite(airingAtSec)) return 'Upcoming';
    const diffSec = Math.max(0, Math.floor(airingAtSec - refNowMs / 1000));
    if (diffSec < 60) return 'Airing Now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `In ${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? `In ${hours}h ${remMins}m` : `In ${hours}h`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `In ${days}d ${remHours}h` : `In ${days}d`;
  }

  async function enrichPendingVisible(targetItems: NewReleaseItem[]) {
    const pending = targetItems.filter(
      (item) =>
        Boolean(item.anime?.id) &&
        !(item.isEpisodeStill && item.episodeThumbnail) &&
        !attemptedEnrichIds.has(item.id)
    );
    if (pending.length === 0) return;

    const batch = pending.slice(0, RELEASE_PAGE_SIZE);
    for (const it of batch) attemptedEnrichIds.add(it.id);

    enrichingMore = true;
    try {
      const patchMap = await enrichReleaseItemsViaBrowser(batch);
      if (patchMap.size > 0) {
        const nextItems = releases.map((it) => {
          const ep = patchMap.get(it.id);
          if (!ep) return it;
          return {
            ...it,
            episodeTitle: ep.episodeTitle ?? it.episodeTitle,
            episodeThumbnail: ep.episodeThumbnail ?? it.episodeThumbnail,
            isEpisodeStill:
              Boolean(ep.isEpisodeStill && ep.episodeThumbnail) || it.isEpisodeStill,
            thumbnailSource: ep.thumbnailSource ?? it.thumbnailSource ?? null,
          };
        });
        releases = nextItems;
        if (updatedAt) {
          persistReleasesSnapshot(BASE_RELEASE_PARAMS, {
            via: viaSource,
            scriptConfigured,
            uploader: 'Erai-raws',
            totalFetched: nextItems.length,
            updatedAt,
            items: nextItems,
            upcomingItems: upcomingReleases,
          });
        }
      }
    } finally {
      enrichingMore = false;
    }
  }

  async function fetchReleases(force = false) {
    const reqSeq = ++releaseReqSeq;
    if (releases.length === 0) {
      loading = true;
    } else {
      refreshing = true;
    }
    errorMsg = null;
    if (force) {
      attemptedEnrichIds.clear();
    }

    try {
      const params = new URLSearchParams(BASE_RELEASE_PARAMS);
      if (force) params.set('refresh', '1');

      const body = await fetchReleasesViaBrowser(
        params,
        (enriched) => {
          if (reqSeq === releaseReqSeq) {
            releases = enriched.items;
            upcomingReleases = enriched.upcomingItems ?? [];
            if (enriched.items.length > 0) {
              loading = false;
              viaSource = enriched.via;
              scriptConfigured = enriched.scriptConfigured;
              updatedAt = enriched.updatedAt;
            }
          }
        },
        RELEASE_PAGE_SIZE
      );

      if (reqSeq !== releaseReqSeq) return;
      releases = body.items;
      upcomingReleases = body.upcomingItems ?? [];
      viaSource = body.via;
      scriptConfigured = body.scriptConfigured;
      updatedAt = body.updatedAt;
      for (const it of body.items.slice(0, RELEASE_PAGE_SIZE)) {
        attemptedEnrichIds.add(it.id);
      }
      if (
        activeFilter !== 'upcoming' &&
        (visibleCount > RELEASE_PAGE_SIZE || activeFilter !== 'all' || searchFilter.trim())
      ) {
        void enrichPendingVisible(filteredReleases.slice(0, visibleCount));
      }
    } catch (err) {
      if (reqSeq === releaseReqSeq) {
        errorMsg = err instanceof Error ? err.message : 'Unable to load new episode releases';
      }
    } finally {
      if (reqSeq === releaseReqSeq) {
        loading = false;
        refreshing = false;
      }
    }
  }

  $effect(() => {
    untrack(() => {
      try {
        localStorage.removeItem(LEGACY_SCRIPT_URL_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }

      void fetchReleases(false);
    });

    const interval = setInterval(() => {
      void fetchReleases(false);
    }, 3 * 60 * 1000);

    const clockTick = setInterval(() => {
      nowMs = Date.now();
    }, 30 * 1000);

    return () => {
      clearInterval(interval);
      clearInterval(clockTick);
    };
  });

  let filteredReleases = $derived.by(() => {
    const q = searchFilter.trim().toLowerCase();
    const dayCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const sourceList = activeFilter === 'upcoming' ? upcomingReleases : releases;
    return sourceList.filter((item) => {
      if (activeFilter === '24h' && item.publishedAt < dayCutoff) {
        return false;
      }
      if (activeFilter === 'matched' && !item.anime?.id) {
        return false;
      }
      if (q) {
        const hay = `${item.mainSeriesTitle} ${item.animeTitle} ${item.anime?.title ?? ''} ${item.anime?.romajiTitle ?? ''} ${item.episodeTitle ?? ''} ${item.seasonLabel ?? ''} ${item.partLabel ?? ''} ${item.anime?.id ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  let visibleReleases = $derived(filteredReleases.slice(0, visibleCount));

  function handleLoadMore() {
    const nextCount = Math.min(filteredReleases.length, visibleCount + RELEASE_PAGE_SIZE);
    visibleCount = nextCount;
    if (activeFilter !== 'upcoming') {
      void enrichPendingVisible(filteredReleases.slice(0, nextCount));
    }
  }
</script>

<section id="releases" use:reveal class="relative py-8 sm:py-12 lg:py-16">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <!-- Section Header -->
    <div class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
      <div>
        <div class="flex flex-wrap items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <span>Episode Release Tracker</span>
          <span aria-hidden="true">·</span>
          <span>
            {viaSource === 'apps-script' && scriptConfigured
              ? 'Cloudflare Env Relay'
              : 'Live RSS Sync'}
          </span>
          {#if releases.length > 0}
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">{releases.length} Unique Episodes</span>
          {/if}
        </div>
        <h2 class="mt-1.5 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Latest Episode Drops
        </h2>
        <p class="mt-1 max-w-2xl text-sm text-slate-300/65">
          Deduplicated episode drops with exact local timestamps, main series hierarchy, season &amp; part structure, TMDB episode stills, and verified MAL IDs.
        </p>
      </div>

      <!-- Refresh Action & Status -->
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="inline-flex items-center gap-2 rounded-xl border border-sky-300/15 bg-[#0A1428]/80 px-3.5 py-2 text-xs font-semibold text-slate-300">
          <Radio class="h-3.5 w-3.5 text-emerald-400" />
          <span>{viaSource === 'apps-script' ? 'Relay Active' : 'Direct Feed Active'}</span>
        </div>

        <button
          type="button"
          onclick={() => fetchReleases(true)}
          disabled={refreshing}
          class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.3)] transition-all hover:brightness-110 disabled:opacity-60"
        >
          <RefreshCw class="h-3.5 w-3.5 {refreshing ? 'animate-spin' : ''}" />
          <span>{refreshing ? 'Updating' : 'Refresh Feed'}</span>
        </button>
      </div>
    </div>

    <!-- Filter & Search Bar -->
    <div class="mt-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
      <div class="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        {#each [
          { key: 'all', label: `All Episodes (${releases.length})` },
          { key: '24h', label: 'Last 24 Hours' },
          { key: 'matched', label: 'MAL Resolved' },
          { key: 'upcoming', label: `Upcoming (${upcomingReleases.length})` },
        ] as tab (tab.key)}
          <button
            type="button"
            onclick={() => {
              activeFilter = tab.key as typeof activeFilter;
              visibleCount = RELEASE_PAGE_SIZE;
              if (activeFilter !== 'upcoming') {
                void enrichPendingVisible(filteredReleases.slice(0, RELEASE_PAGE_SIZE));
              }
            }}
            class="shrink-0 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors {activeFilter ===
            tab.key
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
              : 'border border-sky-300/15 bg-[#09152E]/70 text-slate-300 hover:border-sky-300/35 hover:text-white'}"
          >
            {tab.label}
          </button>
        {/each}
      </div>

      <div class="flex items-center gap-3">
        <span
          title={`Detected browser timezone: ${tzInfo.timeZone}`}
          class="hidden items-center gap-1.5 font-mono text-[11px] text-slate-300 lg:inline-flex"
        >
          <Clock class="h-3 w-3 text-[#38BDF8]" />
          <span>{tzInfo.cityLabel} ({tzInfo.shortName})</span>
        </span>
        {#if updatedAt}
          <span class="hidden items-center gap-1.5 font-mono text-[11px] text-slate-400 xl:inline-flex">
            · Synced {formatRelativeElapsed(Date.parse(updatedAt), nowMs)}
          </span>
        {/if}

        <div class="relative w-full sm:w-64">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
          <input
            type="text"
            bind:value={searchFilter}
            oninput={() => {
              visibleCount = RELEASE_PAGE_SIZE;
              void enrichPendingVisible(filteredReleases.slice(0, RELEASE_PAGE_SIZE));
            }}
            placeholder="Search series, episode or MAL ID..."
            aria-label="Filter released episodes"
            class="w-full rounded-xl border border-sky-300/20 bg-[#09152E]/80 py-2 pr-8 pl-9 text-base text-white placeholder-slate-400 focus:border-[#38BDF8]/60 sm:text-xs"
          />
          {#if searchFilter}
            <button
              type="button"
              onclick={() => {
                searchFilter = '';
                visibleCount = RELEASE_PAGE_SIZE;
              }}
              aria-label="Clear filter"
              class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>
      </div>
    </div>

    <!-- Episode Cards Grid -->
    {#if errorMsg && releases.length === 0}
      <div class="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-rose-400/25 bg-[#121629]/80 p-5 sm:flex-row sm:items-center">
        <div>
          <p class="text-sm font-semibold text-rose-200">Unable to sync Episode Releases feed</p>
          <p class="mt-0.5 text-xs text-slate-300/75">{errorMsg}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          {#if /cookie check|reload page/i.test(errorMsg)}
            <button
              type="button"
              onclick={() => window.location.reload()}
              class="rounded-xl border border-cyan-300/35 bg-[#0D1E42] px-4 py-2 text-xs font-bold text-[#38BDF8] uppercase transition-colors hover:bg-[#163066] hover:text-white"
            >
              Reload Page
            </button>
          {/if}
          <button
            type="button"
            onclick={() => fetchReleases(true)}
            class="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white uppercase hover:bg-[#38BDF8]"
          >
            Retry Sync
          </button>
        </div>
      </div>
    {:else if loading && releases.length === 0}
      <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {#each [1, 2, 3, 4, 5, 6] as sk (sk)}
          <div class="overflow-hidden rounded-2xl border border-sky-300/12 bg-[#081228]/70">
            <div class="aspect-video w-full animate-pulse bg-sky-300/10"></div>
            <div class="space-y-2.5 p-4">
              <div class="h-3.5 w-32 animate-pulse rounded bg-sky-300/10"></div>
              <div class="h-4 w-4/5 animate-pulse rounded bg-sky-300/10"></div>
              <div class="h-3 w-3/5 animate-pulse rounded bg-sky-300/10"></div>
            </div>
          </div>
        {/each}
      </div>
    {:else if visibleReleases.length === 0}
      <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#081228]/60 px-6 py-10 text-center">
        <p class="text-sm text-slate-300">No episodes match your current filter.</p>
        <button
          type="button"
          onclick={() => {
            activeFilter = 'all';
            searchFilter = '';
            visibleCount = RELEASE_PAGE_SIZE;
          }}
          class="mt-3 text-xs font-bold text-[#38BDF8] uppercase hover:underline"
        >
          Reset Filters
        </button>
      </div>
    {:else}
      <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {#each visibleReleases as item (item.id)}
          {@const thumbUrl = item.episodeThumbnail}
          {@const imgKey = thumbUrl ? `${item.id}::${thumbUrl}` : item.id}
          <article
            class="group flex flex-col overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/94 shadow-[0_14px_36px_rgba(3,10,28,0.6)] md:bg-[#081228]/80 md:backdrop-blur-xl transition-colors duration-200 hover:border-cyan-300/45 hover:bg-[#0B1936]/95"
          >
            <!-- 16:9 Episode Thumbnail -->
            <button
              type="button"
              onclick={() => item.anime?.id && onSelectAnimeId(item.anime.id)}
              disabled={!item.anime?.id}
              aria-label={`Open ${item.mainSeriesTitle}`}
              class="relative aspect-video w-full overflow-hidden bg-[#050C1D] text-left {item.anime?.id
                ? 'cursor-pointer'
                : 'cursor-default'}"
            >
              {#if thumbUrl && !imageErrors[imgKey]}
                {#if !imageLoaded[imgKey]}
                  <div class="absolute inset-0 animate-pulse bg-sky-300/10"></div>
                {/if}
                <img
                  use:watchImg={{
                    src: thumbUrl,
                    onLoad: () => (imageLoaded[imgKey] = true),
                    onError: () => (imageErrors[imgKey] = true),
                  }}
                  src={thumbUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover transition-[transform,opacity] duration-500 group-hover:scale-105 {imageLoaded[imgKey] ? 'opacity-100' : 'opacity-0'}"
                />
              {:else}
                <div
                  class="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center"
                  style={`background: linear-gradient(145deg, ${item.anime?.coverColor || '#1E3A8A'}, #040814);`}
                >
                  <Film class="h-8 w-8 text-sky-300/65" />
                  <span class="line-clamp-1 font-display text-xs font-semibold text-sky-100/80">
                    {item.mainSeriesTitle}
                  </span>
                </div>
              {/if}

              <!-- Subtle top/bottom vignette -->
              <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814]/95 via-[#040814]/20 to-[#040814]/45"></div>

              <!-- Episode Number Badge (Top Left) -->
              {#if item.episodeLabel}
                <span class="absolute top-3 left-3 rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-xs font-bold tracking-wider text-[#38BDF8] ring-1 ring-sky-300/30 md:bg-[#040814]/85 md:backdrop-blur-md tabular-nums">
                  {item.episodeLabel}
                </span>
              {/if}

              <!-- Elapsed / Scheduled Time Badge (Top Right) -->
              {#if item.isUpcoming}
                <span class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#22D3EE] ring-1 ring-cyan-400/35 md:bg-[#040814]/85 md:backdrop-blur-md tabular-nums">
                  <Clock class="h-3 w-3" />
                  {formatCountdownBadge(item.airingAt, nowMs)}
                </span>
              {:else}
                <span class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30 md:bg-[#040814]/85 md:backdrop-blur-md tabular-nums">
                  <Clock class="h-3 w-3" />
                  {formatRelativeElapsed(item.publishedAt, nowMs)}
                </span>
              {/if}

              <!-- Episode Title Overlay at Bottom of Thumbnail -->
              <div class="absolute inset-x-0 bottom-0 px-3.5 pb-3 pt-6">
                <div class="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-300/85 uppercase">
                  <span>{item.seasonLabel || 'Season 1'}</span>
                  {#if item.partLabel}
                    <span class="text-[#38BDF8]" aria-hidden="true">·</span>
                    <span class="text-[#38BDF8]">{item.partLabel}</span>
                  {/if}
                </div>
                <p class="mt-0.5 line-clamp-1 font-display text-sm font-bold text-white drop-shadow-sm">
                  {#if item.episodeTitle}
                    {item.episodeTitle}
                  {:else if item.episodeNumber !== null}
                    Episode {String(item.episodeNumber).padStart(2, '0')}
                  {:else}
                    {item.episodeLabel || 'New Release'}
                  {/if}
                </p>
              </div>
            </button>

            <!-- Structured Series & Release Info -->
            <div class="flex flex-1 flex-col justify-between p-4">
              <div>
                <div class="text-[11px] font-bold tracking-[0.12em] text-slate-400 uppercase">
                  Main Series
                </div>
                {#if item.anime?.id}
                  <button
                    type="button"
                    onclick={() => item.anime && onSelectAnimeId(item.anime.id)}
                    class="mt-0.5 line-clamp-1 text-left font-display text-base font-bold text-white transition-colors hover:text-[#38BDF8]"
                  >
                    {item.mainSeriesTitle}
                  </button>
                {:else}
                  <h3 class="mt-0.5 line-clamp-1 font-display text-base font-bold text-white">
                    {item.mainSeriesTitle}
                  </h3>
                {/if}

                <!-- Season & Part Structured Breakdown -->
                <div class="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-sky-300/12 bg-[#050D20]/75 px-3 py-2 text-xs">
                  <div>
                    <div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Season
                    </div>
                    <div class="mt-0.5 font-semibold text-slate-100">
                      {item.seasonLabel || 'Season 1'}
                    </div>
                  </div>
                  <div>
                    <div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Part
                    </div>
                    <div class="mt-0.5 font-semibold {item.partLabel ? 'text-[#38BDF8]' : 'text-slate-400'}">
                      {item.partLabel || 'Full / Single Part'}
                    </div>
                  </div>
                </div>

                {#if item.resolution || item.videoCodec || item.audioType || item.sourceTag}
                  <div class="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    {#if item.resolution}
                      <span class="rounded-md border border-sky-300/20 bg-sky-400/10 px-2 py-0.5 font-semibold text-[#38BDF8]">
                        {item.resolution}
                      </span>
                    {/if}
                    {#if item.videoCodec}
                      <span class="rounded-md border border-slate-400/15 bg-slate-800/70 px-2 py-0.5 text-slate-300">
                        {item.videoCodec}
                      </span>
                    {/if}
                    {#if item.audioType}
                      <span class="rounded-md border border-slate-400/15 bg-slate-800/70 px-2 py-0.5 text-slate-300">
                        {item.audioType}
                      </span>
                    {/if}
                    {#if item.sourceTag}
                      <span class="rounded-md border border-cyan-400/20 bg-cyan-500/10 px-2 py-0.5 text-cyan-200">
                        {item.sourceTag}
                      </span>
                    {/if}
                  </div>
                {/if}
              </div>

              <!-- Release Time & Verified MAL ID Footer -->
              <div class="mt-3.5 flex items-center justify-between gap-2 border-t border-sky-300/10 pt-3 text-xs">
                <div
                  title={`${tzInfo.timeZone} (${tzInfo.shortName})`}
                  class="flex items-center gap-1.5 font-mono text-[11px] text-slate-300 tabular-nums"
                >
                  <Clock class="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>{formatExactLocalReleaseTime(item.publishedAt, nowMs)}</span>
                </div>

                {#if item.anime?.id}
                  <a
                    href={`https://myanimelist.net/anime/${item.anime.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={item.anime.title}
                    class="inline-flex items-center gap-1 rounded-lg bg-sky-400/10 px-2 py-1 font-mono text-[11px] font-semibold text-[#38BDF8] transition-colors hover:bg-[#0EA5E9] hover:text-white tabular-nums"
                  >
                    <span>MAL #{item.anime.id}</span>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                {:else}
                  <span class="font-mono text-[11px] text-slate-500">
                    Unlinked
                  </span>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>

      {#if filteredReleases.length > RELEASE_PAGE_SIZE}
        <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
          {#if visibleCount < filteredReleases.length}
            {@const nextBatchCount = Math.min(RELEASE_PAGE_SIZE, filteredReleases.length - visibleCount)}
            {@const remainingCount = filteredReleases.length - visibleCount}
            <button
              type="button"
              onclick={handleLoadMore}
              disabled={enrichingMore}
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.28)] transition-all hover:brightness-110 disabled:opacity-75"
            >
              {#if enrichingMore}
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
              {/if}
              <span>Load More (+{nextBatchCount}) · {remainingCount} Remaining</span>
            </button>
          {:else}
            <button
              type="button"
              onclick={() => (visibleCount = RELEASE_PAGE_SIZE)}
              class="inline-flex items-center gap-2 rounded-xl border border-sky-300/20 bg-[#0A1428]/80 px-6 py-2.5 text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:border-[#38BDF8]/50 hover:text-white"
            >
              <span>Collapse to Top {RELEASE_PAGE_SIZE}</span>
            </button>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</section>
