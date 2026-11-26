<script lang="ts">
  import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-svelte';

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

    {#if embedErrorCode !== null}
      <div class="relative z-20 mx-3 mt-3 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/40 bg-[#08132B]/95 p-3.5 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-4 sm:bottom-4 sm:m-0 sm:p-4">
        <div class="flex min-w-0 items-start gap-3">
          <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div class="min-w-0 text-xs leading-relaxed text-slate-200">
            <div class="font-bold text-white">
              YouTube Embed Unavailable (Code {embedErrorCode})
            </div>
            <p class="mt-0.5 text-slate-300/85">
              {providerName || 'This channel'} disabled external iframe embedding for this video or restricted licensing in your region. Watch directly on YouTube.
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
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
            href={youtubeWatchUrl}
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
</div>
