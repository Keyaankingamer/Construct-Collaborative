// Ordered editor work: waiting/failed edits stay at the head, so a later value cannot overtake
// the definition it depends on. A project reset invalidates in-flight work as well as the queue.
// A failed head is retried on later drains (the editor is often just not ready yet, e.g. the
// hidden Instances Bar hasn't listed instances); after `maxAttempts` failures it pauses for an
// explicit Retry.
export class ReplayQueue<T> {
  readonly items: T[] = [];
  paused = false;
  private running = false;
  private generation = 0;
  private failedItem: T | null = null;
  private failures = 0;

  private nextTry = 0;

  /** backoffMs: wait this long × failures before trying a failed head again. */
  constructor(private maxAttempts = 3, private backoffMs = 0) {}

  push(item: T) { this.items.push(item); }
  clear() {
    this.items.length = 0;
    this.paused = false;
    this.failedItem = null;
    this.failures = 0;
    this.generation++;
  }
  /** Explicit Retry: run the head again with a fresh set of attempts. */
  retry() {
    this.paused = false;
    this.failures = 0;
  }

  async drain(apply: (item: T, current: () => boolean) => Promise<"applied" | "wait" | "failed">) {
    if (this.running || this.paused || (this.failures && Date.now() < this.nextTry)) return;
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
          this.nextTry = Date.now() + this.backoffMs * this.failures;
          if (this.failures >= this.maxAttempts) this.paused = true;
        }
        if (result !== "applied") return;
        this.items.shift();
        this.failedItem = null;
        this.failures = 0;
      }
    } finally { this.running = false; }
  }
}
