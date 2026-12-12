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
    if (window.matchMedia('(pointer: coarse)').matches) return;

    let targetY = window.scrollY;
    let currentY = window.scrollY;
    let rafId = 0;
    let running = false;

    const maxScroll = () =>
      Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const tick = () => {
      const diff = targetY - currentY;
      if (Math.abs(diff) < 0.4) {
        currentY = targetY;
        window.scrollTo(0, currentY);
        running = false;
        return;
      }
      currentY += diff * 0.11;
      window.scrollTo(0, currentY);
      rafId = requestAnimationFrame(tick);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('iframe, textarea, select, [data-native-scroll]')) return;
      e.preventDefault();
      if (!running) {
        currentY = window.scrollY;
        targetY = currentY;
      }
      const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      targetY = Math.max(0, Math.min(maxScroll(), targetY + delta));
      if (!running) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    const onNativeScroll = () => {
      if (!running) {
        currentY = window.scrollY;
        targetY = currentY;
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('scroll', onNativeScroll, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', onNativeScroll);
    };
  });
</script>

{@render children()}
<AuthModal />
<PwaManager />
