import { fmtNum, t, type Key } from "../i18n";

export type Stat = [Key, string | null, string?];

export function num(k: Key, n: number | null): Stat {
  if (n === null) return [k, null];
  if (n < 100_000) return [k, fmtNum(n)];
  return [k, fmtNum(n, { notation: "compact", maximumFractionDigits: 1 }), fmtNum(n)];
}

export function StatGrid({ stats, privates = [], tips = true }: { stats: Stat[]; privates?: readonly Key[]; tips?: boolean }) {
  return (
    <dl className="grid grid-cols-3 gap-x-3 gap-y-3">
      {stats.map(([k, v, title]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[12px] text-fg-3 truncate">{t(k)}</dt>
          <dd className="mono text-[14px] text-fg font-medium truncate" title={!tips || privates.includes(k) ? undefined : v === null ? t("accounts.detail.noAnswer") : title} data-private={privates.includes(k) ? "" : undefined}>
            {v ?? "–"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
