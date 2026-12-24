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
    const attrSrc = node.getAttribute('src') || '';
    if (!attrSrc) return;
    loadedForSrc = attrSrc;
    current.onLoad();
  };

  let retried='';
  const handleError = () => {
    const src=node.getAttribute('src')||'';
    if (retried!==src && /^https:\/\/image\.tmdb\.org\/t\/p\/original\//.test(src)){
      retried=src;
      node.src=src.replace('/original/','/w500/');
      return;
    }
    loadedForSrc = null;
    if(current.onError)current.onError();
    else if(node.getAttribute('src')!=='/brand/icon.svg')node.src='/brand/icon.svg';
  };

  node.addEventListener('load', handleLoad);
  node.addEventListener('error', handleError);
  queueMicrotask(checkCachedLoad);

  return {
    update(next: WatchImgHandlers) {
      const prevSrc = current.src ?? node.getAttribute('src') ?? '';
      current = next;
      const nextSrc = next.src ?? node.getAttribute('src') ?? '';
      if (prevSrc !== nextSrc) {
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

// Each keyed episode image owns its retry sequence.
export function episodeImage(node: HTMLImageElement, failed: () => void) {
  const original = node.getAttribute("src") || "";
  const handleError = () => {
    const src = node.getAttribute("src");
    if (/^https:\/\/image\.tmdb\.org\/t\/p\/(original|w\d+)\//.test(original)) {
      const alternate = original.replace(/\/t\/p\/[^/]+\//, original.includes('/w500/') ? '/t/p/w780/' : '/t/p/w500/');
      if (src === original) {
        node.src = alternate;
        return;
      }
      if (src === alternate) {
        node.src = '/api/img?url=' + encodeURIComponent(original);
        return;
      }
    }
    failed();
  };
  node.addEventListener('error', handleError);
  // A server-rendered image may have failed before hydration.
  const timer = setTimeout(() => {
    if (node.complete && node.currentSrc && !node.naturalWidth && node.getAttribute('src') === original) {
      handleError();
    }
  }, 0);
  return {
    destroy() {
      clearTimeout(timer);
      node.removeEventListener('error', handleError);
    },
  };
}
