// UNVERIFIED_UI: synthetic definition fixtures, no live Construct dialog coverage.
import { describe, expect, it } from "vitest";
import { parseClientMsg } from "@cc/shared";
import { planComponents, sameComponents } from "../src/features/experimental/componentModel.js";

const a = { name: "Movement", addon: "8 Direction" };
const b = { name: "Solid", addon: "Solid" };
describe("unverified component model", () => {
  it("adds and removes exact definitions without recreating retained behavior state", () => {
    expect(planComponents([a], [a, b])).toEqual({ remove: [], add: [b] });
    expect(planComponents([a, b], [b])).toEqual({ remove: [a], add: [] });
    expect(planComponents([a, b], [])).toEqual({ remove: [a, b], add: [] });
  });
  it("treats same alias/different addon as an explicit replacement", () => {
    const changed = { ...a, addon: "Platform" };
    expect(planComponents([a], [changed])).toEqual({ remove: [a], add: [changed] });
  });
  it("preserves effect order and rejects ambiguous duplicate aliases", () => {
    expect(sameComponents([a, b], [b, a])).toBe(false);
    expect(planComponents([a, b], [b, a])).toEqual({ remove: [], add: [] });
    expect(() => planComponents([], [a, a])).toThrow();
  });
  it("validates new wire operations before they reach an editor adapter", () => {
    const msg = { t: "op", clientOpId: "1", baseSeq: 0, op: { k: "type.components", kind: "effect", objectType: "Sprite", defs: [a] } };
    expect(parseClientMsg(msg)).not.toBeNull();
    expect(parseClientMsg({ ...msg, op: { ...msg.op, defs: [a, a] } })).toBeNull();
    expect(parseClientMsg({ ...msg, op: { ...msg.op, defs: [{ name: "", addon: "Solid" }] } })).toBeNull();
  });
});
