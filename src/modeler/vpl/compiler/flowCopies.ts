import type { GraphEdge, GraphNode } from '../../../model/types';

/**
 * What the two passes that COPY nodes share: `unshareFlow.ts` (one copy per path that
 * reaches a node) and `readWhenUsed.ts` (one copy per moment a value is read at).
 */

export const isFlow = (e: GraphEdge): boolean => !!e.sourceHandle?.startsWith('output_flow_');

/** A wire can be left over from an output its node no longer has (a Sequence or a Switch
 *  that was made shorter). No compiler follows it. */
export function isFollowed(e: GraphEdge, from: GraphNode | undefined): boolean {
  const [, output, index] = /^output_flow_(then|case)_(\d+)$/.exec(e.sourceHandle) ?? [];
  if (!from || index === undefined) return true;
  if (from.data.nodeType === 'sequence' && output === 'then') return Number(index) < 2 + (Number(from.data.config.extraCount) || 0);
  if (from.data.nodeType === 'switch' && output === 'case') return Number(index) < (Number(from.data.config.caseCount) || 0);
  return true;
}

type CopyData = GraphNode['data'] & { pathCopyOf?: string; listOwner?: string; walksCopy?: true };

/** The id of the node a copy was made from; the node's own id for any other node. */
export const originalId = (n: GraphNode): string => (n.data as CopyData).pathCopyOf ?? n.id;

export function copyNode(n: GraphNode, id: string): GraphNode {
  const data: CopyData = { ...n.data, pathCopyOf: originalId(n) };
  return { ...n, id, data };
}

/** Which nodes may write to ONE of the few lists of agents an engine has: nodes with the
 *  same owner. The copies of a node never need their list at the same time, except where
 *  one is being walked by a For Each; `readWhenUsed.ts` gives those an owner of their own. */
export const listOwner = (n: GraphNode): string => (n.data as CopyData).listOwner ?? originalId(n);

/** Must this For Each walk a COPY of its list? Yes when the list is an array variable that
 *  its own body sets: the walk is over the array as it was when the loop started. */
export const walksCopy = (n: GraphNode): boolean => !!(n.data as CopyData).walksCopy;

export function withWalkOverCopy(n: GraphNode): GraphNode {
  const data: CopyData = { ...n.data, walksCopy: true };
  return { ...n, data };
}

export function withListOwner(n: GraphNode, owner: string): GraphNode {
  const data: CopyData = { ...n.data, listOwner: owner };
  return { ...n, data };
}
