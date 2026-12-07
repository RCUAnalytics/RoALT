export type HiddenKind = "accounts" | "favourites" | "groups";

const hidden: Record<HiddenKind, ReadonlySet<number>> = { accounts: new Set(), favourites: new Set(), groups: new Set() };
const subs = new Set<() => void>();
const pending = new Set<() => void>();

export const subscribeHidden = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const hiddenOf = (kind: HiddenKind) => hidden[kind];

function mark(kind: HiddenKind, ids: readonly number[], on: boolean) {
  const next = new Set(hidden[kind]);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  hidden[kind] = next;
  subs.forEach((f) => f());
}

export function hold(
  kind: HiddenKind,
  ids: readonly number[],
  commit: () => Promise<unknown>,
  show: (undo: () => void, gone: () => void) => void,
  fail: (e: unknown) => void,
) {
  let settled = false;
  const settle = () => {
    if (settled) return false;
    settled = true;
    pending.delete(gone);
    return true;
  };
  const gone = () => {
    if (settle()) void commit().catch(fail).finally(() => mark(kind, ids, false));
  };
  const undo = () => {
    if (settle()) mark(kind, ids, false);
  };
  mark(kind, ids, true);
  pending.add(gone);
  show(undo, gone);
}

export const flushAll = () => [...pending].forEach((gone) => gone());

if (typeof window !== "undefined") window.addEventListener("beforeunload", flushAll);
