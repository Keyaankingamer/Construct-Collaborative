// DEV e2e: Bob drags a box selection on Layout 1; Alice should see it in Bob's colour, then see it go.
// Needs two app copies running (ports 9223 = Alice, 9224 = Bob), both live in the same room, both
// with a project open on "Layout 1". Uses real (trusted) mouse input via CDP, like a user would.
import { WebSocket } from "ws";

async function page(port) {
  const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page" && x.url.includes("editor.construct"));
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
  const ev = async (expr) => (await call("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const mouse = (type, x, y, buttons = 0) => call("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
  return { ev, mouse, close: () => ws.close() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const canvasRect = `(()=>{const e=document.querySelector('.layoutScrollContainer'); const b=e.getBoundingClientRect(); return [b.x,b.y,b.width,b.height]})()`;

const A = await page(9223), B = await page(9224);
const [ax, ay, aw, ah] = await A.ev(canvasRect);
const [bx, by, bw, bh] = await B.ev(canvasRect);
// Alice hovers over her layout so her overlay can map layout ↔ screen coordinates.
for (const [fx, fy] of [[0.3, 0.3], [0.6, 0.5], [0.4, 0.7], [0.5, 0.5]]) {
  await A.mouse("mouseMoved", ax + aw * fx, ay + ah * fy);
  await sleep(80);
}
// Bob drags a box from 20%,20% to 55%,60% of his view.
const sx = bx + bw * 0.2, sy = by + bh * 0.2, ex = bx + bw * 0.55, ey = by + bh * 0.6;
await B.mouse("mouseMoved", sx, sy);
await sleep(100);
await B.mouse("mousePressed", sx, sy, 1);
for (let i = 1; i <= 10; i++) {
  await B.mouse("mouseMoved", sx + ((ex - sx) * i) / 10, sy + ((ey - sy) * i) / 10, 1);
  await sleep(40);
}
await sleep(400);
const during = await A.ev(`(()=>{const m=document.querySelector('.cc-marquee'); return m ? {w: m.style.width, h: m.style.height, color: m.style.getPropertyValue('--c')} : null})()`);
const bobColor = await B.ev(`window.__constructCollab.client.color`);
const bobSaw = await B.ev(`JSON.stringify(window.__constructCollab.client.presence.marquee ?? null)`);
await B.mouse("mouseReleased", ex, ey);
await sleep(500);
const after = await A.ev(`!!document.querySelector('.cc-marquee')`);
const crash = await B.ev(`!!document.querySelector('#crashReportDialog[open]')`);
console.log(JSON.stringify({ during, bobColor, bobSentMarquee: bobSaw, aliceStillShowsBoxAfterRelease: after, bobCrashDialog: crash }, null, 2));
A.close();
B.close();
