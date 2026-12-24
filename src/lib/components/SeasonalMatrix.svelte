<script lang="ts">
  import { calendarDays, broadcastStatus, airingProgress } from '../shared/calendarDays';
  import ScrollRail from './ScrollRail.svelte';
  import {
    AlertTriangle,
    CalendarDays,
    Clock,
    ExternalLink,
    Film,
    LayoutGrid,
    List,
    Loader2,
    Play,
    Radio,
    RefreshCw,
    Search,
    Sparkles,
    Tv,
    X,
  } from 'lucide-svelte';
  import { fade } from 'svelte/transition';
  import { reveal } from '../actions/reveal';
  import PlatformLogoBadge from './PlatformLogoBadge.svelte';
  import { watchImg } from '../utils/imgAction';
  import {
    formatRelativeElapsed,

    getBrowserTimeZone,
    getBrowserTimeZoneInfo,
  } from '../utils/localTime';
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import CountdownClock from './CountdownClock.svelte';
  import type { AnimeScheduleCalendarItem, CalendarAirType } from '../../types/anilist';

  interface Props {
    items: AnimeScheduleCalendarItem[];
    loading: boolean;
    error: string | null;
    airType: CalendarAirType;
    updatedAt: string | null;
    resolvingId: string | null;
    onChangeAirType: (airType: CalendarAirType) => void;
    onRefresh: () => void;
    onSelectEntry: (entry: AnimeScheduleCalendarItem) => void;
  }

  let {
    items: feed,
    loading,
    error,
    airType,
    updatedAt,
    resolvingId,
    onChangeAirType,
    onRefresh,
    onSelectEntry,
  }: Props = $props();

  const tzInfo = getBrowserTimeZoneInfo();
  const timeZone = getBrowserTimeZone();
  import {preferences} from '../preferences';
  const locale = $derived($preferences.lang);

  const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  function getLocalDayKey(unixSec: number) {
    return dateFormatter.format(unixSec * 1000);
  }

  let selectedDayKey = $state<string>(getLocalDayKey(Math.floor(Date.now() / 1000)));
  let searchQuery = $state('');
  let streamFilter = $state<string>('all');
  let viewMode = $state<'grouped' | 'timeline'>('grouped');
  let imageErrors = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});
  let nowMs = $state(Date.now());

  const statuses = ['All', 'Upcoming', 'Aired', 'Delayed'] as const;
  let status = $state<(typeof statuses)[number]>('All');
  let dayStart = $derived(new Date(nowMs).setHours(0,0,0,0));
  let days = $derived(calendarDays(dayStart));
  let items = $derived.by(() => {
    const keys = new Set(days.map(getLocalDayKey));
    const seen = new Set<string>();
    return feed.filter(item => {
      const key = String(item.id);
      if (!Number.isFinite(item.airingAt) || !keys.has(getLocalDayKey(item.airingAt)) || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a,b) => a.airingAt - b.airingAt);
  });

  $effect(() => {
    let lastSync = Date.now();
    const tick = () => {
      if (document.hidden) return;
      const previous = todayKey;
      nowMs = Date.now();
      const changed = previous !== todayKey;
      if (changed && selectedDayKey !== 'all' && !days.some(day => getLocalDayKey(day) === selectedDayKey)) selectedDayKey = todayKey;
      if (!loading && navigator.onLine && (changed || nowMs - lastSync >= 600000)) {
        lastSync = nowMs;
        onRefresh();
      }
    };
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange',tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange',tick);
    };
  });

  function formatDayShortLabel(unixSec: number): { weekday: string; dayNum: string; full: string } {
    const d = new Date(unixSec * 1000);
    const weekday = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short' }).format(d);
    const dayNum = new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric' }).format(d);
    const full = new Intl.DateTimeFormat(locale, {
      timeZone,
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }).format(d);
    return { weekday, dayNum, full };
  }

  function formatTimeOnly(unixSec: number): string {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(unixSec * 1000));
  }

  function formatCompactCountdown(targetSec: number, currentMs: number): string {
    const diffSec = Math.floor(targetSec - currentMs / 1000);
    if (diffSec <= 0) {
      const agoMin = Math.floor(Math.abs(diffSec) / 60);
      if (agoMin < 60) return `Aired ${agoMin}m ago`;
      const agoHr = Math.floor(agoMin / 60);
      return `Aired ${agoHr}h ago`;
    }
    const days = Math.floor(diffSec / 86400);
    const hours = Math.floor((diffSec % 86400) / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    if (days > 0) return `in ${days}d ${hours}h`;
    if (hours > 0) return `in ${hours}h ${mins}m`;
    return `in ${Math.max(1, mins)}m`;
  }

  const STREAM_META: Record<string, { label: string; badgeClass: string }> = {
    crunchyroll: {
      label: 'Crunchyroll',
      badgeClass: 'border-orange-400/30 bg-orange-500/15 text-orange-200',
    },
    netflix: {
      label: 'Netflix',
      badgeClass: 'border-rose-400/30 bg-rose-500/15 text-rose-200',
    },
    hidive: {
      label: 'HIDIVE',
      badgeClass: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
    },
    amazon: {
      label: 'Prime Video',
      badgeClass: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-200',
    },
    youtube: {
      label: 'YouTube',
      badgeClass: 'border-red-400/30 bg-red-500/15 text-red-200',
    },
    bilibili: {
      label: 'Bilibili',
      badgeClass: 'border-indigo-400/30 bg-indigo-500/15 text-indigo-200',
    },
    hulu: {
      label: 'Hulu',
      badgeClass: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200',
    },
    disney: {
      label: 'Disney+',
      badgeClass: 'border-blue-400/30 bg-blue-500/15 text-blue-200',
    },
  };

  function getStreamInfo(platform: string) {
    const key = platform.toLowerCase();
    return (
      STREAM_META[key] ?? {
        label: platform.charAt(0).toUpperCase() + platform.slice(1),
        badgeClass: 'border-sky-300/20 bg-sky-400/10 text-slate-200',
      }
    );
  }

  let todayKey = $derived(getLocalDayKey(Math.floor(nowMs / 1000)));

  let dayTabs = $derived.by(() => {
    const tabs: Array<{
      key: string;
      weekday: string;
      dayNum: string;
      full: string;
      isToday: boolean;
      count: number;
    }> = [];

    const countByDay = new Map<string, number>();
    for (const item of matches) {
      const k = getLocalDayKey(item.airingAt);
      countByDay.set(k, (countByDay.get(k) ?? 0) + 1);
    }

    for (let offset = 0; offset < 7; offset++) {
      const unix = days[offset];
      const key = getLocalDayKey(unix);
      const labels = formatDayShortLabel(unix);
      tabs.push({
        key,
        weekday: offset === 0 ? 'Today' : labels.weekday,
        dayNum: labels.dayNum,
        full: labels.full,
        isToday: offset === 0,
        count: countByDay.get(key) ?? 0,
      });
    }
    return tabs;
  });

  let availableStreams = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const s of item.streams) {
        const key = s.toLowerCase();
        if (key === 'apple') continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => key);
  });

  let nextUpcoming = $derived.by(() => {
    const nowSec = Math.floor(nowMs / 1000);
    return items.find((it) => it.airingAt > nowSec && !it.isDelayed) ?? null;
  });

  let stats = $derived.by(() => {
    const nowSec = Math.floor(nowMs / 1000);
    let todayCount = 0;
    let upcomingCount = 0;
    let airedCount = 0;
    for (const it of items) {
      if (getLocalDayKey(it.airingAt) === todayKey) todayCount++;
      if (it.isDelayed) continue;
      if (it.airingAt > nowSec) upcomingCount++;
      else airedCount++;
    }
    return { total: items.length, todayCount, upcomingCount, airedCount };
  });

  let matches = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (status !== 'All' && broadcastStatus(item, nowMs) !== status) {
        return false;
      }
      if (
        streamFilter !== 'all' &&
        !item.streams.some((s) => s.toLowerCase() === streamFilter)
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.romajiTitle} ${item.nativeTitle ?? ''} ${item.studios.join(' ')} ${item.genres.join(' ')} ${item.streams.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  let filteredItems = $derived(selectedDayKey === 'all' ? matches : matches.filter(item => getLocalDayKey(item.airingAt) === selectedDayKey));

  let groupedByDay = $derived.by(() => {
    const groups = new Map<
      string,
      { key: string; label: string; isToday: boolean; items: AnimeScheduleCalendarItem[] }
    >();

    for (const item of filteredItems) {
      const k = getLocalDayKey(item.airingAt);
      let g = groups.get(k);
      if (!g) {
        const labels = formatDayShortLabel(item.airingAt);
        const isToday = k === todayKey;
        g = {
          key: k,
          label: isToday ? `Today · ${labels.full}` : labels.full,
          isToday,
          items: [],
        };
        groups.set(k, g);
      }
      g.items.push(item);
    }

    return [...groups.values()];
  });
</script>

{#snippet airingBar(entry: {airingAt:number; isDelayed?:boolean | null})}
  {@const pct = airingProgress(entry, nowMs)}
  {#if pct !== null}
    <div class="air-meter">
      <div class="air-caption">
        <span>{pct === 100 ? 'Aired' : entry.airingAt * 1000 - nowMs > 86400000 ? 'Starts 24h before airing' : 'Final 24h'}</span>
        <span>{Math.floor(pct * 10) / 10}%</span>
      </div>
      <div class="air-track" role="progressbar" aria-label="Final 24 hours before airing" aria-valuenow={pct}>
        <div class="air-fill" style:width={pct + '%'}></div>
      </div>
    </div>
  {/if}
{/snippet}

<section id="calendar" use:reveal class="relative py-8 sm:py-10 lg:py-14">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <!-- Top Header + Live Next Broadcast Spotlight -->
    <div class="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12 lg:items-stretch">
      <!-- Left Title & Stats -->
      <div class="calendar-hero flex flex-col justify-between rounded-3xl border border-sky-300/15 bg-[#081228]/94 p-4 shadow-[0_18px_46px_rgba(2,8,24,0.65)] md:bg-[#081228]/80 md:backdrop-blur-2xl sm:p-6 lg:col-span-7 lg:p-7">
        <div>
          <div class="flex flex-wrap items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
            <span class="inline-flex items-center gap-1.5">
              <CalendarDays class="h-3.5 w-3.5" />
              Broadcast schedule
            </span>
            <span aria-hidden="true">·</span>
            <span>{tzInfo.cityLabel} ({tzInfo.shortName})</span>
            {#if updatedAt}
              <span aria-hidden="true">·</span>
              <span class="font-mono text-[11px] text-slate-400 normal-case">
                Synced {formatRelativeElapsed(Date.parse(updatedAt), nowMs)}
              </span>
            {/if}
          </div>

          <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Airing <span class="text-cyan-300">Calendar</span>
          </h1>
          <p class="mt-1.5 max-w-xl text-sm leading-relaxed text-slate-300/75">
            Weekly Japanese simulcast timetable powered by AnimeSchedule — track sub, raw, and dub broadcast slots in your exact local clock with streaming platform coverage.
          </p>
        </div>

        <!-- Quick Weekly Stats + Track Switcher -->
        <div class="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-sky-300/12 pt-5">
          <div class="flex flex-wrap items-center gap-3">
            <div class="rounded-xl border border-sky-300/15 bg-[#050C1D]/85 px-3.5 py-2">
              <div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                This Week
              </div>
              <div class="mt-0.5 font-mono text-base font-bold text-white tabular-nums">
                {stats.total} <span class="text-xs font-normal text-slate-400">shows</span>
              </div>
            </div>
            <div class="rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3.5 py-2">
              <div class="text-[10px] font-semibold tracking-wider text-[#38BDF8] uppercase">
                Today
              </div>
              <div class="mt-0.5 font-mono text-base font-bold text-white tabular-nums">
                {stats.todayCount} <span class="text-xs font-normal text-cyan-200/75">airing</span>
              </div>
            </div>
            <div class="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3.5 py-2">
              <div class="text-[10px] font-semibold tracking-wider text-emerald-300 uppercase">
                Upcoming
              </div>
              <div class="mt-0.5 font-mono text-base font-bold text-white tabular-nums">
                {stats.upcomingCount}
              </div>
            </div>
          </div>

          <!-- Air Track Switcher (Sub / Raw / Dub) -->
          <div class="inline-flex items-center gap-1 rounded-xl border border-sky-300/20 bg-[#050C1D]/90 p-1">
            {#each [
              { id: 'sub', label: 'Sub' },
              { id: 'raw', label: 'JP Raw' },
              { id: 'dub', label: 'Dub' },
            ] as track (track.id)}
              <button
                type="button"
                onclick={() => {
                  streamFilter = 'all';
                  onChangeAirType(track.id as CalendarAirType);
                }}
                class="rounded-lg px-3.5 py-1.5 text-xs font-bold tracking-wide uppercase transition-all {airType ===
                track.id
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_4px_14px_rgba(14,165,233,0.35)]'
                  : 'text-slate-300/75 hover:text-white'}"
              >
                {track.label}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <!-- Right: Next Broadcast Live Countdown Spotlight -->
      <div class="relative overflow-hidden rounded-3xl border border-cyan-300/25 bg-gradient-to-br from-[#0A1838]/95 via-[#071128]/95 to-[#040814] p-4 shadow-[0_18px_46px_rgba(2,8,24,0.75)] md:backdrop-blur-2xl sm:p-6 lg:col-span-5">
        {#if nextUpcoming}
          {#if nextUpcoming.dominantColor}
            <div
              aria-hidden="true"
              class="pointer-events-none absolute -top-20 -right-20 h-56 w-56 rounded-full opacity-20 blur-3xl"
              style={`background: ${nextUpcoming.dominantColor};`}
            ></div>
          {/if}

          <div class="relative flex h-full flex-col justify-between gap-4">
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-emerald-300 uppercase">
                <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-400"></span>
                Next Broadcast
              </span>
              <span class="font-mono text-xs font-semibold text-slate-300 tabular-nums">
                {formatDayShortLabel(nextUpcoming.airingAt).weekday} · {formatTimeOnly(nextUpcoming.airingAt)}
              </span>
            </div>

            <div class="flex items-center gap-4">
              <button
                type="button"
                onclick={() => onSelectEntry(nextUpcoming)}
                class="h-28 w-20 shrink-0 overflow-hidden rounded-2xl border border-sky-300/20 bg-[#040814] shadow-lg transition-transform duration-200 hover:scale-105"
              >
                {#if nextUpcoming.coverImage && !imageErrors[nextUpcoming.coverImage]}
                  {@const spotImg = nextUpcoming.coverImage}
                  <img
                    use:watchImg={{
                      src: spotImg,
                      onLoad: () => (imageLoaded[spotImg] = true),
                      onError: () => (imageErrors[spotImg] = true),
                    }}
                    src={spotImg}
                    alt={nextUpcoming.title}
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover transition-opacity duration-200 {imageLoaded[spotImg] ? 'opacity-100' : 'opacity-0'}"
                  />
                {:else}
                  <div class="flex h-full w-full items-center justify-center bg-slate-900">
                    <Film class="h-6 w-6 text-sky-300/60" />
                  </div>
                {/if}
              </button>

              <div class="min-w-0 flex-1">
                <div class="font-mono text-xs font-bold text-[#38BDF8] tabular-nums">
                  EP {nextUpcoming.episode}{nextUpcoming.totalEpisodes
                    ? ` / ${nextUpcoming.totalEpisodes}`
                    : ''}
                </div>
                <button
                  type="button"
                  onclick={() => onSelectEntry(nextUpcoming)}
                  class="mt-1 line-clamp-2 text-left font-display text-lg font-bold leading-snug text-white transition-colors hover:text-[#38BDF8]"
                >
                  {nextUpcoming.title}
                </button>
                <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-300/75">
                  {#if nextUpcoming.studios[0]}
                    <span>{nextUpcoming.studios[0]}</span>
                  {/if}
                  {#if nextUpcoming.averageScore}
                    <span class="font-semibold text-[#38BDF8]">
                      ★ {(nextUpcoming.averageScore / 20).toFixed(1)}
                    </span>
                  {/if}
                  {#if nextUpcoming.lengthMin}
                    <span>· {nextUpcoming.lengthMin}m</span>
                  {/if}
                </div>
              </div>
            </div>

            <div class="flex justify-center sm:justify-start">
              <CountdownClock targetUnixSec={nextUpcoming.airingAt} {nowMs} size="md" />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-sky-300/12 pt-3.5">
              <div class="flex flex-wrap items-center gap-1.5">
                {#each nextUpcoming.streams.slice(0, 3) as stream (stream)}
                  {@const info = getStreamInfo(stream)}
                  <PlatformLogoBadge platform={stream} label={info.label} compact={true} />
                {/each}
              </div>

              <button
                type="button"
                onclick={() => onSelectEntry(nextUpcoming)}
                disabled={resolvingId === nextUpcoming.id}
                class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_6px_18px_rgba(14,165,233,0.35)] transition-all hover:brightness-110 disabled:opacity-60"
              >
                {#if resolvingId === nextUpcoming.id}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  <span>Opening...</span>
                {:else}
                  <Play class="h-3.5 w-3.5 fill-white" />
                  <span>Open Series</span>
                {/if}
              </button>
            </div>
          </div>
        {:else if loading}
          <AnimeSkeletonScreen
            variant="calendar-spotlight"
            label="Loading next broadcast spotlight..."
          />
        {:else}
          <div class="flex h-full flex-col items-center justify-center py-6 text-center">
            <Radio class="h-8 w-8 text-[#38BDF8]/70" />
            <p class="mt-2 text-sm font-semibold text-white">No upcoming slots found</p>
            <p class="mt-1 text-xs text-slate-400">Try switching between Sub, JP Raw, or Dub tracks.</p>
          </div>
        {/if}
      </div>
    </div>

    <div class="calendar-controls">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="font-display text-lg font-bold">{dayTabs[0].full} <span class="text-sky-300">–</span> {dayTabs[6].full}</h2>
        <div class="states" role="group" aria-label="Broadcast status">
          {#each statuses as value}
            <button type="button" aria-pressed={status === value} onclick={() => status = value}>{value}</button>
          {/each}
        </div>
      </div>
      <ScrollRail label="calendar">
        <div class="dates no-scrollbar overflow-x-auto" role="group" aria-label="Broadcast day">
          <button type="button" aria-pressed={selectedDayKey === 'all'} onclick={() => selectedDayKey = 'all'}>
            All week <CalendarDays size={25}/><small>{matches.length} slots</small>
          </button>
          {#each dayTabs as day (day.key)}
            <button type="button" title={day.full} aria-label={day.full + ', ' + day.count + ' broadcasts'}
              aria-pressed={selectedDayKey === day.key} onclick={() => selectedDayKey = day.key}>
              {day.weekday}<strong>{day.dayNum}</strong><small>{day.count} {day.count === 1 ? 'slot' : 'slots'}</small>
            </button>
          {/each}
        </div>
      </ScrollRail>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-sm text-slate-300" aria-live="polite">
          <b class="text-cyan-200">{filteredItems.length}</b> broadcasts · {selectedDayKey === 'all' ? 'All week' : dayTabs.find(day => day.key === selectedDayKey)?.full}
        </p>
      <!-- Search, Stream Filter, View Mode & Refresh -->
      <div class="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <div class="relative w-full sm:w-56 sm:flex-none">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
          <input
            type="text"
            bind:value={searchQuery}
            placeholder="Filter anime, studio, genre..."
            aria-label="Filter calendar anime"
            class="w-full rounded-xl border border-sky-300/20 bg-[#050C1D]/90 py-2 pr-8 pl-8 text-base text-white placeholder-slate-400 focus:border-[#38BDF8]/60 sm:text-xs"
          />
          {#if searchQuery}
            <button
              type="button"
              onclick={() => (searchQuery = '')}
              aria-label="Clear calendar search"
              class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>

        <select
          bind:value={streamFilter}
          aria-label="Filter by streaming platform"
          class="min-w-0 flex-1 rounded-xl border border-sky-300/20 bg-[#050C1D]/90 px-3 py-2 text-base font-semibold text-slate-200 focus:border-[#38BDF8]/60 sm:flex-initial sm:text-xs"
        >
          <option value="all">All Platforms</option>
          {#each availableStreams as st (st)}
            <option value={st}>{getStreamInfo(st).label}</option>
          {/each}
        </select>

        <div class="inline-flex items-center rounded-xl border border-sky-300/20 bg-[#050C1D]/90 p-0.5">
          <button
            type="button"
            onclick={() => (viewMode = 'grouped')}
            title="Grouped by day"
            aria-label="Grouped by day view"
            class="rounded-lg p-1.5 transition-colors {viewMode === 'grouped'
              ? 'bg-[#2563EB] text-white'
              : 'text-slate-400 hover:text-white'}"
          >
            <LayoutGrid class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onclick={() => (viewMode = 'timeline')}
            title="Chronological timeline"
            aria-label="Chronological timeline view"
            class="rounded-lg p-1.5 transition-colors {viewMode === 'timeline'
              ? 'bg-[#2563EB] text-white'
              : 'text-slate-400 hover:text-white'}"
          >
            <List class="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onclick={onRefresh}
          disabled={loading}
          aria-label="Refresh AnimeSchedule calendar"
          class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0B1936] px-3.5 py-2 text-xs font-bold text-[#38BDF8] transition-colors hover:border-[#38BDF8]/50 hover:text-white disabled:opacity-50"
        >
          <RefreshCw class="h-3.5 w-3.5 {loading ? 'animate-spin' : ''}" />
          <span class="hidden sm:inline">Sync</span>
        </button>
      </div>
    </div>

    </div>
    {#if error && items.length}
      <p class="mt-3 text-sm text-amber-200" role="status">Sync failed. Showing the last saved schedule.</p>
    {/if}
    <!-- Error State -->
    {#if error && items.length === 0}
      <div class="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-rose-400/25 bg-[#121629]/80 p-5 sm:flex-row sm:items-center">
        <div>
          <p class="text-sm font-semibold text-rose-200">Unable to sync AnimeSchedule Calendar</p>
          <p class="mt-0.5 text-xs text-slate-300/75">{error}</p>
        </div>
        <button
          type="button"
          onclick={onRefresh}
          class="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white uppercase hover:bg-[#38BDF8]"
        >
          Retry Sync
        </button>
      </div>
    {:else if loading && items.length === 0}
      <AnimeSkeletonScreen variant="calendar-grid" label="Loading weekly simulcast calendar..." />
    {:else if filteredItems.length === 0}
      <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#081228]/60 px-6 py-12 text-center">
        <Tv class="mx-auto h-8 w-8 text-sky-300/50" />
        <p class="mt-2.5 text-sm font-semibold text-slate-200">
          No scheduled broadcasts match your current filters.
        </p>
        <button
          type="button"
          onclick={() => {
            status = 'All';
            selectedDayKey = 'all';
            searchQuery = '';
            streamFilter = 'all';
          }}
          class="mt-3 text-xs font-bold text-[#38BDF8] uppercase hover:underline"
        >
          Reset Calendar Filters
        </button>
      </div>
    {:else if viewMode === 'grouped'}
      {#key `${airType}-${selectedDayKey}-${streamFilter}`}
        <div in:fade={{ duration: 140 }} class="mt-7 space-y-8">
          {#each groupedByDay as group (group.key)}
            <div>
              <div class="mb-3.5 flex items-center justify-between border-b border-sky-300/12 pb-2.5">
                <div class="flex items-center gap-2.5">
                  {#if group.isToday}
                    <span class="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399]"></span>
                  {:else}
                    <span class="h-2 w-2 rounded-full bg-[#38BDF8]/70"></span>
                  {/if}
                  <h2 class="font-display text-lg font-bold text-white sm:text-xl">
                    {group.label}
                  </h2>
                </div>
                <span class="rounded-lg border border-sky-300/15 bg-[#09152E] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#38BDF8] tabular-nums">
                  {group.items.length} {group.items.length === 1 ? 'Episode' : 'Episodes'}
                </span>
              </div>

              <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {#each group.items as entry (entry.id)}
                  {@const aired = !entry.isDelayed && entry.airingAt * 1000 <= nowMs}
                  {@const airingSoon = !entry.isDelayed && !aired && entry.airingAt * 1000 - nowMs <= 2 * 3600 * 1000}
                  <article
                    class="group relative flex gap-3 overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/94 p-3 shadow-[0_12px_30px_rgba(3,10,28,0.55)] md:bg-[#081228]/85 md:backdrop-blur-xl transition-colors duration-150 md:hover:-translate-y-0.5 hover:border-cyan-300/45 hover:bg-[#0B1936]/95 sm:gap-4 sm:p-3.5"
                  >
                    <!-- Poster -->
                    <button
                      type="button"
                      onclick={() => onSelectEntry(entry)}
                      class="relative h-32 w-20 shrink-0 overflow-hidden rounded-xl border border-sky-300/15 bg-[#040814] sm:h-36 sm:w-24"
                    >
                      {#if entry.coverImage && !imageErrors[entry.coverImage]}
                        {@const cardImg = entry.coverImage}
                        {#if !imageLoaded[cardImg]}
                          <div class="exe-shimmer absolute inset-0"></div>
                        {/if}
                        <img
                          use:watchImg={{
                            src: cardImg,
                            onLoad: () => (imageLoaded[cardImg] = true),
                            onError: () => (imageErrors[cardImg] = true),
                          }}
                          src={cardImg}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          class="h-full w-full object-cover transition-[transform,opacity] duration-300 group-hover:scale-105 {imageLoaded[cardImg] ? 'opacity-100' : 'opacity-0'}"
                        />
                      {:else}
                        <div class="flex h-full w-full items-center justify-center bg-slate-900">
                          <Film class="h-6 w-6 text-sky-300/50" />
                        </div>
                      {/if}
                      <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#040814]/95 to-transparent px-2 pt-4 pb-1.5 text-left">
                        <span class="font-mono text-[11px] font-bold text-[#38BDF8] tabular-nums">
                          EP {entry.episode}{entry.totalEpisodes ? `/${entry.totalEpisodes}` : ''}
                        </span>
                      </div>
                    </button>

                    <!-- Details -->
                    <div class="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <div class="flex items-center justify-between gap-2">
                          <span class="inline-flex items-center gap-1 font-mono text-xs font-bold text-white tabular-nums">
                            <Clock class="h-3 w-3 text-[#38BDF8]" />
                            {formatTimeOnly(entry.airingAt)}
                          </span>

                          {#if entry.isDelayed}
                            <span class="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                              <AlertTriangle class="h-2.5 w-2.5" />
                              Delayed
                            </span>
                          {:else if airingSoon}
                            <span class="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300 tabular-nums">
                              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                              {formatCompactCountdown(entry.airingAt, nowMs)}
                            </span>
                          {:else if aired}
                            <span class="rounded-md border border-sky-300/20 bg-sky-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-200 tabular-nums">
                              {formatCompactCountdown(entry.airingAt, nowMs)}
                            </span>
                          {:else}
                            <span class="font-mono text-[10px] font-semibold text-slate-400 tabular-nums">
                              {formatCompactCountdown(entry.airingAt, nowMs)}
                            </span>
                          {/if}
                        </div>

                        <button
                          type="button"
                          onclick={() => onSelectEntry(entry)}
                          class="mt-1.5 line-clamp-2 text-left font-display text-base font-bold leading-snug text-white transition-colors hover:text-[#38BDF8]"
                        >
                          {entry.title}
                        </button>

                        <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300/70">
                          <span class="font-medium text-slate-200">{entry.format}</span>
                          {#if entry.studios[0]}
                            <span aria-hidden="true">·</span>
                            <span class="truncate">{entry.studios[0]}</span>
                          {/if}
                          {#if entry.averageScore}
                            <span aria-hidden="true">·</span>
                            <span class="font-semibold text-[#38BDF8]">
                              ★ {(entry.averageScore / 20).toFixed(1)}
                            </span>
                          {/if}
                        </div>

                        {@render airingBar(entry)}
                      </div>

                      <!-- Footer: Platforms + Actions -->
                      <div class="mt-2.5 flex items-center justify-between gap-2 pt-1">
                        <div class="flex flex-wrap items-center gap-1">
                          {#each entry.streams.filter((s) => s !== 'apple').slice(0, 2) as stream (stream)}
                            {@const info = getStreamInfo(stream)}
                            <PlatformLogoBadge platform={stream} label={info.label} compact={true} />
                          {/each}
                          {#if entry.streams.filter((s) => s !== 'apple').length > 2}
                            <span class="font-mono text-[10px] text-slate-400">
                              +{entry.streams.filter((s) => s !== 'apple').length - 2}
                            </span>
                          {/if}
                        </div>

                        <div class="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`https://animeschedule.net/anime/${entry.route}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View on AnimeSchedule.net"
                            class="rounded-lg border border-sky-300/15 bg-[#050C1D]/80 p-1.5 text-slate-400 transition-colors hover:border-[#38BDF8]/40 hover:text-[#38BDF8]"
                          >
                            <ExternalLink class="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onclick={() => onSelectEntry(entry)}
                            disabled={resolvingId === entry.id}
                            aria-label={`Open ${entry.title}`}
                            class="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_4px_12px_rgba(14,165,233,0.3)] transition-transform hover:scale-105 disabled:opacity-60"
                          >
                            {#if resolvingId === entry.id}
                              <Loader2 class="h-3.5 w-3.5 animate-spin" />
                            {:else}
                              <Play class="h-3.5 w-3.5 fill-white" />
                            {/if}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      {/key}
    {:else}
      <!-- Chronological Timeline List -->
      {#key `${airType}-${selectedDayKey}-${streamFilter}-list`}
        <div in:fade={{ duration: 140 }} class="mt-6 space-y-3">
          {#each filteredItems as entry (entry.id)}
            {@const aired = !entry.isDelayed && entry.airingAt * 1000 <= nowMs}
            {@const labels = formatDayShortLabel(entry.airingAt)}
            <div class="group flex flex-col justify-between gap-3 rounded-2xl border border-sky-300/15 bg-[#081228]/94 p-3.5 md:bg-[#081228]/85 md:backdrop-blur-xl transition-colors hover:border-cyan-300/45 sm:flex-row sm:items-center sm:gap-4 sm:p-4">
              <div class="flex items-center gap-3 min-w-0 sm:gap-4">
                <div class="w-16 shrink-0 text-left sm:w-24 sm:text-center">
                  <div class="font-mono text-xs font-bold text-[#38BDF8] tabular-nums">
                    {formatTimeOnly(entry.airingAt)}
                  </div>
                  <div class="text-[11px] font-medium text-slate-400">
                    {labels.weekday} {labels.dayNum}
                  </div>
                </div>

                <button
                  type="button"
                  onclick={() => onSelectEntry(entry)}
                  class="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-[#040814]"
                >
                  {#if entry.coverImage && !imageErrors[entry.coverImage]}
                    {@const tlImg = entry.coverImage}
                    <img
                      use:watchImg={{
                        src: tlImg,
                        onLoad: () => (imageLoaded[tlImg] = true),
                        onError: () => (imageErrors[tlImg] = true),
                      }}
                      src={tlImg}
                      alt={entry.title}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-full w-full object-cover transition-opacity duration-200 {imageLoaded[tlImg] ? 'opacity-100' : 'opacity-0'}"
                    />
                  {:else}
                    <div class="flex h-full w-full items-center justify-center bg-slate-900">
                      <Film class="h-4 w-4 text-sky-300/50" />
                    </div>
                  {/if}
                </button>

                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="rounded bg-sky-400/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#38BDF8] tabular-nums">
                      EP {entry.episode}{entry.totalEpisodes ? `/${entry.totalEpisodes}` : ''}
                    </span>
                    <span class="font-mono text-[11px] text-slate-400 tabular-nums">
                      {aired ? 'Aired' : formatCompactCountdown(entry.airingAt, nowMs)}
                    </span>
                    {#if entry.isDelayed}
                      <span class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                        Delayed
                      </span>
                    {/if}
                  </div>
                  <button
                    type="button"
                    onclick={() => onSelectEntry(entry)}
                    class="mt-1 block truncate text-left font-display text-base font-bold text-white transition-colors hover:text-[#38BDF8]"
                  >
                    {entry.title}
                  </button>
                  <div class="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{entry.format}</span>
                    {#if entry.studios[0]}
                      <span>· {entry.studios[0]}</span>
                    {/if}
                    {#if entry.genres.length > 0}
                      <span class="hidden md:inline">· {entry.genres.slice(0, 2).join(', ')}</span>
                    {/if}
                  </div>
                  {@render airingBar(entry)}
                </div>
              </div>

              <div class="flex items-center justify-between gap-3 sm:justify-end shrink-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  {#each entry.streams.filter((s) => s !== 'apple').slice(0, 3) as stream (stream)}
                    {@const info = getStreamInfo(stream)}
                    <PlatformLogoBadge platform={stream} label={info.label} compact={true} />
                  {/each}
                </div>

                <button
                  type="button"
                  onclick={() => onSelectEntry(entry)}
                  disabled={resolvingId === entry.id}
                  class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-3.5 py-2 text-xs font-bold text-white shadow-[0_4px_12px_rgba(14,165,233,0.3)] hover:brightness-110 disabled:opacity-60"
                >
                  {#if resolvingId === entry.id}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else}
                    <Sparkles class="h-3.5 w-3.5" />
                  {/if}
                  <span>Dossier</span>
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/key}
    {/if}
  </div>
</section>

<style>
  .air-meter{margin-top:8px;width:100%}
  .air-caption{display:flex;justify-content:space-between;gap:6px;color:#9edaff;font-size:11px;font-variant-numeric:tabular-nums}
  .air-track{margin-top:4px;height:6px;border-radius:9px;background:#203859;overflow:hidden}
  .air-fill{height:100%;border-radius:inherit;background:linear-gradient(90deg,#2563eb,#38bdf8 80%,#67e8f9)}
  @media(prefers-reduced-motion:no-preference){.air-fill{transition:width .4s ease-out}}
  .calendar-hero{background:radial-gradient(ellipse at top right,#12496c,transparent 66%),linear-gradient(125deg,#0b1934,#060f21)}
  .calendar-controls{margin-top:24px;padding:clamp(12px,2vw,24px);display:grid;grid-template-columns:minmax(0,1fr);gap:18px;background:#09162be6;border:1px solid #7dd3fc30;border-radius:24px}
  .states,.dates{display:flex;gap:7px}
  .states{flex-wrap:wrap}
  .dates{scroll-snap-type:x proximity;padding:3px 0 6px}
  .dates button,.states button{font-size:12px;font-weight:650;color:#bacde7;border:1px solid #8bc9ff28;background:#051125;border-radius:14px;cursor:pointer;transition:background .25s,border-color .25s,translate .25s}
  .states button{padding:10px 12px}
  .dates button{flex:1 0 85px;display:grid;justify-items:center;align-items:center;gap:5px;padding:12px 4px;scroll-snap-align:start}
  .dates strong{font:700 26px/1.1 var(--font-display)}
  .dates small{font-size:11px;color:#91cef4}
  .calendar-controls button[aria-pressed=true]{background:linear-gradient(145deg,#154bb2,#086788);color:white;border-color:#5be7ff}
  .dates button[aria-pressed=true] small{color:white}
  @media(hover:hover){.dates button:hover,.states button:hover{translate:0 -2px;border-color:#72dfff}}
  @media(max-width:540px){.states{gap:4px}.states button{padding:10px 7px;font-size:11px}.dates button{flex-basis:76px}}
  @media(max-width:540px){
    .states{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:100%}
    .states button{min-height:44px;font-size:13px}
    .calendar-controls{gap:12px;border-radius:18px}
    .calendar-hero,article{min-width:0;overflow-wrap:anywhere}
    .air-caption{flex-wrap:wrap}
  }
</style>
