/** THE AGENTS THE USER POINTED AT, when an id can mean another agent later.
 *
 *  An inspector, Follow, the Edit target and a staged Glue / Cut hold the id of an agent. When it
 *  dies, a newborn can get its place and so its id. The `epoch` of a place goes up each time it is
 *  freed: another one than when the user picked the agent is somebody else.
 *
 *  That counts within one `world`. After Reset, a loaded board or a restart of the engine the id
 *  means the agent that has it there, as it always did. */
export interface HeldAgent { holder: string; id: number }
type Picture = { epoch: Int32Array; world: number } | null;

export class HeldAgents {
  private world = 0;
  private meant = new Map<string, number>();
  private gone = new Set<string>();

  /** A picture came. `before`: the one the user saw until now, on which a new pick was made. The
   *  answer: the holders whose agent is gone since this picture, while its id is free or another's. */
  see(held: HeldAgent[], before: Picture, now: Picture): string[] {
    if (!now) return [];
    if (now.world !== this.world) { this.world = now.world; this.meant.clear(); this.gone.clear(); }
    const names = new Set(held.map(h => h.holder)), lost: string[] = [];
    for (const holder of [...this.meant.keys()]) if (!names.has(holder)) this.forget(holder);
    const seen = before?.world === now.world ? before : now;
    for (const { holder, id } of held) {
      if (!this.meant.has(holder)) this.meant.set(holder, seen.epoch[id] ?? 0);
      if (!this.gone.has(holder) && this.isOther(holder, now.epoch[id] ?? 0, now.world)) { this.gone.add(holder); lost.push(holder); }
    }
    return lost;
  }
  isGone(holder: string): boolean { return this.gone.has(holder); }
  /** Is what the worker says about a place with this epoch about somebody else? */
  isOther(holder: string, epoch: number, world: number): boolean {
    const meant = this.meant.get(holder);
    return world === this.world && meant !== undefined && epoch > meant;
  }
  /** The user picks anew. */
  forget(holder: string): void { this.meant.delete(holder); this.gone.delete(holder); }
}
