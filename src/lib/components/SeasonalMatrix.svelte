<script lang="ts">
  import { Play } from 'lucide-svelte';
  import { fade } from 'svelte/transition';
  import { reveal } from '../actions/reveal';
  import {
    formatLocalAirTime,
    getBrowserTimeZoneInfo,
    getLocalDayShort,
  } from '../utils/localTime';
  import type { AiringScheduleItem, AnimeSummary } from '../../types/anilist';

  interface Props {
    schedule: AiringScheduleItem[];
    loading: boolean;
    onSelectAnime: (work: AnimeSummary) => void;
  }

  let { schedule, loading, onSelectAnime }: Props = $props();

  const DAYS = ['All', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
  let selectedDay = $state<string>('All');
  const tzInfo = getBrowserTimeZoneInfo();

  let filteredSchedule = $derived.by(() => {
    if (selectedDay === 'All') return schedule.slice(0, 12);
    return schedule.filter((item) => getLocalDayShort(item.airingAt) === selectedDay).slice(0, 12);
  });
</script>

<section id="calendar" use:reveal class="relative py-12 lg:py-16">
  <div class="mx-auto max-w-[1440px] px-6 lg:px-10">
    <div class="flex flex-col justify-between gap-6 pb-6 lg:flex-row lg:items-end">
      <div>
        <h2 class="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Live Airing Calendar
        </h2>
        <p class="mt-1 text-sm text-slate-300/65">
          Upcoming simulcast broadcasts synced to your local time ({tzInfo.cityLabel} · {tzInfo.shortName}).
        </p>
      </div>

      <div class="inline-flex flex-wrap items-center gap-1 rounded-xl border border-sky-300/15 bg-[#0A1428]/55 p-1 backdrop-blur-xl">
        {#each DAYS as day (day)}
          <button
            type="button"
            onclick={() => (selectedDay = day)}
            class="rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors {selectedDay ===
            day
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
              : 'text-slate-300/75 hover:text-white'}"
          >
            {day}
          </button>
        {/each}
      </div>
    </div>

    {#if loading && schedule.length === 0}
      <div class="grid grid-cols-1 gap-5 md:grid-cols-2">
        {#each [1, 2, 3, 4] as sk (sk)}
          <div class="h-32 animate-pulse rounded-2xl border border-sky-300/10 bg-[#0A1428]/50"></div>
        {/each}
      </div>
    {:else if filteredSchedule.length === 0}
      <div class="rounded-2xl border border-sky-300/15 bg-[#0A1428]/55 px-6 py-12 text-center text-sm text-slate-300/70 backdrop-blur-xl">
        No scheduled episodes found for {selectedDay} in the upcoming 7-day window.
      </div>
    {:else}
      {#key selectedDay}
        <div in:fade={{ duration: 140 }} class="grid grid-cols-1 gap-5 md:grid-cols-2">
          {#each filteredSchedule as entry (entry.id)}
            <div
              class="group flex items-center gap-5 rounded-2xl border border-sky-300/15 bg-[#09152E]/80 p-4 shadow-[0_10px_24px_rgba(3,10,28,0.5)] transition-transform duration-150 hover:-translate-y-0.5 hover:border-cyan-300/40"
            >
              <button
                type="button"
                onclick={() => onSelectAnime(entry.media)}
                class="h-28 w-20 shrink-0 overflow-hidden rounded-xl bg-[#040814]"
              >
                {#if entry.media.coverImage}
                  <img
                    src={entry.media.coverImage}
                    alt={entry.media.title}
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                {/if}
              </button>

              <div class="min-w-0 flex-1">
                <div class="font-mono text-[11px] font-bold text-[#38BDF8] uppercase tabular-nums">
                  EP {entry.episode} · {formatLocalAirTime(entry.airingAt)}
                </div>
                <button
                  type="button"
                  onclick={() => onSelectAnime(entry.media)}
                  class="mt-1 block truncate text-left font-display text-lg font-bold text-white transition-colors hover:text-[#38BDF8]"
                >
                  {entry.media.title}
                </button>
                <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-300/70 tabular-nums">
                  <span>{entry.media.format}</span>
                  {#if entry.media.studios[0]}
                    <span aria-hidden="true">·</span>
                    <span>{entry.media.studios[0]}</span>
                  {/if}
                  {#if entry.media.averageScore}
                    <span aria-hidden="true">·</span>
                    <span class="font-semibold text-[#38BDF8]">
                      ★ {(entry.media.averageScore / 20).toFixed(1)}
                    </span>
                  {/if}
                </div>
              </div>

              <button
                type="button"
                onclick={() => onSelectAnime(entry.media)}
                aria-label={`Open ${entry.media.title}`}
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_16px_rgba(14,165,233,0.3)] transition-transform duration-150 hover:scale-105"
              >
                <Play class="h-4 w-4 fill-white" />
              </button>
            </div>
          {/each}
        </div>
      {/key}
    {/if}
  </div>
</section>
