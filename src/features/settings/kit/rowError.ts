import { createContext, useContext } from "react";
import { asError, type Settings, type SettingsPatch } from "../../../api";
import { friendly } from "../../../ui/Toast";
import type { Ctx, Entry } from "../registry";

export type RowApi = {
  entry: Entry;
  ctx: Ctx;
  describedBy?: string;
  write: (patch: SettingsPatch) => Promise<Settings | undefined>;
  fail: (e: unknown) => void;
  setError: (message: string | null) => void;
  setResult: (message: string | null) => void;
  refocus: (selector?: string) => void;
};

export const RowContext = createContext<RowApi | null>(null);

export function useRow(): RowApi {
  const row = useContext(RowContext);
  if (!row) throw new Error("useRow is only for controls inside a SettingRow");
  return row;
}

export function errorText(e: unknown) {
  const err = asError(e);
  return err.kind === "cancelled" ? null : friendly(err);
}
