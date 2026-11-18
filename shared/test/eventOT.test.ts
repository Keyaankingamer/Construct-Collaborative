import { describe, expect, it } from "vitest";
import { transformEventOp, transformPath, transformRemoteAgainstPending, transformList } from "../src/eventOT.js";
import type { EventOp, Path } from "../src/protocol.js";

const S = "Sheet";
const ins = (path: Path, n = 1): EventOp => ({ k: "ev.insert", sheet: S, path, items: Array(n).fill({}) });
const del = (path: Path, count = 1): EventOp => ({ k: "ev.delete", sheet: S, path, count });
const rep = (path: Path): EventOp => ({ k: "ev.replace", sheet: S, path, items: [{}] });

// A tiny reference model of an event tree to check convergence of OT.
type Node = { id: string; children: Node[] };
function apply(tree: Node[], op: EventOp, ids: () => string): void {
  if (op.k === "ev.sheetReplace") {
    tree.splice(0, tree.length, ...op.items.map(() => ({ id: ids(), children: [] })));
    return;
  }
  const parent = op.path.slice(0, -1).reduce<Node[]>((list, i) => list[i].children, tree);
  const i = op.path[op.path.length - 1];
  if (op.k === "ev.insert") parent.splice(i, 0, ...op.items.map(() => ({ id: ids(), children: [] })));
  else if (op.k === "ev.delete") parent.splice(i, op.count);
  else parent[i] = { id: ids(), children: [] };
}
const clone = (t: Node[]): Node[] => JSON.parse(JSON.stringify(t));
const shape = (t: Node[]): unknown => t.map((n) => [n.children.length ? shape(n.children) : 0]);

describe("transformPath", () => {
  it("shifts later siblings on insert", () => {
    expect(transformPath([3], ins([1]), false, true)).toEqual([4]);
    expect(transformPath([1], ins([1]), false, true)).toEqual([2]); // row at index 1 moves down
    expect(transformPath([0], ins([1]), false, true)).toEqual([0]);
  });
  it("tie-breaks insert positions", () => {
    expect(transformPath([1], ins([1]), true, true)).toEqual([2]);
    expect(transformPath([1], ins([1]), true, false)).toEqual([1]);
  });
  it("shifts descendants of shifted rows", () => {
    expect(transformPath([2, 0], ins([1], 2), false, true)).toEqual([4, 0]);
    expect(transformPath([2, 0], ins([2, 0]), false, true)).toEqual([2, 1]);
    expect(transformPath([1, 5], ins([2, 0]), false, true)).toEqual([1, 5]); // other branch
  });
  it("handles deletes", () => {
    expect(transformPath([5], del([1], 2), false, true)).toEqual([3]);
    expect(transformPath([2], del([1], 2), false, true)).toBeNull();
    expect(transformPath([2, 3], del([2]), false, true)).toBeNull(); // ancestor deleted
    expect(transformPath([2], del([1], 2), true, true)).toEqual([1]); // insert pos collapses
  });
  it("replace invalidates descendants only", () => {
    expect(transformPath([2, 0], rep([2]), false, true)).toBeNull();
    expect(transformPath([2], rep([2]), false, true)).toEqual([2]);
  });
});

describe("transformEventOp", () => {
  it("splits a delete range around a concurrent delete", () => {
    const out = transformEventOp(del([0], 5), del([2]), true);
    expect(out).toEqual([del([0], 4)]);
  });
  it("drops replace of a deleted row", () => {
    expect(transformEventOp(rep([1]), del([1]), true)).toEqual([]);
  });
  it("ignores other sheets", () => {
    const other: EventOp = { k: "ev.insert", sheet: "Other", path: [0], items: [{}] };
    expect(transformEventOp(del([3]), other, true)).toEqual([del([3])]);
  });
});

describe("convergence (client/server OT)", () => {
  // Server applies A (from client 1) then B' (B from client 2 transformed against A).
  // Client 2 applies B locally first, then A' = A transformed against pending [B].
  // Both must end with the same tree shape.
  const base = (): Node[] => [
    { id: "a", children: [{ id: "a0", children: [] }, { id: "a1", children: [] }] },
    { id: "b", children: [] },
    { id: "c", children: [{ id: "c0", children: [] }] },
    { id: "d", children: [] },
  ];
  const cases: [string, EventOp, EventOp][] = [
    ["insert/insert same pos", ins([1]), ins([1], 2)],
    ["insert/delete overlap", ins([2]), del([1], 2)],
    ["delete/insert", del([0]), ins([0, 1])],
    ["nested insert vs parent delete", ins([2, 0]), del([2])],
    ["delete/delete overlap", del([0], 2), del([1], 2)],
    ["replace vs insert before", rep([3]), ins([0])],
    ["insert into child vs insert at root", ins([0, 2]), ins([0])],
  ];
  for (const [name, A, B] of cases) {
    it(name, () => {
      let n = 0;
      const ids = () => `n${n++}`;
      // server order: A first (seq 1), then B transformed against A
      const server = base();
      apply(server, A, ids);
      for (const b of transformList([B], [A], true)) apply(server, b, ids);
      // client 2 has B applied locally, receives A
      const client = base();
      apply(client, B, ids);
      const { remote } = transformRemoteAgainstPending(A, [B]);
      for (const a of remote) apply(client, a, ids);
      expect(shape(client)).toEqual(shape(server));
      expect(clone(client).length).toBe(server.length);
    });
  }
});
