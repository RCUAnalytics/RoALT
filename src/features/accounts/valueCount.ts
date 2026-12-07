import { api } from "../../api";
import { qk, queryClient } from "../../data";

export async function countOne(id: number) {
  const at = Date.now();
  const v = await api.accountValue(id, true);
  queryClient.setQueryData(qk.value(id), v);
  return !v || v.fetchedAt >= at;
}

export function rereadOthers(counted: Set<number>) {
  void queryClient.invalidateQueries({ queryKey: qk.values, predicate: (q) => !counted.has(q.queryKey[1] as number) });
}
