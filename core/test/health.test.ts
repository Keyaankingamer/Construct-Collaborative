import { describe, expect, it } from "vitest";
import { FeatureHealth } from "../src/health.js";

describe("FeatureHealth", () => {
  it("disables a feature after consecutive failures", () => {
    const h = new FeatureHealth(() => "r999", 3);
    const off: string[] = [];
    h.onDisable = (f) => off.push(f);
    h.fail("events", "x");
    h.fail("events", "x");
    expect(h.enabled("events")).toBe(true);
    h.fail("events", "x");
    expect(h.enabled("events")).toBe(false);
    expect(off).toEqual(["events"]);
    expect(h.disabled.get("events")).toContain("r999");
  });

  it("resets the count on success", () => {
    const h = new FeatureHealth(() => "r1", 2);
    h.fail("layout", "x");
    h.ok("layout");
    h.fail("layout", "x");
    expect(h.enabled("layout")).toBe(true);
  });

  it("disables immediately with limit 1 and only once", () => {
    const h = new FeatureHealth(() => "r1");
    let n = 0;
    h.onDisable = () => n++;
    h.fail("images", "missing", 1);
    h.fail("images", "missing", 1);
    expect(h.enabled("images")).toBe(false);
    expect(n).toBe(1);
    expect(h.caps(["presence", "events", "images"])).toEqual(["presence", "events"]);
  });
});
