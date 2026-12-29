// The last thing the simulator had to say about a rebuild while the Modeler was open. Shown by
// `RebuildNotice.tsx`; it waits here, as the simulator does not know what is on the screen.
export interface RebuildNoticeText {
  causes: string[];
  /** Generations were lost. */
  restarted: boolean;
  /** The row in Properties › Agents to go to. */
  setting?: string;
}

let shown: RebuildNoticeText | null = null;
const listeners = new Set<() => void>();
export const getRebuildNotice = (): RebuildNoticeText | null => shown;
export function setRebuildNotice(next: RebuildNoticeText | null): void {
  if (shown === next) return;
  shown = next;
  listeners.forEach(tell => tell());
}
/** Together with what is still shown, or `instead` of it: an undo takes back what that said. */
export const addRebuildNotice = (more: RebuildNoticeText, instead = false): void => setRebuildNotice(!shown ? more : {
  causes: instead ? more.causes : [...new Set([...shown.causes, ...more.causes])], restarted: shown.restarted || more.restarted, setting: instead ? more.setting : more.setting ?? shown.setting,
});
export function subscribeRebuildNotice(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}
