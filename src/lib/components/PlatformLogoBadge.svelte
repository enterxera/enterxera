<script lang="ts">
  let {
    platform,
    label = '',
    compact = false,
    iconOnly = false,
  }: {
    platform: string;
    label?: string;
    compact?: boolean;
    iconOnly?: boolean;
  } = $props();

  type PlatformKey =
    | 'crunchyroll'
    | 'netflix'
    | 'hidive'
    | 'amazon'
    | 'disney'
    | 'hulu'
    | 'bilibili'
    | 'youtube'
    | 'abema'
    | 'adn'
    | 'funimation'
    | 'apple'
    | 'generic';

  interface PlatformBrand {
    key: PlatformKey;
    display: string;
    badgeClass: string;
  }

  function resolveBrand(raw: string): PlatformBrand {
    const s = String(raw || '').trim().toLowerCase();
    if (s.includes('crunchyroll')) {
      return {
        key: 'crunchyroll',
        display: 'Crunchyroll',
        badgeClass: 'border-[#F47521]/40 bg-[#F47521]/15 text-[#FFB07C]',
      };
    }
    if (s.includes('netflix')) {
      return {
        key: 'netflix',
        display: 'Netflix',
        badgeClass: 'border-[#E50914]/45 bg-[#E50914]/15 text-[#FF8A90]',
      };
    }
    if (s.includes('hidive')) {
      return {
        key: 'hidive',
        display: 'HIDIVE',
        badgeClass: 'border-[#00BAFF]/40 bg-[#00BAFF]/15 text-[#7CE0FF]',
      };
    }
    if (s.includes('amazon') || s.includes('prime')) {
      return {
        key: 'amazon',
        display: 'Prime Video',
        badgeClass: 'border-[#00A8E1]/40 bg-[#00A8E1]/15 text-[#7DD8FF]',
      };
    }
    if (s.includes('disney')) {
      return {
        key: 'disney',
        display: 'Disney+',
        badgeClass: 'border-[#1A73E8]/45 bg-[#1A73E8]/20 text-[#93C5FD]',
      };
    }
    if (s.includes('hulu')) {
      return {
        key: 'hulu',
        display: 'Hulu',
        badgeClass: 'border-[#1CE783]/40 bg-[#1CE783]/15 text-[#6EE7B7]',
      };
    }
    if (s.includes('bilibili')) {
      return {
        key: 'bilibili',
        display: 'Bilibili',
        badgeClass: 'border-[#00A1D6]/40 bg-[#00A1D6]/15 text-[#7DD3FC]',
      };
    }
    if (s.includes('youtube') || s.includes('muse') || s.includes('ani-one') || s.includes('anione')) {
      return {
        key: 'youtube',
        display: raw.trim() || 'YouTube',
        badgeClass: 'border-[#FF0000]/40 bg-[#FF0000]/15 text-[#FCA5A5]',
      };
    }
    if (s.includes('abema')) {
      return {
        key: 'abema',
        display: 'ABEMA',
        badgeClass: 'border-[#54D62C]/35 bg-[#54D62C]/15 text-[#A7F3D0]',
      };
    }
    if (s.includes('adn')) {
      return {
        key: 'adn',
        display: 'ADN',
        badgeClass: 'border-[#0066FF]/40 bg-[#0066FF]/15 text-[#93C5FD]',
      };
    }
    if (s.includes('funimation')) {
      return {
        key: 'funimation',
        display: 'Funimation',
        badgeClass: 'border-[#5B0BB5]/45 bg-[#5B0BB5]/20 text-[#D8B4FE]',
      };
    }
    if (s.includes('apple')) {
      return {
        key: 'apple',
        display: 'Apple TV',
        badgeClass: 'border-slate-300/30 bg-white/10 text-slate-100',
      };
    }
    const clean = raw.trim();
    return {
      key: 'generic',
      display: clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Stream',
      badgeClass: 'border-sky-300/25 bg-sky-400/10 text-sky-200',
    };
  }

  let brand = $derived(resolveBrand(platform));
  let finalLabel = $derived(label || brand.display);
  let iconSize = $derived(compact ? 'h-3 w-3' : 'h-3.5 w-3.5');
</script>

{#snippet brandIcon()}
  <span class="inline-flex shrink-0 items-center justify-center" title={finalLabel}>
    {#if brand.key === 'crunchyroll'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="#F47521" />
        <path d="M16.2 12.1a4.7 4.7 0 1 1-4.7-4.7c.7 0 1.4.15 2 .43a2.1 2.1 0 1 0 2.27 2.27c.28.6.43 1.3.43 2z" fill="#fff" />
      </svg>
    {:else if brand.key === 'netflix'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="4" fill="#141414" />
        <path d="M7 4h3.2l3.8 10.6V4H17v16h-3.1L10 9.3V20H7V4z" fill="#E50914" />
      </svg>
    {:else if brand.key === 'hidive'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#00BAFF" />
        <path d="M6 7h2.4v4h3.2V7H14v10h-2.4v-4H8.4v4H6V7zm10 0h2.4v10H16V7z" fill="#061224" />
      </svg>
    {:else if brand.key === 'amazon'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#00A8E1" />
        <path d="M6.5 14.2c3.2 2.2 7.8 2.2 11 0" stroke="#fff" stroke-width="2.1" stroke-linecap="round" fill="none" />
        <path d="M15.6 13.5l2.2.5-.7 2.1" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" />
        <path d="M10 7.5l5 3-5 3v-6z" fill="#fff" />
      </svg>
    {:else if brand.key === 'disney'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#113CCF" />
        <path d="M5 13.5c3.5-4.5 10.5-5 14-.5" stroke="#60A5FA" stroke-width="1.8" stroke-linecap="round" fill="none" />
        <path d="M15.5 12v5M13 14.5h5" stroke="#fff" stroke-width="2.2" stroke-linecap="round" />
      </svg>
    {:else if brand.key === 'hulu'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#1CE783" />
        <path d="M7.5 6.5v11h2.6v-4.3c0-1 .7-1.7 1.7-1.7s1.7.7 1.7 1.7v4.3h2.6v-4.8c0-2.3-1.6-3.8-3.8-3.8-1 0-1.8.3-2.2.8V6.5H7.5z" fill="#040814" />
      </svg>
    {:else if brand.key === 'bilibili'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#00A1D6" />
        <path d="M7.5 6l2 2.5M16.5 6l-2 2.5" stroke="#fff" stroke-width="1.7" stroke-linecap="round" />
        <rect x="5" y="8.5" width="14" height="9.5" rx="2.5" fill="none" stroke="#fff" stroke-width="1.8" />
        <circle cx="9.5" cy="13.2" r="1.1" fill="#fff" />
        <circle cx="14.5" cy="13.2" r="1.1" fill="#fff" />
      </svg>
    {:else if brand.key === 'youtube'}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0000" />
        <path d="M10 9l5.5 3-5.5 3V9z" fill="#fff" />
      </svg>
    {:else}
      <svg viewBox="0 0 24 24" class={iconSize} aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#0284C7" />
        <path d="M10 8.5l6 3.5-6 3.5v-7z" fill="#fff" />
      </svg>
    {/if}
  </span>
{/snippet}

{#if iconOnly}
  {@render brandIcon()}
{:else}
  <span
    class="inline-flex items-center gap-1.5 rounded-md border font-semibold whitespace-nowrap {compact
      ? 'px-1.5 py-0.5 text-[10px]'
      : 'px-2 py-0.5 text-[11px]'} {brand.badgeClass}"
  >
    {@render brandIcon()}
    <span>{finalLabel}</span>
  </span>
{/if}
