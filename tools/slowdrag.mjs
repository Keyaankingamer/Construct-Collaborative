// DEV: a slow real (trusted) drag, e.g. painting a long tilemap stroke, optionally running JS mid-way.
//   node tools/slowdrag.mjs <port> <urlSubstring> x1,y1,x2,y2 <ms> [<js to evaluate at the midpoint>]
// NEVER aim it at the layout view of a project you care about: it's real input.
import { WebSocket } from "ws";

const [port, match, coords, msArg, midJs] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const t = targets.find((x) => x.type === "page" && x.url.includes(match));
if (!t) throw new Error(`no page matching "${match}"`);
const ws = new WebSocket(t.webSocketDebuggerUrl, { perMessageDeflate: false });
await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
let id = 0;
const call = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const my = ++id;
    const on = (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id !== my) return;
      ws.off("message", on);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    };
    ws.on("message", on);
    ws.send(JSON.stringify({ id: my, method, params }));
  });
const [x1, y1, x2, y2] = coords.split(",").map(Number);
const ms = Number(msArg || 2000);
const steps = Math.max(2, Math.round(ms / 25));
await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
await call("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
let mid = null;
for (let i = 1; i <= steps; i++) {
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, button: "left", buttons: 1 });
  if (midJs && i === Math.round(steps / 2)) mid = call("Runtime.evaluate", { expression: midJs, awaitPromise: true, returnByValue: true });
  await new Promise((r) => setTimeout(r, ms / steps));
}
await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
if (mid) console.log("mid:", JSON.stringify((await mid).result?.value));
console.log("slow-dragged", x1, y1, "->", x2, y2, "in", ms, "ms");
ws.close();
