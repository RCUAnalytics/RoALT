import { useState } from "react";

// localStorage can be missing, blocked or full: what it could not keep lives here until RoALT closes, and is read first.
const unsaved = new Map<string, string | null>();

export function readStored(key: string): string | null {
  if (unsaved.has(key)) return unsaved.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, text: string | null) {
  try {
    if (text === null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, text);
  }
}

export function json(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}

export function useStored<T>(key: string, parse: (text: string | null) => T, text: (v: T) => string): [T, (v: T) => void] {
  const [value, setValue] = useState(() => parse(readStored(key)));
  return [value, (next) => {
    setValue(next);
    writeStored(key, text(next));
  }];
}
