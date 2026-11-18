// Build everything:  node tools/build.mjs [--watch] [--icons]
//   dist/construct-collab-bridge.c3addon   the bridge addon (also embedded in the app's core)
//   app/dist/core.js                       in-editor core + crash guard, injected by the app
//   app/dist/web/                          the app's home window
//   server/dist/cli.js, dist/npm/          headless host (`npx construct-collab host`), optional
// Then `npm run app:build` packages the desktop app with Tauri (installer in app/src-tauri/target/release/bundle/).
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const watch = process.argv.includes("--watch");
const icons = process.argv.includes("--icons");
const r = (...p) => path.join(root, ...p);

const common = {
  bundle: true,
  logLevel: "info",
  sourcemap: false,
  alias: { "@cc/shared": r("shared/src/index.ts") },
  // Windows: WebView2 (Chromium). macOS: WKWebView (Safari 16+).
  target: ["chrome116", "safari16"],
  legalComments: "none",
};

// ---------------------------------------------------------------- icons (tiny PNG encoder)
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [R, G, B, A] = pixel(x / size, y / size);
      raw.set([R, G, B, A], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
function iconPixel(u, v) {
  const inRound = (() => {
    const rr = 0.22, cx = Math.min(Math.max(u, rr), 1 - rr), cy = Math.min(Math.max(v, rr), 1 - rr);
    return Math.hypot(u - cx, v - cy) <= rr;
  })();
  if (!inRound) return [0, 0, 0, 0];
  const d1 = Math.hypot(u - 0.4, v - 0.42), d2 = Math.hypot(u - 0.64, v - 0.6);
  if (d2 < 0.2) return [229, 72, 77, 255];
  if (d1 < 0.2) return [0, 144, 255, 255];
  return [43, 43, 43, 255];
}

// ---------------------------------------------------------------- zip (store, no compression)
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nb = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nb.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nb, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(0, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(0, 30); c.writeUInt32LE(0, 34); c.writeUInt32LE(0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, nb);
    offset += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const walk = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join("/")]));


// ---------------------------------------------------------------- addon (.c3addon = zip of addon/)
function buildAddon() {
  const addonFiles = walk(r("addon"));
  const listed = JSON.parse(fs.readFileSync(r("addon/addon.json"), "utf8"))["file-list"];
  const missing = listed.filter((f) => !addonFiles.includes(f));
  if (missing.length) throw new Error(`addon.json file-list references missing files: ${missing}`);
  const data = zip(listed.map((f) => [f, fs.readFileSync(r("addon", f))]));
  fs.mkdirSync(r("dist"), { recursive: true });
  fs.writeFileSync(r("dist/construct-collab-bridge.c3addon"), data);
  return data;
}

// ---------------------------------------------------------------- npm package for the headless host
function packageNpm() {
  const npmDir = r("dist/npm");
  fs.mkdirSync(npmDir, { recursive: true });
  fs.copyFileSync(r("server/dist/cli.js"), path.join(npmDir, "cli.js"));
  fs.copyFileSync(r("LICENSE"), path.join(npmDir, "LICENSE"));
  const version = JSON.parse(fs.readFileSync(r("server/package.json"), "utf8")).version;
  const pkg = {
    name: "construct-collab",
    version,
    description: "Headless host for Construct Collab rooms (live collaboration for the Construct 3 editor, unofficial).",
    type: "module",
    bin: { "construct-collab": "cli.js" },
    files: ["cli.js", "README.md", "LICENSE"],
    engines: { node: ">=20" },
    keywords: ["construct3", "construct", "collaboration", "gamedev"],
    license: "MIT",
  };
  fs.writeFileSync(path.join(npmDir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  fs.writeFileSync(
    path.join(npmDir, "README.md"),
    `# construct-collab\n\nRun a Construct Collab room without the desktop app (e.g. on an always-on PC or server):\n\n\`\`\`\nnpx construct-collab host --name "My game" [--password <pw>]\n\`\`\`\n\nTeammates join from the Construct Collab app with one of the printed addresses (LAN, Tailscale or\nRadmin VPN IP). Most people don't need this: the app can host a room itself.\nUnofficial third-party tool, not affiliated with Scirra.\n`,
  );
}

// ---------------------------------------------------------------- bundles
const addonB64 = buildAddon().toString("base64");
const builds = [
  {
    ...common,
    entryPoints: [r("server/src/cli.ts")],
    outfile: r("server/dist/cli.js"),
    platform: "node",
    format: "esm",
    target: ["node20"],
    external: ["bufferutil", "utf-8-validate"],
    // (cli.ts carries its own shebang, which esbuild keeps on line 1)
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  },
  {
    ...common,
    entryPoints: [r("core/src/index.ts")],
    outfile: r("app/dist/core.js"),
    format: "iife",
    platform: "browser",
    define: { __ADDON_B64__: JSON.stringify(addonB64) },
    // Lets the crash guard recognise our stack frames (core/src/guard.ts).
    footer: { js: "//# sourceURL=cc://construct-collab/core.js" },
  },
  { ...common, entryPoints: [r("app/web/home.ts")], outfile: r("app/dist/web/home.js"), format: "iife", platform: "browser" },
];

function copyStatic() {
  fs.mkdirSync(r("app/dist/web"), { recursive: true });
  fs.copyFileSync(r("app/web/index.html"), r("app/dist/web/index.html"));
  // Tauri's build script needs core.js to exist (include_str!) even before the first build.
  if (!fs.existsSync(r("app/dist/core.js"))) fs.writeFileSync(r("app/dist/core.js"), "");
}

// Source image for `tauri icon` (generates app/src-tauri/icons/*): node tools/build.mjs --icons
if (icons) {
  fs.writeFileSync(r("app/src-tauri/app-icon.png"), png(1024, iconPixel));
  console.log("wrote app/src-tauri/app-icon.png; now run: npx tauri icon app/src-tauri/app-icon.png -o app/src-tauri/icons");
}

if (watch) {
  copyStatic();
  for (const b of builds) {
    const ctx = await esbuild.context({ ...b, plugins: [{ name: "static", setup: (bb) => bb.onEnd(() => { try { copyStatic(); } catch (e) { console.error(e); } }) }] });
    await ctx.watch();
  }
} else {
  copyStatic();
  await Promise.all(builds.map((b) => esbuild.build(b)));
  packageNpm();
  console.log("built: dist/construct-collab-bridge.c3addon, app/dist/ (core + home), server/dist/cli.js, dist/npm/");
}
