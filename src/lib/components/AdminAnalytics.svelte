<script lang="ts">
  import {onMount} from 'svelte';
  let {audit}:{audit:{total:number;missingMal:number;missingAniList:number;missingTMDB:number;duplicates:number;examples:number[];updated:string;source:string}|null}=$props();
  let results=$state<{name:string;status:string;elapsed:number}[]>([]);
  let pending=$state(false);
  let last=$state('');
  async function check(){
    if(pending || document.hidden)return;
    pending=true;
    try{
      results=await Promise.all([['API','/api/health'],['Episodes','/api/releases?limit=500'],['Calendar','/api/calendar?airType=sub']].map(async ([name,path])=>{
        const start=performance.now();
        let status='Unavailable';
        try{
          const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(18000)});
          if(!r.ok)status='HTTP '+r.status;
          else{
            const data=await r.json();
            if(name==='API')status=data.status==='operational'?'Online':'Unknown';
            else if(Array.isArray(data.items))status=(data.partial?'Partial · ':'')+data.items.length+' records';
          }
        }catch{}
        return {name,status,elapsed:Math.round(performance.now()-start)};
      }));
      last=new Date().toLocaleTimeString();
    }finally{pending=false}
  }
  onMount(()=>{
    void check();
    const timer=setInterval(check,300000);
    return ()=>clearInterval(timer);
  });
</script>
<section class="mb-6 rounded-2xl border border-sky-400/20 bg-slate-950 p-5">
  <h2 class="text-lg font-bold">API health & catalog analytics</h2>
  <button onclick={check} disabled={pending}>{pending?'Checking…':'Refresh checks'} {last}</button>
  <div class="grid gap-3 sm:grid-cols-3">
    {#each results as row}<div class="rounded-xl bg-slate-900 p-3">{row.name}<strong>{row.status}</strong>{row.elapsed} ms</div>{/each}
  </div>
  <a href="/admin?audit=1" data-sveltekit-reload>Scan ID mappings</a>
  {#if audit}
    <p>{audit.total.toLocaleString()} mapped records · {audit.source} · {audit.updated}</p>
    <div class="my-3 grid grid-cols-2 gap-3 md:grid-cols-4">
      {#each [['Missing MAL',audit.missingMal],['Missing AniList',audit.missingAniList],['Missing TMDB',audit.missingTMDB],['Repeated IDs',audit.duplicates]] as item}
        <div class="rounded-xl bg-slate-900 p-3">{item[0]}<strong>{item[1]}</strong></div>
      {/each}
    </div>
    {#if audit.examples.length}<p>Missing TMDB · Review these MAL entries</p>
      {#each audit.examples as id}<a href={'/admin?malId='+id}>#{id}</a>{/each}
    {/if}
  {:else}<p>Scan the merged catalog to find missing identifiers and potential duplicates. No titles are merged automatically.</p>{/if}
</section>
<style>
  section{font-size:13px;color:#c2d8f0}
  strong{display:block;color:#7fe5ff;font-size:17px}
  button,a{display:inline-block;padding:10px;margin:8px 4px 8px 0;background:#12365a;color:white;border-radius:9px;cursor:pointer}
</style>
