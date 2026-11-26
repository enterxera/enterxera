export function reveal(node: HTMLElement) {
  if (typeof IntersectionObserver === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.innerWidth < 768 || window.matchMedia('(pointer: coarse)').matches) {
    return;
  }

  const rect = node.getBoundingClientRect();
  if (rect.top < window.innerHeight * 0.95) {
    return;
  }

  node.style.opacity = '0';
  node.style.transform = 'translate3d(0, 10px, 0)';
  node.style.transition =
    'opacity 240ms cubic-bezier(0.16, 1, 0.3, 1), transform 240ms cubic-bezier(0.16, 1, 0.3, 1)';

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          node.style.opacity = '1';
          node.style.transform = 'translate3d(0, 0, 0)';
          observer.unobserve(node);
        }
      }
    },
    { threshold: 0.02, rootMargin: '80px 0px 0px 0px' }
  );

  observer.observe(node);

  return {
    destroy() {
      observer.disconnect();
    },
  };
}
