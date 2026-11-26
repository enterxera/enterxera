<script lang="ts">
  import {
    AlertTriangle,
    ExternalLink,
    Globe,
    Loader2,
    RefreshCw,
    ShieldCheck,
    SlidersHorizontal,
  } from 'lucide-svelte';
  import { fetchSingaporeStream } from '../anilistClient';
  import type {
    RegionStatusResponse,
    SingaporeModePreference,
    SingaporeStreamResponse,
  } from '../../types/anilist';

  interface Props {
    embedUrl: string;
    youtubeWatchUrl: string;
    title: string;
    providerName: string;
    singaporeMode: boolean;
    singaporeModePref: SingaporeModePreference;
    regionInfo: RegionStatusResponse | null;
    onChangeSingaporeMode: (pref: SingaporeModePreference) => void;
    onSwitchAlternateProvider?: (() => void) | null;
  }

  let {
    embedUrl,
    youtubeWatchUrl,
    title,
    providerName,
    singaporeMode,
    singaporeModePref,
    regionInfo,
    onChangeSingaporeMode,
    onSwitchAlternateProvider = null,
  }: Props = $props();

  let iframeEl = $state<HTMLIFrameElement | null>(null);
  let embedErrorCode = $state<number | null>(null);
  let sgOptionsOpen = $state(false);
  let loadingSgStream = $state(false);
  let sgStream = $state<SingaporeStreamResponse | null>(null);
  let sgStreamError = $state<string | null>(null);
  let nativeVideoFailed = $state(false);

  function extractYouTubeVideoId(rawEmbed: string, rawWatch: string): string | null {
    const embedMatch = rawEmbed.match(/\/embed\/([A-Za-z0-9_-]{6,20})(?:[/?#]|$)/);
    if (embedMatch && embedMatch[1] !== 'videoseries') {
      return embedMatch[1];
    }
    try {
      const parsed = new URL(rawWatch);
      const v = parsed.searchParams.get('v')?.trim();
      if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
    } catch {
      // Ignore malformed URL
    }
    return null;
  }

  function extractYouTubePlaylistId(rawEmbed: string, rawWatch: string): string | null {
    for (const candidate of [rawEmbed, rawWatch]) {
      try {
        const parsed = new URL(candidate);
        const list = parsed.searchParams.get('list')?.trim();
        if (list && /^[A-Za-z0-9_-]{8,64}$/.test(list)) return list;
      } catch {
        // Ignore malformed URL
      }
    }
    return null;
  }

  let videoId = $derived(extractYouTubeVideoId(embedUrl, youtubeWatchUrl));
  let playlistId = $derived(extractYouTubePlaylistId(embedUrl, youtubeWatchUrl));
  let isAsiaChannel = $derived(
    /\b(muse|ani-one|tropics|its anime|it's anime)\b/i.test(providerName)
  );

  // Build iframe URL cleanly with JS API listener & optional SG locale params
  let resolvedIframeSrc = $derived.by(() => {
    try {
      const parsed = new URL(embedUrl);
      if (singaporeMode) {
        parsed.hostname = 'www.youtube-nocookie.com';
        parsed.searchParams.set('gl', 'SG');
        parsed.searchParams.set('hl', 'en');
      }
      parsed.searchParams.set('enablejsapi', '1');
      if (typeof window !== 'undefined' && window.location.origin) {
        parsed.searchParams.set('origin', window.location.origin);
      }
      return parsed.toString();
    } catch {
      return embedUrl;
    }
  });

  // Reset error & resolve Cloudflare-native Singapore stream when embed or mode changes
  $effect(() => {
    const currentVideoId = videoId;
    const currentPlaylistId = playlistId;
    const sgOn = singaporeMode;
    // Re-trigger when embedUrl changes
    void embedUrl;

    embedErrorCode = null;
    nativeVideoFailed = false;
    sgStreamError = null;

    if (!sgOn || (!currentVideoId && !currentPlaylistId)) {
      sgStream = null;
      loadingSgStream = false;
      return;
    }

    let cancelled = false;
    loadingSgStream = true;
    fetchSingaporeStream(currentVideoId || 'videoseries', currentPlaylistId)
      .then((res) => {
        if (!cancelled) {
          sgStream = res;
          if (!res.streamUrl && !res.embedUrl && res.error) {
            sgStreamError = res.error;
          }
          loadingSgStream = false;
        }
      })
      .catch((err) => {
        if (!cancelled) {
          sgStream = null;
          sgStreamError = err instanceof Error ? err.message : 'Singapore relay lookup failed';
          loadingSgStream = false;
        }
      });

    return () => {
      cancelled = true;
    };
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
        // Error 101 / 150 / 153 = Geo-restricted or owner disabled embedding
        if ([100, 101, 150, 153].includes(payload.info)) {
          sgOptionsOpen = true;
          if (!singaporeMode && singaporeModePref === 'auto') {
            onChangeSingaporeMode('on');
          }
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  let useDirectRelayVideo = $derived(
    Boolean(singaporeMode && sgStream?.configured && sgStream.streamUrl && !nativeVideoFailed)
  );
  let useRelayEmbed = $derived(
    Boolean(
      singaporeMode &&
        sgStream?.configured &&
        !useDirectRelayVideo &&
        sgStream.embedUrl
    )
  );
</script>

<div class="w-full">
  <!-- Main Video Frame -->
  <div class="relative aspect-[16/9] max-h-[600px] w-full bg-black">
    {#if loadingSgStream}
      <div class="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#040B1A] text-slate-200">
        <Loader2 class="h-8 w-8 animate-spin text-[#22D3EE]" />
        <div class="text-xs font-semibold tracking-wide text-[#38BDF8] uppercase">
          Connecting via Cloudflare Singapore Mode...
        </div>
      </div>
    {:else if useDirectRelayVideo && sgStream?.streamUrl}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        src={sgStream.streamUrl}
        controls
        autoplay
        playsinline
        onerror={() => (nativeVideoFailed = true)}
        class="h-full w-full bg-black"
      ></video>
    {:else if useRelayEmbed && sgStream?.embedUrl}
      <iframe
        src={sgStream.embedUrl}
        {title}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"
        class="h-full w-full border-0"
      ></iframe>
    {:else}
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
    {/if}

    {#if embedErrorCode !== null && !useDirectRelayVideo && !useRelayEmbed}
      <div class="absolute inset-x-4 bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/40 bg-[#08132B]/95 p-4 shadow-2xl backdrop-blur-xl">
        <div class="flex min-w-0 items-start gap-3">
          <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div class="min-w-0 text-xs leading-relaxed text-slate-200">
            <div class="font-bold text-white">
              YouTube Embed Blocked or Territory-Locked (Code {embedErrorCode})
            </div>
            <p class="mt-0.5 text-slate-300/85">
              {providerName || 'This channel'} either disabled external iframe embedding for this episode (plays normally on YouTube directly) or restricted this license outside SG/MY/ID/TH/VN{regionInfo?.country ? ` (detected: ${regionInfo.country})` : ''}.
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {#if !singaporeMode}
            <button
              type="button"
              onclick={() => {
                onChangeSingaporeMode('on');
                sgOptionsOpen = true;
              }}
              class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#059669] to-[#06B6D4] px-3.5 py-2 text-xs font-bold text-white shadow hover:brightness-110"
            >
              <Globe class="h-3.5 w-3.5" />
              <span>Try Singapore Mode</span>
            </button>
          {/if}
          {#if onSwitchAlternateProvider}
            <button
              type="button"
              onclick={onSwitchAlternateProvider}
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-cyan-300 hover:bg-[#163066] hover:text-white"
            >
              <RefreshCw class="h-3.5 w-3.5" />
              <span>Try Alternate Provider</span>
            </button>
          {/if}
          <a
            href={sgStream?.fallbackYoutubeUrl || youtubeWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-3.5 py-2 text-xs font-bold text-white shadow hover:brightness-110"
          >
            <span>Watch Directly on YouTube</span>
            <ExternalLink class="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    {/if}
  </div>

  <!-- Cloudflare Region & Singapore Mode Control Strip -->
  <div class="border-t border-sky-300/15 bg-[#050C1F] px-5 py-3">
    <div class="flex flex-wrap items-center justify-between gap-3 text-[11px]">
      <div class="flex flex-wrap items-center gap-2.5 text-slate-300/85">
        <span class="inline-flex items-center gap-1.5 rounded-lg border border-sky-300/20 bg-[#091632] px-2.5 py-1 font-mono text-[10px] font-semibold text-slate-200">
          <Globe class="h-3 w-3 text-[#38BDF8]" />
          {#if regionInfo?.country}
            <span>CF Edge: {regionInfo.country}{regionInfo.colo ? ` (${regionInfo.colo})` : ''}</span>
            {#if !regionInfo.inMuseAsiaRegion}
              <span class="text-amber-300">· Outside Muse Region</span>
            {:else}
              <span class="text-emerald-300">· APAC OK</span>
            {/if}
          {:else}
            <span>Region: {singaporeMode ? 'Singapore Mode' : 'Standard Browser'}</span>
          {/if}
        </span>

        {#if useDirectRelayVideo || useRelayEmbed}
          <span class="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-emerald-300 uppercase">
            <ShieldCheck class="h-3.5 w-3.5" />
            <span>Streaming via Cloudflare Edge ({sgStream?.via === 'cloudflare-sg' ? 'SG Direct' : sgStream?.via})</span>
          </span>
        {:else if isAsiaChannel && regionInfo && !regionInfo.inMuseAsiaRegion && !singaporeMode}
          <span class="text-amber-300">
            Muse Asia / APAC channel may require Singapore Mode in {regionInfo.country}.
          </span>
        {/if}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onclick={() => onChangeSingaporeMode(singaporeMode ? 'off' : 'on')}
          class="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono text-[11px] font-bold transition-all {singaporeMode
            ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.25)]'
            : 'border border-sky-300/25 bg-[#0A1836] text-slate-200 hover:border-cyan-300/45 hover:text-white'}"
        >
          <Globe class="h-3.5 w-3.5 {singaporeMode ? 'text-emerald-300' : 'text-[#38BDF8]'}" />
          <span>Singapore Mode: {singaporeMode ? 'ON' : 'OFF'}</span>
        </button>

        <button
          type="button"
          onclick={() => (sgOptionsOpen = !sgOptionsOpen)}
          class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0A1836] px-3 py-1.5 font-semibold text-slate-300 transition-colors hover:border-cyan-300/40 hover:text-white"
        >
          <SlidersHorizontal class="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>{sgOptionsOpen ? 'Hide SG Options' : 'SG Options'}</span>
        </button>
      </div>
    </div>

    {#if sgOptionsOpen || (singaporeMode && embedErrorCode !== null && !useDirectRelayVideo && !useRelayEmbed)}
      <div class="mt-3 rounded-2xl border border-cyan-300/20 bg-[#071229] p-4 text-xs text-slate-300">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="font-display text-sm font-bold text-white">
              Cloudflare Singapore (SG) Playback Mode
            </div>
            <p class="mt-0.5 text-[11px] leading-relaxed text-slate-300/80">
              Built-in Cloudflare Worker Singapore Mode resolves APAC streams and delivers video directly through Cloudflare Edge with SG embed hints — no separate proxy setup required.
            </p>
            {#if sgStreamError}
              <p class="mt-1 font-mono text-[11px] text-amber-300">Relay note: {sgStreamError}</p>
            {/if}
          </div>

          <div class="inline-flex items-center gap-1 rounded-xl border border-sky-300/15 bg-[#040B1B] p-1">
            {#each [
              { id: 'auto', label: 'Auto (CF Geo)' },
              { id: 'on', label: 'SG On' },
              { id: 'off', label: 'Direct' },
            ] as opt (opt.id)}
              <button
                type="button"
                onclick={() => onChangeSingaporeMode(opt.id as SingaporeModePreference)}
                class="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors {singaporeModePref ===
                opt.id
                  ? 'bg-gradient-to-r from-[#059669] to-[#06B6D4] text-white'
                  : 'text-slate-300/80 hover:text-white'}"
              >
                {opt.label}
              </button>
            {/each}
          </div>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-sky-300/10 pt-3">
          <a
            href={youtubeWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3 py-1.5 text-[11px] font-semibold text-[#38BDF8] transition-colors hover:bg-[#163066] hover:text-white"
          >
            <span>Open directly on YouTube</span>
            <ExternalLink class="h-3 w-3" />
          </a>

          <a
            href="https://one.one.one.one/"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-[#163066] hover:text-white"
          >
            <ShieldCheck class="h-3.5 w-3.5 text-emerald-300" />
            <span>Cloudflare WARP (1.1.1.1)</span>
            <ExternalLink class="h-3 w-3" />
          </a>

          {#if onSwitchAlternateProvider}
            <button
              type="button"
              onclick={onSwitchAlternateProvider}
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3 py-1.5 text-[11px] font-semibold text-cyan-300 transition-colors hover:bg-[#163066] hover:text-white"
            >
              <RefreshCw class="h-3 w-3" />
              <span>Try Alternate Provider</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>
