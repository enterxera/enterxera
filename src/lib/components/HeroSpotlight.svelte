<script lang="ts">
  import {preferences} from '../preferences';
  import { ArrowRight, Bookmark, Check, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import { watchImg } from '../utils/imgAction';
  import { splitTitleSeasonPart } from '../utils/titleLogo';
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import type { AnimeSummary } from '../../types/anilist';

  interface Props {
    featuredWorks: AnimeSummary[];
    loading: boolean;
    watchlistIds: Set<number>;
    onSelectAnime: (work: AnimeSummary) => void;
    onToggleWatchlist: (work: AnimeSummary) => void;
  }

  let { featuredWorks, loading, watchlistIds, onSelectAnime, onToggleWatchlist }: Props = $props();

  let activeIndex = $state(0);
  let paused = $state(false);
  let touching = $state(false);
  let keyboardFocus = $state(false);
  let imageFailed = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});
  let logoFailed = $state<Record<string, boolean>>({});
  let logoLoaded = $state<Record<string, boolean>>({});
  let thumbFailed = $state<Record<string, boolean>>({});
  let thumbLoaded = $state<Record<string, boolean>>({});

  let suspended = $state(false);
  let reduced = $state(false);
  let visible = $state(true);
  let stage: HTMLElement;
  let stopped = $derived(paused || touching || keyboardFocus || suspended || reduced || !visible);
  $effect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      reduced = media.matches;
      suspended = document.hidden || !!(navigator as Navigator & {connection?:{saveData:boolean}}).connection?.saveData;
    };
    update();
    const observer = new IntersectionObserver(([entry]) => visible = entry.isIntersecting);
    observer.observe(stage);
    media.addEventListener('change',update);
    document.addEventListener('visibilitychange',update);
    return () => {
      observer.disconnect();
      media.removeEventListener('change',update);
      document.removeEventListener('visibilitychange',update);
    };
  });
  let touchStartX = 0;
  let touchStartY = 0;
  let remainingMs = 7000;
  let slideStartedAt = 0;
  let lastTimedIndex = -1;

  let heroWorks = $derived(featuredWorks.slice(0, 10));
  let currentWork = $derived(heroWorks[activeIndex] ?? heroWorks[0]);
  let nextWork = $derived(
    heroWorks.length > 1 ? heroWorks[(activeIndex + 1) % heroWorks.length] : null
  );
  let currentBannerSrc = $derived(
    currentWork ? currentWork.bannerImage || currentWork.heroPoster || currentWork.coverImage : null
  );
  let titleParts = $derived(
    currentWork
      ? splitTitleSeasonPart(currentWork.title, currentWork.format, currentWork.romajiTitle)
      : null
  );

  function selectSlide(index: number) {
    if (heroWorks.length === 0) return;
    activeIndex = ((index % heroWorks.length) + heroWorks.length) % heroWorks.length;
  }

  function nextSlide() {
    selectSlide(activeIndex + 1);
  }

  function prevSlide() {
    selectSlide(activeIndex - 1);
  }

  function handleTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touching = true;
  }

  function handleTouchEnd(e: TouchEvent) {
    touching = false;
    if (e.changedTouches.length !== 1 || heroWorks.length <= 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      if (dx < 0) nextSlide();
      else prevSlide();
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!stage?.contains(e.target as Node) || heroWorks.length <= 1) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextSlide();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevSlide();
    }
  }

  $effect(() => {
    const idx = activeIndex;
    if (idx !== lastTimedIndex) {
      lastTimedIndex = idx;
      remainingMs = 7000;
    }
    if (heroWorks.length <= 1 || stopped) return;

    slideStartedAt = Date.now();
    const wait = Math.max(250, remainingMs);
    const timer = setTimeout(() => {
      remainingMs = 7000;
      activeIndex = (idx + 1) % heroWorks.length;
    }, wait);

    return () => {
      clearTimeout(timer);
      const elapsed = Date.now() - slideStartedAt;
      remainingMs = Math.max(0, remainingMs - elapsed);
    };
  });

  $effect(() => {
    if (typeof Image === 'undefined' || typeof window === 'undefined' || heroWorks.length <= 1) return;
    const navConn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (!visible || suspended || reduced || window.innerWidth < 768 || navConn?.saveData) return;
    if (!currentBannerSrc || !imageLoaded[currentBannerSrc]) return;

    const next = heroWorks[(activeIndex + 1) % heroWorks.length];
    if (!next) return;

    const preloads: HTMLImageElement[] = [];
    const delayTimer = setTimeout(() => {
      const nextBanner = next.bannerImage || next.heroPoster || next.coverImage;
      if (nextBanner && !imageLoaded[nextBanner]) {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        if (next.bannerImage && next.bannerSrcSet) {
          img.srcset = next.bannerSrcSet;
          img.sizes = '100vw';
        }
        img.src = nextBanner;
        preloads.push(img);
      }
      if (next.titleLogo && !logoLoaded[next.titleLogo]) {
        const logoImg = new Image();
        logoImg.referrerPolicy = 'no-referrer';
        logoImg.src = next.titleLogo;
        preloads.push(logoImg);
      }
    }, 450);

    return () => {
      clearTimeout(delayTimer);
      for (const img of preloads) {
        img.src = '';
        img.srcset = '';
      }
    };
  });

  function formatSeason(work: AnimeSummary): string {
    if (work.season && work.seasonYear) {
      return `${work.season.charAt(0) + work.season.slice(1).toLowerCase()} ${work.seasonYear}`;
    }
    return work.seasonYear ? String(work.seasonYear) : work.format;
  }

  function formatAiringCountdown(seconds: number): string {
    if (seconds <= 0) return 'Airing Now';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    if (days > 0) return `in ${days}d ${hours}h`;
    const mins = Math.max(1, Math.floor((seconds % 3600) / 60));
    return hours > 0 ? `in ${hours}h ${mins}m` : `in ${mins}m`;
  }
</script>

<svelte:window onkeydown={handleKeydown} />
{#snippet playback()}
  {#if !reduced && !suspended && heroWorks.length > 1}
    <button type="button" class="motion-control" aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
      onclick={() => { keyboardFocus = false; paused = !paused; }}>
      {#if paused}<Play size={15} fill="currentColor" />{:else}<Pause size={15} fill="currentColor" />{/if}
    </button>
  {/if}
{/snippet}

<section
  id="top" style:--anime-accent={/^#[0-9a-f]{6}$/i.test(currentWork?.coverColor??"")?currentWork?.coverColor:"#38bdf8"} bind:this={stage}
  aria-label="Featured trending anime"
  aria-roledescription="carousel"
  class:still={stopped}
  onfocusin={(event) => keyboardFocus = (event.target as HTMLElement).matches(':focus-visible:not(.motion-control)')}
  onfocusout={() => keyboardFocus = false}
  ontouchcancel={() => touching = false}
  ontouchstart={handleTouchStart}
  ontouchend={handleTouchEnd}
  class="relative w-full overflow-hidden bg-[#040814]"
>
  {#if loading || featuredWorks.length === 0}
    <AnimeSkeletonScreen variant="hero" label="Loading featured anime spotlight..." />
  {:else if currentWork}
    {@const accentColor = currentWork.coverColor || '#2563EB'}
    <div class="relative w-full overflow-hidden">
      <!-- Backdrop Stage -->
      {#key currentWork.id}
        {@const bannerSrc = currentWork.bannerImage || currentWork.heroPoster || currentWork.coverImage}
        <div
          in:fade={{ duration: reduced ? 0 : 700 }}
          out:fade={{ duration: reduced ? 0 : 450 }}
          class="absolute inset-0 overflow-hidden bg-[#040814]"
        >
          {#if bannerSrc && !imageFailed[bannerSrc]}
            {#if !imageLoaded[bannerSrc]}
              <div class="exe-shimmer absolute inset-0"></div>
            {/if}
            <img
              use:watchImg={{
                src: bannerSrc,
                onLoad: () => (imageLoaded[bannerSrc] = true),
                onError: () => (imageFailed[bannerSrc] = true),
              }}
              src={bannerSrc}
              srcset={currentWork.bannerImage && currentWork.bannerSrcSet ? currentWork.bannerSrcSet : undefined}
              sizes="100vw"
              fetchpriority={activeIndex === 0 ? 'high' : 'auto'}
              loading="eager"
              alt={`${currentWork.title} key art`}
              decoding="async"
              referrerpolicy="no-referrer"
              style:animation-play-state={stopped ? 'paused' : 'running'} class="cinema-art gpu-layer h-full w-full object-cover transition-opacity duration-300 {currentWork.bannerImage ? 'object-[55%_25%]' : 'object-[center_20%]'} {imageLoaded[bannerSrc] ? 'opacity-100' : 'opacity-0'}"
            />
          {:else}
            <div
              class="h-full w-full"
              style={`background: radial-gradient(circle at 72% 32%, ${accentColor}, #040814 78%);`}
            ></div>
          {/if}

          <!-- Subtle anime-tinted ambient glow -->
          <div
            class="pointer-events-none absolute inset-0 opacity-45 mix-blend-screen"
            aria-hidden="true"
            style={`background: radial-gradient(58% 60% at 75% 32%, ${accentColor}44 0%, transparent 72%);`}
          ></div>

          <!-- Editorial cinema scrims for razor-sharp typography + deep bottom melt -->
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#040814] via-[#050C1F]/58 via-36% to-[#040814]/15"
            aria-hidden="true"
          ></div>
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814] via-[#040814]/42 via-40% to-[#040814]/72"
            aria-hidden="true"
          ></div>
        </div>
      {/key}

      <div class="atmosphere" aria-hidden="true">
        <div class="bloom"></div>
        {#each Array(16) as _, i}
          <i style:left={(i * 37 + 7) % 100 + '%'} style:top={(i * 23 + 12) % 95 + '%'}
            style:animation-delay={-i * 1.43 + 's'} style:animation-duration={5 + i % 6 + 's'}></i>
        {/each}
      </div>

      <!-- Foreground Cinema Content -->
      <div
        class="relative z-10 mx-auto flex min-h-[580px] max-w-[1440px] flex-col justify-end px-4 pt-[calc(5rem_+_env(safe-area-inset-top))] pb-8 sm:min-h-[650px] sm:px-6 sm:pt-[calc(6rem_+_env(safe-area-inset-top))] sm:pb-10 lg:min-h-[720px] lg:px-10 lg:pb-12"
      >
        <div class="flex flex-col justify-between gap-6 lg:flex-row lg:items-end lg:gap-10">
          <!-- Left Editorial Spotlight Stack -->
          <div class="spotlight grid min-w-0 max-w-2xl" style:--tone={accentColor}>
          {#key currentWork.id}
            <div
              in:fly={{ x: reduced ? 0 : -18, duration: reduced ? 0 : 540, delay: reduced ? 0 : 135 }}
              out:fade={{ duration: reduced ? 0 : 220 }}
              class="col-start-1 row-start-1 min-w-0 max-w-2xl [overflow-wrap:anywhere]"
            >
              <div
                class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold tracking-wider text-slate-200/85 uppercase"
              >
                <span class="rank inline-flex items-center gap-2 text-cyan-100">
                  <span
                    class="pulse"
                    aria-hidden="true"
                  ></span>
                  <span class="font-mono tabular-nums">#{String(activeIndex + 1).padStart(2, '0')} Trending</span>
                </span>
                <span class="text-slate-500" aria-hidden="true">/</span>
                <span>{formatSeason(currentWork)}</span>
                <span class="text-slate-500" aria-hidden="true">/</span>
                <span>{currentWork.format}</span>
                {#if currentWork.studios.length > 0}
                  <span class="text-slate-500" aria-hidden="true">/</span>
                  <span class="text-slate-100">{currentWork.studios[0]}</span>
                {/if}
              </div>

              {#if currentWork.titleLogo && !logoFailed[currentWork.titleLogo]}
                {@const logoSrc = currentWork.titleLogo}
                <div in:fly={{ y: reduced ? 0 : 16, duration: reduced ? 0 : 340, delay: reduced ? 0 : 80 }} class="mt-4">
                  <h1 class="sr-only">{currentWork.title}</h1>
                  <div class="relative min-h-[64px]">
                    {#if !logoLoaded[logoSrc]}
                      <div class="exe-shimmer-soft h-16 w-64 max-w-full rounded-xl sm:h-24 sm:w-80"></div>
                    {/if}
                    <img
                      use:watchImg={{
                        src: logoSrc,
                        onLoad: () => (logoLoaded[logoSrc] = true),
                        onError: () => (logoFailed[logoSrc] = true),
                      }}
                      src={logoSrc}
                      alt=""
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="exe-carved-logo gpu-layer max-h-24 w-auto max-w-[290px] object-contain object-left transition-opacity duration-200 sm:max-h-32 sm:max-w-[430px] lg:max-h-36 {logoLoaded[logoSrc] ? 'opacity-100' : 'absolute inset-0 opacity-0'}"
                    />
                  </div>
                  {#if titleParts?.seasonPart}
                    <div class="mt-2.5 flex items-center gap-2.5">
                      <span
                        class="h-4 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_12px_rgba(56,189,248,0.65)]"
                        aria-hidden="true"
                      ></span>
                      <span class="font-display text-sm font-bold tracking-[0.14em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)] sm:text-base">
                        {titleParts.seasonPart}
                      </span>
                    </div>
                  {/if}
                </div>
              {:else}
                <div in:fly={{ y: reduced ? 0 : 16, duration: reduced ? 0 : 340, delay: reduced ? 0 : 80 }} class="mt-3.5">
                  <h1 class="exe-carved-title font-display text-[clamp(2.2rem,4.8vw,4.1rem)] leading-[1.04] font-bold tracking-tight [text-wrap:balance]">
                    {titleParts?.baseTitle || currentWork.title}
                  </h1>
                  {#if titleParts?.seasonPart}
                    <div class="mt-2.5 flex items-center gap-2.5">
                      <span
                        class="h-4 w-1 rounded-full bg-gradient-to-b from-[#38BDF8] to-[#2563EB] shadow-[0_0_12px_rgba(56,189,248,0.65)]"
                        aria-hidden="true"
                      ></span>
                      <span class="font-display text-sm font-bold tracking-[0.14em] text-[#38BDF8] uppercase drop-shadow-[0_2px_8px_rgba(2,6,23,0.95)] sm:text-base">
                        {titleParts.seasonPart}
                      </span>
                    </div>
                  {/if}
                </div>
              {/if}

              <!-- Clean Inline Editorial Metadata -->
              <div
                in:fly={{ y: reduced ? 0 : 12, duration: reduced ? 0 : 320, delay: reduced ? 0 : 120 }}
                class="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-200/90 sm:text-sm"
              >
                {#if currentWork.malScore}
                  <span class="font-bold text-[#38BDF8] tabular-nums">
                    ★ {currentWork.malScore.toFixed(2)}
                  </span>
                  <span class="text-slate-500" aria-hidden="true">·</span>
                {:else if currentWork.averageScore}
                  <span class="font-bold text-[#38BDF8] tabular-nums">
                    ★ {(currentWork.averageScore / 20).toFixed(1)} ({currentWork.averageScore}%)
                  </span>
                  <span class="text-slate-500" aria-hidden="true">·</span>
                {/if}
                <span class="font-medium text-slate-100">{currentWork.genres.slice(0, 3).join(' · ')}</span>
                {#if currentWork.episodes}
                  <span class="text-slate-500" aria-hidden="true">·</span>
                  <span class="font-mono text-xs text-slate-300/80 tabular-nums">
                    {currentWork.episodes} {currentWork.episodes === 1 ? 'Episode' : 'Episodes'}
                  </span>
                {/if}
                {#if currentWork.nextAiringEpisode}
                  <span class="text-slate-500" aria-hidden="true">·</span>
                  <span class="font-mono text-xs font-semibold text-[#22D3EE] tabular-nums">
                    EP {currentWork.nextAiringEpisode.episode} {formatAiringCountdown(currentWork.nextAiringEpisode.timeUntilAiring)}
                  </span>
                {/if}
              </div>

              <p
                in:fly={{ y: reduced ? 0 : 12, duration: reduced ? 0 : 320, delay: reduced ? 0 : 155 }}
                class="mt-3.5 line-clamp-2 max-w-xl text-sm leading-[1.68] text-slate-200/82 sm:mt-4 sm:line-clamp-3 sm:text-[15px]"
              >
                {currentWork.description}
              </p>

              <!-- Tactile Cinema CTAs -->
              <div
                in:fly={{ y: reduced ? 0 : 12, duration: reduced ? 0 : 320, delay: reduced ? 0 : 190 }}
                class="mt-6 flex flex-col items-stretch gap-2.5 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5"
              >
                <button
                  type="button"
                  onclick={() => onSelectAnime(currentWork)}
                  class="explore group inline-flex min-h-[46px] items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-3 text-xs font-bold tracking-wide text-white uppercase whitespace-nowrap shrink-0 shadow-[0_12px_32px_rgba(14,165,233,0.42)] transition-all duration-150 hover:brightness-110 active:scale-[0.98] sm:text-sm"
                >
                  <Play class="h-4 w-4 fill-white transition-transform duration-150 group-hover:scale-110" />
                  <span>{$preferences.lang==='si'?'විස්තර බලන්න':'Explore Series'}</span>
                  <ArrowRight class="h-4 w-4 opacity-80 transition-transform duration-150 group-hover:translate-x-0.5" />
                </button>

                <button
                  type="button"
                  onclick={() => onToggleWatchlist(currentWork)}
                  class="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-sky-200/20 bg-[#0A1836]/88 px-5 py-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 md:bg-[#0A1836]/70 md:backdrop-blur-xl transition-colors duration-150 hover:border-sky-300/45 hover:bg-[#132854] sm:text-sm"
                >
                  {#if watchlistIds.has(currentWork.id)}
                    <Check class="h-4 w-4 text-[#22D3EE]" />
                    <span>In Watchlist</span>
                  {:else}
                    <Bookmark class="h-4 w-4 text-[#38BDF8]" />
                    <span>Add to Watchlist</span>
                  {/if}
                </button>
              </div>
            </div>
          {/key}
          </div>

          <!-- Right / Bottom Cinema Carousel Controls -->
          <div class="flex w-full flex-col gap-3 lg:w-auto lg:shrink-0 lg:items-end">
            <!-- Mobile: Sleek Segmented Progress Bar + Next Up + Prev/Next -->
            <div class="flex flex-col gap-2.5 lg:hidden">
              <div class="flex items-center gap-1.5" role="tablist" aria-label="Select featured anime">
                {#each heroWorks as slide, idx (slide.id)}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    aria-label={`Slide ${idx + 1}: ${slide.title}`}
                    onclick={() => selectSlide(idx)}
                    class="flex-1 py-2"
                  >
                    <span class="block h-1 w-full overflow-hidden rounded-full bg-white/20">
                      {#if idx === activeIndex}
                        {#key activeIndex}
                          <span
                            class="animate-slide-progress block h-full w-full rounded-full bg-gradient-to-r from-[#38BDF8] to-[#22D3EE]"
                            style:animation-play-state={stopped ? 'paused' : 'running'}
                          ></span>
                        {/key}
                      {:else if idx < activeIndex}
                        <span class="block h-full w-full rounded-full bg-sky-300/55"></span>
                      {/if}
                    </span>
                  </button>
                {/each}
              </div>

              <div class="flex items-center justify-between gap-3">
                {#if nextWork}
                  <button
                    type="button"
                    onclick={nextSlide}
                    class="flex min-w-0 items-center gap-2.5 text-left max-[380px]:flex-col max-[380px]:items-start max-[380px]:gap-1 transition-opacity hover:opacity-90"
                  >
                    <span class="font-mono text-[11px] font-semibold text-[#38BDF8] uppercase shrink-0">
                      Up Next
                    </span>
                    <span class="max-w-full truncate text-xs font-semibold text-slate-200">
                      {nextWork.title}
                    </span>
                  </button>
                {/if}

                <div class="flex items-center gap-2 shrink-0">
                  {@render playback()}
                  <span class="font-mono text-[11px] font-semibold text-slate-300/80 tabular-nums">
                    {String(activeIndex + 1).padStart(2, '0')}/{String(heroWorks.length).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onclick={prevSlide}
                    aria-label="Previous featured anime"
                    class="flex h-9 w-9 items-center justify-center rounded-full border border-sky-300/20 bg-[#0A1836]/85 text-white transition-colors hover:border-[#38BDF8] hover:bg-[#132854]"
                  >
                    <ChevronLeft class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onclick={nextSlide}
                    aria-label="Next featured anime"
                    class="flex h-9 w-9 items-center justify-center rounded-full border border-sky-300/20 bg-[#0A1836]/85 text-white transition-colors hover:border-[#38BDF8] hover:bg-[#132854]"
                  >
                    <ChevronRight class="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            <!-- Desktop: Interactive Poster Filmstrip Dock + Counter & Arrows -->
            <div class="filmstrip hidden lg:flex lg:flex-col lg:items-end lg:gap-4">
              <div class="flex items-center gap-3">
                {#if nextWork}
                  <button
                    type="button"
                    onclick={nextSlide}
                    class="hidden xl:flex items-center gap-2 text-xs text-slate-300/80 transition-colors hover:text-white"
                  >
                    <span class="font-mono text-[11px] text-[#38BDF8] uppercase">Next:</span>
                    <span class="max-w-[180px] truncate font-medium">{nextWork.title}</span>
                  </button>
                  <span class="hidden xl:inline text-slate-600" aria-hidden="true">|</span>
                {/if}

                {@render playback()}
                <span class="font-mono text-xs font-semibold text-slate-300/85 tabular-nums">
                  {String(activeIndex + 1).padStart(2, '0')} / {String(heroWorks.length).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onclick={prevSlide}
                  aria-label="Previous trending anime"
                  class="flex h-9 w-9 items-center justify-center rounded-full border border-sky-300/20 bg-[#0D1E42]/80 text-white backdrop-blur-xl transition-colors hover:border-[#38BDF8] hover:bg-[#0EA5E9]"
                >
                  <ChevronLeft class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onclick={nextSlide}
                  aria-label="Next trending anime"
                  class="flex h-9 w-9 items-center justify-center rounded-full border border-sky-300/20 bg-[#0D1E42]/80 text-white backdrop-blur-xl transition-colors hover:border-[#38BDF8] hover:bg-[#0EA5E9]"
                >
                  <ChevronRight class="h-4 w-4" />
                </button>
              </div>

              <div class="grid grid-cols-5 gap-2 xl:flex xl:items-end xl:gap-2">
                {#each heroWorks as slide, idx (slide.id)}
                  {@const thumbSrc = slide.coverImage || slide.heroPoster}
                  {@const isActive = idx === activeIndex}
                  <button
                    type="button"
                    onclick={() => selectSlide(idx)}
                    aria-label={`Select #${idx + 1} ${slide.title}`}
                    title={slide.title}
                    class="group relative w-12 shrink-0 overflow-hidden rounded-xl transition-all duration-200 xl:w-[52px] {isActive
                      ? '-translate-y-1 scale-[1.06] opacity-100 shadow-[0_10px_28px_rgba(14,165,233,0.45)] ring-2 ring-[#22D3EE]'
                      : 'opacity-55 hover:-translate-y-0.5 hover:opacity-95'}"
                  >
                    <div class="relative aspect-[3/4] w-full bg-[#0A1428]">
                      {#if thumbSrc && !thumbFailed[thumbSrc]}
                        {#if !thumbLoaded[thumbSrc]}
                          <div class="exe-shimmer absolute inset-0"></div>
                        {/if}
                        <img
                          use:watchImg={{
                            src: thumbSrc,
                            onLoad: () => (thumbLoaded[thumbSrc] = true),
                            onError: () => (thumbFailed[thumbSrc] = true),
                          }}
                          src={thumbSrc}
                          alt=""
                          loading={idx < 5 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerpolicy="no-referrer"
                          class="h-full w-full object-cover transition-opacity duration-200 {thumbLoaded[thumbSrc] ? 'opacity-100' : 'opacity-0'}"
                        />
                      {:else}
                        <div
                          class="flex h-full w-full items-center justify-center p-1 text-center text-[9px] font-bold text-white/80"
                          style={`background: linear-gradient(155deg, ${slide.coverColor || '#1D4ED8'}, #060E20);`}
                        >
                          #{idx + 1}
                        </div>
                      {/if}
                    </div>
                    {#if isActive}
                      {#key activeIndex}
                        <div class="h-1 w-full bg-white/20">
                          <div
                            class="animate-slide-progress h-full w-full bg-gradient-to-r from-[#2563EB] to-[#22D3EE]"
                            style:animation-play-state={stopped ? 'paused' : 'running'}
                          ></div>
                        </div>
                      {/key}
                    {/if}
                  </button>
                {/each}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  {/if}
</section>

<style>
  #top .exe-carved-logo{filter:drop-shadow(0 6px 20px color-mix(in srgb,var(--anime-accent) 32%,transparent))}
  #top .exe-carved-title{text-shadow:0 5px 24px color-mix(in srgb,var(--anime-accent) 42%,black)}

  .spotlight{position:relative;isolation:isolate;text-shadow:0 2px 16px #000}
  .spotlight::before{content:"";position:absolute;inset:-12% -15%;z-index:-1;background:radial-gradient(ellipse at 35% 60%,#030918cc,transparent 72%);pointer-events:none}
  .rank{border:1px solid color-mix(in srgb,var(--tone),white 35%);border-radius:999px;padding:6px 12px;background:color-mix(in srgb,var(--tone) 30%,#050b1a);box-shadow:0 0 30px color-mix(in srgb,var(--tone) 35%,transparent)}
  .atmosphere {
    position:absolute; inset:0; overflow:hidden; pointer-events:none;
    background:linear-gradient(0deg,#040814,transparent 20%);
  }
  .bloom {
    position:absolute; inset:15% -12% -24% 36%;
    background:radial-gradient(ellipse, color-mix(in srgb,var(--anime-accent) 25%,transparent), transparent 68%);
  }
  .atmosphere i,.pulse {
    width:6px; height:6px; border-radius:50%; background:#bafaff;
    box-shadow:0 0 8px #22d3ee,0 0 16px var(--anime-accent);
  }
  .atmosphere i { position:absolute; width:3px; height:3px; opacity:0 }
  .atmosphere i:nth-child(3n) { background:var(--anime-accent); width:5px; height:5px }
  .filmstrip {
    padding:14px 16px 16px; border-radius:24px;
    background:linear-gradient(130deg,#0a1935b8,#030917e6);
    border:1px solid #bae6fd30; box-shadow:inset 0 1px #ffffff0d,0 18px 46px #0005;
    backdrop-filter:blur(14px);
  }
  .motion-control {
    display:grid; place-items:center; width:38px; height:38px; border-radius:50%;
    border:1px solid #7dd3fc55; color:#cffafe; background:#0c2142;
  }
  .motion-control:hover { background:#155e75 }
  .explore { position:relative; isolation:isolate; overflow:hidden }
  .explore::before {
    content:''; position:absolute; inset:0; z-index:-1;
    background:linear-gradient(110deg,transparent 33%,#ffffff45,transparent 67%);
    transform:translateX(-110%);
  }
  @media(min-width:1024px){
    .spotlight{padding:24px 12px 24px 24px;background:linear-gradient(105deg,#040917b3,transparent 92%)}
    .spotlight::after {
      content:''; position:absolute; left:0; top:4%; bottom:4%; width:2px;
      background:linear-gradient(transparent,var(--anime-accent) 25%,#67e8f9 70%,transparent);
    }
  }
  @media(max-width:767px){
    .atmosphere i:nth-child(even){display:none}
    .bloom{inset:0 -40% 25% 10%}
  }
  @media(prefers-reduced-motion:no-preference){
    .cinema-art { animation:pan 12s ease-in-out infinite alternate }
    .bloom { animation:drift 8s ease-in-out infinite alternate }
    .atmosphere i { animation-name:rise; animation-iteration-count:infinite; animation-timing-function:linear }
    .pulse { animation:beat 2s ease-in-out infinite }
    .explore::before { animation:shine 7s ease-in-out infinite }
    .still :is(.cinema-art,.bloom,.atmosphere i,.pulse), .still .explore::before { animation-play-state:paused }
  }
  @keyframes pan { from {transform:scale(1.01)} to {transform:scale(1.105) translate(-1.4%,.8%)} }
  @keyframes drift { to {transform:translate(-12%,-9%);opacity:.52} }
  @keyframes rise { 0%{transform:translate(-16px,86px)} 35%{opacity:.75} 100%{transform:translate(28px,-94px);opacity:0} }
  @keyframes beat { 50%{transform:scale(1.45);opacity:.6} }
  @keyframes shine { 0%,12%{transform:translateX(-110%)} 32%,100%{transform:translateX(110%)} }
  @media(max-width:639px){#top{touch-action:pan-y pinch-zoom}.spotlight{font-size:14px}}
  @media(max-width:639px){
    #top h1{overflow-wrap:anywhere;font-size:clamp(1.75rem,8vw,2.2rem)}
    #top .exe-carved-logo{max-width:min(100%,290px)}
    [role=tablist] button{min-height:40px}
  }
</style>
