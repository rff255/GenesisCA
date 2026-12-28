import type { CAModel, GraphNode, Indicator } from '../../../model/types';
import { stateMachineView } from './stateMachines';
import { expandMacros } from './macroExpand';
import { nodesRunBy } from './divisionUse';
import { OTHER_EVENTS, WHOLE_MODEL_ROOTS } from './modelAttrWrites';
import { multiAttrSlotIndices, slotAttrKey } from './multiAttrExpand';

/** The indicators as the engines have them: the model's own, then one for each category a
 *  rule reads (`categorySlots.ts`). All that lays out memory or talks to the worker about
 *  indicators must use this list, for a position in it is what the rules hold. */
export const engineIndicators = (model: CAModel): Indicator[] => stateMachineView(model).indicators ?? [];

/**
 * What the simulator asks about the graphs BEFORE they are compiled. Here, not in
 * SimulatorView, so `verify-state-machines.mjs` can check that it also sees what a state
 * machine contains. Macros are followed, as compiling flattens them.
 */

function anyNode(model: CAModel, nodes: readonly GraphNode[] | undefined, hit: (n: GraphNode) => boolean): boolean {
  const seen = new Set<string>();
  const scan = (list: readonly GraphNode[] | undefined): boolean => !!list?.some(n => {
    if (hit(n)) return true;
    const id = n.data?.nodeType === 'macro' ? String(n.data.config?.macroDefId ?? '') : '';
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return scan(model.macroDefs?.find(d => d.id === id)?.nodes);
  });
  return scan(nodes);
}

const FIELD_NODE_TYPES: ReadonlySet<string> = new Set([
  'sampleField', 'fieldGradient', 'readCellsUnder', 'affectCellsUnder', 'secreteToField',
]);

/** Do the agents read or write the cells? If not, a WebGPU grid step needs no copy of
 *  the field between CPU and GPU around the agent step. */
export function agentGraphUsesField(model: CAModel): boolean {
  if (!model.topologyMode?.agents) return false;
  const m = stateMachineView(model);
  return anyNode(m, m.agentGraphNodes, n => FIELD_NODE_TYPES.has(n.data?.nodeType));
}

/**
 * What the worker must know about rules to run them in the order that
 * docs/areas/state-machines.md defines ("Order inside a generation"): which indicators to
 * measure before a generation, and what the events that run once for the whole model change.
 * Lists of ids, of `engineIndicators`.
 */
export interface RuleUse {
  /** Computed indicators (linked, graph, one category) that rules of cells or agents or
   *  mappings read: measured before every generation. */
  reads: string[];
  /** The same, read by periodic events only: measured when one is due. */
  eventReads: string[];
  /** Standalone indicators the periodic events read or change, and those they change. */
  eventIndicators: string[];
  eventWrites: string[];
  /** The same for the agents' step (behaviour, Agent Periodic Step, Division Event); what the
   *  cells' step and Output Mappings change; and what the Init Event of the cells changes. */
  agentIndicators: string[];
  agentWrites: string[];
  cellWrites: string[];
  initWrites: string[];
  /** Model attributes the periodic events set, a state machine's own tag included. */
  sets: string[];
}

const INDICATOR_WRITES: ReadonlySet<string> = new Set(['setIndicator', 'updateIndicator']);
const AGENT_STEP_ROOTS: ReadonlySet<string> = new Set(['behaviourStep', 'periodicStep', 'divisionEvent']);

export function ruleUse(model: CAModel): RuleUse {
  const m = stateMachineView(model);
  const computed = new Set((m.indicators ?? []).filter(i => i.kind !== 'standalone').map(i => i.id));
  const wholeAttributes = new Set(m.attributes.filter(a => a.isModelAttribute).map(a => a.id));
  const reads = new Set<string>(), eventReads = new Set<string>();
  const eventIndicators = new Set<string>(), eventWrites = new Set<string>(), sets = new Set<string>();
  const agentIndicators = new Set<string>(), agentWrites = new Set<string>(), cellWrites = new Set<string>(), initWrites = new Set<string>();
  for (const [nodes, edges] of [[m.graphNodes, m.graphEdges], [m.agentGraphNodes, m.agentGraphEdges]] as const) {
    if (!nodes?.length) continue;
    const flat = expandMacros(nodes, edges ?? [], m);
    const isEvent = (n: GraphNode): boolean => WHOLE_MODEL_ROOTS.has(n.data?.nodeType);
    for (const n of nodesRunBy(flat.nodes.filter(isEvent), flat.nodes, flat.edges)) {
      const type = n.data?.nodeType, cfg = n.data?.config ?? {}, indicator = String(cfg.indicatorId ?? '');
      if (type === 'getIndicator') (computed.has(indicator) ? eventReads : eventIndicators).add(indicator);
      if (INDICATOR_WRITES.has(type)) { eventIndicators.add(indicator); eventWrites.add(indicator); }
      if (type === 'setAttribute') {
        for (const id of [cfg.attributeId, ...multiAttrSlotIndices(cfg).map(i => cfg[slotAttrKey(i)])]) {
          if (wholeAttributes.has(String(id))) sets.add(String(id));
        }
      }
    }
    const others = flat.nodes.filter(n => OTHER_EVENTS.has(n.data?.nodeType));
    for (const n of nodesRunBy(others, flat.nodes, flat.edges)) {
      const id = String(n.data?.config?.indicatorId ?? '');
      if (n.data?.nodeType === 'getIndicator' && computed.has(id)) reads.add(id);
    }
    const inSteps = (roots: (type: string) => boolean): GraphNode[] => nodesRunBy(flat.nodes.filter(n => roots(n.data?.nodeType)), flat.nodes, flat.edges);
    for (const n of inSteps(type => AGENT_STEP_ROOTS.has(type))) {
      const id = String(n.data?.config?.indicatorId ?? ''), writes = INDICATOR_WRITES.has(n.data?.nodeType);
      if (writes || (n.data?.nodeType === 'getIndicator' && !computed.has(id))) agentIndicators.add(id);
      if (writes) agentWrites.add(id);
    }
    for (const [writes, roots] of [[cellWrites, ['step', 'outputMapping']], [initWrites, ['initEvent']]] as const) {
      for (const n of inSteps(type => (roots as readonly string[]).includes(type))) if (INDICATOR_WRITES.has(n.data?.nodeType)) writes.add(String(n.data.config?.indicatorId ?? ''));
    }
  }
  for (const id of reads) eventReads.delete(id);
  return {
    reads: [...reads], eventReads: [...eventReads], eventIndicators: [...eventIndicators], eventWrites: [...eventWrites],
    agentIndicators: [...agentIndicators], agentWrites: [...agentWrites], cellWrites: [...cellWrites], initWrites: [...initWrites], sets: [...sets],
  };
}
