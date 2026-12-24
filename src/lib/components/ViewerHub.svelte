<script lang="ts">
  import {onMount} from 'svelte';
  import {Home,Compass,Radio,CalendarDays,UserRound,X,BellRing} from 'lucide-svelte';
  import {lockBodyScroll} from '../actions/portal';
  import {fetchReleasesViaBrowser} from '../anilistClient';
  import {episodeState,weekStart} from '../shared/viewer';
  import type {AppView,WatchlistEntry,EpisodeWatchProgressEntry,AnimeSummary,NewReleaseItem} from '../../types/anilist';

  let {view,entries,progress,trending,seasonal,navigate,select,load,library}:{
    view:AppView; entries:WatchlistEntry[];progress:Record<string,EpisodeWatchProgressEntry>;
    trending:AnimeSummary[];seasonal:AnimeSummary[];navigate:(v:AppView)=>void;
    select:(id:number)=>void;load:()=>void;library:()=>void;
  }=$props();
  const links=[['home','Home',Home],['browse','Browse',Compass],['releases','Releases',Radio],['calendar','Calendar',CalendarDays]] as const;
  const tabs=['History','Inbox','Rankings'] as const;
  let tab=$state<typeof tabs[number]>('History');
  let dialog:HTMLDialogElement;
  let opened=$state(false);
  let feed=$state<NewReleaseItem[]>([]);
  let status=$state('');
  let loading=$state(false);
  let previous=$state<number[]>([]);
  let now=$state(Date.now());
  const history=$derived(entries.filter(e=>progress[e.id]?.watchedEpisodes.length).sort((a,b)=>Date.parse(progress[b.id].updatedAt)-Date.parse(progress[a.id].updatedAt)));
  const watched=$derived(history.reduce((sum,e)=>sum+episodeState(progress[e.id]).watched,0));
  const tracked=$derived(new Map(entries.filter(e=>e.status==='Watching'||e.status==='Plan to Watch').map(e=>[e.id,e])));
  const inbox=$derived(feed.filter(r=>{
    const id=r.anime?.id;
    const row=id && tracked.get(id);
    return row && r.publishedAt<=now && r.publishedAt>=Math.max(now-604800000,Date.parse(row.addedAt)||0)
      && r.episodeNumber && !progress[row.id]?.watchedEpisodes.includes(r.episodeNumber);
  }).sort((a,b)=>b.publishedAt-a.publishedAt));

  $effect(()=>{
    if(!trending.length) return;
    const week=weekStart(Date.now());
    const key='exe:weekly-ranks:';
    try {
      const old=JSON.parse(localStorage.getItem(key+(week-604800000))||'[]');
      previous=Array.isArray(old)?old:[];
      localStorage.setItem(key+week,JSON.stringify(trending.map(w=>w.id)));
      localStorage.removeItem(key+(week-120960000));
    } catch {previous=[]}
  });
  async function sync() {
    if(loading)return;
    loading=true;
    try{
      const data=await fetchReleasesViaBrowser(new URLSearchParams({limit:'500'}),undefined,0);
      feed=[...data.items,...(data.upcomingItems??[])];
      now=Date.now();
      status=data.partial?'Partial schedule. Some episodes may be missing.':'';
    }catch{status='Schedule unavailable. Try again.'}
    finally{loading=false}
  }
  function show(){
    load();
    tab='History';
    dialog.showModal();
    opened=true;
  }
  onMount(()=>{
    window.addEventListener('enterxera:dashboard',show);
    return ()=>window.removeEventListener('enterxera:dashboard',show);
  });
  $effect(()=>{
    if(!opened)return;
    const unlock=lockBodyScroll();
    const timer=setInterval(()=>now=Date.now(),15000);
    return ()=>{unlock();clearInterval(timer)};
  });
  function open(id:number){dialog.close();select(id)}
</script>

<nav aria-label="Quick navigation">
  {#each links as [key,label,Icon]}
    <button aria-current={view===key?'page':undefined} onclick={()=>navigate(key)}><Icon size={19}/>{label}</button>
  {/each}
  <button onclick={show}><UserRound size={19}/>My Anime</button>
</nav>
<dialog bind:this={dialog} aria-label="My dashboard" onclose={()=>opened=false}>
  <header><h2>My dashboard</h2><button aria-label="Close dashboard" onclick={()=>dialog.close()}><X size={20}/></button></header>
  <div class="stats">
    <button onclick={()=>{dialog.close();library()}}><strong>{entries.length}</strong>Watchlist</button>
    <span><strong>{watched}</strong>Episodes</span>
    <span><strong>{entries.filter(e=>e.status==='Completed').length}</strong>Completed</span>
  </div>
  <div class="tabs">
    {#each tabs as name}
      <button aria-pressed={name===tab} onclick={()=>{tab=name;if(name==='Inbox')void sync()}}>{name}</button>
    {/each}
  </div>
  {#if tab==='History'}
    <p>Recently watched from your list</p>
    {#each history as item}
      {@const state=episodeState(progress[item.id])}
      <button class="line" onclick={()=>open(item.id)}>
        {#if item.coverImage}<img src={item.coverImage} loading="lazy" alt=""/>{/if}
        <span>{item.title}<small>{state.watched} watched · {new Date(progress[item.id].updatedAt).toLocaleDateString()}</small></span>
        <b>{state.next && item.status!=='Completed'?'Next EP '+state.next:'Finished'}</b>
      </button>
    {:else}<p>Mark episodes as watched to see your history here.</p>{/each}
  {:else if tab==='Inbox'}
    <button class="line" onclick={()=>{dialog.close();window.dispatchEvent(new Event('enterxera:open-alerts'))}}><BellRing size={17}/>Airing alert settings</button>
    <p>Unwatched releases from your list · Last 7 days</p>
    {#if loading}<p role="status">Checking broadcasts…</p>
    {:else}
      {#if status}<p role="status">{status} <button onclick={sync}>Retry</button></p>{/if}
      {#each inbox as item}
        <button class="line" onclick={()=>open(item.anime!.id)}><span>{item.animeTitle}<small>{new Date(item.publishedAt).toLocaleString()}</small></span><b>{item.episodeLabel}</b></button>
      {:else}{#if !status}<p>No unwatched broadcasts found for your tracked titles.</p>{/if}{/each}
    {/if}
  {:else}
    <p>Trending · Compared with last week on this device</p>
    {#each trending.slice(0,10) as work,i}
      {@const before=previous.indexOf(work.id)}
      <button class="line" onclick={()=>open(work.id)}><b>#{i+1}</b><span>{work.title}</span><b>{before<0?(previous.length?'New':'—'):before===i?'=':before>i?'↑ '+(before-i):'↓ '+(i-before)}</b></button>
    {:else}<p>Trending data is not available yet.</p>{/each}
    <p>Seasonal simulcasts · Highest rated</p>
    {#each seasonal.filter(w=>w.averageScore).sort((a,b)=>(b.averageScore??0)-(a.averageScore??0)).slice(0,10) as work,i}
      <button class="line" onclick={()=>open(work.id)}><b>#{i+1}</b><span>{work.title}</span><b>{work.averageScore}%</b></button>
    {:else}<p>No rated simulcasts available.</p>{/each}
  {/if}
</dialog>

<style>
  nav{display:none}
  dialog{position:fixed;margin:auto;inset:0;width:min(540px,95vw);max-height:85dvh;overflow:auto;overscroll-behavior:contain;border:1px solid #325579;border-radius:24px;background:radial-gradient(circle at top right,#10466a,transparent 340px),#071528;color:#edf7ff;padding:20px;font-size:14px}
  dialog::backdrop{background:#000a}
  button{min-height:44px;cursor:pointer}
  button:hover,b,button[aria-current]{color:#6be7ff}
  header,.line{display:flex;align-items:center;gap:12px}
  header{justify-content:space-between;margin-bottom:14px}
  header button{width:44px;display:grid;place-items:center}
  h2{font-size:22px;font-weight:800}
  .stats,.tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));text-align:center;gap:6px;margin-bottom:16px}
  .stats>*{padding:12px 0;background:#123151;border-radius:14px;font-size:12px}
  strong{display:block;font-size:21px}
  .tabs{background:#040d1d;border-radius:12px;padding:4px}
  [aria-pressed=true]{background:#175590;border-radius:10px}
  p,small{display:block;color:#aac7df;font-size:12px}
  p{margin:15px 0}
  .line{width:100%;padding:12px 0;border-top:1px solid #253d55;text-align:left}
  .line span{flex:1;overflow-wrap:anywhere}
  b{font-size:12px;white-space:nowrap}
  img{width:42px;height:60px;object-fit:cover;border-radius:8px}
  @media(max-width:767px){
    nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));position:fixed;inset:auto 0 0;z-index:39;background:#071328fa;border-top:1px solid #274968;color:#b8cadd;padding:5px 4px calc(5px + env(safe-area-inset-bottom))}
    nav button{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:4px;font-size:11px;min-height:50px}
    dialog{padding:14px}
  }
</style>
