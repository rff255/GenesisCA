import type { CAModel, GraphEdge, GraphNode, MacroDef } from './types';
import { MULTI_ATTR_TYPES } from '../modeler/vpl/compiler/multiAttrExpand';

/** Rewriting node settings and wires in EVERY graph a model holds. */

/** Patch configs of graph nodes matching a predicate */
export function patchNodes(
  nodes: GraphNode[],
  pred: (cfg: Record<string, string | number | boolean>, nodeType: string) => boolean,
  patch: (cfg: Record<string, string | number | boolean>, nodeType: string) => Record<string, string | number | boolean>,
): GraphNode[] {
  let changed = false;
  const result = nodes.map(n => {
    if (n.data.config && pred(n.data.config, n.data.nodeType)) {
      changed = true;
      return { ...n, data: { ...n.data, config: patch({ ...n.data.config }, n.data.nodeType) } };
    }
    return n;
  });
  return changed ? result : nodes;
}

/** Apply patchNodes to the Cells graph, the Agents graph, the Overseer graph,
 *  AND all macroDef subgraphs. Scanning `agentGraphNodes` + `overseerGraphNodes`
 *  too is what keeps a deleted attribute / neighbourhood / mapping / indicator /
 *  preset from stranding a `_undef` config in the other graphs (the same
 *  cascade bug class the cells graph has). Call sites spread the result
 *  (`...patched`) so adding a graph here can never silently miss a site. */
export function patchAllNodes(
  model: CAModel,
  pred: (cfg: Record<string, string | number | boolean>, nodeType: string) => boolean,
  patch: (cfg: Record<string, string | number | boolean>, nodeType: string) => Record<string, string | number | boolean>,
): { graphNodes: GraphNode[]; agentGraphNodes: GraphNode[]; overseerGraphNodes: GraphNode[]; macroDefs: MacroDef[] } {
  const graphNodes = patchNodes(model.graphNodes, pred, patch);
  const agentGraphNodes = patchNodes(model.agentGraphNodes ?? [], pred, patch);
  const overseerGraphNodes = patchNodes(model.overseerGraphNodes ?? [], pred, patch);
  let macrosChanged = false;
  const macroDefs = (model.macroDefs || []).map(m => {
    const patched = patchNodes(m.nodes, pred, patch);
    if (patched !== m.nodes) { macrosChanged = true; return { ...m, nodes: patched }; }
    return m;
  });
  return { graphNodes, agentGraphNodes, overseerGraphNodes, macroDefs: macrosChanged ? macroDefs : (model.macroDefs || []) };
}

/** Drop EDGES matching a predicate, within one graph. The edge sibling of
 *  `patchNodes` — array identity is preserved when nothing matched, so an edit
 *  that prunes nothing cannot re-render every graph. The predicate receives the
 *  edge's SOURCE node (edges carry only ids, and every caller so far needs the
 *  source's nodeType + config to decide). */
export function pruneEdges(
  nodes: GraphNode[],
  edges: GraphEdge[],
  drop: (edge: GraphEdge, source: GraphNode | undefined, target: GraphNode | undefined) => boolean,
): GraphEdge[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  let changed = false;
  const result = edges.filter(e => {
    if (drop(e, byId.get(e.source), byId.get(e.target))) { changed = true; return false; }
    return true;
  });
  return changed ? result : edges;
}

/** Apply `pruneEdges` to the Cells graph, the Agents graph, the Overseer graph,
 *  AND every macroDef subgraph — the four stores `patchAllNodes` fans across.
 *
 *  ⚠ NOTHING ELSE in this reducer removes edges on a model edit: `patchAllNodes`
 *  rewrites node CONFIGS only, so a port that VANISHES (a deleted / retyped
 *  input-mapping parameter) needs this. **Drop, never repoint** — an edge
 *  re-aimed at a neighbouring channel silently resolves to the WRONG value
 *  (the `STALE_SLOT_HANDLE` rule).
 *
 *  ⚠ Its result carries `macroDefs` too, so a call site that spreads BOTH this
 *  and `patchAllNodes` would have the SECOND spread win. Combine them
 *  deliberately (or call only one) — no current site needs both. */
export function patchAllEdges(
  model: CAModel,
  drop: (edge: GraphEdge, source: GraphNode | undefined, target: GraphNode | undefined) => boolean,
): { graphEdges: GraphEdge[]; agentGraphEdges: GraphEdge[]; overseerGraphEdges: GraphEdge[]; macroDefs: MacroDef[] } {
  const graphEdges = pruneEdges(model.graphNodes, model.graphEdges, drop);
  const agentGraphEdges = pruneEdges(model.agentGraphNodes ?? [], model.agentGraphEdges ?? [], drop);
  const overseerGraphEdges = pruneEdges(model.overseerGraphNodes ?? [], model.overseerGraphEdges ?? [], drop);
  let macrosChanged = false;
  const macroDefs = (model.macroDefs || []).map(m => {
    const pruned = pruneEdges(m.nodes, m.edges, drop);
    if (pruned !== m.edges) { macrosChanged = true; return { ...m, edges: pruned }; }
    return m;
  });
  return { graphEdges, agentGraphEdges, overseerGraphEdges, macroDefs: macrosChanged ? macroDefs : (model.macroDefs || []) };
}

/** Clear a config field to '' if it matches a deleted ID */
export function clearDeletedId(model: CAModel, field: string, deletedId: string) {
  return patchAllNodes(
    model,
    cfg => cfg[field] === deletedId,
    cfg => { cfg[field] = ''; return cfg; },
  );
}

/** Multi-attribute slots: clear any extra `attr_${i}` slot key that names a
 *  deleted attribute on the multi-attr accessor nodes (Get/Set Attribute, Get
 *  Model Attribute, the by-id agent pair). Scoped by node type so
 *  moveSelfToNeighbor's `attr_${i}` payload slots are untouched. */
export function clearDeletedSlotIds(model: CAModel, deletedId: string) {
  return patchAllNodes(
    model,
    (cfg, nodeType) => MULTI_ATTR_TYPES.has(nodeType)
      && Object.keys(cfg).some(k => /^attr_\d+$/.test(k) && cfg[k] === deletedId),
    cfg => {
      for (const k of Object.keys(cfg)) {
        if (/^attr_\d+$/.test(k) && cfg[k] === deletedId) cfg[k] = '';
      }
      return cfg;
    },
  );
}
