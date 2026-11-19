import { describe, expect, it } from "vitest";
import { diffLayers, insertionPoint, targetOrder } from "../src/features/layerModel.js";

describe("layer list sync", () => {
  it("tells renames from additions and deletions", () => {
    expect(diffLayers(["BG", "Objects"], ["BG", "Objects"])).toBeNull();
    expect(diffLayers(["BG", "Objects"], ["BG", "Sprites"])).toEqual({ added: [], deleted: [], renames: [{ from: "Objects", to: "Sprites" }] });
    expect(diffLayers(["BG", "Objects"], ["BG", "Objects", "HUD"])).toEqual({ added: ["HUD"], deleted: [], renames: [] });
    expect(diffLayers(["BG", "Objects", "HUD"], ["BG", "HUD"])).toEqual({ added: [], deleted: ["Objects"], renames: [] });
    expect(diffLayers(["A", "B"], ["B", "A"])).toEqual({ added: [], deleted: [], renames: [] }); // reorder only
  });

  it("orders known layers and leaves others in place", () => {
    expect(targetOrder(["A", "B", "C"], ["C", "B", "A"])).toEqual(["C", "B", "A"]);
    // X was added here meanwhile: it keeps its slot
    expect(targetOrder(["A", "X", "B"], ["B", "A"])).toEqual(["B", "X", "A"]);
  });

  it("finds where to insert a new layer", () => {
    expect(insertionPoint("HUD", ["BG", "Objects", "HUD"], ["BG", "Objects"])).toEqual({ ref: "Objects", where: "above" });
    expect(insertionPoint("Sky", ["Sky", "BG"], ["BG"])).toEqual({ ref: "BG", where: "below" });
  });
});
