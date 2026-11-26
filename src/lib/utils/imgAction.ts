export interface WatchImgHandlers {
  src?: string | null;
  onLoad: () => void;
  onError?: () => void;
}

/**
 * Tracks image load/error reliably across cached images and dynamic src swaps.
 * Only triggers onError on actual DOM error events (never false-positive complete checks).
 */
export function watchImg(node: HTMLImageElement, handlers: WatchImgHandlers) {
  let current = handlers;
  let loadedForSrc: string | null = null;

  const checkCachedLoad = () => {
    const attrSrc = node.getAttribute('src') || '';
    if (!attrSrc || loadedForSrc === attrSrc) return;
    if (node.complete && node.naturalWidth > 0) {
      loadedForSrc = attrSrc;
      current.onLoad();
    }
  };

  const handleLoad = () => {
    loadedForSrc = node.getAttribute('src') || '';
    current.onLoad();
  };

  const handleError = () => {
    current.onError?.();
  };

  node.addEventListener('load', handleLoad);
  node.addEventListener('error', handleError);
  queueMicrotask(checkCachedLoad);

  return {
    update(next: WatchImgHandlers) {
      const prevSrc = current.src;
      current = next;
      if (prevSrc !== next.src) {
        loadedForSrc = null;
      }
      queueMicrotask(checkCachedLoad);
    },
    destroy() {
      node.removeEventListener('load', handleLoad);
      node.removeEventListener('error', handleError);
    },
  };
}
