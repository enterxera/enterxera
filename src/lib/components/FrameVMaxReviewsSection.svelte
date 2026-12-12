<script lang="ts">
  interface EpisodeVideoReview {
    episode: number;
    youtubeId: string;
    url: string;
    quality: string;
  }

  let {
    animeId,
    animeTitle = '',
    selectedEpisode = $bindable<number | null>(null),
  }: {
    animeId: number;
    animeTitle?: string;
    selectedEpisode?: number | null;
  } = $props();

  let episodes = $state<EpisodeVideoReview[]>([]);
  let activeEp = $state<number | null>(null);

  $effect(() => {
    if (selectedEpisode !== null && episodes.some((e) => e.episode === selectedEpisode)) {
      activeEp = selectedEpisode;
    }
  });

  $effect(() => {
    const id = Number(animeId);
    if (!id) return;
    episodes = [];
    activeEp = null;

    let cancelled = false;
    fetch(`/api/video-reviews?malId=${id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.episodes)) return;
        episodes = data.episodes;
        if (episodes.length > 0) {
          if (selectedEpisode !== null && episodes.some((e) => e.episode === selectedEpisode)) {
            activeEp = selectedEpisode;
          } else {
            activeEp = episodes[episodes.length - 1].episode;
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  });

  let activeReview = $derived(
    episodes.find((e) => e.episode === activeEp) || episodes[episodes.length - 1] || null,
  );

  let videoJsonLd = $derived.by(() => {
    if (!activeReview) return '';
    const payload = {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: `${animeTitle || 'Anime'} Episode ${activeReview.episode} Review & Breakdown`,
      description: `Full 1080p English scene-by-scene review and breakdown of ${animeTitle || 'this anime'} Episode ${activeReview.episode} by FrameVMax on EnterXEra Anime.`,
      thumbnailUrl: [
        `https://i.ytimg.com/vi/${activeReview.youtubeId}/maxresdefault.jpg`,
        `https://i.ytimg.com/vi/${activeReview.youtubeId}/hqdefault.jpg`,
      ],
      embedUrl: `https://www.youtube.com/embed/${activeReview.youtubeId}`,
      contentUrl: activeReview.url,
      publisher: {
        '@type': 'Organization',
        name: 'FrameVMax / EnterXEra Anime',
      },
    };
    return JSON.stringify(payload).replace(/</g, '\\u003c');
  });
</script>

<svelte:head>
  {#if videoJsonLd}
    {@html `<script type="application/ld+json">${videoJsonLd}<\/script>`}
  {/if}
</svelte:head>

{#if episodes.length > 0 && activeReview}
  <section
    id="framevmax-reviews"
    class="rounded-2xl border border-cyan-500/20 bg-[#0b1222]/90 p-5 sm:p-6 shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-md"
  >
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div class="flex items-center gap-3">
        <span
          class="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/25"
        >
          <svg viewBox="0 0 24 24" class="h-5 w-5 fill-current" aria-hidden="true">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
        <div>
          <div class="flex items-center gap-2">
            <h2 class="text-lg sm:text-xl font-bold tracking-tight text-white">
              FrameVMax Episode Reviews
            </h2>
            <span
              class="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-300"
            >
              {activeReview.quality}
            </span>
          </div>
          <p class="text-xs text-slate-400">
            Official English scene-by-scene video breakdowns for {animeTitle || 'this series'}
          </p>
        </div>
      </div>

      <a
        href={activeReview.url}
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/40 hover:bg-cyan-500/10 hover:text-white"
      >
        Watch on YouTube
        <span aria-hidden="true">↗</span>
      </a>
    </div>

    <div class="mb-4 flex flex-wrap gap-2">
      {#each episodes as item (item.episode)}
        <button
          type="button"
          onclick={() => (activeEp = item.episode)}
          class="rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer {activeReview.episode === item.episode
            ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/25'
            : 'border border-white/10 bg-white/5 text-slate-300 hover:border-cyan-400/35 hover:text-white'}"
        >
          Episode {item.episode}
        </button>
      {/each}
    </div>

    <div class="relative w-full overflow-hidden rounded-xl border border-white/10 bg-black aspect-video">
      <iframe
        src={`https://www.youtube.com/embed/${activeReview.youtubeId}?rel=0`}
        title={`${animeTitle || 'Anime'} Episode ${activeReview.episode} Review - FrameVMax`}
        class="absolute inset-0 h-full w-full"
        frameborder="0"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
      ></iframe>
    </div>
  </section>
{/if}
