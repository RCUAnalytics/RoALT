import { describe, expect, it } from "vitest";
import { alertsBlocker, withPc } from "./push";

describe("withPc", () => {
  it("adds a PC once and removes it", () => {
    expect(withPc([], "a", true)).toEqual(["a"]);
    expect(withPc(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(withPc(["a", "b"], "a", false)).toEqual(["b"]);
    expect(withPc(["b"], "b", false)).toEqual([]);
  });
});

describe("alertsBlocker", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";
  it("needs the Home Screen app on iOS", () => {
    expect(alertsBlocker(iphone, false, true)).toMatch(/Home Screen/);
    expect(alertsBlocker(iphone, true, true)).toBeNull();
  });
  it("needs the push APIs elsewhere", () => {
    expect(alertsBlocker("Mozilla/5.0 (Windows NT 10.0) Chrome/130", false, true)).toBeNull();
    expect(alertsBlocker("Mozilla/5.0 (Windows NT 10.0) Chrome/130", false, false)).toMatch(/can't show alerts/);
  });
});
