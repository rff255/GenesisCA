import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Attribute, CAModel } from '../../model/types';
import { isAgentAttribute } from '../../model/diagramEdits';
import { elementName, optionsIn } from '../../model/stateMachine';
import { getLiveShown, subscribeLiveShown } from '../../live/liveState';
import { setCountsOn, useCountsOn, useModelValue, useStateCounts, wantStateCounts } from '../../simulator/stateCountsState';
import { diagramTrace } from '../../trace/diagramTrace';
import { approximateNote } from '../../trace/traceNames';
import {
  cursorEventIndex, getTraceSession, hasBreakpoint, selectedEntry, subscribeTrace, subscribeTraceSession, traceArmed,
} from '../../trace/traceState';
import { diagramScopeId } from '../vpl/graphState';
import nodeStyles from '../vpl/CaNode.module.css';
import { useDiagramLive, useDiagramTools, type DiagramLive } from './diagramTools';
import styles from './StateDiagram.module.css';

/** The part of the diagram editor that shows the running simulation: only in Live, where
 *  the diagram and the simulation are on screen together. */

const useLiveShown = (): boolean => useSyncExternalStore(subscribeLiveShown, getLiveShown);

/** Counts and trace of the open diagram, and the lines that go with them. */
export function useLiveDiagram(model: CAModel, attr: Attribute | undefined): { live: DiagramLive; counting?: boolean; approximate?: string; notes: string[] } {
  const shown = useLiveShown(), on = useCountsOn(), counts = useStateCounts();
  const d = attr?.diagram, agents = !!attr && isAgentAttribute(model, attr.id), one = agents ? 'agent' : 'cell';
  // One value for the whole model: nothing to count, and no single cell or agent has it.
  const whole = !!attr?.isModelAttribute, live = shown && !whole;

  const value = useModelValue(shown && whole ? attr!.id : undefined), option = value ?? Number(attr?.defaultValue);
  const ofModel = useMemo(() => (shown && whole && d ? { gen: 0, at: d.states[option]?.id, arrows: new Map(), exits: new Set<string>() } : undefined), [shown, whole, d, option]);

  const wanted = live && on && d ? attr!.id : null;
  useEffect(() => { wantStateCounts(wanted); return () => wantStateCounts(null); }, [wanted]);

  const entry = useSyncExternalStore(subscribeTrace, () => (live ? selectedEntry(agents ? 'agents' : 'cells') : null));
  const session = useSyncExternalStore(subscribeTraceSession, getTraceSession);
  const { cursor, originVersion, paused } = session, traced = session.target[agents ? 'agent' : 'cell'] !== null;

  const trace = useMemo(
    () => (entry && traced && d ? diagramTrace(model, attr!, entry, cursorEventIndex(entry, cursor), paused) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the entry is read with the table of that version
    [model, attr, d, entry, traced, cursor, originVersion, paused],
  );
  const known = wanted && counts?.attributeId === wanted ? counts : undefined;
  const byState = useMemo(() => known && d && new Map(d.states.map((s, i) => [s.id, known.counts[i] ?? 0])), [known, d]);
  const now = useMemo((): DiagramLive => ({ breakpoints: live, counts: byState, trace: trace ?? ofModel }), [live, byState, trace, ofModel]);

  const notes: string[] = [];
  if (shown && whole && traceArmed()) notes.push('Rule Trace follows one cell or agent, and this diagram is of the whole model: the state it is in now is marked. What it did is in the Trace panel, under Periodic.');
  if (trace && !trace.at) notes.push(`The traced ${one} is in no state of this diagram.`);
  if (trace?.instead) notes.push(`The ${one} came to ${elementName(attr!, trace.instead)} in this generation. Which arrow it took is not known: the trace is approximate and went another way.`);
  if (known?.none) notes.push(`${number(known.none)} ${one}${known.none === 1 ? ' is' : 's are'} in no state of this diagram.`);
  return {
    live: now, notes,
    counting: live ? on : undefined,
    approximate: trace && trace.arrows.size > 0 ? approximateNote(model, entry!) : undefined,
  };
}

const number = (n: number): string => n.toLocaleString('en-US');

/** At the right of the bar. */
export function LiveBar({ counting, approximate }: { counting?: boolean; approximate?: string }) {
  if (counting === undefined) return null;
  return (
    <span className={styles.liveBar}>
      {approximate && <span className={styles.approximate} title={`${approximate}. The state is the real one; the arrow shown may not be the one that is taken.`}>approximate</span>}
      <label title="Show how many are in each state">
        <input type="checkbox" checked={counting} onChange={e => setCountsOn(e.target.checked)} /> Counts
      </label>
    </span>
  );
}

/** How many are in a state, or in all states of a group. */
export function Count({ id }: { id: string }) {
  const { d } = useDiagramTools(), { counts } = useDiagramLive();
  if (!counts) return null;
  const sum = (optionsIn(d, id) ?? []).reduce((n, i) => n + (counts.get(d.states[i]!.id) ?? 0), 0);
  return <span className={styles.count}>{number(sum)}</span>;
}

/** The mark of a breakpoint on a state, a group or an arrow. */
export function BreakpointDot({ id }: { id: string }) {
  const { attr, subject } = useDiagramTools(), { breakpoints } = useDiagramLive();
  const on = useSyncExternalStore(subscribeTraceSession, () => hasBreakpoint(subject === 'agent' ? 'agents' : 'cells', [diagramScopeId(attr.id)], id)?.enabled);
  if (!breakpoints || on === undefined) return null;
  return <span className={`${nodeStyles.breakpointDot} ${on ? '' : nodeStyles.breakpointDotOff}`} title={on ? 'Breakpoint' : 'Breakpoint, switched off'} />;
}
