<script lang="ts">
  import type { Snippet } from 'svelte';
  import { setRuntimeGoogleClientId } from '../lib/googleAuth';
  import AuthModal from '../lib/components/AuthModal.svelte';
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
<AuthModal />
