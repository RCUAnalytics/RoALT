import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Insight, type Profile } from "../../api";
import { qk, useGroups, useSetSettings } from "../../data";
import { fmtNum, t } from "../../i18n";
import { Button } from "../../ui/Button";
import { toast, toastError } from "../../ui/Toast";

export const INSIGHTS_KEY = ["insights"];

type Review = (profile: Profile, facts?: string[], accounts?: number[]) => void;

function InsightRow({ insight: i, onReview }: { insight: Insight; onReview: Review }) {
  const qc = useQueryClient();
  const set = useSetSettings({ quiet: true });
  const [busy, setBusy] = useState(false);
  const game = useQuery({ queryKey: qk.game(i.placeId), queryFn: () => api.gameInfo(i.placeId!), enabled: i.placeId !== null, staleTime: 10 * 60_000, retry: false }).data;
  const group = useGroups().data?.find((g) => g.id === i.groupId);
  const n = fmtNum(i.params.n ?? 0);
  const [title, why] =
    i.id === "idleKick"
      ? [
          t("performance.insights.idleKick", { game: game?.name ?? String(i.placeId) }),
          t("performance.insights.idleKickWhy", { n, minutes: fmtNum(i.params.minutes ?? 0, { maximumFractionDigits: 0 }), interval: fmtNum(i.antiAfk?.intervalMin ?? 0) }),
        ]
      : [t("performance.insights.groupMem", { group: group?.name ?? String(i.groupId) }), t("performance.insights.groupMemWhy", { n })];

  const apply = () => {
    if (i.profile) return onReview(i.profile, undefined, i.accountIds);
    if (!i.antiAfk) return;
    const antiAfk = i.antiAfk;
    setBusy(true);
    set
      .mutateAsync({ antiAfk })
      .then(() => {
        toast(t("performance.insights.antiAfkSet", { n: fmtNum(antiAfk.intervalMin) }));
        void qc.invalidateQueries({ queryKey: INSIGHTS_KEY });
      }, toastError)
      .finally(() => setBusy(false));
  };
  const dismiss = () => api.insightDismiss(i.key).then(() => qc.invalidateQueries({ queryKey: INSIGHTS_KEY }), toastError);

  return (
    <li className="set-line">
      <span className="set-text min-w-0">
        <span className="font-medium">{title}</span>
        <span className="set-hint block">{why}</span>
      </span>
      <span className="set-control">
        <Button size="sm" variant="ghost" onClick={() => void dismiss()}>
          {t("common.dismiss")}
        </Button>
        <Button size="sm" busy={busy} disabled={busy} aria-haspopup={i.profile ? "dialog" : undefined} onClick={apply}>
          {t("performance.apply")}
        </Button>
      </span>
    </li>
  );
}

export function Insights({ onReview }: { onReview: Review }) {
  const list = useQuery({ queryKey: INSIGHTS_KEY, queryFn: api.performanceInsights }).data ?? [];
  if (!list.length) return null;
  return (
    <div className="panel perf-bench">
      <h3 className="section-title">{t("performance.insights.title")}</h3>
      <ul className="flex flex-col gap-2">
        {list.map((i) => (
          <InsightRow key={i.key} insight={i} onReview={onReview} />
        ))}
      </ul>
    </div>
  );
}
