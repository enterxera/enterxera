<script lang="ts">
  import {
    CheckCircle2,
    Loader2,
    MessageSquarePlus,
    Star,
    Trash2,
    UserCheck,
  } from 'lucide-svelte';
  import {
    deleteAnimeReview,
    saveAnimeReview,
    subscribeAnimeReviews,
  } from '../communityStore';
  import { authStore } from '../stores/authStore.svelte';
  import type { AnimeReviewItem } from '../../types/anilist';

  interface Props {
    animeId: number;
    animeTitle: string;
  }

  let { animeId, animeTitle }: Props = $props();

  let reviews = $state<AnimeReviewItem[]>([]);
  let loading = $state(true);
  let loadError = $state<string | null>(null);

  let rating = $state(9);
  let headline = $state('');
  let body = $state('');
  let saving = $state(false);
  let deleting = $state(false);
  let formError = $state<string | null>(null);
  let formSuccess = $state<string | null>(null);
  let editorOpen = $state(false);

  let myExistingReview = $derived(
    authStore.user ? reviews.find((r) => r.authorUid === authStore.user?.uid) ?? null : null
  );

  let communityStats = $derived.by(() => {
    if (reviews.length === 0) return { avg: null as number | null, count: 0 };
    const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
    return {
      avg: Math.round((sum / reviews.length) * 10) / 10,
      count: reviews.length,
    };
  });

  $effect(() => {
    const id = animeId;
    loading = true;
    loadError = null;
    editorOpen = false;
    formError = null;
    formSuccess = null;

    let unsub: (() => void) | null = null;
    try {
      unsub = subscribeAnimeReviews(id, (list) => {
        reviews = list;
        loading = false;
      });
    } catch (err) {
      loadError = err instanceof Error ? err.message : 'Unable to load community reviews';
      loading = false;
    }

    return () => {
      unsub?.();
    };
  });

  function openEditor() {
    if (myExistingReview) {
      rating = myExistingReview.rating;
      headline = myExistingReview.title;
      body = myExistingReview.body;
    } else {
      rating = 9;
      headline = '';
      body = '';
    }
    formError = null;
    formSuccess = null;
    editorOpen = true;
  }

  async function handleSubmitReview(e: SubmitEvent) {
    e.preventDefault();
    if (!authStore.user || saving) return;
    formError = null;
    formSuccess = null;
    saving = true;
    try {
      await saveAnimeReview(authStore.user, {
        animeId,
        rating,
        title: headline,
        body,
      });
      formSuccess = myExistingReview ? 'Your review was updated.' : 'Your review is now live.';
      editorOpen = false;
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Could not save review.';
    } finally {
      saving = false;
    }
  }

  async function handleDeleteReview() {
    if (!authStore.user || deleting) return;
    deleting = true;
    formError = null;
    try {
      await deleteAnimeReview(animeId, authStore.user.uid);
      headline = '';
      body = '';
      editorOpen = false;
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Could not delete review.';
    } finally {
      deleting = false;
    }
  }

  function formatReviewDate(ms: number): string {
    if (!ms) return 'Just now';
    return new Date(ms).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
</script>

<section
  id="community-reviews"
  class="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 sm:py-10 lg:px-10"
>
  <div class="rounded-3xl border border-sky-300/15 bg-[#081228]/90 p-5 md:bg-[#081228]/70 md:backdrop-blur-2xl sm:p-7">
    <!-- Header Row -->
    <div class="flex flex-col justify-between gap-4 border-b border-sky-300/12 pb-5 sm:flex-row sm:items-center">
      <div>
        <div class="text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          EnterXEra Community Reviews
        </div>
        <h2 class="mt-1 font-display text-xl font-bold text-white sm:text-2xl">
          Member Ratings &amp; Impressions
        </h2>
        <div class="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-300/75">
          {#if communityStats.avg !== null}
            <span class="inline-flex items-center gap-1.5 font-mono font-bold text-amber-300 tabular-nums">
              <Star class="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
              {communityStats.avg.toFixed(1)} / 10
            </span>
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">
              {communityStats.count} {communityStats.count === 1 ? 'member review' : 'member reviews'}
            </span>
          {:else}
            <span>Be the first verified member to review {animeTitle}.</span>
          {/if}
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        {#if authStore.user}
          <button
            type="button"
            onclick={() => (editorOpen ? (editorOpen = false) : openEditor())}
            class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.28)] transition-all hover:brightness-110"
          >
            <MessageSquarePlus class="h-3.5 w-3.5" />
            <span>
              {editorOpen
                ? 'Close Editor'
                : myExistingReview
                  ? 'Edit Your Review'
                  : 'Write Review'}
            </span>
          </button>
        {:else}
          <button
            type="button"
            onclick={() => authStore.openAuthModal()}
            disabled={authStore.signingIn}
            class="inline-flex items-center gap-2 rounded-xl border border-sky-300/25 bg-[#0D1E42] px-4 py-2 text-xs font-bold tracking-wide text-[#38BDF8] uppercase transition-colors hover:bg-[#163066] hover:text-white disabled:opacity-60"
          >
            {#if authStore.signingIn}
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
            {:else}
              <UserCheck class="h-3.5 w-3.5" />
            {/if}
            <span>Sign In to Review</span>
          </button>
        {/if}
      </div>
    </div>

    {#if formSuccess}
      <div class="mt-4 flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
        <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
        <span>{formSuccess}</span>
      </div>
    {/if}

    <!-- Review Editor Form -->
    {#if editorOpen && authStore.user}
      <form
        onsubmit={handleSubmitReview}
        class="mt-5 rounded-2xl border border-sky-300/20 bg-[#050D22]/85 p-4 sm:p-5"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="text-xs font-bold tracking-wider text-slate-300 uppercase">
            Your Score (1 – 10)
          </div>
          <div class="flex flex-wrap items-center gap-1">
            {#each [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as scoreVal (scoreVal)}
              <button
                type="button"
                onclick={() => (rating = scoreVal)}
                class="h-8 w-8 rounded-lg font-mono text-xs font-bold transition-colors {rating ===
                scoreVal
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow'
                  : 'border border-sky-300/15 bg-[#09152E] text-slate-300 hover:border-[#38BDF8]/50 hover:text-white'}"
              >
                {scoreVal}
              </button>
            {/each}
          </div>
        </div>

        <div class="mt-4">
          <label for="review-headline" class="block text-xs font-semibold text-slate-300">
            Headline <span class="text-slate-500">({headline.trim().length}/140)</span>
          </label>
          <input
            id="review-headline"
            type="text"
            bind:value={headline}
            maxlength="140"
            required
            placeholder="Summarize your impression in one line..."
            class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#081228] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
          />
        </div>

        <div class="mt-3.5">
          <label for="review-body" class="block text-xs font-semibold text-slate-300">
            Written Review <span class="text-slate-500">({body.trim().length}/3000, min 20 chars)</span>
          </label>
          <textarea
            id="review-body"
            bind:value={body}
            rows="4"
            maxlength="3000"
            required
            placeholder="Share your thoughts on story, animation, pacing, soundtrack, or watch order..."
            class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#081228] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
          ></textarea>
        </div>

        {#if formError}
          <p class="mt-2.5 text-xs font-medium text-rose-300">{formError}</p>
        {/if}

        <div class="mt-4 flex flex-wrap items-center justify-between gap-2.5">
          {#if myExistingReview}
            <button
              type="button"
              onclick={handleDeleteReview}
              disabled={deleting || saving}
              class="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>{deleting ? 'Deleting...' : 'Delete Review'}</span>
            </button>
          {:else}
            <span></span>
          {/if}

          <div class="flex items-center gap-2">
            <button
              type="button"
              onclick={() => (editorOpen = false)}
              class="rounded-xl border border-sky-300/15 px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2 text-xs font-bold tracking-wide text-white uppercase disabled:opacity-60"
            >
              {#if saving}
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
              {/if}
              <span>{myExistingReview ? 'Update Review' : 'Publish Review'}</span>
            </button>
          </div>
        </div>
      </form>
    {/if}

    <!-- Reviews Feed -->
    {#if loadError}
      <p class="mt-4 text-xs text-rose-300">{loadError}</p>
    {:else if loading}
      <div class="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
        {#each [1, 2] as sk (sk)}
          <div class="exe-shimmer h-32 rounded-2xl border border-sky-300/10"></div>
        {/each}
      </div>
    {:else if reviews.length === 0}
      <div class="mt-5 rounded-2xl border border-sky-300/12 bg-[#050D22]/60 px-5 py-8 text-center text-xs text-slate-400">
        No community reviews published yet for this title.
      </div>
    {:else}
      <div class="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
        {#each reviews as rev (rev.id)}
          <article class="flex flex-col justify-between rounded-2xl border border-sky-300/14 bg-[#050D22]/80 p-4 sm:p-5">
            <div>
              <div class="flex items-start justify-between gap-3">
                <div class="flex min-w-0 items-center gap-2.5">
                  {#if rev.authorPhoto && /^https?:\/\//i.test(rev.authorPhoto)}
                    <img
                      src={rev.authorPhoto}
                      alt={rev.authorName}
                      referrerpolicy="no-referrer"
                      class="h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-sky-300/25"
                    />
                  {:else}
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0D1E42] font-display text-xs font-bold text-[#38BDF8]">
                      {rev.authorName.slice(0, 1).toUpperCase()}
                    </div>
                  {/if}
                  <div class="min-w-0">
                    <div class="truncate text-xs font-bold text-white">{rev.authorName}</div>
                    <div class="font-mono text-[10px] text-slate-400">
                      {formatReviewDate(rev.updatedAtMs)}
                    </div>
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-2">
                  {#if authStore.isAdmin && rev.authorUid !== authStore.user?.uid}
                    <button
                      type="button"
                      disabled={deleting}
                      onclick={async () => {
                        if (deleting) return;
                        deleting = true;
                        formError = null;
                        try {
                          await deleteAnimeReview(animeId, rev.authorUid);
                        } catch (err) {
                          formError = err instanceof Error ? err.message : 'Unable to remove review.';
                        } finally {
                          deleting = false;
                        }
                      }}
                      aria-label={`Remove review by ${rev.authorName}`}
                      title="Remove review"
                      class="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/25 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  {/if}
                  <span class="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-300 ring-1 ring-amber-400/25 tabular-nums">
                    <Star class="h-3 w-3 fill-amber-300 text-amber-300" />
                    {rev.rating}/10
                  </span>
                </div>
              </div>

              <h3 class="mt-3 font-display text-sm font-bold text-white">{rev.title}</h3>
              <p class="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-300/85">
                {rev.body}
              </p>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </div>
</section>
