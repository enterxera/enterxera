<script lang="ts">
  import {
    Check,
    ChevronDown,
    Cookie,
    ExternalLink,
    Lock,
    Settings2,
    ShieldCheck,
    X,
  } from 'lucide-svelte';
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';

  interface Props {
    onNavigatePrivacy?: () => void;
  }

  let { onNavigatePrivacy }: Props = $props();

  const CONSENT_STORAGE_KEY = 'enterxera_cookie_consent_v1';

  interface CookiePreferences {
    essential: boolean;
    analytics: boolean;
    marketing: boolean;
    consentGiven: boolean;
    timestamp: number;
  }

  let isVisible = $state(false);
  let showCustomizeModal = $state(false);

  // Preference checkboxes
  let prefAnalytics = $state(true);
  let prefMarketing = $state(true);

  onMount(() => {
    try {
      const stored = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (!stored) {
        // Subtle delay for top-site polished entrance
        const timer = setTimeout(() => {
          isVisible = true;
        }, 750);
        return () => clearTimeout(timer);
      } else {
        const parsed: CookiePreferences = JSON.parse(stored);
        prefAnalytics = parsed.analytics ?? true;
        prefMarketing = parsed.marketing ?? true;
      }
    } catch {
      isVisible = true;
    }

    const handleReopen = () => {
      isVisible = true;
      showCustomizeModal = true;
    };

    window.addEventListener('open-cookie-preferences', handleReopen);
    return () => window.removeEventListener('open-cookie-preferences', handleReopen);
  });

  function saveConsent(analytics: boolean, marketing: boolean) {
    const consentPayload: CookiePreferences = {
      essential: true,
      analytics,
      marketing,
      consentGiven: true,
      timestamp: Date.now(),
    };

    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(consentPayload));
    } catch {
      // Ignore storage quota errors
    }

    isVisible = false;
    showCustomizeModal = false;
  }

  function handleAcceptAll() {
    prefAnalytics = true;
    prefMarketing = true;
    saveConsent(true, true);
  }

  function handleRejectNonEssential() {
    prefAnalytics = false;
    prefMarketing = false;
    saveConsent(false, false);
  }

  function handleSaveCustom() {
    saveConsent(prefAnalytics, prefMarketing);
  }
</script>

{#if isVisible}
  <!-- Floating Crunchyroll-Style Dark Glassmorphic Consent Dock -->
  <aside
    aria-label="Cookie & Privacy Consent"
    transition:fly={{ y: 40, duration: 250 }}
    class="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-4xl rounded-3xl border border-sky-400/25 bg-[#060F24]/96 p-4 shadow-[0_20px_60px_rgba(2,8,25,0.92)] backdrop-blur-2xl sm:bottom-5 sm:inset-x-5 sm:p-5"
  >
    {#if !showCustomizeModal}
      <!-- Standard Crunchyroll-style banner lockup -->
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex items-start gap-3.5 min-w-0">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2563EB]/25 to-[#06B6D4]/25 ring-1 ring-sky-400/30">
            <Cookie class="h-5 w-5 text-[#38BDF8]" />
          </div>

          <div class="min-w-0 text-xs text-slate-300/85">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-display text-sm font-bold tracking-tight text-white sm:text-base">
                We Value Your Privacy &amp; Anime Experience
              </span>
              <span class="inline-flex items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300 uppercase">
                <ShieldCheck class="h-3 w-3" />
                <span>GDPR &amp; AdSense Compliant</span>
              </span>
            </div>
            <p class="mt-1 leading-relaxed text-slate-300/75">
              EnterXEra Anime uses cookies and local storage to save your watchlists, secure account sign-in, analyze site performance, and serve relevant legal broadcast info and advertising partners (including Google AdSense).
              {#if onNavigatePrivacy}
                <button
                  type="button"
                  onclick={onNavigatePrivacy}
                  class="font-semibold text-[#38BDF8] underline underline-offset-2 hover:text-white"
                >
                  Read our Privacy &amp; Cookie Policy
                </button>
              {:else}
                <a
                  href="/privacy"
                  class="font-semibold text-[#38BDF8] underline underline-offset-2 hover:text-white"
                >
                  Read our Privacy &amp; Cookie Policy
                </a>
              {/if}
            </p>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="flex flex-wrap items-center gap-2.5 sm:shrink-0 lg:flex-nowrap">
          <button
            type="button"
            onclick={() => (showCustomizeModal = true)}
            class="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-300/20 bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/40 hover:bg-[#163066] hover:text-white sm:flex-initial whitespace-nowrap"
          >
            <Settings2 class="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>Customize</span>
          </button>

          <button
            type="button"
            onclick={handleRejectNonEssential}
            class="inline-flex min-h-[42px] flex-1 items-center justify-center rounded-xl border border-sky-300/20 bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/40 hover:bg-[#163066] hover:text-white sm:flex-initial whitespace-nowrap"
          >
            <span>Essential Only</span>
          </button>

          <button
            type="button"
            onclick={handleAcceptAll}
            class="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.35)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98] sm:w-auto whitespace-nowrap"
          >
            <Check class="h-4 w-4" />
            <span>Accept All</span>
          </button>
        </div>
      </div>
    {:else}
      <!-- Expanded Customization Mode -->
      <div transition:fade={{ duration: 150 }} class="space-y-4">
        <div class="flex items-center justify-between border-b border-sky-300/15 pb-3">
          <div class="flex items-center gap-2">
            <Settings2 class="h-4 w-4 text-[#38BDF8]" />
            <h3 class="font-display text-sm font-bold text-white sm:text-base">
              Customize Cookie &amp; Privacy Preferences
            </h3>
          </div>
          <button
            type="button"
            onclick={() => (showCustomizeModal = false)}
            aria-label="Back to summary"
            class="rounded-lg p-1 text-slate-400 hover:text-white"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <!-- Strictly Necessary (Always On) -->
          <div class="rounded-2xl border border-sky-300/20 bg-[#0A1736] p-3.5">
            <div class="flex items-center justify-between">
              <span class="font-display text-xs font-bold text-white">Strictly Necessary</span>
              <span class="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-[#38BDF8] uppercase">
                <Lock class="h-2.5 w-2.5" />
                <span>Required</span>
              </span>
            </div>
            <p class="mt-2 text-[11px] leading-relaxed text-slate-300/75">
              Essential for watchlists, session persistence, language settings, and core security functions.
            </p>
          </div>

          <!-- Analytics & Performance -->
          <label class="cursor-pointer rounded-2xl border border-sky-300/20 bg-[#0A1736] p-3.5 transition-colors hover:border-cyan-300/40">
            <div class="flex items-center justify-between">
              <span class="font-display text-xs font-bold text-white">Analytics &amp; Experience</span>
              <input
                type="checkbox"
                bind:checked={prefAnalytics}
                class="h-4 w-4 rounded border-sky-400/30 bg-[#040814] text-[#0284C7] focus:ring-0 focus:ring-offset-0"
              />
            </div>
            <p class="mt-2 text-[11px] leading-relaxed text-slate-300/75">
              Helps us measure page loads, improve streaming guide reliability, and fix technical glitches.
            </p>
          </label>

          <!-- Advertising & Google AdSense -->
          <label class="cursor-pointer rounded-2xl border border-sky-300/20 bg-[#0A1736] p-3.5 transition-colors hover:border-cyan-300/40">
            <div class="flex items-center justify-between">
              <span class="font-display text-xs font-bold text-white">Advertising &amp; AdSense</span>
              <input
                type="checkbox"
                bind:checked={prefMarketing}
                class="h-4 w-4 rounded border-sky-400/30 bg-[#040814] text-[#0284C7] focus:ring-0 focus:ring-offset-0"
              />
            </div>
            <p class="mt-2 text-[11px] leading-relaxed text-slate-300/75">
              Allows verified advertising networks (Google AdSense) to display non-intrusive, relevant advertisements.
            </p>
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-sky-300/15 pt-3">
          <div class="text-[11px] text-slate-400">
            You can change your preferences at any time from the site footer.
          </div>
          <div class="flex items-center gap-2.5">
            <button
              type="button"
              onclick={() => (showCustomizeModal = false)}
              class="rounded-xl border border-sky-300/20 bg-[#0D1E42] px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onclick={handleSaveCustom}
              class="rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2 text-xs font-bold text-white shadow hover:brightness-110"
            >
              Save Preferences
            </button>
          </div>
        </div>
      </div>
    {/if}
  </aside>
{/if}
