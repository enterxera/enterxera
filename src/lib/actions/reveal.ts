/** Animate once on entry, keeping content visible if observers are unavailable. */
export function reveal(node: HTMLElement) {
  if (typeof IntersectionObserver === 'undefined' || !node.animate) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches) return;

  let motion: Animation | undefined;
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    if (reduced.matches || entry.boundingClientRect.top < 0) return;
    motion = node.animate([
      { opacity: 0.45, transform: 'translateY(14px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
  }, { threshold: 0 });
  observer.observe(node);
  return {
    destroy() {
      observer.disconnect();
      motion?.cancel();
    }
  };
}
