import type { QueryClient } from "@tanstack/react-query";
import type { AccountSummary, BulkProgress, Instance, MultiInstanceStatus } from "../../api";
import { qk, shownAccounts } from "../../data";
import { toast } from "../../ui/Toast";
import { launchBlocked, launchEach, launchStep } from "../launch/launchQueue";
import { isLive, isRunning } from "../launch/Running";

export function againOf(list: Instance[], accounts: AccountSummary[]) {
  const valid = new Set(accounts.filter((a) => a.status === "valid").map((a) => a.id));
  const live = new Set(list.filter((i) => isRunning(i) && isLive(i)).map((i) => i.accountId));
  const ended = list.filter((i) => !isRunning(i)).sort((x, y) => (y.endedAt ?? 0) - (x.endedAt ?? 0));
  return ended.filter((i, n) => valid.has(i.accountId) && !live.has(i.accountId) && ended.findIndex((x) => x.accountId === i.accountId) === n);
}

export function playAllAgain(qc: QueryClient) {
  const list = qc.getQueryData<Instance[]>(qk.instances) ?? [];
  const accounts = shownAccounts(qc);
  const again = againOf(list, accounts);
  if (!again.length) return;
  const several = again.length > 1 || list.some(isRunning);
  const why = launchStep() ?? launchBlocked(several, qc.getQueryData<MultiInstanceStatus>(qk.multi), qc.getQueryData<BulkProgress | null>(qk.bulk));
  if (why) return toast(why, "error");
  const byId = new Map(accounts.map((a) => [a.id, a]));
  void launchEach(again.map((i) => ({ account: byId.get(i.accountId)!, where: i.target, fpsCap: i.fpsCap })));
}
