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

// Keep retries local to the keyed image, including URLs from older snapshots.
function episodeRetries(original: string): string[] {
  const proxy = '/api/img?url=';
  if (original.startsWith(proxy)) {
    const direct = new URLSearchParams(original.slice(original.indexOf('?'))).get('url');
    return direct && /^https:\/\/(artworks\.thetvdb\.com|image\.tmdb\.org|images\.metahub\.space|img\.animeschedule\.net)\//i.test(direct)
      ? [direct] : [];
  }
  if (/^https:\/\/image\.tmdb\.org\/t\/p\/(original|w\d+)\//.test(original)) {
    const full = original.replace(/\/t\/p\/[^/]+\//, '/t/p/original/');
    const small = full.replace('/t/p/original/', '/t/p/w300/');
    return [full, proxy + encodeURIComponent(full), small, proxy + encodeURIComponent(small)].filter(url => url !== original);
  }
  return /^https:\/\/(artworks\.thetvdb\.com|s4\.anilist\.co|cdn\.myanimelist\.net|images\.metahub\.space|img\.animeschedule\.net)\//i.test(original)
    ? [proxy + encodeURIComponent(original)] : [];
}

export function episodeImage(node: HTMLImageElement, failed: () => void) {
  let finished = false;
  const attempts = episodeRetries(node.getAttribute('src') || '');
  const handleError = () => {
    if (finished) return;
    const next = attempts.shift();
    if (next) {
      node.src = next;
      return;
    }
    finished = true;
    failed();
  };
  node.addEventListener('error', handleError);
  // Hydration can miss an error. Cancel this check on the first real event.
  const timer = setTimeout(() => {
    if (node.complete && node.getAttribute('src') && !node.naturalWidth) handleError();
  }, 0);
  const cancelCheck = () => clearTimeout(timer);
  node.addEventListener('error', cancelCheck, { once: true });
  return {
    destroy() {
      cancelCheck();
      node.removeEventListener('error', cancelCheck);
      node.removeEventListener('error', handleError);
    },
  };
}
