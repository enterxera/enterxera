<script lang="ts">
  interface Props {
    targetUnixSec: number;
    nowMs?: number;
    size?: 'sm' | 'md';
  }

  let { targetUnixSec, nowMs: externalNowMs, size = 'md' }: Props = $props();

  let internalNowMs = $state(Date.now());

  $effect(() => {
    if (externalNowMs !== undefined) return;
    internalNowMs = Date.now();
    const timer = setInterval(() => {
      internalNowMs = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  let effectiveNowMs = $derived(externalNowMs ?? internalNowMs);

  let parts = $derived.by(() => {
    const remaining = Math.max(0, Math.floor(targetUnixSec - effectiveNowMs / 1000));
    const days = Math.floor(remaining / 86400);
    const hours = Math.floor((remaining % 86400) / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    const seconds = remaining % 60;
    return [
      { value: String(days).padStart(2, '0'), label: 'Days', accent: false },
      { value: String(hours).padStart(2, '0'), label: 'Hours', accent: false },
      { value: String(minutes).padStart(2, '0'), label: 'Minutes', accent: false },
      { value: String(seconds).padStart(2, '0'), label: 'Seconds', accent: true },
    ];
  });
</script>

<div
  class="inline-flex items-stretch rounded-2xl border border-cyan-300/25 bg-[#040B1B]/85 shadow-[0_10px_28px_rgba(2,8,24,0.65)] backdrop-blur-xl {size ===
  'sm'
    ? 'px-1.5 py-1.5'
    : 'px-2 py-2'}"
  aria-label="Next episode countdown"
>
  {#each parts as unit, idx (unit.label)}
    {#if idx > 0}
      <div
        aria-hidden="true"
        class="my-1.5 w-px bg-gradient-to-b from-transparent via-sky-300/25 to-transparent"
      ></div>
    {/if}
    <div
      class="flex flex-col items-center justify-center {size === 'sm'
        ? 'min-w-[46px] px-2 py-0.5'
        : 'min-w-[58px] px-2.5 py-1'}"
    >
      <span
        class="font-mono font-bold tracking-tight tabular-nums {size === 'sm'
          ? 'text-base leading-none'
          : 'text-xl leading-none sm:text-2xl'} {unit.accent
          ? 'text-[#22D3EE] drop-shadow-[0_0_10px_rgba(34,211,238,0.45)]'
          : 'text-white'}"
      >
        {unit.value}
      </span>
      <span
        class="mt-1 font-mono uppercase tracking-[0.14em] {size === 'sm'
          ? 'text-[8px]'
          : 'text-[9px]'} {unit.accent ? 'text-cyan-300/80' : 'text-slate-400'}"
      >
        {unit.label}
      </span>
    </div>
  {/each}
</div>
