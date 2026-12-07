export function signal() {
  const subs = new Set<() => void>();
  return {
    subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)),
    notify: () => subs.forEach((f) => f()),
  };
}
