<script lang="ts">
  interface Props {
    size?: number;
    showWordmark?: boolean;
    variant?: 'compact' | 'showcase';
  }

  let { size = 40, showWordmark = true, variant = 'compact' }: Props = $props();

  const LOGO_SRC = '/assets/aistudio/enterxera_anime_logo_v2_1795659001765_7a258625.jpg';
</script>

{#if variant === 'showcase'}
  <div class="group inline-flex flex-col items-start select-none">
    <div
      class="relative aspect-[16/9] w-60 overflow-hidden rounded-2xl border border-sky-300/25 bg-[#0b0e15] shadow-[0_16px_42px_rgba(14,165,233,0.22)] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.02] sm:w-72"
    >
      <img
        src={LOGO_SRC}
        alt="EnterXEra Anime logo"
        loading="lazy"
        decoding="async"
        class="h-full w-full object-cover object-center"
      />
      <div
        class="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10"
        aria-hidden="true"
      ></div>
    </div>
  </div>
{:else}
  <span class="group inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0 sm:gap-3">
    <!-- Transparent 3D Carved / Chiseled E-X-E Crystalline Emblem -->
    <span
      style={`width: ${size}px; height: ${size}px;`}
      class="relative inline-flex shrink-0 items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105"
    >
      <svg
        viewBox="0 0 120 110"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="EnterXEra Anime emblem"
        class="h-full w-full overflow-visible md:drop-shadow-[0_2px_3px_rgba(2,6,23,0.95)] md:drop-shadow-[0_6px_14px_rgba(56,189,248,0.3)]"
      >
        <defs>
          <linearGradient id="exeLeftWingOuter" x1="8" y1="24" x2="36" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#6366F1" />
            <stop offset="50%" stop-color="#7C3AED" />
            <stop offset="100%" stop-color="#312E81" />
          </linearGradient>
          <linearGradient id="exeLeftWingInner" x1="16" y1="26" x2="40" y2="84" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#A855F7" />
            <stop offset="55%" stop-color="#C084FC" />
            <stop offset="100%" stop-color="#6D28D9" />
          </linearGradient>
          <linearGradient id="exeRightWingInner" x1="82" y1="26" x2="102" y2="84" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#67E8F9" />
            <stop offset="55%" stop-color="#0EA5E9" />
            <stop offset="100%" stop-color="#1D4ED8" />
          </linearGradient>
          <linearGradient id="exeRightWingOuter" x1="88" y1="24" x2="112" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#38BDF8" />
            <stop offset="50%" stop-color="#1E3A8A" />
            <stop offset="100%" stop-color="#0F172A" />
          </linearGradient>
          <linearGradient id="exeXDarkFacet" x1="32" y1="16" x2="64" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#475569" />
            <stop offset="50%" stop-color="#1E293B" />
            <stop offset="100%" stop-color="#0F172A" />
          </linearGradient>
          <linearGradient id="exeXBlueFacet" x1="48" y1="16" x2="88" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#38BDF8" />
            <stop offset="45%" stop-color="#60A5FA" />
            <stop offset="100%" stop-color="#1D4ED8" />
          </linearGradient>
          <linearGradient id="exeXIceFacet" x1="56" y1="48" x2="90" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#E0F2FE" />
            <stop offset="55%" stop-color="#67E8F9" />
            <stop offset="100%" stop-color="#0284C7" />
          </linearGradient>
          <linearGradient id="exeSlashBlade" x1="26" y1="96" x2="94" y2="8" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#A855F7" />
            <stop offset="35%" stop-color="#6366F1" />
            <stop offset="65%" stop-color="#38BDF8" />
            <stop offset="100%" stop-color="#F0F9FF" />
          </linearGradient>
        </defs>

        <!-- Left Chiseled Chevron Wings (E) -->
        <path
          d="M10 30L25 55L10 80L15 84L32 55L15 26Z"
          fill="url(#exeLeftWingOuter)"
          stroke="#1E1B4B"
          stroke-width="1"
        />
        <path
          d="M19 25L36 55L19 85L25 89L44 55L25 21Z"
          fill="url(#exeLeftWingInner)"
          stroke="#DDD6FE"
          stroke-opacity="0.45"
          stroke-width="0.9"
        />

        <!-- Right Chiseled Chevron Wings (E) -->
        <path
          d="M110 30L95 55L110 80L105 84L88 55L105 26Z"
          fill="url(#exeRightWingOuter)"
          stroke="#0F172A"
          stroke-width="1"
        />
        <path
          d="M101 25L84 55L101 85L95 89L76 55L95 21Z"
          fill="url(#exeRightWingInner)"
          stroke="#BAE6FD"
          stroke-opacity="0.5"
          stroke-width="0.9"
        />

        <!-- Center X: Top-Left to Bottom-Right Faceted Crystal Arm -->
        <path
          d="M31 18H49L63 40L48 53L31 18Z"
          fill="url(#exeXDarkFacet)"
          stroke="#94A3B8"
          stroke-opacity="0.45"
          stroke-width="0.9"
        />
        <path
          d="M31 18L48 53L41 55L27 22Z"
          fill="#0F172A"
          opacity="0.85"
        />
        <!-- Center X: Top-Right Inner Bevel -->
        <path
          d="M65 18H83L64 44L53 33L65 18Z"
          fill="url(#exeXBlueFacet)"
          stroke="#BAE6FD"
          stroke-opacity="0.55"
          stroke-width="0.9"
        />
        <!-- Center X: Bottom-Right Faceted Ice Arm -->
        <path
          d="M66 56L87 90H68L54 68L66 56Z"
          fill="url(#exeXIceFacet)"
          stroke="#E0F2FE"
          stroke-opacity="0.7"
          stroke-width="0.9"
        />
        <path
          d="M66 56L75 72L87 90L77 90L62 64Z"
          fill="#0369A1"
          opacity="0.45"
        />

        <!-- Center X: Chiseled Diagonal Crystal Slash (Bottom-Left to Sharp Top-Right Tip) -->
        <path
          d="M25 99L53 54L89 6L93 9L66 55L32 95Z"
          fill="url(#exeSlashBlade)"
          stroke="#E0F2FE"
          stroke-opacity="0.75"
          stroke-width="0.95"
        />
        <!-- Dark Carved Crevice Line separating X halves -->
        <path
          d="M28 96L87 12"
          stroke="#020617"
          stroke-width="2.1"
          stroke-linecap="round"
          opacity="0.78"
        />
        <!-- Specular Chiseled Edge Highlight -->
        <path
          d="M57 52L90 8"
          stroke="#FFFFFF"
          stroke-width="1.35"
          stroke-linecap="round"
          opacity="0.9"
        />
      </svg>
    </span>

    {#if showWordmark}
      <span class="flex flex-col leading-none drop-shadow-[0_2px_4px_rgba(2,6,23,0.95)]">
        <span class="font-display text-[17px] font-bold tracking-tight text-white sm:text-[19px]">
          <span class="bg-gradient-to-b from-white via-slate-100 to-sky-100 bg-clip-text text-transparent">Enter</span><span class="bg-gradient-to-br from-[#A855F7] via-[#38BDF8] to-[#22D3EE] bg-clip-text text-transparent">X</span><span class="bg-gradient-to-b from-white via-slate-100 to-sky-100 bg-clip-text text-transparent">Era</span>
        </span>
        <span class="mt-0.5 font-display text-[8px] font-semibold tracking-[0.32em] text-[#38BDF8] uppercase drop-shadow-[0_1px_4px_rgba(2,6,23,0.95)] sm:text-[9px] sm:tracking-[0.36em]">
          Anime
        </span>
      </span>
    {/if}
  </span>
{/if}
