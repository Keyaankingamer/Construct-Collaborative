// DEV: drive the running desktop app's webviews over the Chrome DevTools Protocol (Windows/WebView2).
// Start the app with remote debugging, e.g. in Git Bash:
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 app/src-tauri/target/debug/construct-collab.exe
// Then:
//   node tools/cdp.mjs 9223 list
//   node tools/cdp.mjs 9223 eval <urlSubstring> "<js expression>"     (awaits promises, prints JSON)
//   node tools/cdp.mjs 9223 shot <urlSubstring> <out.png>
//   node tools/cdp.mjs 9223 key <urlSubstring> F5                     (trusted key press)
//   node tools/cdp.mjs 9223 console <urlSubstring> [seconds]          (reload + print console)
import { WebSocket } from "ws";
import fs from "node:fs";

const [port, cmd, match, arg] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
if (cmd === "list") {
  for (const t of targets) console.log(t.type.padEnd(8), t.url);
  process.exit(0);
}
const t = targets.find((x) => x.type === "page" && x.url.includes(match));
if (!t) {
  console.error(`no page matching "${match}". Pages:`, targets.map((x) => x.url));
  process.exit(1);
}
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

if (cmd === "eval") {
  const r = await call("Runtime.evaluate", { expression: arg, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) console.error("EXCEPTION:", r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  else console.log(JSON.stringify(r.result.value, null, 2));
} else if (cmd === "key") {
  // A real (trusted) key press, e.g.: node tools/cdp.mjs 9223 key editor.construct F5
  // modifiers as a prefix: ctrl+z, shift+ArrowDown, ctrl+shift+s (CDP bitmask: alt 1, ctrl 2, meta 4, shift 8)
  const parts = arg.split("+");
  const key = parts.pop() || "+";
  const modifiers = parts.reduce((m, p) => m | ({ alt: 1, ctrl: 2, meta: 4, cmd: 4, shift: 8 }[p.toLowerCase()] ?? 0), 0);
  const vk = { F5: 116, F6: 117, Escape: 27, Enter: 13, Delete: 46, Backspace: 8, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 }[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
  for (const type of ["rawKeyDown", "keyUp"]) await call("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  console.log("pressed", arg);
} else if (cmd === "click") {
  // A real (trusted) mouse click in the middle of the first element matching a CSS selector.
  // NEVER use this on Construct's layout view canvas (synthetic input there crashes the editor).
  const r = await call("Runtime.evaluate", { expression: `(()=>{const e=document.querySelector(${JSON.stringify(arg)}); if(!e) return null; const b=e.getBoundingClientRect(); return [b.x+b.width/2, b.y+b.height/2]})()`, returnByValue: true });
  const p = r.result.value;
  if (!p) throw new Error(`no element for ${arg}`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type, x: p[0], y: p[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  console.log("clicked", arg, p);
} else if (cmd === "clickxy" || cmd === "dblxy") {
  // Real (trusted) click / double-click at "x,y" (CSS px), e.g. on the layout view to insert objects.
  const [x, y] = arg.split(",").map(Number);
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (let n = 1; n <= (cmd === "dblxy" ? 2 : 1); n++) {
    await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: n });
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: n });
  }
  console.log(cmd, x, y);
} else if (cmd === "hover") {
  // Real (trusted) mouse move to "x,y" (CSS px), no button.
  const [x, y] = arg.split(",").map(Number);
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  console.log("hovered", x, y);
} else if (cmd === "drag") {
  // Real drag "x1,y1,x2,y2" in 12 steps (e.g. moving an object on the layout).
  const [x1, y1, x2, y2] = arg.split(",").map(Number);
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
  await call("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 12; i++) {
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12, button: "left", buttons: 1 });
    await new Promise((r) => setTimeout(r, 30));
  }
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
  console.log("dragged", x1, y1, "->", x2, y2);
} else if (cmd === "type") {
  // Real (trusted) text input into the focused element.
  await call("Input.insertText", { text: arg });
  console.log("typed", arg);
} else if (cmd === "console") {
  // Reload the page and print console output / exceptions for `arg` seconds (default 10).
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.method === "Runtime.consoleAPICalled") console.log(`[${m.params.type}]`, m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 400));
    if (m.method === "Runtime.exceptionThrown") console.log("[exception]", m.params.exceptionDetails.exception?.description?.slice(0, 400) ?? m.params.exceptionDetails.text);
    if (m.method === "Log.entryAdded") console.log(`[log:${m.params.entry.level}]`, m.params.entry.text.slice(0, 400), m.params.entry.url ?? "");
  });
  await call("Runtime.enable");
  await call("Log.enable");
  await call("Page.reload");
  await new Promise((r) => setTimeout(r, Number(arg || 10) * 1000));
} else if (cmd === "shot") {
  const r = await call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(arg, Buffer.from(r.data, "base64"));
  console.log("saved", arg);
}
ws.close();
