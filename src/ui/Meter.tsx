import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { t } from "../i18n";
import { Num } from "./motion/Num";
import { SPRING } from "./motion/tokens";
import { TONE_COLOR, type Tone } from "./Status";

const HALF_DEVICE_PX = 0.5;
const widths = new WeakMap<Element, number>();
let sizes: ResizeObserver | undefined;

function trackWidth(el: Element) {
  sizes ??= new ResizeObserver((entries) => {
    for (const e of entries) widths.set(e.target, e.contentRect.width);
  });
  sizes.observe(el);
  return () => {
    sizes?.unobserve(el);
    widths.delete(el);
  };
}

function movesAPixel(el: Element, from: number, to: number) {
  const width = widths.get(el);
  return !width || to === 0 || to === 100 || (Math.abs(to - from) / 100) * width * devicePixelRatio >= HALF_DEVICE_PX;
}

export function Meter({ value, max = 100, label, tone, className = "" }: { value: number | null; max?: number; label: string; tone?: Tone | "accent"; className?: string }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const fill = useRef<HTMLSpanElement>(null);
  const [initialPct] = useState(pct);
  const applied = useRef(pct);
  useEffect(() => (fill.current ? trackWidth(fill.current) : undefined), []);
  useLayoutEffect(() => {
    const el = fill.current;
    if (!el || pct === applied.current || !movesAPixel(el, applied.current, pct)) return;
    applied.current = pct;
    el.style.setProperty("--pct", `${pct}%`);
  }, [pct]);
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value ?? undefined}
      className={`meter ${className}`}
    >
      <span ref={fill} className="meter-fill" style={{ "--pct": `${initialPct}%`, background: tone && tone !== "accent" ? TONE_COLOR[tone] : undefined } as CSSProperties} />
    </span>
  );
}

export function Dial({ value, label, text, tone = "neutral", size = 64, stroke = 4 }: {
  value: number | null;
  label: string;
  text?: (n: number) => string;
  tone?: Tone | "accent";
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  const color = tone === "accent" ? "var(--accent-text)" : TONE_COLOR[tone];
  return (
    <span className="dial" style={{ width: size, height: size }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="dial-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <motion.circle
          className="dial-value"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          style={{ color }}
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - pct / 100), opacity: value === null ? 0 : 1 }}
          transition={SPRING.size}
        />
      </svg>
      <Num value={value} format={text ?? ((n) => t("settings.percent", { n: Math.round(n) }))} className="relative text-[13px] font-semibold" />
    </span>
  );
}
