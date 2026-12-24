<script lang="ts">
  import {onMount} from 'svelte';
  import {countdown} from '../shared/viewer';
  let {at}:{at:number}=$props();
  let now=$state(Date.now());
  onMount(()=>{
    const update=()=>{if(!document.hidden)now=Date.now()};
    const timer=setInterval(update,1000);
    document.addEventListener('visibilitychange',update);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update)};
  });
</script>
<time datetime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{countdown(at-now)}</time>
<style>
  time{font:700 16px var(--font-mono);color:#69efff;font-variant-numeric:tabular-nums}
</style>
