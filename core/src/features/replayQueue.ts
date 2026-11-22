// Ordered editor work: waiting/failed edits stay at the head, so a later value cannot overtake
// the definition it depends on. A project reset invalidates in-flight work as well as the queue.
// A failed head is retried on later drains (the editor is often just not ready yet, e.g. the
// hidden Instances Bar hasn't listed instances). After `maxAttempts` failures it is set aside
// (D69): the rest of the queue carries on, and an explicit Retry puts what was set aside back in
// front. (Before D69 the whole queue paused: one change that could never apply here, e.g. a value
// of a family behavior this copy doesn't have, held back every later settings change.)
export class ReplayQueue<T> {
  readonly items: T[] = [];
  /** Items that failed `maxAttempts` times, oldest first, until Retry. */
  readonly failed: T[] = [];
  private running = false;
  private generation = 0;
  private failedItem: T | null = null;
  private failures = 0;

  private nextTry = 0;

  /** backoffMs: wait this long × failures before trying a failed head again. */
  constructor(private maxAttempts = 3, private backoffMs = 0) {}

  /** Something was set aside and needs Retry. */
  get paused(): boolean { return this.failed.length > 0; }

  push(item: T) { this.items.push(item); }
  clear() {
    this.items.length = 0;
    this.failed.length = 0;
    this.failedItem = null;
    this.failures = 0;
    this.generation++;
  }
  /** Explicit Retry: what was set aside goes back in front, in order, with fresh attempts. */
  retry() {
    this.items.unshift(...this.failed.splice(0));
    this.failedItem = null;
    this.failures = 0;
    this.nextTry = 0;
  }

  async drain(apply: (item: T, current: () => boolean) => Promise<"applied" | "wait" | "failed">) {
    if (this.running || (this.failures && Date.now() < this.nextTry)) return;
    this.running = true;
    const generation = this.generation;
    const current = () => this.generation === generation;
    try {
      while (current() && this.items.length) {
        const item = this.items[0];
        let result: "applied" | "wait" | "failed";
        try { result = await apply(item, current); }
        catch { result = "failed"; }
        if (!current()) return;
        if (result === "failed") {
          this.failures = this.failedItem === item ? this.failures + 1 : 1;
          this.failedItem = item;
          if (this.failures < this.maxAttempts) {
            this.nextTry = Date.now() + this.backoffMs * this.failures;
            return;
          }
          // Give up on it for now; carry on with the rest.
          this.items.shift();
          this.failed.push(item);
          this.failedItem = null;
          this.failures = 0;
          continue;
        }
        if (result !== "applied") return;
        this.items.shift();
        this.failedItem = null;
        this.failures = 0;
      }
    } finally { this.running = false; }
  }
}
