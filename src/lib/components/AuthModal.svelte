<script lang="ts">
  import { fade, scale } from 'svelte/transition';
  import { X, Shield, Sparkles, Cloud, MessageSquare, CheckCircle2, AlertCircle, LogOut } from 'lucide-svelte';
  import { authStore } from '../stores/authStore.svelte';

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      authStore.closeAuthModal();
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && authStore.authModalOpen) {
      authStore.closeAuthModal();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if authStore.authModalOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    transition:fade={{ duration: 180 }}
    onclick={handleBackdropClick}
    class="fixed inset-0 z-[100] flex items-center justify-center bg-[#020612]/80 p-4 backdrop-blur-md"
    role="dialog"
    aria-modal="true"
    aria-labelledby="auth-modal-title"
    tabindex="-1"
  >
    <div
      transition:scale={{ duration: 200, start: 0.95 }}
      class="relative w-full max-w-md overflow-hidden rounded-3xl border border-sky-300/20 bg-gradient-to-b from-[#0B1736]/98 to-[#050D22]/98 p-6 shadow-[0_24px_80px_rgba(2,6,23,0.85)] sm:p-8"
    >
      <!-- Ambient top glow -->
      <div
        class="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-[#38BDF8]/20 blur-3xl"
      ></div>

      <!-- Close button -->
      <button
        type="button"
        onclick={() => authStore.closeAuthModal()}
        aria-label="Close sign in modal"
        class="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-sky-300/15 bg-white/5 text-slate-300 transition-colors hover:border-sky-300/35 hover:bg-white/10 hover:text-white"
      >
        <X class="h-4 w-4" />
      </button>

      {#if authStore.user}
        <!-- Signed-in Account View -->
        <div class="relative flex flex-col items-center text-center">
          <div class="relative mb-4">
            <div class="h-20 w-20 overflow-hidden rounded-2xl border-2 border-[#38BDF8]/50 bg-[#0A1836] shadow-lg shadow-sky-500/20">
              {#if authStore.user.photoURL}
                <img
                  src={authStore.user.photoURL}
                  alt={authStore.user.displayName || 'User avatar'}
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover"
                />
              {:else}
                <div class="flex h-full w-full items-center justify-center text-2xl font-bold text-[#38BDF8]">
                  {(authStore.user.displayName || authStore.user.email || 'A').charAt(0).toUpperCase()}
                </div>
              {/if}
            </div>
            <span
              class="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#08132B] bg-emerald-500 text-white"
              title="Cloud Sync Active"
            >
              <CheckCircle2 class="h-3.5 w-3.5" />
            </span>
          </div>

          <h2 id="auth-modal-title" class="font-display text-xl font-bold text-white">
            {authStore.user.displayName || 'Anime Fan'}
          </h2>
          <p class="mt-0.5 font-mono text-xs text-slate-400">
            {authStore.user.email}
          </p>

          {#if authStore.isAdmin}
            <div class="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
              <Shield class="h-3.5 w-3.5" />
              <span>Admin Access Granted</span>
            </div>
          {/if}

          <div class="mt-6 w-full space-y-2.5">
            <button
              type="button"
              onclick={() => {
                authStore.closeAuthModal();
                void authStore.signOut();
              }}
              class="flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm font-bold text-rose-300 transition-colors hover:border-rose-400/45 hover:bg-rose-500/20"
            >
              <LogOut class="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      {:else}
        <!-- Sign-In View -->
        <div class="relative">
          <div class="mb-5 inline-flex items-center gap-2 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#38BDF8]">
            <Sparkles class="h-3.5 w-3.5" />
            <span>EnterXera Account</span>
          </div>

          <h2 id="auth-modal-title" class="font-display text-2xl font-extrabold tracking-tight text-white">
            Sync your anime world
          </h2>
          <p class="mt-1.5 text-sm leading-relaxed text-slate-300">
            Sign in with Google to back up your watchlist, write reviews, and submit entries to the Community Studio.
          </p>

          <!-- Feature highlights -->
          <div class="mt-5 space-y-2.5 rounded-2xl border border-sky-300/10 bg-[#040A1A]/70 p-4">
            <div class="flex items-center gap-3 text-xs text-slate-200">
              <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-[#38BDF8]">
                <Cloud class="h-4 w-4" />
              </div>
              <div>
                <div class="font-bold text-white">Cloud-Synced Watchlist</div>
                <div class="text-[11px] text-slate-400">Access your watching &amp; completed list on any device</div>
              </div>
            </div>

            <div class="flex items-center gap-3 text-xs text-slate-200">
              <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <MessageSquare class="h-4 w-4" />
              </div>
              <div>
                <div class="font-bold text-white">Reviews &amp; Personal Notes</div>
                <div class="text-[11px] text-slate-400">Rate series and save private episode notes</div>
              </div>
            </div>
          </div>

          {#if authStore.authError}
            <div class="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{authStore.authError}</span>
            </div>
          {/if}

          <button
            type="button"
            disabled={authStore.signingIn}
            onclick={() => void authStore.signIn()}
            class="mt-6 flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-5 py-3.5 text-sm font-bold text-slate-900 shadow-lg shadow-sky-500/10 transition-all hover:bg-sky-50 hover:shadow-sky-400/20 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {#if authStore.signingIn}
              <span class="h-4 w-4 animate-spin rounded-full border-2 border-slate-900 border-t-transparent"></span>
              <span>Connecting to Google...</span>
            {:else}
              <!-- Google G Icon -->
              <svg class="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>Continue with Google</span>
            {/if}
          </button>

          <p class="mt-4 text-center text-[11px] text-slate-500">
            By signing in, you agree to our Terms of Service &amp; Privacy Policy.
          </p>
        </div>
      {/if}
    </div>
  </div>
{/if}
