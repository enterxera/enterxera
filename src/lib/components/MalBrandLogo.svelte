<script lang="ts">
  interface Props {
    variant?: 'badge' | 'full';
    size?: 'xs' | 'sm' | 'md';
    class?: string;
  }

  let { variant = 'full', size = 'sm', class: className = '' }: Props = $props();

  const iconSizeClass = $derived(
    size === 'xs'
      ? 'h-4 w-4'
      : size === 'md'
        ? 'h-7 w-7'
        : 'h-5 w-5'
  );

  const wordmarkSizeClass = $derived(
    size === 'xs'
      ? 'text-xs'
      : size === 'md'
        ? 'text-base'
        : 'text-sm'
  );
</script>

<span class="inline-flex shrink-0 items-center gap-2 {className}">
  <!-- Official MyAnimeList (#2E51A2) Monogram Mark -->
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    class="shrink-0 rounded-[5px] shadow-[0_2px_10px_rgba(46,81,162,0.45)] {iconSizeClass}"
  >
    <rect width="36" height="36" rx="7" fill="#2E51A2" />
    <rect
      x="0.75"
      y="0.75"
      width="34.5"
      height="34.5"
      rx="6.25"
      stroke="rgba(255,255,255,0.22)"
      stroke-width="1.5"
    />
    <!-- M -->
    <path
      d="M4 24.5V11.5H6.85L9.1 18.7L11.35 11.5H14.2V24.5H11.95V16.1L9.9 22.3H8.3L6.25 16.1V24.5H4Z"
      fill="#FFFFFF"
    />
    <!-- A -->
    <path
      d="M15.2 24.5L18.5 11.5H21.3L24.6 24.5H22.1L21.5 21.85H18.3L17.7 24.5H15.2ZM18.8 19.65H21L19.9 14.55L18.8 19.65Z"
      fill="#FFFFFF"
    />
    <!-- L -->
    <path
      d="M25.6 24.5V11.5H28.1V22.2H32V24.5H25.6Z"
      fill="#FFFFFF"
    />
  </svg>

  {#if variant === 'full'}
    <span class="font-display font-bold tracking-tight text-white {wordmarkSizeClass}">
      My<span class="text-[#7AA3FF]">Anime</span>List
    </span>
  {/if}
</span>
