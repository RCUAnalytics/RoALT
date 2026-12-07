const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function isBareWord(text: string): boolean {
  const q = text.trim();
  return q.length >= 2 && q.length <= 50 && !/[/:]/.test(q) && !/^\d+$/.test(q) && !q.startsWith("@") && !GUID.test(q);
}

export function localMatches<F extends { name: string }, R extends { name: string }>(q: string, favourites: F[], recent: R[], limit = 5) {
  const needle = fold(q.trim());
  const hit = (x: { name: string }) => fold(x.name).includes(needle);
  const favs = favourites.filter(hit).slice(0, limit);
  return { favourites: favs, recent: recent.filter(hit).slice(0, limit - favs.length) };
}
