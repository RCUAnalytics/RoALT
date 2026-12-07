import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Check } from "../../api";
import { requestNavigation } from "../../app/navigation";
import { qk, useSetSettings } from "../../data";
import { t } from "../../i18n";
import { Button } from "../../ui/Button";
import { Collapse } from "../../ui/motion";
import { useStored } from "../../ui/stored";
import { toastError } from "../../ui/Toast";
import { jumpTo } from "../settings/jumpTo";

const text = (c: Check) => {
  switch (c.id) {
    case "signIn":
      return t("home.ready.signIn", { count: c.count ?? 0 });
    case "alerts":
      return c.level === "fail" ? t("home.ready.alertsLocked") : t("home.ready.alerts");
    case "commit":
      return t("home.ready.commit", { used: c.detail ?? "" });
    default:
      return t(`home.ready.${c.id}`);
  }
};

export function Preflight() {
  const checks = useQuery({ queryKey: qk.preflight, queryFn: api.preflight, refetchInterval: 300_000, staleTime: 60_000 });
  const setSettings = useSetSettings();
  const [hidden, setHidden] = useStored<string>("preflightHidden", (s) => s ?? "", (v) => v);
  const now = checks.data ?? [];
  const key = now.map((c) => `${c.id}:${c.level}`).join(" ");
  const open = now.length > 0 && key !== hidden;
  const last = useRef(now);
  if (open) last.current = now;
  const shown = open ? now : last.current;
  const fix = (c: Check) => {
    switch (c.id) {
      case "windowsRestart":
        return <Button size="sm" variant="ghost" icon="external" onClick={() => openUrl("ms-settings:windowsupdate").catch(toastError)}>{t("home.ready.windowsRestartFix")}</Button>;
      case "updateHold":
        return <Button size="sm" variant="ghost" icon="settings" onClick={() => jumpTo("autoUpdate")}>{t("app.nav.settings")}</Button>;
      case "signIn":
        return <Button size="sm" variant="ghost" onClick={() => requestNavigation("accounts")}>{t("app.nav.accounts")}</Button>;
      case "rejoin":
        return <Button size="sm" variant="ghost" onClick={() => setSettings.mutate({ autoRejoin: true }, { onSuccess: () => void checks.refetch() })}>{t("launch.multi.turnOn")}</Button>;
      case "alerts":
        return c.level === "warn" && <Button size="sm" variant="ghost" icon="settings" onClick={() => jumpTo("webhook")}>{t("home.ready.alertsFix")}</Button>;
      case "commit":
        return <Button size="sm" variant="ghost" icon="settings" onClick={() => jumpTo("presets")}>{t("performance.presets")}</Button>;
    }
  };
  return (
    <Collapse open={open}>
      <section role="status" className="notice home-trouble" data-tone={shown.some((c) => c.level === "fail") ? "attention" : undefined}>
        <span aria-hidden="true" className="status-mark text-fg-2" data-shape="ring" />
        <p className="flex-[1_1_320px] min-w-0 font-medium">{t("home.ready.title")}</p>
        <Button size="md" variant="ghost" onClick={() => setHidden(key)}>{t("home.ready.hide")}</Button>
        <ul className="home-trouble-list">
          {shown.map((c) => (
            <li key={c.id} className="home-trouble-row">
              <span aria-hidden="true" className={`status-mark ${c.level === "fail" ? "text-attention" : "text-fg-2"}`} data-shape={c.level === "fail" ? "diamond" : "triangle"} />
              <span className="flex-1 min-w-0 truncate text-[13px]" data-tip={c.id === "updateHold" ? c.detail ?? undefined : text(c)}>{text(c)}</span>
              {fix(c)}
            </li>
          ))}
        </ul>
      </section>
    </Collapse>
  );
}
