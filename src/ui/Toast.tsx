import { playSound, type Sound } from "./sounds";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { AnimatePresence, motion } from "motion/react";
import { asError, type ErrorPayload } from "../api";
import { Button, IconButton } from "./Button";
import { isRtl, t, type Key } from "../i18n";
import { SPRING, TWEEN, useReducedMotionFlag } from "./motion";
import { signal } from "./signal";

type Tone = "ok" | "error";
type Item = { id: number; text: string; tone: Tone; action?: { label: string; run: () => void }; onGone?: () => void };

let items: Item[] = [];
let nextId = 0;
const { subscribe, notify } = signal();
const publish = (next: Item[]) => {
  items = next;
  notify();
};

function dismiss(id: number, gone = true) {
  timers.delete(id);
  const item = items.find((t) => t.id === id);
  publish(items.filter((t) => t.id !== id));
  if (gone) item?.onGone?.();
}

function push(item: Omit<Item, "id">, ms: number | null, sound?: Sound) {
  playSound(sound ?? (item.tone === "error" ? "error" : "success"));
  const id = ++nextId;
  const out = items.slice(0, -3);
  publish([...items.slice(-3), { ...item, id }]);
  out.forEach((o) => o.onGone?.());
  if (ms !== null) later(id, ms);
}

export function toast(text: string, tone: Tone = "ok", sticky = false, sound?: Sound) {
  push({ text, tone }, sticky ? null : tone === "error" ? 7000 : 4000, sound);
}

export function toastUndo(text: string, onUndo: () => void, onGone: () => void) {
  push({ text, tone: "ok", action: { label: t("common.undo"), run: onUndo }, onGone }, 8000);
}

const timers = new Map<number, number>();
function later(id: number, ms: number) {
  timers.set(id, window.setTimeout(() => dismiss(id), ms));
}
function hold(id: number) {
  clearTimeout(timers.get(id));
}
function resume(id: number) {
  if (timers.has(id)) later(id, 3000);
}

const FRIENDLY: Record<string, Key> = {
  locked: "ui.error.locked",
  wrongPassword: "ui.error.wrongPassword",
  network: "ui.error.network",
  notFound: "ui.error.notFound",
  crypto: "ui.error.crypto",
  storage: "ui.error.storage",
  roblox: "ui.error.roblox",
  internal: "ui.error.internal",
};

export function friendly(e: ErrorPayload): string {
  if (e.kind === "roblox" && e.code === "forbidden") return t("ui.error.forbidden");
  const k = FRIENDLY[e.kind];
  return k ? t(k) : e.message || t("ui.error.generic");
}

export const copyText = (text: string, done: string) => writeText(text).then(() => toast(done), toastError);

export function toastError(e: unknown) {
  const err = asError(e);
  if (err.kind !== "cancelled") toast(friendly(err), "error");
}

export function LoadFailed({ title, error, busy, onRetry }: { title?: string; error: unknown; busy?: boolean; onRetry: () => void }) {
  return (
    <div className="flex-1 grid place-items-center p-8">
      <div role="alert" className="notice max-w-md" data-tone="attention">
        <div className="flex-[1_1_240px] min-w-0 flex flex-col gap-1">
          {title && <h1 className="section-title">{title}</h1>}
          <p className="alert">{friendly(asError(error))}</p>
        </div>
        <Button size="md" icon="refresh" busy={busy} onClick={onRetry}>{t("common.tryAgain")}</Button>
      </div>
    </div>
  );
}

// A modal makes everything outside it inert: the toasts move into the top one.
function useTopModal() {
  const [top, setTop] = useState<HTMLDialogElement | null>(null);
  useEffect(() => {
    let stack = [...document.querySelectorAll<HTMLDialogElement>("dialog:modal")];
    setTop(stack.at(-1) ?? null);
    const mo = new MutationObserver((records) => {
      for (const { type, target } of records) {
        if (type !== "attributes" || !(target instanceof HTMLDialogElement)) continue;
        stack = stack.filter((d) => d !== target);
        if (target.matches(":modal")) stack.push(target);
      }
      stack = stack.filter((d) => d.isConnected && d.matches(":modal"));
      setTop(stack.at(-1) ?? null);
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => mo.disconnect();
  }, []);
  return top;
}

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items);
  const reduced = useReducedMotionFlag();
  const away = (isRtl() ? -1 : 1) * 16;
  const top = useTopModal();
  // One container moved by hand, not portalled anew into each modal: React never sees its parent change.
  const [box] = useState(() => {
    const el = document.createElement("div");
    el.popover = "manual";
    el.dataset.passive = "";
    el.dataset.tauriDragRegion = "false";
    el.className = "toaster flex flex-col items-end gap-2 pointer-events-none";
    return el;
  });
  useEffect(() => () => box.remove(), [box]);
  const newest = list.at(-1)?.id;
  // A move out of the document hides a popover: shown again after each move, which also raises it to the top.
  useLayoutEffect(() => {
    const host = top ?? document.body;
    if (box.parentNode !== host) host.append(box);
    if (box.matches(":popover-open")) box.hidePopover();
    box.showPopover();
  }, [box, top, newest]);
  // Each toast is its own live region: one around them would be read twice.
  return createPortal(
    <AnimatePresence initial={false}>
      {list.map((item) => (
        <motion.div
          key={item.id}
          layout={reduced ? false : "position"}
          role={item.tone === "error" ? "alert" : "status"}
          className={`toast ${item.tone === "error" ? "toast-error" : ""}`}
          initial={{ opacity: 0, y: reduced ? 0 : 28, scaleX: reduced ? 1 : 0.7, scaleY: reduced ? 1 : 0.85 }}
          animate={{ opacity: 1, y: 0, scaleX: 1, scaleY: 1, transition: { ...SPRING.snappy, bounce: 0.45, visualDuration: 0.42, opacity: TWEEN.fade } }}
          exit={{ opacity: 0, x: reduced ? 0 : away, scale: reduced ? 1 : 0.6, transition: TWEEN.exit }}
          onPointerEnter={() => hold(item.id)}
          onPointerLeave={() => resume(item.id)}
          onFocus={() => hold(item.id)}
          onBlur={() => resume(item.id)}
        >
          <span aria-hidden="true" className="toast-mark" />
          <span className="flex-1 min-w-0 break-words">{item.text}</span>
          {item.action && (
            <Button
              size="sm"
              onClick={() => {
                item.action?.run();
                dismiss(item.id, false);
              }}
            >
              {item.action.label}
            </Button>
          )}
          <IconButton icon="x" size="sm" label={t("common.dismiss")} onClick={() => dismiss(item.id)} />
        </motion.div>
      ))}
    </AnimatePresence>,
    box,
  );
}
