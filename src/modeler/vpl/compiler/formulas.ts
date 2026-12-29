import type { GraphEdge, GraphNode } from '../../../model/types';
import type { NodeConfig } from '../types';
import { nodesRunBy } from './divisionUse';
import { buildLogicVarMap, parseLogicExpression } from './expression/logicParser';
import { buildVarMap, clampVisibleCount, parseExpression } from './expression/parser';
import { getNodeDef } from '../nodes/registry';

// THE FORMULAS OF THE TWO EXPRESSION NODES, when they cannot be read: while somebody types, or
// left unfinished. Every engine then gives 0 for the node, so the engine does not change with
// a formula, and the compile says which one it is (`unreadFormula`). In Live that error keeps
// the last good rule running until the formula is complete.

/** What is wrong with the formula of a node. Empty: nothing, or a node without a formula. */
export function formulaIssues(nodeType: string, config: NodeConfig): string[] {
  if (nodeType !== 'expression' && nodeType !== 'logicalExpression') return [];
  const math = nodeType === 'expression', count = clampVisibleCount(config.visibleCount), text = String(config.expression ?? '');
  const { map, errors } = math ? buildVarMap(config, count) : buildLogicVarMap(config, count);
  if (!text.trim()) return [...errors, 'Enter a formula'];
  if (errors.length > 0) return errors;
  const res = math ? parseExpression(text, map) : parseLogicExpression(text, map);
  return 'error' in res ? [`Formula error: ${res.error}`] : [];
}

/** The first formula that a rule needs and that cannot be read, for the error of the compile.
 *  A node that nothing uses yet says so on its own, in the editor. */
export function unreadFormula(nodes: GraphNode[], edges: GraphEdge[]): string | undefined {
  if (!nodes.some(n => formulaIssues(n.data.nodeType, n.data.config).length > 0)) return undefined;
  const roots = nodes.filter(n => getNodeDef(n.data.nodeType)?.category === 'event');
  for (const n of nodesRunBy(roots, nodes, edges)) {
    const [issue] = formulaIssues(n.data.nodeType, n.data.config);
    if (issue) return `"${getNodeDef(n.data.nodeType)?.label}": ${issue}.`;
  }
  return undefined;
}
