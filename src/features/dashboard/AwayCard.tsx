import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type AccountSummary, type NightRow } from "../../api";
import { requestNavigation } from "../../app/navigation";
import { qk, useAwayReport } from "../../data";
import { fmtClock, t } from "../../i18n";
import { Button } from "../../ui/Button";
import { Collapse } from "../../ui/motion";
import { writeStored } from "../../ui/stored";
import { toastError } from "../../ui/Toast";
import { accountName, Avatar } from "../accounts/shared";

const counts = (r: NightRow) =>
  [
    r.drops > 0 && t("home.away.drops", { count: r.drops }),
    r.rejoined > 0 && t("home.away.rejoined", { count: r.rejoined }),
    r.restarts > 0 && t("home.away.restarts", { count: r.restarts }),
    r.gaveUp > 0 && t("activity.kind.gaveUp"),
    r.signIn && t("activity.kind.signIn"),
  ]
    .filter(Boolean)
    .join(" · ");

export function AwayCard({ accounts }: { accounts: AccountSummary[] }) {
  const qc = useQueryClient();
  const report = useAwayReport().data ?? null;
  const last = useRef(report);
  if (report) last.current = report;
  const shown = report ?? last.current;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const dismiss = () => {
    qc.setQueryData(qk.away, null);
    api.awayDismiss().catch(toastError);
  };
  const seeActivity = () => {
    writeStored("crashesTab", "activity");
    requestNavigation("crashes");
  };
  return (
    <Collapse open={!!report}>
      {shown && (
        <section role="status" className="notice home-trouble">
          <span aria-hidden="true" className="status-mark text-fg-2" data-shape="ring" />
          <div className="flex-[1_1_320px] min-w-0">
            <p className="font-medium">{t("home.away.title")}</p>
            <p className="text-[13px] text-fg-2">{t("home.away.range", { from: fmtClock(shown.from), to: fmtClock(shown.to) })}</p>
          </div>
          <div className="flex gap-1.5">
            <Button size="md" icon="clock" onClick={seeActivity}>{t("home.away.seeActivity")}</Button>
            <Button size="md" variant="ghost" onClick={dismiss}>{t("common.dismiss")}</Button>
          </div>
          <ul className="home-trouble-list">
            {shown.rows.map((r) => {
              const a = byId.get(r.accountId);
              return (
                <li key={r.accountId} className="home-trouble-row">
                  {a && <Avatar account={a} size={20} />}
                  <span className="font-medium truncate">{a ? accountName(a) : `#${r.accountId}`}</span>
                  <span className="flex-1 min-w-0 truncate text-[13px] text-fg-2" data-tip={r.lastReason ?? undefined} tabIndex={r.lastReason ? 0 : undefined}>{counts(r)}</span>
                  {r.needsYou && (
                    <span className="flex items-center gap-1.5 text-[13px] text-attention">
                      <span aria-hidden="true" className="status-mark" data-shape="diamond" />
                      {t("home.away.needsYou")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </Collapse>
  );
}
