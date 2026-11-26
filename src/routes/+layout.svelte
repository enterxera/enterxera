<script lang="ts">
  import type { Snippet } from 'svelte';
  import { setRuntimeGoogleClientId } from '../lib/googleAuth';
  import '../index.css';

  let {
    children,
    data,
  }: {
    children: Snippet;
    data?: { googleClientId?: string; adminEmail?: string };
  } = $props();

  $effect.pre(() => {
    if (data?.googleClientId) {
      setRuntimeGoogleClientId(data.googleClientId);
    }
  });
</script>

{@render children()}
