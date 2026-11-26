<script lang="ts">
  import { CheckCircle2, FileText, Mail, Scale, ShieldCheck, Sparkles } from 'lucide-svelte';
  import { fade } from 'svelte/transition';
  import type { AppView } from '../../types/anilist';

  export type PolicyView = 'about' | 'privacy' | 'terms' | 'dmca' | 'contact';

  interface Props {
    view: PolicyView;
    onNavigateView: (view: AppView) => void;
  }

  let { view, onNavigateView }: Props = $props();

  const POLICY_TABS: Array<{ key: PolicyView; label: string }> = [
    { key: 'about', label: 'About Us' },
    { key: 'privacy', label: 'Privacy Policy' },
    { key: 'terms', label: 'Terms of Service' },
    { key: 'dmca', label: 'DMCA Policy' },
    { key: 'contact', label: 'Contact Us' },
  ];

  let senderName = $state('');
  let senderEmail = $state('');
  let subject = $state('General Feedback');
  let message = $state('');
  let sentNotice = $state<string | null>(null);

  function submitContact(e: SubmitEvent) {
    e.preventDefault();
    if (!senderName.trim() || !senderEmail.trim() || !message.trim()) return;
    sentNotice = `Thank you, ${senderName.trim()}. Your inquiry regarding "${subject}" has been prepared — for direct delivery, reach us anytime at contact@enterxera.xyz.`;
    senderName = '';
    senderEmail = '';
    message = '';
  }
</script>

<section in:fade={{ duration: 160 }} class="relative py-8 sm:py-12 lg:py-16">
  <div class="mx-auto max-w-[1120px] px-4 sm:px-6 lg:px-10">
    <!-- Top Tab Switcher -->
    <div class="no-scrollbar mb-6 flex flex-nowrap items-center gap-2 overflow-x-auto border-b border-sky-300/15 pb-4 sm:mb-8 sm:flex-wrap sm:overflow-visible sm:pb-5">
      {#each POLICY_TABS as tab (tab.key)}
        <button
          type="button"
          onclick={() => onNavigateView(tab.key)}
          class="shrink-0 rounded-xl px-4 py-2 text-xs font-bold tracking-wide whitespace-nowrap uppercase transition-colors {view ===
          tab.key
            ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_8px_22px_rgba(14,165,233,0.3)]'
            : 'border border-sky-300/15 bg-[#09152E]/75 text-slate-300 hover:border-cyan-300/35 hover:text-white'}"
        >
          {tab.label}
        </button>
      {/each}
    </div>

    <article class="rounded-3xl border border-sky-300/18 bg-[#09152E]/92 p-5 shadow-[0_24px_64px_rgba(3,10,28,0.68)] md:bg-[#09152E]/75 md:backdrop-blur-2xl sm:p-10">
      {#if view === 'about'}
        <div class="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <Sparkles class="h-4 w-4" />
          <span>About EnterXEra Anime</span>
        </div>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Editorial Anime Reference, Release Schedule &amp; Studio Directory
        </h1>
        <div class="mt-6 space-y-5 text-sm leading-[1.85] text-slate-200/85 sm:text-[15px]">
          <p>
            <strong class="text-white">EnterXEra Anime</strong> is an independent anime metadata archive, seasonal simulcast guide, and studio encyclopedia operating under the <span class="font-mono text-[#38BDF8]">enterxera.xyz</span> web ecosystem. Our mission is to organize complex multi-season anime franchises, airing calendars, and Japanese animation studio filmographies into a fast, distraction-free reading experience.
          </p>
          <p>
            Every series dossier features structured <strong class="text-white">Editorial Overviews &amp; Watch-Order Guides</strong> synthesized directly from verified production attributes—combining studio credits, directors, composers, lead voice cast, thematic profiles, and prequel/sequel continuity—so fans can immediately see where to start watching without plot spoilers.
          </p>

          <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/80 p-5">
            <h2 class="font-display text-base font-bold text-white">
              Metadata Sources &amp; Legal Attribution
            </h2>
            <ul class="mt-3 space-y-2 text-xs leading-relaxed text-slate-300/85 sm:text-sm">
              <li>
                • <strong class="text-white">Official MyAnimeList API v2:</strong> Primary anime identifiers (MAL IDs), canonical titles, scores, synopses, and ranking indexes.
              </li>
              <li>
                • <strong class="text-white">TMDB API Attribution:</strong> This product uses the TMDB API for 100% of verified episode thumbnails/stills, title search assistance, and high-resolution artwork, but is not endorsed or certified by TMDB.
              </li>
              <li>
                • <strong class="text-white">AnimeSchedule API v3 &amp; Ani.zip:</strong> Weekly subbed, raw, and dubbed broadcast schedules, cross-ID episode numbering synchronization, and simulcast platform indicators.
              </li>
              <li>
                • <strong class="text-white">Supplemental AniList GraphQL:</strong> Live broadcast countdowns, Japanese voice cast, studio filmographies, and official streaming links when absent from upstream records.
              </li>
            </ul>
          </div>

          <p class="text-xs text-slate-400">
            EnterXEra Anime is strictly an informational index and release calendar. We do not host video streams, media files, or torrent downloads on our servers.
          </p>
        </div>
      {:else if view === 'privacy'}
        <div class="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <ShieldCheck class="h-4 w-4" />
          <span>Privacy Policy</span>
        </div>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Privacy Policy
        </h1>
        <p class="mt-2 font-mono text-xs text-slate-400">Last Updated: November 2026 · enterxera.xyz</p>

        <div class="mt-6 space-y-5 text-sm leading-[1.85] text-slate-200/85 sm:text-[15px]">
          <section>
            <h2 class="font-display text-lg font-bold text-white">1. Information Stored Locally</h2>
            <p class="mt-1.5">
              EnterXEra Anime does not require user registration or collect personal account databases. Features such as your Watchlist and personal series watch notes are saved exclusively inside your own browser's <span class="font-mono text-[#38BDF8]">localStorage</span> and never leave your device unless explicitly submitted via a support inquiry.
            </p>
          </section>

          <section>
            <h2 class="font-display text-lg font-bold text-white">2. Local Timezone Display</h2>
            <p class="mt-1.5">
              Airing schedules and episode release timestamps automatically format into your local clock using standard browser timezone APIs (<span class="font-mono text-slate-300">Intl.DateTimeFormat</span>). Your location or timezone string is processed client-side only and is never transmitted to or stored on external analytics servers.
            </p>
          </section>

          <section>
            <h2 class="font-display text-lg font-bold text-white">3. Google AdSense &amp; Third-Party Cookies</h2>
            <p class="mt-1.5">
              Third-party vendors, including Google, may use cookies (such as the DoubleClick DART cookie) to serve advertisements based on a visitor's prior visits to this website or other websites on the Internet. Users may opt out of personalized advertising by visiting Google's Ads Settings (<span class="font-mono text-[#38BDF8]">adssettings.google.com</span>) or <span class="font-mono text-[#38BDF8]">aboutads.info</span>.
            </p>
          </section>

          <section>
            <h2 class="font-display text-lg font-bold text-white">4. Server Logs &amp; External Links</h2>
            <p class="mt-1.5">
              Standard web server access logs (HTTP method, path, response status, and browser user-agent) may be retained temporarily for security, caching, and uptime diagnostics. Clicking official streaming links, MyAnimeList records, or studio profiles leads to external websites governed by their own respective privacy policies.
            </p>
          </section>
        </div>
      {:else if view === 'terms'}
        <div class="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <Scale class="h-4 w-4" />
          <span>Terms of Service</span>
        </div>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Terms of Service
        </h1>
        <p class="mt-2 font-mono text-xs text-slate-400">Effective: November 2026</p>

        <div class="mt-6 space-y-5 text-sm leading-[1.85] text-slate-200/85 sm:text-[15px]">
          <section>
            <h2 class="font-display text-lg font-bold text-white">1. Informational Purpose Only</h2>
            <p class="mt-1.5">
              EnterXEra Anime provides anime metadata, broadcast countdowns, production staff credits, studio directories, and editorial viewing guides for informational and educational reference. Release schedules reflect upstream broadcast announcements and may change due to network delays.
            </p>
          </section>

          <section>
            <h2 class="font-display text-lg font-bold text-white">2. Intellectual Property</h2>
            <p class="mt-1.5">
              All anime titles, promotional stills, trailers, and studio trademarks belong to their respective copyright holders, production committees, and Japanese animation studios. EnterXEra editorial commentary, UI code, and original guides belong to EnterXEra.
            </p>
          </section>

          <section>
            <h2 class="font-display text-lg font-bold text-white">3. Acceptable Use</h2>
            <p class="mt-1.5">
              Automated scraping that degrades API availability, attempts to bypass rate limits, or republishes our editorial pages in bulk without attribution is prohibited.
            </p>
          </section>
        </div>
      {:else if view === 'dmca'}
        <div class="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <FileText class="h-4 w-4" />
          <span>Copyright &amp; DMCA Policy</span>
        </div>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          DMCA &amp; Copyright Compliance
        </h1>

        <div class="mt-6 space-y-5 text-sm leading-[1.85] text-slate-200/85 sm:text-[15px]">
          <p>
            EnterXEra Anime respects copyright law and operates exclusively as a metadata catalog and schedule guide. <strong class="text-white">We do not host, store, stream, transcode, or distribute copyrighted video files, episodes, or torrent downloads on our servers.</strong>
          </p>
          <p>
            Artwork thumbnails, episode stills, and metadata displayed on our pages are sourced from public reference databases (MyAnimeList, TMDB, Ani.zip, AniList, Wikimedia Commons) under fair descriptive indexing and official licensing attributions.
          </p>
          <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/80 p-5">
            <h2 class="font-display text-base font-bold text-white">Submitting a Removal Notice</h2>
            <p class="mt-2 text-xs leading-relaxed text-slate-300/85 sm:text-sm">
              If you are a copyright owner or authorized agent and believe any thumbnail, title mark, or metadata reference displayed on EnterXEra Anime infringes your rights, please send a written notice including: (1) identification of the copyrighted work, (2) exact URL/series ID on our site, and (3) your contact details to <span class="font-mono text-[#38BDF8]">contact@enterxera.xyz</span>. Verified notices are reviewed and acted upon promptly within 48 hours.
            </p>
          </div>
        </div>
      {:else}
        <div class="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <Mail class="h-4 w-4" />
          <span>Contact &amp; Support</span>
        </div>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Contact EnterXEra Anime
        </h1>
        <p class="mt-2 text-sm text-slate-300/75">
          Questions about anime metadata, studio attributions, partnership inquiries on <span class="font-mono text-[#38BDF8]">enterxera.xyz</span>, or copyright notices.
        </p>

        <div class="mt-7 grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div class="space-y-4 lg:col-span-5">
            <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/80 p-5">
              <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">Direct Email</div>
              <a
                href="mailto:contact@enterxera.xyz"
                class="mt-1.5 inline-block font-mono text-sm font-semibold text-white hover:text-[#38BDF8]"
              >
                contact@enterxera.xyz
              </a>
              <p class="mt-2 text-xs text-slate-400">
                Main Ecosystem Domain: <span class="font-mono text-slate-200">https://enterxera.xyz</span>
              </p>
            </div>

            <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/80 p-5 text-xs leading-relaxed text-slate-300/80">
              <div class="font-display text-sm font-bold text-white">Response Window</div>
              <p class="mt-1.5">
                Editorial corrections, broken studio logo notifications, and takedown requests are typically processed within 24–48 hours.
              </p>
            </div>
          </div>

          <form onsubmit={submitContact} class="space-y-4 lg:col-span-7">
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label for="contact-name" class="block text-xs font-semibold text-slate-300">
                  Your Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  bind:value={senderName}
                  placeholder="Alex Takahashi"
                  class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#050D20] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                />
              </div>
              <div>
                <label for="contact-email" class="block text-xs font-semibold text-slate-300">
                  Email Address
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  bind:value={senderEmail}
                  placeholder="you@example.com"
                  class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#050D20] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label for="contact-subject" class="block text-xs font-semibold text-slate-300">
                Topic
              </label>
              <select
                id="contact-subject"
                bind:value={subject}
                class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#050D20] px-3.5 py-2.5 text-base text-white focus:border-[#38BDF8] focus:outline-none sm:text-sm"
              >
                <option value="General Feedback">General Feedback</option>
                <option value="Metadata Correction">Metadata / MAL ID Correction</option>
                <option value="Copyright / DMCA">Copyright / DMCA Inquiry</option>
                <option value="Advertising / Partnership">Advertising &amp; Partnership</option>
              </select>
            </div>

            <div>
              <label for="contact-message" class="block text-xs font-semibold text-slate-300">
                Message
              </label>
              <textarea
                id="contact-message"
                rows="4"
                required
                bind:value={message}
                placeholder="Write your message here..."
                class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#050D20] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
              ></textarea>
            </div>

            <button
              type="submit"
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-3 text-xs font-bold tracking-wider text-white uppercase shadow-[0_10px_28px_rgba(14,165,233,0.35)] transition-transform hover:brightness-110 active:scale-[0.98]"
            >
              Send Message
            </button>

            {#if sentNotice}
              <div class="flex items-start gap-2.5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
                <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{sentNotice}</span>
              </div>
            {/if}
          </form>
        </div>
      {/if}
    </article>
  </div>
</section>
