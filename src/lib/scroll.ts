import type Lenis from 'lenis';

let instance: Lenis | null = null;

export function setLenis(l: Lenis | null) {
  instance = l;
}

export function scrollToTarget(target: string | number, opts?: { offset?: number; duration?: number }) {
  if (instance && !instance.isStopped) {
    instance.scrollTo(target, { offset: opts?.offset ?? 0, duration: opts?.duration ?? 1.4 });
    return;
  }
  if (typeof target === 'number') {
    window.scrollTo({ top: target, behavior: 'smooth' });
    return;
  }
  const el = document.querySelector(target);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
