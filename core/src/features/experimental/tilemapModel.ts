/** UNVERIFIED_UI: these clipboard shapes are assumptions, NOT captured Construct fixtures.
 * Keep all format guesses here. Unknown/ambiguous formats fail closed; no old instance is
 * deleted unless a newly pasted single instance can be copied back and its tile data matches.
 */
import type { TilemapOp } from "@cc/shared";

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
function canonical(v: unknown, depth = 0): string {
  if (depth > 64) throw new Error("Tilemap data is too deeply nested");
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x, depth + 1)).join(",")}]`;
  if (obj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k], depth + 1)}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

function parseTilemapClipboard(text: string) {
  if (text.length > 2_000_000) throw new Error("Tilemap clipboard exceeds 2 MB");
  const root: unknown = JSON.parse(text);
  if (!obj(root) || root["is-c3-clipboard-data"] !== true || !["world-instances", "instances"].includes(String(root.type)))
    throw new Error("Not a recognized world-instance clipboard");
  const arrays = [root.instances, root.items].filter(Array.isArray) as unknown[][];
  if (arrays.length !== 1 || arrays[0].length !== 1 || !obj(arrays[0][0])) throw new Error("Expected exactly one clipboard instance");
  const entry = arrays[0][0];
  const instance = obj(entry.instance) ? entry.instance : entry;
  if (!Number.isSafeInteger(instance.uid) || Number(instance.uid) < 0) throw new Error("Missing instance UID");
  const names = [entry.objectType, entry.typeName, entry.type, instance.objectType, instance.typeName, instance.type]
    .filter((v): v is string => typeof v === "string" && !!v);
  if (!names.length || names.some((n) => n !== names[0])) throw new Error("Ambiguous object type in clipboard");
  const properties = obj(instance.properties) ? instance.properties : {};
  const pluginData = obj(instance.pluginData) ? instance.pluginData : {};
  const candidates: [string, unknown][] = [
    ["tilemap", instance.tilemap], ["tilemap-data", instance["tilemap-data"]], ["tileData", instance.tileData], ["tiles", instance.tiles],
    ["properties.tilemap-data", properties["tilemap-data"]], ["properties.tilemap", properties.tilemap], ["properties.tiles", properties.tiles],
    ["pluginData.tilemap", pluginData.tilemap],
  ];
  const payload = candidates.filter(([, v]) => typeof v === "string" || obj(v) || Array.isArray(v));
  if (!payload.length) throw new Error("Tile data is absent or its format is unknown");
  return { root, instance, payload, uid: Number(instance.uid), objectType: names[0], fingerprint: canonical(payload) };
}

export function inspectTilemapClipboard(text: string) {
  const { uid, objectType, fingerprint } = parseTilemapClipboard(text);
  return { uid, objectType, fingerprint };
}

/** Keep the receiver's instance variables, behaviors, effects and plugin settings. Copy only
 * known tile payload fields into its own clipboard envelope; reject mismatched schemas. */
export function mergeTilemapClipboard(baseText: string, sourceText: string): string {
  const base = parseTilemapClipboard(baseText), source = parseTilemapClipboard(sourceText);
  if (base.objectType !== source.objectType || canonical(base.payload.map(([k]) => k)) !== canonical(source.payload.map(([k]) => k)))
    throw new Error("Tilemap clipboard schemas differ");
  for (const [path, value] of source.payload) {
    const parts = path.split(".");
    let holder = base.instance;
    for (const part of parts.slice(0, -1)) {
      if (!obj(holder[part])) throw new Error("Missing tilemap payload container");
      holder = holder[part] as Obj;
    }
    holder[parts[parts.length - 1]] = value;
  }
  const merged = JSON.stringify(base.root);
  if (inspectTilemapClipboard(merged).fingerprint !== source.fingerprint) throw new Error("Tilemap merge did not round-trip");
  return merged;
}

export interface TilemapCopy { uid: number; objectType: string; layout: string; fingerprint: string }
export interface TilemapSwapStage { oldUid?: number; newUid?: number; ambiguous?: boolean; removed?: boolean; committed?: boolean }
export interface TilemapSwapPorts {
  current(): boolean;
  target(): number | null;
  read(uid: number): Promise<TilemapCopy | null>;
  paste(): Promise<number[]>;
  prepare(newUid: number, oldUid: number): boolean;
  deleteOld(uid: number): Promise<boolean>;
  commit(oldUid: number, newUid: number): void;
}

/** Resumable transaction. A failed delete retains the staged copy; Retry never pastes it twice. */
export async function replaceTilemap(op: TilemapOp, stage: TilemapSwapStage, p: TilemapSwapPorts): Promise<boolean> {
  const want = inspectTilemapClipboard(op.clipboard);
  if (want.objectType !== op.objectType || !p.current() || stage.ambiguous) return false;
  if (stage.committed) return true;
  if (stage.oldUid === undefined) {
    const uid = p.target();
    if (uid === null) return false;
    stage.oldUid = uid;
  }
  const old = await p.read(stage.oldUid);
  if (!p.current()) return false;
  if (!stage.removed && (!old || old.objectType !== op.objectType || old.layout !== op.layout)) return false;
  if (stage.newUid === undefined && old?.fingerprint === want.fingerprint) return true;
  if (stage.newUid === undefined) {
    const fresh = await p.paste();
    if (fresh.length !== 1) { if (fresh.length > 1) stage.ambiguous = true; return false; }
    stage.newUid = fresh[0];
  }
  const copy = await p.read(stage.newUid);
  if (!p.current() || stage.newUid === stage.oldUid || !copy || copy.objectType !== op.objectType ||
    copy.layout !== op.layout || copy.fingerprint !== want.fingerprint) return false;
  if (!stage.removed) {
    if (!p.prepare(stage.newUid, stage.oldUid) || !p.current()) return false;
    if (!(await p.deleteOld(stage.oldUid))) return false;
    stage.removed = true;
  }
  if (!p.current()) return false;
  p.commit(stage.oldUid, stage.newUid);
  stage.committed = true;
  return true;
}
