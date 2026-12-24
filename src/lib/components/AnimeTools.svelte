<script lang="ts">
  import LanguagePicker from "./LanguagePicker.svelte";
  import type {AnimeSummary,WatchlistEntry} from '../../types/anilist';
  import {preferences} from '../preferences';
  import {authStore} from '../stores/authStore.svelte';
  import {choose,wrapped,type Log} from '../shared/plus';
  import {dayKey} from '../shared/viewer';


  let {works,entries,open,watched}:{works:AnimeSummary[];entries:WatchlistEntry[];open:(id:number)=>void;watched:number}=$props();
  let si=$derived($preferences.lang==='si');
  let pool=$derived([...new Map(works.map(w=>[w.id,w])).values()]);
  let first=$state(0), second=$state(0), mood=$state('');
  let left=$derived(pool.find(w=>w.id===first)??pool[0]);
  let right=$derived(pool.find(w=>w.id===second&&w!==left)??pool.find(w=>w!==left));
  let pick=$state<AnimeSummary|null>(null);
  const today=dayKey(Date.now());
  let period=$state(today.slice(0,7));
  let log=$state<Log>({});
  let result=$derived(wrapped(log,period));
  let message=$state('');
  let shareStatus=$state('');
  let profile=$derived('EnterXEra Anime · '+entries.length+' saved · '+watched+' episodes watched · '+entries.filter(e=>e.status==='Completed').length+' completed');
  let articles=$state<{title:string;url:string}[]>([]);
  let newsRequested=false;
  async function news(){
    if(newsRequested)return;
    newsRequested=true;
    try{
      const res=await fetch('/api/anime-news',{signal:AbortSignal.timeout(8000)});
      if(res.ok)articles=(await res.json()).articles;
    }catch{newsRequested=false}
  }
  $effect(()=>{
    const key='exe:activity:'+(authStore.user?.uid||'guest');
    try{log=JSON.parse(localStorage.getItem(key)||'{}')||{}}catch{log={}}
  });
  async function share(){
    shareStatus='';
    try{
      if(navigator.share) await navigator.share({title:'My Anime',text:profile,url:location.origin+'/'});
      else {await navigator.clipboard.writeText(profile);shareStatus='Copied'}
    }catch(e){if((e as Error).name!=='AbortError')shareStatus='Select the text above to copy it.'}
  }
  function roll(){
    const candidates=pool.filter(w=>(!mood||w.genres.includes(mood))&&!entries.some(e=>e.id===w.id&&e.status==='Completed'));
    pick=choose(candidates,pick?.id??0);
    message=pick?'':'No matches. Try a different mood.';
  }

</script>
<div class="tools">
  <details open>
    <summary>{si?'පෙනුම සහ පෞද්ගලිකත්වය':'Appearance & privacy'}</summary>
    <label>Language <LanguagePicker /></label>
    <label>{si?'වර්ණ':'Theme'}<select bind:value={$preferences.theme}><option value="blue">Midnight Blue</option><option value="black">AMOLED Black</option></select></label>
    <label>{si?'නොබැලූ කොටස්වල විස්තර සඟවන්න':'Hide unwatched titles and summaries'}<input type="checkbox" bind:checked={$preferences.shield}/></label>
    <label>{si?'නොබැලූ කථාංගවල රූප සඟවන්න':'Hide unwatched episode images'}<input type="checkbox" bind:checked={$preferences.hideThumbnails}/></label>
    <p>Alt + H Home · Alt + R Releases · Alt + C Calendar · Alt + M My Anime</p>
  </details>
  <details>
    <summary>Anime Wrapped</summary>
    <label>{si?'කාලය':'Period'} <select bind:value={period}>
      {#each [...new Set([today.slice(0,7),today.slice(0,4),...Object.values(log).flatMap(day=>[day.slice(0,7),day.slice(0,4)])])] as key}
        <option value={key}>{key}</option>
      {/each}
    </select></label>
    <h3>{result.episodes} episodes · {result.series} titles</h3>
    {#each result.top.slice(0,5) as [id,count]}
      <button onclick={()=>open(id)}>{entries.find(e=>e.id===id)?.title??'MAL #'+id} · {count}</button>
    {/each}
    <p>Episodes marked watched on this device since tracking began. Removing a mark removes it from the report.</p>
  </details>
  <details>
    <summary>{si?'මගේ පැතිකඩ බෙදාගන්න':'Share my profile'}</summary>
    <p>{profile}</p>
    <button onclick={share}>{si?'බෙදාගන්න':'Share summary'}</button>
    {#if shareStatus}<small>{shareStatus}</small>{/if}
  </details>
  <details>
    <summary>Anime Roulette</summary>
    <label>{si?'කැමති වර්ගය':'Mood'}<select bind:value={mood} onchange={()=>{pick=null;message=''}}>
      <option value="">Surprise me</option>
      {#each [...new Set(pool.flatMap(w=>w.genres))].sort() as g}<option value={g}>{g}</option>{/each}
    </select></label>
    <button onclick={roll}>{si?'තෝරන්න':'Pick a series'}</button>
    {#if pick}<button onclick={()=>open(pick!.id)}>{pick.title} →</button>{:else}<small>{message}</small>{/if}
  </details>
  <details>
    <summary>{si?'ඇනිමේ සසඳන්න':'Compare anime'}</summary>
    {#if left && right}
      <div class="pair">
        {#each [left,right] as row,i}
          <div>
            <select aria-label={'Anime '+(i+1)} value={row.id} onchange={e=>{if(i)second=Number(e.currentTarget.value);else first=Number(e.currentTarget.value)}}>
              {#each pool as w}<option value={w.id} disabled={i===1&&w===left}>{w.title}</option>{/each}
            </select>
            {#if row.coverImage}<img loading="lazy" src={row.coverImage} alt=""/>{/if}
            <button onclick={()=>open(row.id)}>{row.title}</button>
            <p>{row.averageScore?row.averageScore+'%':'Unrated'} · {row.episodes??'?'} EP</p>
            <p>{row.studios.join(', ')||'Studio unknown'}</p>
          </div>
        {/each}
      </div>
    {:else}<p>Waiting for catalog titles.</p>{/if}
  </details>
  <details ontoggle={e=>{if(e.currentTarget.open)void news()}}>
    <summary>{si?'පුවත් සහ පූර්ව ප්‍රචාරක පට':'Anime news & trailers'}</summary>
    {#each articles as story}<a href={story.url} target="_blank" rel="noopener noreferrer">{story.title} ↗</a>{/each}
    <a href="https://www.toei-animation.com/news/" target="_blank" rel="noopener noreferrer">Toei Animation · Official news ↗</a>
    <a href="https://www.crunchyroll.com/news" target="_blank" rel="noopener noreferrer">Crunchyroll News ↗</a>
    <p>Open a title for its official trailer when available.</p>
    {#each pool.filter(w=>w.status==='RELEASING').slice(0,5) as work}<button onclick={()=>open(work.id)}>{work.title}</button>{/each}
  </details>
</div>
<style>
  details{background:#0d213c;border:1px solid #264765;border-radius:14px;padding:12px;margin:10px 0}
  summary{font-weight:700;cursor:pointer;line-height:1.6}
  label{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px}
  select,button,a{background:#07152a;border:1px solid #375d7c;border-radius:10px;padding:10px;color:#cdeeff;cursor:pointer;min-height:42px;max-width:100%}
  button,a{margin-top:10px;display:block;width:100%;text-align:left}
  button:hover,a:hover{border-color:#66d9ff}
  input{width:22px;height:22px;accent-color:#0284c7}
  p,small{display:block;color:#b3cce6;font-size:13px;margin-top:10px}
  h3{font-size:20px;color:#6beaff;margin:14px 0}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px;overflow-wrap:anywhere}
  img{width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:12px;margin-top:10px}
  :global(.amoled) details{background:black}
</style>
