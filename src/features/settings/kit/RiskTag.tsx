import { openUrl } from "@tauri-apps/plugin-opener";
import type { StanceLevel } from "../../../bindings/StanceLevel";
import { useExtras, useSettings } from "../../../data";
import { t } from "../../../i18n";
import { StatusPill, type Tone } from "../../../ui/Status";
import { toastError } from "../../../ui/Toast";
import { merged, RISK_LABELS_ON, type RiskKey } from "../risk";

const TONE: Record<StanceLevel, Tone> = { allowed: "ok", tolerated: "attention", yourCall: "warn" };

export function RiskTag({ k }: { k: RiskKey }) {
  const showSponsor = useSettings().data!.showSponsor;
  const remote = useExtras(RISK_LABELS_ON && showSponsor).data?.stances?.[k];
  if (!RISK_LABELS_ON) return null;
  const s = merged(k, remote);
  const level = t(`risk.level.${s.level}`);
  const line = t(`risk.${k}`);
  return (
    <button type="button" className="risk-tag" data-tip={line} aria-label={`${level}. ${line} ${t("risk.source")}`} onClick={() => openUrl(s.url).catch(toastError)}>
      <StatusPill tone={TONE[s.level]} label={level} detail={s.newer ? t("risk.changed") : undefined} />
    </button>
  );
}
