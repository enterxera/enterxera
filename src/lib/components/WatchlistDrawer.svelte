<script lang="ts">
  import ScrollRail from './ScrollRail.svelte';
  import { Download, Trash2, X } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import { lockBodyScroll, portal } from '../actions/portal';
  import { authStore } from '../stores/authStore.svelte';
  import type { EpisodeWatchProgressEntry, WatchStatus, WatchlistEntry } from '../../types/anilist';

  interface Props {
    open: boolean;
    initialFilter?: WatchStatus | 'All';
    entries: WatchlistEntry[];
    progressMap?: Record<string, EpisodeWatchProgressEntry>;
    onClose: () => void;
    onSelectAnimeId: (id: number) => void;
    onUpdateStatus: (id: number, status: WatchStatus | null) => void;
  }

  let { open, initialFilter = 'All', entries, progressMap = {}, onClose, onSelectAnimeId, onUpdateStatus }: Props = $props();

  $effect(() => {
    if (open) {
      statusFilter = initialFilter;
      search = '';
      return lockBodyScroll();
    }
  });

  let search = $state('');
  let statusFilter = $state<'All' | WatchStatus>('All');

  let filteredEntries = $derived(
    entries.filter(item => (statusFilter === 'All' || item.status === statusFilter) && item.title.toLowerCase().includes(search.trim().toLowerCase()))
  );

  function exportWatchlist() {
    const payload = {
      exportedAt: new Date().toISOString(),
      source: 'EnterXEra Anime',
      items: entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'enterxera-watchlist.json';
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<svelte:window onkeydown={e => {if (open && e.key === 'Escape') onClose()}}/>

{#if open}
  <div use:portal class="fixed inset-0 z-[95] flex justify-end" role="dialog" aria-modal="true" aria-label="Watchlist drawer">
    <button
      type="button"
      transition:fade={{ duration: 150 }}
      onclick={onClose}
      aria-label="Close watchlist backdrop"
      class="absolute inset-0 bg-[#02050E]/82 md:backdrop-blur-sm"
    ></button>

    <aside
      transition:fly={{ x: 380, duration: 220 }}
      class="relative z-10 flex h-[100dvh] w-full max-w-md flex-col border-l border-sky-300/20 bg-[#081226]/98 pt-[env(safe-area-inset-top)] shadow-2xl md:bg-[#081226]/92 md:backdrop-blur-xl"
    >
      <div class="flex items-center justify-between border-b border-sky-300/15 px-4 py-3.5 sm:px-6 sm:py-4">
        <div>
          <h2 class="font-display text-lg font-bold text-white">Your Watchlist</h2>
          <p class="font-mono text-xs text-slate-400 tabular-nums">
            {entries.length} {entries.length === 1 ? 'series' : 'series'}
            {#if authStore.user}
              · <span class="text-emerald-300">Signed in</span>
            {:else}
              · Saved locally
            {/if}
          </p>
          {#if !authStore.user}
            <button
              type="button"
              onclick={() => authStore.openAuthModal()}
              class="mt-1 text-[11px] font-semibold text-[#38BDF8] underline hover:text-white"
            >
              Sign in to sync across devices
            </button>
          {/if}
        </div>

        <button
          type="button"
          onclick={onClose}
          aria-label="Close watchlist"
          class="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0D1E42] text-white transition-colors hover:bg-[#0EA5E9]"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="px-4 py-3">
        <input type="search" aria-label="Search watchlist" placeholder="Search your watchlist" bind:value={search}
          class="w-full rounded-xl border border-sky-300/25 bg-slate-950/70 px-4 py-3 text-base text-white"/>
      </div>
      <ScrollRail label="watchlist filters">
      <div class="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-sky-300/15 px-4 py-2.5 sm:px-6 sm:py-3">
        {#each ['All', 'Watching', 'Completed', 'Plan to Watch'] as tab (tab)}
          <button
            type="button"
            onclick={() => (statusFilter = tab as typeof statusFilter)}
            class="min-h-[36px] shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors {statusFilter ===
            tab
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
              : 'text-slate-300/70 hover:text-white'}"
          >
            {tab === 'Plan to Watch' ? 'Queued' : tab}
          </button>
        {/each}
      </div>
      </ScrollRail>

      <div class="flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 sm:py-4">
        {#if filteredEntries.length === 0}
          <div class="py-16 text-center">
            <p class="font-display text-base font-bold text-white">{entries.length ? 'No matching titles' : 'Your watchlist is empty'}</p>
            <p class="mt-1.5 text-xs text-slate-400">
              {entries.length ? 'Try another filter or search term.' : 'Bookmark an anime to save it here.'}
            </p>
          </div>
        {:else}
          <ul class="divide-y divide-sky-300/10">
            {#each filteredEntries as item (item.id)}
              {@const epProg = progressMap[String(item.id)]}
              <li class="py-4">
                <div class="flex items-start gap-3">
                  <button
                    type="button"
                    onclick={() => {
                      onSelectAnimeId(item.id);
                      onClose();
                    }}
                    class="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-[#040814]"
                  >
                    {#if item.coverImage}
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        referrerpolicy="no-referrer"
                        class="h-full w-full object-cover"
                      />
                    {/if}
                  </button>

                  <div class="min-w-0 flex-1">
                    <button
                      type="button"
                      onclick={() => {
                        onSelectAnimeId(item.id);
                        onClose();
                      }}
                      class="block truncate text-left font-display text-sm font-bold text-white hover:text-[#38BDF8]"
                    >
                      {item.title}
                    </button>
                    <div class="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                      {item.format}
                      {#if item.averageScore}
                        · ★ {(item.averageScore / 20).toFixed(1)}
                      {/if}
                      {#if epProg && epProg.watchedEpisodes.length > 0}
                        · <span class="text-emerald-300">
                          {epProg.watchedEpisodes.length}{epProg.totalEpisodes ? `/${epProg.totalEpisodes}` : ''} eps
                        </span>
                      {/if}
                    </div>
                    {#if epProg && epProg.watchedEpisodes.length > 0 && epProg.totalEpisodes && epProg.totalEpisodes > 0}
                      <div class="mt-1.5 h-1 w-full max-w-[180px] overflow-hidden rounded-full bg-sky-300/12">
                        <div
                          class="h-full rounded-full bg-gradient-to-r from-emerald-400 to-[#22D3EE]"
                          style={`width: ${Math.min(100, Math.round((epProg.watchedEpisodes.length / epProg.totalEpisodes) * 100))}%`}
                        ></div>
                      </div>
                    {/if}
                  </div>

                  <button
                    type="button"
                    onclick={() => onUpdateStatus(item.id, null)}
                    aria-label={`Remove ${item.title} from watchlist`}
                    class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-[#38BDF8]"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>

                <div class="mt-3 flex items-center gap-1.5">
                  {#each ['Watching', 'Completed', 'Plan to Watch'] as st (st)}
                    <button
                      type="button"
                      onclick={() => onUpdateStatus(item.id, st as WatchStatus)}
                      class="min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors {item.status ===
                      st
                        ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                        : 'bg-[#0D1E42]/80 text-slate-300/80 hover:text-white'}"
                    >
                      {st === 'Plan to Watch' ? 'Queued' : st}
                    </button>
                  {/each}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      {#if entries.length > 0}
        <div class="border-t border-sky-300/15 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-5 sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onclick={exportWatchlist}
            class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] py-2.5 text-xs font-bold tracking-wide text-white uppercase transition-all hover:brightness-110"
          >
            <Download class="h-4 w-4" />
            <span>Export Watchlist JSON</span>
          </button>
        </div>
      {/if}
    </aside>
  </div>
{/if}
