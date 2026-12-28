import type { Attribute, CAModel, DiagramArrow, DiagramInput } from '../model/types';
import { arrowOf, attributeOf } from '../model/diagramEdits';
import { isAnswer } from '../model/diagramText';
import { elementName } from '../model/stateMachine';
import type { TraceValue } from '../simulator/engine/traceRunner';
import { formatNumber } from './traceValues';
import type { MachineRun } from './traceMachines';

/** What Rule Trace says about a state machine, in words. */

const stateOf = (attr: Attribute, option: number): string => {
  const s = attr.diagram?.states[option];
  return s ? elementName(attr, s.id) : `(${option})`;
};

const valueOf = (input: DiagramInput | undefined, v: TraceValue): string =>
  (typeof v === 'boolean' || (input && isAnswer(input)) ? (Number(v) !== 0 ? 'true' : 'false') : typeof v === 'number' ? formatNumber(v) : String(v ?? '?'));

/** "crowded = 4, old = true": what the formula of an arrow was worked out with. */
export function inputValues(arrow: DiagramArrow, inputs: ReadonlyMap<string, TraceValue> | undefined): string {
  const { check } = arrow;
  if (check.kind !== 'formula' || !inputs) return '';
  // In the order of the panel. One the formula does not name was not worked out.
  return check.inputs.filter(x => inputs.has(x.name)).map(x => `${x.name} = ${valueOf(x, inputs.get(x.name)!)}`).join(', ');
}

/** "Stem → Neuron", or of a decision with several exits "Stem → Neuron / Skin". */
export const arrowName = (attr: Attribute, arrow: DiagramArrow, exitId?: string): string =>
  `${elementName(attr, arrow.from)} → ${arrow.exits.filter(x => !exitId || x.id === exitId).map(x => elementName(attr, x.to)).join(' / ')}`;

/** The arrow as a step names it: "1 → Neuron", with the number it has on the diagram, and
 *  "Alive: 1 → Dying" when it is an arrow of a group around the state. */
function shortArrow(attr: Attribute, run: MachineRun, arrow: DiagramArrow, exitId?: string): string {
  const same = attr.diagram!.arrows.filter(a => a.from === arrow.from);
  const own = run.from !== undefined && attr.diagram!.states[run.from]?.id === arrow.from;
  const to = arrow.exits.filter(x => !exitId || x.id === exitId).map(x => elementName(attr, x.to)).join(' / ');
  return `${own ? '' : `${elementName(attr, arrow.from)}: `}${same.length > 1 ? `${same.indexOf(arrow) + 1} ` : ''}→ ${to}`;
}

/** What event `at` says about a state machine: the text of its step. `check`: the event is
 *  itself a node somebody drew, the first one of a check that is a graph, and it is shown
 *  after what that check answered. */
export function machineStepText(model: CAModel, runs: readonly MachineRun[], at: number): { text: string; check?: boolean } | undefined {
  for (const run of runs) {
    const attr = attributeOf(model, run.attributeId);
    if (!attr?.diagram) continue;
    if (run.at === at) return { text: `${attr.name}: ${run.from === undefined ? 'not there, so nothing happens' : `in ${stateOf(attr, run.from)}`}` };
    const { taken } = run, fired = taken && arrowOf(attr.diagram, taken.exitId);
    if (taken?.at === at) {
      if (!fired) return { text: `→ ${stateOf(attr, taken.to)}` };
      const why = fired.check.kind === 'always' ? 'always' : inputValues(fired, run.tested.find(t => t.arrowId === fired.id)?.inputs);
      return { text: `${shortArrow(attr, run, fired, taken.exitId)}: fires${why && ` (${why})`}` };
    }
    if (run.arrived === at && taken) return { text: `${attr.name} is ${stateOf(attr, taken.to)} now` };
    const test = run.tested.find(t => t.at === at), arrow = test && arrowOf(attr.diagram, test.arrowId);
    if (arrow && test && arrow !== fired) {
      const why = inputValues(arrow, test.inputs);
      return { text: `${shortArrow(attr, run, arrow)}: no${why && ` (${why})`}`, check: arrow.check.kind === 'graph' };
    }
  }
  return undefined;
}
