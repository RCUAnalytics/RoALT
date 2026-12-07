import { useEffect, useRef } from "react";
import { cancelFrame, cubicBezier, frame } from "motion/react";
import { useReducedMotionFlag } from "./reduced";
import { TWEEN } from "./tokens";

const ease = cubicBezier(...TWEEN.number.ease);
const DURATION_MS = TWEEN.number.duration * 1000;
const STEP_MS = 4;

type Tween = { from: number; to: number; start: number };

const valueAt = (tw: Tween, ms: number) => (ms >= DURATION_MS ? tw.to : tw.from + (tw.to - tw.from) * ease(Math.max(0, ms) / DURATION_MS));

function writeText(el: HTMLElement | null, shown: { current: string }, text: string) {
  if (!el || text === shown.current) return;
  shown.current = text;
  const node = el.firstChild;
  if (node instanceof Text && !node.nextSibling) node.data = text;
  else el.textContent = text;
}

export function Num({ value, format = (n) => String(Math.round(n)), empty = "—", className }: {
  value: number | null | undefined;
  format?: (n: number) => string;
  empty?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const settled = useRef<number | null>(value ?? null);
  const tween = useRef<Tween | null>(null);
  const fmt = useRef(format);
  fmt.current = format;
  const reduced = useReducedMotionFlag();
  const initialText = useRef(value == null ? empty : format(value));
  const shown = useRef(initialText.current);

  useEffect(() => {
    const running = tween.current;
    const was = running ? valueAt(running, performance.now() - running.start) : settled.current;
    tween.current = null;
    settled.current = value ?? null;
    if (value == null) {
      writeText(ref.current, shown, empty);
      return;
    }
    const final = fmt.current(value);
    if (was === null || reduced || fmt.current(was) === final) {
      writeText(ref.current, shown, final);
      return;
    }
    const tw: Tween = { from: was, to: value, start: performance.now() };
    tween.current = tw;
    let timer = 0;
    let searched = 0;
    const step = () => {
      const ms = performance.now() - tw.start;
      writeText(ref.current, shown, fmt.current(valueAt(tw, ms)));
      if (shown.current === final || ms >= DURATION_MS) {
        writeText(ref.current, shown, final);
        if (tween.current === tw) tween.current = null;
        return;
      }
      searched = Math.max(searched, ms) + STEP_MS;
      while (searched < DURATION_MS && fmt.current(valueAt(tw, searched)) === shown.current) searched += STEP_MS;
      timer = window.setTimeout(inNextFrame, Math.min(searched, DURATION_MS) - (performance.now() - tw.start));
    };
    const inNextFrame = () => frame.render(step);
    step();
    return () => {
      clearTimeout(timer);
      cancelFrame(step);
    };
  }, [value, reduced, empty]);

  return (
    <span ref={ref} className={className} style={{ fontVariantNumeric: "tabular-nums" }}>
      {initialText.current}
    </span>
  );
}
