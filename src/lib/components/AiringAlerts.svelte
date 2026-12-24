<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Bell, BellRing, X, Radio, RefreshCw } from 'lucide-svelte';
  import { ALERT_KEY, WATCHLIST_KEY, WATCHLIST_CHANGED, readWatchlist, matchAirings, deliverOnce, type Airing } from '../shared/airingAlerts';
  import type { NewReleaseItem } from '../../types/anilist';

  const sinceKey = ALERT_KEY + ':since';
  let open = $state(false);
  let enabled = $state(false);
  let permission = $state<NotificationPermission | 'unsupported'>('unsupported');
  let message = $state('');
  let warning = $state('');
  let busy = $state(false);
  let checking = $state(false);
  let count = $state(0);
  let next = $state<Airing | undefined>();
  let synced = $state(0);
  let toggle: HTMLButtonElement;
  let panel: HTMLDivElement;
  let feed: NewReleaseItem[] = [];
  let lastFetch = 0;
  let timer: ReturnType<typeof setTimeout>;
  let disposed = false;
  let rerun = false;
  let worker: Promise<ServiceWorkerRegistration | undefined> | undefined;

  function readPreferences() {
    permission = 'Notification' in window && window.isSecureContext ? Notification.permission : 'unsupported';
    enabled = permission === 'granted' && localStorage.getItem(ALERT_KEY) === '1';
    return readWatchlist(localStorage);
  }

  async function notify(title:string, body:string, tag:string, url:string) {
    const options = {body,tag,icon:'/brand/icon-192.png',data:{url}};
    const registration = await worker;
    if (registration?.active && registration.showNotification) {
      try {
        await registration.showNotification(title,options);
        return;
      } catch { /* Try desktop notifications if the worker was replaced. */ }
    }
    const notice = new Notification(title,options);
    notice.onclick = () => { notice.close(); window.focus(); window.location.assign(url); };
  }

  async function send(item:Airing) {
    const deliver = async () => {
      const list = readPreferences();
      if (disposed || !enabled || !list.some(row=>row.id===item.id)) return;
      if (item.at < Number(localStorage.getItem(sinceKey))) return;
      await deliverOnce(localStorage,item,Date.now(),()=>notify(
        item.title, 'Episode ' + item.episode + ' is airing. Open the episode guide.',
        'enterxera-' + item.key, '/anime/' + item.id
      ));
    };
    if (navigator.locks) await navigator.locks.request('enterxera-airing',deliver);
    else await deliver();
  }

  async function check(force = false) {
    if (disposed) return;
    if (checking) { rerun = true; return; }
    checking = true;
    clearTimeout(timer);
    let delay = 60000;
    try {
      let list = readPreferences();
      count = list.length;
      if (!enabled || !count) next = undefined;
      if (!enabled || !count) { warning = ''; return; }
      if (force || Date.now() - lastFetch >= 180000) {
        try {
          const {fetchReleasesViaBrowser} = await import('../anilistClient');
          const data = await fetchReleasesViaBrowser(new URLSearchParams({limit:'200'}),undefined,0);
          if (disposed) return;
          const stamp = Date.parse(data.updatedAt);
          if (!Number.isFinite(stamp) || Date.now()-stamp > 3600000) throw Error();
          feed = [...data.items,...(data.upcomingItems ?? [])];
          synced = stamp;
          lastFetch = Date.now();
          warning = data.partial || Date.now()-stamp > 900000 ? 'Schedule is partial or delayed. Some alerts may be missed.' : '';
        } catch {
          warning = 'Schedule unavailable. Retrying automatically.';
        }
      }
      list = readPreferences();
      if (disposed || !enabled || !synced || Date.now()-synced > 3600000) return;
      const now = Date.now();
      const matches = matchAirings(list,feed,now,Number(localStorage.getItem(sinceKey)) || 0);
      next = matches.find(item=>item.at > now);
      for (const item of matches) {
        if (disposed || item.at > now) break;
        await send(item);
      }
      if (next) delay = Math.max(100,Math.min(delay,next.at-Date.now()));
    } catch {
      warning = 'Could not check alerts. Check notification and site storage permissions.';
    } finally {
      checking = false;
      if (!disposed) {
        if (rerun) { rerun = false; timer = setTimeout(()=>void check(),0); }
        else if (enabled) timer = setTimeout(()=>void check(),delay);
      }
    }
  }

  async function change(test = false) {
    if (busy) return;
    busy = true;
    message = '';
    try {
      if (!test && enabled) {
        localStorage.setItem(ALERT_KEY,'0');
        message = 'Alerts turned off.';
      } else {
        permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (permission !== 'granted') { message = 'Permission was not granted.'; return; }
        await notify('EnterXEra Anime',test ? 'Test alert delivered.' : 'Airing alerts enabled for your watchlist.', 'enterxera-test','/');
        if (!test) {
          localStorage.setItem(sinceKey,String(Date.now()));
          localStorage.setItem(ALERT_KEY,'1');
        }
        message = test ? 'Test sent. Check your notifications.' : 'Alerts enabled.';
      }
    } catch {
      message = 'Notification failed. Check browser and device permissions.';
    } finally {
      busy = false;
      void check();
    }
  }

  onMount(()=>{
    if ('serviceWorker' in navigator) worker = navigator.serviceWorker.register('/sw.js')
      .then(reg=>reg.active ? reg : Promise.race([navigator.serviceWorker.ready,new Promise<undefined>(resolve=>setTimeout(resolve,3500))]))
      .catch(()=>undefined);
    const refresh = () => queueMicrotask(() => void check());
    const openPanel = () => {
      open = true;
      message = '';
      void tick().then(()=>panel.querySelector<HTMLButtonElement>('[aria-label="Close alerts"]')?.focus({preventScroll:true}));
      refresh();
    };
    const online = () => void check(true);
    const storage = (e:StorageEvent) => { if (!e.key || [ALERT_KEY,WATCHLIST_KEY].includes(e.key)) refresh(); };
    const visible = () => { if (!document.hidden) refresh(); };
    refresh();
    window.addEventListener('enterxera:open-alerts',openPanel);
    window.addEventListener(WATCHLIST_CHANGED,refresh);
    window.addEventListener('storage',storage);
    window.addEventListener('online',online);
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener('enterxera:open-alerts',openPanel);
      window.removeEventListener(WATCHLIST_CHANGED,refresh);
      window.removeEventListener('storage',storage);
      window.removeEventListener('online',online);
      document.removeEventListener('visibilitychange',visible);
    };
  });
</script>

<svelte:window onkeydown={e=>{if(open && e.key==='Escape'){open=false;toggle.focus()}}}
  onpointerdown={e=>{if(open && !panel.contains(e.target as Node)) open=false}}/>

<div class="alerts" bind:this={panel}>
  {#if open}
    <section aria-label="Airing alert settings">
      <header><BellRing size={20}/> Airing alerts
        <button aria-label="Close alerts" onclick={()=>{open=false;toggle.focus()}}><X size={18}/></button>
      </header>
      <p>Get a notification when an episode airs. Keep EnterXEra open in a tab or installed app.</p>
      <div class="schedule">
        <strong><Radio size={15}/> {count} tracked · Watching &amp; Plan to Watch</strong>
        {#if !count}Add an anime to your watchlist to track it.
        {:else if next && enabled}
          <b>{next.title} · EP {next.episode}</b>
          {new Date(next.at).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'})}
        {:else if enabled}{checking ? 'Checking broadcasts…' : 'No upcoming matches in this schedule.'}
        {:else}Completed titles are excluded.{/if}
        {#if synced && enabled}<small>Schedule updated {new Date(synced).toLocaleTimeString()}</small>{/if}
      </div>
      <div role="status">
        {#if permission === 'unsupported'}Notifications are unavailable here. Try a supported browser over HTTPS.
        {:else if permission === 'denied'}Allow notifications in your browser’s site settings, then reopen this panel.
        {:else}{message}{/if}
        {#if warning}<p class="warning">{warning}</p>{/if}
      </div>
      <footer>
        <button class="primary" disabled={busy || permission==='unsupported' || permission==='denied'} onclick={()=>change()}>{busy ? 'Please wait…' : enabled ? 'Turn off' : 'Enable alerts'}</button>
        {#if enabled}
          <button disabled={busy} onclick={()=>change(true)}>Send test</button>
          <button aria-label="Refresh schedule" disabled={checking} onclick={()=>check(true)}><RefreshCw size={16} class={checking?'animate-spin':''}/></button>
        {/if}
      </footer>
    </section>
  {/if}
  <button bind:this={toggle} class="trigger" class:enabled aria-expanded={open} aria-label="Airing alerts" onclick={()=>{open=!open;if(open){message='';void check()}}}>
    {#if enabled}<BellRing size={17}/>{:else}<Bell size={17}/>{/if}
    <span>Airing alerts</span><i></i>
  </button>
</div>

<style>
  .alerts{display:flex;flex-direction:column;align-items:end;gap:10px;color:#f1f8ff;font-size:13px}
  section{width:min(350px,calc(100vw - 32px));padding:19px;border-radius:23px;border:1px solid #65ceff55;background:radial-gradient(ellipse at top left,#123858,transparent 65%),#08132a;box-shadow:0 18px 70px #0009;max-height:70dvh;overflow:auto}
  header,footer,button,strong{display:flex;align-items:center;gap:9px}
  header{font:700 19px var(--font-display)}
  header button{margin-left:auto}
  p{color:#c0cee5;line-height:1.6;margin:10px 0}
  .schedule{display:grid;gap:6px;background:#040b1daa;border-radius:14px;padding:14px;margin:14px 0;color:#c7d4ed}
  strong{color:#87ebff;font-size:12px}
  b{color:white;overflow-wrap:anywhere}
  .warning{color:#ffd494}
  footer{margin-top:14px;flex-wrap:wrap}
  button{border-radius:12px;background:#192f51;padding:10px 12px;font-weight:650;cursor:pointer;min-height:40px}
  button:disabled{opacity:.5;cursor:default}
  button:hover{filter:brightness(1.18)}
  .primary{background:#6ce5ff;color:#03142a;flex:1;justify-content:center}
  .trigger{border-radius:32px;border:1px solid #6dd6ff55;background:#081832f5;box-shadow:0 6px 24px #0005}
  i{width:7px;height:7px;border-radius:100%;background:#93a3bc}
  .enabled i{background:#63ffc8;box-shadow:0 0 9px #42ffc4}
  @media(max-width:1279px){
    .trigger{display:none}
    section{max-height:calc(100dvh - 100px - env(safe-area-inset-bottom));padding:15px}
    footer{flex-wrap:wrap}
  }
  @media(prefers-reduced-motion:no-preference){section{animation:appear .22s ease-out}}
  @keyframes appear{from{opacity:0;transform:translateY(8px)}}
</style>
