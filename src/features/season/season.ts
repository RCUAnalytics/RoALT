import { useSettings } from "../../data";

const inSeason = (d = new Date()) =>
  (d.getMonth() === 10 && d.getDate() >= 30) || d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);

const forced = import.meta.env.DEV && new URLSearchParams(location.search).has("season");

export const seasonalAtStart = forced || (!!(window as { __ROALT_SEASONAL?: boolean }).__ROALT_SEASONAL && inSeason());

export const useSeasonal = () => {
  const on = useSettings().data?.seasonal ?? false;
  return on && (forced || inSeason());
};
