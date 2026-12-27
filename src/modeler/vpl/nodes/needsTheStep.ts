import type { CAModel, GraphEdge, GraphNode } from '../../../model/types';
import { inputBrushKindForNode } from '../../../model/inputMappingParams';
import { NEEDS_THE_STEP } from '../compiler/agentAbi';
import { nodesRunBy } from '../compiler/divisionUse';
import { expandMacros } from '../compiler/macroExpand';
import { getNodeDef } from './registry';

/** The nodes under `root` that only the agents' step can serve, each with what to tell the
 *  user. The compiler refuses the function for the first; the editor marks them all. */
export function stepNodesUnder(root: GraphNode, kind: 'division' | 'input', nodes: GraphNode[], edges: GraphEdge[]): Array<{ id: string; why: string }> {
  return nodesRunBy([root], nodes, edges).filter(n => NEEDS_THE_STEP[kind].has(n.data.nodeType)).map(n => ({
    id: n.id,
    why: `"${getNodeDef(n.data.nodeType)?.label}" does not work ${kind === 'division' ? 'right after a division' : 'in an Input Mapping'}. Use it in the Behaviour Step.`,
  }));
}

let last: { of: unknown[]; issues: Map<string, Set<string>> } | null = null;

/** The same for a node of the Agents canvas. A macro is marked for a node inside it. */
export function needsTheStepIssues(nodeId: string, model: CAModel): string[] {
  const of = [model.agentGraphNodes, model.agentGraphEdges, model.macroDefs, model.agentMappings];
  if (!last || of.some((part, k) => part !== last!.of[k])) {
    const { nodes, edges, origin } = expandMacros(model.agentGraphNodes ?? [], model.agentGraphEdges ?? [], model);
    const issues = new Map<string, Set<string>>();
    for (const root of nodes) {
      const kind = root.data.nodeType === 'divisionEvent' ? 'division'
        : root.data.nodeType === 'agentInputMapping' && inputBrushKindForNode('agentInputMapping', root.data.config, model) === 'editor' ? 'input' : null;
      for (const { id, why } of kind ? stepNodesUnder(root, kind, nodes, edges) : []) {
        const onCanvas = origin?.get(id)?.macroPath?.[0] ?? id;
        issues.set(onCanvas, (issues.get(onCanvas) ?? new Set()).add(why));
      }
    }
    last = { of, issues };
  }
  return [...last.issues.get(nodeId) ?? []];
}
