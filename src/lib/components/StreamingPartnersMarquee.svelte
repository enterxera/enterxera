<script lang="ts">
  import { reveal } from '../actions/reveal';
  import PlatformLogoBadge from './PlatformLogoBadge.svelte';

  const PARTNERS = [
    { platform: 'Crunchyroll', label: 'Crunchyroll' },
    { platform: 'Netflix', label: 'Netflix' },
    { platform: 'HIDIVE', label: 'HIDIVE' },
    { platform: 'Prime Video', label: 'Prime Video' },
    { platform: 'Disney+', label: 'Disney+' },
    { platform: 'Hulu', label: 'Hulu' },
    { platform: 'Bilibili', label: 'Bilibili' },
    { platform: 'YouTube', label: 'Muse Asia' },
    { platform: 'YouTube', label: 'Ani-One' },
    { platform: 'ABEMA', label: 'ABEMA' },
  ];
</script>

<section
  use:reveal
  aria-label="Indexed Licensed Streaming Platforms"
  class="relative z-10 mx-auto max-w-[1440px] px-4 py-4 sm:px-6 lg:px-10"
>
  <div
    class="overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081227]/85 px-4 py-3.5 shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur-md"
  >
    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
      <div class="flex items-center gap-2">
        <span class="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" aria-hidden="true"></span>
        <span class="font-mono text-[10px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
          Official Licensed Platforms Indexed
        </span>
      </div>
      <span class="font-mono text-[10px] text-slate-400">
        100% Legal Simulcast Tracking &amp; FrameVMax 1080p Reviews
      </span>
    </div>

    <div class="marquee-shell relative overflow-hidden">
      <div class="marquee-track flex w-max items-center gap-3">
        {#each [0, 1] as dupIdx (dupIdx)}
          {#each PARTNERS as item (`${dupIdx}-${item.label}`)}
            <div class="shrink-0 transition-transform duration-200 hover:scale-105">
              <PlatformLogoBadge platform={item.platform} label={item.label} />
            </div>
          {/each}
        {/each}
      </div>
    </div>
  </div>
</section>

<style>
  .marquee-shell {
    mask-image: linear-gradient(to right, transparent 0%, #000 6%, #000 94%, transparent 100%);
    -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 6%, #000 94%, transparent 100%);
  }

  .marquee-track {
    animation: exe-marquee 30s linear infinite;
  }

  .marquee-shell:hover .marquee-track {
    animation-play-state: paused;
  }

  @keyframes exe-marquee {
    0% {
      transform: translateX(0);
    }
    100% {
      transform: translateX(-50%);
    }
  }
</style>
