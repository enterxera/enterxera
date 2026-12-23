<script lang="ts">
  import ScrollRail from './ScrollRail.svelte';
  import {
    Check,
    CheckCircle2,
    Copy,
    Download,
    ExternalLink,
    FileText,
    Loader2,
    Mail,
    Plus,
    Printer,
    Scale,
    ShieldAlert,
    ShieldCheck,
    Trash2,
  } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { authStore } from '../stores/authStore.svelte';
  import type { AppView } from '../../types/anilist';

  export type PolicyView = 'about' | 'privacy' | 'terms' | 'dmca' | 'contact';

  interface Props {
    view: PolicyView;
    onNavigateView: (view: AppView) => void;
    onClearWatchlist?: () => void;
  }

  let { view, onNavigateView, onClearWatchlist }: Props = $props();

  const POLICY_TABS: Array<{ key: PolicyView; label: string }> = [
    { key: 'dmca', label: 'DMCA Policy' },
    { key: 'privacy', label: 'Privacy Policy' },
    { key: 'terms', label: 'Terms of Service' },
    { key: 'about', label: 'About Us' },
    { key: 'contact', label: 'Contact Us' },
  ];

  const TOC_MAP: Record<PolicyView, Array<{ id: string; label: string }>> = {
    dmca: [
      { id: 'dmca-overview', label: '01. Safe Harbor & Index Scope' },
      { id: 'dmca-requirements', label: '02. Required Notice Elements' },
      { id: 'dmca-filing', label: '03. Submit DMCA Notice' },
      { id: 'dmca-counter', label: '04. Counter-Notification' },
      { id: 'dmca-agent', label: '05. Designated Agent & Policy' },
    ],
    privacy: [
      { id: 'privacy-controller', label: '01. Scope & Data Controller' },
      { id: 'privacy-local', label: '02. Browser Storage & Sign-In' },
      { id: 'privacy-controls', label: '03. Your Data Controls' },
      { id: 'privacy-logs', label: '04. Server Logs & Security' },
      { id: 'privacy-apis', label: '05. Third-Party Services' },
      { id: 'privacy-ads', label: '06. Cookies & Advertising' },
      { id: 'privacy-rights', label: '07. GDPR & CCPA Rights' },
      { id: 'privacy-children', label: '08. Children & Updates' },
    ],
    terms: [
      { id: 'terms-acceptance', label: '01. Acceptance of Terms' },
      { id: 'terms-scope', label: '02. Informational Purpose Only' },
      { id: 'terms-ip', label: '03. Intellectual Property' },
      { id: 'terms-conduct', label: '04. Acceptable Use' },
      { id: 'terms-third-party', label: '05. External Links & Media' },
      { id: 'terms-warranty', label: '06. Disclaimer of Warranties' },
      { id: 'terms-liability', label: '07. Limitation of Liability' },
      { id: 'terms-governing', label: '08. Modifications & Law' },
    ],
    about: [
      { id: 'about-mission', label: '01. Who We Are' },
      { id: 'about-features', label: '02. Platform Features' },
      { id: 'about-index', label: '03. Informational Index Only' },
      { id: 'about-community', label: '04. Community & Support' },
    ],
    contact: [
      { id: 'contact-channels', label: '01. Official Desks' },
      { id: 'contact-form', label: '02. Submit an Inquiry' },
    ],
  };

  let copiedKey = $state<string | null>(null);

  function copyValue(key: string, text: string) {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        copiedKey = key;
        setTimeout(() => {
          if (copiedKey === key) copiedKey = null;
        }, 2000);
      })
      .catch(() => {
        // Ignore clipboard errors in restricted frames
      });
  }

  function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
    if (typeof window === 'undefined') return;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function scrollToSection(sectionId: string) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function printLegalDocument() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  // --- DMCA Interactive Filing State ---
  let dmcaRequestType = $state<'takedown' | 'counter-notice'>('takedown');
  let dmcaClaimantName = $state('');
  let dmcaOrganization = $state('');
  let dmcaEmail = $state('');
  let dmcaWorkTitle = $state('');
  let dmcaWorkRefUrl = $state('');
  let dmcaInfringingUrls = $state<string[]>(['']);
  let dmcaDescription = $state('');
  let dmcaGoodFaith = $state(false);
  let dmcaPerjury = $state(false);
  let dmcaSignature = $state('');
  let dmcaHoneypot = $state('');
  let dmcaSubmitting = $state(false);
  let dmcaError = $state<string | null>(null);
  let dmcaReceipt = $state<{
    referenceId: string;
    requestType: 'takedown' | 'counter-notice';
    submittedAt: string;
    claimantName: string;
    workTitle: string;
    formattedNotice: string;
  } | null>(null);

  function addDmcaUrlRow() {
    if (dmcaInfringingUrls.length < 15) {
      dmcaInfringingUrls = [...dmcaInfringingUrls, ''];
    }
  }

  function removeDmcaUrlRow(index: number) {
    if (dmcaInfringingUrls.length <= 1) {
      dmcaInfringingUrls = [''];
      return;
    }
    dmcaInfringingUrls = dmcaInfringingUrls.filter((_, idx) => idx !== index);
  }

  function updateDmcaUrlRow(index: number, value: string) {
    dmcaInfringingUrls = dmcaInfringingUrls.map((item, idx) => (idx === index ? value : item));
  }

  async function submitDmcaNotice(e: SubmitEvent) {
    e.preventDefault();
    if (dmcaSubmitting) return;
    dmcaError = null;

    const cleanedUrls = dmcaInfringingUrls.map((u) => u.trim()).filter(Boolean);
    if (cleanedUrls.length === 0) {
      dmcaError = 'Enter at least one EnterXEra URL (for example, /anime/21 or full https:// URL).';
      return;
    }
    if (!dmcaGoodFaith || !dmcaPerjury) {
      dmcaError =
        'You must confirm both statutory statements under 17 U.S.C. § 512 before submitting.';
      return;
    }

    dmcaSubmitting = true;
    try {
      const res = await fetch('/api/legal/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestType: dmcaRequestType,
          claimantName: dmcaClaimantName,
          organization: dmcaOrganization,
          email: dmcaEmail,
          workTitle: dmcaWorkTitle,
          workReferenceUrl: dmcaWorkRefUrl,
          infringingUrls: cleanedUrls,
          description: dmcaDescription,
          goodFaithConsent: dmcaGoodFaith,
          perjuryConsent: dmcaPerjury,
          electronicSignature: dmcaSignature,
          website: dmcaHoneypot,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        referenceId?: string;
        requestType?: 'takedown' | 'counter-notice';
        submittedAt?: string;
        claimantName?: string;
        workTitle?: string;
        formattedNotice?: string;
      };
      if (!res.ok || !data.ok || !data.referenceId || !data.formattedNotice) {
        dmcaError = data.error || 'Unable to validate DMCA notice. Please review all fields.';
        return;
      }

      dmcaReceipt = {
        referenceId: data.referenceId,
        requestType: data.requestType ?? dmcaRequestType,
        submittedAt: data.submittedAt ?? new Date().toISOString(),
        claimantName: data.claimantName ?? dmcaClaimantName,
        workTitle: data.workTitle ?? dmcaWorkTitle,
        formattedNotice: data.formattedNotice,
      };
    } catch {
      dmcaError =
        'Network error while submitting notice. You can also send your notice directly to dmca@enterxera.xyz.';
    } finally {
      dmcaSubmitting = false;
    }
  }

  function resetDmcaForm() {
    dmcaReceipt = null;
    dmcaError = null;
    dmcaClaimantName = '';
    dmcaOrganization = '';
    dmcaEmail = '';
    dmcaWorkTitle = '';
    dmcaWorkRefUrl = '';
    dmcaInfringingUrls = [''];
    dmcaDescription = '';
    dmcaGoodFaith = false;
    dmcaPerjury = false;
    dmcaSignature = '';
  }

  // --- Contact & Support Desk State ---
  let senderName = $state('');
  let senderEmail = $state('');
  let subject = $state('General Feedback');
  let seriesRef = $state('');
  let message = $state('');
  let contactPrivacyAck = $state(false);
  let contactHoneypot = $state('');
  let contactSubmitting = $state(false);
  let contactError = $state<string | null>(null);
  let contactReceipt = $state<{
    referenceId: string;
    topic: string;
    submittedAt: string;
    formattedReceipt: string;
  } | null>(null);

  async function submitContact(e: SubmitEvent) {
    e.preventDefault();
    if (contactSubmitting) return;
    contactError = null;

    if (!contactPrivacyAck) {
      contactError = 'Please confirm the Privacy Policy acknowledgment before submitting.';
      return;
    }

    contactSubmitting = true;
    try {
      const res = await fetch('/api/legal/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: senderName,
          email: senderEmail,
          topic: subject,
          seriesRef,
          message,
          privacyAck: contactPrivacyAck,
          website: contactHoneypot,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        referenceId?: string;
        topic?: string;
        submittedAt?: string;
        formattedReceipt?: string;
      };
      if (!res.ok || !data.ok || !data.referenceId || !data.formattedReceipt) {
        contactError = data.error || 'Unable to submit inquiry. Please verify your entries.';
        return;
      }

      contactReceipt = {
        referenceId: data.referenceId,
        topic: data.topic ?? subject,
        submittedAt: data.submittedAt ?? new Date().toISOString(),
        formattedReceipt: data.formattedReceipt,
      };
      senderName = '';
      senderEmail = '';
      seriesRef = '';
      message = '';
      contactPrivacyAck = false;
    } catch {
      contactError =
        'Unable to reach support server right now. Please email contact@enterxera.xyz directly.';
    } finally {
      contactSubmitting = false;
    }
  }

  // --- Privacy Local Data Controls ---
  let localStats = $state({
    watchlistCount: 0,
    notesCount: 0,
    reviewsCount: 0,
    cacheKeysCount: 0,
  });
  let confirmClearAll = $state(false);
  let privacyActionNotice = $state<string | null>(null);

  function refreshLocalStorageStats() {
    if (typeof window === 'undefined') return;
    try {
      const uid = authStore.user?.uid;
      const wlRaw =
        (uid ? localStorage.getItem(`enterxera_user_watchlist_v1:${uid}`) : null) ??
        localStorage.getItem('enterxera_watchlist_mal_v2');
      const wl = wlRaw ? (JSON.parse(wlRaw) as unknown[]) : [];

      const mergedNotes = new Set<string>();
      const localNotes = JSON.parse(localStorage.getItem('enterxera_series_notes_v1') || '{}') as Record<string, string>;
      if (localNotes && typeof localNotes === 'object') {
        Object.keys(localNotes).forEach((k) => mergedNotes.add(k));
      }
      if (uid) {
        const userNotes = JSON.parse(localStorage.getItem(`enterxera_user_notes_v1:${uid}`) || '{}') as Record<string, string>;
        if (userNotes && typeof userNotes === 'object') {
          Object.keys(userNotes).forEach((k) => mergedNotes.add(k));
        }
      }

      const rawReviews = JSON.parse(localStorage.getItem('enterxera_community_reviews_v1') || '[]') as unknown[];
      const reviewsCount = Array.isArray(rawReviews) ? rawReviews.length : 0;

      let cacheCount = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k.startsWith('swr_')) {
          cacheCount += 1;
        } else if (
          k.startsWith('enterxera_') &&
          k !== 'enterxera_watchlist_mal_v2' &&
          k !== 'enterxera_series_notes_v1' &&
          k !== 'enterxera_community_reviews_v1' &&
          !k.startsWith('enterxera_user_watchlist_v1:') &&
          !k.startsWith('enterxera_user_notes_v1:')
        ) {
          cacheCount += 1;
        }
      }
      localStats = {
        watchlistCount: Array.isArray(wl) ? wl.length : 0,
        notesCount: mergedNotes.size,
        reviewsCount,
        cacheKeysCount: cacheCount,
      };
    } catch {
      localStats = { watchlistCount: 0, notesCount: 0, reviewsCount: 0, cacheKeysCount: 0 };
    }
  }

  $effect(() => {
    if (view === 'privacy') {
      untrack(() => refreshLocalStorageStats());
    }
  });

  function exportLocalPrivacyData() {
    if (typeof window === 'undefined') return;
    try {
      const uid = authStore.user?.uid;
      const watchlist = JSON.parse(localStorage.getItem('enterxera_watchlist_mal_v2') || '[]');
      const accountWatchlist = uid
        ? JSON.parse(localStorage.getItem(`enterxera_user_watchlist_v1:${uid}`) || '[]')
        : undefined;
      const notes = JSON.parse(localStorage.getItem('enterxera_series_notes_v1') || '{}');
      const accountNotes = uid
        ? JSON.parse(localStorage.getItem(`enterxera_user_notes_v1:${uid}`) || '{}')
        : undefined;
      const communityReviews = JSON.parse(
        localStorage.getItem('enterxera_community_reviews_v1') || '[]'
      );
      const googleAccountSession = JSON.parse(
        localStorage.getItem('enterxera_google_auth_user_v1') || 'null'
      );
      const payload = {
        exportedAt: new Date().toISOString(),
        service: 'EnterXEra Anime (enterxera.xyz)',
        watchlist,
        ...(accountWatchlist ? { accountWatchlist } : {}),
        seriesNotes: notes,
        ...(accountNotes ? { accountSeriesNotes: accountNotes } : {}),
        communityReviews,
        ...(googleAccountSession ? { googleAccountSession } : {}),
      };
      downloadTextFile(
        `enterxera-local-data-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8'
      );
      privacyActionNotice =
        'Your Watchlist, Personal Notes, Community Reviews, and Session JSON export has started.';
    } catch {
      privacyActionNotice = 'No readable local data found in this browser.';
    }
  }

  function clearCacheAndNotes() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem('enterxera_series_notes_v1');
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k.startsWith('swr_') || k.startsWith('enterxera_user_notes_v1:')) {
          toRemove.push(k);
        } else if (
          k.startsWith('enterxera_') &&
          k !== 'enterxera_watchlist_mal_v2' &&
          k !== 'enterxera_google_auth_user_v1' &&
          k !== 'enterxera_community_reviews_v1' &&
          !k.startsWith('enterxera_user_watchlist_v1:')
        ) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
      refreshLocalStorageStats();
      privacyActionNotice =
        'Personal series notes and cached browser data have been cleared.';
    } catch {
      // Ignore storage errors
    }
  }

  function clearAllLocalBrowserData() {
    if (typeof window === 'undefined') return;
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('enterxera_') || k.startsWith('swr_'))) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
      onClearWatchlist?.();
      void authStore.signOut();
      confirmClearAll = false;
      refreshLocalStorageStats();
      privacyActionNotice =
        'All saved watchlist entries, notes, reviews, and session data have been erased from this browser.';
    } catch {
      confirmClearAll = false;
    }
  }

  let activeToc = $derived(TOC_MAP[view]);
</script>

<section in:fade={{ duration: 160 }} class="relative py-8 sm:py-12 lg:py-16">
  <div class="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-10">
    <!-- Top Policy Tab Switcher -->
    <ScrollRail label="policy links">
    <nav
      aria-label="Legal and compliance pages"
      class="no-scrollbar mb-6 flex flex-nowrap items-center gap-2 overflow-x-auto border-b border-sky-300/15 pb-4 sm:mb-8 sm:flex-wrap sm:overflow-visible sm:pb-5"
    >
      {#each POLICY_TABS as tab (tab.key)}
        <a
          href={`/${tab.key}`}
          aria-current={view === tab.key ? 'page' : undefined}
          onclick={(e) => {
            e.preventDefault();
            onNavigateView(tab.key);
          }}
          class="inline-flex min-h-[40px] shrink-0 items-center rounded-xl px-4 py-2 text-xs font-bold tracking-wide whitespace-nowrap uppercase transition-colors {view ===
          tab.key
            ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_8px_22px_rgba(14,165,233,0.3)]'
            : 'border border-sky-300/15 bg-[#09152E]/75 text-slate-300 hover:border-cyan-300/35 hover:text-white'}"
        >
          {tab.label}
        </a>
      {/each}
    </nav>
    </ScrollRail>

    <div class="grid grid-cols-1 gap-8 lg:grid-cols-12">
      <!-- Primary Institutional Document Column -->
      <article class="rounded-3xl border border-sky-300/18 bg-[#09152E]/92 p-5 shadow-[0_24px_64px_rgba(3,10,28,0.68)] md:bg-[#09152E]/75 md:backdrop-blur-2xl sm:p-10 lg:col-span-8">
        {#if view === 'dmca'}
          <div class="border-b border-sky-300/15 pb-6">
            <div class="flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              <FileText class="h-4 w-4" />
              <span>Copyright &amp; Safe Harbor Compliance</span>
            </div>
            <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
              DMCA Takedown &amp; Copyright Policy
            </h1>
            <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>Framework: 17 U.S.C. § 512 (DMCA)</span>
              <span aria-hidden="true">·</span>
              <span>Effective: November 28, 2026</span>
              <span aria-hidden="true">·</span>
              <span>SLA: 24–48 Hours</span>
            </div>
          </div>

          <div class="mt-8 space-y-10 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px]">
            <section id="dmca-overview" class="scroll-mt-24 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                01. Safe Harbor Status &amp; Index Scope
              </h2>
              <p class="mt-3">
                EnterXEra Anime (<span class="font-mono text-[#38BDF8]">enterxera.xyz</span>) respects the intellectual property rights of anime studios, publishers, licensors, and creators worldwide, and expects all visitors to do the same.
              </p>
              <p class="mt-3">
                EnterXEra operates exclusively as an informational anime guide, release schedule, awards catalog, and reference index. <strong class="text-white">We do not host, store, upload, stream, or distribute copyrighted video files, full episodes, or torrent files on our servers.</strong> Promotional artwork, trailers, and series information are presented for catalog reference, while watch links direct users solely to authorized streaming services and official YouTube channels.
              </p>
            </section>

            <section id="dmca-requirements" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                02. Required Elements for a Valid DMCA Takedown Notice
              </h2>
              <p class="mt-2.5 text-slate-300/85">
                Pursuant to <span class="font-mono text-white">17 U.S.C. § 512(c)(3)</span>, a written notification of claimed infringement must include substantially all of the following elements to be processed cleanly:
              </p>
              <ol class="mt-4 space-y-2.5 text-sm text-slate-200/85">
                <li>
                  <strong class="font-mono text-[#38BDF8]">1.</strong> A physical or electronic signature of a person authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.
                </li>
                <li>
                  <strong class="font-mono text-[#38BDF8]">2.</strong> Identification of the copyrighted work claimed to have been infringed, or a representative list if multiple works are covered by a single notification.
                </li>
                <li>
                  <strong class="font-mono text-[#38BDF8]">3.</strong> Identification of the specific material on EnterXEra claimed to be infringing and information reasonably sufficient to permit us to locate it (for example, exact <span class="font-mono text-white">/anime/&lt;id&gt;</span> URLs).
                </li>
                <li>
                  <strong class="font-mono text-[#38BDF8]">4.</strong> Information reasonably sufficient to permit EnterXEra to contact the complaining party, including full legal name, organization (if applicable), and a valid email address.
                </li>
                <li>
                  <strong class="font-mono text-[#38BDF8]">5.</strong> A statement that the complaining party has a good-faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.
                </li>
                <li>
                  <strong class="font-mono text-[#38BDF8]">6.</strong> A statement that the information in the notification is accurate, and under penalty of perjury, that the complaining party is authorized to act on behalf of the copyright owner.
                </li>
              </ol>
              <p class="mt-4 text-xs text-slate-400">
                Please note: Under <span class="font-mono text-slate-300">17 U.S.C. § 512(f)</span>, any person who knowingly materially misrepresents that material or activity is infringing may be subject to liability for damages, including costs and attorneys' fees.
              </p>
            </section>

            <!-- Interactive Working DMCA Notice & Counter-Notice Filing Portal -->
            <section id="dmca-filing" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <div class="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 class="font-display text-xl font-bold text-white">
                    03. Submit a DMCA Notice
                  </h2>
                  <p class="mt-1 text-xs text-slate-300/75">
                    Complete the form below to generate a verified notice receipt and send it directly to our copyright agent.
                  </p>
                </div>

                <!-- Segmented Notice Type Switch -->
                <div class="inline-flex rounded-xl border border-sky-300/18 bg-[#050D20] p-1">
                  <button
                    type="button"
                    onclick={() => {
                      dmcaRequestType = 'takedown';
                      dmcaError = null;
                    }}
                    class="rounded-lg px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors {dmcaRequestType ===
                    'takedown'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-300 hover:text-white'}"
                  >
                    Takedown (§ 512(c)(3))
                  </button>
                  <button
                    type="button"
                    onclick={() => {
                      dmcaRequestType = 'counter-notice';
                      dmcaError = null;
                    }}
                    class="rounded-lg px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors {dmcaRequestType ===
                    'counter-notice'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-300 hover:text-white'}"
                  >
                    Counter-Notice (§ 512(g))
                  </button>
                </div>
              </div>

              {#if dmcaReceipt}
                <div class="mt-6 rounded-2xl border border-emerald-400/30 bg-[#051423] p-5 sm:p-6">
                  <div class="flex flex-wrap items-start justify-between gap-4 border-b border-emerald-400/20 pb-4">
                    <div class="flex items-start gap-3">
                      <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                      <div>
                        <h3 class="font-display text-lg font-bold text-white">
                          Statutory {dmcaReceipt.requestType === 'counter-notice' ? 'Counter-Notification' : 'DMCA Notice'} Validated &amp; Filed
                        </h3>
                        <p class="mt-1 text-xs text-slate-300/80 tabular-nums">
                          Reference ID: <span class="font-mono font-bold text-emerald-300">{dmcaReceipt.referenceId}</span>
                          <span aria-hidden="true"> · </span>
                          Recorded: {new Date(dmcaReceipt.submittedAt).toUTCString()}
                        </p>
                      </div>
                    </div>
                  </div>

                  <pre class="mt-4 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-sky-300/15 bg-[#040814] p-4 font-mono text-xs leading-relaxed text-slate-200">{dmcaReceipt.formattedNotice}</pre>

                  <div class="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onclick={() => copyValue('dmca-receipt', dmcaReceipt!.formattedNotice)}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:border-[#38BDF8] hover:text-[#38BDF8]"
                    >
                      {#if copiedKey === 'dmca-receipt'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                        <span>Notice Copied</span>
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                        <span>Copy Full Notice</span>
                      {/if}
                    </button>

                    <button
                      type="button"
                      onclick={() =>
                        downloadTextFile(
                          `${dmcaReceipt!.referenceId}.txt`,
                          dmcaReceipt!.formattedNotice
                        )}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:border-[#38BDF8] hover:text-[#38BDF8]"
                    >
                      <Download class="h-3.5 w-3.5" />
                      <span>Download .TXT Receipt</span>
                    </button>

                    <a
                      href={`mailto:dmca@enterxera.xyz?subject=${encodeURIComponent(`[${dmcaReceipt.referenceId}] ${dmcaReceipt.requestType === 'counter-notice' ? 'DMCA Counter-Notice' : 'DMCA Takedown Notice'} — ${dmcaReceipt.workTitle}`)}&body=${encodeURIComponent(dmcaReceipt.formattedNotice)}`}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold text-white whitespace-nowrap transition-transform hover:brightness-110"
                    >
                      <Mail class="h-3.5 w-3.5" />
                      <span>Dispatch via Email Client</span>
                    </a>

                    <button
                      type="button"
                      onclick={resetDmcaForm}
                      class="inline-flex min-h-[40px] items-center rounded-xl px-3 py-2 text-xs font-semibold text-slate-400 whitespace-nowrap hover:text-white"
                    >
                      Submit Another Notice
                    </button>
                  </div>
                </div>
              {:else}
                <form onsubmit={submitDmcaNotice} class="mt-6 space-y-5 rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-5 sm:p-6">
                  <!-- Anti-bot honeypot -->
                  <div class="hidden" aria-hidden="true">
                    <label for="dmca-website">Website</label>
                    <input id="dmca-website" type="text" tabindex="-1" autocomplete="off" bind:value={dmcaHoneypot} />
                  </div>

                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label for="dmca-claimant" class="block text-xs font-semibold text-slate-300">
                        Full Legal Name <span class="text-[#38BDF8]">*</span>
                      </label>
                      <input
                        id="dmca-claimant"
                        type="text"
                        required
                        minlength="2"
                        maxlength="120"
                        bind:value={dmcaClaimantName}
                        placeholder="Authorized representative name"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>

                    <div>
                      <label for="dmca-org" class="block text-xs font-semibold text-slate-300">
                        Rights Holder / Organization
                      </label>
                      <input
                        id="dmca-org"
                        type="text"
                        maxlength="120"
                        bind:value={dmcaOrganization}
                        placeholder="Studio, Publisher, or Legal Firm"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label for="dmca-email" class="block text-xs font-semibold text-slate-300">
                        Contact Email Address <span class="text-[#38BDF8]">*</span>
                      </label>
                      <input
                        id="dmca-email"
                        type="email"
                        required
                        maxlength="160"
                        bind:value={dmcaEmail}
                        placeholder="legal@rightsholder.com"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>

                    <div>
                      <label for="dmca-work" class="block text-xs font-semibold text-slate-300">
                        Copyrighted Work Title <span class="text-[#38BDF8]">*</span>
                      </label>
                      <input
                        id="dmca-work"
                        type="text"
                        required
                        minlength="2"
                        maxlength="200"
                        bind:value={dmcaWorkTitle}
                        placeholder="Official title of anime, artwork, or asset"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label for="dmca-ref-url" class="block text-xs font-semibold text-slate-300">
                      Authorized Original Source / Registration URL
                    </label>
                    <input
                      id="dmca-ref-url"
                      type="url"
                      maxlength="500"
                      bind:value={dmcaWorkRefUrl}
                      placeholder="https://official-studio.jp/work"
                      class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                    />
                  </div>

                  <div>
                    <div class="flex items-center justify-between gap-2">
                      <span class="block text-xs font-semibold text-slate-300">
                        Specific EnterXEra URL(s) to Locate Material <span class="text-[#38BDF8]">*</span>
                      </span>
                      {#if dmcaInfringingUrls.length < 15}
                        <button
                          type="button"
                          onclick={addDmcaUrlRow}
                          class="inline-flex items-center gap-1 text-xs font-semibold text-[#38BDF8] hover:text-[#22D3EE]"
                        >
                          <Plus class="h-3.5 w-3.5" />
                          <span>Add URL</span>
                        </button>
                      {/if}
                    </div>
                    <div class="mt-1.5 space-y-2">
                      {#each dmcaInfringingUrls as urlValue, idx (idx)}
                        <div class="flex items-center gap-2">
                          <input
                            type="text"
                            required={idx === 0}
                            value={urlValue}
                            oninput={(ev) => updateDmcaUrlRow(idx, (ev.currentTarget as HTMLInputElement).value)}
                            aria-label={`Target URL ${idx + 1}`}
                            placeholder="https://enterxera.xyz/anime/52991 or /anime/52991"
                            class="w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                          />
                          {#if dmcaInfringingUrls.length > 1}
                            <button
                              type="button"
                              onclick={() => removeDmcaUrlRow(idx)}
                              aria-label={`Remove URL ${idx + 1}`}
                              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#040814] text-slate-400 hover:border-rose-400/40 hover:text-rose-300"
                            >
                              <Trash2 class="h-4 w-4" />
                            </button>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  </div>

                  <div>
                    <label for="dmca-desc" class="block text-xs font-semibold text-slate-300">
                      {dmcaRequestType === 'counter-notice'
                        ? 'Explanation of Mistake or Misidentification'
                        : 'Description of Material & Basis of Claim'}
                      <span class="text-[#38BDF8]"> *</span>
                    </label>
                    <textarea
                      id="dmca-desc"
                      rows="4"
                      required
                      minlength="15"
                      maxlength="3000"
                      bind:value={dmcaDescription}
                      placeholder={dmcaRequestType === 'counter-notice'
                        ? 'Describe why the removal or disabling was a mistake or misidentification...'
                        : 'Specify the exact asset (poster image, episode still, external embed, or metadata entry) and your claim...'}
                      class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                    ></textarea>
                  </div>

                  <div class="space-y-3 border-t border-sky-300/12 pt-4 text-xs leading-relaxed text-slate-300">
                    <label class="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        bind:checked={dmcaGoodFaith}
                        class="mt-0.5 h-4 w-4 shrink-0 rounded border-sky-300/30 bg-[#040814] accent-[#2563EB]"
                      />
                      <span>
                        {#if dmcaRequestType === 'counter-notice'}
                          I swear, under penalty of perjury, that I have a good-faith belief that the material was removed or disabled as a result of mistake or misidentification of the material, and I consent to the jurisdiction of the applicable federal district court.
                        {:else}
                          I have a good-faith belief that the disputed use of the copyrighted material is not authorized by the copyright owner, its agent, or the law.
                        {/if}
                      </span>
                    </label>

                    <label class="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        bind:checked={dmcaPerjury}
                        class="mt-0.5 h-4 w-4 shrink-0 rounded border-sky-300/30 bg-[#040814] accent-[#2563EB]"
                      />
                      <span>
                        I declare under penalty of perjury that the information in this notification is accurate and that I am the copyright owner or authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.
                      </span>
                    </label>
                  </div>

                  <div>
                    <label for="dmca-sig" class="block text-xs font-semibold text-slate-300">
                      Electronic Signature (Type Full Legal Name) <span class="text-[#38BDF8]">*</span>
                    </label>
                    <input
                      id="dmca-sig"
                      type="text"
                      required
                      minlength="2"
                      maxlength="120"
                      bind:value={dmcaSignature}
                      placeholder="/s/ Full Legal Name"
                      class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  {#if dmcaError}
                    <div
                      role="alert"
                      class="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
                    >
                      <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                      <span>{dmcaError}</span>
                    </div>
                  {/if}

                  <div class="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={dmcaSubmitting}
                      class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-2.5 text-xs font-bold tracking-wider text-white uppercase whitespace-nowrap shadow-[0_10px_28px_rgba(14,165,233,0.35)] transition-transform hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                    >
                      {#if dmcaSubmitting}
                        <Loader2 class="h-4 w-4 animate-spin" />
                        <span>Validating &amp; Filing...</span>
                      {:else}
                        <ShieldCheck class="h-4 w-4" />
                        <span>
                          {dmcaRequestType === 'counter-notice'
                            ? 'Submit Counter-Notification'
                            : 'Submit DMCA Notice'}
                        </span>
                      {/if}
                    </button>
                  </div>
                </form>
              {/if}
            </section>

            <section id="dmca-counter" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                04. Counter-Notification &amp; Restoration Procedure
              </h2>
              <p class="mt-3">
                If you believe a metadata entry, promotional still, or official embed was removed or disabled in error or by misidentification, you may submit a counter-notification pursuant to <span class="font-mono text-white">17 U.S.C. § 512(g)(3)</span> using the Counter-Notice mode above or by emailing our Designated Copyright Agent. Upon receiving a valid counter-notification, EnterXEra will promptly forward a copy to the original complainant. Unless the original claimant notifies us within 10 to 14 business days that an action has been filed seeking a court order, the removed reference may be restored.
              </p>
            </section>

            <section id="dmca-agent" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">
                05. Designated Copyright Agent &amp; Repeat Infringer Policy
              </h2>
              <p class="mt-3 max-w-[70ch]">
                In accordance with the DMCA and applicable laws, EnterXEra enforces a strict repeat-infringer termination policy where appropriate and permanently suppresses upstream references flagged by verified rights holders.
              </p>

              <dl class="mt-5 grid grid-cols-1 gap-4 rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-5 sm:grid-cols-2">
                <div>
                  <dt class="text-xs text-slate-400">Designated Copyright Agent</dt>
                  <dd class="mt-1 font-semibold text-white">EnterXEra Legal &amp; Compliance Desk</dd>
                </div>
                <div>
                  <dt class="text-xs text-slate-400">Primary DMCA Email</dt>
                  <dd class="mt-1 flex items-center gap-2">
                    <a href="mailto:dmca@enterxera.xyz" class="font-mono text-sm font-semibold text-[#38BDF8] hover:underline">
                      dmca@enterxera.xyz
                    </a>
                    <button
                      type="button"
                      onclick={() => copyValue('dmca-email', 'dmca@enterxera.xyz')}
                      aria-label="Copy DMCA email"
                      class="text-slate-400 hover:text-white"
                    >
                      {#if copiedKey === 'dmca-email'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                      {/if}
                    </button>
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-slate-400">Secondary Escalation Email</dt>
                  <dd class="mt-1 font-mono text-sm text-slate-200">contact@enterxera.xyz</dd>
                </div>
                <div>
                  <dt class="text-xs text-slate-400">Expected Review Window</dt>
                  <dd class="mt-1 font-mono text-sm text-emerald-300 tabular-nums">Within 24–48 hours</dd>
                </div>
              </dl>
            </section>
          </div>
        {:else if view === 'privacy'}
          <div class="border-b border-sky-300/15 pb-6">
            <div class="flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              <ShieldCheck class="h-4 w-4" />
              <span>Data Protection &amp; Transparency</span>
            </div>
            <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
              Privacy Policy &amp; Local Data Controls
            </h1>
            <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>Last Updated: November 28, 2026</span>
              <span aria-hidden="true">·</span>
              <span>Domain: enterxera.xyz</span>
              <span aria-hidden="true">·</span>
              <span>GDPR / CCPA / COPPA</span>
            </div>
          </div>

          <div class="mt-8 space-y-10 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px]">
            <section id="privacy-controller" class="scroll-mt-24 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                01. Scope &amp; Data Controller
              </h2>
              <p class="mt-3">
                This Privacy Policy explains how <strong class="text-white">EnterXEra Anime</strong> (<span class="font-mono text-[#38BDF8]">enterxera.xyz</span>) handles information when you browse our catalog, release calendars, studio pages, and awards guides, or submit a support or compliance request. You can browse the site without creating an account; signing in with Google is entirely optional and used only if you choose to manage account watchlists or publish community reviews. For privacy inquiries, contact <a href="mailto:privacy@enterxera.xyz" class="font-mono text-[#38BDF8] hover:underline">privacy@enterxera.xyz</a>.
              </p>
            </section>

            <section id="privacy-local" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                02. Browser Storage, Optional Google Sign-In &amp; Timezone
              </h2>
              <p class="mt-3">
                Personalization features—such as your watchlist, watch status, personal series notes, review drafts, and interface preferences—are saved locally in your browser's storage so they persist across visits without requiring registration.
              </p>
              <p class="mt-3">
                If you choose to <strong class="text-white">Sign In with Google</strong>, we use your basic Google profile (name, email address, and profile photo) to keep your session active and link your account watchlist or notes. If you publish a series review, your display name, profile photo, rating, and review text are visible publicly on that series page.
              </p>
              <p class="mt-3">
                Episode countdowns and airing schedules automatically convert to your local time right inside your browser without transmitting your location to external trackers.
              </p>
            </section>

            <!-- Working Interactive Local Privacy Controls -->
            <section id="privacy-controls" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">
                03. Manage Your Browser Data Directly
              </h2>
              <p class="mt-2 max-w-[70ch] text-xs text-slate-300/80 sm:text-sm">
                Inspect, export, or erase everything EnterXEra Anime currently stores in this browser's storage.
              </p>

              <dl class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div class="rounded-2xl border border-sky-300/12 bg-[#050D20]/85 px-4 py-3">
                  <dt class="text-xs text-slate-400">Saved Watchlist Titles</dt>
                  <dd class="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                    {localStats.watchlistCount}
                  </dd>
                </div>
                <div class="rounded-2xl border border-sky-300/12 bg-[#050D20]/85 px-4 py-3">
                  <dt class="text-xs text-slate-400">Personal Series Notes</dt>
                  <dd class="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                    {localStats.notesCount}
                  </dd>
                </div>
                <div class="rounded-2xl border border-sky-300/12 bg-[#050D20]/85 px-4 py-3">
                  <dt class="text-xs text-slate-400">Saved Reviews</dt>
                  <dd class="mt-1 font-display text-2xl font-bold text-amber-300 tabular-nums">
                    {localStats.reviewsCount}
                  </dd>
                </div>
                <div class="rounded-2xl border border-sky-300/12 bg-[#050D20]/85 px-4 py-3">
                  <dt class="text-xs text-slate-400">Local Cache Keys</dt>
                  <dd class="mt-1 font-display text-2xl font-bold text-[#38BDF8] tabular-nums">
                    {localStats.cacheKeysCount}
                  </dd>
                </div>
              </dl>

              <div class="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onclick={exportLocalPrivacyData}
                  class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:border-[#38BDF8] hover:text-[#38BDF8]"
                >
                  <Download class="h-3.5 w-3.5" />
                  <span>Export My Data (JSON)</span>
                </button>

                <button
                  type="button"
                  onclick={clearCacheAndNotes}
                  class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2 text-xs font-semibold text-slate-200 whitespace-nowrap transition-colors hover:border-amber-400/50 hover:text-amber-200"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                  <span>Clear Notes &amp; Cache</span>
                </button>

                {#if !confirmClearAll}
                  <button
                    type="button"
                    onclick={() => (confirmClearAll = true)}
                    class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-200 whitespace-nowrap transition-colors hover:bg-rose-500/20"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                    <span>Erase All Local Data</span>
                  </button>
                {:else}
                  <div class="inline-flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-1.5">
                    <span class="text-xs font-semibold text-rose-200">Erase watchlist too?</span>
                    <button
                      type="button"
                      onclick={clearAllLocalBrowserData}
                      class="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white hover:bg-rose-500"
                    >
                      Confirm Erase
                    </button>
                    <button
                      type="button"
                      onclick={() => (confirmClearAll = false)}
                      class="rounded-lg px-2 py-1 text-xs font-semibold text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                {/if}
              </div>

              {#if privacyActionNotice}
                <div class="mt-3 flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{privacyActionNotice}</span>
                </div>
              {/if}
            </section>

            <section id="privacy-logs" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                04. Server Logs &amp; Security
              </h2>
              <p class="mt-3">
                When you visit pages or submit forms, our hosting infrastructure temporarily processes standard connection details (such as the requested path, timestamp, browser user-agent, and IP address) strictly to maintain site reliability, prevent spam or automated abuse, and safeguard platform security.
              </p>
            </section>

            <section id="privacy-apis" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                05. Third-Party Services &amp; External Links
              </h2>
              <p class="mt-3">
                Series pages may include embedded official trailers (such as YouTube), optional Google Sign-In, and outbound links to licensed streaming platforms or external reference websites. Interacting with embedded players, signing in with Google, or following external links is subject to those third parties' respective privacy policies.
              </p>
            </section>

            <section id="privacy-ads" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                06. Cookies, Advertising &amp; Opt-Out Choices
              </h2>
              <p class="mt-3">
                EnterXEra Anime relies on browser <span class="font-mono text-slate-300">localStorage</span> rather than invasive first-party tracking cookies. Where third-party advertising partners (such as Google AdSense) are enabled, vendors may use cookies to serve relevant ads based on prior visits. You may opt out of personalized advertising at any time via Google Ads Settings (<a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer" class="font-mono text-[#38BDF8] hover:underline">adssettings.google.com</a>) or the Digital Advertising Alliance portal (<a href="https://optout.aboutads.info" target="_blank" rel="noopener noreferrer" class="font-mono text-[#38BDF8] hover:underline">aboutads.info</a>), or block cookies directly in your browser preferences.
              </p>
            </section>

            <section id="privacy-rights" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                07. EEA/UK (GDPR) &amp; California (CCPA/CPRA) Rights
              </h2>
              <p class="mt-3">
                Depending on your jurisdiction, you have the right to request access to, correction of, portability of, or deletion of personal information you have voluntarily submitted via community reviews or our DMCA/Support desks, as well as the right to non-discrimination for exercising your privacy rights. EnterXEra Anime does not sell or rent personal information to third-party data brokers. You can export or erase browser-stored data directly in Section 03 above, or send verifiable requests to <a href="mailto:privacy@enterxera.xyz" class="font-mono text-[#38BDF8] hover:underline">privacy@enterxera.xyz</a>.
              </p>
            </section>

            <section id="privacy-children" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">
                08. Children's Privacy (COPPA) &amp; Policy Updates
              </h2>
              <p class="mt-3">
                EnterXEra Anime is a general-audience informational catalog and does not knowingly collect personal information from children under the age of 13 (or the minimum digital consent age in your country). If a parent or guardian believes a child has submitted contact details via our forms or sign-in flow, contact us immediately and we will promptly delete the data. We update this Privacy Policy whenever platform features change, reflecting the Last Updated date at the top of this page.
              </p>
            </section>
          </div>
        {:else if view === 'terms'}
          <div class="border-b border-sky-300/15 pb-6">
            <div class="flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              <Scale class="h-4 w-4" />
              <span>User Agreement &amp; Usage Rules</span>
            </div>
            <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
              Terms of Service
            </h1>
            <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>Effective: November 28, 2026</span>
              <span aria-hidden="true">·</span>
              <span>Platform: enterxera.xyz</span>
            </div>
          </div>

          <div class="mt-8 space-y-9 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px] max-w-[70ch]">
            <section id="terms-acceptance" class="scroll-mt-24">
              <h2 class="font-display text-xl font-bold text-white">01. Acceptance of Terms</h2>
              <p class="mt-3">
                By accessing or using EnterXEra Anime (<span class="font-mono text-[#38BDF8]">enterxera.xyz</span>), including our catalog, seasonal calendars, studio directory, awards records, community reviews, and compliance forms, you agree to be bound by these Terms of Service and our <button type="button" onclick={() => onNavigateView('privacy')} class="font-semibold text-[#38BDF8] hover:underline">Privacy Policy</button>. If you do not agree with these terms, please discontinue use of the site.
              </p>
            </section>

            <section id="terms-scope" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">02. Informational Purpose Only</h2>
              <p class="mt-3">
                EnterXEra Anime provides anime summaries, ratings, release schedules, studio credits, awards recognition, and watch-order guides strictly for informational and reference purposes. Broadcast dates, episode counts, awards records, and streaming availability may change when publishers update releases.
              </p>
            </section>

            <section id="terms-ip" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">03. Intellectual Property &amp; Trademarks</h2>
              <p class="mt-3">
                All anime titles, character names, promotional posters, episode stills, studio marks, and award trademarks remain the exclusive property of their respective copyright holders, production committees, licensors, and organizations. EnterXEra's original design, code, and editorial guides are owned by EnterXEra. Rights holders seeking removal or correction may contact us via our <button type="button" onclick={() => onNavigateView('dmca')} class="font-semibold text-[#38BDF8] hover:underline">DMCA Policy</button>.
              </p>
            </section>

            <section id="terms-conduct" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">04. Acceptable Use &amp; Community Guidelines</h2>
              <p class="mt-3">You agree not to:</p>
              <ul class="mt-3 space-y-2 text-slate-200/85">
                <li>1. Use automated scrapers, bots, or excessive request tools that disrupt site availability for other visitors.</li>
                <li>2. Bulk-copy or commercially redistribute EnterXEra pages or compiled catalog content without written permission.</li>
                <li>3. Post spam, harassment, hate speech, impersonation, or unlawful material in Member Reviews, or submit false DMCA or support notices. EnterXEra reserves the right to moderate or remove violating reviews.</li>
              </ul>
            </section>

            <section id="terms-third-party" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">05. External Links &amp; Embedded Media</h2>
              <p class="mt-3">
                Series pages may link to licensed streaming platforms, official video channels, and external websites for your convenience. EnterXEra does not control or endorse third-party websites, regional licensing restrictions, or external subscription pricing.
              </p>
            </section>

            <section id="terms-warranty" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">06. Disclaimer of Warranties</h2>
              <p class="mt-3">
                EnterXEra Anime is provided on an <strong class="text-white">"AS IS"</strong> and <strong class="text-white">"AS AVAILABLE"</strong> basis without warranties of any kind, whether express or implied, including implied warranties of merchantability, fitness for a particular purpose, non-infringement, or uninterrupted uptime of upstream metadata providers.
              </p>
            </section>

            <section id="terms-liability" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">07. Limitation of Liability &amp; Indemnification</h2>
              <p class="mt-3">
                To the maximum extent permitted by applicable law, EnterXEra and its maintainers shall not be liable for any indirect, incidental, special, consequential, or punitive damages arising from your access to, reliance upon, or inability to access metadata, countdowns, awards data, or third-party links listed on the site.
              </p>
            </section>

            <section id="terms-governing" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <h2 class="font-display text-xl font-bold text-white">08. Modifications, Severability &amp; Contact</h2>
              <p class="mt-3">
                We reserve the right to update these Terms of Service or discontinue individual catalog endpoints at any time. If any provision of these Terms is deemed unenforceable, remaining provisions remain in full force. Direct legal notices to <a href="mailto:contact@enterxera.xyz" class="font-mono text-[#38BDF8] hover:underline">contact@enterxera.xyz</a>.
              </p>
            </section>
          </div>
        {:else if view === 'about'}
          <div class="border-b border-sky-300/15 pb-6">
            <div class="text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              Platform Overview
            </div>
            <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
              About EnterXEra Anime
            </h1>
            <p class="mt-2 text-sm text-slate-300/80">
              Curated anime discovery guide, seasonal airing calendar, animation studio directory, and community platform.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>Updated: November 28, 2026</span>
              <span aria-hidden="true">·</span>
              <span>Platform: enterxera.xyz</span>
            </div>
          </div>

          <div class="mt-8 space-y-9 text-sm leading-[1.8] text-slate-200/85 sm:text-[15px]">
            <section id="about-mission" class="scroll-mt-24 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">01. Who We Are</h2>
              <p class="mt-3">
                <strong class="text-white">EnterXEra Anime</strong> (<span class="font-mono text-[#38BDF8]">enterxera.xyz</span>) is built for anime fans who want a clean, fast place to discover new series, follow weekly broadcasts, explore Japanese animation studios, and keep track of multi-season franchises without clutter.
              </p>
            </section>

            <section id="about-features" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">02. Platform Features</h2>
              <ul class="mt-3 space-y-2.5 text-slate-200/85">
                <li>
                  <strong class="text-white">Browse &amp; Discovery:</strong> Filter thousands of anime titles by genre, format, season, and ratings.
                </li>
                <li>
                  <strong class="text-white">Release Calendar &amp; Countdowns:</strong> Follow weekly Sub, JP Raw, and Dub simulcasts converted automatically to your local timezone.
                </li>
                <li>
                  <strong class="text-white">Watch-Order &amp; Episode Guides:</strong> Navigate complex franchises with spoiler-free viewing orders, full episode lists, and major anime award honors.
                </li>
                <li>
                  <strong class="text-white">Studios, Watchlists &amp; Reviews:</strong> Explore animation studio filmographies, save your personal watchlist and notes, and share 1–10 community reviews.
                </li>
              </ul>
            </section>

            <section id="about-index" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">03. Informational Index Only</h2>
              <p class="mt-3">
                EnterXEra Anime operates strictly as an informational guide and release calendar. <strong class="text-white">We do not host video files, full episodes, or torrent downloads</strong>—all watch links point transparently to licensed streaming services and official YouTube channels.
              </p>
            </section>

            <section id="about-community" class="scroll-mt-24 border-t border-sky-300/15 pt-8 max-w-[70ch]">
              <h2 class="font-display text-xl font-bold text-white">04. Community &amp; Support</h2>
              <p class="mt-3">
                You can browse freely and manage a personal watchlist without signing in, or optionally sign in with Google to participate in member reviews. For catalog corrections or general questions, visit <button type="button" onclick={() => onNavigateView('contact')} class="font-semibold text-[#38BDF8] hover:underline">Contact Us</button>; for copyright inquiries, use our <button type="button" onclick={() => onNavigateView('dmca')} class="font-semibold text-[#38BDF8] hover:underline">DMCA Policy</button>.
              </p>
            </section>
          </div>
        {:else}
          <div class="border-b border-sky-300/15 pb-6">
            <div class="flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              <Mail class="h-4 w-4" />
              <span>Support, Corrections &amp; Legal Desk</span>
            </div>
            <h1 class="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
              Contact EnterXEra Anime
            </h1>
            <p class="mt-2 text-sm text-slate-300/80">
              Reach our team for catalog corrections, general feedback, privacy requests, partnerships, or copyright notices on <span class="font-mono text-[#38BDF8]">enterxera.xyz</span>.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>Response SLA: 24–48 Hours</span>
              <span aria-hidden="true">·</span>
              <span>Updated: November 28, 2026</span>
            </div>
          </div>

          <div class="mt-8 space-y-8">
            <section id="contact-channels" class="scroll-mt-24">
              <h2 class="font-display text-lg font-bold text-white">01. Dedicated Contact Desks</h2>
              <dl class="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-4">
                  <dt class="text-xs font-semibold text-slate-400">General &amp; Metadata</dt>
                  <dd class="mt-1.5 flex items-center justify-between gap-2">
                    <a href="mailto:contact@enterxera.xyz" class="truncate font-mono text-xs font-semibold text-[#38BDF8] hover:underline">
                      contact@enterxera.xyz
                    </a>
                    <button
                      type="button"
                      onclick={() => copyValue('desk-contact', 'contact@enterxera.xyz')}
                      aria-label="Copy general email"
                      class="shrink-0 text-slate-400 hover:text-white"
                    >
                      {#if copiedKey === 'desk-contact'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                      {/if}
                    </button>
                  </dd>
                </div>

                <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-4">
                  <dt class="text-xs font-semibold text-slate-400">Copyright &amp; DMCA</dt>
                  <dd class="mt-1.5 flex items-center justify-between gap-2">
                    <a href="mailto:dmca@enterxera.xyz" class="truncate font-mono text-xs font-semibold text-[#38BDF8] hover:underline">
                      dmca@enterxera.xyz
                    </a>
                    <button
                      type="button"
                      onclick={() => copyValue('desk-dmca', 'dmca@enterxera.xyz')}
                      aria-label="Copy DMCA email"
                      class="shrink-0 text-slate-400 hover:text-white"
                    >
                      {#if copiedKey === 'desk-dmca'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                      {/if}
                    </button>
                  </dd>
                </div>

                <div class="rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-4">
                  <dt class="text-xs font-semibold text-slate-400">Privacy &amp; Data Rights</dt>
                  <dd class="mt-1.5 flex items-center justify-between gap-2">
                    <a href="mailto:privacy@enterxera.xyz" class="truncate font-mono text-xs font-semibold text-[#38BDF8] hover:underline">
                      privacy@enterxera.xyz
                    </a>
                    <button
                      type="button"
                      onclick={() => copyValue('desk-privacy', 'privacy@enterxera.xyz')}
                      aria-label="Copy privacy email"
                      class="shrink-0 text-slate-400 hover:text-white"
                    >
                      {#if copiedKey === 'desk-privacy'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                      {/if}
                    </button>
                  </dd>
                </div>
              </dl>
            </section>

            <section id="contact-form" class="scroll-mt-24 border-t border-sky-300/15 pt-8">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="font-display text-lg font-bold text-white">02. Send a Message</h2>
                  <p class="mt-1 text-xs text-slate-400">
                    Submit your question or catalog correction below and save a reference copy for your records. For copyright takedowns, please use the <button type="button" onclick={() => onNavigateView('dmca')} class="font-semibold text-[#38BDF8] hover:underline">DMCA Policy</button> page.
                  </p>
                </div>
              </div>

              {#if contactReceipt}
                <div class="mt-5 rounded-2xl border border-emerald-400/30 bg-[#051423] p-5 sm:p-6">
                  <div class="flex items-start gap-3 border-b border-emerald-400/20 pb-4">
                    <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                    <div>
                      <h3 class="font-display text-lg font-bold text-white">
                        Support Ticket Created
                      </h3>
                      <p class="mt-1 text-xs text-slate-300/80 tabular-nums">
                        Ticket ID: <span class="font-mono font-bold text-emerald-300">{contactReceipt.referenceId}</span>
                        <span aria-hidden="true"> · </span>
                        {contactReceipt.topic}
                      </p>
                    </div>
                  </div>

                  <pre class="mt-4 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-sky-300/15 bg-[#040814] p-4 font-mono text-xs leading-relaxed text-slate-200">{contactReceipt.formattedReceipt}</pre>

                  <div class="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onclick={() => copyValue('sup-receipt', contactReceipt!.formattedReceipt)}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:border-[#38BDF8]"
                    >
                      {#if copiedKey === 'sup-receipt'}
                        <Check class="h-3.5 w-3.5 text-emerald-400" />
                        <span>Receipt Copied</span>
                      {:else}
                        <Copy class="h-3.5 w-3.5" />
                        <span>Copy Ticket</span>
                      {/if}
                    </button>

                    <button
                      type="button"
                      onclick={() =>
                        downloadTextFile(
                          `${contactReceipt!.referenceId}.txt`,
                          contactReceipt!.formattedReceipt
                        )}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:border-[#38BDF8]"
                    >
                      <Download class="h-3.5 w-3.5" />
                      <span>Download Receipt</span>
                    </button>

                    <a
                      href={`mailto:contact@enterxera.xyz?subject=${encodeURIComponent(`[${contactReceipt.referenceId}] ${contactReceipt.topic}`)}&body=${encodeURIComponent(contactReceipt.formattedReceipt)}`}
                      class="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold text-white whitespace-nowrap hover:brightness-110"
                    >
                      <Mail class="h-3.5 w-3.5" />
                      <span>Send Copy via Email</span>
                    </a>

                    <button
                      type="button"
                      onclick={() => (contactReceipt = null)}
                      class="px-3 py-2 text-xs font-semibold text-slate-400 hover:text-white"
                    >
                      New Inquiry
                    </button>
                  </div>
                </div>
              {:else}
                <form onsubmit={submitContact} class="mt-5 space-y-4 rounded-2xl border border-sky-300/15 bg-[#050D20]/85 p-5 sm:p-6">
                  <div class="hidden" aria-hidden="true">
                    <label for="contact-website">Website</label>
                    <input id="contact-website" type="text" tabindex="-1" autocomplete="off" bind:value={contactHoneypot} />
                  </div>

                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label for="contact-name" class="block text-xs font-semibold text-slate-300">
                        Your Name <span class="text-[#38BDF8]">*</span>
                      </label>
                      <input
                        id="contact-name"
                        type="text"
                        required
                        minlength="2"
                        maxlength="100"
                        bind:value={senderName}
                        placeholder="Alex Takahashi"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>
                    <div>
                      <label for="contact-email" class="block text-xs font-semibold text-slate-300">
                        Email Address <span class="text-[#38BDF8]">*</span>
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        required
                        maxlength="160"
                        bind:value={senderEmail}
                        placeholder="you@example.com"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      />
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label for="contact-subject" class="block text-xs font-semibold text-slate-300">
                        Topic
                      </label>
                      <select
                        id="contact-subject"
                        bind:value={subject}
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                      >
                        <option value="General Feedback">General Feedback</option>
                        <option value="Metadata Correction">Metadata / MAL ID Correction</option>
                        <option value="Awards / Watch Order Correction">Awards / Watch Order Correction</option>
                        <option value="Copyright / DMCA">Copyright / DMCA Inquiry</option>
                        <option value="Privacy / Data Request">Privacy / Data Request</option>
                        <option value="Advertising / Partnership">Advertising &amp; Partnership</option>
                      </select>
                    </div>

                    <div>
                      <label for="contact-series-ref" class="block text-xs font-semibold text-slate-300">
                        Series URL or MAL ID (Optional)
                      </label>
                      <input
                        id="contact-series-ref"
                        type="text"
                        maxlength="200"
                        bind:value={seriesRef}
                        placeholder="e.g. /anime/52991 or MAL #52991"
                        class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <div class="flex items-center justify-between">
                      <label for="contact-message" class="block text-xs font-semibold text-slate-300">
                        Message <span class="text-[#38BDF8]">*</span>
                      </label>
                      <span class="font-mono text-[11px] text-slate-400 tabular-nums">
                        {message.length}/3000
                      </span>
                    </div>
                    <textarea
                      id="contact-message"
                      rows="4"
                      required
                      minlength="10"
                      maxlength="3000"
                      bind:value={message}
                      placeholder="Describe your inquiry, correction, or privacy request..."
                      class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#040814] px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none sm:text-sm"
                    ></textarea>
                  </div>

                  <label class="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-slate-300">
                    <input
                      type="checkbox"
                      bind:checked={contactPrivacyAck}
                      class="mt-0.5 h-4 w-4 shrink-0 rounded border-sky-300/30 bg-[#040814] accent-[#2563EB]"
                    />
                    <span>
                      I acknowledge the <button type="button" onclick={() => onNavigateView('privacy')} class="font-semibold text-[#38BDF8] hover:underline">Privacy Policy</button> and understand my contact email is used strictly to respond to this ticket.
                    </span>
                  </label>

                  {#if contactError}
                    <div
                      role="alert"
                      class="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
                    >
                      <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                      <span>{contactError}</span>
                    </div>
                  {/if}

                  <button
                    type="submit"
                    disabled={contactSubmitting}
                    class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-6 py-2.5 text-xs font-bold tracking-wider text-white uppercase whitespace-nowrap shadow-[0_10px_28px_rgba(14,165,233,0.35)] transition-transform hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                  >
                    {#if contactSubmitting}
                      <Loader2 class="h-4 w-4 animate-spin" />
                      <span>Submitting Ticket...</span>
                    {:else}
                      <Mail class="h-4 w-4" />
                      <span>Submit Support Ticket</span>
                    {/if}
                  </button>
                </form>
              {/if}
            </section>
          </div>
        {/if}
      </article>

      <!-- Sticky Right Compliance Sidebar Rail -->
      <aside class="lg:col-span-4">
        <div class="space-y-5 lg:sticky lg:top-24">
          <!-- Section Jump Index -->
          <div class="rounded-3xl border border-sky-300/18 bg-[#09152E]/90 p-5 md:bg-[#09152E]/70 md:backdrop-blur-2xl sm:p-6">
            <div class="text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
              On This Page
            </div>
            <nav aria-label="Section index" class="mt-3 space-y-1">
              {#each activeToc as item (item.id)}
                <button
                  type="button"
                  onclick={() => scrollToSection(item.id)}
                  class="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-sky-500/10 hover:text-white"
                >
                  {item.label}
                </button>
              {/each}
            </nav>

            <div class="mt-5 border-t border-sky-300/15 pt-4">
              <button
                type="button"
                onclick={printLegalDocument}
                class="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2 text-xs font-semibold text-slate-200 whitespace-nowrap transition-colors hover:border-[#38BDF8] hover:text-white"
              >
                <Printer class="h-3.5 w-3.5" />
                <span>Print / Save PDF Copy</span>
              </button>
            </div>
          </div>

          <!-- Quick Compliance Verification Box -->
          <div class="rounded-3xl border border-sky-300/18 bg-[#09152E]/90 p-5 md:bg-[#09152E]/70 md:backdrop-blur-2xl sm:p-6">
            <div class="text-xs font-bold tracking-wider text-slate-400 uppercase">
              Compliance Summary
            </div>
            <dl class="mt-3.5 space-y-3 text-xs">
              <div class="flex items-center justify-between gap-2 border-b border-sky-300/10 pb-2.5">
                <dt class="text-slate-400">Media File Hosting</dt>
                <dd class="font-mono font-semibold text-emerald-300">None (Index Only)</dd>
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-sky-300/10 pb-2.5">
                <dt class="text-slate-400">Support Desk</dt>
                <dd class="font-mono text-white">contact@enterxera.xyz</dd>
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-sky-300/10 pb-2.5">
                <dt class="text-slate-400">DMCA Agent</dt>
                <dd class="font-mono text-white">dmca@enterxera.xyz</dd>
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-sky-300/10 pb-2.5">
                <dt class="text-slate-400">Privacy Desk</dt>
                <dd class="font-mono text-white">privacy@enterxera.xyz</dd>
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-sky-300/10 pb-2.5">
                <dt class="text-slate-400">Policy Updated</dt>
                <dd class="font-mono text-slate-200 tabular-nums">Nov 28, 2026</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-slate-400">Target SLA</dt>
                <dd class="font-mono text-[#38BDF8] tabular-nums">24–48 Hours</dd>
              </div>
            </dl>

            <div class="mt-5 flex flex-col gap-2 border-t border-sky-300/15 pt-4">
              {#if view !== 'dmca'}
                <button
                  type="button"
                  onclick={() => onNavigateView('dmca')}
                  class="inline-flex items-center justify-between rounded-xl border border-sky-300/15 bg-[#050D20] px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-[#38BDF8] hover:text-white"
                >
                  <span>File a DMCA Notice</span>
                  <ExternalLink class="h-3.5 w-3.5 text-[#38BDF8]" />
                </button>
              {/if}
              {#if view !== 'contact'}
                <button
                  type="button"
                  onclick={() => onNavigateView('contact')}
                  class="inline-flex items-center justify-between rounded-xl border border-sky-300/15 bg-[#050D20] px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-[#38BDF8] hover:text-white"
                >
                  <span>Open Support Ticket</span>
                  <ExternalLink class="h-3.5 w-3.5 text-[#38BDF8]" />
                </button>
              {/if}
            </div>
          </div>
        </div>
      </aside>
    </div>
  </div>
</section>
