<script lang="ts">
  interface Props {
    size?: number;
    showWordmark?: boolean;
    variant?: 'compact' | 'showcase';
  }

  let { size = 40, showWordmark = true, variant = 'compact' }: Props = $props();

  const LOGO_SRC = '/assets/aistudio/enterxera_logo.png';
</script>

{#if variant === 'showcase'}
  <div class="group inline-flex flex-col items-start select-none">
    <div
      class="relative aspect-[16/9] w-60 overflow-hidden rounded-2xl border border-sky-300/25 bg-[#0b0e15] shadow-[0_16px_42px_rgba(14,165,233,0.22)] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.02] sm:w-72"
    >
      <img
        src={LOGO_SRC}
        alt="EnterXEra Anime logo"
        loading="lazy"
        decoding="async"
        class="h-full w-full object-cover object-center"
      />
      <div
        class="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10"
        aria-hidden="true"
      ></div>
    </div>
  </div>
{:else}
  <span class="group inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0 sm:gap-3">
    <span
      style={`width: ${size}px; height: ${size}px;`}
      class="relative inline-flex shrink-0 items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105"
    >
      <img
        src={LOGO_SRC}
        alt="EnterXEra Anime emblem"
        decoding="async"
        class="h-full w-full object-contain drop-shadow-[0_2px_10px_rgba(14,165,233,0.35)]"
      />
    </span>

    {#if showWordmark}
      <span class="flex flex-col leading-none drop-shadow-[0_2px_4px_rgba(2,6,23,0.95)]">
        <span class="font-display text-[17px] font-bold tracking-tight text-white sm:text-[19px]">
          <span class="bg-gradient-to-b from-white via-slate-100 to-sky-100 bg-clip-text text-transparent">Enter</span><span class="bg-gradient-to-br from-[#A855F7] via-[#38BDF8] to-[#22D3EE] bg-clip-text text-transparent">X</span><span class="bg-gradient-to-b from-white via-slate-100 to-sky-100 bg-clip-text text-transparent">Era</span>
        </span>
        <span class="mt-0.5 font-display text-[8px] font-semibold tracking-[0.32em] text-[#38BDF8] uppercase drop-shadow-[0_1px_4px_rgba(2,6,23,0.95)] sm:text-[9px] sm:tracking-[0.36em]">
          Anime
        </span>
      </span>
    {/if}
  </span>
{/if}
