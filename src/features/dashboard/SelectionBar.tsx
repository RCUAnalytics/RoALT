import { useState } from "react";
import { api, type Instance } from "../../api";
import { t } from "../../i18n";
import { Button, IconButton } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/Dialog";
import { PillLabel, PillSeparator, PillToolbar } from "../../ui/PillToolbar";
import { toastError } from "../../ui/Toast";
import { Counted } from "../accounts/AccountsToolbar";

export function SelectionBar({ picked, onLimits, onClose, onClear }: {
  picked: Instance[];
  onLimits: () => void;
  onClose: (i: Instance) => void;
  onClear: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const n = picked.length;
  const allHeld = n > 0 && picked.every((i) => i.held);
  const each = (f: (id: string) => Promise<unknown>) => () =>
    void Promise.allSettled(picked.map((i) => f(i.id))).then((r) => {
      const failed = r.find((x) => x.status === "rejected");
      if (failed) toastError(failed.reason);
    });
  return (
    <>
      <PillToolbar label={t("dashboard.clientActions")} open={n > 0} className="self-start">
        <PillLabel>
          <Counted k="home.sel.count" n={n} />
        </PillLabel>
        <PillSeparator />
        <Button variant="ghost" size="md" icon="external" onClick={each((id) => api.instanceShow(id, "restore"))}>
          {t("dashboard.restore")}
        </Button>
        <Button variant="ghost" size="md" icon="minimize" onClick={each((id) => api.instanceShow(id, "minimize"))}>
          {t("dashboard.minimize")}
        </Button>
        <Button variant="ghost" size="md" icon="shield" onClick={each((id) => api.instanceTakeControl(id, !allHeld))}>
          {allHeld ? t("home.sel.takeControlOff") : t("dashboard.takeControl")}
        </Button>
        <Button variant="ghost" size="md" icon="sliders" aria-haspopup="dialog" onClick={onLimits}>
          {t("home.limits")}
        </Button>
        <PillSeparator />
        <Button variant="ghost" size="md" icon="x" aria-haspopup="dialog" onClick={() => setConfirm(true)}>
          {t("home.sel.closeEllipsis")}
        </Button>
        <IconButton icon="x" label={t("accounts.clear")} shortcut="Esc" onClick={onClear} />
      </PillToolbar>
      <ConfirmDialog
        open={confirm && n > 0}
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          picked.forEach(onClose);
          setConfirm(false);
        }}
        title={t("home.sel.closeTitle", { count: n })}
        text={t("launch.running.closeAllText", { count: n })}
        confirmLabel={t("common.close")}
      />
    </>
  );
}
