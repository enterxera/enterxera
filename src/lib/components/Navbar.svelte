<script lang="ts">
  import { Bookmark, LogIn, LogOut, Shield, User, Sparkles } from 'lucide-svelte';
  import BrandLogo from './BrandLogo.svelte';
  import GlobalSearch from './GlobalSearch.svelte';
  import { authStore } from '../stores/authStore.svelte';
  import type { AppView } from '../../types/anilist';

  interface Props {
    activeView: AppView;
    watchlistCount: number;
    onOpenWatchlist: () => void;
    onNavigateView: (view: AppView) => void;
    onSelectAnimeId: (id: number) => void;
    onSearchCatalog: (query: string) => void;
  }

  const NAV_TABS: Array<{ view: AppView; label: string }> = [
    { view: 'home', label: 'Home' },
    { view: 'releases', label: 'Releases' },
    { view: 'browse', label: 'Browse' },
    { view: 'calendar', label: 'Calendar' },
    { view: 'studios', label: 'Studios' },
    { view: 'community', label: 'Community' },
  ];

  let {
    activeView,
    watchlistCount,
    onOpenWatchlist,
    onNavigateView,
    onSelectAnimeId,
    onSearchCatalog,
  }: Props = $props();

  let scrolled = $state(false);
  let userMenuOpen = $state(false);

  $effect(() => {
    const onScroll = () => {
      scrolled = window.scrollY > 36;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
</script>

<svelte:window
  onclick={(e) => {
    if (userMenuOpen && !(e.target as HTMLElement).closest('.user-menu-container')) {
      userMenuOpen = false;
    }
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape' && userMenuOpen) {
      userMenuOpen = false;
    }
  }}
/>

<header
  class="fixed inset-x-0 top-0 z-40 pt-[env(safe-area-inset-top)] transition-colors duration-200 {scrolled || activeView !== 'home'
    ? 'border-b border-sky-300/15 bg-[#060E20]/96 shadow-[0_10px_36px_rgba(4,12,32,0.75)] md:bg-[#060E20]/88 md:backdrop-blur-xl'
    : 'bg-gradient-to-b from-[#040814]/94 via-[#040814]/65 to-transparent'}"
>
  <div class="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-4 sm:px-5 sm:py-3 lg:gap-6 lg:px-10">
    <!-- Zone 1: Custom E-X-E Logo + Wordmark -->
    <a
      href="/"
      onclick={(e) => {
        e.preventDefault();
        onNavigateView('home');
      }}
      class="whitespace-nowrap shrink-0"
    >
      <BrandLogo size={36} showWordmark={true} />
    </a>

    <!-- Zone 2: Dedicated Multi-Page Navigation (Desktop) -->
    <nav
      aria-label="Primary navigation"
      class="hidden md:flex items-center gap-6 text-sm font-medium lg:gap-8"
    >
      {#each NAV_TABS as tab (tab.view)}
        {@const isActive = activeView === tab.view}
        <a
          href={tab.view === 'home' ? '/' : `/${tab.view}`}
          aria-current={isActive ? 'page' : undefined}
          onclick={(e) => {
            e.preventDefault();
            onNavigateView(tab.view);
          }}
          class="relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:bg-gradient-to-r after:from-[#2563EB] after:to-[#22D3EE] after:transition-transform after:duration-200 {isActive
            ? 'font-semibold text-white after:scale-x-100'
            : 'text-slate-200/75 hover:text-white after:scale-x-0 hover:after:scale-x-100'}"
        >
          {tab.label}
        </a>
      {/each}
    </nav>

    <!-- Zone 3: Global Search + Blue Glassy Watchlist CTA + Google Auth -->
    <div class="flex items-center gap-2 shrink-0 sm:gap-2.5 lg:gap-3">
      <GlobalSearch {onSelectAnimeId} {onSearchCatalog} />

      <button
        type="button"
        onclick={onOpenWatchlist}
        aria-label={`Open watchlist (${watchlistCount} items)`}
        class="inline-flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-3 text-xs font-bold tracking-wide text-white uppercase whitespace-nowrap shrink-0 shadow-[0_8px_24px_rgba(14,165,233,0.35)] transition-transform duration-150 hover:brightness-110 active:scale-[0.97] sm:h-auto sm:gap-2 sm:px-4 sm:py-2"
      >
        <Bookmark class="h-3.5 w-3.5 fill-white" />
        <span class="hidden sm:inline">Watchlist</span>
        <span class="font-mono tabular-nums">({watchlistCount})</span>
      </button>

      <!-- Google Auth Profile / Sign In -->
      <div class="user-menu-container relative">
        {#if !authStore.authReady}
          <div class="h-10 w-10 animate-pulse rounded-xl bg-sky-900/30"></div>
        {:else if authStore.user}
          <button
            type="button"
            onclick={() => (userMenuOpen = !userMenuOpen)}
            aria-label="Open user account menu"
            class="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-sky-300/30 bg-[#0A1836] transition-transform hover:scale-105"
          >
            {#if authStore.user.photoURL}
              <img
                src={authStore.user.photoURL}
                alt=""
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover"
              />
            {:else}
              <User class="h-4 w-4 text-[#38BDF8]" />
            {/if}
          </button>

          {#if userMenuOpen}
            <div class="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-sky-300/20 bg-[#08132B]/96 p-3 shadow-2xl backdrop-blur-xl">
              <div class="flex items-center gap-3 border-b border-sky-300/15 pb-3">
                <div class="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-[#050D22]">
                  {#if authStore.user.photoURL}
                    <img src={authStore.user.photoURL} alt="" class="h-full w-full object-cover" />
                  {:else}
                    <User class="h-5 w-5 m-auto text-[#38BDF8]" />
                  {/if}
                </div>
                <div class="min-w-0 flex-1">
                  <div class="truncate text-xs font-bold text-white">
                    {authStore.user.displayName || 'Anime Fan'}
                  </div>
                  <div class="truncate font-mono text-[10px] text-slate-400">
                    {authStore.user.email}
                  </div>
                </div>
              </div>

              <div class="mt-2 space-y-1">
                {#if authStore.isAdmin}
                  <div class="flex items-center gap-2 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300">
                    <Shield class="h-3.5 w-3.5" />
                    <span>Admin Access Granted</span>
                  </div>
                {/if}

                <button
                  type="button"
                  onclick={() => {
                    userMenuOpen = false;
                    onNavigateView('community');
                  }}
                  class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/5 hover:text-[#38BDF8]"
                >
                  <Sparkles class="h-4 w-4 text-[#38BDF8]" />
                  <span>Community Studio &amp; Submissions</span>
                </button>

                <button
                  type="button"
                  onclick={() => {
                    userMenuOpen = false;
                    void authStore.signOut();
                  }}
                  class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/10"
                >
                  <LogOut class="h-4 w-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          {/if}
        {:else}
          <button
            type="button"
            disabled={authStore.signingIn}
            onclick={() => authStore.openAuthModal()}
            class="inline-flex h-10 items-center gap-2 rounded-xl border border-sky-300/30 bg-gradient-to-r from-[#0A1836]/95 to-[#0D214D]/95 px-4 text-xs font-bold text-white shadow-sm transition-all hover:border-[#38BDF8] hover:shadow-[0_0_20px_rgba(56,189,248,0.2)] disabled:opacity-50"
          >
            <LogIn class="h-4 w-4 text-[#38BDF8]" />
            <span class="hidden sm:inline">Sign In</span>
          </button>
          {#if authStore.authError}
            <div class="absolute right-0 z-50 mt-2 w-72 rounded-xl border border-rose-400/35 bg-[#08132B]/96 px-3 py-2 text-[11px] font-medium text-rose-200 shadow-2xl backdrop-blur-xl">
              {authStore.authError}
            </div>
          {/if}
        {/if}
      </div>
    </div>
  </div>

  <!-- Compact Mobile Navigation Strip -->
  <nav
    aria-label="Mobile navigation"
    class="flex md:hidden items-center justify-between gap-1 overflow-x-auto overscroll-x-contain border-t border-sky-300/10 bg-[#040814]/96 px-3 py-1.5 no-scrollbar sm:justify-start sm:gap-1.5 sm:px-4 sm:py-2"
  >
    {#each NAV_TABS as tab (tab.view)}
      {@const isActive = activeView === tab.view}
      <button
        type="button"
        aria-current={isActive ? 'page' : undefined}
        onclick={() => onNavigateView(tab.view)}
        class="min-h-[38px] shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold tracking-wide transition-colors {isActive
          ? 'bg-gradient-to-r from-[#2563EB]/30 to-[#06B6D4]/25 text-white ring-1 ring-cyan-300/40'
          : 'text-slate-300/80 hover:bg-white/5 hover:text-white'}"
      >
        {tab.label}
      </button>
    {/each}
  </nav>
</header>
