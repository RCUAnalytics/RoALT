import { prefersReducedMotion } from "./reduced";

const INK = ".btn, .chip, .island-item, .island-child, .seg, .menu-item";
const LEAN = ".btn-primary, .btn-play";
const LEAN_X = 5;
const LEAN_Y = 3;

let installed = false;
let press: { x: number; y: number } | null = null;
let poured: { x: number; y: number } | null = null;

export function pourFromLastPress() {
  if (!press || press === poured) return;
  poured = press;
  const root = document.documentElement;
  root.style.setProperty("--vt-x", `${press.x}px`);
  root.style.setProperty("--vt-y", `${press.y}px`);
}

function local(el: HTMLElement, e: PointerEvent) {
  const r = el.getBoundingClientRect();
  const s = el.offsetWidth ? r.width / el.offsetWidth : 1;
  return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s, w: el.offsetWidth, h: el.offsetHeight };
}

function ink(el: HTMLElement, e: PointerEvent) {
  const p = local(el, e);
  let box = el.querySelector<HTMLElement>(":scope > .lq-ink");
  if (!box) {
    box = document.createElement("span");
    box.className = "lq-ink";
    box.setAttribute("aria-hidden", "true");
    el.append(box);
  }
  const drop = document.createElement("span");
  drop.className = "lq-ripple";
  drop.style.left = `${p.x}px`;
  drop.style.top = `${p.y}px`;
  box.append(drop);
  drop.addEventListener("animationend", () => drop.remove(), { once: true });
  setTimeout(() => drop.remove(), 900);
}

export function installReactive() {
  if (installed) return;
  installed = true;

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!(e.target instanceof Element) || e.button !== 0) return;
      press = { x: e.clientX, y: e.clientY };
      if (prefersReducedMotion()) return;
      const chip = e.target.closest<HTMLElement>(".chip");
      if (chip) {
        const p = local(chip, e);
        chip.style.setProperty("--px", `${p.x}px`);
        chip.style.setProperty("--py", `${p.y}px`);
      }
      const hit = e.target.closest<HTMLElement>(INK);
      if (hit && !hit.matches(":disabled, [aria-disabled=true]")) ink(hit, e);
    },
    true,
  );

  document.addEventListener(
    "click",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".switch, .cb") : null;
      el?.setAttribute("data-moved", "");
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== " " && e.key !== "Enter") return;
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".switch, .cb") : null;
      el?.setAttribute("data-moved", "");
    },
    true,
  );

  let leaning: HTMLElement | null = null;
  const unlean = () => {
    leaning?.style.removeProperty("--lx");
    leaning?.style.removeProperty("--ly");
    leaning = null;
  };
  document.addEventListener(
    "pointermove",
    (e) => {
      if (!(e.target instanceof Element) || e.pointerType !== "mouse") return;
      const btn = e.target.closest<HTMLElement>(LEAN);
      if (btn !== leaning) unlean();
      if (btn && !prefersReducedMotion() && !btn.matches(":disabled, [aria-disabled=true]")) {
        const p = local(btn, e);
        btn.style.setProperty("--lx", `${((p.x / p.w - 0.5) * 2 * LEAN_X).toFixed(1)}px`);
        btn.style.setProperty("--ly", `${((p.y / p.h - 0.5) * 2 * LEAN_Y).toFixed(1)}px`);
        leaning = btn;
      }
      const card = e.target.closest<HTMLElement>(".home-card");
      if (card && !prefersReducedMotion()) {
        const p = local(card, e);
        card.style.setProperty("--mx", `${p.x - p.w / 2}px`);
        card.style.setProperty("--my", `${p.y - p.h / 2}px`);
      }
    },
    { passive: true },
  );
  document.addEventListener("pointerleave", unlean);
  document.addEventListener("pointerout", (e) => {
    if (leaning && !(e.relatedTarget instanceof Node && leaning.contains(e.relatedTarget))) unlean();
  });
}
