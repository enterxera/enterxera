<script lang="ts">
  import { Bookmark, Check, ChevronLeft, ChevronRight, Play } from 'lucide-svelte';
  import { reveal } from '../actions/reveal';
  import { watchImg } from '../utils/imgAction';
  import { splitTitleSeasonPart } from '../utils/titleLogo';
  import type { AnimeSummary } from '../../types/anilist';

  interface Props {
    id?: string;
    title: string;
    subtitle: string;
    showRank?: boolean;
    loading?: boolean;
    works: AnimeSummary[];
    watchlistIds: Set<number>;
    onSelectAnime: (work: AnimeSummary) => void;
    onToggleWatchlist: (work: AnimeSummary) => void;
  }

  let {
    id,
    title,
    subtitle,
    showRank = false,
    loading = false,
    works,
    watchlistIds,
    onSelectAnime,
    onToggleWatchlist,
  }: Props = $props();

  let railEl: HTMLDivElement | undefined = $state();
  let imageErrors = $state<Record<string, boolean>>({});
  let imageLoaded = $state<Record<string, boolean>>({});

  function scrollRail(direction: -1 | 1) {
    if (!railEl) return;
    railEl.scrollBy({ left: direction * 540, behavior: 'smooth' });
  }
</script>

<section {id} use:reveal class="relative py-8 sm:py-10 lg:py-12">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <div class="flex items-end justify-between gap-4">
      <div>
        <h2 class="font-display text-xl font-bold tracking-tight text-white sm:text-2xl md:text-3xl">
          {title}
        </h2>
        <p class="mt-1 text-xs text-slate-300/65 sm:text-sm">{subtitle}</p>
      </div>

      <div class="hidden shrink-0 items-center gap-2 sm:flex">
        <button
          type="button"
          onclick={() => scrollRail(-1)}
          aria-label={`Scroll ${title} left`}
          class="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1E42]/80 text-white/90 transition-colors hover:bg-[#0EA5E9] hover:text-white"
        >
          <ChevronLeft class="h-4 w-4" />
        </button>
        <button
          type="button"
          onclick={() => scrollRail(1)}
          aria-label={`Scroll ${title} right`}
          class="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1E42]/80 text-white/90 transition-colors hover:bg-[#0EA5E9] hover:text-white"
        >
          <ChevronRight class="h-4 w-4" />
        </button>
      </div>
    </div>

    <div
      bind:this={railEl}
      class="no-scrollbar mt-5 flex overscroll-x-contain gap-3.5 overflow-x-auto pb-4 sm:mt-6 sm:snap-x sm:snap-mandatory sm:gap-5 lg:gap-6"
    >
      {#if loading && works.length === 0}
        {#each [1, 2, 3, 4, 5, 6] as sk (sk)}
          <div class="w-[154px] shrink-0 snap-start sm:w-[210px] lg:w-[238px]">
            <div class="aspect-[3/4] w-full animate-pulse rounded-2xl bg-sky-300/10"></div>
            <div class="mt-3 h-4 w-3/4 animate-pulse rounded bg-sky-300/10"></div>
            <div class="mt-1.5 h-3 w-1/2 animate-pulse rounded bg-sky-300/10"></div>
          </div>
        {/each}
      {:else}
        {#each works as work, idx (work.id)}
          {@const parts = splitTitleSeasonPart(work.title, work.format, work.romajiTitle)}
          <article class="group relative w-[154px] shrink-0 snap-start sm:w-[210px] lg:w-[238px]">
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
                    <div class="absolute inset-0 animate-pulse bg-sky-300/10"></div>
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

              <!-- Mobile/Touch Quick Watchlist Button -->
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

              <!-- Sapphire Glass Hover Overlay (Desktop) -->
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
                      {parts.baseTitle || work.title}
                    </h3>
                    {#if parts.seasonPart}
                      <div class="mt-0.5 text-[11px] font-bold tracking-wider text-[#38BDF8] uppercase">
                        {parts.seasonPart}
                      </div>
                    {/if}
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
                    {#if work.studios[0]}
                      · {work.studios[0]}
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
                    class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] py-2 text-xs font-bold text-white uppercase transition-opacity hover:opacity-90"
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

            <div class="mt-3 flex items-start gap-2.5">
              {#if showRank}
                <span class="bg-gradient-to-b from-[#38BDF8] to-[#2563EB] bg-clip-text font-display text-2xl leading-none font-bold text-transparent tabular-nums">
                  {String(idx + 1).padStart(2, '0')}
                </span>
              {/if}
              <div class="min-w-0 flex-1">
                <button
                  type="button"
                  onclick={() => onSelectAnime(work)}
                  title={work.title}
                  class="block w-full truncate text-left font-display text-sm font-semibold text-white transition-colors hover:text-[#38BDF8]"
                >
                  {parts.baseTitle || work.title}
                </button>
                {#if parts.seasonPart}
                  <div class="mt-0.5 truncate text-[11px] font-bold tracking-wide text-[#38BDF8] uppercase">
                    {parts.seasonPart}
                  </div>
                {/if}
                <div class="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                  <span>{work.format}</span>
                  {#if work.averageScore}
                    <span aria-hidden="true">·</span>
                    <span class="text-[#38BDF8]">★ {(work.averageScore / 20).toFixed(1)}</span>
                  {/if}
                </div>
              </div>
            </div>
          </article>
        {/each}
      {/if}
    </div>
  </div>
</section>
