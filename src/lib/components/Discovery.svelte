<script lang="ts">
  import {preferences} from '../preferences';
  import {episodeState} from '../shared/viewer';
  import AiCaptain from './AiCaptain.svelte';
  import ScrollRail from './ScrollRail.svelte';
  import type { AnimeSummary, EpisodeWatchProgressEntry, WatchlistEntry } from '../../types/anilist';
  import { Sparkles, ArrowRight } from 'lucide-svelte';
  let { works, watchlist, progress, open }: {
    works: AnimeSummary[];
    watchlist: WatchlistEntry[];
    progress: Record<string, EpisodeWatchProgressEntry>;
    open: (id:number)=>void;
  } = $props();
  let query = $state('');
  let submitted = $state('');
  let genres = $state<string[]>([]);
  let busy = $state(false);
  let local = $state(false);
  let pool = $derived([...new Map(works.map(w=>[w.id,w])).values()]);
  let saved = $derived(new Map(watchlist.map(w=>[w.id,w])));
  let ongoing = $derived(watchlist.filter(w=>w.status==='Watching' && episodeState(progress[w.id]).next!==null).sort((a,b)=>
    (progress[b.id]?.updatedAt ?? b.addedAt).localeCompare(progress[a.id]?.updatedAt ?? a.addedAt)));
  let taste = $derived.by(()=>{
    const weights = new Map<string,number>();
    for (const w of pool) {
      const entry = saved.get(w.id);
      if (!entry && !progress[w.id]?.watchedEpisodes.length) continue;
      for (const g of w.genres) weights.set(g,(weights.get(g)||0)+(entry?.status==='Plan to Watch'?1:3));
    }
    return weights;
  });
  let personal=$state(false);
  let favorites=$derived([...taste].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([name])=>name));
  let picks = $derived.by(()=>{
    const keywords = submitted.toLowerCase().split(/\s+/).filter(Boolean);
    return pool.filter(w=>(submitted && !personal) || (!saved.has(w.id) && !progress[w.id]?.watchedEpisodes.length)).map(w=>{
      const info = [w.title,w.romajiTitle,...w.genres,w.description].join(' ').toLowerCase();
      const score = submitted
        ? keywords.filter(k=>info.includes(k)).length*2 + genres.reduce((n,g,i)=>n+(w.genres.includes(g)?4-i:0),0)
        : w.genres.reduce((n,g)=>n+(taste.get(g)||0),0);
      return {w,score};
    }).filter(x=>!submitted || x.score>0).sort((a,b)=>b.score-a.score).slice(0,10);
  });
  async function discover(value:string, byHistory=false) {
    if (busy || !value.trim()) return;
    personal=byHistory;
    query = value.trim();
    busy = true;
    genres = [];
    local = false;
    try {
      const res = await fetch('/api/discover',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query}),signal:AbortSignal.timeout(10000)});
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!Array.isArray(data.genres)) throw Error();
      local = data.mode === 'keywords';
      genres = data.genres;
    } catch { local = true; }
    finally { submitted = query; busy = false; }
  }
</script>

{#if pool.length || ongoing.length}
<section class="mx-auto max-w-[1440px] px-4 pb-8 sm:px-6 lg:px-10" aria-label="Personal discovery">
  {#if ongoing.length}
    <h2>{$preferences.lang==='si'?'දිගටම නරඹන්න':'Continue watching'}</h2>
    <ScrollRail label="continue watching">
    <div class="rail no-scrollbar">
      {#each ongoing as item}
        {@const p = progress[item.id]}
        <button class="resume" onclick={()=>open(item.id)}>
          {#if item.coverImage}<img loading="lazy" src={item.coverImage} alt="" />{/if}
          <span><strong class="line-clamp-2">{item.title}</strong>
            <small>{episodeState(p).watched}{p?.totalEpisodes ? ' / '+p.totalEpisodes : ''} watched · Next EP {episodeState(p).next}</small>
            {#if p?.totalEpisodes}<progress value={episodeState(p).watched} max={p.totalEpisodes} aria-label={item.title}></progress>{/if}
          </span>
        </button>
      {/each}
    </div>
    </ScrollRail>
  {/if}
  {#if pool.length}
    <div class="panel">
      <div class="flex items-center gap-4">
        <AiCaptain {busy}/>
        <div>
          <div class="flex items-center gap-2 text-cyan-200"><Sparkles size={17}/> <b>AI DISCOVERY</b></div>
          <p class="mt-2 font-display text-lg font-bold leading-tight sm:text-2xl">{busy ? "Finding your next anime..." : "What are you in the mood for?"}</p>
        </div>
      </div>
      <form onsubmit={(e)=>{e.preventDefault(); discover(query)}}>
        <input aria-label="Describe your ideal anime" placeholder="A mystery with clever plot twists…" maxlength="240" bind:value={query} disabled={busy}/>
        <button aria-label="Find anime" disabled={busy || !query.trim()}><ArrowRight/></button>
      </form>
      <div class="flex flex-wrap gap-2">
        {#if favorites.length}
          <button disabled={busy} onclick={()=>discover(favorites.join(', '),true)}>{$preferences.lang==='si'?'මට ගැළපෙන ඇනිමේ':'Recommend from my genres'}</button>
        {/if}
        {#each ['Cozy comedy','Dark fantasy','Space adventure'] as mood}
          <button disabled={busy} onclick={()=>discover(mood)}>{mood}</button>
        {/each}
        {#if submitted}<button disabled={busy} onclick={()=>{submitted='';query='';genres=[]}}>Clear ×</button>{/if}
      </div>
      <small>Cloudflare Workers AI receives your search text. For personal picks, only your top genres are sent. Matches come from this page.</small>
      <div aria-live="polite">
        {#if busy}Finding matches…
        {:else}
          <h2>{submitted ? (local ? 'Keyword results' : genres.join(' · ')) : taste.size ? 'For you' : 'Explore today'}</h2>
          {#if !picks.length}No matches here. Try another mood or browse the catalog.{/if}
        {/if}
      </div>
      {#if !busy}
        <ScrollRail label="recommendations">
        <div class="rail no-scrollbar">
          {#each picks as {w}}
            <button class="pick" title={w.title} onclick={()=>open(w.id)}>
              <div>{#if w.coverImage}<img src={w.coverImage} loading="lazy" decoding="async" alt="" />{/if}</div>
              <strong class="line-clamp-2">{w.title}</strong>
              <small>{w.genres.slice(0,2).join(' · ')}</small>
            </button>
          {/each}
        </div>
        </ScrollRail>
      {/if}
    </div>
  {/if}
</section>
{/if}

<style>
  .panel{padding:clamp(16px,3vw,32px);background:radial-gradient(ellipse at top right,#16395a,transparent 65%),#091224;border:1px solid #304969;border-radius:24px}
  b{letter-spacing:.2em;font-size:12px}
  h2{font-weight:700;font-size:1.22rem;margin:1rem 0 .65rem}
  form{display:flex;margin:14px 0 10px;padding:5px;background:#030a19;border-radius:16px;border:1px solid #426180}
  input{min-width:0;flex:1;padding:0 10px;font-size:16px}
  button{cursor:pointer;border-radius:12px;background:#162842;padding:9px 14px;font-size:13px}
  button:hover,button:focus-visible{color:#83edff;background:#233d5e}
  form button{background:#80e6ff;color:#051121}
  .rail{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x proximity;padding:3px 2px 14px}
  .rail button{flex:none;text-align:left;scroll-snap-align:start}
  .resume{width:245px;display:flex;align-items:center;gap:12px}
  .resume img{width:54px;height:78px}
  progress{width:130px;height:5px;accent-color:cyan}
  small{display:block;color:#a6bdd6;font-size:12px;margin-top:6px}
  .rail .pick{
    display:flex;flex-direction:column;align-items:stretch;
    width:clamp(136px,13vw,178px);padding:0 0 12px;
    background:linear-gradient(160deg,#193859,#10213b);
    border:1px solid #325172;border-radius:15px;overflow:hidden;
    transition:border-color .2s,box-shadow .2s,color .2s;
  }
  .pick div{aspect-ratio:2/3;overflow:hidden;background:#142339}
  .pick div img{display:block;border-radius:0;transition:transform .35s ease}
  .pick strong{margin:10px 10px 0;line-height:1.4;min-height:2.8em;overflow-wrap:anywhere}
  .pick small{margin:5px 10px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#b5cce4}
  .rail .pick:is(:hover,:focus-visible){
    background:linear-gradient(160deg,#204972,#163454);
    border-color:#66dafa;box-shadow:0 4px 12px #007bb933;
  }
  .pick:focus-visible{outline:2px solid #86edff;outline-offset:0}
  @media (hover:hover) and (prefers-reduced-motion:no-preference){
    .pick:hover img{transform:scale(1.035)}
  }
  @media (prefers-reduced-motion:reduce){.rail .pick{transition:none}}
  img{border-radius:12px;width:100%;height:100%;object-fit:cover}
  @media(max-width:640px){
    .panel{padding:14px;border-radius:18px;min-width:0}
    .panel>.flex{gap:8px;overflow-wrap:anywhere}
    .panel button:not(.pick){min-height:44px;padding-inline:10px}
    .rail{gap:10px}
    .rail .pick{width:calc((100% - 10px)/2)}
    .resume{max-width:100%}
    .resume span{min-width:0}
    progress{max-width:100%}
  }
</style>
