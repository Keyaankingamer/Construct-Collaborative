import { describe, expect, it } from "vitest";
import type { IvarDef } from "@cc/shared";
import { planIvars } from "../src/features/ivarPlan.js";

const def = (name: string, initial = "100"): IvarDef => ({ name, type: "Number", initial, show: true, description: "" });

describe("instance variable reconciliation", () => {
  it("keeps delete + add distinct even when only one name changed", () => {
    const p = planIvars([def("health")], [def("score")]);
    expect(p.rename).toEqual([]);
    expect(p.remove.map((d) => d.name)).toEqual(["health"]);
    expect(p.add.map((d) => d.name)).toEqual(["score"]);
  });

  it("preserves values for an observed rename, including a simultaneous default change", () => {
    const p = planIvars([def("health")], [def("hitpoints", "50")], [{ from: "health", to: "hitpoints" }]);
    expect(p.rename).toEqual([{ from: "health", def: def("hitpoints") }]);
    expect(p.edit).toEqual([def("hitpoints", "50")]);
    expect(p.remove).toEqual([]);
    expect(p.add).toEqual([]);
  });

  it("replays chained renames and is idempotent on an already updated receiver", () => {
    const renames = [{ from: "health", to: "hp" }, { from: "hp", to: "hitpoints" }];
    const p = planIvars([def("health")], [def("hitpoints")], renames);
    expect(p.rename.map((r) => [r.from, r.def.name])).toEqual([["health", "hp"], ["hp", "hitpoints"]]);
    expect(planIvars([def("hitpoints")], [def("hitpoints")], renames)).toEqual({ rename: [], remove: [], add: [], edit: [] });
  });

  it("does not rename over an existing variable", () => {
    const p = planIvars([def("health"), def("score")], [def("score")], [{ from: "health", to: "score" }]);
    expect(p.rename).toEqual([]);
    expect(p.remove.map((d) => d.name)).toEqual(["health"]);
  });

  it("keeps a name swap even when the final definitions look unchanged", () => {
    const defs = [def("health"), def("score")];
    const renames = [{ from: "health", to: "temporary" }, { from: "score", to: "health" }, { from: "temporary", to: "score" }];
    const p = planIvars(defs, defs, renames);
    expect(p.rename.map((r) => [r.from, r.def.name])).toEqual(renames.map((r) => [r.from, r.to]));
    expect(p.add).toEqual([]);
    expect(p.remove).toEqual([]);
    // Resume after the first verified step: don't repeat it and swap values twice.
    expect(planIvars([def("temporary"), def("score")], defs, renames.slice(1)).rename.map((r) => r.from)).toEqual(["score", "temporary"]);
  });
});
