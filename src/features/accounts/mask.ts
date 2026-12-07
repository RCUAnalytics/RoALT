export const maskAccount = <T extends { username: string; displayName: string }>(a: T, alias: string, label: string): T => {
  const shown = alias.trim() || label;
  return { ...a, username: shown, displayName: shown };
};
