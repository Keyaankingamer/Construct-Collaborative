import { describe, expect, it, vi } from "vitest";
import { deleteThroughSelection, type DeleteAdapter, type DeleteTarget } from "../src/features/instanceDelete.js";

function scene() {
  let target: DeleteTarget | null = { uid: 7, objectType: "Sprite", layout: "L1" };
  const adapter: DeleteAdapter = {
    find: () => target,
    select: vi.fn(() => true),
    selected: () => ({ uid: 7, objectType: "Sprite" }),
    erase: vi.fn(() => { target = null; }),
    wait: vi.fn(async () => {}),
  };
  return adapter;
}

describe("remote delete validation", () => {
  it("deletes the exact target once and verifies it disappeared", async () => {
    const a = scene();
    expect(await deleteThroughSelection(7, "L1", a)).toBe(true);
    expect(a.erase).toHaveBeenCalledTimes(1);
    expect(await deleteThroughSelection(7, "L1", a)).toBe(true);
    expect(a.erase).toHaveBeenCalledTimes(1);
  });

  it("never deletes an instance from a different layout", async () => {
    const a = scene();
    expect(await deleteThroughSelection(7, "L2", a)).toBe(false);
    expect(a.select).not.toHaveBeenCalled();
    expect(a.erase).not.toHaveBeenCalled();
  });

  it.each([{ uid: 8, objectType: "Sprite" }, { uid: 7, objectType: "Text" }, null])("rejects an unconfirmed selection: %j", async (selection) => {
    const a = scene(); a.selected = () => selection;
    expect(await deleteThroughSelection(7, "L1", a)).toBe(false);
    expect(a.erase).not.toHaveBeenCalled();
  });

  it("keeps the fallback when the editor ignores Delete", async () => {
    const a = scene(); a.erase = vi.fn();
    expect(await deleteThroughSelection(7, "L1", a)).toBe(false);
    expect(a.erase).toHaveBeenCalledTimes(1);
    expect(a.wait).toHaveBeenCalledTimes(5);
  });

  it("handles SDK failures without leaking an editor error", async () => {
    const a = scene(); a.find = () => { throw new Error("project closed"); };
    expect(await deleteThroughSelection(7, "L1", a)).toBe(false);
    expect(a.erase).not.toHaveBeenCalled();
  });
});
