// DEV: real (trusted) mouse moves over a webview, e.g. to give the layout overlay mouse samples.
// Usage: node tools/hover.mjs <cdpPort> x,y [x,y …]
import { WebSocket } from "ws";
const [port, ...pts] = process.argv.slice(2);
const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page" && x.url.includes("editor.construct"));
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.once("open", r));
let id = 0;
for (const p of pts) { const [x, y] = p.split(",").map(Number); ws.send(JSON.stringify({ id: ++id, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x, y } })); await new Promise((r) => setTimeout(r, 120)); }
process.exit(0);
