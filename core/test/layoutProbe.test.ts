import { afterEach, describe, expect, it } from "vitest";
import { PROBE_FILE, probeActiveLayout } from "../src/features/layoutProbe.js";

type Handler = (name: string, file: File, opts?: unknown) => unknown;

function fakeSdk() {
  const handlers: { h: Handler; opts: unknown }[] = [];
  (globalThis as { SDK?: unknown }).SDK = {
    UI: { Util: { AddDragDropFileImportHandler: (h: Handler, opts: unknown) => handlers.push({ h, opts }) } },
  };
  return handlers;
}
const layout = (name: string) => ({ GetName: () => name, GetAllLayers: () => [] });

afterEach(() => delete (globalThis as { SDK?: unknown }).SDK);

describe("probeActiveLayout (D39)", () => {
  it("gets the active layout view's ILayout from the drop handler, registering once", async () => {
    const handlers = fakeSdk();
    const L = layout("Layout 2");
    const drop = () => handlers[0].h(PROBE_FILE, new File([""], PROBE_FILE), { layoutView: { GetLayout: () => L } });
    expect(await probeActiveLayout(drop)).toBe(L);
    expect(await probeActiveLayout(drop)).toBe(L);
    expect(handlers).toHaveLength(1);
    expect(handlers[0].opts).toEqual({ isZipFormat: false, toLayoutView: true });
  });

  it("leaves other dropped files to Construct", async () => {
    const handlers = fakeSdk();
    await probeActiveLayout(() => {}, 10); // registers the handler
    expect(handlers[0].h("picture.png", new File([""], "picture.png"), {})).toBe(false);
  });

  it("returns null without an answer, a layout view, or the SDK", async () => {
    const handlers = fakeSdk();
    expect(await probeActiveLayout(() => {}, 10)).toBeNull();
    expect(await probeActiveLayout(() => handlers[0].h(PROBE_FILE, new File([""], PROBE_FILE), {}), 10)).toBeNull();
    delete (globalThis as { SDK?: unknown }).SDK;
    expect(await probeActiveLayout(() => {}, 10)).toBeNull();
  });
});
