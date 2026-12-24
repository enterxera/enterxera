<script lang="ts">
  import { page } from '$app/state';
  import { CalendarDays, Compass, Home, Radio } from 'lucide-svelte';
  import BrandLogo from '../lib/components/BrandLogo.svelte';

  let statusCode = $derived(page.status || 404);
  let isNotFound = $derived(statusCode === 404);
  let headline = $derived(
    isNotFound ? 'This page is off the schedule' : 'Something interrupted this request'
  );
  let description = $derived(
    isNotFound
      ? 'The series ID, catalog route, or page you requested may have moved or does not exist.'
      : page.error?.message ||
          'An unexpected error occurred while loading this page. Try returning home or browsing the catalog.'
  );
</script>

<svelte:head>
  <title>{statusCode} — {isNotFound ? 'Page Not Found' : 'Error'} | EnterXEra Anime</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="relative min-h-screen overflow-x-clip bg-[#040814] text-slate-50">
  <div
    class="pointer-events-none fixed inset-0 z-0"
    aria-hidden="true"
    style="background: radial-gradient(58% 44% at 28% 12%, rgba(37, 99, 235, 0.22), transparent 70%), radial-gradient(48% 40% at 84% 58%, rgba(14, 165, 233, 0.16), transparent 70%);"
  ></div>

  <div class="relative z-10 mx-auto flex min-h-screen max-w-[1100px] flex-col justify-between px-4 py-8 sm:px-6 lg:px-10">
    <header class="flex items-center justify-between gap-4 border-b border-sky-300/12 pb-5">
      <a href="/" class="whitespace-nowrap shrink-0">
        <BrandLogo size={36} showWordmark={true} />
      </a>
      <a
        href="/"
        class="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#081228] px-4 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0 transition-colors hover:border-[#38BDF8] hover:text-[#38BDF8]"
      >
        <Home class="h-3.5 w-3.5" />
        <span>Back Home</span>
      </a>
    </header>

    <main class="my-auto py-12 sm:py-16">
      <div class="rounded-3xl border border-sky-300/18 bg-[#081228]/90 p-7 shadow-[0_24px_64px_rgba(3,10,28,0.68)] sm:p-12">
        <div class="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold tracking-wider text-[#38BDF8] uppercase tabular-nums">
          <span>Error {statusCode}</span>
          <span aria-hidden="true" class="text-sky-300/35">·</span>
          <span class="text-slate-400">{isNotFound ? 'Route Not Found' : 'Request Failed'}</span>
        </div>

        <h1 class="mt-4 max-w-2xl font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-5xl">
          {headline}
        </h1>

        <p class="mt-4 max-w-[62ch] text-sm leading-relaxed text-slate-300/85 sm:text-base">
          {description}
        </p>

        <div class="mt-8 flex flex-wrap items-center gap-3">
          <a
            href="/"
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-xs font-bold tracking-wide text-white uppercase whitespace-nowrap shrink-0 shadow-[0_10px_28px_rgba(14,165,233,0.32)] transition-transform hover:brightness-110"
          >
            <Home class="h-4 w-4" />
            <span>Return to Home</span>
          </a>

          <a
            href="/browse"
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2.5 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:border-[#38BDF8] hover:text-white"
          >
            <Compass class="h-4 w-4 text-[#38BDF8]" />
            <span>Browse Catalog</span>
          </a>

          <a
            href="/releases"
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2.5 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:border-[#38BDF8] hover:text-white"
          >
            <Radio class="h-4 w-4 text-[#38BDF8]" />
            <span>Latest Releases</span>
          </a>

          <a
            href="/calendar"
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-sky-300/20 bg-[#050D20] px-4 py-2.5 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:border-[#38BDF8] hover:text-white"
          >
            <CalendarDays class="h-4 w-4 text-[#38BDF8]" />
            <span>Airing Calendar</span>
          </a>
        </div>
      </div>
    </main>

    <footer class="flex flex-wrap items-center justify-between gap-3 border-t border-sky-300/12 pt-5 text-xs text-slate-400">
      <span>© 2026 EnterXEra Anime</span>
      <div class="flex flex-wrap items-center gap-4">
        <a href="/about" class="transition-colors hover:text-[#38BDF8]">About</a>
        <a href="/privacy" class="transition-colors hover:text-[#38BDF8]">Privacy</a>
        <a href="/contact" class="transition-colors hover:text-[#38BDF8]">Contact</a>
      </div>
    </footer>
  </div>
</div>
