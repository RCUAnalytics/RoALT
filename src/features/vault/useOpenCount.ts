import { useState } from "react";

// Its own module: a hook exported beside components would cost those files Fast Refresh.
export function useOpenCount(open: boolean) {
  const [seen, setSeen] = useState({ open, count: 0 });
  if (seen.open !== open) setSeen({ open, count: seen.count + (open ? 1 : 0) });
  return seen.count;
}
