import type { CAModel, GraphNode, Indicator } from '../../../model/types';
import { categoryChoice } from '../../../model/indicatorCategory';
import { placedMacroDefs } from './macroExpand';

/**
 * A rule that reads ONE CATEGORY of an indicator needs a number of its own: the engines
 * have one per indicator, and Get Indicator is a read of that one place. So each category
 * that a rule reads becomes an indicator itself, of the kind `category`, after the model's
 * own, and the nodes read that. They exist only in the model that is compiled
 * (`withStateMachines`, `stateMachineView`); the worker measures them (`measureForRules`).
 *
 * All six compilers, the memory layouts and the worker must have the same list, so it is
 * made from BOTH graphs, in one order, whichever is being compiled.
 */

const GRAPHS = ['graphNodes', 'agentGraphNodes'] as const;

function readOf(n: GraphNode, model: CAModel): { ind: Indicator; category: string } | undefined {
  if (n.data?.nodeType !== 'getIndicator') return undefined;
  const category = String(n.data.config?.category ?? '');
  const ind = category === '' ? undefined : model.indicators?.find(i => i.id === n.data.config.indicatorId);
  // Without a category to choose the setting is left over from another indicator.
  return ind && categoryChoice(ind, model) ? { ind, category } : undefined;
}

const idOf = (r: { ind: Indicator; category: string }): string => `${r.ind.id}=${r.category}`;

/** The indicators the engines have. `lowered`: a model whose state machines are already
 *  ordinary nodes. The model's own list when no rule reads a category. */
export function categoryIndicators(lowered: CAModel): Indicator[] {
  const own = lowered.indicators ?? [];
  const added = new Map<string, Indicator>();
  for (const key of GRAPHS) {
    for (const nodes of [lowered[key], ...placedMacroDefs(lowered[key], lowered.macroDefs).map(d => d.nodes)]) {
      for (const n of nodes ?? []) {
        const read = readOf(n, lowered);
        if (!read || added.has(idOf(read))) continue;
        added.set(idOf(read), {
          id: idOf(read), name: `${read.ind.name}: ${read.category}`, kind: 'category', dataType: 'integer', defaultValue: '0',
          accumulationMode: read.ind.accumulationMode, counts: { of: read.ind.id, category: read.category }, watched: false,
        });
      }
    }
  }
  return added.size > 0 ? [...own, ...added.values()] : own;
}

/** The model with `indicators` (from `categoryIndicators`), and each node that reads a
 *  category reading its own one. */
export function readCategoriesFrom(indicators: Indicator[], model: CAModel): CAModel {
  if (indicators === model.indicators || indicators.length === 0) return model;
  const rewrite = (nodes: GraphNode[]): GraphNode[] => {
    let changed = false;
    const out = nodes.map(n => {
      const read = readOf(n, model);
      const at = read ? indicators.findIndex(i => i.id === idOf(read)) : -1;
      if (at < 0) return n;
      changed = true;
      const config = { ...n.data.config, indicatorId: indicators[at]!.id, _indicatorIdx: at };
      delete (config as Record<string, unknown>).category;
      return { ...n, data: { ...n.data, config } };
    });
    return changed ? out : nodes;
  };
  return {
    ...model, indicators,
    graphNodes: rewrite(model.graphNodes ?? []),
    ...(model.agentGraphNodes ? { agentGraphNodes: rewrite(model.agentGraphNodes) } : {}),
    ...(model.macroDefs ? { macroDefs: model.macroDefs.map(d => { const nodes = rewrite(d.nodes); return nodes === d.nodes ? d : { ...d, nodes }; }) } : {}),
  };
}
