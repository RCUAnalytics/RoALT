import { useState } from "react";
import { api } from "../../api";
import { useInstances, useRunAccounts, useSettings } from "../../data";
import { t } from "../../i18n";
import { toast, toastError } from "../../ui/Toast";
import { isRunning } from "../launch/Running";

export function useWindowTools() {
  const settings = useSettings().data;
  const accounts = useRunAccounts();
  const running = (useInstances().data ?? []).filter(isRunning);
  const [busy, setBusy] = useState(false);
  const act = (f: () => Promise<unknown>) => {
    setBusy(true);
    return f().catch(toastError).finally(() => setBusy(false));
  };
  return {
    busy,
    tile: (micro: boolean) =>
      act(() =>
        api.instancesTile(micro).then((n) => {
          const layoutOn = (settings?.windowLayout ?? "off") !== "off";
          const could = running.filter((i) => !(layoutOn && accounts?.find((a) => a.id === i.accountId)?.fullQuality)).length;
          if (n < could) toast(t("dashboard.laidOut", { count: n }));
        }),
      ),
    minimizeAll: () => act(() => api.instancesShowAll("minimize")),
    restoreAll: () => act(() => api.instancesShowAll("restore")),
  };
}
