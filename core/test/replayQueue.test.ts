import { describe, expect, it } from "vitest";
import { ReplayQueue } from "../src/features/replayQueue.js";

describe("ordered settings replay", () => {
  it("keeps a layout value behind its pending variable definition", async () => {
    const q = new ReplayQueue<string>();
    q.push("define health"); q.push("set health=75");
    const applied: string[] = [];
    await q.drain(async () => "wait");
    expect(q.items).toEqual(["define health", "set health=75"]);
    await q.drain(async (item) => { applied.push(item); return "applied"; });
    expect(applied).toEqual(["define health", "set health=75"]);
  });

  it("retains a failed edit and its successors until an explicit retry", async () => {
    const q = new ReplayQueue<number>(); q.push(1); q.push(2);
    await q.drain(async () => { throw new Error("dialog changed"); });
    expect(q.paused).toBe(true);
    expect(q.items).toEqual([1, 2]);
    await q.drain(async () => "applied");
    expect(q.items).toEqual([1, 2]);
    q.paused = false;
    await q.drain(async () => "applied");
    expect(q.items).toEqual([]);
  });

  it("accepts arrivals during replay without overwriting them or running concurrently", async () => {
    const q = new ReplayQueue<number>(); q.push(1);
    const applied: number[] = [];
    await q.drain(async (item) => {
      applied.push(item);
      if (item === 1) {
        q.push(2);
        await q.drain(async () => { throw new Error("must not run"); });
      }
      return "applied";
    });
    expect(applied).toEqual([1, 2]);
    expect(q.paused).toBe(false);
  });

  it("does not remove a new project's work when an old replay finishes", async () => {
    const q = new ReplayQueue<string>(); q.push("old project");
    await q.drain(async (_, current) => {
      q.clear(); q.push("new project");
      expect(current()).toBe(false);
      return "applied";
    });
    expect(q.items).toEqual(["new project"]);
  });
});
