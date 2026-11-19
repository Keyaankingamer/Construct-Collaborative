import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { parseClientMsg } from "@cc/shared";
import { applyTiles, diffTiles, mergeTileChanges, parseTmx, readZipEntry, sameTiles, withTiles } from "../src/features/tilemapTmx.js";

// Shape of Construct r506.4's "Save tilemap to ZIP file" TMX (captured live, trimmed to 4x3).
const tmx = (csv: string, w = 4, h = 3) => `<?xml version="1.0" encoding="utf-8"?>
<map orientation="orthogonal" renderorder="right-down" width="${w}" height="${h}" tilewidth="32" tileheight="32" version="1.0">
	<tileset firstgid="1" name="Tilemap_3" margin="0" spacing="0" tilewidth="32" tileheight="32">
		<image source="Tilemap_3.png" width="352" height="224"/>
	</tileset>
	<layer name="Tilemap_3" width="${w}" height="${h}">
		<data encoding="csv">${csv}</data>
	</layer>
</map>`;

/** Minimal ZIP writer. `zip64` writes sizes/offsets the way Construct r506.4 does: 0xFFFFFFFF in
 *  the normal records, real values in ZIP64 extra fields and a ZIP64 end-of-directory record. */
function zip(entries: { name: string; data: Uint8Array; deflate: boolean }[], zip64 = false): ArrayBuffer {
  const parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let offset = 0;
  const FF = 0xffffffff;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const body = e.deflate ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(8, e.deflate ? 8 : 0, true);
    local.setUint32(18, body.length, true); local.setUint32(22, e.data.length, true); local.setUint16(26, name.length, true);
    const extra = new DataView(new ArrayBuffer(zip64 ? 28 : 0));
    if (zip64) {
      extra.setUint16(0, 1, true); extra.setUint16(2, 24, true);
      extra.setBigUint64(4, BigInt(e.data.length), true); extra.setBigUint64(12, BigInt(body.length), true); extra.setBigUint64(20, BigInt(offset), true);
    }
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true); central.setUint16(10, e.deflate ? 8 : 0, true);
    central.setUint32(20, zip64 ? FF : body.length, true); central.setUint32(24, zip64 ? FF : e.data.length, true);
    central.setUint16(28, name.length, true); central.setUint16(30, extra.byteLength, true);
    central.setUint32(42, zip64 ? FF : offset, true);
    parts.push(new Uint8Array(local.buffer), name, body);
    dir.push(new Uint8Array(central.buffer), name, new Uint8Array(extra.buffer));
    offset += 30 + name.length + body.length;
  }
  const dirSize = dir.reduce((n, d) => n + d.length, 0);
  const tail: Uint8Array[] = [];
  if (zip64) {
    const rec = new DataView(new ArrayBuffer(56));
    rec.setUint32(0, 0x06064b50, true); rec.setBigUint64(4, 44n, true);
    rec.setBigUint64(24, BigInt(entries.length), true); rec.setBigUint64(32, BigInt(entries.length), true);
    rec.setBigUint64(40, BigInt(dirSize), true); rec.setBigUint64(48, BigInt(offset), true);
    const loc = new DataView(new ArrayBuffer(20));
    loc.setUint32(0, 0x07064b50, true); loc.setBigUint64(8, BigInt(offset + dirSize), true); loc.setUint32(16, 1, true);
    tail.push(new Uint8Array(rec.buffer), new Uint8Array(loc.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, zip64 ? 0xffff : entries.length, true); end.setUint16(10, zip64 ? 0xffff : entries.length, true);
  end.setUint32(12, zip64 ? FF : dirSize, true); end.setUint32(16, zip64 ? FF : offset, true);
  const all = [...parts, ...dir, ...tail, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out.buffer;
}

describe("tilemap TMX", () => {
  it.each([false, true])("reads the deflated TMX out of an export ZIP (zip64: %s)", async (zip64) => {
    const text = tmx("0,0,0,0,0,1,2,0,0,0,0,0");
    const z = zip([{ name: "Tilemap_3.tmx", data: new TextEncoder().encode(text), deflate: true }, { name: "Tilemap_3.png", data: new Uint8Array([137, 80, 78, 71]), deflate: false }], zip64);
    const got = await readZipEntry(z, (n) => n.endsWith(".tmx"));
    expect(new TextDecoder().decode(got!)).toBe(text);
    expect(Array.from((await readZipEntry(z, (n) => n.endsWith(".png")))!)).toEqual([137, 80, 78, 71]);
    expect(await readZipEntry(z, (n) => n.endsWith(".tsx"))).toBeNull();
  });

  it("parses size and tiles, including flip-flag values and line breaks", () => {
    const g = parseTmx(tmx("0,0,0,0,\n0,1,2147483650,0,\n0,0,0,4294967295"));
    expect(g).toEqual({ w: 4, h: 3, tiles: [0, 0, 0, 0, 0, 1, 2147483650, 0, 0, 0, 0, 4294967295] });
  });

  it("rejects data it doesn't understand", () => {
    expect(() => parseTmx(tmx("0,0,0"))).toThrow(/size/);
    expect(() => parseTmx(tmx("0,0,0,0,0,0,0,0,0,0,0,0").replace('encoding="csv"', 'encoding="base64"'))).toThrow(/CSV/);
    expect(() => parseTmx(tmx("0,0,0,0,0,0,0,0,0,0,0,0").replace("</layer>", '</layer><layer name="b"></layer>'))).toThrow(/one tile layer/);
  });

  it("writes tiles back into the receiver's own TMX", () => {
    const text = tmx("0,0,0,0,0,0,0,0,0,0,0,0");
    const out = withTiles(text, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(parseTmx(out).tiles).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(out.replace(/<data[\s\S]*<\/data>/, "")).toBe(text.replace(/<data[\s\S]*<\/data>/, ""));
  });

  it("diffs only painted cells and merges them by position", () => {
    const base = { w: 4, h: 3, tiles: Array(12).fill(0) };
    const alice = { ...base, tiles: base.tiles.map((t, i) => (i === 5 ? 7 : t)) };
    const cells = diffTiles(base, alice)!;
    expect(cells).toEqual([5, 7]);
    // Bob painted another cell meanwhile: Alice's change keeps it.
    const bob = { ...base, tiles: base.tiles.map((t, i) => (i === 11 ? 9 : t)) };
    expect(applyTiles(bob, { w: 4, h: 3, cells }).tiles).toEqual(base.tiles.map((_, i) => (i === 5 ? 7 : i === 11 ? 9 : 0)));
    expect(diffTiles(base, { w: 5, h: 3, tiles: Array(15).fill(0) })).toBeNull();
  });

  it("places cells by (x, y) when the maps differ in size", () => {
    const small = { w: 2, h: 2, tiles: [0, 0, 0, 0] };
    // sender 3 wide: index 4 = (1, 1), index 2 = (2, 0) is outside the receiver's map
    const got = applyTiles(small, { w: 3, h: 2, cells: [4, 5, 2, 6] });
    expect(got.tiles).toEqual([0, 0, 0, 5]);
    expect(applyTiles(small, { w: 2, h: 2, tiles: [1, 2, 3, 4] }).tiles).toEqual([1, 2, 3, 4]);
    expect(sameTiles(small, { w: 2, h: 2, tiles: [0, 0, 0, 0] })).toBe(true);
  });
});

describe("inst.tilemap validation", () => {
  const msg = (op: object) => parseClientMsg({ t: "op", clientOpId: "c1", baseSeq: 0, op: { k: "inst.tilemap", objectType: "Tilemap", layout: "Layout 1", gid: "uid:3", ...op } });
  it("accepts cells or a whole map", () => {
    expect(msg({ w: 4, h: 3, cells: [5, 7, 11, 4294967295] })).not.toBeNull();
    expect(msg({ w: 2, h: 2, tiles: [0, 1, 2, 3] })).not.toBeNull();
  });
  it("rejects malformed tile data", () => {
    expect(msg({ w: 4, h: 3 })).toBeNull();
    expect(msg({ w: 4, h: 3, cells: [12, 1] })).toBeNull(); // index out of range
    expect(msg({ w: 4, h: 3, cells: [5] })).toBeNull();
    expect(msg({ w: 4, h: 3, cells: [5, -1] })).toBeNull();
    expect(msg({ w: 2, h: 2, tiles: [0, 1, 2] })).toBeNull();
    expect(msg({ w: 2, h: 2, tiles: [0, 1, 2, 3], cells: [0, 1] })).toBeNull();
    expect(msg({ w: 2048, h: 2048, tiles: [] })).toBeNull();
    expect(msg({ w: 4, h: 3, cells: [5, 7], clipboard: "x", objectType: "" })).toBeNull();
  });
});

describe("queued tile changes (owner round 7)", () => {
  const base = { w: 3, h: 2, tiles: [0, 0, 0, 0, 0, 0] };
  it("merges two cell changes, later cells winning", () => {
    const m = mergeTileChanges({ w: 3, h: 2, cells: [0, 5, 1, 6] }, { w: 3, h: 2, cells: [1, 7, 4, 8] })!;
    expect(applyTiles(base, m).tiles).toEqual([5, 7, 0, 0, 8, 0]);
  });
  it("folds cells into a whole-map change", () => {
    const m = mergeTileChanges({ w: 3, h: 2, tiles: [1, 1, 1, 1, 1, 1] }, { w: 3, h: 2, cells: [2, 9] })!;
    expect(m.cells).toBeUndefined();
    expect(m.tiles).toEqual([1, 1, 9, 1, 1, 1]);
  });
  it("a whole-map change replaces what came before; resized maps are not merged", () => {
    expect(mergeTileChanges({ w: 3, h: 2, cells: [0, 5] }, { w: 3, h: 2, tiles: [2, 2, 2, 2, 2, 2] })!.tiles).toEqual([2, 2, 2, 2, 2, 2]);
    expect(mergeTileChanges({ w: 3, h: 2, cells: [0, 5] }, { w: 4, h: 2, cells: [0, 6] })).toBeNull();
  });
});
