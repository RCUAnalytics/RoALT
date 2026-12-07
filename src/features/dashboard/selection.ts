export function pick(sel: ReadonlySet<string>, order: readonly string[], id: string, anchor: string | null, range: boolean): Set<string> {
  const next = new Set(sel);
  const [from, to] = [anchor === null ? -1 : order.indexOf(anchor), order.indexOf(id)];
  if (range && from >= 0 && to >= 0) {
    for (const x of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x);
  } else if (!next.delete(id)) next.add(id);
  return next;
}

export const pruned = (sel: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> => new Set(ids.filter((id) => sel.has(id)));
