// Tilemap data as Construct's Tilemap bar exports it (verified r506.4): "Save tilemap to ZIP file"
// downloads <Type>_<uid>.zip with <Type>_<uid>.tmx (deflated) and the tileset .png (stored). The TMX
// is Tiled XML with one <layer> whose <data encoding="csv"> lists w * h tile values row by row.
// Pure functions, no DOM: unit tested in core/test/tilemapTmx.test.ts.

export interface TileGrid { w: number; h: number; tiles: number[] }

/** Extract the first entry whose name passes `test` from a ZIP (stored or deflated entries).
 *  Construct writes ZIP64 records even for tiny files (verified r506.4), so both forms are read. */
export async function readZipEntry(zip: ArrayBuffer, test: (name: string) => boolean): Promise<Uint8Array | null> {
  const all = await readZipEntries(zip, test, 1);
  return all.values().next().value ?? null;
}

/** All entries whose name passes `test` (at most `limit`), by name. Names are as stored: a .c3p
 *  made on Windows uses backslashes ("layouts\Layout 1.json", verified r506.4). */
export async function readZipEntries(zip: ArrayBuffer, test: (name: string) => boolean, limit = Infinity): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  const v = new DataView(zip);
  const bytes = new Uint8Array(zip);
  const u64 = (at: number) => Number(v.getBigUint64(at, true));
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Not a ZIP file");
  let count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) {
    // ZIP64: a locator just before the EOCD points at the ZIP64 EOCD record.
    const loc = eocd - 20;
    if (loc < 0 || v.getUint32(loc, true) !== 0x07064b50) throw new Error("Bad ZIP64 locator");
    const rec = u64(loc + 8);
    if (v.getUint32(rec, true) !== 0x06064b50) throw new Error("Bad ZIP64 directory");
    count = u64(rec + 32);
    p = u64(rec + 48);
  }
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("Bad ZIP directory");
    const method = v.getUint16(p + 10, true);
    let size = v.getUint32(p + 20, true);
    const plain = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    let local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field (0x0001): 8-byte values for whichever of these were 0xFFFFFFFF, in this order.
    for (let x = p + 46 + nameLen; x + 4 <= p + 46 + nameLen + extraLen; ) {
      const id = v.getUint16(x, true), len = v.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (plain === 0xffffffff) q += 8;
        if (size === 0xffffffff) { size = u64(q); q += 8; }
        if (local === 0xffffffff) local = u64(q);
      }
      x += 4 + len;
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (!test(name)) continue;
    if (v.getUint32(local, true) !== 0x04034b50) throw new Error("Bad ZIP entry");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) found.set(name, data.slice());
    else if (method === 8) {
      const out = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      found.set(name, new Uint8Array(await new Response(out).arrayBuffer()));
    } else throw new Error(`Unsupported ZIP compression ${method}`);
    if (found.size >= limit) break;
  }
  return found;
}

const DATA = /(<data\b[^>]*\bencoding="csv"[^>]*>)([\s\S]*?)(<\/data>)/;

/** Size and tiles of a Construct-exported TMX. Throws on anything else (base64 data, several layers…). */
export function parseTmx(text: string): TileGrid {
  const map = /<map\b([^>]*)>/.exec(text);
  const attr = (s: string, k: string) => Number(new RegExp(`\\b${k}="(\\d+)"`).exec(s)?.[1] ?? NaN);
  if (!map) throw new Error("No <map> in TMX");
  if ((text.match(/<layer\b/g) ?? []).length !== 1) throw new Error("Expected exactly one tile layer in TMX");
  const w = attr(map[1], "width"), h = attr(map[1], "height");
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1) throw new Error("Bad TMX map size");
  const data = DATA.exec(text);
  if (!data) throw new Error("TMX tile data isn't CSV");
  const tiles = data[2].split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number);
  if (tiles.length !== w * h || tiles.some((t) => !Number.isSafeInteger(t) || t < 0 || t > 0xffffffff))
    throw new Error("TMX tile data doesn't match the map size");
  return { w, h, tiles };
}

/** The same TMX with its tile data replaced (same size: the receiver's own export is the template). */
export function withTiles(text: string, tiles: number[]): string {
  return text.replace(DATA, (_m, open: string, _csv: string, close: string) => `${open}${tiles.join(",")}${close}`);
}

/** Changed cells between two same-sized maps, flat [index, tile, …]; null if the sizes differ. */
export function diffTiles(before: TileGrid, after: TileGrid): number[] | null {
  if (before.w !== after.w || before.h !== after.h) return null;
  const out: number[] = [];
  for (let i = 0; i < after.tiles.length; i++) if (before.tiles[i] !== after.tiles[i]) out.push(i, after.tiles[i]);
  return out;
}

/** `base` with a collaborator's change applied. Cells are placed by (x, y), so maps of different
 *  sizes still line up; cells outside `base` are dropped. Only the cells sent are touched, so tiles
 *  the local user painted elsewhere meanwhile survive. */
export function applyTiles(base: TileGrid, change: { w: number; h: number; cells?: number[]; tiles?: number[] }): TileGrid {
  const tiles = base.tiles.slice();
  const put = (i: number, t: number) => {
    const x = i % change.w, y = Math.floor(i / change.w);
    if (x < base.w && y < base.h) tiles[y * base.w + x] = t;
  };
  if (change.tiles) change.tiles.forEach((t, i) => put(i, t));
  else if (change.cells) for (let i = 0; i + 1 < change.cells.length; i += 2) put(change.cells[i], change.cells[i + 1]);
  return { w: base.w, h: base.h, tiles };
}

export function sameTiles(a: TileGrid, b: TileGrid): boolean {
  return a.w === b.w && a.h === b.h && a.tiles.every((t, i) => t === b.tiles[i]);
}

/** Two queued changes to the same map (same size) as one: applied together in one load (owner round 7:
 *  live strokes send a change every few hundred ms, and each load takes a moment). Later cells win. */
export function mergeTileChanges<T extends { w: number; h: number; cells?: number[]; tiles?: number[] }>(a: T, b: T): T | null {
  if (a.w !== b.w || a.h !== b.h) return null; // the map was resized in between: apply both
  if (b.tiles) return b;
  if (a.tiles) return { ...b, cells: undefined, tiles: applyTiles({ w: a.w, h: a.h, tiles: a.tiles }, b).tiles };
  return { ...b, cells: [...(a.cells ?? []), ...(b.cells ?? [])] };
}
