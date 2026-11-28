<script lang="ts">
  import {
    AlertTriangle,
    ExternalLink,
    Globe,
    HelpCircle,
    Play,
    RefreshCw,
    Search,
    ShieldCheck,
  } from 'lucide-svelte';
  import {
    buildOfficialYouTubeSearchUrl,
    cleanAnimeTitleForSearch,
  } from '../shared/streamingHelpers';

  interface Props {
    embedUrl: string;
    youtubeWatchUrl: string;
    title: string;
    providerName: string;
    onSwitchAlternateProvider?: (() => void) | null;
  }

  let {
    embedUrl,
    youtubeWatchUrl,
    title,
    providerName,
    onSwitchAlternateProvider = null,
  }: Props = $props();

  let iframeEl = $state<HTMLIFrameElement | null>(null);
  let embedErrorCode = $state<number | null>(null);
  let showRegionTroubleshooter = $state(false);

  let cleanSearchTitle = $derived(cleanAnimeTitleForSearch(title) || title);
  let regionalYouTubeSearchUrl = $derived(buildOfficialYouTubeSearchUrl(cleanSearchTitle));

  let resolvedIframeSrc = $derived.by(() => {
    try {
      const parsed = new URL(embedUrl);
      parsed.searchParams.set('enablejsapi', '1');
      if (typeof window !== 'undefined' && window.location.origin) {
        parsed.searchParams.set('origin', window.location.origin);
      }
      return parsed.toString();
    } catch {
      return embedUrl;
    }
  });

  $effect(() => {
    void embedUrl;
    embedErrorCode = null;
    showRegionTroubleshooter = false;
  });

  function sendListeningHandshake() {
    try {
      const win = iframeEl?.contentWindow;
      if (!win) return;
      win.postMessage(
        JSON.stringify({ event: 'listening', id: 'exe-yt-player', channel: 'widget' }),
        '*'
      );
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'addEventListener',
          args: ['onError'],
          id: 'exe-yt-player',
        }),
        '*'
      );
    } catch {
      // Ignore cross-origin postMessage timing issues
    }
  }

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onMessage = (event: MessageEvent) => {
      if (
        typeof event.origin === 'string' &&
        !event.origin.includes('youtube.com') &&
        !event.origin.includes('youtube-nocookie.com')
      ) {
        return;
      }
      if (iframeEl && event.source && event.source !== iframeEl.contentWindow) {
        return;
      }
      let payload: { event?: string; info?: number } | null = null;
      if (typeof event.data === 'string') {
        try {
          payload = JSON.parse(event.data) as { event?: string; info?: number };
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === 'object') {
        payload = event.data as { event?: string; info?: number };
      }
      if (!payload) return;

      if (payload.event === 'onError' && typeof payload.info === 'number') {
        embedErrorCode = payload.info;
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  function getErrorMessage(code: number | null): { title: string; desc: string } {
    if (code === 100) {
      return {
        title: 'Video Private or Removed (Error 100)',
        desc: 'The official licensor has removed or marked this video as private. Use regional search below to find active licensed uploads.',
      };
    }
    if (code === 101 || code === 150) {
      return {
        title: 'Territory Locked or Embed Restricted (Error 150)',
        desc: 'Playback is restricted in embedded players or licensed exclusively for specific countries (e.g. Muse Asia, Ani-One, or Crunchyroll regions).',
      };
    }
    return {
      title: `Playback Blocked (Code ${code ?? 'Geo-Restricted'})`,
      desc: 'The publisher restricted this stream based on your location or platform settings.',
    };
  }
</script>

<div class="w-full">
  <div class="relative aspect-[16/9] max-h-[600px] w-full bg-black">
    {#key resolvedIframeSrc}
      <iframe
        bind:this={iframeEl}
        src={resolvedIframeSrc}
        {title}
        onload={sendListeningHandshake}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"
        class="h-full w-full border-0"
      ></iframe>
    {/key}

    <!-- Embed Error Fallback Banner -->
    {#if embedErrorCode !== null || showRegionTroubleshooter}
      {@const errInfo = getErrorMessage(embedErrorCode)}
      <div class="relative z-20 mx-3 mt-3 mb-3 flex flex-col justify-between gap-3.5 rounded-2xl border border-amber-300/40 bg-[#08132B]/98 p-4 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-4 sm:bottom-4 sm:m-0 sm:p-5">
        <div class="flex min-w-0 items-start gap-3">
          <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div class="min-w-0 text-xs leading-relaxed text-slate-200">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-bold text-white sm:text-sm">{errInfo.title}</span>
              <span class="rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300 uppercase">
                Official License Guard
              </span>
            </div>
            <p class="mt-1 text-slate-300/90">
              {errInfo.desc}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1 border-t border-sky-300/10">
          <a
            href={regionalYouTubeSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:brightness-110"
          >
            <Search class="h-3.5 w-3.5" />
            <span>Search Licensed Stream for Your Country</span>
            <ExternalLink class="h-3.5 w-3.5" />
          </a>

          <a
            href={youtubeWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-[#38BDF8] hover:bg-[#163066] hover:text-white"
          >
            <span>Open on YouTube App</span>
            <ExternalLink class="h-3.5 w-3.5" />
          </a>

          {#if onSwitchAlternateProvider}
            <button
              type="button"
              onclick={onSwitchAlternateProvider}
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-[#163066] hover:text-white"
            >
              <RefreshCw class="h-3.5 w-3.5" />
              <span>Try Alternate Free Licensor</span>
            </button>
          {/if}

          {#if showRegionTroubleshooter && embedErrorCode === null}
            <button
              type="button"
              onclick={() => (showRegionTroubleshooter = false)}
              class="inline-flex items-center gap-1 rounded-xl bg-white/5 px-3 py-2 text-xs font-semibold text-slate-400 hover:text-white"
            >
              <span>Dismiss</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <!-- Player Bottom Licensing Advisory & Fallback Strip -->
  <div class="flex flex-wrap items-center justify-between gap-3 border-t border-sky-300/15 bg-[#050C1D] px-4 py-2.5 text-xs text-slate-300/80">
    <div class="flex flex-wrap items-center gap-2">
      <span class="inline-flex items-center gap-1 font-semibold text-emerald-400">
        <ShieldCheck class="h-3.5 w-3.5" />
        <span>Official Rights Holder Stream</span>
      </span>
      <span class="hidden text-slate-600 sm:inline" aria-hidden="true">·</span>
      <span class="hidden text-slate-400 sm:inline">
        Territory licenses are governed by publisher agreements (Muse Asia, Ani-One, Crunchyroll).
      </span>
    </div>

    <div class="flex items-center gap-3">
      <a
        href={regionalYouTubeSearchUrl}
        target="_blank"
        rel="noopener noreferrer"
        title="Search for official streams licensed in your country"
        class="inline-flex items-center gap-1 font-semibold text-[#38BDF8] transition-colors hover:text-white"
      >
        <Search class="h-3 w-3" />
        <span>Search in Your Region</span>
        <ExternalLink class="h-3 w-3" />
      </a>

      <button
        type="button"
        onclick={() => (showRegionTroubleshooter = !showRegionTroubleshooter)}
        class="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 transition-colors hover:text-amber-300"
      >
        <HelpCircle class="h-3 w-3" />
        <span>Video Blocked?</span>
      </button>
    </div>
  </div>
</div>
