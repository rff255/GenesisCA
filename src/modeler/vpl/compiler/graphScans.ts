import type { CAModel, GraphNode } from '../../../model/types';
import { stateMachineView } from './stateMachines';

/**
 * Two questions the simulator asks about the graphs BEFORE they are compiled. Here,
 * not in SimulatorView, so `verify-state-machines.mjs` can check that they also see
 * what a state machine contains. Both follow macros, as compiling flattens them.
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

/** Does any rule read a COMPUTED (graph / linked) indicator? Then the worker refreshes
 *  those once per GENERATION instead of once per drawn frame, so what a rule sees does
 *  not depend on the generations-per-frame setting. */
export function rulesReadComputedIndicators(model: CAModel): boolean {
  const computed = new Set((model.indicators || []).filter(i => i.kind !== 'standalone').map(i => i.id));
  if (computed.size === 0) return false;
  const m = stateMachineView(model);
  const reads = (n: GraphNode): boolean => n.data?.nodeType === 'getIndicator' && computed.has(String(n.data.config?.indicatorId));
  return anyNode(m, m.graphNodes, reads) || anyNode(m, m.agentGraphNodes, reads);
}
