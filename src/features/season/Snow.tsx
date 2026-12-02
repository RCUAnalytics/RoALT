import type { CSSProperties } from "react";
import { useFocused } from "../../app/theme";
import { useReducedMotionFlag } from "../../ui/motion/reduced";
import { useSeasonal } from "./season";
import "./snow.css";

const FLAKES = Array.from({ length: 22 }, (_, i) => {
  const r = (n: number) => ((i + 1) * n) % 1;
  return {
    "--x": `${(r(0.618) * 100).toFixed(1)}%`,
    "--s": `${2 + Math.round(r(0.377) * 3)}px`,
    "--d": `${(16 + r(0.271) * 12).toFixed(1)}s`,
    "--delay": `${(-r(0.733) * 28).toFixed(1)}s`,
    "--sway": `${Math.round((r(0.529) - 0.5) * 40)}px`,
    "--o": (0.25 + r(0.913) * 0.35).toFixed(2),
  } as CSSProperties;
});

/** Light snow behind the whole app in season; holds still while RoALT isn't in front, never with reduced motion. */
export function SeasonSnow() {
  const seasonal = useSeasonal();
  const focused = useFocused();
  const reduced = useReducedMotionFlag();
  if (!seasonal || reduced) return null;
  return (
    <div className={`season-snow${focused ? "" : " held"}`} aria-hidden="true">
      {FLAKES.map((style, i) => (
        <i key={i} style={style} />
      ))}
    </div>
  );
}
