import type { CAModel, GraphNode } from '../../../model/types';

/**
 * A GRAPH WITHOUT A STEP IS A RULE THAT DOES NOTHING, not an error: the other graph of the
 * model runs, and so do the events and mappings of this one. Every compiler starts from the
 * step, so one that leads nowhere is put in, here, for all engines.
 *
 * Only where the model has such entities: without grid cells there is no cell rule at all.
 */
export function withStep(nodes: GraphNode[], model: CAModel, kind: 'cells' | 'agents'): GraphNode[] {
  const there = kind === 'cells' ? model.topologyMode?.gridCells !== false : !!model.topologyMode?.agents;
  const nodeType = kind === 'cells' ? 'step' : 'behaviourStep';
  // An Agent Periodic Step brings one of its own (periodicExpand.ts).
  if (!there || nodes.some(n => n.data.nodeType === nodeType || (kind === 'agents' && n.data.nodeType === 'periodicStep'))) return nodes;
  return [...nodes, { id: '__step', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config: {} } }];
}

/** What to tell the user of a model that has only cells, and no rule for them: it is valid,
 *  and nothing will ever happen. */
export function nothingHappens(model: CAModel): string {
  if (model.topologyMode?.agents || model.topologyMode?.gridCells === false) return '';
  if (model.graphNodes.some(n => n.data.nodeType === 'step')) return '';
  return model.graphNodes.length === 0 ? 'No nodes in graph.' : 'No Generation Step node found. Add one: the rules of the cells start there.';
}
