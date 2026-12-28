import type { MacroOwner } from '../model/types';
import type { TraceOrigin } from '../modeler/vpl/compiler/traceOrigin';
import type { TraceEvent, TraceValue } from '../simulator/engine/traceRunner';

/**
 * A TRACE, READ AS STATE MACHINES: which state the entity was in, which arrows were asked
 * and what they answered, which one fired, and which rules of the diagram ran. The records
 * themselves are about generated nodes, which nobody drew; what each one is part of stands
 * in its origin (compiler/machineTrace.ts).
 *
 * WHAT PROVES THAT SOMETHING RAN is its flow record (`f`), never a value record: values are
 * often computed ahead of the flow, also those of an arrow that is never asked.
 */

export interface ArrowTest {
  arrowId: string;
  /** The event that shows it. */
  at: number;
  /** What the inputs of its formula gave. */
  inputs: Map<string, TraceValue>;
}
export interface MachineRun {
  attributeId: string;
  /** The Run node and the macros around it, instance ids. Several runs may share one. */
  path: string[];
  /** The event of the Run node. */
  at: number;
  /** The number the tag had; undefined: the entity does not have the tag. */
  from?: number;
  tested: ArrowTest[];
  taken?: { exitId: string; to: number; at: number };
  /** The event that set the state. */
  arrived?: number;
  /** The owned graphs that ran, in order, checks included: their first flow event. */
  graphs: Array<{ id: string; at: number }>;
}

export function machineRuns(
  events: readonly TraceEvent[], originOf: (loweredId: string) => TraceOrigin, ownerOf: (graphId: string) => MacroOwner | undefined,
): MachineRun[] {
  const runs: MachineRun[] = [];
  /** By path: the run that is going on there, or the last one. */
  const now = new Map<string, MachineRun>();
  const values = new Map<string, TraceValue>();
  /** Values are read when the NEXT flow node starts: an inline one is written after `f`. */
  let reading: (() => void) | undefined;
  const settle = (): void => { reading?.(); reading = undefined; };
  const test = (run: MachineRun, arrowId: string, at: number): ArrowTest | undefined => {
    if (run.tested.some(t => t.arrowId === arrowId)) return undefined;
    const t = { arrowId, at, inputs: new Map<string, TraceValue>() };
    run.tested.push(t);
    return t;
  };
  events.forEach((e, at) => {
    if (e[0] !== 'f' && e[0] !== 'v') return;
    const o = originOf(e[1]), mark = o.machine, path = o.macroPath ?? [];
    const key = [...path, o.nodeId].join('/');
    if (e[0] === 'v') {
      if (mark && (mark.out ?? e[2]) === e[2]) values.set(`${key}|${mark.part}|${mark.at}|${mark.name}`, e[3]);
      return;
    }
    settle();
    path.forEach((_, i) => {
      const run = now.get(path.slice(0, i + 1).join('/')), id = path[i + 1];
      if (!run || id === undefined || run.graphs.some(g => g.id === id)) return;
      run.graphs.push({ id, at });
      const owner = ownerOf(id);
      if (owner?.role === 'check') test(run, owner.elementId, at);
    });
    if (mark?.part === 'run') {
      const run: MachineRun = { attributeId: mark.attributeId, path: [...path, o.nodeId], at, tested: [], graphs: [] };
      now.set(key, run);
      if (mark.attributeId) runs.push(run);
      return;
    }
    const run = mark && now.get(key);
    if (!run) return;
    if (mark.part === 'from') reading = () => { run.from = Number(values.get(`${key}|from|undefined|undefined`)); };
    if (mark.part === 'test') {
      const t = test(run, mark.at!, at), start = `${key}|input|${mark.at}|`;
      if (t) reading = () => { for (const [k, v] of values) if (k.startsWith(start)) t.inputs.set(k.slice(start.length), v); };
    }
    if (mark.part === 'take') run.taken ??= { exitId: mark.at!, to: mark.to!, at };
    if (mark.part === 'arrive') run.arrived = at;
  });
  settle();
  return runs;
}

/**
 * The flow events a user would call steps: every node they drew, and of a machine the Run
 * node, each arrow that said no, the arrow that fired, and the arrival.
 */
export function stepEvents(events: readonly TraceEvent[], originOf: (loweredId: string) => TraceOrigin, runs: readonly MachineRun[], exitsOf: (arrowId: string) => readonly string[]): number[] {
  const machine = new Set<number>();
  for (const r of runs) {
    machine.add(r.at);
    for (const t of r.tested) if (!r.taken || !exitsOf(t.arrowId).includes(r.taken.exitId)) machine.add(t.at);
    if (r.taken) machine.add(r.taken.at);
    if (r.arrived !== undefined) machine.add(r.arrived);
  }
  return events.flatMap((e, i) => (e[0] === 'f' && (machine.has(i) || !originOf(e[1]).machine) ? [i] : []));
}
