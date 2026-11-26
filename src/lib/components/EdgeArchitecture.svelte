<script lang="ts">
  import { Check, Copy, Play, X } from 'lucide-svelte';
  import { fade, scale } from 'svelte/transition';

  interface Props {
    open: boolean;
    onClose: () => void;
  }

  let { open, onClose }: Props = $props();

  const ENDPOINTS = [
    { label: 'Home Feed (Trending & Top)', path: '/api/home' },
    { label: 'Live AniList Search', path: '/api/anime?q=frieren&sort=SCORE_DESC' },
    { label: 'Single AniList Dossier', path: '/api/anime/154587' },
    { label: 'Weekly Airing Schedule', path: '/api/schedule' },
    { label: 'Top Animation Studios', path: '/api/studios' },
  ] as const;

  const RUST_SNIPPET = `#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    Router::new()
        .get_async("/api/anime", |req, _ctx| async move {
            let url = req.url()?;
            let data = query_anilist(BROWSE_GQL, json!({ "sort": ["POPULARITY_DESC"] })).await?;
            Response::from_json(&data)
        })
        .get_async("/api/anime/:id", |_req, ctx| async move {
            let id = ctx.param("id").and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
            let data = query_anilist(DETAIL_GQL, json!({ "id": id })).await?;
            Response::from_json(&data)
        })
        .run(req, env)
        .await
}`;

  const WRANGLER_SNIPPET = `# Root Cloudflare Pages configuration (wrangler.toml)
name = "enterxera-anime"
compatibility_date = "2026-03-01"
pages_build_output_dir = "dist"

[[services]]
binding = "ANIME_API"
service = "enterxera-anime-api"

# Deploy Rust Worker: cd backend-rust && npx wrangler deploy
# Deploy Svelte Pages: npm run build && npx wrangler pages deploy dist`;

  let selectedPath = $state<string>(ENDPOINTS[0].path);
  let activeTab = $state<'live' | 'rust' | 'cloudflare'>('live');
  let responseJson = $state<string>('');
  let latencyMs = $state<number | null>(null);
  let loading = $state(false);
  let copied = $state(false);

  async function runEndpoint(path: string) {
    selectedPath = path;
    activeTab = 'live';
    loading = true;
    const t0 = performance.now();
    try {
      const res = await fetch(path);
      const data = await res.json();
      latencyMs = Math.round(performance.now() - t0);
      responseJson = JSON.stringify(data, null, 2);
    } catch (err) {
      responseJson = JSON.stringify(
        { error: err instanceof Error ? err.message : 'Request failed' },
        null,
        2
      );
      latencyMs = null;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (open && !responseJson) {
      runEndpoint(ENDPOINTS[0].path);
    }
  });

  async function copyActiveCode() {
    const content =
      activeTab === 'rust'
        ? RUST_SNIPPET
        : activeTab === 'cloudflare'
          ? WRANGLER_SNIPPET
          : responseJson;
    if (!content) return;
    await navigator.clipboard.writeText(content);
    copied = true;
    setTimeout(() => (copied = false), 1600);
  }
</script>

{#if open}
  <div
    transition:fade={{ duration: 150 }}
    class="fixed inset-0 z-50 flex items-center justify-center bg-[#02050E]/85 p-4 backdrop-blur-md"
    role="dialog"
    aria-modal="true"
    aria-label="AniList Rust Worker and Cloudflare Pages API"
  >
    <button
      type="button"
      aria-label="Close API explorer backdrop"
      onclick={onClose}
      class="absolute inset-0 h-full w-full cursor-default"
    ></button>

    <div
      transition:scale={{ duration: 200, start: 0.97 }}
      class="relative z-10 flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-sky-300/20 bg-[#081226]/90 shadow-2xl backdrop-blur-2xl"
    >
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-sky-300/15 px-6 py-4">
        <div>
          <h2 class="font-display text-lg font-bold text-white">
            AniList Live GraphQL × Rust Edge API
          </h2>
          <p class="text-xs text-slate-400">
            100% live upstream data from <span class="font-mono text-white">graphql.anilist.co</span>
          </p>
        </div>

        <div class="flex items-center gap-3">
          <div class="inline-flex items-center gap-1 rounded-xl border border-sky-300/15 bg-[#040814]/60 p-1">
            <button
              type="button"
              onclick={() => (activeTab = 'live')}
              class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {activeTab ===
              'live'
                ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                : 'text-slate-300/70 hover:text-white'}"
            >
              Live API
            </button>
            <button
              type="button"
              onclick={() => (activeTab = 'rust')}
              class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {activeTab ===
              'rust'
                ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                : 'text-slate-300/70 hover:text-white'}"
            >
              Rust (lib.rs)
            </button>
            <button
              type="button"
              onclick={() => (activeTab = 'cloudflare')}
              class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {activeTab ===
              'cloudflare'
                ? 'bg-gradient-to-r from-[#2563EB] to-[#06B6D4] text-white'
                : 'text-slate-300/70 hover:text-white'}"
            >
              wrangler.toml
            </button>
          </div>

          <button
            type="button"
            onclick={onClose}
            aria-label="Close API explorer"
            class="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D1E42] text-white transition-colors hover:bg-[#0EA5E9]"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div class="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-6 lg:grid-cols-12">
        <div class="flex flex-col gap-2 lg:col-span-4">
          {#each ENDPOINTS as ep (ep.path)}
            <button
              type="button"
              onclick={() => runEndpoint(ep.path)}
              class="flex items-center justify-between rounded-xl border p-3.5 text-left transition-colors {selectedPath ===
                ep.path && activeTab === 'live'
                ? 'border-cyan-300/45 bg-[#0D1E3D]'
                : 'border-sky-300/10 bg-[#0A1428]/55 hover:border-sky-300/30'}"
            >
              <div class="min-w-0 pr-3">
                <div class="text-xs font-bold text-white">{ep.label}</div>
                <div class="mt-1 truncate font-mono text-[11px] text-slate-400">GET {ep.path}</div>
              </div>
              <Play class="h-3.5 w-3.5 shrink-0 fill-[#38BDF8] text-[#38BDF8]" />
            </button>
          {/each}
        </div>

        <div class="flex flex-col overflow-hidden rounded-2xl border border-sky-300/15 bg-[#040814]/80 lg:col-span-8">
          <div class="flex items-center justify-between border-b border-sky-300/15 px-4 py-3 text-xs">
            <div class="flex items-center gap-3 font-mono text-slate-300">
              {#if activeTab === 'live'}
                <span>GET {selectedPath}</span>
                {#if latencyMs !== null}
                  <span class="text-[#38BDF8] tabular-nums">({latencyMs} ms)</span>
                {/if}
              {:else if activeTab === 'rust'}
                <span>backend-rust/src/lib.rs</span>
              {:else}
                <span>wrangler.toml</span>
              {/if}
            </div>

            <button
              type="button"
              onclick={copyActiveCode}
              class="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1E42] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[#0EA5E9]"
            >
              {#if copied}
                <Check class="h-3.5 w-3.5" />
                <span>Copied</span>
              {:else}
                <Copy class="h-3.5 w-3.5" />
                <span>Copy</span>
              {/if}
            </button>
          </div>

          <pre class="max-h-[360px] overflow-auto p-5 font-mono text-xs leading-relaxed text-slate-200">{#if activeTab === 'live'}{loading ? 'Fetching live AniList payload...' : responseJson}{:else if activeTab === 'rust'}{RUST_SNIPPET}{:else}{WRANGLER_SNIPPET}{/if}</pre>
        </div>
      </div>
    </div>
  </div>
{/if}
