import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import type { PlaytimeRow } from "../../bindings/PlaytimeRow";
import { useGame } from "../../data";
import { t } from "../../i18n";
import { Icon } from "../../ui/Icon";
import "./launch.css";

const SHOWN = 6;

export function recentPlaces(rows: PlaytimeRow[], n: number, skip: number | null = null): number[] {
  const last = new Map<number, number>();
  for (const r of rows) last.set(r.placeId, Math.max(last.get(r.placeId) ?? 0, r.lastPlayed));
  return [...last].filter(([p]) => p !== skip).sort((a, b) => b[1] - a[1]).slice(0, n).map(([p]) => p);
}

function Game({ placeId, onPick }: { placeId: number; onPick: (placeId: number) => void }) {
  const g = useGame(placeId).data;
  return (
    <li>
      <button type="button" className="chip" onClick={() => onPick(placeId)}>
        {g?.iconUrl ? <img src={g.iconUrl} alt="" width={18} height={18} className="fav-icon" loading="lazy" /> : <Icon name="clock" size={13} />}
        <span className="truncate max-w-[220px]">{g?.name ?? t("dashboard.place", { id: placeId })}</span>
      </button>
    </li>
  );
}

export function RecentGames({ onPick, skip = null, onMore }: { onPick: (placeId: number) => void; skip?: number | null; onMore?: () => void }) {
  const rows = useQuery({ queryKey: ["playtime"], queryFn: api.playtimeList, staleTime: 60_000 }).data ?? [];
  const places = recentPlaces(rows, SHOWN, skip);
  const labelId = useId();
  if (!places.length && !(onMore && rows.length)) return null;
  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="label text-fg-2">{t("launch.recent")}</span>
      <ul aria-labelledby={labelId} className="launch-favs">
        {places.map((p) => (
          <Game key={p} placeId={p} onPick={onPick} />
        ))}
        {onMore && (
          <li>
            <button type="button" className="chip" aria-haspopup="dialog" onClick={onMore}>
              <Icon name="clock" size={13} />
              {t("launch.last.open")}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
