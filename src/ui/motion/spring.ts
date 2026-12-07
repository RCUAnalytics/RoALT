export type Edge = { x: number; v: number };

const LEAD = { k: 560, zeta: 0.62 };
const TRAIL = { k: 230, zeta: 0.72 };
const REST = { dx: 0.25, v: 6 };
const STEP = 0.008;
const CATCH_UP = 0.25;

export function stepEdges(l: Edge, r: Edge, goalL: number, goalR: number, dir: number, elapsed: number): boolean {
  let left = Math.min(CATCH_UP, Math.max(0.001, elapsed));
  while (left > 0) {
    const dt = Math.min(STEP, left);
    left -= dt;
    for (const [edge, goal, leads] of [[l, goalL, dir < 0], [r, goalR, dir > 0]] as const) {
      const { k, zeta } = leads ? LEAD : TRAIL;
      const a = k * (goal - edge.x) - 2 * zeta * Math.sqrt(k) * edge.v;
      edge.v += a * dt;
      edge.x += edge.v * dt;
    }
  }
  const resting = elapsed > CATCH_UP || [[l, goalL], [r, goalR]].every(([e, g]) => Math.abs((g as number) - (e as Edge).x) < REST.dx && Math.abs((e as Edge).v) < REST.v);
  if (resting) {
    l.x = goalL;
    r.x = goalR;
    l.v = r.v = 0;
  }
  return resting;
}
