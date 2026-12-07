import { useRef } from "react";
import { api, type AccountSummary, type Instance } from "../../api";
import { useOutage, useRobloxClient } from "../../data";
import { fmtClock, t } from "../../i18n";
import { Button } from "../../ui/Button";
import { Collapse, ListPresence } from "../../ui/motion";
import { toastError } from "../../ui/Toast";
import { jumpTo } from "../settings/jumpTo";
import { clientName } from "./ClientCard";

export function Trouble({ list, byId }: { list: Instance[]; byId: Map<number, AccountSummary> }) {
  const now = list.filter((i) => i.relaunching && i.relaunchProblem);
  const last = useRef(now);
  if (now.length) last.current = now;
  const waiting = now.length ? now : last.current;
  const one = waiting.length === 1 ? waiting[0] : null;
  const outage = useOutage().data;
  const nameOf = (i: Instance) => clientName(i, byId.get(i.accountId));
  const stop = (i: Instance) => api.instanceStopRelaunch(i.id).catch(toastError);
  return (
    <Collapse open={now.length > 0}>
      <section role="status" className="notice home-trouble" data-tone="attention">
        <span aria-hidden="true" className="status-mark pulse text-attention" data-shape="diamond" />
        <div className="flex-[1_1_320px] min-w-0">
          <p className="font-medium">
            {outage
              ? t("home.outage", { time: fmtClock(outage) })
              : one
                ? t("home.lost", { name: nameOf(one) })
                : t("home.lostMany", { count: waiting.length })}
          </p>
          {outage ? (
            <p className="text-[13px] text-fg-2">{t("home.outageLine")}</p>
          ) : (
            one && <p className="text-[13px] text-fg-2">{t("home.retryLine", { why: one.relaunchProblem ?? "" })}</p>
          )}
        </div>
        <div className="flex gap-1.5">
          <Button size="md" icon="refresh" onClick={() => api.instancesRetryRelaunch().catch(toastError)}>{t("home.tryNow")}</Button>
          {one && <Button size="md" variant="ghost" onClick={() => void stop(one)}>{t("home.stopTrying")}</Button>}
        </div>
        {!one && (
          <ListPresence
            as="ul"
            items={waiting}
            getKey={(i) => i.id}
            className="home-trouble-list"
            render={(i) => (
              <div className="home-trouble-row">
                <span className="font-medium truncate">{nameOf(i)}</span>
                <span className="flex-1 min-w-0 truncate text-[13px] text-fg-2" data-tip={i.relaunchProblem ?? undefined}>{i.relaunchProblem}</span>
                <Button size="sm" variant="ghost" onClick={() => void stop(i)}>{t("home.stopTrying")}</Button>
              </div>
            )}
          />
        )}
      </section>
    </Collapse>
  );
}

export function MultiBroken() {
  const c = useRobloxClient().data;
  const version = c?.build ?? "";
  return (
    <Collapse open={c?.multi.state === "broken" && !!version}>
      <section role="status" className="notice home-trouble" data-tone="attention">
        <span aria-hidden="true" className="status-mark text-attention" data-shape="diamond" />
        <div className="flex-[1_1_320px] min-w-0">
          <p className="font-medium">{t("home.multiBroken", { version })}</p>
          <p className="text-[13px] text-fg-2">{t("home.multiBrokenText")}</p>
        </div>
        <Button size="md" variant="ghost" icon="settings" onClick={() => jumpTo("multi")}>{t("app.nav.settings")}</Button>
      </section>
    </Collapse>
  );
}
