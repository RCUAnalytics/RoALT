import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { useMotionOff, useReducedMotionFlag } from "./reduced";
import { SPRING } from "./tokens";

export function MotionRoot({ children }: { children: ReactNode }) {
  const reduced = useReducedMotionFlag();
  const off = useMotionOff();
  return (
    <MotionConfig reducedMotion={reduced ? "always" : "never"} skipAnimations={off} transition={SPRING.snappy}>
      {children}
    </MotionConfig>
  );
}
