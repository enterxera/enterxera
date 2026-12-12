<script lang="ts">
  import { reveal } from '../actions/reveal';
  import PlatformLogoBadge from './PlatformLogoBadge.svelte';

  const PARTNERS = [
    { platform: 'Crunchyroll', label: 'Crunchyroll' },
    { platform: 'Netflix', label: 'NETFLIX' },
    { platform: 'HIDIVE', label: 'HIDIVE' },
    { platform: 'Prime Video', label: 'prime video' },
    { platform: 'Disney+', label: 'Disney+' },
    { platform: 'Hulu', label: 'hulu' },
    { platform: 'Bilibili', label: 'bilibili' },
    { platform: 'YouTube', label: 'Muse Asia' },
    { platform: 'YouTube', label: 'Ani-One' },
    { platform: 'ABEMA', label: 'ABEMA' },
  ];
</script>

<section
  use:reveal
  aria-label="Indexed Streaming Platforms"
  class="hidden md:block relative z-10 mx-auto max-w-[1440px] px-6 py-8 lg:px-10"
>
  <div class="marquee-shell relative overflow-hidden py-2">
    <div class="marquee-track flex w-max items-center gap-16">
      {#each [0, 1] as dupIdx (dupIdx)}
        {#each PARTNERS as item (`${dupIdx}-${item.label}`)}
          <div
            class="flex shrink-0 items-center gap-4 text-slate-200/80 grayscale brightness-200 opacity-75 transition-all duration-300 hover:opacity-100 hover:grayscale-0 hover:brightness-100 hover:scale-105"
          >
            <span class="scale-[1.85] inline-flex items-center">
              <PlatformLogoBadge platform={item.platform} label={item.label} iconOnly={true} />
            </span>
            <span class="font-display text-xl font-extrabold tracking-wide whitespace-nowrap">
              {item.label}
            </span>
          </div>
        {/each}
      {/each}
    </div>
  </div>
</section>

<style>
  .marquee-shell {
    mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 92%, transparent 100%);
    -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 92%, transparent 100%);
  }

  .marquee-track {
    animation: exe-marquee 32s linear infinite;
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
