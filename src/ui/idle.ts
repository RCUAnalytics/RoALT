export function whenIdle(run: () => void, timeout?: number, fallbackMs = timeout ?? 1000) {
  // The website demo also runs in Safari, which has no requestIdleCallback before 18.4.
  if (!("requestIdleCallback" in window)) {
    const timer = setTimeout(run, fallbackMs);
    return () => clearTimeout(timer);
  }
  const idle = requestIdleCallback(run, { timeout });
  return () => cancelIdleCallback(idle);
}
