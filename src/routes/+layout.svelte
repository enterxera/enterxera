<script lang="ts">
  import { onMount } from 'svelte';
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

  onMount(() => {
    if (typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
    if (prefersReduced || isCoarsePointer) return;

    let currentY = window.scrollY;
    let targetY = window.scrollY;
    let rafId: number | null = null;
    let isAnimating = false;

    const getMaxScroll = () =>
      Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const hasScrollableAncestor = (el: EventTarget | null, deltaY: number): boolean => {
      let node = el instanceof HTMLElement ? el : null;
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
          node.scrollHeight > node.clientHeight + 2
        ) {
          const atTop = node.scrollTop <= 0;
          const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
          if ((deltaY < 0 && !atTop) || (deltaY > 0 && !atBottom)) {
            return true;
          }
        }
        node = node.parentElement;
      }
      return false;
    };

    const tick = () => {
      const diff = targetY - currentY;
      if (Math.abs(diff) < 0.5) {
        currentY = targetY;
        window.scrollTo(0, currentY);
        isAnimating = false;
        rafId = null;
        return;
      }
      currentY += diff * 0.14;
      window.scrollTo(0, currentY);
      rafId = requestAnimationFrame(tick);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      // Let native trackpad/precision-touchpad momentum handle small smooth deltas
      if (e.deltaMode === 0 && Math.abs(e.deltaY) < 40) {
        isAnimating = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        return;
      }
      if (hasScrollableAncestor(e.target, e.deltaY)) return;

      e.preventDefault();
      const multiplier = e.deltaMode === 1 ? 36 : e.deltaMode === 2 ? window.innerHeight : 1;
      const delta = e.deltaY * multiplier * 1.15;

      if (!isAnimating) {
        currentY = window.scrollY;
        targetY = currentY;
      }
      targetY = Math.max(0, Math.min(getMaxScroll(), targetY + delta));

      if (!isAnimating) {
        isAnimating = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    const syncNativeScroll = () => {
      if (!isAnimating) {
        currentY = window.scrollY;
        targetY = window.scrollY;
      }
    };

    const stopOnManualInput = () => {
      if (isAnimating) {
        isAnimating = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        currentY = window.scrollY;
        targetY = window.scrollY;
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('scroll', syncNativeScroll, { passive: true });
    window.addEventListener('mousedown', stopOnManualInput, { passive: true });
    window.addEventListener('keydown', stopOnManualInput, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', syncNativeScroll);
      window.removeEventListener('mousedown', stopOnManualInput);
      window.removeEventListener('keydown', stopOnManualInput);
    };
  });
</script>

{@render children()}
<AuthModal />
<PwaManager />
