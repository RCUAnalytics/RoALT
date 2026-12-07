let until = 0;

export function markViewEntering(ms = 250) {
  until = performance.now() + ms;
}

export const isViewEntering = () => performance.now() < until;
