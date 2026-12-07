import type { Fix } from "../../bindings/Fix";
import { useAccounts, useBulk, useInstances, useMultiStatus } from "../../data";
import { t } from "../../i18n";
import { Button } from "../../ui/Button";
import { launchBlocked, launchOne, useLaunchStep } from "../launch/launchQueue";
import { isLive, isRunning } from "../launch/Running";
import { jumpTo } from "../settings/jump";

export function FixButton({ fix, accountId, placeId }: { fix: Fix; accountId: number; placeId: number | null }) {
  const account = useAccounts().data?.find((a) => a.id === accountId);
  const list = useInstances().data ?? [];
  const multi = useMultiStatus().data;
  const batch = useBulk().data;
  const step = useLaunchStep();
  if (fix === "antiAfk") {
    return (
      <Button size="sm" icon="settings" className="self-start" onClick={() => jumpTo("antiAfk")}>
        {t("reasons.fix.antiAfk")}
      </Button>
    );
  }
  if (!account || placeId === null || list.some((i) => i.accountId === accountId && isRunning(i) && isLive(i))) return null;
  const why = step ?? launchBlocked(list.some(isRunning), multi, batch);
  return (
    <Button size="sm" icon="play" className="self-start" disabled={why !== null} onClick={() => void launchOne(account, { kind: "place", placeId, launchData: null })}>
      {step ?? t("reasons.fix.startPlace")}
    </Button>
  );
}
