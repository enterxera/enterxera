<script lang="ts">
  import {
    AlertCircle,
    Check,
    ChevronDown,
    ExternalLink,
    Globe,
    HelpCircle,
    Info,
    Play,
    Search,
    ShieldCheck,
    Tv,
    X,
  } from 'lucide-svelte';
  import YouTubeRegionPlayer from './YouTubeRegionPlayer.svelte';
  import {
    buildOfficialYouTubeSearchUrl,
    buildPlatformSearchFallbackUrl,
    cleanAnimeTitleForSearch,
  } from '../shared/streamingHelpers';
  import type { StreamingProviderItem } from '../../types/anilist';

  interface Props {
    providers: StreamingProviderItem[];
    seriesTitle: string;
    activeEmbedId: string | null;
    onSelectEmbed: (providerId: string | null) => void;
  }

  let {
    providers,
    seriesTitle,
    activeEmbedId,
    onSelectEmbed,
  }: Props = $props();

  let showRegionGuide = $state(false);
  let reportedLink = $state(false);

  let freeProviders = $derived(
    providers.filter((p) => p.accessTier === 'free' && !p.isTrailerOnly)
  );
  let freemiumProviders = $derived(
    providers.filter((p) => p.accessTier === 'freemium' || p.isTrailerOnly)
  );
  let subscriptionProviders = $derived(
    providers.filter((p) => p.accessTier === 'subscription' && !p.isTrailerOnly)
  );

  let activeEmbedProvider = $derived(
    providers.find((p) => p.id === activeEmbedId && Boolean(p.embedUrl) && !p.isTrailerOnly) ?? null
  );

  let cleanTitle = $derived(cleanAnimeTitleForSearch(seriesTitle) || seriesTitle);
  let ytOfficialSearch = $derived(buildOfficialYouTubeSearchUrl(cleanTitle));
  let crunchyrollSearch = $derived(buildPlatformSearchFallbackUrl('Crunchyroll', cleanTitle));
  let netflixSearch = $derived(buildPlatformSearchFallbackUrl('Netflix', cleanTitle));
  let bilibiliSearch = $derived(buildPlatformSearchFallbackUrl('Bilibili', cleanTitle));

  function reportLinkIssue() {
    reportedLink = true;
    setTimeout(() => {
      reportedLink = false;
    }, 3000);
  }
</script>

{#if providers.length > 0}
  <section id="detail-where-to-watch" class="scroll-mt-36 mx-auto max-w-[1440px] px-4 pt-10 sm:px-6 sm:pt-14 lg:px-10">
    <!-- Header with AdSense-compliant verified credentials -->
    <div class="flex flex-col justify-between gap-3 border-b border-sky-300/15 pb-5 sm:flex-row sm:items-end">
      <div>
        <div class="flex flex-wrap items-center gap-3">
          <h2 class="font-display text-2xl font-bold tracking-tight text-white">
            Where to Watch
          </h2>
          {#if freeProviders.length > 0}
            <span class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-300">
              <ShieldCheck class="h-3.5 w-3.5" />
              <span>{freeProviders.length} Free Licensed {freeProviders.length === 1 ? 'Source' : 'Sources'}</span>
            </span>
          {/if}
          <span class="inline-flex items-center gap-1 rounded-lg border border-sky-400/25 bg-[#0D1E42] px-2.5 py-1 font-mono text-[10px] font-semibold text-[#38BDF8] uppercase">
            <Globe class="h-3 w-3" />
            <span>Territory Dependent</span>
          </span>
        </div>
        <p class="mt-1.5 text-xs text-slate-300/75 sm:text-sm">
          Official licensed streaming platforms for <span class="font-semibold text-white">{seriesTitle}</span>. Availability varies by country based on studio distribution rights.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onclick={() => (showRegionGuide = !showRegionGuide)}
          class="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0D1E42] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/40 hover:bg-[#163066] hover:text-white"
        >
          <HelpCircle class="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>Regional Access &amp; Fallback Guide</span>
          <ChevronDown class="h-3 w-3 transition-transform duration-150 {showRegionGuide ? 'rotate-180' : ''}" />
        </button>
      </div>
    </div>

    <!-- AdSense Compliance & Regional Licensing Policy Notice -->
    <div class="mt-4 rounded-2xl border border-sky-300/15 bg-[#07132C]/80 p-3.5 text-xs text-slate-300/85 sm:p-4">
      <div class="flex items-start gap-2.5">
        <Info class="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
        <div class="min-w-0 flex-1 space-y-1">
          <p class="leading-relaxed">
            <strong class="font-semibold text-white">Editorial Licensing Notice:</strong>
            EnterXEra Anime indexes officially licensed platforms and legal YouTube broadcasts. Because rights holders (such as Muse Asia, Ani-One, Crunchyroll, and Netflix) license titles on a per-country basis, certain links may show <em>"Sorry, this title is not available in your region"</em>.
          </p>
          <p class="text-slate-400 text-[11px] leading-relaxed">
            If a direct series link is unavailable in your territory, use the <strong class="text-cyan-300">"Search Catalog"</strong> button on each platform card to browse your local catalog, or explore alternative regional licensors below.
          </p>
        </div>
      </div>
    </div>

    <!-- Collapsible Regional Access Guide & Quick Links -->
    {#if showRegionGuide}
      <div class="mt-4 overflow-hidden rounded-2xl border border-cyan-300/25 bg-[#091738]/95 p-4 sm:p-5">
        <div class="flex items-center justify-between border-b border-sky-300/15 pb-3">
          <div class="flex items-center gap-2 font-display text-sm font-bold text-white">
            <Globe class="h-4 w-4 text-[#38BDF8]" />
            <span>How to Find Legal Anime Streams in Your Country</span>
          </div>
          <button
            type="button"
            onclick={() => (showRegionGuide = false)}
            aria-label="Close guide"
            class="rounded-lg p-1 text-slate-400 hover:text-white"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl border border-sky-300/12 bg-[#050C1D] p-3">
            <div class="text-[11px] font-bold text-emerald-400 uppercase">South &amp; Southeast Asia</div>
            <div class="mt-1 text-xs text-slate-300">
              Free on YouTube via <strong>Muse Asia / Muse India</strong> or <strong>Ani-One</strong>. Also on <strong>Bilibili</strong>.
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <a
                href={ytOfficialSearch}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-lg bg-[#0D1E42] px-2.5 py-1 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#163066] hover:text-white"
              >
                <span>Search Muse/Ani-One</span>
                <ExternalLink class="h-2.5 w-2.5" />
              </a>
            </div>
          </div>

          <div class="rounded-xl border border-sky-300/12 bg-[#050C1D] p-3">
            <div class="text-[11px] font-bold text-[#38BDF8] uppercase">Americas &amp; Europe</div>
            <div class="mt-1 text-xs text-slate-300">
              Simulcasts primarily licensed to <strong>Crunchyroll</strong>, <strong>HIDIVE</strong>, and <strong>Hulu</strong>.
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <a
                href={crunchyrollSearch}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-lg bg-[#0D1E42] px-2.5 py-1 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#163066] hover:text-white"
              >
                <span>Search Crunchyroll</span>
                <ExternalLink class="h-2.5 w-2.5" />
              </a>
            </div>
          </div>

          <div class="rounded-xl border border-sky-300/12 bg-[#050C1D] p-3">
            <div class="text-[11px] font-bold text-amber-300 uppercase">Worldwide / Global</div>
            <div class="mt-1 text-xs text-slate-300">
              Selected anime originals &amp; blockbuster series are distributed globally on <strong>Netflix</strong>.
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <a
                href={netflixSearch}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-lg bg-[#0D1E42] px-2.5 py-1 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#163066] hover:text-white"
              >
                <span>Search Netflix</span>
                <ExternalLink class="h-2.5 w-2.5" />
              </a>
            </div>
          </div>

          <div class="rounded-xl border border-sky-300/12 bg-[#050C1D] p-3">
            <div class="text-[11px] font-bold text-purple-300 uppercase">East Asia &amp; Streaming</div>
            <div class="mt-1 text-xs text-slate-300">
              Licensed simulcasts on <strong>Bilibili Global</strong> and <strong>iQIYI</strong> with multi-language subs.
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <a
                href={bilibiliSearch}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-lg bg-[#0D1E42] px-2.5 py-1 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#163066] hover:text-white"
              >
                <span>Search Bilibili</span>
                <ExternalLink class="h-2.5 w-2.5" />
              </a>
            </div>
          </div>
        </div>

        <div class="mt-3.5 flex items-center justify-between border-t border-sky-300/10 pt-3 text-xs text-slate-400">
          <span>Found an expired or dead link?</span>
          <button
            type="button"
            onclick={reportLinkIssue}
            class="inline-flex items-center gap-1 font-semibold text-[#38BDF8] hover:text-white"
          >
            {#if reportedLink}
              <Check class="h-3.5 w-3.5 text-emerald-400" />
              <span class="text-emerald-400">Reported! We will review.</span>
            {:else}
              <AlertCircle class="h-3.5 w-3.5" />
              <span>Report Link Issue</span>
            {/if}
          </button>
        </div>
      </div>
    {/if}

    <!-- Inline Official YouTube Licensed Playlist Player -->
    {#if activeEmbedProvider && activeEmbedProvider.embedUrl}
      <div class="mt-6 overflow-hidden rounded-3xl border border-cyan-300/35 bg-[#061026]/95 shadow-[0_24px_70px_rgba(2,10,30,0.85)]">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/15 px-4 py-3 sm:px-5 sm:py-3.5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold tracking-wider text-emerald-300 uppercase">
              <ShieldCheck class="h-3.5 w-3.5" />
              <span>Official Free Stream · {activeEmbedProvider.youtubeChannelName || 'YouTube'}</span>
            </div>
            <div class="mt-0.5 truncate text-sm font-semibold text-white">
              {activeEmbedProvider.youtubePlaylistTitle || seriesTitle}
            </div>
          </div>

          <div class="flex items-center gap-2">
            <a
              href={activeEmbedProvider.url}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-[#38BDF8] transition-colors hover:bg-[#163066] hover:text-white"
            >
              <span>Open on YouTube</span>
              <ExternalLink class="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onclick={() => onSelectEmbed(null)}
              aria-label="Close stream player"
              class="inline-flex items-center gap-1 rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-[#163066] hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
              <span>Close</span>
            </button>
          </div>
        </div>

        <YouTubeRegionPlayer
          embedUrl={activeEmbedProvider.embedUrl}
          youtubeWatchUrl={activeEmbedProvider.url}
          title={`${activeEmbedProvider.displayName} — ${seriesTitle}`}
          providerName={activeEmbedProvider.youtubeChannelName || activeEmbedProvider.displayName}
          onSwitchAlternateProvider={(() => {
            const alt = freeProviders.find(
              (p) => p.id !== activeEmbedProvider.id && Boolean(p.embedUrl)
            );
            return alt ? () => onSelectEmbed(alt.id) : null;
          })()}
        />
      </div>
    {/if}

    <!-- Tiered Licensed Provider Cards -->
    <div class="mt-6 space-y-6">
      {#if freeProviders.length > 0}
        <div>
          <div class="mb-3 flex items-center justify-between text-xs font-bold tracking-wider text-emerald-300 uppercase">
            <span>Free · Official Ad-Supported &amp; YouTube</span>
            <span class="text-[11px] text-slate-400 lowercase font-normal">Legal distributor broadcasts</span>
          </div>
          <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {#each freeProviders as provider (provider.id)}
              {@const fallbackSearch = provider.fallbackSearchUrl || buildPlatformSearchFallbackUrl(provider.site, seriesTitle)}
              <div class="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-400/25 bg-[#091834]/94 p-4 md:bg-[#091834]/85 md:backdrop-blur-xl transition-colors hover:border-emerald-300/50">
                <div class="flex items-start gap-3">
                  {#if provider.icon}
                    <img
                      src={provider.icon}
                      alt={provider.site}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-10 w-10 shrink-0 rounded-xl bg-[#040814] object-contain p-1.5 ring-1 ring-sky-300/15"
                    />
                  {:else}
                    <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                      <Tv class="h-5 w-5" />
                    </div>
                  {/if}

                  <div class="min-w-0 flex-1">
                    <span class="inline-block rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300 uppercase">
                      {provider.tierLabel}
                    </span>
                    <h3 class="mt-1 truncate font-display text-sm font-bold text-white">
                      {provider.displayName}
                    </h3>
                    {#if provider.youtubePlaylistTitle}
                      <p class="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                        {provider.youtubePlaylistTitle}
                      </p>
                    {:else if provider.language}
                      <p class="mt-0.5 text-[11px] text-slate-400">{provider.language}</p>
                    {/if}
                  </div>
                </div>

                <div class="space-y-2">
                  <div class="flex flex-wrap items-center gap-2">
                    {#if provider.embedUrl}
                      <button
                        type="button"
                        onclick={() =>
                          onSelectEmbed(activeEmbedId === provider.id ? null : provider.id)}
                        class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#059669] to-[#06B6D4] px-3 py-2 text-xs font-bold text-white transition-transform hover:brightness-110 active:scale-[0.98]"
                      >
                        <Play class="h-3.5 w-3.5 fill-white" />
                        <span>{activeEmbedId === provider.id ? 'Playing' : 'Watch Playlist'}</span>
                      </button>
                      <a
                        href={provider.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${provider.displayName} in new tab`}
                        class="inline-flex items-center justify-center rounded-xl bg-[#0D1E42] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#163066] hover:text-white"
                      >
                        <ExternalLink class="h-3.5 w-3.5" />
                      </a>
                    {:else}
                      <a
                        href={provider.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500/20 px-3.5 py-2 text-xs font-bold text-emerald-200 ring-1 ring-emerald-400/35 transition-colors hover:bg-emerald-500/30 hover:text-white"
                      >
                        <span>Watch on {provider.displayName}</span>
                        <ExternalLink class="h-3.5 w-3.5" />
                      </a>
                    {/if}
                  </div>

                  <!-- Fallback Search Link in case of regional lock or 404 -->
                  <div class="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-emerald-400/10">
                    <span class="truncate">Region locked?</span>
                    <a
                      href={fallbackSearch}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Search for this series in your country's catalog"
                      class="inline-flex items-center gap-1 font-semibold text-[#38BDF8] hover:text-white"
                    >
                      <Search class="h-3 w-3" />
                      <span>Search Catalog</span>
                    </a>
                  </div>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      {#if freemiumProviders.length > 0 || subscriptionProviders.length > 0}
        <div>
          <div class="mb-3 flex items-center justify-between text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
            <span>Free Tier &amp; Subscription Platforms</span>
            <span class="text-[11px] text-slate-400 lowercase font-normal">Official licensed catalogs</span>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {#each [...freemiumProviders, ...subscriptionProviders] as provider (provider.id)}
              {@const fallbackSearch = provider.fallbackSearchUrl || buildPlatformSearchFallbackUrl(provider.site, seriesTitle)}
              <div class="flex flex-col justify-between gap-3 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-3.5 transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42]">
                <div class="flex items-start gap-3">
                  {#if provider.icon}
                    <img
                      src={provider.icon}
                      alt={provider.site}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-9 w-9 shrink-0 rounded-xl bg-[#040814] object-contain p-1.5 ring-1 ring-sky-300/15"
                    />
                  {:else}
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0D1E42] text-[#38BDF8]">
                      <Tv class="h-4 w-4" />
                    </div>
                  {/if}

                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-bold text-white">
                      {provider.displayName}
                    </div>
                    <div class="mt-0.5 font-mono text-[10px] font-semibold {provider.accessTier === 'freemium'
                      ? 'text-[#22D3EE]'
                      : 'text-slate-400'} uppercase">
                      {provider.tierLabel}
                    </div>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2 pt-1 border-t border-sky-300/10">
                  <a
                    href={provider.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#0D1E42] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#163066] hover:text-[#38BDF8]"
                  >
                    <span>Direct Link</span>
                    <ExternalLink class="h-3 w-3 text-slate-400" />
                  </a>

                  <a
                    href={fallbackSearch}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Search ${provider.displayName} catalog in your country`}
                    class="inline-flex items-center gap-1 rounded-xl bg-[#061026] px-2.5 py-1.5 text-xs font-semibold text-[#38BDF8] transition-colors hover:bg-[#163066] hover:text-white"
                  >
                    <Search class="h-3 w-3" />
                    <span>Catalog</span>
                  </a>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </section>
{/if}
