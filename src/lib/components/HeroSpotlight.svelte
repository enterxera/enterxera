<script lang="ts">
  import { Bookmark, Check, ChevronLeft, ChevronRight, Play } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import { watchImg } from '../utils/imgAction';
  import { splitTitleSeasonPart } from '../utils/titleLogo';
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
  let imageFailed = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});
  let logoFailed = $state<Record<string, boolean>>({});
  let logoLoaded = $state<Record<string, boolean>>({});
  let thumbFailed = $state<Record<string, boolean>>({});
  let thumbLoaded = $state<Record<string, boolean>>({});

  let heroWorks = $derived(featuredWorks.slice(0, 10));
  let currentWork = $derived(heroWorks[activeIndex] ?? heroWorks[0]);
  let currentBannerSrc = $derived(
    currentWork ? currentWork.bannerImage || currentWork.heroPoster || currentWork.coverImage : null
  );
  let titleParts = $derived(
    currentWork
      ? splitTitleSeasonPart(currentWork.title, currentWork.format, currentWork.romajiTitle)
      : null
  );

  function nextSlide() {
    if (heroWorks.length === 0) return;
    activeIndex = (activeIndex + 1) % heroWorks.length;
  }

  function prevSlide() {
    if (heroWorks.length === 0) return;
    activeIndex = (activeIndex - 1 + heroWorks.length) % heroWorks.length;
  }

  $effect(() => {
    if (heroWorks.length <= 1) return;
    const timer = setInterval(() => {
      activeIndex = (activeIndex + 1) % heroWorks.length;
    }, 7000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (typeof Image === 'undefined' || typeof window === 'undefined' || heroWorks.length <= 1) return;
    const navConn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (window.innerWidth < 768 || navConn?.saveData) return;
    // Wait until the active hero backdrop finishes loading so next-slide preloads never steal initial bandwidth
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
</script>

<section id="top" class="relative w-full overflow-hidden bg-[#040814]">
  {#if loading || featuredWorks.length === 0}
    <div class="relative flex min-h-[470px] w-full items-end bg-[#081024] px-4 pt-28 pb-10 sm:min-h-[580px] sm:px-6 sm:pt-32 sm:pb-12 lg:min-h-[680px] lg:px-10 lg:pb-14">
      <div class="mx-auto w-full max-w-[1440px] space-y-4">
        <div class="h-4 w-48 animate-pulse rounded bg-sky-300/15"></div>
        <div class="h-14 w-2/3 max-w-xl animate-pulse rounded bg-sky-300/15"></div>
        <div class="h-4 w-72 animate-pulse rounded bg-sky-300/15"></div>
        <div class="h-20 w-full max-w-lg animate-pulse rounded bg-sky-300/15"></div>
      </div>
    </div>
  {:else if currentWork}
    <div class="relative min-h-[470px] w-full sm:min-h-[580px] lg:min-h-[680px]">
      {#key currentWork.id}
        {@const bannerSrc = currentWork.bannerImage || currentWork.heroPoster || currentWork.coverImage}
        <div
          in:fade={{ duration: 480 }}
          out:fade={{ duration: 280 }}
          class="absolute inset-0 overflow-hidden bg-[#040814]"
        >
          {#if bannerSrc && !imageFailed[bannerSrc]}
            {#if !imageLoaded[bannerSrc]}
              <div class="absolute inset-0 animate-pulse bg-[#081228]"></div>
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
              alt={`${currentWork.title} banner`}
              decoding="async"
              referrerpolicy="no-referrer"
              class="animate-ken-burns gpu-layer h-full w-full object-cover object-center transition-opacity duration-300 {imageLoaded[bannerSrc] ? 'opacity-100' : 'opacity-0'}"
            />
          {:else}
            <div
              class="h-full w-full"
              style={`background: radial-gradient(circle at 70% 35%, ${currentWork.coverColor || '#1D4ED8'}, #040814 78%);`}
            ></div>
          {/if}

          <!-- Deep sapphire blue vignette scrims -->
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#040814] via-[#061028]/82 to-transparent"
          ></div>
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814] via-[#040814]/40 to-[#040814]/65"
          ></div>
        </div>
      {/key}

      <div
        class="relative z-10 mx-auto flex min-h-[470px] max-w-[1440px] flex-col justify-end px-4 pt-28 pb-8 sm:min-h-[580px] sm:px-6 sm:pt-32 sm:pb-10 lg:min-h-[680px] lg:px-10 lg:pb-14"
      >
        <div class="flex flex-col justify-between gap-7 sm:gap-10 lg:flex-row lg:items-end">
          {#key currentWork.id}
            <div class="max-w-2xl">
              <div
                in:fly={{ y: 12, duration: 320, delay: 40 }}
                class="flex flex-wrap items-center gap-2.5 text-xs font-semibold tracking-wide text-slate-200/85"
              >
                <span class="text-[#38BDF8] uppercase">Trending #{activeIndex + 1}</span>
                <span aria-hidden="true">·</span>
                <span>{formatSeason(currentWork)}</span>
                <span aria-hidden="true">·</span>
                <span>{currentWork.format}</span>
                {#if currentWork.studios.length > 0}
                  <span aria-hidden="true">·</span>
                  <span>{currentWork.studios[0]}</span>
                {/if}
              </div>

              {#if currentWork.titleLogo && !logoFailed[currentWork.titleLogo]}
                {@const logoSrc = currentWork.titleLogo}
                <div in:fly={{ y: 16, duration: 360, delay: 90 }} class="mt-4">
                  <h1 class="sr-only">{currentWork.title}</h1>
                  <div class="relative min-h-[64px]">
                    {#if !logoLoaded[logoSrc]}
                      <div class="h-16 w-64 max-w-full animate-pulse rounded-xl bg-sky-300/15 sm:h-24 sm:w-80"></div>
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
                      class="exe-carved-logo gpu-layer max-h-28 w-auto max-w-[300px] object-contain object-left transition-opacity duration-200 sm:max-h-36 sm:max-w-[440px] {logoLoaded[logoSrc] ? 'opacity-100' : 'absolute inset-0 opacity-0'}"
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
                <div in:fly={{ y: 16, duration: 360, delay: 90 }} class="mt-3">
                  <h1 class="exe-carved-title font-display text-[clamp(2.3rem,4.8vw,4rem)] leading-[1.06] font-bold tracking-tight [text-wrap:balance]">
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

              <div
                in:fly={{ y: 14, duration: 340, delay: 130 }}
                class="mt-3.5 flex flex-wrap items-center gap-2.5 text-sm text-slate-200/90"
              >
                {#if currentWork.averageScore}
                  <span class="font-bold text-[#38BDF8] tabular-nums">
                    ★ {(currentWork.averageScore / 20).toFixed(1)} ({currentWork.averageScore}%)
                  </span>
                  <span aria-hidden="true">·</span>
                {/if}
                <span>{currentWork.genres.slice(0, 3).join(' · ')}</span>
                {#if currentWork.episodes}
                  <span aria-hidden="true">·</span>
                  <span class="font-mono text-xs text-slate-300/75 tabular-nums">
                    {currentWork.episodes} {currentWork.episodes === 1 ? 'Episode' : 'Episodes'}
                  </span>
                {/if}
              </div>

              <p
                in:fly={{ y: 14, duration: 340, delay: 170 }}
                class="mt-4 line-clamp-3 max-w-xl text-sm leading-[1.7] text-slate-200/80 sm:text-base"
              >
                {currentWork.description}
              </p>

              <div
                in:fly={{ y: 14, duration: 340, delay: 210 }}
                class="mt-6 flex flex-col items-stretch gap-2.5 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5"
              >
                <button
                  type="button"
                  onclick={() => onSelectAnime(currentWork)}
                  class="inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-3 text-xs font-bold tracking-wide text-white uppercase whitespace-nowrap shrink-0 shadow-[0_10px_28px_rgba(14,165,233,0.38)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:px-6 sm:text-sm"
                >
                  <Play class="h-4 w-4 fill-white" />
                  <span>Explore Series &amp; Cast</span>
                </button>

                <button
                  type="button"
                  onclick={() => onToggleWatchlist(currentWork)}
                  class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D1E42]/92 px-5 py-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 md:bg-[#0D1E42]/80 md:backdrop-blur-xl transition-colors duration-150 hover:bg-[#163066] sm:text-sm"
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

          <!-- Blue Glassy Trending 10 Poster Switcher -->
          <div class="flex w-full flex-col items-start gap-3 lg:w-auto lg:items-end">
            <div class="flex items-center gap-2.5">
              <span class="font-mono text-xs font-semibold text-slate-300/80 tabular-nums">
                {String(activeIndex + 1).padStart(2, '0')} / {String(heroWorks.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                onclick={prevSlide}
                aria-label="Previous trending anime"
                class="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1E42]/92 text-white md:bg-[#0D1E42]/80 md:backdrop-blur-xl transition-colors hover:bg-[#0EA5E9]"
              >
                <ChevronLeft class="h-4 w-4" />
              </button>
              <button
                type="button"
                onclick={nextSlide}
                aria-label="Next trending anime"
                class="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1E42]/92 text-white md:bg-[#0D1E42]/80 md:backdrop-blur-xl transition-colors hover:bg-[#0EA5E9]"
              >
                <ChevronRight class="h-4 w-4" />
              </button>
            </div>

            <div class="no-scrollbar flex w-full overscroll-x-contain items-center gap-2 overflow-x-auto pb-1 lg:grid lg:w-auto lg:grid-cols-5 lg:gap-2 lg:overflow-visible lg:pb-0">
              {#each heroWorks as slide, idx (slide.id)}
                {@const thumbSrc = slide.coverImage || slide.heroPoster}
                <button
                  type="button"
                  onclick={() => (activeIndex = idx)}
                  aria-label={`Select #${idx + 1} ${slide.title}`}
                  class="group relative w-12 shrink-0 overflow-hidden rounded-xl transition-all duration-200 sm:w-14 lg:w-14 {idx ===
                  activeIndex
                    ? 'scale-105 opacity-100 shadow-[0_8px_24px_rgba(14,165,233,0.45)] ring-2 ring-[#22D3EE]'
                    : 'opacity-55 hover:opacity-90'}"
                >
                  <div class="relative aspect-[3/4] w-full bg-[#0A1428]">
                    {#if thumbSrc && !thumbFailed[thumbSrc]}
                      {#if !thumbLoaded[thumbSrc]}
                        <div class="absolute inset-0 animate-pulse bg-sky-300/15"></div>
                      {/if}
                      <img
                        use:watchImg={{
                          src: thumbSrc,
                          onLoad: () => (thumbLoaded[thumbSrc] = true),
                          onError: () => (thumbFailed[thumbSrc] = true),
                        }}
                        src={thumbSrc}
                        alt=""
                        loading={idx < 4 ? 'eager' : 'lazy'}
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
                  {#if idx === activeIndex}
                    {#key activeIndex}
                      <div class="h-1 w-full bg-white/20">
                        <div class="animate-slide-progress h-full w-full bg-gradient-to-r from-[#2563EB] to-[#22D3EE]"></div>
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
  {/if}
</section>
