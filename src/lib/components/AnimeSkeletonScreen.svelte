<script lang="ts">
  export type SkeletonVariant =
    | 'hero'
    | 'shelf'
    | 'catalog-grid'
    | 'catalog-table'
    | 'releases'
    | 'calendar-spotlight'
    | 'calendar-grid'
    | 'studios'
    | 'detail'
    | 'episodes'
    | 'watch-order';

  interface Props {
    variant: SkeletonVariant;
    count?: number;
    showRank?: boolean;
    label?: string;
  }

  let {
    variant,
    count,
    showRank = false,
    label = 'Loading anime data...',
  }: Props = $props();

  let itemCount = $derived(
    count ??
      (variant === 'catalog-grid'
        ? 10
        : variant === 'episodes' || variant === 'catalog-table'
          ? 8
          : variant === 'watch-order'
            ? 4
            : 6)
  );

  let indices = $derived(Array.from({ length: itemCount }, (_, i) => i));
</script>

<div class="skeleton" role="status" aria-busy="true" aria-label={label}>
  <span class="sr-only">{label}</span>

  {#if variant === 'hero'}
    <div
      class="relative flex min-h-[540px] w-full items-end overflow-hidden bg-[#060E20] px-4 pt-24 pb-9 sm:min-h-[640px] sm:px-6 sm:pt-32 sm:pb-12 lg:min-h-[min(86vh,760px)] lg:px-10 lg:pb-14"
    >
      <div
        class="pointer-events-none absolute inset-0 opacity-65"
        aria-hidden="true"
        style="background: radial-gradient(55% 60% at 72% 35%, rgba(37, 99, 235, 0.2), transparent 72%), linear-gradient(180deg, rgba(4, 8, 20, 0.45) 0%, #040814 100%);"
      ></div>

      <div
        class="relative z-10 mx-auto flex w-full max-w-[1440px] flex-col justify-between gap-7 sm:gap-10 lg:flex-row lg:items-end"
      >
        <div class="w-full max-w-2xl">
          <div class="exe-shimmer-soft h-3.5 w-56 rounded-md"></div>
          <div class="exe-shimmer mt-4 h-12 w-3/4 max-w-lg rounded-xl sm:h-16"></div>
          <div class="exe-shimmer-soft mt-4 h-4 w-72 max-w-full rounded-md"></div>
          <div class="mt-4 space-y-2.5">
            <div class="exe-shimmer-soft h-4 w-full max-w-xl rounded-md"></div>
            <div class="exe-shimmer-soft h-4 w-11/12 max-w-lg rounded-md"></div>
            <div class="exe-shimmer-soft h-4 w-2/3 max-w-sm rounded-md"></div>
          </div>
          <div class="mt-6 flex flex-col gap-2.5 sm:mt-7 sm:flex-row sm:items-center sm:gap-3.5">
            <div class="exe-shimmer h-11 w-full rounded-xl sm:w-52"></div>
            <div class="exe-shimmer-soft h-11 w-full rounded-xl sm:w-44"></div>
          </div>
        </div>

        <div class="flex w-full flex-col items-start gap-3 lg:w-auto lg:items-end">
          <div class="flex items-center gap-2.5">
            <div class="exe-shimmer-soft h-4 w-14 rounded-md"></div>
            <div class="exe-shimmer h-9 w-9 rounded-full"></div>
            <div class="exe-shimmer h-9 w-9 rounded-full"></div>
          </div>
          <div class="flex w-full items-center gap-2 overflow-hidden lg:grid lg:w-auto lg:grid-cols-5">
            {#each Array.from({ length: 10 }, (_, idx) => idx) as idx (idx)}
              <div class="exe-shimmer aspect-[3/4] w-12 shrink-0 rounded-xl sm:w-14"></div>
            {/each}
          </div>
        </div>
      </div>
    </div>
  {:else if variant === 'shelf'}
    <div class="no-scrollbar mt-5 flex gap-3.5 overflow-hidden pb-4 sm:mt-6 sm:gap-5 lg:gap-6">
      {#each indices as idx (idx)}
        <div class="w-[154px] shrink-0 sm:w-[210px] lg:w-[238px]">
          <div
            class="exe-shimmer aspect-[3/4] w-full rounded-2xl border border-sky-300/12 shadow-[0_12px_28px_rgba(3,10,28,0.5)]"
          ></div>
          <div class="mt-3 flex items-start gap-2.5">
            {#if showRank}
              <div class="exe-shimmer-soft h-6 w-7 shrink-0 rounded-md"></div>
            {/if}
            <div class="min-w-0 flex-1 space-y-2">
              <div class="exe-shimmer h-4 w-4/5 rounded-md"></div>
              <div class="exe-shimmer-soft h-3 w-1/2 rounded-md"></div>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {:else if variant === 'catalog-grid'}
    <div
      class="mt-6 grid grid-cols-2 gap-3.5 sm:mt-7 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5"
    >
      {#each indices as idx (idx)}
        <div>
          <div
            class="exe-shimmer aspect-[3/4] w-full rounded-2xl border border-sky-300/12 shadow-[0_12px_28px_rgba(3,10,28,0.5)]"
          ></div>
          <div class="mt-3 space-y-2">
            <div class="exe-shimmer h-4 w-4/5 rounded-md"></div>
            <div class="exe-shimmer-soft h-3 w-1/2 rounded-md"></div>
          </div>
        </div>
      {/each}
    </div>
  {:else if variant === 'catalog-table'}
    <div
      class="mt-7 overflow-hidden rounded-2xl border border-sky-300/15 bg-[#0A1428]/90 md:bg-[#0A1428]/60 md:backdrop-blur-xl"
    >
      <div class="border-b border-sky-300/15 px-5 py-4">
        <div class="exe-shimmer-soft h-3.5 w-64 rounded-md"></div>
      </div>
      <div class="divide-y divide-sky-300/10">
        {#each indices as idx (idx)}
          <div class="grid grid-cols-12 items-center gap-4 px-5 py-4">
            <div class="exe-shimmer-soft col-span-2 h-3.5 w-14 rounded sm:col-span-1"></div>
            <div class="col-span-6 space-y-1.5 sm:col-span-5">
              <div class="exe-shimmer h-4 w-3/4 rounded-md"></div>
              <div class="exe-shimmer-soft h-3 w-1/2 rounded-md"></div>
            </div>
            <div class="exe-shimmer-soft col-span-2 hidden h-3.5 w-24 rounded sm:block"></div>
            <div class="exe-shimmer-soft col-span-2 hidden h-3.5 w-14 rounded md:block"></div>
            <div class="exe-shimmer col-span-4 ml-auto h-4 w-12 rounded sm:col-span-2"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else if variant === 'releases'}
    <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {#each indices as idx (idx)}
        <div class="overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/85">
          <div class="exe-shimmer aspect-video w-full"></div>
          <div class="space-y-3 p-4">
            <div class="flex items-center justify-between gap-2">
              <div class="exe-shimmer-soft h-3.5 w-28 rounded-md"></div>
              <div class="exe-shimmer-soft h-3.5 w-16 rounded-md"></div>
            </div>
            <div class="exe-shimmer h-4 w-4/5 rounded-md"></div>
            <div class="exe-shimmer-soft h-3.5 w-3/5 rounded-md"></div>
            <div class="flex items-center justify-between border-t border-sky-300/10 pt-3">
              <div class="exe-shimmer-soft h-3 w-24 rounded-md"></div>
              <div class="exe-shimmer-soft h-3 w-16 rounded-md"></div>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {:else if variant === 'calendar-spotlight'}
    <div class="flex h-full flex-col justify-between gap-4">
      <div class="flex items-center justify-between gap-3">
        <div class="exe-shimmer-soft h-4 w-32 rounded-md"></div>
        <div class="exe-shimmer-soft h-4 w-20 rounded-md"></div>
      </div>
      <div class="flex items-center gap-4">
        <div class="exe-shimmer h-28 w-20 shrink-0 rounded-2xl border border-sky-300/12"></div>
        <div class="flex-1 space-y-2.5">
          <div class="exe-shimmer-soft h-3.5 w-28 rounded-md"></div>
          <div class="exe-shimmer h-5 w-4/5 rounded-md"></div>
          <div class="exe-shimmer-soft h-3.5 w-2/3 rounded-md"></div>
        </div>
      </div>
      <div class="exe-shimmer h-10 w-full rounded-xl"></div>
    </div>
  {:else if variant === 'calendar-grid'}
    <div class="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {#each indices as idx (idx)}
        <div
          class="flex gap-4 rounded-2xl border border-sky-300/15 bg-[#081228]/80 p-4"
        >
          <div class="exe-shimmer h-32 w-24 shrink-0 rounded-xl border border-sky-300/12"></div>
          <div class="flex min-w-0 flex-1 flex-col justify-between py-0.5">
            <div class="space-y-2">
              <div class="exe-shimmer-soft h-3 w-24 rounded-md"></div>
              <div class="exe-shimmer h-4 w-11/12 rounded-md"></div>
              <div class="exe-shimmer-soft h-3.5 w-2/3 rounded-md"></div>
            </div>
            <div class="flex items-center justify-between pt-3">
              <div class="exe-shimmer-soft h-3 w-20 rounded-md"></div>
              <div class="exe-shimmer h-7 w-20 rounded-lg"></div>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {:else if variant === 'studios'}
    <div class="space-y-6">
      <div
        class="rounded-3xl border border-sky-300/15 bg-[#09152E]/85 p-5 sm:p-8"
      >
        <div class="flex flex-wrap items-center justify-between gap-4 border-b border-sky-300/12 pb-6">
          <div class="flex items-center gap-4">
            <div class="exe-shimmer h-16 w-36 rounded-xl border border-sky-300/15"></div>
            <div class="space-y-2">
              <div class="exe-shimmer-soft h-3.5 w-28 rounded-md"></div>
              <div class="exe-shimmer h-7 w-48 rounded-lg"></div>
            </div>
          </div>
          <div class="exe-shimmer-soft h-9 w-24 rounded-xl"></div>
        </div>
        <div class="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-5">
          {#each Array.from({ length: 5 }, (_, idx) => idx) as idx (idx)}
            <div class="space-y-2.5">
              <div class="exe-shimmer aspect-[3/4] w-full rounded-2xl"></div>
              <div class="exe-shimmer-soft h-3.5 w-3/4 rounded-md"></div>
            </div>
          {/each}
        </div>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {#each Array.from({ length: 8 }, (_, idx) => idx) as idx (idx)}
          <div
            class="flex items-center gap-3.5 rounded-2xl border border-sky-300/12 bg-[#09152E]/75 p-4"
          >
            <div class="exe-shimmer h-12 w-14 shrink-0 rounded-xl"></div>
            <div class="flex-1 space-y-2">
              <div class="exe-shimmer h-4 w-3/4 rounded-md"></div>
              <div class="exe-shimmer-soft h-3 w-1/2 rounded-md"></div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {:else if variant === 'detail'}
    <div
      class="relative min-h-[540px] overflow-hidden bg-[#060E20] pt-24 pb-14 sm:pt-24 lg:min-h-[560px] lg:pt-28 lg:pb-16"
    >
      <div
        class="pointer-events-none absolute inset-0"
        aria-hidden="true"
        style="background: radial-gradient(60% 50% at 70% 25%, rgba(37, 99, 235, 0.2), transparent 72%), linear-gradient(180deg, rgba(4, 8, 20, 0.4) 0%, #040814 100%);"
      ></div>
      <div class="relative z-10 mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
        <div class="exe-shimmer-soft h-9 w-36 rounded-xl"></div>
        <div class="mt-8 flex flex-col gap-6 sm:mt-10 sm:gap-8 lg:flex-row lg:items-end">
          <div
            class="exe-shimmer hidden aspect-[2/3] w-52 shrink-0 rounded-2xl border border-sky-300/15 lg:block"
          ></div>
          <div class="flex-1 space-y-4">
            <div class="exe-shimmer-soft h-4 w-56 rounded-md"></div>
            <div class="exe-shimmer h-12 w-3/4 max-w-2xl rounded-xl sm:h-14"></div>
            <div class="exe-shimmer-soft h-4 w-72 max-w-full rounded-md"></div>
            <div class="space-y-2 pt-1">
              <div class="exe-shimmer-soft h-4 w-full max-w-xl rounded-md"></div>
              <div class="exe-shimmer-soft h-4 w-5/6 max-w-lg rounded-md"></div>
            </div>
            <div class="mt-6 flex flex-wrap gap-3 pt-2">
              <div class="exe-shimmer h-12 w-full rounded-xl sm:w-52"></div>
              <div class="exe-shimmer-soft h-12 w-44 rounded-xl"></div>
              <div class="exe-shimmer-soft h-12 w-32 rounded-xl"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  {:else if variant === 'episodes'}
    <div class="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-4">
      {#each indices as idx (idx)}
        <div class="overflow-hidden rounded-2xl border border-sky-300/15 bg-[#09152E]/85">
          <div class="exe-shimmer aspect-[16/9] w-full"></div>
          <div class="space-y-2.5 p-4">
            <div class="exe-shimmer-soft h-3 w-28 rounded-md"></div>
            <div class="exe-shimmer h-4 w-5/6 rounded-md"></div>
            <div class="exe-shimmer-soft h-3 w-2/3 rounded-md"></div>
          </div>
        </div>
      {/each}
    </div>
  {:else if variant === 'watch-order'}
    <div>
      <div class="border-b border-sky-300/15 pb-5">
        <div class="exe-shimmer h-7 w-48 rounded-lg"></div>
        <div class="exe-shimmer-soft mt-2 h-4 w-80 max-w-full rounded-md"></div>
      </div>
      <div class="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each indices as idx (idx)}
          <div
            class="flex items-center gap-3.5 rounded-2xl border border-sky-300/15 bg-[#09152E]/80 p-3.5"
          >
            <div class="exe-shimmer h-20 w-14 shrink-0 rounded-xl"></div>
            <div class="flex-1 space-y-2">
              <div class="exe-shimmer-soft h-3 w-20 rounded-md"></div>
              <div class="exe-shimmer h-4 w-4/5 rounded-md"></div>
              <div class="exe-shimmer-soft h-3 w-2/3 rounded-md"></div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  @media(prefers-reduced-motion:no-preference){
    .skeleton{animation:skeleton-in .18s ease-out}
    @keyframes skeleton-in{from{opacity:.3}}
  }
</style>
