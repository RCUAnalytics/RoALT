import { signal } from "../../ui/signal";

export const QA = import.meta.env.VITE_ROALT_QA === "1";

const KEY = "roalt.onboarding";

export function seenThisRun() {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function markSeenThisRun() {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
  }
}

export function opensOnItsOwn(qa: boolean, onboarded: boolean, accounts: number, seen: boolean) {
  return qa ? !seen : !onboarded && accounts === 0;
}

const replay = signal();
export const onReplay = replay.subscribe;
export const replayOnboarding = replay.notify;
