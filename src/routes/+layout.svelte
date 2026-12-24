<script lang="ts">
  import {onMount} from "svelte";
  import {initializePreferences} from "../lib/preferences";
  onMount(initializePreferences);
  import type { Snippet } from 'svelte';
  import { setRuntimeGoogleClientId } from '../lib/googleAuth';
  import { setRuntimeSnapshotConfig } from '../lib/anilistClient';
  import type { SnapshotPublicConfig } from '../lib/shared/animeSnapshot';
  import AuthModal from '../lib/components/AuthModal.svelte';
  import PwaManager from '../lib/components/PwaManager.svelte';
  import '../index.css';

  let {
    children,
    data,
  }: {
    children: Snippet;
    data?: {
      googleClientId?: string;
      adminEmail?: string;
      snapshotConfig?: SnapshotPublicConfig;
    };
  } = $props();

  $effect.pre(() => {
    if (data?.googleClientId) {
      setRuntimeGoogleClientId(data.googleClientId);
    }
    if (data?.snapshotConfig) {
      setRuntimeSnapshotConfig(data.snapshotConfig);
    }
  });
</script>

{@render children()}
<AuthModal />
<PwaManager />
