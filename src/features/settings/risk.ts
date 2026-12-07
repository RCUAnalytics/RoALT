import type { Stance } from "../../bindings/Stance";
import type { StanceLevel } from "../../bindings/StanceLevel";

export const RISK_LABELS_ON = false;

export type RiskKey = "multi" | "antiAfk" | "customFlags" | "bandwidth" | "remoteInput" | "mods";
export type RiskStance = { level: StanceLevel; url: string; changed: string };

const TERMS = "https://en.help.roblox.com/hc/en-us/articles/115004647846-Roblox-Terms-of-Use";

export const DEFAULTS: Record<RiskKey, RiskStance> = {
  multi: { level: "tolerated", url: "https://devforum.roblox.com/t/running-multiple-official-roblox-clients-on-single-pc/3730867", changed: "2026-12-05" },
  antiAfk: { level: "yourCall", url: TERMS, changed: "2026-12-05" },
  customFlags: { level: "allowed", url: "https://devforum.roblox.com/t/allowlist-for-local-client-configuration-via-fast-flags/3966569", changed: "2025-09-29" },
  bandwidth: { level: "allowed", url: "https://learn.microsoft.com/en-us/windows-server/networking/technologies/qos/qos-policy-top", changed: "2026-12-05" },
  remoteInput: { level: "yourCall", url: TERMS, changed: "2026-12-05" },
  mods: { level: "tolerated", url: TERMS, changed: "2026-12-05" },
};

export function merged(k: RiskKey, remote?: Stance): RiskStance & { newer: boolean } {
  const d = DEFAULTS[k];
  if (!remote) return { ...d, newer: false };
  return { level: remote.level, url: remote.url ?? d.url, changed: remote.changed ?? d.changed, newer: !!remote.changed && remote.changed > d.changed };
}
