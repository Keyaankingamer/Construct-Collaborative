// Event sheet DOM → tree model, and tree diff → ops. Verified grammar (r506.4), per container:
//   [event-variable]                                  standalone row
//   [event-comment]                                   standalone row
//   .eventNumber + .conditionBlockWrap + .actionBlockWrap [+ .eventChildrenWrap]   block row
//   .eventNumber + event-group [+ .eventChildrenWrap]  group row
//   .addGroupEventRow …                               UI only (skipped)
// Children live in .eventChildrenWrap > .eventChildrenContainer (same grammar, recursively).
import { digestEntry, type Path } from "@cc/shared";
import { SEL } from "../selectors.js";
import { hash } from "../dom.js";

export interface RowNode {
  kind: string; // "block" | "group" | "comment" | "variable" | other tag
  target: Element; // element to synth-click to select the whole row
  headEls: Element[]; // elements making up the row itself (not children)
  childContainer: Element | null;
  children: RowNode[];
  sig: string; // hash of the row's own content
  deep: string; // hash of own content + children
  collapsed: boolean; // children not visible in DOM (treat as unknown)
}

/** Semantic text of a row: skips event numbers and UI-only bits ("Add action", "Add…", expanders). */
function ownText(els: Element[]): string {
  let s = "";
  const skip = (el: Element) =>
    el.classList.contains(SEL.evNumber) ||
    el.hasAttribute("data-cc") ||
    [...el.classList].some((c) => c.startsWith(SEL.evAddRowClassPrefix) || c === "conditionExpandIconWrap");
  for (const e of els) {
    if (skip(e)) continue;
    const w = document.createTreeWalker(e, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && skip(n as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeType === 3) s += n.nodeValue;
    s += "\u0001";
  }
  return s.replace(/\s+/g, " ");
}

export function parseContainer(container: Element): RowNode[] {
  const out: RowNode[] = [];
  let pendingNumber: Element | null = null;
  let last: RowNode | null = null;
  for (const child of container.children) {
    const cl = child.classList;
    if (child.hasAttribute("data-cc")) continue;
    if (cl.contains(SEL.evChildrenWrap)) {
      if (last) last.childContainer = child.querySelector(`:scope > ${SEL.evChildrenContainer}`);
      continue;
    }
    if (cl.contains(SEL.evNumber)) {
      pendingNumber = child;
      continue;
    }
    if (cl.contains(SEL.evActWrap)) {
      if (last) last.headEls.push(child);
      continue;
    }
    if ([...cl].some((c) => c.startsWith(SEL.evAddRowClassPrefix))) continue;

    let node: RowNode;
    const base = { childContainer: null, children: [], sig: "", deep: "", collapsed: false };
    if (cl.contains(SEL.evCondWrap)) {
      node = { kind: "block", target: child.querySelector(SEL.evCondBlock) ?? child, headEls: [child], ...base };
    } else {
      const tag = child.localName;
      const kind = tag === SEL.evGroupTag ? "group" : tag === SEL.evCommentTag ? "comment" : tag === SEL.evVariableTag ? "variable" : tag;
      node = { kind, target: child, headEls: [child], ...base };
    }
    if (pendingNumber) node.headEls.unshift(pendingNumber);
    pendingNumber = null;
    out.push(node);
    last = node;
  }
  for (const n of out) {
    n.children = n.childContainer ? parseContainer(n.childContainer) : [];
    // A row whose children wrapper exists but is hidden = collapsed: we can't see the children.
    n.collapsed = !!n.childContainer && (n.childContainer as HTMLElement).offsetParent === null && n.children.length > 0;
    n.sig = hash(n.kind + "\u0002" + ownText(n.headEls));
    n.deep = hash(n.sig + "[" + n.children.map((c) => c.deep).join(",") + "]");
  }
  return out;
}

/** Drift digest of a sheet (see shared/digest.ts): per root row, sig plus deep hash when fully visible. */
export function sheetDigestRows(tree: RowNode[]): string[] {
  // A collapsed row anywhere in the subtree means this client can't compare its children.
  const hidden = (n: RowNode): boolean => n.collapsed || n.children.some(hidden);
  return tree.map((n) => digestEntry(n.sig, hidden(n) ? null : n.deep));
}

export function nodeAt(tree: RowNode[], path: Path): RowNode | null {
  let list = tree;
  let node: RowNode | null = null;
  for (const i of path) {
    node = list[i] ?? null;
    if (!node) return null;
    list = node.children;
  }
  return node;
}

export function childrenAt(tree: RowNode[], parentPath: Path): RowNode[] | null {
  if (!parentPath.length) return tree;
  return nodeAt(tree, parentPath)?.children ?? null;
}

// Element → row path index, built once per parsed tree. Lookups climb from the element to the
// nearest row head instead of scanning every row (big sheets: thousands of rows, on every mousemove).
const indexCache = new WeakMap<RowNode[], Map<Element, Path>>();
function rowIndex(tree: RowNode[]): Map<Element, Path> {
  let idx = indexCache.get(tree);
  if (idx) return idx;
  idx = new Map();
  const walk = (list: RowNode[], prefix: Path) =>
    list.forEach((n, i) => {
      const p = [...prefix, i];
      for (const h of n.headEls) idx!.set(h, p);
      walk(n.children, p);
    });
  walk(tree, []);
  indexCache.set(tree, idx);
  return idx;
}

/** Path of the row containing an element (null if not inside a row). */
export function pathOfElement(tree: RowNode[], el: Element): Path | null {
  const idx = rowIndex(tree);
  for (let a: Element | null = el; a; a = a.parentElement) {
    const p = idx.get(a);
    if (p) return p;
  }
  return null;
}

const cmpPath = (a: Path, b: Path) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

export function rowRect(n: RowNode): DOMRect | null {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const e of n.headEls) {
    const rc = e.getBoundingClientRect();
    if (!rc.width && !rc.height) continue;
    l = Math.min(l, rc.left);
    t = Math.min(t, rc.top);
    r = Math.max(r, rc.right);
    b = Math.max(b, rc.bottom);
  }
  return l === Infinity ? null : new DOMRect(l, t, r - l, b - t);
}

/** All row paths whose row (or a cell inside it) is selected. With `root`, uses one native query
 *  for [selected] plus the index (fast on big sheets); without, walks the tree. */
export function selectedPaths(tree: RowNode[], root?: Element): Path[] {
  if (root) {
    const found = new Map<string, Path>();
    for (const el of root.querySelectorAll("[selected]")) {
      const p = pathOfElement(tree, el);
      if (p) found.set(p.join(","), p);
    }
    const paths = [...found.values()].sort(cmpPath);
    // selecting a parent also marks its children selected in Construct: report the parent only
    return paths.filter((p) => !paths.some((q) => q.length < p.length && q.every((v, i) => v === p[i])));
  }
  const out: Path[] = [];
  const walk = (list: RowNode[], prefix: Path) => {
    list.forEach((n, i) => {
      const p = [...prefix, i];
      // Selecting a parent also marks its children selected in Construct: report the parent only.
      if (n.target.hasAttribute("selected") || n.headEls.some((h) => h.querySelector("[selected]"))) out.push(p);
      else walk(n.children, p);
    });
  };
  walk(tree, []);
  return out;
}

// ------------------------------------------------------------------------------------------
// Diff: produce a sequence of edits that turns `old` into `neu` when applied in order.
// ------------------------------------------------------------------------------------------
export type Edit =
  | { k: "insert"; path: Path; nodes: RowNode[] }
  | { k: "delete"; path: Path; count: number }
  | { k: "replace"; path: Path; node: RowNode; headerOnly?: boolean };

function lcs(a: string[], b: string[]): [number, number][] {
  // trim common prefix/suffix for speed
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const n = ea - s, m = eb - s;
  const dp: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) dp.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[s + i] === b[s + j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const pairs: [number, number][] = [];
  for (let i = 0; i < s; i++) pairs.push([i, i]);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[s + i] === b[s + j]) {
      pairs.push([s + i, s + j]);
      i++;
      j++;
    }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  for (let k = 0; k < a.length - ea; k++) pairs.push([ea + k, eb + k]);
  return pairs;
}

export function diffTrees(old: RowNode[], neu: RowNode[], prefix: Path = [], out: Edit[] = []): Edit[] {
  const pairs = lcs(
    old.map((n) => n.deep),
    neu.map((n) => n.deep),
  );
  pairs.push([old.length, neu.length]); // sentinel
  let oi = 0, ni = 0, cur = 0;
  for (const [mi, mj] of pairs) {
    const gO = old.slice(oi, mi);
    const gN = neu.slice(ni, mj);
    const k = Math.min(gO.length, gN.length);
    for (let t = 0; t < k; t++) {
      const o = gO[t], n = gN[t];
      if (o.sig === n.sig && o.kind === n.kind) {
        // Same row head; something changed inside its children.
        if (o.collapsed || n.collapsed) {
          /* can't see children: leave alone */
        } else diffTrees(o.children, n.children, [...prefix, cur], out);
      } else {
        // Only the row's own header changed (children identical and visible): groups and variables
        // can then be edited in place on the other side instead of re-pasted (D27).
        const sameChildren =
          o.kind === n.kind && !o.collapsed && !n.collapsed && o.children.length === n.children.length && o.children.every((c, i) => c.deep === n.children[i].deep);
        out.push({ k: "replace", path: [...prefix, cur], node: n, ...(sameChildren && (n.kind === "group" || n.kind === "variable") ? { headerOnly: true } : {}) });
      }
      cur++;
    }
    if (gO.length > k) out.push({ k: "delete", path: [...prefix, cur], count: gO.length - k });
    if (gN.length > k) {
      out.push({ k: "insert", path: [...prefix, cur], nodes: gN.slice(k) });
      cur += gN.length - k;
    }
    if (mi < old.length) cur++; // matched node
    oi = mi + 1;
    ni = mj + 1;
  }
  return out;
}
