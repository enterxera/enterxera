<script lang="ts">
  import {
    Bookmark,
    Check,
    ChevronDown,
    ChevronRight,
    Clock,
    Compass,
    ExternalLink,
    Film,
    GitBranch,
    ListOrdered,
    Star,
  } from 'lucide-svelte';
  import { resolveAniListIdByMalId } from '../anilistClient';
  import type {
    WatchOrderCompanionItem,
    WatchOrderResponse,
    WatchOrderStep,
  } from '../../types/anilist';

  interface Props {
    watchOrder: WatchOrderResponse | null;
    loading: boolean;
    error: string | null;
    currentTitle: string;
    watchlistIds: Set<number>;
    onSelectAnimeId: (id: number) => void;
    onRetry: () => void;
  }

  let {
    watchOrder,
    loading,
    error,
    currentTitle,
    watchlistIds,
    onSelectAnimeId,
    onRetry,
  }: Props = $props();

  type ExtraTabKey =
    | 'movies'
    | 'ovas'
    | 'onas'
    | 'specials'
    | 'sideStories'
    | 'alternatives'
    | 'summaries';

  let orderMode = $state<'release' | 'chronological'>('release');
  let showAllSteps = $state(false);
  let activeExtraTab = $state<ExtraTabKey | null>(null);

  $effect(() => {
    if (watchOrder) {
      orderMode = watchOrder.defaultOrder;
      const currentIdx = watchOrder.releaseOrder.findIndex((s) => s.isCurrent);
      showAllSteps = currentIdx >= 12;
      if (watchOrder.movies.length > 0) activeExtraTab = 'movies';
      else if (watchOrder.ovas.length > 0) activeExtraTab = 'ovas';
      else if (watchOrder.onas.length > 0) activeExtraTab = 'onas';
      else if (watchOrder.specials.length > 0) activeExtraTab = 'specials';
      else if (watchOrder.sideStories.length > 0) activeExtraTab = 'sideStories';
      else if (watchOrder.alternatives.length > 0) activeExtraTab = 'alternatives';
      else if (watchOrder.summaries.length > 0) activeExtraTab = 'summaries';
      else activeExtraTab = null;
    }
  });

  let activeSteps = $derived.by((): WatchOrderStep[] => {
    if (!watchOrder) return [];
    return orderMode === 'chronological'
      ? watchOrder.chronologicalOrder
      : watchOrder.releaseOrder;
  });

  let displayedSteps = $derived.by((): WatchOrderStep[] => {
    if (showAllSteps || activeSteps.length <= 12) return activeSteps;
    return activeSteps.slice(0, 12);
  });

  let distinctStepCount = $derived.by(() => {
    if (activeSteps.length === 0) return 0;
    return activeSteps[activeSteps.length - 1].stepNumber;
  });

  const MONTH_NAMES = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

  function formatPremiereDate(step: WatchOrderStep): string {
    if (step.isUpcoming && !step.startYear) return 'Upcoming · TBA';
    if (step.startYear && step.startMonth) {
      return `${MONTH_NAMES[step.startMonth - 1] ?? ''} ${step.startYear}`.trim();
    }
    if (step.startYear) return String(step.startYear);
    return step.isUpcoming ? 'Upcoming' : 'Date TBA';
  }

  function formatMetaLine(step: WatchOrderStep): string {
    const parts: string[] = [step.format.replace(/_/g, ' ')];
    if (step.format === 'MOVIE') {
      if (step.duration) parts.push(`${step.duration}m`);
    } else if (step.episodes) {
      parts.push(`${step.episodes} ep${step.episodes === 1 ? '' : 's'}`);
    }
    parts.push(formatPremiereDate(step));
    return parts.join(' · ');
  }

  function formatCompanionMeta(item: WatchOrderCompanionItem): string {
    const parts: string[] = [item.format.replace(/_/g, ' ')];
    if (item.episodes) {
      parts.push(`${item.episodes} ep${item.episodes === 1 ? '' : 's'}`);
    } else if (item.duration) {
      parts.push(`${item.duration}m`);
    }
    if (item.seasonYear) {
      parts.push(String(item.seasonYear));
    }
    return parts.join(' · ');
  }

  let extraCategories = $derived.by(() => {
    if (!watchOrder) return [];
    const tabs: Array<{
      key: ExtraTabKey;
      label: string;
      hint: string;
      items: WatchOrderCompanionItem[];
    }> = [];

    if (watchOrder.movies.length > 0) {
      tabs.push({
        key: 'movies',
        label: `Movies (${watchOrder.movies.length})`,
        hint: 'All theatrical films & anime movies linked to this franchise.',
        items: watchOrder.movies,
      });
    }
    if (watchOrder.ovas.length > 0) {
      tabs.push({
        key: 'ovas',
        label: `OVAs (${watchOrder.ovas.length})`,
        hint: 'All Original Video Animations and bundled bonus episodes.',
        items: watchOrder.ovas,
      });
    }
    if (watchOrder.onas.length > 0) {
      tabs.push({
        key: 'onas',
        label: `ONAs (${watchOrder.onas.length})`,
        hint: 'All Original Net Animations, web shorts, and streaming spin-offs.',
        items: watchOrder.onas,
      });
    }
    if (watchOrder.specials.length > 0) {
      tabs.push({
        key: 'specials',
        label: `Specials (${watchOrder.specials.length})`,
        hint: 'All TV specials, Blu-ray/DVD extras, and bonus episodes.',
        items: watchOrder.specials,
      });
    }
    if (watchOrder.sideStories.length > 0) {
      tabs.push({
        key: 'sideStories',
        label: `Side Stories & Spin-Offs (${watchOrder.sideStories.length})`,
        hint: 'Side stories, spin-offs, and companion entries linked to this franchise.',
        items: watchOrder.sideStories,
      });
    }
    if (watchOrder.alternatives.length > 0) {
      tabs.push({
        key: 'alternatives',
        label: `Alternate Versions (${watchOrder.alternatives.length})`,
        hint: 'Separate adaptations, alternate timelines, or branching routes.',
        items: watchOrder.alternatives,
      });
    }
    if (watchOrder.summaries.length > 0) {
      tabs.push({
        key: 'summaries',
        label: `Recaps & Extras (${watchOrder.summaries.length})`,
        hint: 'Summary compilations, music specials, promotional clips, and extra entries.',
        items: watchOrder.summaries,
      });
    }
    return tabs;
  });

  let activeExtraGroup = $derived(
    extraCategories.find((c) => c.key === activeExtraTab) ?? null
  );

  async function handleSelectCompanion(item: WatchOrderCompanionItem) {
    if (item.isCurrent) return;
    if (item.anilistId && item.anilistId > 0) {
      onSelectAnimeId(item.anilistId);
      return;
    }
    if (item.malId && item.malId > 0) {
      const aniId = await resolveAniListIdByMalId(item.malId);
      if (aniId) {
        onSelectAnimeId(aniId);
      }
    }
  }
</script>

<section id="detail-watch-order" class="mx-auto max-w-[1440px] px-6 pt-14 lg:px-10">
  {#if loading}
    <div class="border-b border-sky-300/15 pb-5">
      <div class="h-7 w-48 animate-pulse rounded-lg bg-sky-300/15"></div>
      <div class="mt-2 h-4 w-80 max-w-full animate-pulse rounded bg-sky-300/10"></div>
    </div>
    <div class="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {#each [0, 1, 2, 3] as idx (idx)}
        <div class="flex items-center gap-3.5 rounded-2xl border border-sky-300/15 bg-[#09152E]/80 p-3.5">
          <div class="h-20 w-14 shrink-0 animate-pulse rounded-xl bg-sky-300/15"></div>
          <div class="flex-1 space-y-2">
            <div class="h-3 w-20 animate-pulse rounded bg-sky-300/15"></div>
            <div class="h-4 w-4/5 animate-pulse rounded bg-sky-300/15"></div>
            <div class="h-3 w-2/3 animate-pulse rounded bg-sky-300/10"></div>
          </div>
        </div>
      {/each}
    </div>
  {:else if error}
    <div class="rounded-2xl border border-sky-300/15 bg-[#09152E]/80 p-6 sm:flex sm:items-center sm:justify-between">
      <div>
        <h2 class="font-display text-lg font-bold text-white">Watch Order Unavailable</h2>
        <p class="mt-1 text-xs text-slate-300/75">{error}</p>
      </div>
      <button
        type="button"
        onclick={onRetry}
        class="mt-4 rounded-xl bg-[#0D1E42] px-4 py-2 text-xs font-bold text-[#38BDF8] ring-1 ring-sky-300/25 transition-colors hover:bg-[#163066] hover:text-white sm:mt-0"
      >
        Retry Watch Order
      </button>
    </div>
  {:else if watchOrder}
    <!-- Section Header -->
    <div class="flex flex-col justify-between gap-4 border-b border-sky-300/15 pb-5 md:flex-row md:items-end">
      <div>
        <div class="flex flex-wrap items-center gap-3">
          <h2 class="font-display text-2xl font-bold tracking-tight text-white">
            Watch Order
          </h2>
          {#if watchOrder.isStandalone}
            <span class="rounded-lg border border-cyan-300/25 bg-[#0A1A38]/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#22D3EE]">
              Standalone · Start Here
            </span>
          {:else}
            <span class="font-mono text-xs font-semibold text-[#38BDF8] tabular-nums">
              {distinctStepCount} {distinctStepCount === 1 ? 'Step' : 'Steps'} · Main Storyline
            </span>
          {/if}
        </div>

        <p class="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-300/75 sm:text-sm">
          {#if watchOrder.attachedViaParentTitle}
            <span class="font-semibold text-[#38BDF8]">{currentTitle}</span> is a companion entry to
            <span class="font-semibold text-white">{watchOrder.attachedViaParentTitle}</span>. Below is the complete main continuity sequence.
          {:else if watchOrder.isStandalone}
            <span class="font-semibold text-white">{currentTitle}</span> is a self-contained entry — start directly at Episode 1 with no prior franchise viewing required.
          {:else}
            Complete {orderMode === 'release'
              ? 'broadcast & theatrical release'
              : 'in-universe chronological'} continuity for
            <span class="font-semibold text-white">{watchOrder.franchiseTitle}</span>.
          {/if}
        </p>
      </div>

      <!-- Order Mode Toggle (only shown when Release Order and Story Order differ, e.g. JJK 0, Fate/Zero, Bakemonogatari) -->
      {#if watchOrder.ordersDiffer}
        <div
          class="inline-flex shrink-0 items-center gap-1 self-start rounded-xl border border-sky-300/15 bg-[#0A1836]/85 p-1 backdrop-blur-xl md:self-auto"
          role="group"
          aria-label="Watch order mode"
        >
          <button
            type="button"
            onclick={() => (orderMode = 'release')}
            class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {orderMode ===
            'release'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_4px_14px_rgba(14,165,233,0.35)]'
              : 'text-slate-300/80 hover:text-white'}"
          >
            <Clock class="h-3.5 w-3.5" />
            <span>Release Order</span>
          </button>
          <button
            type="button"
            onclick={() => (orderMode = 'chronological')}
            class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {orderMode ===
            'chronological'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_4px_14px_rgba(14,165,233,0.35)]'
              : 'text-slate-300/80 hover:text-white'}"
          >
            <ListOrdered class="h-3.5 w-3.5" />
            <span>Chronological</span>
          </button>
        </div>
      {/if}
    </div>

    <!-- Main Continuity Sequence -->
    {#if watchOrder.isStandalone && activeSteps.length === 1}
      {@const solo = activeSteps[0]}
      <div class="mt-6 flex flex-col justify-between gap-4 rounded-2xl border border-cyan-300/30 bg-[#091938]/75 p-4 backdrop-blur-xl sm:flex-row sm:items-center sm:p-5">
        <div class="flex items-center gap-4 min-w-0">
          {#if solo.coverImage}
            <img
              src={solo.coverImage}
              alt={solo.title}
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              class="h-20 w-14 shrink-0 rounded-xl object-cover ring-1 ring-cyan-300/30"
            />
          {:else}
            <div class="flex h-20 w-14 shrink-0 items-center justify-center rounded-xl bg-[#0D1E42]">
              <Film class="h-5 w-5 text-[#38BDF8]" />
            </div>
          {/if}

          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="rounded-md bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-2 py-0.5 font-mono text-[10px] font-bold text-white uppercase">
                Step 01 · Viewing Now
              </span>
              <span class="font-mono text-[11px] text-[#22D3EE]">
                {formatMetaLine(solo)}
              </span>
            </div>
            <h3 class="mt-1.5 truncate font-display text-base font-bold text-white sm:text-lg">
              {solo.title}
            </h3>
            <p class="mt-0.5 text-xs text-slate-300/75">
              No prequel seasons or prerequisite movies are required before watching this series.
            </p>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-2 text-xs font-semibold text-[#22D3EE]">
          <Compass class="h-4 w-4" />
          <span>100% Standalone</span>
        </div>
      </div>
    {:else}
      <div class="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each displayedSteps as step (step.id + '-' + step.stepNumber)}
          {@const stepLabel = String(step.stepNumber).padStart(2, '0')}
          {@const inWatchlist = watchlistIds.has(step.id)}
          <button
            type="button"
            disabled={step.isCurrent}
            onclick={() => !step.isCurrent && onSelectAnimeId(step.id)}
            class="group relative flex items-center gap-3.5 rounded-2xl border p-3.5 text-left transition-all duration-150 {step.isCurrent
              ? 'cursor-default border-cyan-400/60 bg-[#0C214A]/85 shadow-[0_0_28px_rgba(34,211,238,0.16)]'
              : 'border-sky-300/15 bg-[#09152E]/80 hover:-translate-y-0.5 hover:border-cyan-300/45 hover:bg-[#0D1E42]'}"
          >
            <!-- Poster Thumbnail -->
            <div class="relative h-22 w-15 shrink-0 overflow-hidden rounded-xl bg-[#040814]">
              {#if step.coverImage}
                <img
                  src={step.coverImage}
                  alt={step.title}
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover transition-transform duration-200 {step.isCurrent
                    ? ''
                    : 'group-hover:scale-105'}"
                />
              {:else}
                <div class="flex h-full w-full items-center justify-center bg-[#0D1E42]">
                  <Film class="h-5 w-5 text-[#38BDF8]" />
                </div>
              {/if}

              <div class="absolute top-1 left-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums {step.isCurrent
                ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                : 'bg-[#040814]/90 text-[#38BDF8] ring-1 ring-sky-300/20'}">
                {stepLabel}
              </div>
            </div>

            <!-- Metadata -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    class="text-[10px] font-bold tracking-wider uppercase {step.isCurrent
                      ? 'text-[#22D3EE]'
                      : step.isUpcoming
                        ? 'text-amber-300'
                        : 'text-[#38BDF8]'}"
                  >
                    {step.isCurrent ? 'Viewing Now' : step.relationToCurrent}
                  </span>
                  {#if step.parallelLabel}
                    <span class="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-200">
                      {step.parallelLabel}
                    </span>
                  {/if}
                </div>

                {#if inWatchlist}
                  <span
                    title="In your watchlist"
                    class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[#22D3EE]"
                  >
                    <Bookmark class="h-3 w-3 fill-[#22D3EE]" />
                  </span>
                {:else if !step.isCurrent}
                  <ChevronRight class="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#38BDF8]" />
                {/if}
              </div>

              <h3
                class="mt-1 line-clamp-2 text-sm leading-snug font-bold transition-colors {step.isCurrent
                  ? 'text-white'
                  : 'text-slate-100 group-hover:text-[#38BDF8]'}"
              >
                {step.title}
              </h3>

              <div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                <span>{formatMetaLine(step)}</span>
                {#if step.averageScore}
                  <span class="inline-flex items-center gap-0.5 text-[#22D3EE]">
                    <Star class="h-2.5 w-2.5 fill-[#22D3EE]" />
                    {(step.averageScore / 20).toFixed(1)}
                  </span>
                {/if}
              </div>
            </div>
          </button>
        {/each}
      </div>

      {#if activeSteps.length > 12}
        <div class="mt-5 flex justify-center">
          <button
            type="button"
            onclick={() => (showAllSteps = !showAllSteps)}
            class="rounded-xl bg-[#0D1E42]/85 px-6 py-2.5 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-[#163066] hover:text-[#38BDF8]"
          >
            {showAllSteps
              ? 'Show Fewer Entries'
              : `Show All ${activeSteps.length} Watch Order Entries`}
          </button>
        </div>
      {/if}
    {/if}

    <!-- Optional Companion Entries, Alternative Routes & Skippable Recaps -->
    {#if extraCategories.length > 0}
      <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#071128]/70 p-4 backdrop-blur-xl sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="mr-1 inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-300 uppercase">
              <GitBranch class="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>Optional &amp; Alternate</span>
            </span>

            {#each extraCategories as cat (cat.key)}
              {@const isOpen = activeExtraTab === cat.key}
              <button
                type="button"
                onclick={() => (activeExtraTab = isOpen ? null : cat.key)}
                class="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors {isOpen
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                  : 'bg-[#0D1E42]/85 text-slate-300 hover:bg-[#163066] hover:text-white'}"
              >
                <span>{cat.label}</span>
                <ChevronDown
                  class="h-3.5 w-3.5 transition-transform duration-150 {isOpen ? 'rotate-180' : ''}"
                />
              </button>
            {/each}
          </div>
        </div>

        {#if activeExtraGroup}
          <div class="mt-4 border-t border-sky-300/10 pt-4">
            <p class="mb-3 text-xs text-slate-400">{activeExtraGroup.hint}</p>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {#each activeExtraGroup.items as item (item.id + '-' + item.format + '-' + item.relationType)}
                {#if item.anilistId || !item.malId}
                  <button
                    type="button"
                    disabled={item.isCurrent}
                    onclick={() => handleSelectCompanion(item)}
                    class="group flex items-center gap-3 rounded-xl border p-3 text-left transition-colors {item.isCurrent
                      ? 'cursor-default border-cyan-400/55 bg-[#0C214A]/80'
                      : 'border-sky-300/15 bg-[#09152E]/85 hover:border-cyan-300/45 hover:bg-[#0D1E42]'}"
                  >
                    {#if item.coverImage}
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-16 w-11 shrink-0 rounded-lg object-cover"
                      />
                    {:else}
                      <div class="flex h-16 w-11 shrink-0 items-center justify-center rounded-lg bg-[#0D1E42]">
                        <Film class="h-4 w-4 text-[#38BDF8]" />
                      </div>
                    {/if}

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tracking-wider uppercase">
                        <span class="text-[#22D3EE]">
                          {item.relationType === 'SUMMARY' ? 'SKIPPABLE RECAP' : item.relationType}
                        </span>
                        {#if item.inMainOrder}
                          <span class="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] text-sky-200">
                            Main Canon
                          </span>
                        {/if}
                        {#if item.isCurrent}
                          <span class="inline-flex items-center gap-0.5 text-white">
                            <Check class="h-3 w-3 text-[#22D3EE]" />
                            Current
                          </span>
                        {/if}
                      </div>
                      <div class="mt-0.5 line-clamp-2 text-xs font-bold text-white group-hover:text-[#38BDF8]">
                        {item.title}
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-slate-400 tabular-nums">
                        <span>{formatCompanionMeta(item)}</span>
                        {#if item.averageScore}
                          <span class="inline-flex items-center gap-0.5 text-[#22D3EE]">
                            <Star class="h-2.5 w-2.5 fill-[#22D3EE]" />
                            {(item.averageScore / 20).toFixed(1)}
                          </span>
                        {/if}
                      </div>
                    </div>
                  </button>
                {:else}
                  <a
                    href={`https://myanimelist.net/anime/${item.malId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="group flex items-center gap-3 rounded-xl border border-sky-300/15 bg-[#09152E]/85 p-3 text-left transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42]"
                  >
                    {#if item.coverImage}
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-16 w-11 shrink-0 rounded-lg object-cover"
                      />
                    {:else}
                      <div class="flex h-16 w-11 shrink-0 items-center justify-center rounded-lg bg-[#0D1E42]">
                        <Film class="h-4 w-4 text-[#38BDF8]" />
                      </div>
                    {/if}

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tracking-wider uppercase">
                        <span class="text-[#22D3EE]">
                          {item.relationType === 'SUMMARY' ? 'SKIPPABLE RECAP' : item.relationType}
                        </span>
                        <span class="inline-flex items-center gap-0.5 rounded bg-slate-700/60 px-1.5 py-0.5 text-[9px] text-slate-200">
                          MAL
                          <ExternalLink class="h-2.5 w-2.5" />
                        </span>
                      </div>
                      <div class="mt-0.5 line-clamp-2 text-xs font-bold text-white group-hover:text-[#38BDF8]">
                        {item.title}
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-slate-400 tabular-nums">
                        <span>{formatCompanionMeta(item)}</span>
                        {#if item.averageScore}
                          <span class="inline-flex items-center gap-0.5 text-[#22D3EE]">
                            <Star class="h-2.5 w-2.5 fill-[#22D3EE]" />
                            {(item.averageScore / 20).toFixed(1)}
                          </span>
                        {/if}
                      </div>
                    </div>
                  </a>
                {/if}
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</section>
