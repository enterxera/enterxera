<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ChevronLeft, ChevronRight } from 'lucide-svelte';

  let { children, label }: { children: Snippet; label: string } = $props();
  let frame: HTMLDivElement;
  let left = $state(false);
  let right = $state(false);

  function move(direction: number) {
    const rail = frame.firstElementChild!;
    rail.scrollBy({
      left: direction * Math.max(64, rail.clientWidth * 0.8),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }

  $effect(() => {
    const rail = frame.firstElementChild!;
    function measure() {
      const end = rail.scrollWidth - rail.clientWidth;
      left = rail.clientWidth > 0 && rail.scrollLeft > 1;
      right = rail.clientWidth > 0 && rail.scrollLeft < end - 1;
    }
    const sizes = new ResizeObserver(measure);
    function observeItems() {
      sizes.disconnect();
      sizes.observe(rail);
      for (const item of rail.children) sizes.observe(item);
      measure();
    }
    const changes = new MutationObserver(observeItems);
    changes.observe(rail, {childList:true});
    observeItems();
    rail.addEventListener('scroll', measure, {passive:true});
    return () => {
      changes.disconnect();
      sizes.disconnect();
      rail.removeEventListener('scroll', measure);
    };
  });
</script>

<div class="scroll-frame" bind:this={frame}>
  {@render children()}
  {#if left}
    <button type="button" aria-label={`Scroll ${label} left`} onclick={() => move(-1)}>
      <ChevronLeft size={20}/>
    </button>
  {/if}
  {#if right}
    <button type="button" class="forward" aria-label={`Scroll ${label} right`} onclick={() => move(1)}>
      <ChevronRight size={20}/>
    </button>
  {/if}
</div>

<style>
  .scroll-frame {position:relative;display:flow-root;min-width:0;max-width:100%;flex-shrink:0}
  button {
    position:absolute;top:50%;left:2px;translate:0 -50%;z-index:10;
    display:grid;place-items:center;width:38px;height:38px;cursor:pointer;
    border-radius:50%;border:1px solid #99eaff66;background:#05132dcc;
    color:#e0f8ff;backdrop-filter:blur(12px);box-shadow:0 3px 14px #01081e99;
    transition:background .2s,box-shadow .2s,border-color .2s;
  }
  button.forward {left:auto;right:2px}
  button:hover,button:focus-visible {
    border-color:#67e8f9;background:#0c3756eb;box-shadow:0 0 18px #22d3ee77;
  }
  @media(max-width:640px){button{width:32px;height:32px}}
</style>
