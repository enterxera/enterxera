<script lang="ts">
  import { untrack } from 'svelte';
  import {
    CheckCircle2,
    Database,
    ExternalLink,
    Film,
    Globe,
    Loader2,
    PlusCircle,
    Search,
    ShieldCheck,
    Sparkles,
    Trash2,
    UserCheck,
    X,
    XCircle,
  } from 'lucide-svelte';
  import {
    deleteAdminAnimeEntry,
    moderateSubmission,
    publishAdminAnimeEntry,
    submitCatalogEntry,
    subscribeAllSubmissionsAdmin,
    subscribeIndependentCatalog,
    subscribeUserSubmissions,
  } from '../firebase';
  import { authStore } from '../stores/authStore.svelte';
  import type {
    AniListFormat,
    CatalogSubmissionItem,
    IndependentAnimeEntry,
    WikidataLookupItem,
  } from '../../types/anilist';

  interface Props {
    onSelectAnimeId: (id: number) => void;
  }

  let { onSelectAnimeId }: Props = $props();

  let activeTab = $state<'catalog' | 'submit' | 'moderate'>('catalog');
  let entries = $state<IndependentAnimeEntry[]>([]);
  let loadingEntries = $state(true);
  let mySubmissions = $state<CatalogSubmissionItem[]>([]);
  let allSubmissions = $state<CatalogSubmissionItem[]>([]);
  let searchQuery = $state('');
  let selectedEntry = $state<IndependentAnimeEntry | null>(null);

  // Wikidata CC0 Lookup
  let wikiQuery = $state('');
  let wikiLoading = $state(false);
  let wikiError = $state<string | null>(null);
  let wikiResults = $state<WikidataLookupItem[]>([]);

  // Submission / Admin Form State
  let editingEntryId = $state<string | null>(null);
  let malIdInput = $state(0);
  let wikidataQid = $state('');
  let title = $state('');
  let romajiTitle = $state('');
  let nativeTitle = $state('');
  let format = $state<AniListFormat>('TV');
  let status = $state<IndependentAnimeEntry['status']>('FINISHED');
  let seasonYear = $state(new Date().getFullYear());
  let episodes = $state(12);
  let duration = $state(24);
  let studiosText = $state('');
  let genresText = $state('');
  let coverImage = $state('');
  let bannerImage = $state('');
  let officialSiteUrl = $state('');
  let trailerYoutubeId = $state('');
  let editorialSynopsis = $state('');
  let submitBusy = $state(false);
  let formError = $state<string | null>(null);
  let formNotice = $state<string | null>(null);

  let moderationNotes = $state<Record<string, string>>({});
  let moderatingId = $state<string | null>(null);

  $effect(() => {
    const unsub = subscribeIndependentCatalog((list) => {
      entries = list;
      loadingEntries = false;
    });
    return () => unsub();
  });

  $effect(() => {
    const user = authStore.user;
    const isAdmin = authStore.isAdmin;
    if (!user) {
      mySubmissions = [];
      allSubmissions = [];
      return;
    }

    const unsubUser = subscribeUserSubmissions(user.uid, (items) => {
      mySubmissions = items;
    });
    const unsubAdmin = isAdmin
      ? subscribeAllSubmissionsAdmin((items) => {
          allSubmissions = items;
        })
      : null;

    return () => {
      unsubUser();
      unsubAdmin?.();
    };
  });

  let filteredEntries = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => {
      const hay = `${e.title} ${e.romajiTitle} ${e.nativeTitle} ${e.wikidataQid} ${e.malId || ''} ${e.studios.join(' ')} ${e.genres.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  });

  let pendingAdminCount = $derived(
    allSubmissions.filter((s) => s.moderationStatus === 'pending').length
  );

  function resetForm() {
    editingEntryId = null;
    malIdInput = 0;
    wikidataQid = '';
    title = '';
    romajiTitle = '';
    nativeTitle = '';
    format = 'TV';
    status = 'FINISHED';
    seasonYear = new Date().getFullYear();
    episodes = 12;
    duration = 24;
    studiosText = '';
    genresText = '';
    coverImage = '';
    bannerImage = '';
    officialSiteUrl = '';
    trailerYoutubeId = '';
    editorialSynopsis = '';
    formError = null;
  }

  function loadEntryIntoForm(entry: IndependentAnimeEntry) {
    editingEntryId = entry.id;
    malIdInput = entry.malId;
    wikidataQid = entry.wikidataQid;
    title = entry.title;
    romajiTitle = entry.romajiTitle;
    nativeTitle = entry.nativeTitle;
    format = entry.format;
    status = entry.status;
    seasonYear = entry.seasonYear;
    episodes = entry.episodes;
    duration = entry.duration;
    studiosText = entry.studios.join(', ');
    genresText = entry.genres.join(', ');
    coverImage = entry.coverImage;
    bannerImage = entry.bannerImage;
    officialSiteUrl = entry.officialSiteUrl;
    trailerYoutubeId = entry.trailerYoutubeId;
    editorialSynopsis = entry.editorialSynopsis;
    formError = null;
    formNotice = null;
    activeTab = 'submit';
  }

  async function runWikidataLookup(e: SubmitEvent) {
    e.preventDefault();
    const q = wikiQuery.trim();
    if (q.length < 2 || wikiLoading) return;
    wikiLoading = true;
    wikiError = null;
    try {
      const res = await fetch(`/api/wikidata/lookup?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { items?: WikidataLookupItem[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Wikidata lookup failed');
      wikiResults = data.items ?? [];
    } catch (err) {
      wikiError = err instanceof Error ? err.message : 'Unable to reach Wikidata CC0 API';
    } finally {
      wikiLoading = false;
    }
  }

  function applyWikidataItem(item: WikidataLookupItem) {
    wikidataQid = item.wikidataQid;
    title = item.title;
    nativeTitle = item.nativeTitle;
    if (item.malId > 0) malIdInput = item.malId;
    if (item.seasonYear) seasonYear = item.seasonYear;
    if (item.episodes && item.episodes > 0) episodes = item.episodes;
    if (item.officialSiteUrl) officialSiteUrl = item.officialSiteUrl;
    if (item.studios.length > 0) studiosText = item.studios.join(', ');
    if (item.wikimediaImage && !coverImage) coverImage = item.wikimediaImage;
    formNotice = `Populated factual metadata from Wikidata (${item.wikidataQid}). Write your own original synopsis before submitting.`;
    wikiResults = [];
  }

  function parseListInput(raw: string): string[] {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function handleSubmitForm(e: SubmitEvent, publishDirect = false) {
    e.preventDefault();
    if (!authStore.user || submitBusy) return;
    formError = null;
    formNotice = null;
    submitBusy = true;

    const payload = {
      targetEntryId: editingEntryId ?? '',
      malId: Number(malIdInput) || 0,
      wikidataQid: wikidataQid.trim(),
      title,
      romajiTitle,
      nativeTitle,
      format,
      status,
      seasonYear: Number(seasonYear) || new Date().getFullYear(),
      episodes: Number(episodes) || 0,
      duration: Number(duration) || 24,
      studios: parseListInput(studiosText),
      genres: parseListInput(genresText),
      coverImage,
      bannerImage,
      officialSiteUrl,
      trailerYoutubeId,
      editorialSynopsis,
    };

    try {
      if (publishDirect && authStore.isAdmin) {
        await publishAdminAnimeEntry(authStore.user, payload, editingEntryId ?? undefined);
        formNotice = editingEntryId
          ? 'Independent catalog entry updated live.'
          : 'Entry published directly to the EnterXEra independent catalog.';
        resetForm();
        activeTab = 'catalog';
      } else {
        await submitCatalogEntry(authStore.user, payload);
        formNotice = 'Submission sent to the moderation queue for review.';
        resetForm();
      }
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Unable to save submission.';
    } finally {
      submitBusy = false;
    }
  }

  async function handleModerate(sub: CatalogSubmissionItem, decision: 'approved' | 'rejected') {
    if (!authStore.user || !authStore.isAdmin || moderatingId) return;
    moderatingId = sub.id;
    try {
      await moderateSubmission(authStore.user, sub, decision, moderationNotes[sub.id] ?? '');
    } finally {
      moderatingId = null;
    }
  }

  async function handleDeleteEntry(entryId: string) {
    if (!authStore.isAdmin) return;
    await deleteAdminAnimeEntry(entryId);
    if (selectedEntry?.id === entryId) selectedEntry = null;
  }

  untrack(() => {
    // Initial reactive mount
  });
</script>

<section class="relative py-8 sm:py-12 lg:py-16">
  <div class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
    <!-- Header -->
    <div class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
      <div>
        <div class="flex flex-wrap items-center gap-2 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
          <span>Independent Metadata Archive</span>
          <span aria-hidden="true">·</span>
          <span>Wikidata CC0 + Community Curated</span>
        </div>
        <h1 class="mt-1.5 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
          EnterXEra Community &amp; Catalog Studio
        </h1>
        <p class="mt-1 max-w-2xl text-sm text-slate-300/70">
          Browse verified independent anime dossiers hosted directly in our Firestore catalog, contribute original editorial synopses with Wikidata CC0 auto-fill, and sync across devices.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        {#if authStore.user}
          <div class="inline-flex items-center gap-2 rounded-xl border border-sky-300/18 bg-[#0A1428]/85 px-3.5 py-2 text-xs font-semibold text-slate-200">
            <UserCheck class="h-3.5 w-3.5 text-emerald-400" />
            <span>{authStore.user.displayName || authStore.user.email}</span>
            {#if authStore.isAdmin}
              <span class="rounded-md bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#38BDF8] uppercase">
                Admin
              </span>
            {/if}
          </div>
        {:else}
          <button
            type="button"
            onclick={() => void authStore.signIn()}
            disabled={authStore.signingIn}
            class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-4 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.3)] hover:brightness-110 disabled:opacity-60"
          >
            {#if authStore.signingIn}
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
            {/if}
            <span>Sign In with Google</span>
          </button>
        {/if}
      </div>
    </div>

    <!-- Navigation Tabs -->
    <div class="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/15 pb-4">
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onclick={() => (activeTab = 'catalog')}
          class="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors {activeTab ===
          'catalog'
            ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
            : 'border border-sky-300/15 bg-[#09152E]/70 text-slate-300 hover:text-white'}"
        >
          <Database class="h-3.5 w-3.5" />
          <span>Independent Catalog ({entries.length})</span>
        </button>

        <button
          type="button"
          onclick={() => (activeTab = 'submit')}
          class="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors {activeTab ===
          'submit'
            ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
            : 'border border-sky-300/15 bg-[#09152E]/70 text-slate-300 hover:text-white'}"
        >
          <PlusCircle class="h-3.5 w-3.5" />
          <span>{editingEntryId ? 'Edit Entry' : 'Submit Metadata'}</span>
        </button>

        {#if authStore.isAdmin}
          <button
            type="button"
            onclick={() => (activeTab = 'moderate')}
            class="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors {activeTab ===
            'moderate'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
              : 'border border-sky-300/15 bg-[#09152E]/70 text-slate-300 hover:text-white'}"
          >
            <ShieldCheck class="h-3.5 w-3.5" />
            <span>Moderation Queue ({pendingAdminCount})</span>
          </button>
        {/if}
      </div>

      {#if activeTab === 'catalog'}
        <div class="relative w-full sm:w-72">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#38BDF8]" />
          <input
            type="text"
            bind:value={searchQuery}
            placeholder="Filter catalog by title, studio, QID..."
            class="w-full rounded-xl border border-sky-300/20 bg-[#09152E]/80 py-2 pr-8 pl-9 text-xs text-white placeholder-slate-400 focus:border-[#38BDF8] focus:outline-none"
          />
          {#if searchQuery}
            <button
              type="button"
              onclick={() => (searchQuery = '')}
              aria-label="Clear search"
              class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>
      {/if}
    </div>

    {#if formNotice}
      <div class="mt-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
        <div class="flex items-center gap-2">
          <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{formNotice}</span>
        </div>
        <button type="button" onclick={() => (formNotice = null)} class="text-emerald-300 hover:text-white">
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    {/if}

    <!-- TAB 1: INDEPENDENT CATALOG -->
    {#if activeTab === 'catalog'}
      {#if loadingEntries}
        <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {#each [1, 2, 3] as sk (sk)}
            <div class="exe-shimmer h-64 rounded-2xl border border-sky-300/12"></div>
          {/each}
        </div>
      {:else if filteredEntries.length === 0}
        <div class="mt-6 rounded-3xl border border-sky-300/15 bg-[#081228]/70 px-6 py-14 text-center">
          <Database class="mx-auto h-10 w-10 text-[#38BDF8]/70" />
          <h2 class="mt-3 font-display text-lg font-bold text-white">
            {entries.length === 0
              ? 'Independent Catalog Ready for Entries'
              : 'No matching entries found'}
          </h2>
          <p class="mx-auto mt-1.5 max-w-md text-xs text-slate-400">
            {entries.length === 0
              ? 'Submit the first Wikidata-verified anime dossier with original editorial commentary and official key visuals.'
              : 'Try adjusting your search query or submit a missing series.'}
          </p>
          <button
            type="button"
            onclick={() => (activeTab = 'submit')}
            class="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase"
          >
            <PlusCircle class="h-4 w-4" />
            <span>Add First Entry</span>
          </button>
        </div>
      {:else}
        <div class="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {#each filteredEntries as entry (entry.id)}
            <article class="flex flex-col overflow-hidden rounded-2xl border border-sky-300/15 bg-[#081228]/90 shadow-[0_14px_36px_rgba(3,10,28,0.6)] transition-colors hover:border-cyan-300/45">
              <div class="relative aspect-video w-full overflow-hidden bg-[#050C1D]">
                {#if entry.bannerImage || entry.coverImage}
                  <img
                    src={entry.bannerImage || entry.coverImage}
                    alt={entry.title}
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover"
                  />
                {:else}
                  <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1E3A8A] to-[#040814]">
                    <Film class="h-8 w-8 text-sky-300/60" />
                  </div>
                {/if}
                <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040814] via-transparent to-[#040814]/40"></div>
                <div class="absolute top-3 left-3 flex items-center gap-1.5">
                  <span class="rounded-lg bg-[#040814]/90 px-2.5 py-1 font-mono text-[11px] font-bold text-[#38BDF8] ring-1 ring-sky-300/25">
                    {entry.format.replace('_', ' ')}
                  </span>
                  {#if entry.wikidataQid}
                    <span class="rounded-lg bg-[#040814]/90 px-2 py-1 font-mono text-[10px] text-emerald-300 ring-1 ring-emerald-400/30">
                      {entry.wikidataQid}
                    </span>
                  {/if}
                </div>
                <div class="absolute inset-x-3.5 bottom-3">
                  <h3 class="line-clamp-1 font-display text-base font-bold text-white">
                    {entry.title}
                  </h3>
                  <div class="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                    <span>{entry.seasonYear}</span>
                    {#if entry.episodes > 0}
                      <span>·</span>
                      <span>{entry.episodes} eps</span>
                    {/if}
                    {#if entry.studios[0]}
                      <span>·</span>
                      <span class="text-sky-200">{entry.studios[0]}</span>
                    {/if}
                  </div>
                </div>
              </div>

              <div class="flex flex-1 flex-col justify-between p-4">
                <div>
                  <p class="line-clamp-3 text-xs leading-relaxed text-slate-300/85">
                    {entry.editorialSynopsis}
                  </p>
                  {#if entry.genres.length > 0}
                    <div class="mt-3 flex flex-wrap gap-1.5">
                      {#each entry.genres.slice(0, 4) as g (g)}
                        <span class="rounded-md border border-sky-300/15 bg-sky-400/10 px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                          {g}
                        </span>
                      {/each}
                    </div>
                  {/if}
                </div>

                <div class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/10 pt-3">
                  <div class="flex items-center gap-2">
                    {#if entry.malId > 0}
                      <button
                        type="button"
                        onclick={() => onSelectAnimeId(entry.malId)}
                        class="rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0EA5E9]"
                      >
                        Full Dossier
                      </button>
                    {:else}
                      <button
                        type="button"
                        onclick={() => (selectedEntry = entry)}
                        class="rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0EA5E9]"
                      >
                        Read Entry
                      </button>
                    {/if}
                    {#if entry.officialSiteUrl}
                      <a
                        href={entry.officialSiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 rounded-lg border border-sky-300/20 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:text-white"
                      >
                        <Globe class="h-3 w-3" />
                        <span>Official Site</span>
                      </a>
                    {/if}
                  </div>

                  {#if authStore.isAdmin}
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        onclick={() => loadEntryIntoForm(entry)}
                        class="rounded-lg border border-sky-300/20 px-2 py-1 text-[10px] font-bold text-[#38BDF8] hover:bg-sky-500/15"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onclick={() => void handleDeleteEntry(entry.id)}
                        aria-label={`Delete ${entry.title}`}
                        class="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  {/if}
                </div>
              </div>
            </article>
          {/each}
        </div>
      {/if}

    <!-- TAB 2: SUBMIT METADATA + WIKIDATA CC0 AUTO-FILL -->
    {:else if activeTab === 'submit'}
      {#if !authStore.user}
        <div class="mt-6 rounded-3xl border border-sky-300/15 bg-[#081228]/80 px-6 py-12 text-center">
          <UserCheck class="mx-auto h-10 w-10 text-[#38BDF8]" />
          <h2 class="mt-3 font-display text-lg font-bold text-white">
            Sign In Required to Contribute
          </h2>
          <p class="mx-auto mt-1.5 max-w-md text-xs text-slate-400">
            Verify your Google account to submit new anime entries, original editorial synopses, and Wikidata metadata updates.
          </p>
          <button
            type="button"
            onclick={() => void authStore.signIn()}
            class="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase"
          >
            <span>Sign In with Google</span>
          </button>
        </div>
      {:else}
        <div class="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <!-- Left: Form & Wikidata Helper -->
          <div class="space-y-5 lg:col-span-8">
            <!-- Wikidata CC0 Auto-Fill Box -->
            <div class="rounded-2xl border border-sky-300/20 bg-[#081228]/85 p-5">
              <div class="flex items-center gap-2 text-xs font-bold tracking-wider text-[#38BDF8] uppercase">
                <Sparkles class="h-3.5 w-3.5" />
                <span>Wikidata CC0 Auto-Fill (Public Domain Facts)</span>
              </div>
              <p class="mt-1 text-xs text-slate-400">
                Search Wikidata to auto-populate verified title, release year, studio, official site, MAL ID, and Wikimedia image.
              </p>

              <form onsubmit={runWikidataLookup} class="mt-3 flex gap-2">
                <input
                  type="text"
                  bind:value={wikiQuery}
                  placeholder="e.g. Frieren, Dandadan, Solo Leveling..."
                  class="flex-1 rounded-xl border border-sky-300/20 bg-[#050C1D] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={wikiLoading}
                  class="inline-flex items-center gap-1.5 rounded-xl bg-[#0D1E42] px-4 py-2 text-xs font-bold text-[#38BDF8] ring-1 ring-sky-300/25 hover:bg-[#163066] hover:text-white disabled:opacity-60"
                >
                  {#if wikiLoading}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else}
                    <Search class="h-3.5 w-3.5" />
                  {/if}
                  <span>Lookup</span>
                </button>
              </form>

              {#if wikiError}
                <p class="mt-2 text-xs text-rose-300">{wikiError}</p>
              {/if}

              {#if wikiResults.length > 0}
                <div class="mt-3 space-y-2">
                  {#each wikiResults as item (item.wikidataQid)}
                    <button
                      type="button"
                      onclick={() => applyWikidataItem(item)}
                      class="flex w-full items-center justify-between gap-3 rounded-xl border border-sky-300/15 bg-[#050C1D]/90 px-3.5 py-2.5 text-left transition-colors hover:border-[#38BDF8]/60"
                    >
                      <div class="min-w-0">
                        <div class="truncate text-xs font-bold text-white">
                          {item.title}
                          {#if item.nativeTitle}
                            <span class="ml-1.5 font-normal text-slate-400">({item.nativeTitle})</span>
                          {/if}
                        </div>
                        <div class="mt-0.5 truncate text-[11px] text-slate-400">
                          {item.wikidataQid}
                          {#if item.malId > 0} · MAL #{item.malId}{/if}
                          {#if item.seasonYear} · {item.seasonYear}{/if}
                          {#if item.studios[0]} · {item.studios[0]}{/if}
                          {#if item.description} — {item.description}{/if}
                        </div>
                      </div>
                      <span class="shrink-0 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[10px] font-bold text-[#38BDF8] uppercase">
                        Apply
                      </span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>

            <!-- Main Entry Submission Form -->
            <form
              onsubmit={(e) => handleSubmitForm(e, false)}
              class="rounded-2xl border border-sky-300/18 bg-[#081228]/85 p-5 sm:p-6"
            >
              <div class="flex items-center justify-between gap-3">
                <h2 class="font-display text-lg font-bold text-white">
                  {editingEntryId ? `Editing ${title || editingEntryId}` : 'Anime Metadata Form'}
                </h2>
                {#if editingEntryId}
                  <button
                    type="button"
                    onclick={resetForm}
                    class="text-xs font-semibold text-slate-400 hover:text-white"
                  >
                    Clear Edit
                  </button>
                {/if}
              </div>

              <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label for="sub-title" class="block text-xs font-semibold text-slate-300">
                    English / Primary Title *
                  </label>
                  <input
                    id="sub-title"
                    type="text"
                    bind:value={title}
                    required
                    maxlength="240"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label for="sub-romaji" class="block text-xs font-semibold text-slate-300">
                    Romaji Title
                  </label>
                  <input
                    id="sub-romaji"
                    type="text"
                    bind:value={romajiTitle}
                    maxlength="240"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label for="sub-native" class="block text-xs font-semibold text-slate-300">
                    Native Japanese Title
                  </label>
                  <input
                    id="sub-native"
                    type="text"
                    bind:value={nativeTitle}
                    maxlength="240"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label for="sub-qid" class="block text-xs font-semibold text-slate-300">
                      Wikidata QID
                    </label>
                    <input
                      id="sub-qid"
                      type="text"
                      bind:value={wikidataQid}
                      placeholder="Q114242345"
                      maxlength="32"
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label for="sub-mal" class="block text-xs font-semibold text-slate-300">
                      MAL ID (Optional)
                    </label>
                    <input
                      id="sub-mal"
                      type="number"
                      bind:value={malIdInput}
                      min="0"
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label for="sub-format" class="block text-xs font-semibold text-slate-300">
                      Format
                    </label>
                    <select
                      id="sub-format"
                      bind:value={format}
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="TV">TV</option>
                      <option value="MOVIE">MOVIE</option>
                      <option value="OVA">OVA</option>
                      <option value="ONA">ONA</option>
                      <option value="SPECIAL">SPECIAL</option>
                      <option value="TV_SHORT">TV_SHORT</option>
                    </select>
                  </div>
                  <div>
                    <label for="sub-status" class="block text-xs font-semibold text-slate-300">
                      Status
                    </label>
                    <select
                      id="sub-status"
                      bind:value={status}
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="FINISHED">FINISHED</option>
                      <option value="RELEASING">RELEASING</option>
                      <option value="NOT_YET_RELEASED">NOT_YET_RELEASED</option>
                      <option value="CANCELLED">CANCELLED</option>
                    </select>
                  </div>
                </div>

                <div class="grid grid-cols-3 gap-2">
                  <div>
                    <label for="sub-year" class="block text-xs font-semibold text-slate-300">
                      Year
                    </label>
                    <input
                      id="sub-year"
                      type="number"
                      bind:value={seasonYear}
                      min="1950"
                      max="2035"
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-2.5 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label for="sub-eps" class="block text-xs font-semibold text-slate-300">
                      Episodes
                    </label>
                    <input
                      id="sub-eps"
                      type="number"
                      bind:value={episodes}
                      min="0"
                      max="5000"
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-2.5 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label for="sub-dur" class="block text-xs font-semibold text-slate-300">
                      Min / Ep
                    </label>
                    <input
                      id="sub-dur"
                      type="number"
                      bind:value={duration}
                      min="0"
                      max="600"
                      class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-2.5 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label for="sub-studios" class="block text-xs font-semibold text-slate-300">
                    Animation Studios (comma-separated)
                  </label>
                  <input
                    id="sub-studios"
                    type="text"
                    bind:value={studiosText}
                    placeholder="Madhouse, MAPPA"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label for="sub-genres" class="block text-xs font-semibold text-slate-300">
                    Genres (comma-separated)
                  </label>
                  <input
                    id="sub-genres"
                    type="text"
                    bind:value={genresText}
                    placeholder="Adventure, Drama, Fantasy"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div>
                  <label for="sub-cover" class="block text-xs font-semibold text-slate-300">
                    Official Key Visual / R2 CDN URL
                  </label>
                  <input
                    id="sub-cover"
                    type="url"
                    bind:value={coverImage}
                    placeholder="https://media.enterxera.xyz/posters/..."
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label for="sub-banner" class="block text-xs font-semibold text-slate-300">
                    Wide Banner / R2 CDN URL
                  </label>
                  <input
                    id="sub-banner"
                    type="url"
                    bind:value={bannerImage}
                    placeholder="https://media.enterxera.xyz/banners/..."
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div>
                  <label for="sub-site" class="block text-xs font-semibold text-slate-300">
                    Official Studio / Anime Website
                  </label>
                  <input
                    id="sub-site"
                    type="url"
                    bind:value={officialSiteUrl}
                    placeholder="https://frieren-anime.jp/"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label for="sub-yt" class="block text-xs font-semibold text-slate-300">
                    Official YouTube Trailer ID
                  </label>
                  <input
                    id="sub-yt"
                    type="text"
                    bind:value={trailerYoutubeId}
                    placeholder="ZEkwEDGD6_k"
                    maxlength="32"
                    class="mt-1 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              <div class="mt-4">
                <label for="sub-synopsis" class="block text-xs font-semibold text-slate-300">
                  Original Editorial Synopsis * <span class="text-slate-500">({editorialSynopsis.trim().length}/4000, min 20 chars)</span>
                </label>
                <textarea
                  id="sub-synopsis"
                  bind:value={editorialSynopsis}
                  rows="4"
                  required
                  maxlength="4000"
                  placeholder="Write an original editorial summary (avoid copy-pasting third-party descriptions)..."
                  class="mt-1.5 w-full rounded-xl border border-sky-300/20 bg-[#050C1D] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                ></textarea>
              </div>

              {#if formError}
                <p class="mt-3 text-xs font-medium text-rose-300">{formError}</p>
              {/if}

              <div class="mt-5 flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="submit"
                  disabled={submitBusy}
                  class="inline-flex items-center gap-2 rounded-xl border border-sky-300/25 bg-[#0D1E42] px-5 py-2.5 text-xs font-bold tracking-wide text-[#38BDF8] uppercase hover:bg-[#163066] hover:text-white disabled:opacity-60"
                >
                  {#if submitBusy}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {/if}
                  <span>Submit for Moderation</span>
                </button>

                {#if authStore.isAdmin}
                  <button
                    type="button"
                    disabled={submitBusy}
                    onclick={(e) => void handleSubmitForm(e as unknown as SubmitEvent, true)}
                    class="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(14,165,233,0.3)] hover:brightness-110 disabled:opacity-60"
                  >
                    <ShieldCheck class="h-3.5 w-3.5" />
                    <span>{editingEntryId ? 'Save Live Entry' : 'Publish Directly'}</span>
                  </button>
                {/if}
              </div>
            </form>
          </div>

          <!-- Right: User's Submission History -->
          <aside class="lg:col-span-4">
            <div class="rounded-2xl border border-sky-300/15 bg-[#081228]/85 p-5">
              <h3 class="font-display text-base font-bold text-white">Your Submissions</h3>
              <p class="mt-0.5 text-xs text-slate-400">
                Track moderation review status for entries you submitted.
              </p>

              {#if mySubmissions.length === 0}
                <div class="mt-4 rounded-xl border border-sky-300/10 bg-[#050C1D]/70 px-4 py-6 text-center text-xs text-slate-400">
                  You have not submitted any catalog entries yet.
                </div>
              {:else}
                <ul class="mt-4 space-y-3">
                  {#each mySubmissions as sub (sub.id)}
                    <li class="rounded-xl border border-sky-300/12 bg-[#050C1D]/80 p-3.5">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="truncate text-xs font-bold text-white">{sub.title}</div>
                          <div class="mt-0.5 font-mono text-[10px] text-slate-400">
                            {sub.format} · {sub.seasonYear}
                          </div>
                        </div>
                        <span
                          class="shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase {sub.moderationStatus ===
                          'approved'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : sub.moderationStatus === 'rejected'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'}"
                        >
                          {sub.moderationStatus}
                        </span>
                      </div>
                      {#if sub.moderationNote}
                        <p class="mt-2 text-[11px] text-slate-300/80">{sub.moderationNote}</p>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          </aside>
        </div>
      {/if}

    <!-- TAB 3: ADMIN MODERATION QUEUE -->
    {:else if activeTab === 'moderate' && authStore.isAdmin}
      <div class="mt-6 space-y-4">
        {#if allSubmissions.length === 0}
          <div class="rounded-2xl border border-sky-300/15 bg-[#081228]/70 px-6 py-12 text-center text-xs text-slate-400">
            No community submissions in the moderation queue yet.
          </div>
        {:else}
          {#each allSubmissions as sub (sub.id)}
            <article class="rounded-2xl border border-sky-300/18 bg-[#081228]/90 p-5">
              <div class="flex flex-col justify-between gap-4 lg:flex-row">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase {sub.moderationStatus ===
                      'approved'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : sub.moderationStatus === 'rejected'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-amber-500/20 text-amber-300'}"
                    >
                      {sub.moderationStatus}
                    </span>
                    <span class="font-mono text-[11px] text-slate-400">
                      Submitted by {sub.submitterName}
                    </span>
                    {#if sub.wikidataQid}
                      <span class="font-mono text-[11px] text-[#38BDF8]">{sub.wikidataQid}</span>
                    {/if}
                    {#if sub.malId > 0}
                      <span class="font-mono text-[11px] text-slate-300">MAL #{sub.malId}</span>
                    {/if}
                  </div>

                  <h3 class="mt-2 font-display text-lg font-bold text-white">{sub.title}</h3>
                  <div class="mt-0.5 text-xs text-slate-400">
                    {sub.format} · {sub.seasonYear} · {sub.episodes} eps · {sub.studios.join(', ') || 'Studio TBD'}
                  </div>
                  <p class="mt-2.5 text-xs leading-relaxed text-slate-200/90">
                    {sub.editorialSynopsis}
                  </p>
                </div>

                {#if sub.moderationStatus === 'pending'}
                  <div class="flex w-full shrink-0 flex-col gap-2.5 lg:w-80">
                    <input
                      type="text"
                      bind:value={moderationNotes[sub.id]}
                      placeholder="Optional moderator note..."
                      maxlength="500"
                      class="rounded-xl border border-sky-300/20 bg-[#050C1D] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                    />
                    <div class="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={moderatingId === sub.id}
                        onclick={() => void handleModerate(sub, 'approved')}
                        class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <CheckCircle2 class="h-3.5 w-3.5" />
                        <span>Approve &amp; Publish</span>
                      </button>
                      <button
                        type="button"
                        disabled={moderatingId === sub.id}
                        onclick={() => void handleModerate(sub, 'rejected')}
                        class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        <XCircle class="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                {/if}
              </div>
            </article>
          {/each}
        {/if}
      </div>
    {/if}
  </div>

  <!-- Standalone Entry Modal (for entries without MAL ID) -->
  {#if selectedEntry}
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-[#02050E]/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={selectedEntry.title}
    >
      <div class="relative max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-sky-300/25 bg-[#081228] p-6 shadow-2xl">
        <button
          type="button"
          onclick={() => (selectedEntry = null)}
          aria-label="Close entry"
          class="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D1E42] text-white hover:bg-[#0EA5E9]"
        >
          <X class="h-4 w-4" />
        </button>

        <div class="pr-10">
          <div class="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#38BDF8]">
            <span>{selectedEntry.format}</span>
            <span>·</span>
            <span>{selectedEntry.seasonYear}</span>
            {#if selectedEntry.wikidataQid}
              <span>·</span>
              <span>{selectedEntry.wikidataQid}</span>
            {/if}
          </div>
          <h2 class="mt-1 font-display text-2xl font-bold text-white">{selectedEntry.title}</h2>
          {#if selectedEntry.nativeTitle}
            <p class="text-xs text-slate-400">{selectedEntry.nativeTitle}</p>
          {/if}
        </div>

        <p class="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-200">
          {selectedEntry.editorialSynopsis}
        </p>

        {#if selectedEntry.officialSiteUrl}
          <a
            href={selectedEntry.officialSiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:bg-[#0EA5E9]"
          >
            <span>Visit Official Website</span>
            <ExternalLink class="h-3.5 w-3.5" />
          </a>
        {/if}
      </div>
    </div>
  {/if}
</section>
