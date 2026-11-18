// Instance property sync helpers (HANDOFF Phase 3, 🧪 best effort).
//
// The SDK reads/writes instance properties by *property ID* (IObjectInstance.Get/SetPropertyValue),
// but built-in plugins' IDs aren't exposed anywhere we can reach (SDK.Plugins is empty for them,
// verified r506.4) and the properties bar shows only display names. So we discover IDs: for the
// selected instance we turn each property-bar label into candidate IDs ("Initially visible" →
// "initially-visible", plus the raw label for instance variables) and keep the ones the SDK
// answers. Discovered IDs are cached per object type.

/** Properties-bar labels that are handled elsewhere (transform sync) or are read-only. */
const SKIP = new Set(["name", "uid", "layer", "position", "size", "angle", "opacity", "origin", "z elevation", "plugin", "global", "help", "instance variables", "behaviors", "effects", "properties", "common"]);

export function candidateIds(label: string, skip = true): string[] {
  const l = label.trim();
  if (!l || (skip && SKIP.has(l.toLowerCase()))) return [];
  const kebab = l
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return [...new Set([kebab, l])].filter(Boolean);
}

/** JSON-safe encoding of property values (SDK.Color has getters, not fields). */
export function encodeValue(v: unknown): unknown {
  if (v && typeof v === "object" && typeof (v as { getR?: unknown }).getR === "function") {
    const c = v as { getR(): number; getG(): number; getB(): number; getA(): number };
    return { __color: [c.getR(), c.getG(), c.getB(), c.getA()] };
  }
  if (v === null || ["string", "number", "boolean"].includes(typeof v)) return v;
  return undefined; // unsupported (objects, functions): not synced
}

export function decodeValue(v: unknown, makeColor?: (r: number, g: number, b: number, a: number) => unknown): unknown {
  if (v && typeof v === "object" && Array.isArray((v as { __color?: unknown }).__color)) {
    const [r, g, b, a] = (v as { __color: number[] }).__color;
    return makeColor ? makeColor(r, g, b, a) : v;
  }
  return v;
}

/** Changed keys between two encoded property maps. */
export function diffProps(prev: Record<string, unknown>, cur: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cur)) if (JSON.stringify(v) !== JSON.stringify(prev[k])) out[k] = v;
  return Object.keys(out).length ? out : null;
}

interface PropInstance {
  GetPropertyValue?(id: string): unknown;
  SetPropertyValue?(id: string, v: unknown): void;
}

/** Read the given IDs from an instance (encoded). IDs that throw or return undefined are skipped. */
export function readProps(inst: PropInstance, ids: Iterable<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const id of ids) {
    try {
      const v = encodeValue(inst.GetPropertyValue?.(id));
      if (v !== undefined) out[id] = v;
    } catch {
      /* not a property of this instance */
    }
  }
  return out;
}

/** Write encoded props; returns how many were applied. */
export function writeProps(inst: PropInstance, props: Record<string, unknown>, makeColor?: (r: number, g: number, b: number, a: number) => unknown): number {
  let n = 0;
  for (const [id, v] of Object.entries(props)) {
    try {
      inst.SetPropertyValue?.(id, decodeValue(v, makeColor));
      n++;
    } catch {
      /* unknown id or read-only here */
    }
  }
  return n;
}

/** Discover which candidate IDs this instance answers to. */
export function discoverIds(inst: PropInstance, labels: string[], skip = true): string[] {
  const found: string[] = [];
  for (const label of labels)
    for (const id of candidateIds(label, skip)) {
      try {
        if (inst.GetPropertyValue?.(id) !== undefined) {
          found.push(id);
          break;
        }
      } catch {
        /* try the next candidate */
      }
    }
  return found;
}
