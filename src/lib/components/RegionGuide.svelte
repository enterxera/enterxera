<script lang="ts">
  import {preferences} from '../preferences';
  let {id}:{id:number}=$props();
  let open=$state(false);
  let message=$state('');
  let groups=$state<Record<string,string[]>>({});
  let link=$state('');
  const countries=['LK','IN','US','GB','JP','AU','CA','NZ','DE','FR','IT','BR','MX','PH','TH','ID','SG','MY','KR','ZA','ES','NL','PK','BD','AE','SA','TR','VN','TW','HK','PL','SE','CH','PT','IE'];
  let names=$derived(new Intl.DisplayNames([$preferences.lang],{type:'region'}));
  $effect(()=>{
    if(!open||!id)return;
    const abort=new AbortController();
    const country=$preferences.region;
    groups={};link='';message='Checking availability…';
    fetch('/api/availability?mal='+id+'&country='+country,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(14000)])})
      .then(r=>r.json()).then(data=>{
        if(abort.signal.aborted)return;
        groups=data.groups||{};link=data.link||'';
        message=data.state==='unconfigured'?'Regional lookup is not configured.':data.state==='unmapped'?'No verified TMDB match for this title.':data.state!=='ok'?'Provider data unavailable.':Object.keys(groups).length?'':'No listings reported for this country.';
      }).catch(()=>{if(!abort.signal.aborted)message='Lookup unavailable. Reopen to retry.'});
    return ()=>abort.abort();
  });
</script>
<details bind:open class="mx-auto my-5 max-w-5xl rounded-2xl border border-sky-300/20 bg-[#0c1c35] p-5">
  <summary class="cursor-pointer font-bold text-cyan-200">{$preferences.lang==='si'?'රට අනුව නරඹන්න':'Where to watch by country'} · {names.of($preferences.region)}</summary>
  <select class="my-4 w-full rounded-xl bg-slate-950 p-3" aria-label="Country" bind:value={$preferences.region}>
    {#each countries as country}<option value={country}>{names.of(country)}</option>{/each}
  </select>
  <p role="status">{message}</p>
  {#each Object.entries(groups) as [type,providers]}<p class="mb-2"><b class="capitalize text-sky-300">{type}</b> · {providers.join(' · ')}</p>{/each}
  {#if link}<a class="text-cyan-200 underline" href={link} target="_blank" rel="noopener noreferrer">View listings on TMDB</a>{/if}
  <small class="mt-3 block text-slate-400">Title-level availability via TMDB and JustWatch. Individual seasons may differ.</small>
</details>
