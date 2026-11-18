#!/usr/bin/env node
// construct-collab host   [--port 47800] [--name "My game"] [--password pw] [--max 5] [--allow-guests] [--bind 0.0.0.0] [--data <dir>]
// construct-collab bridge --upstream <host-ip[:port]> [--port 47801]
// construct-collab        (no arguments, e.g. double-clicking the Windows exe): asks a few questions, then hosts.
//
// Dev flags (both modes): --serve <urlPrefix>=<dir>   e.g. --serve /addon/=addon
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { DEFAULT_PORT } from "@cc/shared";
import { startServer } from "./server.js";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const multi = (name: string) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));

const USAGE = `Construct Collab server

Usage:
  construct-collab host   [--port ${DEFAULT_PORT}] [--name "My game"] [--password <pw>] [--max 5] [--data <dir>]
  construct-collab bridge --upstream <host-ip>[:port] [--port ${DEFAULT_PORT + 1}]
  construct-collab        (no arguments: asks for a room name and password, then hosts)

host    Run a collaboration room on this PC. Teammates connect to one of the addresses printed
        below (LAN, Tailscale or Radmin VPN IP).
bridge  Dev/testing: the Construct editor in a plain browser talks to
        http://localhost:<port> and this relays to the host.`;

interface HostConfig {
  name: string;
  password?: string;
  port: number;
  max: number;
  dataDir?: string;
}

async function ask(): Promise<HostConfig> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("Construct Collab host\n=====================\nPress Enter to accept the [default].\n");
  const name = (await rl.question("Room name [My game]: ")).trim() || "My game";
  const password = (await rl.question("Room password (optional, recommended): ")).trim() || undefined;
  const portIn = (await rl.question(`Port [${DEFAULT_PORT}]: `)).trim();
  rl.close();
  const port = Number(portIn) || DEFAULT_PORT;
  // Keep the room's state next to the exe (or in the current folder) so a restart resumes it.
  const base = process.execPath.toLowerCase().endsWith("node.exe") || process.execPath.endsWith("/node") ? process.cwd() : path.dirname(process.execPath);
  return { name, password, port, max: 5, dataDir: path.join(base, "construct-collab-data") };
}

async function host(cfg: HostConfig, staticDirs: Record<string, string>, allowGuests: boolean) {
  const srv = await startServer({
    mode: "host",
    port: cfg.port,
    bind: opt("bind"),
    staticDirs,
    dataDir: cfg.dataDir,
    room: { name: cfg.name, secret: cfg.password, maxMembers: cfg.max, allowGuests },
  });
  console.log(`\nRoom "${cfg.name}" is live${cfg.password ? " (password protected)" : ""}.`);
  console.log(`Teammates enter one of these addresses under "Join a room" in the Construct Collab app:`);
  for (const [name, addrs] of Object.entries(os.networkInterfaces()))
    for (const a of addrs ?? [])
      // 169.254.x.x = link-local (adapter not connected): unreachable, so don't offer it
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
        const hint =
          a.address.startsWith("100.") || /tailscale/i.test(name)
            ? "  (Tailscale)"
            : a.address.startsWith("26.") || /radmin/i.test(name)
              ? "  (Radmin VPN)"
              : "";
        const portSuffix = srv.port === DEFAULT_PORT ? "" : `:${srv.port}`;
        console.log(`  ${a.address}${portSuffix}${hint}   [${name}]`);
      }
  console.log(`  localhost${srv.port === DEFAULT_PORT ? "" : `:${srv.port}`}   (you, on this PC)\n`);
  if (cfg.dataDir) console.log(`Room state is saved in ${cfg.dataDir}`);
  if (allowGuests) console.log("WARNING: --allow-guests is for testing only.");
  console.log("Keep this window open while you work. Press Ctrl+C to stop.\n");
}

async function main() {
  const mode = argv[0];
  const staticDirs: Record<string, string> = {};
  for (const s of multi("serve")) {
    const [prefix, dir] = s.split("=");
    staticDirs[prefix] = path.resolve(dir);
  }

  if (!mode && process.stdin.isTTY) return host(await ask(), staticDirs, false);
  if (mode !== "host" && mode !== "bridge") {
    console.log(USAGE);
    process.exit(mode ? 1 : 0);
  }

  if (mode === "host") {
    return host(
      {
        name: opt("name", "Construct Collab room")!,
        password: opt("password"),
        port: Number(opt("port", String(DEFAULT_PORT))),
        max: Number(opt("max", "5")),
        dataDir: opt("data") ? path.resolve(opt("data")!) : undefined,
      },
      staticDirs,
      flag("allow-guests"),
    );
  }

  let up = opt("upstream");
  if (!up) {
    console.error("bridge mode needs --upstream <host-ip>[:port]");
    process.exit(1);
  }
  if (!/^wss?:\/\//.test(up)) up = `ws://${up.includes(":") ? up : `${up}:${DEFAULT_PORT}`}/ws`;
  await startServer({ mode: "bridge", port: Number(opt("port", String(DEFAULT_PORT + 1))), bind: opt("bind"), upstream: up, staticDirs });
  console.log(`Relaying http://localhost:${opt("port", String(DEFAULT_PORT + 1))} -> ${up}`);
}

main().catch(async (e: Error & { code?: string }) => {
  console.error(
    e.code === "EADDRINUSE"
      ? `\nCan't start: port ${opt("port", String(DEFAULT_PORT))} is already in use (is another Construct Collab host running?).`
      : `\nError: ${e.message}`,
  );
  if (!argv.length && process.stdin.isTTY) {
    // double-clicked exe: keep the window open so the message can be read
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("Press Enter to close.");
    rl.close();
  }
  process.exit(1);
});
