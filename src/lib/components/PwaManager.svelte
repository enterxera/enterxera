<script lang="ts">
  import { onMount } from 'svelte';

  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }

  let deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
  let showInstallBanner = $state(false);
  let notifPermission = $state<NotificationPermission | 'unsupported'>('default');
  let notifEnabled = $state(false);

  const DISMISS_KEY = 'enterxera_pwa_dismissed_v1';
  const NOTIF_ENABLED_KEY = 'enterxera_airing_alerts_v1';
  const NOTIFIED_EPS_KEY = 'enterxera_notified_eps_v1';

  onMount(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    if ('Notification' in window) {
      notifPermission = Notification.permission;
      notifEnabled = Notification.permission === 'granted' && localStorage.getItem(NOTIF_ENABLED_KEY) === '1';
    } else {
      notifPermission = 'unsupported';
    }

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

    // Check watchlist for newly aired episodes every 10 minutes if alerts are enabled
    const interval = window.setInterval(() => {
      if (notifEnabled) {
        checkWatchlistAiringAlerts();
      }
    }, 10 * 60 * 1000);

    if (notifEnabled) {
      window.setTimeout(() => checkWatchlistAiringAlerts(), 5000);
    }

    return () => {
      window.removeEventListener('appinstalled', clearInstall);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.clearInterval(interval);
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

  async function toggleAiringAlerts() {
    if (!('Notification' in window)) return;
    if (notifEnabled) {
      notifEnabled = false;
      localStorage.setItem(NOTIF_ENABLED_KEY, '0');
      return;
    }
    const perm = await Notification.requestPermission();
    notifPermission = perm;
    if (perm === 'granted') {
      notifEnabled = true;
      localStorage.setItem(NOTIF_ENABLED_KEY, '1');
      showLocalNotification(
        'EnterXEra Airing Alerts Active',
        'You will be notified when episodes in your watchlist air.',
        '/'
      );
    }
  }

  async function showLocalNotification(title: string, body: string, url: string) {
    const icon = '/assets/aistudio/enterxera_logo.png';
    try {
      const reg = await navigator.serviceWorker?.ready;
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon,
          badge: icon,
          data: { url }
        });
        return;
      }
    } catch {
      // Fallback to window Notification
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, icon });
    }
  }

  function checkWatchlistAiringAlerts() {
    try {
      const rawWatchlist = localStorage.getItem('enterxera_watchlist') || localStorage.getItem('watchlist');
      if (!rawWatchlist) return;
      const items = JSON.parse(rawWatchlist);
      if (!Array.isArray(items) || items.length === 0) return;

      const notified: Record<string, boolean> = JSON.parse(localStorage.getItem(NOTIFIED_EPS_KEY) || '{}');
      const nowSec = Math.floor(Date.now() / 1000);
      let changed = false;

      for (const item of items) {
        const airingAt = item?.nextAiringEpisode?.airingAt;
        const ep = item?.nextAiringEpisode?.episode;
        const id = item?.idMal || item?.id;
        const title = item?.title?.english || item?.title?.romaji || item?.title;
        if (!airingAt || !ep || !id || !title) continue;

        // Notify if aired within the last 60 minutes
        if (nowSec >= airingAt && nowSec - airingAt <= 3600) {
          const key = `${id}_e${ep}`;
          if (!notified[key]) {
            notified[key] = true;
            changed = true;
            showLocalNotification(
              `New Episode Out: ${title}`,
              `Episode ${ep} is now airing!`,
              `/anime/${id}`
            );
          }
        }
      }

      if (changed) {
        localStorage.setItem(NOTIFIED_EPS_KEY, JSON.stringify(notified));
      }
    } catch {
      // Ignore malformed localStorage
    }
  }
</script>

<div class="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2">
  {#if notifPermission !== 'unsupported'}
    <button
      type="button"
      onclick={toggleAiringAlerts}
      title={notifEnabled ? 'Airing Alerts ON (Click to mute)' : 'Enable Airing Alerts'}
      class="flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-md transition {notifEnabled
        ? 'border-emerald-400/40 bg-emerald-950/90 text-emerald-200 hover:bg-emerald-900/90'
        : 'border-sky-400/30 bg-[#0b1224]/95 text-sky-200 hover:bg-slate-800'}"
    >
      <span>{notifEnabled ? '🔔' : '🔕'}</span>
      <span>{notifEnabled ? 'Airing Alerts ON' : 'Airing Alerts'}</span>
    </button>
  {/if}

  {#if showInstallBanner}
    <div class="flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-[#0b1224]/95 px-4 py-3 text-sm text-slate-100 shadow-2xl backdrop-blur-md">
      <img
        src="/assets/aistudio/enterxera_logo.png"
        alt="EnterXEra"
        class="h-9 w-9 rounded-xl object-cover ring-1 ring-white/10"
      />
      <div class="flex flex-col">
        <span class="font-semibold text-white">Install EnterXEra App</span>
        <span class="text-xs text-slate-400">Fast access &amp; airing alerts</span>
      </div>
      <div class="ml-2 flex items-center gap-2">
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
