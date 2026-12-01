import { useSettings } from "../../data";

/** November 30 to January 6, by the PC's own date. */
export const inSeason = (d = new Date()) =>
  (d.getMonth() === 10 && d.getDate() >= 30) || d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);

const forced = import.meta.env.DEV && new URLSearchParams(location.search).has("season");

/** For the splash, before any setting reaches the UI: `main_window` sets the flag from Settings.seasonal. */
export const seasonalAtStart = forced || (!!(window as { __ROALT_SEASONAL?: boolean }).__ROALT_SEASONAL && inSeason());

export const useSeasonal = () => {
  const on = useSettings().data?.seasonal ?? false;
  return on && (forced || inSeason());
};
