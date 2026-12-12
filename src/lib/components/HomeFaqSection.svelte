<script lang="ts">
  import { ChevronDown, HelpCircle } from 'lucide-svelte';
  import { reveal } from '../actions/reveal';

  interface FaqItem {
    q: string;
    a: string;
  }

  const FAQS: FaqItem[] = [
    {
      q: 'What is EnterXEra Anime?',
      a: 'EnterXEra Anime (anime.enterxera.xyz) is a fast, 100% legal anime discovery platform featuring a searchable 20,000+ series catalog, real-time local-time simulcast release calendar, studio chronicles, episode guides, and embedded FrameVMax 1080p English episode video reviews.',
    },
    {
      q: 'How do FrameVMax Episode Video Reviews work?',
      a: 'Whenever a major new anime episode airs, our companion channel FrameVMax publishes a spoiler-structured 1080p English scene-by-scene review and breakdown. Each review is automatically linked to its matching anime page and episode card so you can watch it right inside EnterXEra.',
    },
    {
      q: 'Are all streaming links on EnterXEra Anime official and legal?',
      a: 'Yes. EnterXEra Anime only indexes officially licensed streaming platforms — including Crunchyroll, Netflix, HIDIVE, Prime Video, Disney+, Hulu, Bilibili, Muse Asia, and Ani-One — and never hosts pirated video files.',
    },
    {
      q: 'How do Live Airing Alerts and Watchlists work?',
      a: 'You can enable browser Airing Alerts directly from the bottom-right notification button to get notified when new episodes drop. Signing in with Google lets you sync your personal Watchlist, episode progress, and community ratings across devices.',
    },
    {
      q: 'How can rights holders submit a DMCA or metadata correction request?',
      a: 'We maintain a dedicated compliance desk. Rights holders can file a statutory notice via our /dmca portal or email dmca@enterxera.xyz directly — every submission receives an instant reference receipt and is reviewed within 24–48 hours.',
    },
  ];

  let openIndex = $state<number | null>(0);

  function toggle(idx: number) {
    openIndex = openIndex === idx ? null : idx;
  }

  const faqJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQS.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  }).replace(/</g, '\\u003c');
</script>

<svelte:head>
  {@html `<script type="application/ld+json">${faqJsonLd}<\/script>`}
</svelte:head>

<section
  use:reveal
  id="home-faq"
  class="relative z-10 mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-10"
>
  <div
    class="rounded-3xl border border-sky-300/15 bg-[#081227]/90 p-6 sm:p-10 shadow-[0_16px_50px_rgba(0,0,0,0.45)] backdrop-blur-md"
  >
    <div class="mb-8 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <div
          class="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 font-mono text-[11px] font-bold tracking-wider text-cyan-300 uppercase"
        >
          <HelpCircle class="h-3.5 w-3.5" />
          <span>Frequently Asked Questions</span>
        </div>
        <h2 class="mt-3 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Everything About EnterXEra &amp; FrameVMax
        </h2>
      </div>
      <p class="max-w-md text-xs leading-relaxed text-slate-400 sm:text-right sm:text-sm">
        Quick answers on legal simulcast tracking, 1080p episode video reviews, airing alerts, and compliance.
      </p>
    </div>

    <div class="space-y-3">
      {#each FAQS as item, idx (item.q)}
        {@const isOpen = openIndex === idx}
        <div
          class="overflow-hidden rounded-2xl border transition-colors duration-200 {isOpen
            ? 'border-cyan-400/40 bg-[#0C1B3A]/90'
            : 'border-sky-300/15 bg-[#060F22]/75 hover:border-sky-300/30'}"
        >
          <button
            type="button"
            onclick={() => toggle(idx)}
            aria-expanded={isOpen}
            class="flex w-full items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer"
          >
            <span class="text-sm font-semibold text-white sm:text-base">{item.q}</span>
            <ChevronDown
              class="h-4 w-4 shrink-0 text-cyan-300 transition-transform duration-200 {isOpen
                ? 'rotate-180'
                : ''}"
            />
          </button>
          {#if isOpen}
            <div class="border-t border-sky-300/10 px-5 pb-4 pt-3 text-xs leading-relaxed text-slate-300 sm:text-sm">
              {item.a}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  </div>
</section>
