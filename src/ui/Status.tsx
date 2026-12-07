import type { ReactNode } from "react";

export type Tone = "ok" | "info" | "attention" | "warn" | "err" | "neutral";
export type Shape = "dot" | "ring" | "diamond" | "triangle" | "square" | "dash";

export const TONE_COLOR: Record<Tone, string> = {
  ok: "var(--ok)",
  info: "var(--info)",
  attention: "var(--attention)",
  warn: "var(--warn)",
  err: "var(--err)",
  neutral: "var(--fg-3)",
};
export const TONE_SHAPE: Record<Tone, Shape> = { ok: "dot", info: "ring", attention: "diamond", warn: "triangle", err: "square", neutral: "dash" };

export function StatusPill({ tone, shape, label, detail, pulse, className = "" }: {
  tone: Tone;
  shape?: Shape;
  label: ReactNode;
  detail?: ReactNode;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span className={`status-pill ${className}`} style={{ color: TONE_COLOR[tone] }}>
      <span aria-hidden="true" className={`status-mark ${pulse ? "pulse" : ""}`} data-shape={shape ?? TONE_SHAPE[tone]} />
      <span className="text-fg">{label}</span>
      {detail && <span className="text-fg-3 font-normal truncate">{detail}</span>}
    </span>
  );
}

export function StatusDot({ tone, label, pulse }: { tone: Tone; label: string; pulse?: boolean }) {
  return (
    <span className="inline-grid place-items-center" style={{ color: TONE_COLOR[tone] }} title={label}>
      <span aria-hidden="true" className={`status-mark ${pulse ? "pulse" : ""}`} data-shape={TONE_SHAPE[tone]} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
