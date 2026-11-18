import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { CORE_VERSION, PROTOCOL_VERSION, type ServerMsg } from "@cc/shared";
import { startServer } from "../src/server.js";

const hello = (id: string) => ({
  t: "hello",
  proto: PROTOCOL_VERSION,
  user: { id, name: id },
  client: { c3Release: "r506.4", edition: "paid", coreVersion: CORE_VERSION, caps: [] },
});

function wsClient(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMsg[] = [];
  const waiters: [(m: ServerMsg) => boolean, (m: ServerMsg) => void][] = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString()) as ServerMsg;
    inbox.push(m);
    for (const w of [...waiters])
      if (w[0](m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w[1](m);
      }
  });
  const next = (pred: (m: ServerMsg) => boolean) =>
    new Promise<ServerMsg>((res, rej) => {
      const hit = inbox.find(pred);
      if (hit) return res(hit);
      waiters.push([pred, res]);
      setTimeout(() => rej(new Error("timeout")), 3000);
    });
  const opened = new Promise((r) => ws.on("open", r));
  return { ws, next, opened, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

async function sseClient(base: string) {
  const { id } = (await (await fetch(`${base}/bridge/open`, { method: "POST" })).json()) as { id: string };
  const ac = new AbortController();
  const res = await fetch(`${base}/bridge/${id}/events`, { signal: ac.signal });
  const reader = res.body!.getReader();
  const inbox: ServerMsg[] = [];
  let buf = "";
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += new TextDecoder().decode(value);
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (chunk.startsWith("data: ")) inbox.push(JSON.parse(chunk.slice(6)));
        }
      }
    } catch {
      /* aborted */
    }
  })();
  const next = async (pred: (m: ServerMsg) => boolean) => {
    for (let i = 0; i < 60; i++) {
      const hit = inbox.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("timeout");
  };
  const send = (m: unknown) => fetch(`${base}/bridge/${id}/send`, { method: "POST", body: JSON.stringify([m]) });
  return { next, send, close: () => ac.abort() };
}

describe("relay server", () => {
  let host: Awaited<ReturnType<typeof startServer>>;
  let bridge: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => {
    host = await startServer({ mode: "host", port: 0, bind: "127.0.0.1", log: () => {} });
    bridge = await startServer({ mode: "bridge", port: 0, upstream: `ws://127.0.0.1:${host.port}/ws`, log: () => {} });
  });
  afterAll(async () => {
    await bridge.close();
    await host.close();
  });

  it("ws, sse and bridged clients share one room", async () => {
    const a = wsClient(`ws://127.0.0.1:${host.port}/ws`);
    await a.opened;
    a.send(hello("A"));
    expect((await a.next((m) => m.t === "welcome")).t).toBe("welcome");

    const b = await sseClient(`http://127.0.0.1:${host.port}`);
    await b.send(hello("B"));
    const wb = (await b.next((m) => m.t === "welcome")) as Extract<ServerMsg, { t: "welcome" }>;
    expect(wb.members.map((m) => m.user.id)).toEqual(["A"]);

    const c = await sseClient(`http://127.0.0.1:${bridge.port}`);
    await c.send(hello("C"));
    const wc = (await c.next((m) => m.t === "welcome")) as Extract<ServerMsg, { t: "welcome" }>;
    expect(wc.members.map((m) => m.user.id).sort()).toEqual(["A", "B"]);

    // presence from C (bridged) reaches A (ws)
    await c.send({ t: "presence", patch: { doc: { kind: "layout", name: "Layout 1" } } });
    const pa = (await a.next((m) => m.t === "presence")) as Extract<ServerMsg, { t: "presence" }>;
    expect(pa.patch.doc?.name).toBe("Layout 1");
    expect(host.room!.memberCount).toBe(3);

    b.close();
    c.close();
    a.ws.close();
  });

  it("serves health", async () => {
    const h = (await (await fetch(`http://127.0.0.1:${host.port}/health`)).json()) as { mode: string };
    expect(h.mode).toBe("host");
  });
});

describe("RoomStore", () => {
  it("saves the room to disk and resumes it after a restart", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-"));
    const s1 = await startServer({ mode: "host", port: 0, dataDir: dir, room: { name: "Saved" }, log: () => {} });
    const c = wsClient(`ws://127.0.0.1:${s1.port}/ws`);
    await c.opened;
    c.send(hello("A"));
    await c.next((m) => m.t === "welcome");
    const hash = "a".repeat(64);
    c.send({ t: "blob.put", hash, mime: "image/png", data: "AAAA" });
    c.send({ t: "op", clientOpId: "x", baseSeq: 0, op: { k: "struct.notice", what: "added layout" } });
    await c.next((m) => m.t === "op");
    c.ws.close();
    await s1.close();
    expect(fs.existsSync(path.join(dir, "room.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "blobs", `${hash}.json`))).toBe(true);

    const s2 = await startServer({ mode: "host", port: 0, dataDir: dir, room: { name: "Saved" }, log: () => {} });
    expect(s2.room!.exportState().head).toBe(1);
    const d = wsClient(`ws://127.0.0.1:${s2.port}/ws`);
    await d.opened;
    d.send(hello("B"));
    const w = (await d.next((m) => m.t === "welcome")) as Extract<ServerMsg, { t: "welcome" }>;
    expect(w.head).toBe(1);
    expect(w.room.id).toBe(s1.room!.id);
    d.send({ t: "blob.get", hash });
    expect((await d.next((m) => m.t === "blob")).t).toBe("blob");
    d.ws.close();
    await s2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
