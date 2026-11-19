import { describe, expect, it } from "vitest";
import { InstanceTracker, type TrackedInst, zOrderChanged } from "../src/features/instances.js";

const inst = (uid: number, x = 0, layout = "L1"): TrackedInst => ({
  uid,
  layout,
  layer: "Layer 0",
  objectType: "Sprite",
  t: { x, y: 0, w: 10, h: 10, angle: 0 },
});

describe("InstanceTracker", () => {
  it("baselines a layout on first scan", () => {
    const t = new InstanceTracker("me");
    expect(t.scan("L1", [inst(1), inst(2)])).toEqual([]);
    expect(t.isBaselined("L1")).toBe(true);
  });

  it("reports transforms with uid gids for original instances", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    expect(t.scan("L1", [inst(1, 5)])).toEqual([{ k: "inst.transform", layout: "L1", gid: "uid:1", t: { x: 5 } }]);
  });

  it("reports creates with creator gids and uses them afterwards", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    const ops = t.scan("L1", [inst(1), inst(7, 3)]);
    expect(ops).toEqual([{ k: "inst.create", layout: "L1", layer: "Layer 0", gid: "me:7", objectType: "Sprite", t: inst(7, 3).t }]);
    expect(t.scan("L1", [inst(1), inst(7, 4)])).toEqual([{ k: "inst.transform", layout: "L1", gid: "me:7", t: { x: 4 } }]);
  });

  it("reports deletes", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1), inst(2)]);
    expect(t.scan("L1", [inst(1)])).toEqual([{ k: "inst.delete", layout: "L1", gid: "uid:2" }]);
  });

  it("reports layer moves even without a transform or properties-panel change", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    expect(t.scan("L1", [{ ...inst(1), layer: "Foreground" }])).toEqual([
      { k: "inst.layer", layout: "L1", gid: "uid:1", layer: "Foreground" },
    ]);
  });

  it("does not echo a remotely applied layer change", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    t.noteLayerApplied(1, "Foreground");
    expect(t.scan("L1", [{ ...inst(1), layer: "Foreground" }])).toEqual([]);
  });

  it("does not echo instances created for a collaborator", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    t.adopt("bob:5", inst(9, 2));
    expect(t.scan("L1", [inst(1), inst(9, 2)])).toEqual([]);
    expect(t.uidOf("bob:5")).toBe(9);
    expect(t.gidOf(9)).toBe("bob:5");
    expect(t.scan("L1", [inst(1), inst(9, 8)])).toEqual([{ k: "inst.transform", layout: "L1", gid: "bob:5", t: { x: 8 } }]);
  });

  it("does not echo applied remote transforms", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    t.noteApplied(1, { x: 9 });
    expect(t.scan("L1", [inst(1, 9)])).toEqual([]);
  });

  it("silently drops an instance the user deletes after a remote delete", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1), inst(2)]);
    t.markRemoteDelete(2, "Alice", "L1");
    expect(t.scan("L1", [inst(1)])).toEqual([]);
    expect(t.pendingDeletes.size).toBe(0);
  });

  it("only diffs the scanned layout", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    t.scan("L2", [inst(2, 0, "L2")]);
    expect(t.scan("L1", [inst(1)])).toEqual([]);
  });

  it("resolves gids", () => {
    const t = new InstanceTracker("me");
    expect(t.uidOf("uid:12")).toBe(12);
    expect(t.uidOf("bob:3")).toBeNull();
  });
});

describe("InstanceTracker digest + reconcile (D17)", () => {
  it("repairs layer-only drift on an existing instance", () => {
    const t = new InstanceTracker("me");
    t.scan("L1", [inst(1)]);
    const plan = t.reconcile([inst(1)], [{ ...t.snapshotOf(inst(1)), layer: "Foreground" }]);
    expect(plan.layers).toEqual([{ uid: 1, layer: "Foreground" }]);
    expect(plan.create).toEqual([]);
    expect(plan.move).toEqual([]);
  });
  it("digest ignores order and tiny float noise", () => {
    const t = new InstanceTracker("me");
    const a = t.digest([inst(1, 0), inst(2, 5)]);
    const b = t.digest([inst(2, 5.0001), inst(1, 0)]);
    expect(a).toEqual(b);
    expect(t.digest([inst(1, 0), inst(2, 6)]).hash).not.toBe(a.hash);
  });

  it("plans moves, creates and removals to match a snapshot", () => {
    const t = new InstanceTracker("me");
    const mine = [inst(1, 0), inst(2, 0), inst(3, 0)];
    t.scan("L1", mine);
    const plan = t.reconcile(mine, [
      { gid: "uid:1", objectType: "Sprite", layer: "Layer 0", t: inst(1, 0).t }, // same
      { gid: "uid:2", objectType: "Sprite", layer: "Layer 0", t: inst(2, 9).t }, // moved
      { gid: "bob:7", objectType: "Sprite", layer: "Layer 0", t: inst(7, 4).t }, // we lack it
    ]);
    expect(plan.move).toEqual([{ uid: 2, t: { x: 9 } }]);
    expect(plan.create.map((c) => c.gid)).toEqual(["bob:7"]);
    expect(plan.remove).toEqual([3]);
  });

  it("does not re-mark instances already marked for deletion", () => {
    const t = new InstanceTracker("me");
    const mine = [inst(1), inst(2)];
    t.scan("L1", mine);
    t.markRemoteDelete(2, "Alice", "L1");
    expect(t.reconcile(mine, [{ gid: "uid:1", objectType: "Sprite", layer: "Layer 0", t: inst(1).t }]).remove).toEqual([]);
  });
});

describe("z order changes (owner round 8)", () => {
  it("spots reordering, not instances added on top or removed", () => {
    expect(zOrderChanged(["a", "b", "c"], ["a", "b", "c"])).toBe(false);
    expect(zOrderChanged(["a", "b", "c"], ["b", "a", "c"])).toBe(true); // a sent up
    expect(zOrderChanged(["a", "b", "c"], ["a", "b", "c", "d"])).toBe(false); // new on top
    expect(zOrderChanged(["a", "b", "c"], ["a", "c"])).toBe(false); // deleted
    expect(zOrderChanged(["a", "b", "c"], ["d", "a", "b", "c"])).toBe(true); // new at the bottom
  });
});
