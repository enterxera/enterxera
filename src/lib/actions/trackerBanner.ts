import { trackerFit } from '../shared/releaseTimeline';

export function trackerBanner(node: HTMLElement, urls: string[]) {
  const images = new Map<string, HTMLImageElement>();
  let sources = urls;
  let disposed = false;

  function render() {
    const { clientWidth: width, clientHeight: height } = node;
    if (disposed || !width || !height) return;
    let best = 0;
    let selected: HTMLImageElement | undefined;
    for (const url of sources) {
      let img = images.get(url);
      if (!img) {
        img = new Image();
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.fetchPriority = 'high';
        img.onload = img.onerror = render;
        images.set(url, img);
        img.src = url;
      }
      if (!img.complete) {
        if (!selected && sources.includes(node.firstElementChild?.getAttribute('src') ?? '')) return;
        break;
      }
      if (!img.naturalWidth || !img.naturalHeight) continue;
      const fit = trackerFit(width, height, window.devicePixelRatio, img.naturalWidth, img.naturalHeight);
      if (fit.coverage > best) {
        best = fit.coverage;
        selected = img;
        img.style.width = fit.width + 'px';
        img.style.height = fit.height + 'px';
      }
      if (best >= 0.9999) break;
    }
    if (selected && selected !== node.firstElementChild) node.replaceChildren(selected);
    if (!selected) node.replaceChildren();
  }

  const observer = new ResizeObserver(render);
  observer.observe(node);
  window.addEventListener('resize', render);
  render();
  return {
    update(next: string[]) {
      if (next.length === sources.length && next.every((url,i) => sources[i] === url)) return;
      sources = next;
      for (const [url,img] of images) {
        if (!next.includes(url)) {
          img.onload = img.onerror = null;
          images.delete(url);
        }
      }
      render();
    },
    destroy() {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('resize', render);
      for (const img of images.values()) img.onload = img.onerror = null;
    }
  };
}
