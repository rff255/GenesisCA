import type { CAModel, GraphEdge, GraphNode } from '../../../model/types';
import { attrKeysRead, attrKeysWritten } from './asyncWriteHazard';
import { copyNode, isFlow, isFollowed } from './flowCopies';
import { readWhenUsed } from './readWhenUsed';
import { isRngNode } from './sinkAnalysis';
import { attrsUnderRoot, ownerIdsOf } from './subAttribute';
import type { TraceOriginMap } from './traceOrigin';

/**
 * WIRES THAT MEET. When two flow wires lead into one node, the compilers write that node
 * (and all that follows it) once per path, but they compute a value it reads only ONCE,
 * before the paths split (`volatileHoist.ts`). What a path stores on its way to the
 * meeting point — a Local Variable, or an attribute when a write is seen at once — was
 * then read too early: `if A > 0 then v = 1 else v = 2`, both leading to "B = v", stored
 * the v from before the branches.
 *
 * This gives every path its own copy of the nodes from the meeting point on, so each copy
 * reads for itself. The code does not grow: it was written once per path already.
 *
 * ONLY WHERE IT MATTERS. A meeting point is left alone unless something that runs after
 * the paths split can change what is read after they meet (or a loop after it needs a new
 * value for every pass), and of the values only those are copied. Every other graph
 * compiles to the same bytes.
 *
 * AN ATTRIBUTE THAT IS READ ONCE STAYS READ ONCE. A value that is also used OUTSIDE the
 * part after the meeting point is not copied for an attribute: one node that reads it and
 * is wired to several places reads once, before the first of them
 * (docs/areas/compiler-core.md), and two wires that meet do not change that. A Local
 * Variable is read again wherever it is used, so there it is. The same rule between uses
 * that no meeting point separates is the last step, `readWhenUsed.ts`.
 *
 * Every compiler runs this at the same point: after all lowerings, before accessor CSE.
 */

/** Can a write to an attribute be read again under this root? The rule of `compileRoot`
 *  in compile.ts (`hazardEligible`); the other compilers have the same one. */
function writesAreSeen(rootType: string, model: CAModel): boolean {
  switch (rootType) {
    case 'step': case 'initEvent': return model.properties?.updateMode === 'asynchronous';
    case 'behaviourStep': return model.centerBased?.agentUpdateMode !== 'sync';
    case 'divisionEvent': case 'agentInputMapping': return true;
    default: return false;
  }
}

const variableKey = (n: GraphNode): string => `variable ${String(n.data.config.variableId ?? '')}`;

/** What `n` reads / writes that can change while the rule runs. Reading a sub-attribute
 *  also reads the parents that decide whether it is there. */
function keysRead(n: GraphNode, attributes: boolean, ownersOf: (attrId: string) => string[]): string[] {
  return n.data.nodeType === 'getVariable' ? [variableKey(n)] : attributes ? attrKeysRead(n).flatMap(k => [k, ...ownersOf(k)]) : [];
}
function keysWritten(n: GraphNode, attributes: boolean): string[] {
  const t = n.data.nodeType;
  return t === 'setVariable' || t === 'setArrayElement' ? [variableKey(n)] : attributes ? attrKeysWritten(n) : [];
}

export interface FlatGraph { nodes: GraphNode[]; edges: GraphEdge[] }

/** `nodes` must be flat (macros expanded, reroutes collapsed, every lowering done).
 *  `origin` names the user's node behind each copy, for Rule Trace. */
export function unshareFlow(nodes: GraphNode[], edges: GraphEdge[], model: CAModel): FlatGraph & { origin: TraceOriginMap } {
  const origin: TraceOriginMap = new Map();
  return { ...readWhenUsed(unshareMeetings({ nodes, edges }, model, origin), origin), origin };
}

function unshareMeetings(graph: FlatGraph, model: CAModel, origin: TraceOriginMap): FlatGraph {
  const into = new Map<string, number>();
  const left = new Set<string>();
  for (const e of graph.edges) if (isFlow(e)) { into.set(e.target, (into.get(e.target) ?? 0) + 1); left.add(e.source); }
  if (![...into.values()].some(n => n > 1)) return graph;
  // Each root is compiled on its own, so only wires that meet under ONE root matter.
  for (const n of graph.nodes) if (left.has(n.id) && !into.has(n.id)) {
    graph = unshareRoot(graph, n, writesAreSeen(n.data.nodeType, model), ownerIdsOf(attrsUnderRoot(model, n.data.nodeType)), origin);
  }
  return graph;
}

/** `after`: the nodes that can ONLY be reached through this meeting point, itself included. */
interface MeetingPoint { after: Set<string>; written: Set<string>; changes: Map<string, Change> }
/** Why a value can differ from path to path: a Local Variable, or something else. */
type Change = 'variable' | 'other' | null;
/** One arrival at the meeting point `at`: its own copy of `at.after` and of their values. */
interface Copies { at: MeetingPoint; flow: Map<string, string>; values: Map<string, string>; outer?: Copies }

function unshareRoot(graph: FlatGraph, root: GraphNode, attributes: boolean, ownersOf: (attrId: string) => string[], origin: TraceOriginMap): FlatGraph {
  const { nodes, edges } = graph;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const flowOut = new Map<string, GraphEdge[]>();
  const valueIn = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    if (isFlow(e) && !isFollowed(e, byId.get(e.source))) continue;
    const [map, key] = isFlow(e) ? [flowOut, e.source] : [valueIn, e.target];
    const list = map.get(key);
    if (list) list.push(e); else map.set(key, [e]);
  }

  // --- The flow nodes this root reaches, each before everything that follows it. ---
  const order: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  let circle = false;
  const visit = (id: string): void => {
    state.set(id, 'open');
    for (const e of flowOut.get(id) ?? []) {
      if (!byId.has(e.target)) continue;
      const s = state.get(e.target);
      if (s === 'open') circle = true; else if (!s) visit(e.target);
    }
    state.set(id, 'done');
    order.push(id);
  };
  visit(root.id);
  order.reverse();
  if (circle) return graph; // the compiler reports it
  const position = new Map(order.map((id, i) => [id, i]));
  const wiresIn = new Map<string, string[]>();
  for (const id of order) for (const e of flowOut.get(id) ?? []) if (position.has(e.target)) wiresIn.set(e.target, [...(wiresIn.get(e.target) ?? []), id]);
  if (![...wiresIn.values()].some(w => w.length > 1)) return graph;

  /** The last node every path to `id` goes through: where the paths split. */
  const split = new Map<string, string>();
  for (const id of order.slice(1)) {
    split.set(id, wiresIn.get(id)!.reduce((a, b) => {
      while (a !== b) if (position.get(a)! > position.get(b)!) a = split.get(a)!; else b = split.get(b)!;
      return a;
    }));
  }
  const following = (id: string): Set<string> => {
    const out = new Set([id]);
    for (const x of out) for (const e of flowOut.get(x) ?? []) if (position.has(e.target)) out.add(e.target);
    return out;
  };

  /** The flow nodes that use a value, directly or through other values. */
  const usedBy = new Map<string, Set<string>>();
  for (const id of order) {
    const seen = new Set([id]);
    for (const x of seen) for (const e of valueIn.get(x) ?? []) {
      if (position.has(e.source) || !byId.has(e.source)) continue;
      seen.add(e.source);
      const users = usedBy.get(e.source);
      if (users) users.add(id); else usedBy.set(e.source, new Set([id]));
    }
  }

  const behind = (id: string): Set<string> => {
    const out = new Set([id]);
    for (const x of order) if (out.has(split.get(x)!)) out.add(x);
    return out;
  };
  /** What runs inside a loop. */
  const inLoop = new Set<string>();
  for (const id of order) for (const e of flowOut.get(id) ?? []) {
    if (e.sourceHandle === 'output_flow_body' && position.has(e.target)) for (const x of following(e.target)) inLoop.add(x);
  }

  /** Must every path that meets here have its own copy of this value? */
  const isOwn = (id: string, at: MeetingPoint): boolean => {
    const users = usedBy.get(id), change = users && changes(id, at);
    return !!change && (change === 'variable' || [...users!].every(u => at.after.has(u)));
  };
  const changes = (id: string, at: MeetingPoint): Change => {
    const known = at.changes.get(id);
    if (known !== undefined) return known;
    at.changes.set(id, null); // a circle of value wires is reported elsewhere
    const n = byId.get(id);
    if (!n) return null;
    const read = keysRead(n, attributes, ownersOf).filter(k => at.written.has(k));
    const inputs = (valueIn.get(id) ?? []).map(e => (position.has(e.source)
      // A loop's own index or element, or what another node after the meeting point gives.
      ? at.after.has(e.source) && 'other' : changes(e.source, at)));
    const change = n.data.nodeType === 'getVariable' && read.length > 0 || inputs.includes('variable') ? 'variable'
      : read.length > 0 || inputs.some(Boolean)
      // Shared, a random number would be drawn before the loop: one for all its passes.
      || (isRngNode(n) && [...usedBy.get(id) ?? []].some(u => inLoop.has(u) && at.after.has(u))) ? 'other' : null;
    at.changes.set(id, change);
    return change;
  };

  const meeting = new Map<string, MeetingPoint>();
  // Last ones first: one that only LEADS to another that needs copies needs them too, or
  // that other one is still written twice from the same nodes.
  for (const id of [...order].reverse()) {
    if ((wiresIn.get(id)?.length ?? 0) < 2) continue;
    const written = new Set<string>();
    for (const x of following(split.get(id)!)) for (const k of keysWritten(byId.get(x)!, attributes)) written.add(k);
    const at: MeetingPoint = { after: behind(id), written, changes: new Map() };
    if ([...usedBy.keys()].some(v => isOwn(v, at)) || [...following(id)].some(x => meeting.has(x))) meeting.set(id, at);
  }
  if (meeting.size === 0) return graph;

  // --- Walk every path once; from the second time a meeting point is entered, copy. ---
  const outNodes = [...nodes];
  const outEdges: GraphEdge[] = [];
  const retargeted = new Map<GraphEdge, string>();
  const copyOf = (id: string): string => {
    const n = byId.get(id)!;
    const copy = `${id}_path${outNodes.length}`;
    outNodes.push(copyNode(n, copy));
    origin.set(copy, { nodeId: id });
    return copy;
  };
  const flowCopy = (id: string, c: Copies | undefined): string | undefined =>
    (c ? c.flow.get(id) ?? flowCopy(id, c.outer) : undefined);
  const value = (id: string, c: Copies | undefined): string => {
    if (!c) return id;
    if (position.has(id)) return flowCopy(id, c) ?? id;
    if (!isOwn(id, c.at)) return value(id, c.outer);
    const known = c.values.get(id);
    if (known) return known;
    const copy = copyOf(id);
    c.values.set(id, copy);
    inputs(id, copy, c);
    return copy;
  };
  const inputs = (id: string, copy: string, c: Copies): void => {
    for (const e of valueIn.get(id) ?? []) outEdges.push({ ...e, id: `${e.id}_${copy}`, source: value(e.source, c), target: copy });
  };
  const entered = new Set<string>();
  /** Follow the flow into `id`; returns the node this path uses. */
  const enter = (id: string, c: Copies | undefined): string => {
    // A node that can also be reached around the meeting point does not belong to the copy.
    while (c && !c.at.after.has(id)) c = c.outer;
    const at = meeting.get(id);
    const before = c ? c.flow.get(id) : entered.has(id) ? id : undefined;
    if (before !== undefined && !at) return before;
    const mine = before !== undefined && at ? { at, flow: new Map(), values: new Map(), outer: c } : c;
    if (!mine) {
      entered.add(id);
      for (const e of flowOut.get(id) ?? []) if (position.has(e.target)) {
        const to = enter(e.target, undefined);
        if (to !== e.target) retargeted.set(e, to);
      }
      return id;
    }
    const copy = copyOf(id);
    mine.flow.set(id, copy);
    inputs(id, copy, mine);
    for (const e of flowOut.get(id) ?? []) if (position.has(e.target)) outEdges.push({ ...e, id: `${e.id}_${copy}`, source: copy, target: enter(e.target, mine) });
    return copy;
  };
  enter(root.id, undefined);
  return {
    nodes: outNodes,
    edges: [...edges.map(e => { const to = retargeted.get(e); return to ? { ...e, target: to } : e; }), ...outEdges],
  };
}
