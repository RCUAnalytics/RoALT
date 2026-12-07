import { createElement, useSyncExternalStore, type KeyboardEvent } from "react";
import { isRtl } from "../i18n";
import { signal } from "./signal";

let polite = "";
let assertive = "";
let tick = 0;
const { subscribe, notify } = signal();

export function announce(text: string, mode: "polite" | "assertive" = "polite") {
  // A zero-width suffix that flips, so the same words announced twice are read twice.
  const mark = ++tick % 2 ? "​" : "";
  if (mode === "assertive") assertive = text + mark;
  else polite = text + mark;
  notify();
}

export function Announcer() {
  const p = useSyncExternalStore(subscribe, () => polite);
  const a = useSyncExternalStore(subscribe, () => assertive);
  return createElement(
    "div",
    { className: "sr-only" },
    createElement("div", { "aria-live": "polite" }, p),
    createElement("div", { "aria-live": "assertive" }, a),
  );
}

export const FOCUSABLE = ":is(button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])):not(:disabled)";

export const overlayOpen = () => !!document.querySelector("dialog[open], [popover]:popover-open:not([data-passive])");

export function rovingKeys(e: KeyboardEvent<HTMLElement>, selector: string, orientation: "horizontal" | "vertical" = "horizontal") {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return false;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.matches(":disabled"));
  const at = items.indexOf(document.activeElement as HTMLElement);
  const fwd = orientation === "vertical" ? "ArrowDown" : isRtl() ? "ArrowLeft" : "ArrowRight";
  const back = orientation === "vertical" ? "ArrowUp" : isRtl() ? "ArrowRight" : "ArrowLeft";
  const next = e.key === fwd ? at + 1 : e.key === back ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
  if (next === null || !items.length || e.altKey) return false;
  e.preventDefault();
  items[(next + items.length) % items.length].focus();
  return true;
}
