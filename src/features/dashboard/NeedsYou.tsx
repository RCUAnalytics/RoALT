import { useRef } from "react";
import type { AccountSummary } from "../../api";
import { t } from "../../i18n";
import { Button } from "../../ui/Button";
import { Collapse } from "../../ui/motion";
import { accountName, StandingTag } from "../accounts/shared";
import { canSignInAgain, signInAgain } from "../accounts/SignInAgainDialog";

const needsYou = (a: AccountSummary) => a.status === "invalid" || a.status === "challenged" || a.standing === "banned" || a.standing === "warned";

export function NeedsYou({ accounts }: { accounts: AccountSummary[] }) {
  const now = accounts.filter(needsYou);
  const last = useRef(now);
  if (now.length) last.current = now;
  const shown = now.length ? now : last.current;
  const again = shown.filter(canSignInAgain).map((a) => a.id);
  return (
    <Collapse open={now.length > 0}>
      <section role="status" className="notice home-trouble" data-tone="attention">
        <span aria-hidden="true" className="status-mark text-attention" data-shape="diamond" />
        <p className="flex-[1_1_320px] min-w-0 font-medium">{t("home.needsYou", { count: shown.length })}</p>
        {again.length > 0 && (
          <Button size="md" icon="signin" onClick={() => signInAgain(again)}>{t("accounts.again.all", { count: again.length })}</Button>
        )}
        <ul className="home-trouble-list">
          {shown.slice(0, 5).map((a) => (
            <li key={a.id} className="home-trouble-row">
              <span className="font-medium truncate">{accountName(a)}</span>
              <span className="flex-1 min-w-0 flex items-center gap-2 truncate text-[13px] text-fg-2">
                {a.status === "invalid" ? t("accounts.status.invalid") : a.status === "challenged" && t("accounts.status.challenged")}
                <StandingTag account={a} />
              </span>
            </li>
          ))}
        </ul>
      </section>
    </Collapse>
  );
}
