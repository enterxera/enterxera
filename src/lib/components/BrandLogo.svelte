<script lang="ts">
  interface Props {
    size?: number;
    showWordmark?: boolean;
    variant?: 'compact' | 'showcase';
  }

  let { size = 40, showWordmark = true, variant = 'compact' }: Props = $props();

  let width = $derived(variant === 'showcase' ? 222 : showWordmark ? Math.round(size * 4.2) : size);
</script>

<img
  class="brand"
  class:showcase={variant === 'showcase'}
  src={showWordmark ? '/brand/enterxera.svg' : '/brand/icon.svg'}
  alt="EnterXEra Anime"
  {width}
  height={showWordmark ? Math.round(width * 223 / 1384) : width}
  decoding="async"
/>

<style>
  .brand{display:block;max-width:100%;height:auto;flex:none;user-select:none}
  @media(max-width:480px){.brand:not(.showcase){max-width:34vw}}
  @media(prefers-reduced-motion:no-preference){
    .brand{animation:brand-in .45s ease-out;transition:filter .25s}
    .brand:hover{filter:drop-shadow(0 0 8px #0085ff66)}
  }
  @keyframes brand-in{from{opacity:0;transform:translateY(-3px)}}
</style>
