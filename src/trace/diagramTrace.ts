import type { Attribute, CAModel } from '../model/types';
import { siblingsOf } from '../model/diagramEdits';
import { optionsIn } from '../model/stateMachine';
import { ownersMatch, subAttrInfo } from '../modeler/vpl/compiler/subAttribute';
import { inputValues } from './machineText';
import { entryRuns, type TraceEntry, type TracePause } from './traceState';

/** What the traced cell or agent did on one state diagram, as the diagram shows it. */
export interface DiagramTrace {
  gen: number;
  /** The state it is in; undefined: in none, it does not have the tag. */
  at?: string;
  /** The state it comes to in this generation. */
  to?: string;
  /** Of every arrow that was asked: did it fire, and what its formula was worked out with. */
  arrows: Map<string, { fired: boolean; why: string }>;
  /** The exits that were taken: one per run, and a diagram may run more than once. */
  exits: Set<string>;
  /** The state or group it really came to, when the trace foretold another way (`TracePause.entered`). */
  instead?: string;
}

/**
 * `cursor`: the event Rule Trace stands on, null for the whole generation. What comes after
 * it has not happened yet; from the arrival on, the traced one IS in the next state.
 * THE STATE COMES FROM THE BOARD: also when no machine ran, for example because the node
 * that runs it was not reached.
 */
export function diagramTrace(model: CAModel, attr: Attribute, entry: TraceEntry, cursor: number | null, paused?: TracePause | null): DiagramTrace {
  const states = attr.diagram!.states, runs = entryRuns(entry).filter(r => r.attributeId === attr.id);
  const now = cursor ?? entry.events.length;
  const out: DiagramTrace = { gen: entry.gen, arrows: new Map(), exits: new Set() };
  const board = entry.snapshot, owners = subAttrInfo(attr, { attributes: siblingsOf(model, attr.id) })?.owners ?? [];
  if (board && ownersMatch(owners, id => board[id])) out.at = states[board[attr.id] ?? -1]?.id;
  for (const run of runs) {
    if (run.at > now) break;
    if (out.to) { out.at = out.to; out.to = undefined; } // it runs again, from where it came to
    const taken = run.taken && run.taken.at <= now ? run.taken : undefined;
    for (const t of run.tested) {
      if (t.at > now) continue;
      const arrow = attr.diagram!.arrows.find(a => a.id === t.arrowId);
      if (arrow) out.arrows.set(arrow.id, { fired: arrow.exits.some(x => x.id === taken?.exitId), why: inputValues(arrow, t.inputs) });
    }
    if (!taken) continue;
    out.exits.add(taken.exitId);
    // An arrow that is always taken is not asked.
    const fired = attr.diagram!.arrows.find(a => a.exits.some(x => x.id === taken.exitId));
    if (fired && !out.arrows.get(fired.id)?.fired) out.arrows.set(fired.id, { fired: true, why: '' });
    out.to = states[taken.to]?.id;
    if (cursor !== null && run.arrived !== undefined && run.arrived <= cursor) { out.at = out.to; out.to = undefined; }
  }
  // A breakpoint on a state pauses after the generation and is exact. An approximate trace of
  // that generation may have gone another way, and what really happened wins.
  if (cursor === null && paused?.entered === attr.id && paused.gen === entry.gen) {
    const came = optionsIn(attr.diagram!, paused.nodeId) ?? [], foretold = states.findIndex(s => s.id === (out.to ?? out.at));
    if (!came.includes(foretold)) {
      const at = states.find(s => s.id === paused.nodeId)?.id ?? out.at;
      return { gen: entry.gen, at, arrows: new Map(), exits: new Set(), instead: paused.nodeId };
    }
  }
  return out;
}
