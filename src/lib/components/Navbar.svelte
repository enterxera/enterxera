<script lang="ts">
  import {
    Bookmark,
    Building2,
    CalendarDays,
    Compass,
    Home,
    LogIn,
    LogOut,
    Menu,
    Radio,
    Shield,
    User,
    X,
  } from 'lucide-svelte';
  import { fade, fly } from 'svelte/transition';
  import BrandLogo from './BrandLogo.svelte';
  import GlobalSearch from './GlobalSearch.svelte';
  import { lockBodyScroll, portal } from '../actions/portal';
  import { authStore } from '../stores/authStore.svelte';
  import type { AppView } from '../../types/anilist';

  interface Props {
    activeView: AppView;
    solidBackground?: boolean;
    watchlistCount: number;
    onOpenWatchlist: () => void;
    onNavigateView: (view: AppView) => void;
    onSelectAnimeId: (id: number) => void;
    onSearchCatalog: (query: string) => void;
  }

  const NAV_TABS: Array<{ view: AppView; label: string; subtitle: string; icon: typeof Home }> = [
    { view: 'home', label: 'Home', subtitle: 'Featured & top ranked', icon: Home },
    { view: 'releases', label: 'Releases', subtitle: 'Latest episode drops', icon: Radio },
    { view: 'browse', label: 'Browse', subtitle: 'Full catalog & filters', icon: Compass },
    { view: 'calendar', label: 'Calendar', subtitle: 'Weekly simulcast guide', icon: CalendarDays },
    { view: 'studios', label: 'Studios', subtitle: 'Animation houses', icon: Building2 },
  ];

  const INFO_LINKS: Array<{ view: AppView; label: string }> = [
    { view: 'about', label: 'About' },
    { view: 'privacy', label: 'Privacy Policy' },
    { view: 'terms', label: 'Terms of Use' },
    { view: 'dmca', label: 'DMCA' },
    { view: 'contact', label: 'Contact' },
  ];

  let {
    activeView,
    solidBackground = false,
    watchlistCount,
    onOpenWatchlist,
    onNavigateView,
    onSelectAnimeId,
    onSearchCatalog,
  }: Props = $props();

  let scrolled = $state(false);
  let userMenuOpen = $state(false);
  let mobileMenuOpen = $state(false);

  $effect(() => {
    const onScroll = () => {
      scrolled = window.scrollY > 36;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });

  $effect(() => {
    if (!mobileMenuOpen) return;
    return lockBodyScroll();
  });

  function handleMobileNavigate(view: AppView): void {
    mobileMenuOpen = false;
    onNavigateView(view);
  }
</script>

<svelte:window
  onclick={(e) => {
    if (userMenuOpen && !(e.target as HTMLElement).closest('.user-menu-container')) {
      userMenuOpen = false;
    }
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      if (mobileMenuOpen) mobileMenuOpen = false;
      if (userMenuOpen) userMenuOpen = false;
    }
  }}
/>

<header
  class="fixed inset-x-0 top-0 z-40 pt-[max(0.75rem,env(safe-area-inset-top))] md:pt-[env(safe-area-inset-top)] transition-colors duration-200 {scrolled || solidBackground || activeView !== 'home'
    ? 'border-b border-sky-300/15 bg-[#060E20] shadow-[0_10px_36px_rgba(4,12,32,0.75)] md:bg-[#060E20]/90 md:backdrop-blur-xl'
    : 'bg-gradient-to-b from-[#040814]/94 via-[#040814]/65 to-transparent'}"
>
  <div class="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-4 sm:px-5 sm:py-3 lg:gap-6 lg:px-10">
    <!-- Zone 1: Mobile Menu Toggle (Left) + Custom E-X-E Logo + Wordmark -->
    <div class="flex items-center gap-2.5 shrink-0">
      <button
        type="button"
        onclick={() => {
          userMenuOpen = false;
          mobileMenuOpen = !mobileMenuOpen;
        }}
        aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        aria-expanded={mobileMenuOpen}
        aria-controls="mobile-nav-drawer"
        class="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-sky-300/20 bg-[#0A1836]/90 text-sky-100 transition-colors hover:border-[#38BDF8]/55 hover:text-white active:scale-[0.97] md:hidden"
      >
        {#if mobileMenuOpen}
          <X class="h-5 w-5" />
        {:else}
          <Menu class="h-5 w-5" />
        {/if}
      </button>

      <a
        href="/"
        onclick={(e) => {
          e.preventDefault();
          mobileMenuOpen = false;
          onNavigateView('home');
        }}
        class="whitespace-nowrap shrink-0"
      >
        <BrandLogo size={36} showWordmark={true} />
      </a>
    </div>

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

    <!-- Zone 3: Global Search + Watchlist CTA + Google Auth -->
    <div class="flex items-center gap-1.5 shrink-0 sm:gap-2.5 lg:gap-3">
      <GlobalSearch {onSelectAnimeId} {onSearchCatalog} />

      <button
        type="button"
        onclick={() => {
          mobileMenuOpen = false;
          onOpenWatchlist();
        }}
        aria-label={`Open watchlist (${watchlistCount} items)`}
        class="hidden md:inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase whitespace-nowrap shrink-0 shadow-[0_8px_24px_rgba(14,165,233,0.35)] transition-transform duration-150 hover:brightness-110 active:scale-[0.97]"
      >
        <Bookmark class="h-3.5 w-3.5 fill-white" />
        <span>Watchlist</span>
        <span class="font-mono tabular-nums">({watchlistCount})</span>
      </button>

      <!-- Google Auth Profile / Sign In -->
      <div class="user-menu-container relative">
        {#if !authStore.authReady}
          <div class="h-10 w-10 animate-pulse rounded-xl bg-sky-900/30"></div>
        {:else if authStore.user}
          <button
            type="button"
            onclick={() => {
              mobileMenuOpen = false;
              userMenuOpen = !userMenuOpen;
            }}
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
            onclick={() => {
              mobileMenuOpen = false;
              authStore.openAuthModal();
            }}
            aria-label="Sign in"
            class="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-sky-300/30 bg-gradient-to-r from-[#0A1836]/95 to-[#0D214D]/95 px-3 text-xs font-bold text-white whitespace-nowrap shadow-sm transition-all hover:border-[#38BDF8] hover:shadow-[0_0_20px_rgba(56,189,248,0.2)] disabled:opacity-50 sm:px-4"
          >
            <LogIn class="h-4 w-4 text-[#38BDF8]" />
            <span>Sign In</span>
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
</header>

{#if mobileMenuOpen}
  <div
    use:portal
    id="mobile-nav-drawer"
    role="dialog"
    aria-modal="true"
    aria-label="Mobile navigation menu"
    class="fixed inset-0 z-50 flex justify-start md:hidden"
  >
    <!-- Scrim Backdrop -->
    <button
      type="button"
      transition:fade={{ duration: 160 }}
      aria-label="Close navigation menu"
      onclick={() => (mobileMenuOpen = false)}
      class="absolute inset-0 bg-[#020612]/80 backdrop-blur-sm"
    ></button>

    <!-- Slide-Over Navigation Panel -->
    <nav
      aria-label="Mobile navigation"
      transition:fly={{ x: -280, duration: 200 }}
      class="relative z-10 flex h-full w-[min(84vw,340px)] flex-col border-r border-sky-300/20 bg-[#060E20] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-[20px_0_60px_rgba(2,8,24,0.85)]"
    >
      <div class="flex items-center justify-between border-b border-sky-300/15 px-5 py-4">
        <a
          href="/"
          onclick={(e) => {
            e.preventDefault();
            handleMobileNavigate('home');
          }}
        >
          <BrandLogo size={32} showWordmark={true} />
        </a>

        <button
          type="button"
          onclick={() => (mobileMenuOpen = false)}
          aria-label="Close navigation menu"
          class="flex h-11 w-11 items-center justify-center rounded-xl border border-sky-300/20 bg-[#0A1836] text-slate-200 transition-colors hover:border-[#38BDF8]/55 hover:text-white"
        >
          <X class="h-5 w-5" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-4 py-5">
        <p class="px-2 pb-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Explore
        </p>

        <ul class="space-y-1.5">
          {#each NAV_TABS as tab (tab.view)}
            {@const isActive = activeView === tab.view}
            {@const Icon = tab.icon}
            <li>
              <a
                href={tab.view === 'home' ? '/' : `/${tab.view}`}
                aria-current={isActive ? 'page' : undefined}
                onclick={(e) => {
                  e.preventDefault();
                  handleMobileNavigate(tab.view);
                }}
                class="flex min-h-[50px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 transition-colors {isActive
                  ? 'border border-cyan-300/35 bg-gradient-to-r from-[#2563EB]/25 to-[#06B6D4]/20 text-white'
                  : 'border border-transparent text-slate-200/85 hover:bg-white/5 hover:text-white'}"
              >
                <span
                  class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl {isActive
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
                    : 'bg-[#0A1836] text-slate-300'}"
                >
                  <Icon class="h-4 w-4" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm font-semibold whitespace-nowrap">{tab.label}</span>
                  <span class="block truncate text-xs text-slate-400">{tab.subtitle}</span>
                </span>
              </a>
            </li>
          {/each}
        </ul>

        <div class="mt-6 border-t border-sky-300/12 pt-5">
          <button
            type="button"
            onclick={() => {
              mobileMenuOpen = false;
              onOpenWatchlist();
            }}
            class="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-sky-300/20 bg-[#0A1836] px-4 py-3 text-sm font-semibold text-white transition-colors hover:border-[#38BDF8]/50"
          >
            <span class="flex items-center gap-3">
              <Bookmark class="h-4 w-4 text-[#38BDF8]" />
              <span>My Watchlist</span>
            </span>
            <span class="font-mono text-xs text-[#38BDF8] tabular-nums">{watchlistCount}</span>
          </button>
        </div>
      </div>

      <div class="border-t border-sky-300/12 px-5 py-4">
        <p class="pb-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Information
        </p>
        <div class="grid grid-cols-2 gap-x-4 gap-y-2">
          {#each INFO_LINKS as info (info.view)}
            {@const isInfoActive = activeView === info.view}
            <a
              href={`/${info.view}`}
              aria-current={isInfoActive ? 'page' : undefined}
              onclick={(e) => {
                e.preventDefault();
                handleMobileNavigate(info.view);
              }}
              class="py-1.5 text-xs font-medium whitespace-nowrap transition-colors {isInfoActive
                ? 'text-[#38BDF8]'
                : 'text-slate-300/80 hover:text-white'}"
            >
              {info.label}
            </a>
          {/each}
        </div>
      </div>
    </nav>
  </div>
{/if}
