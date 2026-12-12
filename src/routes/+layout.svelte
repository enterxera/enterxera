<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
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

  onMount(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let rafId = 0;
    let destroyed = false;
    let lenisInstance: { raf: (t: number) => void; destroy: () => void } | null = null;

    import('lenis').then(({ default: Lenis }) => {
      if (destroyed) return;
      const lenis = new Lenis({
        lerp: 0.085,
        smoothWheel: true,
        wheelMultiplier: 1.0,
        syncTouch: false,
      });
      lenisInstance = lenis;
      const loop = (time: number) => {
        if (destroyed) return;
        lenis.raf(time);
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    }).catch(() => {});

    return () => {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      lenisInstance?.destroy();
    };
  });
</script>

{@render children()}
<AuthModal />
<PwaManager />
