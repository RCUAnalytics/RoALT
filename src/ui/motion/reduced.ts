import { useSyncExternalStore } from "react";
import { signal } from "../signal";
import { readStored, writeStored } from "../stored";

type MotionPreference = "on" | "reduced" | "off";
const KEY = "roalt.motion";

const { subscribe, notify } = signal();
let installed = false;
let pref: MotionPreference = "on";
let apply = () => {};

function read(stored: string | null): MotionPreference {
  return stored === "reduced" || stored === "off" ? stored : "on";
}

export function installReducedMotion() {
  if (installed) return;
  installed = true;
  const forced = import.meta.env.DEV && new URLSearchParams(location.search).get("rm") === "1";
  pref = read(readStored(KEY));
  apply = () => {
    const root = document.documentElement;
    root.toggleAttribute("data-rm", forced || pref !== "on");
    root.toggleAttribute("data-motion-off", pref === "off");
    notify();
  };
  apply();
}

export const prefersReducedMotion = () => document.documentElement.hasAttribute("data-rm");

const motionOff = () => document.documentElement.hasAttribute("data-motion-off");

export const motionPreference = () => pref;

export function setMotionPreference(next: MotionPreference) {
  pref = next;
  writeStored(KEY, next === "on" ? null : next);
  apply();
}

export function useReducedMotionFlag() {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}

export function useMotionOff() {
  return useSyncExternalStore(subscribe, motionOff, () => false);
}

export function useMotionPreference() {
  return useSyncExternalStore(subscribe, () => pref, () => "on" as MotionPreference);
}
