import { createElement, useEffect, useSyncExternalStore } from "react";
import { signal } from "../../ui/signal";
import { RecoveryCodeDialog } from "./RecoveryCodeDialog";

let code: string | null = null;
let claims = 0;
const { subscribe, notify: changed } = signal();

export function publishRecoveryCode(next: string) {
  code = next;
  changed();
}

export function recoveryCodeSaved() {
  code = null;
  changed();
}

export function useRecoveryCodeClaim(active: boolean) {
  useEffect(() => {
    if (!active) return;
    claims++;
    changed();
    return () => {
      claims--;
      changed();
    };
  }, [active]);
}

export function RecoveryCodeHost({ unlocked }: { unlocked: boolean }) {
  const pending = useSyncExternalStore(subscribe, () => (claims ? null : code));
  return createElement(RecoveryCodeDialog, { code: unlocked ? pending : null, onClose: recoveryCodeSaved });
}
