import { describe, expect, it, vi } from "vitest";
import { RoomCore, type Out } from "../src/room.js";
import { CORE_VERSION, PROTOCOL_VERSION, type C3Edition, type ClientMsg, type Op } from "../src/protocol.js";

const hello = (id: string, edition: C3Edition = "paid", extra: Partial<Extract<ClientMsg, { t: "hello" }>> = {}): ClientMsg => ({
  t: "hello",
  proto: PROTOCOL_VERSION,
  user: { id, name: id },
  client: { c3Release: "r506.4", edition, coreVersion: CORE_VERSION, caps: [] },
  ...extra,
});
const msgs = (outs: Out[], t: string) => outs.filter((o) => o.msg.t === t);

function join(room: RoomCore, sid: string, edition: C3Edition = "paid") {
  room.connect(sid);
  return room.handle(sid, hello(sid, edition), 0);
}

describe("RoomCore hello rules", () => {
  it("welcomes first member as host and assigns distinct colours", () => {
    const room = new RoomCore();
    const a = join(room, "A");
    const b = join(room, "B");
    const wa = msgs(a, "welcome")[0].msg as any;
    const wb = msgs(b, "welcome")[0].msg as any;
    expect(wa.you.role).toBe("host");
    expect(wb.you.role).toBe("editor");
    expect(wa.you.color).not.toBe(wb.you.color);
    expect(wb.members.map((m: any) => m.sessionId)).toEqual(["A"]);
  });
  it("rejects guests unless allowed", () => {
    expect(msgs(join(new RoomCore(), "G", "guest"), "reject")).toHaveLength(1);
    expect(msgs(join(new RoomCore({ allowGuests: true }), "G", "guest"), "welcome")).toHaveLength(1);
  });
  it("requires the same Construct tier", () => {
    const room = new RoomCore();
    join(room, "A", "paid");
    const r = msgs(join(room, "B", "free"), "reject")[0].msg as any;
    expect(r.reason).toBe("edition-mismatch");
    expect(msgs(join(room, "C", "unknown"), "welcome")).toHaveLength(1);
  });
  it("takes the tier from who is in the room now, not the first joiner for good", () => {
    const room = new RoomCore({ allowGuests: true });
    join(room, "A", "free"); // A's account misread while Construct loaded…
    join(room, "C", "unknown"); // (the room doesn't empty)
    room.disconnect("A");
    expect(msgs(join(room, "A2", "guest"), "welcome")).toHaveLength(1); // …then A rejoined with the right one
    expect(msgs(join(room, "B", "guest"), "welcome")).toHaveLength(1);
    expect((msgs(join(room, "D", "free"), "reject")[0].msg as any).reason).toBe("edition-mismatch");
    // a member's own replacement session doesn't count against them
    const r2 = new RoomCore({ allowGuests: true });
    join(r2, "X", "free");
    join(r2, "Y", "free");
    r2.connect("Y2");
    const again = r2.handle("Y2", { ...(hello("Y2", "free") as Extract<ClientMsg, { t: "hello" }>), user: { id: "Y", name: "Y" } }, 0);
    expect(msgs(again, "welcome")).toHaveLength(1);
  });
  it("enforces max members (5 by default)", () => {
    const room = new RoomCore();
    for (const s of ["1", "2", "3", "4", "5"]) join(room, s);
    expect((msgs(join(room, "6"), "reject")[0].msg as any).reason).toBe("full");
  });
  it("checks the room secret", () => {
    const room = new RoomCore({ secret: "pw" });
    room.connect("A");
    expect((room.handle("A", hello("A"), 0)[0].msg as any).reason).toBe("secret");
    expect(room.handle("A", hello("A", "paid", { secret: "pw" }), 0)[0].msg.t).toBe("welcome");
  });
  it("same collab user in two tabs keeps one colour; shared C3 account is irrelevant", () => {
    const room = new RoomCore();
    room.connect("tab1");
    room.connect("tab2");
    const c1 = (room.handle("tab1", hello("userX"), 0)[0].msg as any).you.color;
    const c2 = (room.handle("tab2", hello("userX"), 0)[0].msg as any).you.color;
    expect(c1).toBe(c2);
  });
});

describe("RoomCore ops", () => {
  it("transforms concurrent event ops and acks the sender", () => {
    const room = new RoomCore();
    join(room, "A");
    join(room, "B");
    const a = room.handle("A", { t: "op", clientOpId: "a1", baseSeq: 0, op: { k: "ev.insert", sheet: "S", path: [0], items: [{}] } }, 0);
    expect((a[0].msg as any).seq).toBe(1);
    const b = room.handle("B", { t: "op", clientOpId: "b1", baseSeq: 0, op: { k: "ev.delete", sheet: "S", path: [0], count: 1 } }, 0);
    const m = b[0].msg as any;
    expect(m.op.path).toEqual([1]); // shifted past A's insert
    expect(m.clientOpId).toBe("b1");
  });
  it("rejects image ops without the lock and accepts with it", () => {
    const room = new RoomCore();
    join(room, "A");
    const op: Op = { k: "img.replace", objectType: "Player", animations: [] };
    expect(room.handle("A", { t: "op", clientOpId: "x", baseSeq: 0, op }, 0)[0].msg.t).toBe("op.reject");
    room.handle("A", { t: "lock.acquire", key: "img:Player" }, 0);
    expect(room.handle("A", { t: "op", clientOpId: "y", baseSeq: 0, op }, 0)[0].msg.t).toBe("op");
  });
  it("collapses successive moves of one object in the log, not other changes (D60)", () => {
    const room = new RoomCore();
    join(room, "A");
    const mv = (gid: string, t: Record<string, number>, id: string) =>
      room.handle("A", { t: "op", clientOpId: id, baseSeq: 0, op: { k: "inst.transform", layout: "L", gid, t } }, 0);
    const out = mv("g1", { x: 1, y: 1 }, "1");
    expect((out[0].msg as any).op.t).toEqual({ x: 1, y: 1 }); // broadcast as sent
    mv("g1", { x: 2 }, "2");
    mv("g2", { x: 9 }, "3");
    mv("g1", { x: 3 }, "4");
    room.handle("A", { t: "op", clientOpId: "5", baseSeq: 0, op: { k: "inst.layer", layout: "L", gid: "g1", layer: "B" } }, 0);
    mv("g1", { x: 4 }, "6");
    const log = room.exportState().log.map((e) => e.op as any);
    expect(log.map((o) => `${o.k}:${o.gid}:${JSON.stringify(o.t ?? o.layer)}`)).toEqual([
      'inst.transform:g2:{"x":9}',
      'inst.transform:g1:{"x":3,"y":1}', // 1 → 2 → 3 merged, y kept
      'inst.layer:g1:"B"',
      'inst.transform:g1:{"x":4}', // after another change: kept apart
    ]);
  });
  it("replays missed ops on reconnect", () => {
    const room = new RoomCore();
    join(room, "A");
    room.handle("A", { t: "op", clientOpId: "1", baseSeq: 0, op: { k: "struct.notice", what: "x" } }, 0);
    room.connect("B");
    const out = room.handle("B", hello("B", "paid", { lastSeq: 0 }), 0);
    expect(msgs(out, "op")).toHaveLength(1);
  });
});

describe("RoomCore locks", () => {
  it("grants, denies, releases on disconnect and expires", () => {
    const room = new RoomCore();
    join(room, "A");
    join(room, "B");
    expect(room.handle("A", { t: "lock.acquire", key: "k", ttlMs: 5000 }, 0)[0].msg).toEqual({ t: "lock", key: "k", holder: "A" });
    expect(room.handle("B", { t: "lock.acquire", key: "k" }, 100)[0].msg.t).toBe("lock.denied");
    expect(room.tick(6000)[0].msg).toEqual({ t: "lock", key: "k", holder: null });
    room.handle("B", { t: "lock.acquire", key: "k" }, 7000);
    const out = room.disconnect("B");
    expect(out.some((o) => o.msg.t === "lock" && (o.msg as any).holder === null)).toBe(true);
  });
});

describe("RoomCore restarts and persistence", () => {
  const op: Op = { k: "ev.insert", sheet: "S", path: [0], items: [{ eventType: "comment", text: "x" }] };
  const submit = (room: RoomCore, sid: string, id: string, baseSeq: number) =>
    room.handle(sid, { t: "op", clientOpId: id, baseSeq, op }, 0);

  it("exports and imports the op log so reconnecting clients get replays", () => {
    const a = new RoomCore({ id: "room1" });
    join(a, "A");
    submit(a, "A", "1", 0);
    submit(a, "A", "2", 1);
    const b = new RoomCore();
    b.importState(JSON.parse(JSON.stringify(a.exportState())), a.blobEntries());
    expect(b.id).toBe("room1");
    b.connect("A2");
    const out = b.handle("A2", hello("A", "paid", { lastSeq: 1, roomId: "room1" }), 0);
    expect((msgs(out, "welcome")[0].msg as any).head).toBe(2);
    expect(msgs(out, "op").map((o) => (o.msg as any).seq)).toEqual([2]);
  });

  it("asks for a resync when the client is ahead of a restarted host", () => {
    const room = new RoomCore({ id: "r" });
    room.connect("A");
    const out = room.handle("A", hello("A", "paid", { lastSeq: 7, roomId: "r" }), 0);
    expect(msgs(out, "resync")).toHaveLength(1);
  });

  it("ignores lastSeq from a different room", () => {
    const a = new RoomCore({ id: "one" });
    join(a, "A");
    submit(a, "A", "1", 0);
    a.connect("B");
    const out = a.handle("B", hello("B", "paid", { lastSeq: 0, roomId: "other" }), 0);
    expect(msgs(out, "op")).toHaveLength(0);
    expect(msgs(out, "resync")).toHaveLength(0);
  });

  it("counts persistent changes", () => {
    const room = new RoomCore();
    join(room, "A");
    const c0 = room.changes;
    submit(room, "A", "1", 0);
    room.handle("A", { t: "blob.put", hash: "h", mime: "image/png", data: "AAAA" }, 0);
    expect(room.changes).toBe(c0 + 2);
  });
});

describe("RoomCore late join (D17)", () => {
  it("sends the latest images per object type to fresh joiners only", () => {
    const room = new RoomCore({ id: "r" });
    join(room, "A");
    room.handle("A", { t: "lock.acquire", key: "img:Player" }, 0);
    const img = (n: number): Op => ({ k: "img.replace", objectType: "Player", animations: [{ name: `v${n}`, speed: 1, loop: true, pingPong: false, repeatCount: 0, repeatTo: 0, frames: [] }] });
    room.handle("A", { t: "op", clientOpId: "1", baseSeq: 0, op: img(1) }, 0);
    room.handle("A", { t: "op", clientOpId: "2", baseSeq: 1, op: img(2) }, 0);
    room.connect("B");
    const fresh = msgs(room.handle("B", hello("B"), 0), "op");
    expect(fresh).toHaveLength(1);
    expect(((fresh[0].msg as any).op.animations[0].name)).toBe("v2");
    room.connect("C");
    const back = msgs(room.handle("C", hello("C", "paid", { lastSeq: 2, roomId: "r" }), 0), "op");
    expect(back).toHaveLength(0);
  });
});

describe("RoomCore profile updates (colour/name in place)", () => {
  it("changes colour without rejoining and keeps colours unique", () => {
    const room = new RoomCore();
    join(room, "A");
    join(room, "B");
    const blue = "#8E4EC6"; // purple: free (A and B got red and blue when they joined)
    // A takes purple
    const a = room.handle("A", { t: "profile", name: "Alice", color: blue }, 0);
    expect((msgs(a, "member")[0].msg as any).member.user).toMatchObject({ name: "Alice", color: blue });
    // B asks for purple too: gets another colour, and everyone is told
    const b = room.handle("B", { t: "profile", name: "Bob", color: blue }, 0);
    const mb = msgs(b, "member")[0];
    expect((mb.target as any).all).toBe(true);
    expect((mb.msg as any).member.user.color).not.toBe(blue);
    // B asks for a free colour: gets it
    const b2 = room.handle("B", { t: "profile", name: "Bob", color: "#46A758" }, 0);
    expect((msgs(b2, "member")[0].msg as any).member.user.color).toBe("#46A758");
  });
  it("a reconnecting user isn't blocked by their own old session's colour", () => {
    const room = new RoomCore();
    room.connect("A1");
    room.handle("A1", hello("alice", "paid", { user: { id: "alice", name: "Alice", color: "#0090FF" } }), 0);
    room.connect("A2");
    const w = msgs(room.handle("A2", hello("alice", "paid", { user: { id: "alice", name: "Alice", color: "#E5484D" } }), 0), "welcome")[0].msg as any;
    expect(w.you.color).toBe("#E5484D");
  });
});

describe("RoomCore storage and capabilities (owner round 14)", () => {
  it("makes room for a new blob by dropping versions nothing needs any more (D78)", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const room = new RoomCore({ blobLimitBytes: 100 });
      join(room, "A");
      const put = (hash: string) => room.handle("A", { t: "blob.put", hash, mime: "text/plain", data: "x".repeat(40) }, 0);
      const file = (hash: string, id: string) =>
        room.handle("A", { t: "op", clientOpId: id, baseSeq: 0, op: { k: "file.put", kind: "script", name: "main.js", path: "scripts/main.js", hash, size: 40, mime: "text/plain" } as Op }, 0);
      put("h1"); file("h1", "1");
      put("h2"); file("h2", "2"); // a newer version of the same script: h1 is unreferenced now
      expect(msgs(put("h3"), "notice")).toHaveLength(1); // full, and h1 is too recent to drop
      vi.setSystemTime(11 * 60_000);
      expect(msgs(put("h3"), "notice")).toHaveLength(0);
      const get = (hash: string) => room.handle("A", { t: "blob.get", hash }, 0)[0].msg.t;
      expect([get("h1"), get("h2"), get("h3")]).toEqual(["blob.missing", "blob", "blob"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("updates a member's capabilities while in the room (D75)", () => {
    const room = new RoomCore();
    join(room, "A");
    const out = room.handle("A", { t: "caps", caps: ["layout", "structure"] }, 0);
    expect((msgs(out, "member")[0].msg as any).member.client.caps).toEqual(["layout", "structure"]);
  });
});
