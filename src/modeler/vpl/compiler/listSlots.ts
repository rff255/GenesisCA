/**
 * Which of an agent engine's few LISTS OF AGENTS a node writes to.
 *
 * The WebAssembly loop reserves room for 4 results of a neighbour query, a WebGPU thread
 * for 6 lists of any kind. One list per node is enough for most rules, and stays what they
 * get: `shared` false, every node taken in order before anything is written, so the output
 * of a rule that fits never depends on this file.
 *
 * A rule with more nodes than that (a state machine easily has: each arrow may ask for
 * other agents) SHARES lists. A list lives until the end of the block of code that filled
 * it: when the block closes, the engine forgets it and writes it again wherever it is used
 * next (`exitCacheScope`). So its place is free for the next block, and only what is alive
 * AT THE SAME TIME counts against the limit.
 */
export class ListSlots {
  private taken = new Map<string, number>();
  /** How many places the rule needs. */
  used = 0;

  constructor(readonly shared: boolean) {}

  /** `owner`: a node, or the node a copy was made from (unshareFlow.ts). */
  take(owner: string): number {
    const known = this.taken.get(owner);
    if (known !== undefined) return known;
    const busy = new Set(this.taken.values());
    let slot = 0;
    while (busy.has(slot)) slot++;
    this.taken.set(owner, slot);
    this.used = Math.max(this.used, slot + 1);
    return slot;
  }

  /** Call when a block of code opens; call the result when it closes. */
  open(): () => void {
    const before = new Map(this.taken);
    return () => { if (this.shared) this.taken = before; };
  }
}

/** Even shared, the rule needs `needed` lists at the same time and the engine has `limit`. */
export class TooManyLists extends Error {
  constructor(engine: string, readonly needed: number, readonly limit: number) {
    super(`${engine}: ${needed} lists of agents are needed at the same time, there is room for ${limit}.`);
  }
}
