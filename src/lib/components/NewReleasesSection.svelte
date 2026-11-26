<script lang="ts">
  import {
    Check,
    Clock,
    Code2,
    Copy,
    ExternalLink,
    Film,
    Link2,
    RefreshCw,
    Search,
    Sparkles,
    X,
  } from 'lucide-svelte';
  import { reveal } from '../actions/reveal';
  import {
    formatExactLocalReleaseTime,
    formatRelativeElapsed,
    getBrowserTimeZoneInfo,
  } from '../utils/localTime';
  import type { NewReleaseItem, NewReleasesResponse } from '../../types/anilist';

  interface Props {
    onSelectAnimeId: (id: number) => void;
  }

  let { onSelectAnimeId }: Props = $props();

  const SCRIPT_URL_STORAGE_KEY = 'enterxera_nyaa_script_url_v1';

  const APPS_SCRIPT_SNIPPET = `function doGet(e) {
  var c = (e && e.parameter && e.parameter.c) ? e.parameter.c : '1_2';
  var f = (e && e.parameter && e.parameter.f) ? e.parameter.f : '0';
  var u = (e && e.parameter && e.parameter.u) ? '&u=' + encodeURIComponent(e.parameter.u) : '';
  var rssUrl = 'https://nyaa.si/?page=rss&c=' + encodeURIComponent(c) + '&f=' + encodeURIComponent(f) + u;
  var xmlText = UrlFetchApp.fetch(rssUrl, { muteHttpExceptions: true, followRedirects: true }).getContentText();
  if (e && e.parameter && e.parameter.format === 'json') {
    var doc = XmlService.parse(xmlText);
    var channel = doc.getRootElement().getChild('channel');
    var nyaaNs = XmlService.getNamespace('nyaa', 'https://nyaa.si/xmlns/nyaa');
    var items = channel.getChildren('item').map(function(item) {
      return {
        title: item.getChildText('title') || '',
        guid: item.getChildText('guid') || '',
        pubDate: item.getChildText('pubDate') || '',
        category: item.getChildText('category', nyaaNs) || ''
      };
    });
    return ContentService.createTextOutput(JSON.stringify({ items: items })).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(xmlText).setMimeType(ContentService.MimeType.XML);
}`;

  let releases = $state<NewReleaseItem[]>([]);
  let loading = $state(true);
  let refreshing = $state(false);
  let errorMsg = $state<string | null>(null);
  let viaSource = $state<'apps-script' | 'nyaa-direct'>('nyaa-direct');
  let scriptConfigured = $state(false);
  let updatedAt = $state<string | null>(null);

  let activeFilter = $state<'all' | '24h' | 'matched'>('all');
  let searchFilter = $state('');
  let visibleCount = $state(12);
  let imageErrors = $state<Record<string, boolean>>({});

  let configOpen = $state(false);
  let savedScriptUrl = $state('');
  let draftScriptUrl = $state('');
  let scriptInputError = $state<string | null>(null);
  let copiedScript = $state(false);

  let nowMs = $state(Date.now());
  const tzInfo = getBrowserTimeZoneInfo();

  async function fetchReleases(force = false, overrideScriptUrl?: string) {
    if (releases.length === 0) {
      loading = true;
    } else {
      refreshing = true;
    }
    errorMsg = null;

    try {
      const params = new URLSearchParams({
        c: '1_2',
        f: '0',
        u: 'Erai-raws',
        limit: '75',
      });
      if (force) params.set('refresh', '1');
      const activeUrl =
        overrideScriptUrl !== undefined ? overrideScriptUrl : savedScriptUrl;
      if (activeUrl.trim()) {
        params.set('scriptUrl', activeUrl.trim());
      }

      const requestReleases = async (): Promise<NewReleasesResponse> => {
        const res = await fetch(`/api/releases?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        });
        const rawText = await res.text();
        const trimmed = rawText.trim();
        if (!trimmed.startsWith('{')) {
          const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
          const pageTitle = titleMatch ? titleMatch[1].trim() : 'HTML page';
          const isCookieCheck =
            res.url.includes('__cookie_check') || /cookie\s*check/i.test(pageTitle);
          const isWarmup = /starting\s*server/i.test(pageTitle);
          const err = new Error(
            isCookieCheck
              ? 'Preview session cookie expired (Cookie check). Click Reload Page to refresh your session.'
              : isWarmup
                ? `__WARMUP__:${res.status}`
                : `Release API returned "${pageTitle}" (HTTP ${res.status}) instead of JSON.`
          );
          if (isCookieCheck) {
            err.name = 'CookieCheckError';
          }
          throw err;
        }
        const parsed = JSON.parse(trimmed) as NewReleasesResponse & { error?: string };
        if (!res.ok) {
          throw new Error(parsed.error || `Feed error (${res.status})`);
        }
        return parsed;
      };

      let body: NewReleasesResponse | null = null;
      const retryDelays = [1200, 2200];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          body = await requestReleases();
          break;
        } catch (err) {
          const isWarmup = err instanceof Error && err.message.startsWith('__WARMUP__:');
          if (isWarmup && attempt < retryDelays.length) {
            await new Promise((r) => setTimeout(r, retryDelays[attempt]));
            continue;
          }
          if (isWarmup) {
            throw new Error(
              'Server is still warming up. Please wait a moment and click Retry Sync.'
            );
          }
          throw err;
        }
      }

      if (!body) {
        throw new Error('Unable to load new episode releases');
      }

      releases = body.items;
      viaSource = body.via;
      scriptConfigured = body.scriptConfigured;
      updatedAt = body.updatedAt;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Unable to load new episode releases';
    } finally {
      loading = false;
      refreshing = false;
    }
  }

  $effect(() => {
    let initialScript = '';
    try {
      const stored = localStorage.getItem(SCRIPT_URL_STORAGE_KEY);
      if (stored) {
        initialScript = stored;
        savedScriptUrl = stored;
        draftScriptUrl = stored;
      }
    } catch {
      // Ignore storage errors
    }

    void fetchReleases(false, initialScript);

    const interval = setInterval(() => {
      void fetchReleases(false);
    }, 3 * 60 * 1000);

    const clockTick = setInterval(() => {
      nowMs = Date.now();
    }, 30 * 1000);

    return () => {
      clearInterval(interval);
      clearInterval(clockTick);
    };
  });

  function applyScriptUrl(e: SubmitEvent) {
    e.preventDefault();
    scriptInputError = null;
    const trimmed = draftScriptUrl.trim();

    if (!trimmed) {
      savedScriptUrl = '';
      try {
        localStorage.removeItem(SCRIPT_URL_STORAGE_KEY);
      } catch {
        // Ignore
      }
      configOpen = false;
      void fetchReleases(true, '');
      return;
    }

    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol !== 'https:' ||
        (parsed.hostname !== 'script.google.com' &&
          parsed.hostname !== 'script.googleusercontent.com')
      ) {
        scriptInputError = 'URL must start with https://script.google.com/...';
        return;
      }
    } catch {
      scriptInputError = 'Please enter a valid https://script.google.com/... URL';
      return;
    }

    savedScriptUrl = trimmed;
    try {
      localStorage.setItem(SCRIPT_URL_STORAGE_KEY, trimmed);
    } catch {
      // Ignore
    }
    configOpen = false;
    void fetchReleases(true, trimmed);
  }

  async function copyAppsScriptCode() {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_SNIPPET);
      copiedScript = true;
      setTimeout(() => (copiedScript = false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  }

  let filteredReleases = $derived.by(() => {
    const q = searchFilter.trim().toLowerCase();
    const dayCutoff = Date.now() - 24 * 60 * 60 * 1000;
    return releases.filter((item) => {
      if (activeFilter === '24h' && item.publishedAt < dayCutoff) {
        return false;
      }
      if (activeFilter === 'matched' && !item.anime?.id) {
        return false;
      }
      if (q) {
        const hay = `${item.mainSeriesTitle} ${item.animeTitle} ${item.anime?.title ?? ''} ${item.anime?.romajiTitle ?? ''} ${item.episodeTitle ?? ''} ${item.seasonLabel ?? ''} ${item.partLabel ?? ''} ${item.anime?.id ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  let visibleReleases = $derived(filteredReleases.slice(0, visibleCount));
</script>

<section id="releases" use:reveal class="relative py-12 lg:py-16">
  <div class="mx-auto max-w-[1440px] px-6 lg:px-10">
    <!-- Section Header -->
    <div class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
      <div>
        <div class="flex flex-wrap items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <span>Episode Release Tracker</span>
          <span aria-hidden="true">·</span>
          <span>
            {viaSource === 'apps-script'
              ? 'Synced via script.google.com'
              : 'Live RSS Sync'}
          </span>
          {#if releases.length > 0}
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">{releases.length} Unique Episodes</span>
          {/if}
        </div>
        <h2 class="mt-1.5 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Latest Episode Drops
        </h2>
        <p class="mt-1 max-w-2xl text-sm text-slate-300/65">
          Deduplicated episode schedule with exact release timestamps, main series hierarchy, season &amp; part structure, episode titles, stills, and verified AniList IDs.
        </p>
      </div>

      <!-- Actions & Apps Script Connector -->
      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onclick={() => {
            draftScriptUrl = savedScriptUrl;
            scriptInputError = null;
            configOpen = !configOpen;
          }}
          class="inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors {scriptConfigured
            ? 'border-cyan-400/40 bg-cyan-500/15 text-[#38BDF8] hover:bg-cyan-500/25'
            : 'border-sky-300/20 bg-[#0A1428]/80 text-slate-200 hover:border-[#38BDF8]/50 hover:text-white'}"
        >
          <Link2 class="h-3.5 w-3.5" />
          <span>{scriptConfigured ? 'script.google.com Connected' : 'Connect script.google.com'}</span>
        </button>

        <button
          type="button"
          onclick={() => fetchReleases(true)}
          disabled={refreshing}
          class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.3)] transition-all hover:brightness-110 disabled:opacity-60"
        >
          <RefreshCw class="h-3.5 w-3.5 {refreshing ? 'animate-spin' : ''}" />
          <span>{refreshing ? 'Updating' : 'Refresh Feed'}</span>
        </button>
      </div>
    </div>

    <!-- Collapsible Google Apps Script Relay Setup Panel -->
    {#if configOpen}
      <div class="mt-5 rounded-2xl border border-sky-300/25 bg-[#08132B]/90 p-5 shadow-[0_20px_50px_rgba(2,6,23,0.85)] backdrop-blur-2xl">
        <div class="flex items-start justify-between gap-4">
          <div>
            <h3 class="flex items-center gap-2 font-display text-base font-bold text-white">
              <Code2 class="h-4 w-4 text-[#38BDF8]" />
              <span>Google Apps Script RSS Relay (script.google.com)</span>
            </h3>
            <p class="mt-1 text-xs leading-relaxed text-slate-300/75">
              Deploy the proxy script below as a Web App on <span class="font-mono text-[#38BDF8]">script.google.com</span> (Execute as: Me · Access: Anyone) and paste the <span class="font-mono text-slate-200">/exec</span> URL here, or set <span class="font-mono text-slate-200">NYAA_APPS_SCRIPT_URL</span> in your server environment.
            </p>
          </div>
          <button
            type="button"
            onclick={() => (configOpen = false)}
            aria-label="Close Apps Script setup"
            class="rounded-lg p-1.5 text-slate-400 hover:bg-sky-300/15 hover:text-white"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form onsubmit={applyScriptUrl} class="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="url"
            bind:value={draftScriptUrl}
            placeholder="https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec"
            class="flex-1 rounded-xl border border-sky-300/25 bg-[#040B1B] px-3.5 py-2.5 font-mono text-xs text-white placeholder-slate-500 focus:border-[#38BDF8]"
          />
          <button
            type="submit"
            class="rounded-xl bg-[#0EA5E9] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase transition-colors hover:bg-[#38BDF8]"
          >
            Save &amp; Sync
          </button>
          <button
            type="button"
            onclick={copyAppsScriptCode}
            class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0D1E42]/80 px-4 py-2.5 text-xs font-semibold text-slate-200 transition-colors hover:border-[#38BDF8]/50 hover:text-white"
          >
            {#if copiedScript}
              <Check class="h-3.5 w-3.5 text-[#22D3EE]" />
              <span>Copied .gs Script</span>
            {:else}
              <Copy class="h-3.5 w-3.5" />
              <span>Copy Apps Script</span>
            {/if}
          </button>
        </form>
        {#if scriptInputError}
          <p class="mt-2 text-xs text-rose-300">{scriptInputError}</p>
        {/if}
      </div>
    {/if}

    <!-- Filter & Search Bar -->
    <div class="mt-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
      <div class="flex flex-wrap items-center gap-1.5">
        {#each [
          { key: 'all', label: `All Episodes (${releases.length})` },
          { key: '24h', label: 'Last 24 Hours' },
          { key: 'matched', label: 'AniList Resolved' },
        ] as tab (tab.key)}
          <button
            type="button"
            onclick={() => {
              activeFilter = tab.key as typeof activeFilter;
              visibleCount = 12;
            }}
            class="rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors {activeFilter ===
            tab.key
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
              : 'border border-sky-300/15 bg-[#09152E]/70 text-slate-300 hover:border-sky-300/35 hover:text-white'}"
          >
            {tab.label}
          </button>
        {/each}
      </div>

      <div class="flex items-center gap-3">
        <span
          title={`Detected browser timezone: ${tzInfo.timeZone}`}
          class="hidden items-center gap-1.5 font-mono text-[11px] text-slate-300 lg:inline-flex"
        >
          <Clock class="h-3 w-3 text-[#38BDF8]" />
          <span>{tzInfo.cityLabel} ({tzInfo.shortName})</span>
        </span>
        {#if updatedAt}
          <span class="hidden items-center gap-1.5 font-mono text-[11px] text-slate-400 xl:inline-flex">
            · Synced {formatRelativeElapsed(Date.parse(updatedAt), nowMs)}
          </span>
        {/if}

        <div class="relative w-full sm:w-64">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
          <input
            type="text"
            bind:value={searchFilter}
            placeholder="Search series, episode or AniList ID..."
            aria-label="Filter released episodes"
            class="w-full rounded-xl border border-sky-300/20 bg-[#09152E]/80 py-2 pr-8 pl-9 text-xs text-white placeholder-slate-400 focus:border-[#38BDF8]/60"
          />
          {#if searchFilter}
            <button
              type="button"
              onclick={() => (searchFilter = '')}
              aria-label="Clear filter"
              class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>
      </div>
    </div>

    <!-- Episode Cards Grid -->
    {#if errorMsg && releases.length === 0}
      <div class="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-rose-400/25 bg-[#121629]/80 p-5 sm:flex-row sm:items-center">
        <div>
          <p class="text-sm font-semibold text-rose-200">Unable to sync Episode Releases feed</p>
          <p class="mt-0.5 text-xs text-slate-300/75">{errorMsg}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          {#if /cookie check|reload page/i.test(errorMsg)}
            <button
              type="button"
              onclick={() => window.location.reload()}
              class="rounded-xl border border-cyan-300/35 bg-[#0D1E42] px-4 py-2 text-xs font-bold text-[#38BDF8] uppercase transition-colors hover:bg-[#163066] hover:text-white"
            >
              Reload Page
            </button>
          {/if}
          <button
            type="button"
            onclick={() => fetchReleases(true)}
            class="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white uppercase hover:bg-[#38BDF8]"
          >
            Retry Sync
          </button>
        </div>
      </div>
    {:else if loading && releases.length === 0}
      <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {#each [1, 2, 3, 4, 5, 6] as sk (sk)}
          <div class="overflow-hidden rounded-2xl border border-sky-300/12 bg-[#081228]/70">
            <div class="aspect-video w-full animate-pulse bg-sky-300/10"></div>
            <div class="space-y-2.5 p-4">
              <div class="h-3.5 w-32 animate-pulse rounded bg-sky-300/10"></div>
              <div class="h-4 w-4/5 animate-pulse rounded bg-sky-300/10"></div>
              <div class="h-3 w-3/5 animate-pulse rounded bg-sky-300/10"></div>
            </div>
          </div>
        {/each}
      </div>
    {:else if visibleReleases.length === 0}
      <div class="mt-6 rounded-2xl border border-sky-300/15 bg-[#081228]/60 px-6 py-10 text-center">
        <p class="text-sm text-slate-300">No episodes match your current filter.</p>
        <button
          type="button"
          onclick={() => {
            activeFilter = 'all';
            searchFilter = '';
          }}
          class="mt-3 text-xs font-bold text-[#38BDF8] uppercase hover:underline"
        >
          Reset Filters
        </button>
      </div>
    {:else}
      <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {#each visibleReleases as item (item.id)}
          {@const thumbUrl = item.episodeThumbnail || item.anime?.bannerImage || item.anime?.coverImage || null}
          <article
            class="group flex flex-col overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/80 shadow-[0_14px_36px_rgba(3,10,28,0.6)] backdrop-blur-xl transition-colors duration-200 hover:border-cyan-300/45 hover:bg-[#0B1936]/90"
          >
            <!-- 16:9 Episode Thumbnail -->
            <button
              type="button"
              onclick={() => item.anime?.id && onSelectAnimeId(item.anime.id)}
              disabled={!item.anime?.id}
              aria-label={`Open ${item.mainSeriesTitle}`}
              class="relative aspect-video w-full overflow-hidden bg-[#050C1D] text-left {item.anime?.id
                ? 'cursor-pointer'
                : 'cursor-default'}"
            >
              {#if thumbUrl && !imageErrors[item.id]}
                <img
                  src={thumbUrl}
                  alt={`${item.mainSeriesTitle} ${item.episodeLabel ?? ''}`}
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  onerror={() => (imageErrors[item.id] = true)}
                  class="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              {:else}
                <div
                  class="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center"
                  style={`background: linear-gradient(145deg, ${item.anime?.coverColor || '#1E3A8A'}, #040814);`}
                >
                  <Film class="h-8 w-8 text-sky-300/65" />
                  <span class="line-clamp-1 font-display text-xs font-semibold text-sky-100/80">
                    {item.mainSeriesTitle}
                  </span>
                </div>
              {/if}

              <!-- Subtle top/bottom vignette -->
              <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814]/95 via-[#040814]/20 to-[#040814]/45"></div>

              <!-- Episode Number Badge (Top Left) -->
              {#if item.episodeLabel}
                <span class="absolute top-3 left-3 rounded-lg bg-[#040814]/85 px-2.5 py-1 font-mono text-xs font-bold tracking-wider text-[#38BDF8] ring-1 ring-sky-300/30 backdrop-blur-md tabular-nums">
                  {item.episodeLabel}
                </span>
              {/if}

              <!-- Elapsed Time Badge (Top Right) -->
              <span class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-[#040814]/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30 backdrop-blur-md tabular-nums">
                <Clock class="h-3 w-3" />
                {formatRelativeElapsed(item.publishedAt, nowMs)}
              </span>

              <!-- Episode Title Overlay at Bottom of Thumbnail -->
              <div class="absolute inset-x-0 bottom-0 px-3.5 pb-3 pt-6">
                <div class="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-300/85 uppercase">
                  <span>{item.seasonLabel || 'Season 1'}</span>
                  {#if item.partLabel}
                    <span class="text-[#38BDF8]" aria-hidden="true">·</span>
                    <span class="text-[#38BDF8]">{item.partLabel}</span>
                  {/if}
                </div>
                <p class="mt-0.5 line-clamp-1 font-display text-sm font-bold text-white drop-shadow-sm">
                  {#if item.episodeTitle}
                    {item.episodeTitle}
                  {:else if item.episodeNumber !== null}
                    Episode {String(item.episodeNumber).padStart(2, '0')}
                  {:else}
                    {item.episodeLabel || 'New Release'}
                  {/if}
                </p>
              </div>
            </button>

            <!-- Structured Series & Release Info -->
            <div class="flex flex-1 flex-col justify-between p-4">
              <div>
                <div class="text-[11px] font-bold tracking-[0.12em] text-slate-400 uppercase">
                  Main Series
                </div>
                {#if item.anime?.id}
                  <button
                    type="button"
                    onclick={() => item.anime && onSelectAnimeId(item.anime.id)}
                    class="mt-0.5 line-clamp-1 text-left font-display text-base font-bold text-white transition-colors hover:text-[#38BDF8]"
                  >
                    {item.mainSeriesTitle}
                  </button>
                {:else}
                  <h3 class="mt-0.5 line-clamp-1 font-display text-base font-bold text-white">
                    {item.mainSeriesTitle}
                  </h3>
                {/if}

                <!-- Season & Part Structured Breakdown -->
                <div class="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-sky-300/12 bg-[#050D20]/75 px-3 py-2 text-xs">
                  <div>
                    <div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Season
                    </div>
                    <div class="mt-0.5 font-semibold text-slate-100">
                      {item.seasonLabel || 'Season 1'}
                    </div>
                  </div>
                  <div>
                    <div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Part
                    </div>
                    <div class="mt-0.5 font-semibold {item.partLabel ? 'text-[#38BDF8]' : 'text-slate-400'}">
                      {item.partLabel || 'Full / Single Part'}
                    </div>
                  </div>
                </div>
              </div>

              <!-- Release Time & Verified AniList ID Footer -->
              <div class="mt-3.5 flex items-center justify-between gap-2 border-t border-sky-300/10 pt-3 text-xs">
                <div
                  title={`${tzInfo.timeZone} (${tzInfo.shortName})`}
                  class="flex items-center gap-1.5 font-mono text-[11px] text-slate-300 tabular-nums"
                >
                  <Clock class="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>{formatExactLocalReleaseTime(item.publishedAt, nowMs)}</span>
                </div>

                {#if item.anime?.id}
                  <a
                    href={`https://anilist.co/anime/${item.anime.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={item.anime.title}
                    class="inline-flex items-center gap-1 rounded-lg bg-sky-400/10 px-2 py-1 font-mono text-[11px] font-semibold text-[#38BDF8] transition-colors hover:bg-[#0EA5E9] hover:text-white tabular-nums"
                  >
                    <span>AniList #{item.anime.id}</span>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                {:else}
                  <span class="font-mono text-[11px] text-slate-500">
                    Unlinked
                  </span>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>

      {#if filteredReleases.length > 12}
        <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
          {#if visibleCount < filteredReleases.length}
            <button
              type="button"
              onclick={() => (visibleCount = Math.min(filteredReleases.length, visibleCount + 18))}
              class="inline-flex items-center gap-2 rounded-xl border border-sky-300/20 bg-[#0A1428]/80 px-5 py-2.5 text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:border-[#38BDF8]/50 hover:text-white"
            >
              <span>Load More ({Math.min(18, filteredReleases.length - visibleCount)}+)</span>
            </button>
            <button
              type="button"
              onclick={() => (visibleCount = filteredReleases.length)}
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.28)] transition-all hover:brightness-110"
            >
              <Sparkles class="h-3.5 w-3.5" />
              <span>Show All {filteredReleases.length} Episodes</span>
            </button>
          {:else}
            <button
              type="button"
              onclick={() => (visibleCount = 12)}
              class="inline-flex items-center gap-2 rounded-xl border border-sky-300/20 bg-[#0A1428]/80 px-6 py-2.5 text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:border-[#38BDF8]/50 hover:text-white"
            >
              <span>Collapse to Top 12</span>
            </button>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</section>
