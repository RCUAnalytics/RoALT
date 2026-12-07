import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, asError, type PaneRect } from "../../api";
import { overlayOpen } from "../../ui/a11y";
import { friendly } from "../../ui/Toast";

// A WebView2 holds a few hundred MB.
const IDLE_CLOSE_MS = 5 * 60_000;
let idleClose = 0;

// Roblox's page is a native WebView2 over RoALT's own: it can't sit under dialogs and menus, so it hides.
function useOverlayOpen() {
  const [open, setOpen] = useState(overlayOpen);
  useEffect(() => {
    const check = () => setOpen(overlayOpen());
    const mo = new MutationObserver(check);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    // The toggle event doesn't bubble: caught going down.
    document.addEventListener("toggle", check, true);
    return () => {
      mo.disconnect();
      document.removeEventListener("toggle", check, true);
    };
  }, []);
  return open;
}

function useToastInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".toaster");
    if (!el) return;
    const ro = new ResizeObserver(() => setInset(el.offsetHeight ? el.offsetHeight + 24 : 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return inset;
}

export function RobloxPane({ accountId, path, n, hidden, resume, onError }: {
  accountId: number;
  path: string;
  n: number;
  hidden: boolean;
  resume: string;
  onError: (message: string | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const overlay = useOverlayOpen() || hidden;
  const inset = useToastInset();
  const last = useRef<PaneRect>({ x: 0, y: 0, width: 1, height: 1 });
  const rect = (): PaneRect => {
    const el = box.current;
    if (!el) return last.current;
    const r = el.getBoundingClientRect();
    last.current = { x: r.left, y: r.top, width: r.width, height: Math.max(1, r.height - inset) };
    return last.current;
  };
  const latest = useRef({ rect, overlay });
  latest.current = { rect, overlay };
  const mounted = useRef(true);
  const closed = useRef(false);

  const open = (to: string) => {
    clearTimeout(idleClose);
    closed.current = false;
    let live = true;
    api.browseOpen(accountId, to, latest.current.rect()).then(
      () => {
        if (!mounted.current) return void api.browseBounds(latest.current.rect(), false).catch(() => {});
        if (!live) return;
        onError(null);
        void api.browseBounds(latest.current.rect(), !latest.current.overlay).catch(() => {});
      },
      (e) => live && onError(friendly(asError(e))),
    );
    return () => {
      live = false;
    };
  };
  useEffect(() => open(path), [accountId, path, n]);

  useEffect(() => {
    if (!hidden) {
      if (closed.current) open(resume);
      return;
    }
    const id = window.setTimeout(() => {
      closed.current = true;
      void api.browseClose().catch(() => {});
    }, IDLE_CLOSE_MS);
    return () => clearTimeout(id);
  }, [hidden]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const send = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void api.browseBounds(latest.current.rect(), !latest.current.overlay).catch(() => {}));
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener("resize", send);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener("resize", send);
    };
  }, [overlay, inset]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void api.browseBounds(latest.current.rect(), false).catch(() => {});
      clearTimeout(idleClose);
      idleClose = window.setTimeout(() => void api.browseClose().catch(() => {}), IDLE_CLOSE_MS);
    };
  }, []);

  return <div ref={box} className="browse-pane" />;
}
