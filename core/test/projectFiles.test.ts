import { describe, expect, it } from "vitest";
import { parseClientMsg } from "@cc/shared";
import { relativePath } from "../src/features/projectFiles.js";

describe("project files (owner round 5)", () => {
  it("strips the kind's root folder from GetPath (verified r506.4 paths)", () => {
    expect(relativePath("icon", "icons/icon-16.png")).toBe("icon-16.png");
    expect(relativePath("sound", "media/sfx/jump.webm")).toBe("sfx/jump.webm");
    expect(relativePath("font", "fonts/pixel.woff2")).toBe("pixel.woff2");
    expect(relativePath("general", "data/levels.json")).toBe("data/levels.json");
    expect(relativePath("script", "scripts/project/main.js")).toBe("main.js");
    expect(relativePath("script", "scripts/project/ai/enemy.js")).toBe("ai/enemy.js");
  });

  it("validates file ops", () => {
    const op = (o: Record<string, unknown>) => parseClientMsg({ t: "op", clientOpId: "a", baseSeq: 0, op: o });
    expect(op({ k: "file.put", kind: "music", name: "theme.webm", path: "theme.webm", hash: "ab", size: 3, mime: "audio/webm" })).not.toBeNull();
    expect(op({ k: "file.delete", kind: "icon", name: "icon-16.png" })).not.toBeNull();
    expect(op({ k: "file.put", kind: "script", name: "main.js", path: "main.js", hash: "ab", size: 3, mime: "" })).not.toBeNull();
    expect(op({ k: "file.put", kind: "shader", name: "x", path: "x", hash: "ab", size: 3, mime: "" })).toBeNull();
    expect(op({ k: "file.put", kind: "sound", name: "x", path: "", hash: "ab", size: 3, mime: "" })).toBeNull();
  });
});
