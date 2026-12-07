import { useId, useLayoutEffect, useState, type KeyboardEvent } from "react";

export function useListbox(count: number, onPick: (i: number) => void) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const at = Math.min(active, count - 1);
  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = at >= 0 ? optionId(at) : undefined;
  useLayoutEffect(() => {
    const el = activeId ? document.getElementById(activeId) : null;
    const box = el?.parentElement;
    if (!el || !box) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
  }, [activeId]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count) {
      e.preventDefault();
      const by = e.key === "ArrowDown" ? 1 : -1;
      setActive((x) => (Math.min(x, count - 1) + by + count) % count);
    } else if (e.key === "Enter" && at >= 0) {
      e.preventDefault();
      onPick(at);
    }
  };
  const option = (i: number) => ({
    id: optionId(i),
    role: "option" as const,
    "aria-selected": i === at,
    "data-active": i === at || undefined,
    onPointerMove: () => i !== at && setActive(i),
    onClick: () => onPick(i),
  });
  return { listId, activeId, onKeyDown, option, reset: () => setActive(0) };
}
