<script lang="ts">
  import { BookOpen, ExternalLink, Heart, Layers, Star, Users, X } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import { lockBodyScroll, portal } from '../actions/portal';
  import { fetchMangaDetailFromBrowser } from '../anilistClient';
  import type { MangaDetail } from '../../types/anilist';

  interface Props {
    open: boolean;
    anilistId?: number | null;
    malId?: number | null;
    initialTitle?: string | null;
    initialCover?: string | null;
    onClose: () => void;
  }

  let {
    open,
    anilistId = null,
    malId = null,
    initialTitle = null,
    initialCover = null,
    onClose,
  }: Props = $props();

  let manga = $state<MangaDetail | null>(null);
  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  let reqSeq = 0;

  $effect(() => {
    if (!open) return;
    return lockBodyScroll();
  });

  $effect(() => {
    if (!open || (!anilistId && !malId)) return;
    const seq = ++reqSeq;
    manga = null;
    loading = true;
    errorMsg = null;

    void fetchMangaDetailFromBrowser({ anilistId, malId })
      .then((res) => {
        if (seq !== reqSeq) return;
        manga = res;
      })
      .catch((err) => {
        if (seq !== reqSeq) return;
        errorMsg = err instanceof Error ? err.message : 'Unable to load manga details.';
      })
      .finally(() => {
        if (seq === reqSeq) loading = false;
      });
  });

  function formatStatusLabel(raw: string | null | undefined): string {
    if (!raw) return 'Unknown';
    return raw.replace(/_/g, ' ');
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (open && e.key === 'Escape') {
      onClose();
    }
  }}
/>

{#if open}
  <div
    use:portal
    transition:fade={{ duration: 150 }}
    role="dialog"
    aria-modal="true"
    aria-label={manga?.title || initialTitle || 'Manga dossier'}
    class="fixed inset-0 z-[105] flex items-center justify-center p-3 sm:p-6"
  >
    <button
      type="button"
      onclick={onClose}
      aria-label="Close manga dossier backdrop"
      class="absolute inset-0 bg-[#020612]/86 backdrop-blur-sm"
    ></button>

    <div
      transition:fly={{ y: 18, duration: 200 }}
      class="relative z-10 flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-sky-300/25 bg-[#08132B] shadow-[0_28px_90px_rgba(0,0,0,0.85)]"
    >
      <!-- Header Banner -->
      <div class="relative flex items-start justify-between gap-4 border-b border-sky-300/15 bg-gradient-to-r from-[#0C1D42] to-[#08132B] px-5 py-4 sm:px-6">
        <div class="flex min-w-0 items-center gap-2.5">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/20 bg-sky-500/15 text-[#38BDF8]">
            <BookOpen class="h-4.5 w-4.5" />
          </div>
          <div class="min-w-0">
            <div class="text-[10px] font-bold tracking-[0.16em] text-[#22D3EE] uppercase">
              Source &amp; Manga Dossier
            </div>
            <h2 class="truncate font-display text-base font-bold text-white sm:text-lg">
              {manga?.title || initialTitle || 'Loading Manga...'}
            </h2>
          </div>
        </div>

        <button
          type="button"
          onclick={onClose}
          aria-label="Close manga dossier"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0D1E42] text-slate-300 transition-colors hover:bg-[#163066] hover:text-white"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto overscroll-contain p-5 sm:p-6">
        {#if loading && !manga}
          <div class="flex flex-col gap-5 sm:flex-row">
            {#if initialCover}
              <img
                src={initialCover}
                alt={initialTitle || 'Cover'}
                referrerpolicy="no-referrer"
                class="h-48 w-32 shrink-0 rounded-2xl object-cover opacity-80"
              />
            {:else}
              <div class="exe-shimmer h-48 w-32 shrink-0 rounded-2xl"></div>
            {/if}
            <div class="flex-1 space-y-3">
              <div class="exe-shimmer h-6 w-3/4 rounded-lg"></div>
              <div class="exe-shimmer h-4 w-1/2 rounded-lg"></div>
              <div class="exe-shimmer h-24 w-full rounded-xl"></div>
            </div>
          </div>
        {:else if errorMsg}
          <div class="rounded-2xl border border-sky-300/15 bg-[#050D22]/80 p-6 text-center">
            <p class="font-display text-base font-bold text-white">Unable to Load Manga Details</p>
            <p class="mt-1 text-xs text-slate-400">{errorMsg}</p>
            {#if malId}
              <a
                href={`https://myanimelist.net/manga/${malId}`}
                target="_blank"
                rel="noopener noreferrer"
                class="mt-4 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold text-white"
              >
                <span>Open on MyAnimeList</span>
                <ExternalLink class="h-3.5 w-3.5" />
              </a>
            {/if}
          </div>
        {:else if manga}
          <div class="flex flex-col gap-5 sm:flex-row">
            {#if manga.coverImage || initialCover}
              <img
                src={manga.coverImage || initialCover}
                alt={manga.title}
                referrerpolicy="no-referrer"
                class="h-52 w-36 shrink-0 self-center rounded-2xl border border-sky-300/20 object-cover shadow-lg sm:self-start"
              />
            {/if}

            <div class="min-w-0 flex-1">
              <h3 class="font-display text-xl font-extrabold text-white">{manga.title}</h3>
              {#if manga.romajiTitle !== manga.title || manga.nativeTitle}
                <p class="mt-0.5 text-xs text-slate-400">
                  {[manga.romajiTitle !== manga.title ? manga.romajiTitle : null, manga.nativeTitle]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              {/if}

              <!-- Compact Metrics -->
              <div class="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                {#if manga.averageScore}
                  <span class="inline-flex items-center gap-1 font-mono font-bold text-amber-300 tabular-nums">
                    <Star class="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                    {(manga.averageScore / 10).toFixed(1)}/10
                  </span>
                {/if}
                {#if manga.format}
                  <span class="font-mono font-semibold text-[#38BDF8] uppercase">
                    {formatStatusLabel(manga.format)}
                  </span>
                {/if}
                {#if manga.status}
                  <span class="font-mono text-slate-300 uppercase">
                    {formatStatusLabel(manga.status)}
                  </span>
                {/if}
                {#if manga.startYear}
                  <span class="font-mono text-slate-400 tabular-nums">
                    {manga.startYear}{manga.endYear && manga.endYear !== manga.startYear ? `–${manga.endYear}` : ''}
                  </span>
                {/if}
              </div>

              <div class="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div class="rounded-xl border border-sky-300/15 bg-[#050D22]/85 px-3 py-2">
                  <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Volumes</div>
                  <div class="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {manga.volumes ?? 'Ongoing / —'}
                  </div>
                </div>
                <div class="rounded-xl border border-sky-300/15 bg-[#050D22]/85 px-3 py-2">
                  <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Chapters</div>
                  <div class="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {manga.chapters ?? 'Ongoing / —'}
                  </div>
                </div>
                {#if manga.favourites > 0}
                  <div class="rounded-xl border border-sky-300/15 bg-[#050D22]/85 px-3 py-2">
                    <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Favorites</div>
                    <div class="mt-0.5 flex items-center gap-1 font-mono text-sm font-bold text-[#38BDF8] tabular-nums">
                      <Heart class="h-3.5 w-3.5 fill-[#38BDF8]/30 text-[#38BDF8]" />
                      {manga.favourites.toLocaleString()}
                    </div>
                  </div>
                {/if}
              </div>

              {#if manga.genres.length > 0}
                <div class="mt-3.5 flex flex-wrap gap-1.5 text-[11px] font-semibold text-[#38BDF8]">
                  <span>{manga.genres.slice(0, 5).join(' · ')}</span>
                </div>
              {/if}
            </div>
          </div>

          {#if manga.authors.length > 0}
            <div class="mt-5 rounded-2xl border border-sky-300/15 bg-[#050D22]/75 p-4">
              <div class="flex items-center gap-2 text-xs font-bold tracking-wider text-slate-300 uppercase">
                <Users class="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Creators &amp; Serialization Staff</span>
              </div>
              <div class="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {#each manga.authors as author (`${author.name}-${author.role}`)}
                  <div class="flex items-center justify-between gap-2 rounded-xl border border-sky-300/10 bg-[#09152E]/85 px-3 py-2 text-xs">
                    <span class="truncate font-semibold text-white">{author.name}</span>
                    <span class="shrink-0 text-[11px] text-slate-400">{author.role}</span>
                  </div>
                {/each}
              </div>
            </div>
          {/if}

          {#if manga.description}
            <div class="mt-5">
              <div class="flex items-center gap-2 text-xs font-bold tracking-wider text-slate-300 uppercase">
                <Layers class="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Synopsis</span>
              </div>
              <p class="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-200/90">
                {manga.description}
              </p>
            </div>
          {/if}

          <div class="mt-6 flex flex-wrap items-center gap-3 border-t border-sky-300/15 pt-4">
            <a
              href={manga.siteUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2.5 text-xs font-bold text-white transition-transform hover:brightness-110"
            >
              <span>View on AniList</span>
              <ExternalLink class="h-3.5 w-3.5" />
            </a>
            {#if manga.malUrl}
              <a
                href={manga.malUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 rounded-xl border border-sky-300/20 bg-[#0D1E42] px-4 py-2.5 text-xs font-bold text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
              >
                <span>View on MyAnimeList</span>
                <ExternalLink class="h-3.5 w-3.5 text-[#38BDF8]" />
              </a>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
