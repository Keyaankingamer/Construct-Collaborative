// Ordered editor work: waiting/failed edits stay at the head, so a later value cannot overtake
// the definition it depends on. A project reset invalidates in-flight work as well as the queue.
export class ReplayQueue<T> {
  readonly items: T[] = [];
  paused = false;
  private running = false;
  private generation = 0;

  push(item: T) { this.items.push(item); }
  clear() {
    this.items.length = 0;
    this.paused = false;
    this.generation++;
  }

  async drain(apply: (item: T, current: () => boolean) => Promise<"applied" | "wait" | "failed">) {
    if (this.running || this.paused) return;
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
        if (result === "failed") this.paused = true;
        if (result !== "applied") return;
        this.items.shift();
      }
    } finally { this.running = false; }
  }
}
