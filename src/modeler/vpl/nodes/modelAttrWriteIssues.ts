import type { CAModel } from '../../../model/types';
import { misplacedModelAttrWrites, ONLY_IN_PERIODIC_EVENTS } from '../compiler/modelAttrWrites';
import { expandMacros } from '../compiler/macroExpand';
import { expandMultiAttrs } from '../compiler/multiAttrExpand';

let last: { of: unknown[]; issues: Map<string, Set<string>> } | null = null;

/** The badge of a Set Attribute that writes a model attribute where the rule runs for each
 *  cell or agent. A macro on the canvas is marked for a node inside it, and so is the node
 *  itself when the macro is open. */
export function modelAttrWriteIssues(nodeId: string, model: CAModel): string[] {
  const of = [model.graphNodes, model.graphEdges, model.agentGraphNodes, model.agentGraphEdges, model.macroDefs, model.attributes];
  if (!last || of.some((part, k) => part !== last!.of[k])) last = { of, issues: find(model) };
  return [...last.issues.get(nodeId) ?? []];
}

function find(model: CAModel): Map<string, Set<string>> {
  const issues = new Map<string, Set<string>>();
  const mark = (id: string, name: string, why: string): void => {
    issues.set(id, (issues.get(id) ?? new Set()).add(`The Model Attribute "${name}" ${why}`));
  };
  const whole = new Set(model.attributes.filter(a => a.isModelAttribute).map(a => a.id));
  if (whole.size === 0) return issues;
  for (const [nodes, edges] of [[model.graphNodes, model.graphEdges], [model.agentGraphNodes, model.agentGraphEdges]] as const) {
    const flat = expandMacros(nodes ?? [], edges ?? [], model);
    const single = expandMultiAttrs(flat.nodes, flat.edges, model);
    for (const { id, attr, why } of misplacedModelAttrWrites(single.nodes, single.edges, model)) {
      const placed = single.origin?.get(id)?.nodeId ?? id;
      const inside = flat.origin?.get(placed);
      for (const at of inside ? [...(inside.macroPath ?? []), inside.nodeId] : [placed]) mark(at, attr.name, why);
    }
  }
  // An action or a check of a diagram that each cell or agent runs for itself.
  for (const def of model.macroDefs ?? []) {
    if (!def.owner || whole.has(def.owner.attributeId)) continue;
    for (const n of def.nodes) {
      const id = String(n.data?.config?.attributeId ?? '');
      if (n.data?.nodeType === 'setAttribute' && whole.has(id)) mark(n.id, model.attributes.find(a => a.id === id)!.name, ONLY_IN_PERIODIC_EVENTS);
    }
  }
  return issues;
}
