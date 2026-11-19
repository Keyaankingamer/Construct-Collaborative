import { describe, expect, it } from "vitest";
import { ViewGeometry } from "../src/features/viewGeometry.js";

// Shapes as found in a real .c3p (r506.4; entry names use backslashes on Windows).
const files = new Map<string, string>([
  ["project.c3proj", JSON.stringify({ viewportWidth: 1280, viewportHeight: 720, properties: { fov: Math.PI / 3 } })],
  ["layouts\\Level.json", JSON.stringify({
    name: "Level", vpX: 0.25, vpY: 0.5, projection: "orthographic",
    layers: [{ name: "BG", parallaxX: 0.5, parallaxY: 0.25, subLayers: [{ name: "Far", parallaxX: 0.1, parallaxY: 0.1 }] }, { name: "Objects", parallaxX: 1, parallaxY: 1 }],
  })],
  ["layouts\\Level.uistate.json", JSON.stringify({ layers: [{ name: "BG", parallaxInEditor: true, subLayers: [{ name: "Far", parallaxInEditor: false }] }] })],
]);

describe("ViewGeometry (D43)", () => {
  it("reads the project file", () => {
    const g = new ViewGeometry();
    g.load(files);
    expect(g.fov).toBeCloseTo(Math.PI / 3);
    expect(g.viewport).toEqual({ w: 1280, h: 720 });
    expect(g.layout("Level")).toEqual({ projection: "orthographic", vpX: 0.25, vpY: 0.5 });
    expect(g.layer("Level", "BG")).toEqual({ px: 0.5, py: 0.25, inEditor: true });
    expect(g.layer("Level", "Far")).toEqual({ px: 0.1, py: 0.1, inEditor: false });
    expect(g.layer("Level", "Unknown")).toEqual({ px: 1, py: 1, inEditor: false });
    expect(g.layout("Other").projection).toBe("perspective");
  });

  it("follows settings edits", () => {
    const g = new ViewGeometry();
    g.load(files);
    g.noteSetting("project", null, null, "Display", "Field of view", "60°");
    g.noteSetting("layout", "Level", null, "Layout", "Projection", "perspective");
    g.noteSetting("layout", "Level", null, "Layout", "X", "40%");
    g.noteSetting("layer", "Level", "Objects", "Scroll & zoom", "X", "80%");
    g.noteSetting("layer", "Level", "Objects", "Editor", "Parallax in editor", true);
    expect(g.fov).toBeCloseTo(Math.PI / 3);
    expect(g.layout("Level")).toEqual({ projection: "perspective", vpX: 0.4, vpY: 0.5 });
    expect(g.layer("Level", "Objects")).toEqual({ px: 0.8, py: 1, inEditor: true });
    // combined rows, as users usually edit them
    g.noteSetting("layer", "Level", "BG", "Scroll & zoom", "Parallax", "30% x 40%");
    g.noteSetting("layout", "Level", null, "Layout", "Vanishing point", "25%, 75%");
    g.noteSetting("project", null, null, "Display", "Viewport size", "1920 x 1080");
    expect(g.layer("Level", "BG")).toMatchObject({ px: 0.3, py: 0.4 });
    expect(g.layout("Level")).toMatchObject({ vpX: 0.25, vpY: 0.75 });
    expect(g.viewport).toEqual({ w: 1920, h: 1080 });
  });
});
