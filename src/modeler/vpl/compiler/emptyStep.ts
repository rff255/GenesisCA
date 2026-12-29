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

const onlyCells = (model: CAModel): boolean => !model.topologyMode?.agents && model.topologyMode?.gridCells !== false;

/** Only cells, and nothing in their graph: somebody has just begun. That is no fault, so the
 *  simulator says it calmly. */
export const noRuleYet = (model: CAModel): boolean => onlyCells(model) && model.graphNodes.length === 0;

/** What to tell the user of a model that has only cells, and nodes but no rule for them: it is
 *  valid, and nothing will ever happen. */
export function nothingHappens(model: CAModel): string {
  if (!onlyCells(model) || noRuleYet(model) || model.graphNodes.some(n => n.data.nodeType === 'step')) return '';
  return 'No Generation Step node found. Add one: the rules of the cells start there.';
}
