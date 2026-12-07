import type { AccountInfo } from "../../api";

export type CheckState = "ok" | "missing" | "unknown";
export type Check = { id: "twoStep" | "recovery" | "email" | "pin"; state: CheckState; fix: string };

const SECURITY = "my/account#!/security";
const INFO = "my/account#!/info";

type Known = boolean | null;
const or = (a: Known, b: Known): Known => (a || b ? true : a === null || b === null ? null : false);
const and = (a: Known, b: Known): Known => (a === false || b === false ? false : a === null || b === null ? null : true);
const state = (v: Known): CheckState => (v === null ? "unknown" : v ? "ok" : "missing");

// Roblox's recovery rule for 2-step users: a verified email plus a verified phone or a passkey.
export function checkup(d: Pick<AccountInfo, "twoStepMethods" | "emailVerified" | "phoneVerified" | "pinEnabled">): Check[] {
  const m = d.twoStepMethods;
  const passkey = m && m.some((x) => x === "Passkey" || x === "SecurityKey");
  return [
    { id: "twoStep", state: state(m && m.length > 0), fix: SECURITY },
    { id: "recovery", state: state(and(d.emailVerified, or(d.phoneVerified, passkey))), fix: INFO },
    { id: "email", state: state(d.emailVerified), fix: INFO },
    { id: "pin", state: state(d.pinEnabled), fix: SECURITY },
  ];
}
