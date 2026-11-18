// Feature health (ARCHITECTURE §10): when Construct's editor DOM changes in an update, the affected
// feature turns itself off with a clear message instead of misbehaving or corrupting a project.
//
// Most selectors can only be checked when their view exists (an event sheet or layout is open),
// so features report failures at runtime. A feature is disabled after `threshold` consecutive
// failures; any success resets the count.
import { VERIFIED_ON } from "./selectors.js";
import { getRelease } from "./editor.js";

export type Feature = "presence" | "events" | "layout" | "images";

const LABEL: Record<Feature, string> = {
  presence: "Presence",
  events: "Event sheet sync",
  layout: "Layout sync",
  images: "Image locks",
};

export class FeatureHealth {
  private fails = new Map<Feature, number>();
  readonly disabled = new Map<Feature, string>();
  onDisable: (feature: Feature, message: string) => void = () => {};

  constructor(
    private release: () => string,
    private threshold = 3,
  ) {}

  enabled(f: Feature): boolean {
    return !this.disabled.has(f);
  }

  ok(f: Feature): void {
    this.fails.delete(f);
  }

  /** Report a failed check; disables after `limit` consecutive failures (1 = immediately). */
  fail(f: Feature, reason: string, limit = this.threshold): void {
    if (this.disabled.has(f)) return;
    const n = (this.fails.get(f) ?? 0) + 1;
    this.fails.set(f, n);
    console.warn(`[CC] ${f} check failed (${n}/${limit}): ${reason}`);
    if (n < limit) return;
    const msg = `${LABEL[f]} is turned off: Construct ${this.release()} looks different from the version Construct Collab was tested on (${VERIFIED_ON}). Please update Construct Collab. (${reason})`;
    this.disabled.set(f, msg);
    this.onDisable(f, msg);
  }

  /** Feature caps to advertise in hello. */
  caps(all: Feature[]): string[] {
    return all.filter((f) => this.enabled(f));
  }
}

/** The core's shared instance. */
export const health = new FeatureHealth(getRelease);
