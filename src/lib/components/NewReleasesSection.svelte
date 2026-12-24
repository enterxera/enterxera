<script lang="ts">
  import {applyEpisodeArt, hasTmdbStill, tmdbStill} from '../shared/episodeArt';
  import {loadClixIndex, releaseMatcher} from '../clixIndex';
  import {preferences} from '../preferences';
  import {dayKey,supplementSchedule} from '../shared/viewer';
  import EpisodeClock from './EpisodeClock.svelte';
  import type {AnimeScheduleCalendarItem} from '../../types/anilist';
  import {fetchCalendarFromAnimeSchedule} from '../anilistClient';
  import { trackerBanner } from '../actions/trackerBanner';
  import { releaseTimeline, filterSchedule, trackerArtwork } from '../shared/releaseTimeline';
  import { untrack } from 'svelte';
  import {
    BadgeCheck,
    CalendarClock,
    Clock,
    ExternalLink,
    Film,
    Loader2,
    Radio,
    RefreshCw,
    Search,
    Star,
    X,
  } from 'lucide-svelte';
  import { reveal } from '../actions/reveal';
  import PlatformLogoBadge from './PlatformLogoBadge.svelte';
  import {
    enrichReleaseItemsViaBrowser,
    fetchReleasesViaBrowser,
    persistReleasesSnapshot,
    resolveMalIdByTitle,
  } from '../anilistClient';
  import { episodeImage } from '../utils/imgAction';
  import {
    formatExactLocalReleaseTime,
    formatRelativeElapsed,
    getBrowserTimeZoneInfo,
  } from '../utils/localTime';
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import type { NewReleaseItem, ReleaseFeedSource } from '../../types/anilist';

  interface Props {
    progress:Record<string,import('../../types/anilist').EpisodeWatchProgressEntry>;
    onSelectAnimeId: (id: number) => void;
  }

  let { progress, onSelectAnimeId }: Props = $props();

  const ARTWORK_BATCH_SIZE = 6;
  const BASE_RELEASE_PARAMS = new URLSearchParams({
    limit: '500',
  });

  let releases = $state<NewReleaseItem[]>([]);
  let upcomingReleases = $state<NewReleaseItem[]>([]);
  let loading = $state(true);

  let tmdbUnavailable = $state(false);
  let enrichingMore = $state(false);
  let errorMsg = $state<string | null>(null);
  let viaSource = $state<ReleaseFeedSource>('anilist-airing');
  let updatedAt = $state<string | null>(null);

  let activeFilter = $state<'all' | '24h' | 'matched' | 'upcoming'>('all');
  let selectedPlatform = $state<string>('ALL');
  let searchFilter = $state('');
  let nearby = $state<Record<string,boolean>>({});
  function trackCard(node: HTMLElement, id: string) {
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      nearby[id] = entry.isIntersecting;
    }, {rootMargin:'400px 0px'});
    observer.observe(node);
    return {destroy(){observer.disconnect(); delete nearby[id]}};
  }
  let resolvingId = $state<string | null>(null);
  let imageErrors = $state<Record<string, boolean>>({});

  let nowMs = $state(Date.now());
  const tzInfo = getBrowserTimeZoneInfo();

  let notice = $state('');
  let pending = $state(false);
  let calendarRows=$state<AnimeScheduleCalendarItem[]>([]);
  let comparison=$state('Checking calendar');
  let selectedDay=$state('');
  let extra=$derived(supplementSchedule([...releases,...upcomingReleases],calendarRows,nowMs));
  let matchRelease = $state.raw<ReturnType<typeof releaseMatcher> | null>(null);
  let calendarPatches = $state.raw<Record<string, NewReleaseItem>>({});
  $effect(() => {
    if (matchRelease || ![...releases, ...upcomingReleases, ...extra].some(it => !it.anime && it.broadcastSource === 'animeschedule')) return;
    let active = true;
    void loadClixIndex().then(index => {
      if (active && index) matchRelease = releaseMatcher(index);
    });
    return () => { active = false; };
  });
  let mapped = $derived.by(() => {
    const match = matchRelease ?? ((item: NewReleaseItem) => item);
    return {
      aired: releases.map(match),
      extra: extra.map(item => calendarPatches[item.id] ?? match(item)),
      upcoming: upcomingReleases.map(match)
    };
  });
  let timeline = $derived(releaseTimeline([...mapped.aired,...mapped.extra], mapped.upcoming, nowMs));
  let dates=$derived([...new Set(timeline.past.map(item=>dayKey(item.publishedAt)))]);
  async function compareSchedule(seq:number,force:boolean){
    try {
      const data=await fetchCalendarFromAnimeSchedule('sub',force);
      if(seq!==releaseReqSeq)return;
      if(!Array.isArray(data.items))throw Error();
      calendarRows=data.items;
      comparison='Calendar checked';
    } catch {
      if(seq===releaseReqSeq)comparison=calendarRows.length?'Using saved calendar':'Calendar comparison unavailable';
    }
  }
  let partial = $state(false);
  let stale = $derived(!!updatedAt && nowMs - Date.parse(updatedAt) > 15 * 60000);
  let releaseReqSeq = 0;
  const attemptedEnrichIds = new Set<string>();

  function formatCountdownBadge(airingAtSec: number | null | undefined, refNowMs: number): string {
    if (!airingAtSec || !Number.isFinite(airingAtSec)) return 'Upcoming';
    const diffSec = Math.max(0, Math.floor(airingAtSec - refNowMs / 1000));
    if (diffSec < 60) return 'In <1m';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `In ${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? `In ${hours}h ${remMins}m` : `In ${hours}h`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `In ${days}d ${remHours}h` : `In ${days}d`;
  }

  async function handleOpenItem(item: NewReleaseItem) {
    notice = '';
    if (resolvingId === item.id) return;
    resolvingId = null;
    if (item.anime?.id) {
      onSelectAnimeId(item.anime.id);
      return;
    }

    resolvingId = item.id;
    try {
      const malId = await resolveMalIdByTitle(item.animeTitle, item.mainSeriesTitle);
      if (resolvingId !== item.id) return;
      if (malId) onSelectAnimeId(malId);
      else notice = 'No title match yet for ' + item.animeTitle;
    } catch {
      if (resolvingId === item.id) notice = 'Could not open ' + item.animeTitle + '. Please retry.';
    } finally {
      if (resolvingId === item.id) {
        resolvingId = null;
      }
    }
  }

  async function enrichPendingVisible(targetItems: NewReleaseItem[]) {
    const generation = releaseReqSeq;
    const pending = targetItems.filter(
      (item) =>
        Boolean(item.anime?.id || item.animeTitle) &&
        !hasTmdbStill(item) &&
        !attemptedEnrichIds.has(item.id)
    );
    if (pending.length === 0) return;

    const batch = pending.slice(0, ARTWORK_BATCH_SIZE);
    for (const it of batch) attemptedEnrichIds.add(it.id);

    enrichingMore = true;
    try {
      const patchMap = await enrichReleaseItemsViaBrowser(batch, () => {
        if (generation === releaseReqSeq) tmdbUnavailable = true;
      });
      if (generation !== releaseReqSeq) return;
      if (patchMap.size > 0) {
        const patch = (it: NewReleaseItem) => {
          const ep = patchMap.get(it.id);
          if (!ep) return it;
          return applyEpisodeArt(it, ep);
        };
        const nextItems = mapped.aired.map(patch);
        const patches = { ...calendarPatches };
        for (const item of mapped.extra) {
          if (patchMap.has(item.id)) patches[item.id] = patch(item);
        }
        calendarPatches = patches;
        releases = nextItems;
        upcomingReleases = mapped.upcoming.map(patch);
        if (updatedAt) {
          persistReleasesSnapshot(BASE_RELEASE_PARAMS, {
            via: viaSource,
            partial,
            totalFetched: nextItems.length + upcomingReleases.length,
            updatedAt,
            items: nextItems,
            upcomingItems: upcomingReleases,
          });
        }
      }
    } catch {
      // Optional artwork must never block the feed.
    } finally {
      if (generation === releaseReqSeq) enrichingMore = false;
    }
  }

  async function fetchReleases(force = false) {
    if (pending) return;
    pending = true;
    enrichingMore = false;
    const reqSeq = ++releaseReqSeq;
    void compareSchedule(reqSeq,force);
    if (!releases.length && !upcomingReleases.length) {
      loading = true;
    }
    errorMsg = null;
    tmdbUnavailable = false;
    attemptedEnrichIds.clear();
    if (force) imageErrors = {};

    try {
      const params = new URLSearchParams(BASE_RELEASE_PARAMS);
      if (force) params.set('refresh', '1');

      const body = await fetchReleasesViaBrowser(
        params,
        (enriched) => {
          if (reqSeq === releaseReqSeq) {
            releases = enriched.items;
            upcomingReleases = enriched.upcomingItems ?? [];
            if (enriched.items.length > 0 || (enriched.upcomingItems?.length ?? 0) > 0) {
              loading = false;
              partial = !!enriched.partial;
              viaSource = enriched.via;
              updatedAt = enriched.updatedAt;
            }
          }
        },
        0
      );

      if (reqSeq !== releaseReqSeq) return;
      releases = body.items;
      upcomingReleases = body.upcomingItems ?? [];

      partial = !!body.partial;
      viaSource = body.via;
      updatedAt = body.updatedAt;
    } catch (err) {
      if (reqSeq === releaseReqSeq) {
        errorMsg = err instanceof Error ? err.message : 'Unable to load official episode releases';
      }
    } finally {
      if (reqSeq === releaseReqSeq) {
        loading = false;

        pending = false;
      }
    }
  }

  $effect(() => {
    untrack(() => {
      void fetchReleases(false);
    });

    function resume() {
      if (document.hidden) return;
      nowMs = Date.now();
      if (!updatedAt || nowMs - Date.parse(updatedAt) >= 180000) void fetchReleases();
    }
    const interval = setInterval(() => {
      if (!document.hidden && navigator.onLine) void fetchReleases();
    }, 180000);
    const clock = setInterval(() => {
      if (!document.hidden) nowMs = Date.now();
    }, 10000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      releaseReqSeq++;
      resolvingId = null;
      clearInterval(interval);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  });

  const tabs = $derived([
    {key: 'all', label: $preferences.lang==='si'?'විකාශය වූ සියල්ල':'All Aired', icon: Radio, hint: 'Past 7 days', color: '#52d9ff'},
    {key: '24h', label: $preferences.lang==='si'?'පසුගිය පැය 24':'Last 24 Hours', icon: Clock, hint: 'Rolling 24-hour window', color: '#5eeac2'},
    {key: 'matched', label: 'MAL Verified', icon: BadgeCheck, hint: 'Aired with a MyAnimeList ID', color: '#a9bfff'},
    {key: 'upcoming', label: $preferences.lang==='si'?'ඉදිරියට':'Upcoming', icon: CalendarClock, hint: 'Scheduled broadcasts', color: '#d3aeff'}
  ] as const);
  let current = $derived(tabs.find(tab => tab.key === activeFilter) ?? tabs[0]);
  let groups = $derived({
    all: timeline.past,
    '24h': filterSchedule(timeline.past,'24h','ALL','',nowMs),
    matched: filterSchedule(timeline.past,'matched','ALL','',nowMs),
    upcoming: timeline.next
  });
  let source = $derived(activeFilter==='all' && selectedDay ? timeline.past.filter(item=>dayKey(item.publishedAt)===selectedDay) : groups[activeFilter]);
  let availablePlatforms = $derived.by(() => {
    const sourceList = filterSchedule(source, 'all', 'ALL', searchFilter, nowMs);
    const counts = new Map<string, number>();
    for (const item of sourceList) {
      for (const s of item.streams ?? []) {
        const clean = s.trim();
        if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    if (selectedPlatform !== 'ALL' && !counts.has(selectedPlatform)) counts.set(selectedPlatform, 0);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  });

  let results = $derived.by(() => {
    const match = (items: NewReleaseItem[]) => filterSchedule(items, 'all', selectedPlatform, searchFilter, nowMs);
    return {all: match(groups.all), '24h': match(groups['24h']), matched: match(groups.matched), upcoming: match(groups.upcoming)};
  });
  let filteredReleases = $derived(activeFilter==='all' && selectedDay ? filterSchedule(source,'all',selectedPlatform,searchFilter,nowMs) : results[activeFilter]);
  // The tracker follows the full broadcast timeline, independently of the grid.
  let spotlight = $derived(timeline.past[0]);

  $effect(() => {
    const due = timeline.next[0]?.publishedAt;
    const expires = groups['24h'].at(-1)?.publishedAt;
    const change = Math.min(due ?? Infinity, expires == null ? Infinity : expires + 86400001);
    if (!Number.isFinite(change)) return;
    const timer = setTimeout(() => nowMs = Date.now(), Math.max(0, change - Date.now()));
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (pending || enrichingMore) return;
    const batch = activeFilter === 'upcoming' ? [] : filteredReleases.filter(item => nearby[item.id]);
    if (spotlight && !batch.some(item => item.id === spotlight.id)) batch.unshift(spotlight);
    const timer = setTimeout(() => void enrichPendingVisible(batch), 250);
    return () => clearTimeout(timer);
  });

</script>

<section id="releases" use:reveal class="relative py-6 sm:py-10">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <header class="broadcast">
      <div class="backdrop" aria-hidden="true" use:trackerBanner={trackerArtwork($preferences.hideThumbnails && spotlight && !(spotlight.anime && spotlight.episodeNumber && progress[spotlight.anime.id]?.watchedEpisodes.includes(spotlight.episodeNumber)) ? {...spotlight,episodeThumbnail:null,isEpisodeStill:false}:spotlight)}></div>
      <div class="program">
        <div class="flex items-center gap-2 text-xs font-bold tracking-widest text-cyan-200 uppercase">
          <Radio size={17} /> Episode tracker
        </div>
        <h1 class="font-display">Releases<span>.</span></h1>
        <div class="flex flex-wrap items-center gap-3 text-xs text-slate-200">
          <span class="flex items-center gap-2"><Clock size={14}/>{tzInfo.cityLabel} · {tzInfo.shortName}</span>
          <button class="refresh" onclick={() => fetchReleases(true)} disabled={pending}>
            <RefreshCw size={14} class={pending ? 'animate-spin' : ''}/>
            {pending ? 'Updating…' : 'Refresh'}
          </button>
        </div>
        <div class="mt-3 text-xs text-slate-300" role="status">
          {#if errorMsg || stale}Showing saved schedule · {/if}
          {#if updatedAt}Updated {formatRelativeElapsed(Date.parse(updatedAt), nowMs)}
          {:else if loading}Loading schedule…{:else}Schedule unavailable{/if}
        </div>
      </div>
      {#if spotlight}
        {#key spotlight.id}
          <button class="next" onclick={() => handleOpenItem(spotlight!)}>
            <span class="flex items-center gap-2 text-xs font-bold tracking-widest text-cyan-200 uppercase">
              <i></i>Latest release
              <span class="ml-auto tracking-normal normal-case">{formatRelativeElapsed(spotlight.publishedAt,nowMs)}</span>
            </span>
            <strong class="my-2 line-clamp-2 font-display text-xl">{spotlight.animeTitle}</strong>
            <span class="text-xs text-slate-200">{spotlight.episodeLabel || 'Episode'} · {formatExactLocalReleaseTime(spotlight.publishedAt,nowMs)}</span>
          </button>
        {/key}
      {:else if !loading}
        <span class="text-sm text-slate-200">No aired episodes available yet.</span>
      {/if}
    </header>
    {#if timeline.next[0]}
      {@const next=timeline.next[0]}
      <button class="up-next" onclick={()=>handleOpenItem(next)}>
        <span>Up next · {next.animeTitle} {next.episodeLabel ?? ''}</span>
        <EpisodeClock at={next.publishedAt}/>
      </button>
    {/if}
    {#if tmdbUnavailable}<p role="status" class="mt-3 text-sm text-amber-200">TMDB episode images are unavailable. The server has no TMDB credentials configured.</p>{/if}
    {#if notice}<p role="alert" class="mt-3 text-sm text-amber-200">{notice}</p>{/if}

    <div class="tabs" role="group" aria-label="Release filters">
      {#each tabs as tab (tab.key)}
        {@const Icon = tab.icon}
        <button type="button" style:--accent={tab.color} aria-pressed={activeFilter === tab.key}
          onclick={() => {
            activeFilter = tab.key;
            selectedDay = '';
            notice = '';
          }}>
          <span class="tab-icon"><Icon size={19}/></span>
          <span>{tab.label}</span>
          <strong>{loading ? '…' : results[tab.key].length}</strong>
        </button>
      {/each}
    </div>
    {#if partial && !pending}
      <p class="mt-3 text-xs text-amber-200" role="status">Partial schedule. Some episodes may be missing. Refresh to retry.</p>
    {/if}
    <div class="history-tools">
      {#if activeFilter==='all'}
        <select aria-label="Release history by local date" bind:value={selectedDay}>
          <option value="">All dates</option>
          {#each dates as date}<option value={date}>{date}</option>{/each}
          {#if selectedDay && !dates.includes(selectedDay)}<option value={selectedDay}>{selectedDay}</option>{/if}
        </select>
      {/if}
      <span>{comparison}{extra.length?' · '+extra.length+' additional broadcasts':''}</span>
    </div>
    <div class="tools">
      <div>
        <h2 class="font-display text-lg font-bold">{current.label}</h2>
        <div class="mt-1 text-xs text-slate-300">{current.hint} · {activeFilter === 'upcoming' ? 'Soonest first' : 'Newest first'}</div>
      </div>
      <div class="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
        {#if searchFilter || selectedPlatform !== 'ALL'}
          <button class="text-xs font-semibold text-cyan-200" onclick={() => {
            searchFilter = '';
            selectedPlatform = 'ALL';
          }}>Clear filters</button>
        {/if}
        {#if availablePlatforms.length > 0}
          <select
            bind:value={selectedPlatform}
            aria-label="Filter by streaming platform"
            class="rounded-xl border border-sky-300/20 bg-[#09152E]/80 px-3 py-2 text-xs font-semibold text-slate-200 focus:border-[#38BDF8]/60"
          >
            <option value="ALL">All Platforms</option>
            {#each availablePlatforms as plat (plat.name)}
              <option value={plat.name}>{plat.name} ({plat.count})</option>
            {/each}
          </select>
        {/if}

        <div class="relative w-full sm:w-64">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
          <input
            type="text"
            bind:value={searchFilter}
            placeholder="Search series, studio or platform..."
            aria-label="Filter released episodes"
            class="w-full rounded-xl border border-sky-300/20 bg-[#09152E]/80 py-2 pr-8 pl-9 text-base text-white placeholder-slate-400 focus:border-[#38BDF8]/60 sm:text-xs"
          />
          {#if searchFilter}
            <button
              type="button"
              onclick={() => {
                searchFilter = '';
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

    {#if !loading && source.length}
      <p class="mt-4 text-xs text-slate-300" aria-live="polite">{filteredReleases.length} of {source.length} episodes</p>
    {/if}
    <!-- Episode Cards Grid -->
    {#if errorMsg && !timeline.past.length && !timeline.next.length}
      <div class="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-rose-400/25 bg-[#121629]/80 p-5 sm:flex-row sm:items-center">
        <div>
          <p class="text-sm font-semibold text-rose-200">Unable to sync Official Episode Releases feed</p>
          <p class="mt-0.5 text-xs text-slate-300/75">{errorMsg}</p>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onclick={() => fetchReleases(true)}
            class="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white uppercase hover:bg-[#38BDF8]"
          >
            Retry Sync
          </button>
        </div>
      </div>
    {:else if loading && releases.length === 0 && upcomingReleases.length === 0}
      <AnimeSkeletonScreen variant="releases" label="Loading official anime episode broadcasts..." />
    {:else if filteredReleases.length === 0}
      <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#081228]/60 px-6 py-10 text-center">
        <p class="text-sm text-slate-300">{searchFilter || selectedPlatform !== 'ALL' ? 'No matches. Try a different title or platform.' : 'No episodes in this section right now.'}</p>
        <button
          type="button"
          onclick={() => {
            selectedDay = '';
            if (!searchFilter && selectedPlatform === 'ALL') activeFilter = timeline.past.length ? 'all' : 'upcoming';
            selectedPlatform = 'ALL';
            searchFilter = '';
          }}
          class="mt-3 text-xs font-bold text-[#38BDF8] uppercase hover:underline"
        >
          Reset Filters
        </button>
      </div>
    {:else}
      <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {#each filteredReleases as item, index (item.id)}
          {@const watched = Boolean(item.anime && item.episodeNumber && progress[item.anime.id]?.watchedEpisodes.includes(item.episodeNumber))}
          {@const shield = $preferences.shield && !watched}
          {@const thumbUrl = ($preferences.hideThumbnails && !watched) || item.isUpcoming
            ? [item.anime?.bannerImage, item.anime?.coverImage, item.thumbnailSource === 'series-art' ? item.episodeThumbnail : null].find(src => src && !imageErrors[item.id + '::' + src])
            : item.isEpisodeStill ? (tmdbStill(item.episodeThumbnail) ?? item.episodeThumbnail) : null}
          {@const imgKey = thumbUrl ? `${item.id}::${thumbUrl}` : item.id}
          {@const isResolving = resolvingId === item.id}
          <article use:trackCard={item.id} style:--delay={(index % 6) * 45 + "ms"}
            class="group flex flex-col overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/94 shadow-[0_14px_36px_rgba(3,10,28,0.6)] transition-colors duration-200 hover:border-cyan-300/45 hover:bg-[#0B1936]/95 md:bg-[#081228]/80 md:backdrop-blur-xl"
          >
            <!-- 16:9 Episode Thumbnail -->
            <button
              type="button"
              onclick={() => void handleOpenItem(item)}
              aria-label={`Open ${item.mainSeriesTitle}`}
              class="relative aspect-video w-full cursor-pointer overflow-hidden bg-[#050C1D] text-left"
            >
              {#if thumbUrl && !imageErrors[imgKey]}
                {#key thumbUrl}
                  <img
                    use:episodeImage={() => (imageErrors[imgKey] = true)}
                    src={thumbUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover transition-[transform,opacity] duration-500 group-hover:scale-105"
                  />
                {/key}
              {:else}
                <div
                  class="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center"
                  style={`background: linear-gradient(145deg, ${item.anime?.coverColor || '#1E3A8A'}, #040814);`}
                >
                  <span class="font-mono text-2xl font-bold text-sky-200">{item.episodeLabel}</span>
                  <span class="line-clamp-1 font-display text-xs font-semibold text-sky-100/80">
                    {item.mainSeriesTitle}
                  </span>
                </div>
              {/if}

              <!-- Subtle top/bottom vignette -->
              <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814]/95 via-[#040814]/20 to-[#040814]/45"></div>

              <!-- Episode Number & Premiere/Finale Badges (Top Left) -->
              {#if item.episodeLabel || item.isPremiere || item.isFinale}
                <div class="absolute top-3 left-3 flex items-center gap-1.5">
                  {#if item.episodeLabel}
                    <span class="rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-xs font-bold tracking-wider text-[#38BDF8] ring-1 ring-sky-300/30 tabular-nums md:bg-[#040814]/85 md:backdrop-blur-md">
                      {item.episodeLabel}{#if item.totalEpisodes && item.totalEpisodes > 0 && item.episodeNumber && item.episodeNumber <= item.totalEpisodes} / {String(item.totalEpisodes).padStart(2, '0')}{/if}
                    </span>
                  {/if}
                  {#if item.isPremiere}
                    <span class="rounded-lg bg-amber-500/20 px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-amber-300 uppercase ring-1 ring-amber-400/35 md:backdrop-blur-md">
                      Premiere
                    </span>
                  {:else if item.isFinale}
                    <span class="rounded-lg bg-emerald-500/20 px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-emerald-300 uppercase ring-1 ring-emerald-400/35 md:backdrop-blur-md">
                      Finale
                    </span>
                  {/if}
                </div>
              {/if}

              <!-- Elapsed / Scheduled Time Badge (Top Right) -->
              {#if item.isUpcoming}
                <span class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#22D3EE] ring-1 ring-cyan-400/35 tabular-nums md:bg-[#040814]/85 md:backdrop-blur-md">
                  <Clock class="h-3 w-3" />
                  {formatCountdownBadge(item.airingAt, nowMs)}
                </span>
              {:else}
                <span class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-[#040814]/92 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30 tabular-nums md:bg-[#040814]/85 md:backdrop-blur-md">
                  <Clock class="h-3 w-3" />
                  {formatRelativeElapsed(item.publishedAt, nowMs)}
                </span>
              {/if}

              <!-- Episode Title Overlay at Bottom of Thumbnail -->
              <div class="absolute inset-x-0 bottom-0 px-3.5 pt-6 pb-3">
                <div class="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-300/85 uppercase">
                  <span>{item.seasonLabel || 'Season 1'}</span>
                  {#if item.partLabel}
                    <span class="text-[#38BDF8]" aria-hidden="true">·</span>
                    <span class="text-[#38BDF8]">{item.partLabel}</span>
                  {/if}
                </div>
                <p class="mt-0.5 line-clamp-1 font-display text-sm font-bold text-white drop-shadow-sm">
                  {#if !shield && item.episodeTitle}
                    {item.episodeTitle}
                  {:else if item.episodeNumber !== null}
                    Episode {String(item.episodeNumber).padStart(2, '0')}
                  {:else}
                    {item.episodeLabel || 'New Episode'}
                  {/if}
                </p>
              </div>
            </button>

            <!-- Structured Series & Broadcast Info -->
            <div class="flex flex-1 flex-col justify-between p-4">
              <div>
                <div class="text-[11px] font-bold tracking-[0.12em] text-slate-400 uppercase">
                  Main Series
                </div>
                <button
                  type="button"
                  onclick={() => void handleOpenItem(item)}
                  class="mt-0.5 flex w-full items-center gap-1.5 text-left font-display text-base font-bold text-white transition-colors hover:text-[#38BDF8]"
                >
                  <span class="line-clamp-1">{item.mainSeriesTitle}</span>
                  {#if isResolving}
                    <Loader2 class="h-3.5 w-3.5 shrink-0 animate-spin text-[#38BDF8]" />
                  {/if}
                </button>

                {#if item.anime?.studios?.[0] || item.format || item.anime?.format || item.duration || item.anime?.averageScore}
                  <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                    {#if item.anime?.studios?.[0]}
                      <span class="font-medium text-sky-200/85">{item.anime.studios[0]}</span>
                    {/if}
                    {#if item.format || item.anime?.format}
                      {#if item.anime?.studios?.[0]}<span aria-hidden="true">·</span>{/if}
                      <span class="font-mono text-slate-300 uppercase">
                        {(item.format || item.anime?.format || 'TV').replace(/_/g, ' ')}
                      </span>
                    {/if}
                    {#if item.duration}
                      <span aria-hidden="true">·</span>
                      <span class="font-mono tabular-nums">{item.duration}m</span>
                    {/if}
                    {#if item.anime?.averageScore}
                      <span aria-hidden="true">·</span>
                      <span class="inline-flex items-center gap-1 font-mono font-semibold text-amber-300 tabular-nums">
                        <Star class="h-3 w-3 fill-amber-300 text-amber-300" />
                        {(item.anime.averageScore / 10).toFixed(1)}
                      </span>
                    {/if}
                  </div>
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

                <!-- Licensed Streaming Platforms -->
                {#if item.streams && item.streams.length > 0}
                  <div class="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    {#each item.streams.slice(0, 4) as platform (platform)}
                      <PlatformLogoBadge {platform} compact={true} />
                    {/each}
                    {#if item.streams.length > 4}
                      <span class="rounded-md border border-slate-400/15 bg-slate-800/70 px-2 py-0.5 text-slate-300">
                        +{item.streams.length - 4}
                      </span>
                    {/if}
                  </div>
                {/if}
              </div>

              <!-- Broadcast Time & Verified MAL ID Footer -->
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
                    class="inline-flex items-center gap-1 rounded-lg bg-sky-400/10 px-2 py-1 font-mono text-[11px] font-semibold text-[#38BDF8] tabular-nums transition-colors hover:bg-[#0EA5E9] hover:text-white"
                  >
                    <span>MAL #{item.anime.id}</span>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                {:else}
                  <button
                    type="button"
                    onclick={() => void handleOpenItem(item)}
                    class="inline-flex items-center gap-1 rounded-lg border border-sky-300/20 bg-[#0A1428] px-2 py-1 font-mono text-[11px] font-semibold text-slate-300 transition-colors hover:border-[#38BDF8]/50 hover:text-white"
                  >
                    <span>{isResolving ? 'Resolving...' : 'View Dossier'}</span>
                  </button>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>


    {/if}
  </div>
</section>

<style>
  .up-next,.history-tools{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;font-size:13px;color:#add4eb}
  .up-next{width:100%;padding:14px 16px;margin-top:12px;background:#0e2542;border:1px solid #34567e;border-radius:16px;text-align:left}
  .up-next span{flex:1;min-width:120px;overflow-wrap:anywhere}
  .history-tools{margin:14px 0}
  .history-tools select{background:#0b1c33;border:1px solid #334f70;border-radius:12px;padding:0 14px;color:white}

  .broadcast{position:relative;isolation:isolate;display:flex;align-items:end;justify-content:space-between;gap:28px;overflow:hidden;border-radius:28px;border:1px solid #81d7ff40;background:radial-gradient(ellipse at 80% 0,#17577d,transparent 66%),#07122a;padding:clamp(22px,4vw,58px);min-height:320px}
  .backdrop,.broadcast::before{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
  .backdrop{display:flex;justify-content:flex-end;align-items:center;z-index:-3}
  .backdrop :global(img){object-fit:cover;object-position:60% 36%;filter:none;flex:none}
  .broadcast::before{content:"";background:linear-gradient(90deg,#030a1afc,#05112780 34%,transparent 66%),linear-gradient(0deg,#030918ad,transparent 68%);z-index:-2}
  h1{font-size:clamp(3rem,7.2vw,6.8rem);font-weight:800;letter-spacing:-.065em;line-height:1.1;margin:10px 0 18px}
  h1 span{color:#54e7ff}
  .next,.refresh{border:1px solid #b9eaff4a;background:#071329da;transition:background .25s,border-color .25s,translate .25s}
  .next{width:min(100%,360px);text-align:left;padding:20px;border-radius:20px;box-shadow:0 16px 40px #0004}
  .next i{width:7px;height:7px;border-radius:50%;background:#60f5e2}
  .refresh{display:flex;align-items:center;gap:8px;border-radius:100px;padding:0 15px;min-height:42px}
  .tabs button,select,input{min-height:44px}
  .tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:22px 0}
  .tabs button{position:relative;display:flex;align-items:center;gap:10px;padding:18px 14px;cursor:pointer;border:1px solid #83bcff26;background:#0a152b;border-radius:17px;font-size:14px;font-weight:650;text-align:left;color:#c3d2e8;transition:border-color .22s,background .22s,translate .22s}
  .tab-icon{color:var(--accent);display:grid;place-items:center;background:color-mix(in srgb,var(--accent) 10%,transparent);border-radius:12px;width:36px;height:36px}
  .tabs strong{font-size:22px;font-variant-numeric:tabular-nums;color:var(--accent);margin-left:auto}
  .tabs button[aria-pressed=true]{color:white;border-color:var(--accent);background:linear-gradient(115deg,color-mix(in srgb,var(--accent) 17%,#081329),#081329);box-shadow:0 6px 25px color-mix(in srgb,var(--accent) 10%,transparent)}
  .tabs button[aria-pressed=true]::after{content:"";position:absolute;bottom:0;left:32%;right:32%;height:2px;background:var(--accent);box-shadow:0 -2px 12px var(--accent)}
  .tools{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;border-bottom:1px solid #83bcff24;padding-bottom:18px}
  .tools select{max-width:100%}
  @media(hover:hover){.tabs button:hover{border-color:var(--accent);translate:0 -2px}}
  @media(max-width:1050px){.tabs{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:560px){
    .tabs{gap:9px;margin:16px 0}
    .tabs button{display:grid;grid-template-columns:1fr auto;padding:11px;gap:6px;font-size:13px}
    .tab-icon{width:29px;height:29px}
    .tabs strong{grid-column:2;grid-row:1;font-size:19px}
    .tabs button span:nth-child(2){grid-column:1/-1}
    .tools>div:last-child,.tools select{width:100%}
  }
  article{content-visibility:auto;contain-intrinsic-size:auto 450px;transition:translate .32s,border-color .32s,box-shadow .32s}
  @media(hover:hover){
    .next:hover,.refresh:hover,article:hover{translate:0 -4px;border-color:#69e7ff99;box-shadow:0 12px 36px #0077ee20}
  }
  @media(max-width:760px){
    .broadcast{flex-direction:column;align-items:start;min-height:380px;border-radius:20px}
    .next{width:100%;padding:16px}
  }
  @media(prefers-reduced-motion:no-preference){
    .next,article{animation:arrive .48s cubic-bezier(.2,.75,.25,1) var(--delay,0ms) backwards}
    .next i{animation:beacon 2.4s ease-out infinite}
  }
  @keyframes arrive{from{opacity:0;transform:translateY(16px)}}
  @keyframes beacon{from{box-shadow:0 0 0 0 #5dffe8aa}to{box-shadow:0 0 0 9px transparent}}
  @media(max-width:760px){
    .broadcast{padding:clamp(14px,4vw,22px);min-height:0;gap:20px}
    .broadcast>*{min-width:0;max-width:100%}
    .broadcast h1{font-size:clamp(2.1rem,10vw,3.2rem)}
    .next{padding:13px;overflow-wrap:anywhere}
    .tools>*{min-width:0;max-width:100%}
    .tabs{gap:8px}
    .tabs button{min-width:0;overflow-wrap:anywhere}
  }
</style>
