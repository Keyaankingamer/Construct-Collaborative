// UNVERIFIED_UI: every clipboard below is a synthetic, ASSUMED format. These are transaction
// and validation tests, not proof that Construct emits or accepts the proposed clipboard.
import { describe, expect, it, vi } from "vitest";
import { parseClientMsg, type TilemapOp } from "@cc/shared";
import { inspectTilemapClipboard, mergeTilemapClipboard, replaceTilemap, type TilemapCopy, type TilemapSwapPorts, type TilemapSwapStage } from "../src/features/experimental/tilemapModel.js";
import { InstanceTracker } from "../src/features/instances.js";

const clip = (uid: number, tiles: string, extra = {}) => JSON.stringify({ "is-c3-clipboard-data": true, type: "world-instances", instances: [{ uid, type: "Terrain", tilemap: { tiles }, ...extra }] });
const op: TilemapOp = { k: "inst.tilemap", objectType: "Terrain", layout: "L1", gid: "uid:7", clipboard: clip(7, "new") };
const fp = (tiles: string) => inspectTilemapClipboard(clip(7, tiles)).fingerprint;

function scene() {
  const copies = new Map<number, TilemapCopy>([[7, { uid: 7, objectType: "Terrain", layout: "L1", fingerprint: fp("old") }]]);
  const ports: TilemapSwapPorts = {
    current: () => true,
    target: () => 7,
    read: async (uid) => copies.get(uid) ?? null,
    paste: vi.fn(async () => { copies.set(9, { uid: 9, objectType: "Terrain", layout: "L1", fingerprint: fp("new") }); return [9]; }),
    prepare: vi.fn(() => true),
    deleteOld: vi.fn(async (uid) => copies.delete(uid)),
    commit: vi.fn(),
  };
  return { copies, ports, stage: {} as TilemapSwapStage };
}

describe("assumed tilemap clipboard validation", () => {
  it("fingerprints tile content while ignoring UID, transform and unrelated instance values", () => {
    expect(inspectTilemapClipboard(clip(1, "data", { x: 123, instanceVariables: { health: 7 } })).fingerprint)
      .toBe(inspectTilemapClipboard(clip(2, "data", { x: 456 })).fingerprint);
    expect(fp("a")).not.toBe(fp("b"));
  });
  it("merges only tiles into the receiver's own instance envelope", () => {
    const base = clip(50, "old", { instanceVariables: { health: 22 }, behaviors: [{ name: "Solid" }], x: 60 });
    const source = clip(7, "new", { instanceVariables: { health: 99 }, x: 10 });
    const merged = JSON.parse(mergeTilemapClipboard(base, source)).instances[0];
    expect(merged).toEqual({ uid: 50, type: "Terrain", tilemap: { tiles: "new" }, instanceVariables: { health: 22 }, behaviors: [{ name: "Solid" }], x: 60 });
  });
  it("rejects events, multiple instances, missing tile data, and mismatched schemas", () => {
    expect(() => inspectTilemapClipboard('{"is-c3-clipboard-data":true,"type":"events","items":[]}')).toThrow();
    const data = JSON.parse(clip(7, "new")); data.instances.push(data.instances[0]);
    expect(() => inspectTilemapClipboard(JSON.stringify(data))).toThrow();
    expect(() => inspectTilemapClipboard(clip(7, "new", { tilemap: null }))).toThrow();
    expect(() => mergeTilemapClipboard(clip(7, "new"), clip(8, "new", { tileData: "also" }))).toThrow();
  });
  it("enforces size and required fields on the new wire op", () => {
    const msg = { t: "op", baseSeq: 0, clientOpId: "x", op };
    expect(parseClientMsg(msg)).not.toBeNull();
    expect(parseClientMsg({ ...msg, op: { ...op, clipboard: "x".repeat(2_000_001) } })).toBeNull();
    expect(parseClientMsg({ ...msg, op: { ...op, layout: null } })).toBeNull();
  });
});

describe("tilemap replacement transaction (mock adapter, no live UI)", () => {
  it("copies and verifies data before deletion, then remaps exactly once", async () => {
    const { ports, stage } = scene();
    expect(await replaceTilemap(op, stage, ports)).toBe(true);
    expect(ports.commit).toHaveBeenCalledWith(7, 9);
    expect(await replaceTilemap(op, stage, ports)).toBe(true);
    expect(ports.paste).toHaveBeenCalledTimes(1);
    expect(ports.deleteOld).toHaveBeenCalledTimes(1);
  });
  it("does nothing when the receiver already has the requested tiles", async () => {
    const { ports, copies, stage } = scene(); copies.get(7)!.fingerprint = fp("new");
    expect(await replaceTilemap(op, stage, ports)).toBe(true);
    expect(ports.paste).not.toHaveBeenCalled();
    expect(ports.deleteOld).not.toHaveBeenCalled();
  });
  it.each(["wrong tiles", "wrong type", "wrong layout"])("keeps the old instance when the pasted copy has %s", async (failure) => {
    const { ports, stage, copies } = scene();
    ports.paste = vi.fn(async () => {
      copies.set(9, { uid: 9, fingerprint: failure === "wrong tiles" ? fp("wrong") : fp("new"), objectType: failure === "wrong type" ? "Sprite" : "Terrain", layout: failure === "wrong layout" ? "L2" : "L1" });
      return [9];
    });
    expect(await replaceTilemap(op, stage, ports)).toBe(false);
    expect(ports.deleteOld).not.toHaveBeenCalled();
    expect(copies.has(7)).toBe(true);
  });
  it("resumes a failed delete without pasting another copy", async () => {
    const { ports, stage } = scene(); ports.deleteOld = vi.fn(async () => false);
    expect(await replaceTilemap(op, stage, ports)).toBe(false);
    ports.deleteOld = vi.fn(async () => true);
    expect(await replaceTilemap(op, stage, ports)).toBe(true);
    expect(ports.paste).toHaveBeenCalledTimes(1);
    expect(ports.commit).toHaveBeenCalledTimes(1);
  });
  it("does not delete or repeatedly paste after an ambiguous multi-instance result", async () => {
    const { ports, stage } = scene(); ports.paste = vi.fn(async () => [9, 10]);
    expect(await replaceTilemap(op, stage, ports)).toBe(false);
    expect(await replaceTilemap(op, stage, ports)).toBe(false);
    expect(ports.paste).toHaveBeenCalledTimes(1);
    expect(ports.deleteOld).not.toHaveBeenCalled();
  });
  it("cancels before deletion when the project changes", async () => {
    const { ports, stage } = scene(); let current = true;
    const paste = ports.paste;
    ports.current = () => current;
    ports.paste = async () => { const ids = await paste(); current = false; return ids; };
    expect(await replaceTilemap(op, stage, ports)).toBe(false);
    expect(ports.deleteOld).not.toHaveBeenCalled();
  });
  it("retains gid identity and suppresses create/delete echoes after replacing a UID", () => {
    const tracker = new InstanceTracker("me");
    const old = { uid: 7, layout: "L1", layer: "Layer 0", objectType: "Terrain", t: { x: 0, y: 0, w: 32, h: 32, angle: 0 } };
    tracker.scan("L1", [old]);
    const replacement = { ...old, uid: 9 };
    tracker.replace("uid:7", 7, replacement);
    expect(tracker.uidOf("uid:7")).toBe(9);
    expect(tracker.scan("L1", [replacement])).toEqual([]);
  });
});
