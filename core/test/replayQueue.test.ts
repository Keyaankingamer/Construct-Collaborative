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

  it("retries a failed edit, then sets it aside so later edits still apply (D69), until Retry", async () => {
    const q = new ReplayQueue<number>(3); q.push(1); q.push(2);
    const applied: number[] = [];
    const run = (item: number) => { if (item === 1) throw new Error("dialog changed"); applied.push(item); return Promise.resolve("applied" as const); };
    for (let i = 0; i < 2; i++) {
      await q.drain(async (item) => run(item));
      expect(q.paused).toBe(false);
      expect(q.items).toEqual([1, 2]); // retried in place: 2 doesn't overtake it yet
    }
    await q.drain(async (item) => run(item));
    expect(q.paused).toBe(true);
    expect(q.failed).toEqual([1]);
    expect(applied).toEqual([2]);
    expect(q.items).toEqual([]);
    q.push(3);
    q.retry();
    expect(q.items).toEqual([1, 3]);
    await q.drain(async (item) => { applied.push(item); return "applied"; });
    expect(applied).toEqual([2, 1, 3]);
    expect(q.paused).toBe(false);
  });

  it("recovers from a transient failure without a manual retry", async () => {
    const q = new ReplayQueue<string>(); q.push("move to Layer 1");
    await q.drain(async () => "failed"); // the Instances Bar wasn't populated yet
    await q.drain(async () => "applied");
    expect(q.items).toEqual([]);
    expect(q.paused).toBe(false);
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
