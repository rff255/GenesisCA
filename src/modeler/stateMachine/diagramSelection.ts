import { useMemo, useSyncExternalStore } from 'react';
import type { StateDiagram } from '../../model/types';
import { idsOf } from '../../model/stateMachine';

/**
 * What is selected on the state diagram: ids of states, groups and arrows. It lives outside
 * the component so that the panel, the list of problems and the Explorer can select too,
 * and so that it is still there when the user comes back from a rule. Ids that are gone stay
 * in it, so that undo brings the selection back too; `useDiagramSelection` leaves them out.
 */
interface Selection {
  attrId: string;
  ids: readonly string[];
  /** Goes up when the selected element should also be brought into view. */
  reveal: number;
  /** Shown by Rule Trace, not picked by the user: the panel of a narrow window stays closed. */
  shown?: boolean;
}

let current: Selection = { attrId: '', ids: [], reveal: 0 };
const listeners = new Set<() => void>();

export function select(attrId: string, ids: readonly string[], opts: { reveal?: boolean; shown?: boolean } = {}): void {
  if (!opts.reveal && current.attrId === attrId && ids.length === current.ids.length && ids.every((x, i) => x === current.ids[i])) return;
  current = { attrId, ids, reveal: current.reveal + (opts.reveal ? 1 : 0), shown: opts.shown };
  listeners.forEach(fn => fn());
}

const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const get = (): Selection => current;
export function useDiagramSelection(attrId: string, d: StateDiagram | undefined): Pick<Selection, 'ids' | 'reveal' | 'shown'> {
  const s = useSyncExternalStore(subscribe, get);
  return useMemo(() => {
    const there = new Set(idsOf(d));
    // The same array while nothing is missing: effects depend on it.
    const ids = s.attrId !== attrId ? NONE : s.ids.every(x => there.has(x)) ? s.ids : s.ids.filter(x => there.has(x));
    return { ids, reveal: s.reveal, shown: s.shown };
  }, [s, attrId, d]);
}
const NONE: readonly string[] = [];
