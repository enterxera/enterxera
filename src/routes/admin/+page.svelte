<script lang="ts">
  import type { ActionData, PageData } from './$types';
  import RichSynopsis from '../../lib/components/RichSynopsis.svelte';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let descValue = $state('');
  let editorialValue = $state('');
  let showPreview = $state(false);

  $effect(() => {
    descValue = data.anime?.description || '';
    editorialValue = data.anime?.editorialSummary || '';
  });

  function insertSnippet(target: 'description' | 'editorial', snippet: string) {
    if (target === 'description') {
      descValue = descValue ? `${descValue}\n${snippet}` : snippet;
    } else {
      editorialValue = editorialValue ? `${editorialValue}\n${snippet}` : snippet;
    }
  }
</script>

<svelte:head>
  <title>Admin Panel | EnterXEra Anime</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="min-h-screen bg-[#040814] px-4 py-10 text-slate-100">
  <div class="mx-auto max-w-4xl">
    {#if !data.authenticated}
      <div class="mx-auto mt-16 max-w-md rounded-2xl border border-slate-800 bg-[#0b1224] p-8 shadow-2xl">
        <div class="mb-6 flex items-center gap-3">
          <img
            src="/assets/aistudio/enterxera_anime_logo_v2_1795659001765_7a258625.jpg"
            alt="EnterXEra"
            class="h-10 w-10 rounded-xl object-cover ring-1 ring-sky-400/30"
          />
          <div>
            <h1 class="text-xl font-bold text-white">EnterXEra Admin</h1>
            <p class="text-xs text-slate-400">Metadata Management Console</p>
          </div>
        </div>

        {#if !data.configured}
          <div class="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            Set <code>ADMIN_USERNAME</code> and <code>ADMIN_PASSWORD</code> in Cloudflare Dashboard Environment Variables to enable login.
          </div>
        {/if}

        {#if form?.loginError}
          <div class="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {form.loginError}
          </div>
        {/if}

        <form method="POST" action="?/login" class="space-y-4">
          <div>
            <label for="username" class="mb-1.5 block text-xs font-medium text-slate-300">Username</label>
            <input
              id="username"
              name="username"
              type="text"
              required
              autocomplete="username"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label for="password" class="mb-1.5 block text-xs font-medium text-slate-300">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autocomplete="current-password"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
            />
          </div>
          <button
            type="submit"
            class="w-full rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            Sign In
          </button>
        </form>
      </div>
    {:else}
      <!-- Top Bar -->
      <div class="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0b1224] px-6 py-4">
        <div class="flex items-center gap-3">
          <img
            src="/assets/aistudio/enterxera_anime_logo_v2_1795659001765_7a258625.jpg"
            alt="EnterXEra"
            class="h-10 w-10 rounded-xl object-cover"
          />
          <div>
            <h1 class="text-lg font-bold text-white">EnterXEra Metadata Admin</h1>
            <p class="text-xs text-slate-400">Signed in as <span class="text-sky-400">{data.username}</span></p>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <a href="/" class="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
            View Site
          </a>
          <form method="POST" action="?/logout">
            <button
              type="submit"
              class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              Logout
            </button>
          </form>
        </div>
      </div>

      <!-- Load Anime by MAL ID -->
      <form method="GET" action="/admin" class="mb-8 flex gap-3 rounded-2xl border border-slate-800 bg-[#0b1224] p-5">
        <input
          type="number"
          name="malId"
          value={data.malIdQuery}
          placeholder="Enter MAL ID (e.g. 52991)"
          required
          min="1"
          class="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white outline-none focus:border-sky-500"
        />
        <button
          type="submit"
          class="rounded-xl bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
        >
          Load Anime
        </button>
      </form>

      {#if form?.saveError}
        <div class="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          {form.saveError}
        </div>
      {/if}

      {#if form?.saved}
        <div class="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          ✅ {form.message}
        </div>
      {/if}

      {#if data.anime}
        <div class="rounded-2xl border border-slate-800 bg-[#0b1224] p-6">
          <div class="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
            <div>
              <h2 class="text-lg font-bold text-white">
                Editing MAL #{data.anime.malId}
                <span class="ml-2 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-300">
                  {data.anime.source}
                </span>
              </h2>
            </div>
            <div class="flex gap-2 text-xs">
              <a
                href={`/anime/${data.anime.malId}`}
                target="_blank"
                class="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                Open Page ↗
              </a>
              <a
                href={`/og/anime/${data.anime.malId}`}
                target="_blank"
                class="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                Preview OG Card ↗
              </a>
            </div>
          </div>

          <form method="POST" action="?/save" class="space-y-5">
            <input type="hidden" name="malId" value={data.anime.malId} />

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="sm:col-span-2">
                <label for="title" class="mb-1.5 block text-xs font-medium text-slate-300">Title</label>
                <input
                  id="title"
                  name="title"
                  type="text"
                  required
                  value={data.anime.title}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label for="format" class="mb-1.5 block text-xs font-medium text-slate-300">Format</label>
                <select
                  id="format"
                  name="format"
                  value={data.anime.format}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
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
                <label for="status" class="mb-1.5 block text-xs font-medium text-slate-300">Status</label>
                <select
                  id="status"
                  name="status"
                  value={data.anime.status}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                >
                  <option value="RELEASING">RELEASING</option>
                  <option value="FINISHED">FINISHED</option>
                  <option value="NOT_YET_RELEASED">NOT_YET_RELEASED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>

              <div>
                <label for="seasonYear" class="mb-1.5 block text-xs font-medium text-slate-300">Season Year</label>
                <input
                  id="seasonYear"
                  name="seasonYear"
                  type="number"
                  value={data.anime.seasonYear}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label for="episodes" class="mb-1.5 block text-xs font-medium text-slate-300">Episodes</label>
                <input
                  id="episodes"
                  name="episodes"
                  type="number"
                  value={data.anime.episodes}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label for="description" class="block text-xs font-medium text-slate-300">Synopsis (HTML, Tables, Boxes &amp; Spoilers supported)</label>
                <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button type="button" onclick={() => insertSnippet('description', '<div class="box-info"><strong>Note:</strong> Info text here</div>')} class="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-300 hover:bg-sky-500/20">+ Info Box</button>
                  <button type="button" onclick={() => insertSnippet('description', '<div class="box-warn"><strong>Warning:</strong> Important note</div>')} class="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-300 hover:bg-amber-500/20">+ Warn Box</button>
                  <button type="button" onclick={() => insertSnippet('description', '<table><thead><tr><th>Arc</th><th>Episodes</th></tr></thead><tbody><tr><td>Arc 1</td><td>1 - 12</td></tr></tbody></table>')} class="rounded-md border border-slate-600 bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700">+ Table</button>
                  <button type="button" onclick={() => insertSnippet('description', '||Hidden spoiler text||')} class="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300 hover:bg-rose-500/20">+ Spoiler</button>
                  <button type="button" onclick={() => insertSnippet('description', '<details class="spoiler-box"><summary>Spoiler: Click to reveal</summary><p>Spoiler details here...</p></details>')} class="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300 hover:bg-rose-500/20">+ Spoiler Box</button>
                  <button type="button" onclick={() => (showPreview = !showPreview)} class="rounded-md bg-sky-500/20 px-2.5 py-0.5 font-semibold text-sky-200 hover:bg-sky-500/30">{showPreview ? 'Hide Preview' : 'Live Preview'}</button>
                </div>
              </div>
              <textarea
                id="description"
                name="description"
                rows="6"
                bind:value={descValue}
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-white outline-none focus:border-sky-500"
              ></textarea>
              {#if showPreview}
                <div class="mt-3 rounded-xl border border-sky-500/25 bg-[#08132B] p-4 text-sm text-slate-200">
                  <div class="mb-2 text-[10px] font-bold tracking-wider text-sky-400 uppercase">Live Synopsis Preview</div>
                  <RichSynopsis content={descValue} />
                </div>
              {/if}
            </div>

            <div>
              <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label for="editorialSummary" class="block text-xs font-medium text-slate-300">Editorial Synopsis Summary (Optional Override — HTML &amp; Spoilers supported)</label>
                <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button type="button" onclick={() => insertSnippet('editorial', '||Hidden spoiler text||')} class="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300 hover:bg-rose-500/20">+ Spoiler</button>
                  <button type="button" onclick={() => insertSnippet('editorial', '<details class="spoiler-box"><summary>Spoiler: Click to reveal</summary><p>Spoiler details here...</p></details>')} class="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300 hover:bg-rose-500/20">+ Spoiler Box</button>
                </div>
              </div>
              <textarea
                id="editorialSummary"
                name="editorialSummary"
                rows="4"
                bind:value={editorialValue}
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-white outline-none focus:border-sky-500"
              ></textarea>
              {#if showPreview && editorialValue}
                <div class="mt-3 rounded-xl border border-sky-500/25 bg-[#08132B] p-4 text-sm text-slate-200">
                  <div class="mb-2 text-[10px] font-bold tracking-wider text-sky-400 uppercase">Live Editorial Preview</div>
                  <RichSynopsis content={editorialValue} />
                </div>
              {/if}
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div>
                <label for="studios" class="mb-1.5 block text-xs font-medium text-slate-300">Studios (comma-separated)</label>
                <input
                  id="studios"
                  name="studios"
                  type="text"
                  value={data.anime.studios}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label for="genres" class="mb-1.5 block text-xs font-medium text-slate-300">Genres (comma-separated)</label>
                <input
                  id="genres"
                  name="genres"
                  type="text"
                  value={data.anime.genres}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label for="coverImage" class="mb-1.5 block text-xs font-medium text-slate-300">Cover Image URL</label>
                <input
                  id="coverImage"
                  name="coverImage"
                  type="url"
                  value={data.anime.coverImage}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label for="bannerImage" class="mb-1.5 block text-xs font-medium text-slate-300">Banner Image URL</label>
                <input
                  id="bannerImage"
                  name="bannerImage"
                  type="url"
                  value={data.anime.bannerImage}
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
              <div class="sm:col-span-2">
                <label for="trailerId" class="mb-1.5 block text-xs font-medium text-slate-300">YouTube Trailer ID</label>
                <input
                  id="trailerId"
                  name="trailerId"
                  type="text"
                  value={data.anime.trailerId}
                  placeholder="e.g. dQw4w9WgXcQ"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div class="flex justify-end pt-2">
              <button
                type="submit"
                class="rounded-xl bg-sky-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                Save Metadata
              </button>
            </div>
          </form>
        </div>
      {/if}
    {/if}
  </div>
</div>
