import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, asError, type AccountSummary } from "../../api";
import { qk, shownAccounts } from "../../data";
import { t } from "../../i18n";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { signal } from "../../ui/signal";
import { friendly, toast } from "../../ui/Toast";
import { accountName } from "./shared";

let asked: number[] | null = null;
const { subscribe, notify } = signal();

export const canSignInAgain = (a: AccountSummary) => (a.status === "invalid" || a.status === "challenged") && a.standing !== "banned";

export function signInAgain(ids: number[]) {
  if (!ids.length || asked) return;
  asked = ids;
  notify();
}

export function SignInAgainHost() {
  const ids = useSyncExternalStore(subscribe, () => asked);
  const qc = useQueryClient();
  const stop = useRef(false);
  const started = useRef<number[] | null>(null);
  const [queue, setQueue] = useState<{ n: number; total: number; name: string } | null>(null);
  const [failures, setFailures] = useState<string[]>([]);

  useEffect(() => {
    if (!ids || started.current === ids) return;
    started.current = ids;
    void run(ids);
  });

  useEffect(
    () => () => {
      stop.current = true;
      if (!asked) return;
      asked = null;
      void api.accountLoginCancel().catch(() => {});
    },
    [],
  );

  const close = () => {
    setFailures([]);
    asked = null;
    notify();
  };

  async function run(list: number[]) {
    const names = new Map(shownAccounts(qc).map((a) => [a.id, accountName(a)]));
    stop.current = false;
    let done = 0;
    let skipped = 0;
    const failed: string[] = [];
    try {
      for (const [i, id] of list.entries()) {
        if (stop.current) {
          skipped += list.length - i;
          break;
        }
        const name = names.get(id) ?? "";
        setQueue({ n: i + 1, total: list.length, name });
        try {
          await api.accountSignInAgain(id);
          done++;
        } catch (e) {
          const err = asError(e);
          if (err.kind === "locked") return close();
          if (err.kind === "cancelled") skipped++;
          else failed.push(`${name}: ${friendly(err)}`);
        }
      }
    } finally {
      setQueue(null);
      void qc.invalidateQueries({ queryKey: qk.accounts });
    }
    toast(t("accounts.again.result", { done, skipped, failed: failed.length }), failed.length ? "error" : "ok");
    if (failed.length) setFailures(failed);
    else close();
  }

  const stopQueue = () => {
    stop.current = true;
    void api.accountLoginCancel().catch(() => {});
  };
  const running = !failures.length;

  return (
    <Dialog open={!!ids} onClose={running ? stopQueue : close} title={t("accounts.detail.signInAgain")} width={460}>
      <div className="dlg-body flex flex-col gap-2">
        {running ? (
          <div role="status" className="flex flex-col gap-2">
            <div className="live-bar" />
            {queue && <span>{t("accounts.add.queue", { n: queue.n, total: queue.total, name: queue.name })}</span>}
            <span className="text-[13px] text-fg-3">{t("accounts.add.queueHint")}</span>
          </div>
        ) : (
          <ul role="alert" className="well p-2.5 max-h-40 overflow-auto scroll text-[12px] text-fg-2 flex flex-col gap-1">
            {failures.map((f, i) => (
              <li key={i} className="break-words">{f}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="dlg-foot">
        {running ? (
          <Button icon="stop" onClick={stopQueue}>{t("accounts.add.stop")}</Button>
        ) : (
          <Button variant="primary" onClick={close} data-autofocus>{t("common.close")}</Button>
        )}
      </div>
    </Dialog>
  );
}
