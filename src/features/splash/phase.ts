import { useSyncExternalStore } from "react";
import { signal } from "../../ui/signal";

export type SplashPhase = "play" | "out" | "gone";
let phase: SplashPhase = "gone";
const { subscribe, notify } = signal();

export function setSplashPhase(next: SplashPhase) {
  if (next === phase) return;
  phase = next;
  notify();
}

export const useSplashPhase = () => useSyncExternalStore(subscribe, () => phase);

let resolveAppReady!: () => void;
export const appReady = new Promise<void>((resolve) => (resolveAppReady = resolve));

export const setAppReady = () => resolveAppReady();
