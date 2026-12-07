import { useLayoutEffect, type RefObject } from "react";
import { cancelFrame, frame } from "motion/react";
import { prefersReducedMotion } from "./reduced";
import { stepEdges, type Edge } from "./spring";

type Follower = { kick: () => void; stop: () => void };

export type Box = { l: number; r: number; t: number; b: number };

type Read = (now: number) => (() => void) | void;

const due = new Set<Read>();
let ticking = false;
const fontsReady = document.fonts?.ready;

function isolated<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (e) {
    queueMicrotask(() => {
      throw e;
    });
  }
}

function tick({ timestamp }: { timestamp: number }) {
  ticking = false;
  const batch = [...due];
  due.clear();
  const writes = batch.map((read) => isolated(() => read(timestamp)));
  frame.render(() => {
    for (const write of writes) if (write) isolated(write);
  });
}

function schedule(read: Read) {
  due.add(read);
  if (ticking) return;
  ticking = true;
  frame.read(tick);
}

function unschedule(read: Read) {
  due.delete(read);
  if (due.size || !ticking) return;
  cancelFrame(tick);
  ticking = false;
}

function follow(container: HTMLElement, el: HTMLElement, target: () => HTMLElement | null, onFrame?: (box: Box | null) => void): Follower {
  let l: Edge | null = null;
  let r: Edge | null = null;
  let dir = 1;
  let lastCenter: number | null = null;
  let queued = false;
  let last = 0;
  let stopped = false;

  let dragged = false;

  const measure = (): Box | null => {
    const t = target();
    if (!t || !t.isConnected || !t.offsetWidth) return null;
    dragged = !!t.closest(".tile-drag");
    let x = 0;
    let y = 0;
    let n: HTMLElement | null = t;
    while (n && n !== container && !dragged) {
      x += n.offsetLeft;
      y += n.offsetTop;
      n = n.offsetParent as HTMLElement | null;
    }
    if (n !== container) {
      const c = container.getBoundingClientRect();
      const b = t.getBoundingClientRect();
      const s = container.offsetWidth ? c.width / container.offsetWidth : 1;
      return { l: (b.left - c.left) / s + container.scrollLeft, r: (b.right - c.left) / s + container.scrollLeft, t: (b.top - c.top) / s, b: (b.bottom - c.top) / s };
    }
    return { l: x, r: x + t.offsetWidth, t: y, b: y + t.offsetHeight };
  };

  const place = (box: Box, squash: number) => {
    const lo = Math.min(box.l, 0);
    const hi = Math.max(box.r, container.scrollWidth);
    const x0 = Math.max(lo, Math.min(l!.x, hi));
    const x1 = Math.max(x0, Math.min(r!.x, hi));
    return () => {
      el.style.opacity = "1";
      el.style.transform = `translate(${x0}px, ${box.t}px) scaleY(${squash.toFixed(3)})`;
      el.style.width = `${x1 - x0}px`;
      el.style.height = `${box.b - box.t}px`;
      onFrame?.({ l: x0, r: x1, t: box.t, b: box.b });
    };
  };

  const hide = () => {
    el.style.opacity = "0";
    l = r = null;
    lastCenter = null;
    onFrame?.(null);
  };

  let watched: HTMLElement | null = null;
  const watch = () => {
    const t = target();
    if (t === watched) return;
    if (watched) ro.unobserve(watched);
    watched = t;
    if (t) ro.observe(t);
  };

  const step: Read = (now) => {
    queued = false;
    if (stopped) return;
    watch();
    const box = measure();
    if (!box) return hide;
    const center = (box.l + box.r) / 2;
    if (lastCenter !== null && Math.abs(center - lastCenter) > 1) dir = Math.sign(center - lastCenter);
    lastCenter = center;
    if (!l || !r || prefersReducedMotion()) {
      l = { x: box.l, v: 0 };
      r = { x: box.r, v: 0 };
      return place(box, 1);
    }
    const elapsed = (now - (last || now - 16)) / 1000;
    last = now;
    const resting = stepEdges(l, r, box.l, box.r, dir, elapsed);
    const speed = Math.max(Math.abs(l.v), Math.abs(r.v));
    const write = place(box, 1 - Math.min(0.14, speed / 9000));
    // While dragged, every frame: the tile moves by transform, which no observer reports.
    if (resting && !dragged) last = 0;
    else kick();
    return write;
  };

  const kick = () => {
    if (stopped || queued) return;
    queued = true;
    schedule(step);
  };

  const ro = new ResizeObserver(kick);
  ro.observe(container);
  const mo = new MutationObserver(kick);
  mo.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "aria-pressed", "aria-selected", "aria-checked", "class"] });
  container.addEventListener("scroll", kick, { passive: true });
  document.fonts?.addEventListener("loadingdone", kick);
  void fontsReady?.then(kick);
  kick();

  return {
    kick,
    stop: () => {
      stopped = true;
      unschedule(step);
      ro.disconnect();
      mo.disconnect();
      container.removeEventListener("scroll", kick);
      document.fonts?.removeEventListener("loadingdone", kick);
    },
  };
}

export function useLiquid(container: RefObject<HTMLElement | null> | { readonly current: HTMLElement | null } | null, el: RefObject<HTMLElement | null>, selector: string, onFrame?: (box: Box | null) => void, remount?: unknown) {
  useLayoutEffect(() => {
    const e = el.current;
    const c = container ? container.current : (e?.parentElement ?? null);
    if (!c || !e) return;
    return follow(c, e, () => c.querySelector<HTMLElement>(selector), onFrame).stop;
  }, [container, el, selector, remount]);
}
