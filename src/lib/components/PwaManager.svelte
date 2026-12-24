<script lang="ts">
  import { onMount } from 'svelte';

  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }

  let deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
  let showInstallBanner = $state(false);
  import AiringAlerts from './AiringAlerts.svelte';

  const DISMISS_KEY = 'enterxera_pwa_dismissed_v1';

  onMount(() => {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
    const wasDismissed = localStorage.getItem(DISMISS_KEY) === '1';

    const onBeforeInstall = (e: Event) => {
      // Allow the browser to present its own install UI.
      deferredPrompt = e as BeforeInstallPromptEvent;
      if (!isStandalone && !wasDismissed) {
        showInstallBanner = true;
      }
    };

    function clearInstall() {
      deferredPrompt = null;
      showInstallBanner = false;
    }
    window.addEventListener('appinstalled', clearInstall);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    return () => {
      window.removeEventListener('appinstalled', clearInstall);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  });

  async function handleInstall() {
    if (!deferredPrompt) return;
    const promptEvent = deferredPrompt;
    deferredPrompt = null;
    showInstallBanner = false;
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
    } catch {
      // The browser may already have consumed this single-use event.
    }
  }

  function dismissBanner() {
    showInstallBanner = false;
    localStorage.setItem(DISMISS_KEY, '1');
  }

</script>

<div class="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 max-w-[calc(100vw-2rem)] z-50 flex flex-col items-end gap-2">
  <AiringAlerts />

  {#if showInstallBanner}
    <div class="flex max-w-full flex-wrap items-center gap-2 rounded-2xl border border-sky-500/30 bg-[#0b1224]/95 px-4 py-3 text-sm text-slate-100 shadow-2xl backdrop-blur-md">
      <img
        src="/brand/icon-192.png"
        alt="EnterXEra"
        class="h-9 w-9 rounded-xl object-cover ring-1 ring-white/10"
      />
      <div class="flex min-w-0 flex-1 flex-col">
        <span class="font-semibold text-white">Install EnterXEra App</span>
        <span class="text-xs text-slate-400">Fast access &amp; airing alerts</span>
      </div>
      <div class="ml-auto flex items-center gap-2">
        <button
          type="button"
          onclick={handleInstall}
          class="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
        >
          Install
        </button>
        <button
          type="button"
          onclick={dismissBanner}
          aria-label="Dismiss install prompt"
          class="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      </div>
    </div>
  {/if}
</div>
