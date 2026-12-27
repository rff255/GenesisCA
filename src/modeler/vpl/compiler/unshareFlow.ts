import type { GraphEdge, GraphNode } from '../../../model/types';

/**
 * WIRES THAT MEET. When two flow wires lead into one node, the compilers write that node
 * (and all that follows it) once per path, but they compute a value it reads only ONCE,
 * before the paths split (`volatileHoist.ts`). A Local Variable set on the way is then
 * read too early.
 *
 * This gives every path its own copy of the nodes from the meeting point on, so each copy
 * reads for itself. The code does not grow: it was written once per path already.
 *
 * Used for graphs with a STATE MACHINE only, whose generated nodes live on local
 * variables. Any other graph still has the problem; see docs/areas/state-machines.md.
 */

const isFlow = (e: GraphEdge): boolean => !!e.sourceHandle?.startsWith('output_flow_');

/** Values that something in the same step can change, or that belong to one path. The
 *  others are the same on every path and stay shared: a copy would cost the agent engines
 *  one of their few lists of agents. */
const CHANGES: ReadonlySet<string> = new Set(['getVariable', 'getIndicator']);
/** … and these too when a write is seen at once (asynchronous updates). */
const CHANGES_ASYNC: ReadonlySet<string> = new Set([
  'getCellAttribute', 'getOrientation', 'getFacingOrientation', 'getFacingLabels', 'getAllFacingLabels',
  'getNeighborsAttribute', 'getNeighborAttributeByIndex', 'getNeighborAttributeByTag', 'getNeighborsAttrByIndexes',
  'getNeighborOrientationByIndex', 'filterNeighbors', 'getAgentsAttribute', 'getAgentAttribute', 'getBondAttribute',
  'filterAgents', 'neighbourCensus', 'readCellsUnder', 'sampleField', 'fieldGradient',
]);

/** Does any flow input receive two wires? */
export function flowPathsMeet(edges: readonly GraphEdge[]): boolean {
  const seen = new Set<string>();
  return edges.some(e => {
    if (!isFlow(e)) return false;
    const into = `${e.target}|${e.targetHandle}`;
    return seen.has(into) || !seen.add(into);
  });
}

/** A walk through nodes reached before: everything it meets is copied, once. */
interface Copies { flow: Map<string, string>; values: Map<string, string>; outer?: Copies }

/** `nodes` must be flat (macros expanded, reroutes collapsed). */
export function unshareFlow(nodes: GraphNode[], edges: GraphEdge[], async: boolean): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (!flowPathsMeet(edges)) return { nodes, edges };
  const byId = new Map(nodes.map(n => [n.id, n]));
  const flowOut = new Map<string, GraphEdge[]>();
  const valueIn = new Map<string, GraphEdge[]>();
  const reached = new Set<string>();
  for (const e of edges) {
    const [map, key] = isFlow(e) ? [flowOut, e.source] : [valueIn, e.target];
    map.set(key, [...(map.get(key) ?? []), e]);
    if (isFlow(e)) reached.add(e.target);
  }
  const outNodes = [...nodes];
  const outEdges: GraphEdge[] = [];
  const retargeted = new Map<GraphEdge, string>();
  let made = 0;
  const copyOf = (id: string): string => {
    const n = byId.get(id)!;
    const copy = `${id}_path${++made}`;
    outNodes.push({ ...n, id: copy, data: { ...n.data } });
    return copy;
  };

  const flowCopy = (id: string, c: Copies | undefined): string | undefined =>
    (c ? c.flow.get(id) ?? flowCopy(id, c.outer) : undefined);
  const mustCopy = new Map<string, boolean>();
  /** Does the value change during the step, itself or through what it reads? */
  const changes = (id: string): boolean => {
    const known = mustCopy.get(id);
    if (known !== undefined) return known;
    mustCopy.set(id, false); // a loop of value wires is reported elsewhere
    const type = byId.get(id)?.data.nodeType ?? '';
    const yes = CHANGES.has(type) || (async && CHANGES_ASYNC.has(type)) || (valueIn.get(id) ?? []).some(e => changes(e.source));
    mustCopy.set(id, yes);
    return yes;
  };
  /** Does it come from a flow node that has a copy on this path (a loop's index)? */
  const followsCopy = (id: string, c: Copies): boolean =>
    flowCopy(id, c) !== undefined || (!flowOut.has(id) && !reached.has(id) && (valueIn.get(id) ?? []).some(e => followsCopy(e.source, c)));

  const value = (id: string, c: Copies): string => {
    const flow = flowCopy(id, c);
    if (flow) return flow;
    if (flowOut.has(id) || reached.has(id)) return id; // a flow node before the meeting point
    const known = c.values.get(id);
    if (known) return known;
    if (!changes(id) && !followsCopy(id, c)) return id;
    const copy = copyOf(id);
    c.values.set(id, copy);
    inputs(id, copy, c);
    return copy;
  };
  const inputs = (id: string, copy: string, c: Copies): void => {
    for (const e of valueIn.get(id) ?? []) outEdges.push({ ...e, id: `${e.id}_${copy}`, source: value(e.source, c), target: copy });
  };

  const visited = new Set<string>();
  const onPath = new Set<string>();
  /** Follow the flow into `id`; returns the node this path uses. */
  const enter = (id: string, c: Copies | undefined): string => {
    if (onPath.has(id) || !byId.has(id)) return id; // a circle: the compiler reports it
    if (!visited.has(id)) {
      visited.add(id);
      onPath.add(id);
      for (const e of flowOut.get(id) ?? []) {
        const to = enter(e.target, undefined);
        if (to !== e.target) retargeted.set(e, to);
      }
      onPath.delete(id);
      return id;
    }
    const mine: Copies = c && !c.flow.has(id) ? c : { flow: new Map(), values: new Map(), outer: c };
    const copy = copyOf(id);
    mine.flow.set(id, copy);
    inputs(id, copy, mine);
    onPath.add(id);
    for (const e of flowOut.get(id) ?? []) outEdges.push({ ...e, id: `${e.id}_${copy}`, source: copy, target: enter(e.target, mine) });
    onPath.delete(id);
    return copy;
  };
  for (const n of nodes) if (flowOut.has(n.id) && !reached.has(n.id)) enter(n.id, undefined);

  return {
    nodes: outNodes,
    edges: [...edges.map(e => { const to = retargeted.get(e); return to ? { ...e, target: to } : e; }), ...outEdges],
  };
}
