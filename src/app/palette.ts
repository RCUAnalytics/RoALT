export type Item = { id: string; kind: string; label: string; words?: string; run: () => void };

export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function within(word: string, text: string) {
  let i = 0;
  for (let j = 0; j < text.length && i < word.length; j++) if (text[j] === word[i]) i++;
  return i === word.length;
}

function atWordStart(text: string, q: string) {
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1])) return true;
  return false;
}

export function rank(items: Item[], q: string, limit = 50): Item[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const whole = words.join(" ");
  const scored: { item: Item; score: number }[] = [];
  for (const item of items) {
    const label = fold(item.label);
    const text = item.words ? `${label} ${fold(item.words)}` : label;
    if (!words.every((w) => within(w, text))) continue;
    const score = label.startsWith(whole) ? 0 : atWordStart(label, whole) ? 1 : label.includes(whole) ? 2 : 3;
    scored.push({ item, score });
  }
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map((s) => s.item);
}
