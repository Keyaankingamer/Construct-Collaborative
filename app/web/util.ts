// Pure helpers for the home window (unit-tested in app/test).
import { DEFAULT_PORT } from "@cc/shared";

/** "1.2.3.4", "1.2.3.4:5000", "pc.tailnet.ts.net" or a full ws:// URL → ws://…/ws (null if unusable). */
export function toWsUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (/^wss?:\/\//i.test(s)) return s;
  s = s.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.\-[\]:]+$/i.test(s)) return null;
  const hasPort = /:\d+$/.test(s) && !(s.startsWith("[") && !/\]:\d+$/.test(s));
  return `ws://${hasPort ? s : `${s}:${DEFAULT_PORT}`}/ws`;
}

/** Folder-safe id for a room's saved state, from its name. */
export function roomSlug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return s || "room";
}
