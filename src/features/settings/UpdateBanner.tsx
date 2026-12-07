import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { qk, useInstances } from "../../data";
import { ConfirmDialog } from "../../ui/Dialog";
import { Collapse } from "../../ui/motion";
import { signal } from "../../ui/signal";
import { toastError } from "../../ui/Toast";
import { isRunning } from "../launch/Running";
import { t, tx } from "../../i18n";

let hidden: string | null = null;
const { subscribe, notify } = signal();
const hide = (version: string | null) => {
  hidden = version;
  notify();
};
export const unhideUpdate = () => hide(null);

export function useUpdateOffer() {
  // Tauri drops events sent before a listener exists: re-ask the cached result until an update is known.
  const version = useQuery({ queryKey: qk.appUpdate, queryFn: api.selfUpdateStatus, refetchInterval: (q) => (q.state.data?.available || q.state.dataUpdateCount >= 12 ? false : 5_000) }).data?.available;
  const later = useSyncExternalStore(subscribe, () => hidden);
  return version && version !== later ? version : null;
}

export function useUpdateInstall(version: string | null) {
  const running = useInstances().data?.filter(isRunning).length ?? 0;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  async function install() {
    setConfirm(false);
    setBusy(true);
    try {
      await api.selfUpdateInstall();
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  }
  return {
    busy,
    start: () => (running ? setConfirm(true) : void install()),
    later: () => version && hide(version),
    dialog: (
      <ConfirmDialog
        open={confirm && !!version}
        onClose={() => setConfirm(false)}
        onConfirm={() => void install()}
        title={t("settings.updateConfirmTitle", { version: version ?? "" })}
        text={t("settings.updateConfirmText", { count: running })}
        confirmLabel={t("settings.updateNow")}
        safe
      />
    ),
  };
}

export function UpdateText({ version, busy }: { version: string; busy: boolean }) {
  return (
    <div role="status">
      <p>{tx("settings.updateReady", { version: <span className="mono">{version}</span> })}</p>
      <Collapse open={busy}>
        <p className="pt-1 text-[13px] text-fg-3">{t("settings.updateDownloading")}</p>
        <span aria-hidden="true" className="live-bar block mt-2" />
      </Collapse>
    </div>
  );
}
