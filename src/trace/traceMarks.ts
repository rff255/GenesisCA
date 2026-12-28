/** RULE TRACE: which nodes and wires of the graph on the canvas light up, and what each
 *  port carried. No DOM in it, so `scripts/test-rule-trace.mjs` runs the shipped code.
 *
 *  A WIRE IS LIT WHEN THE REAL PORT BEHIND IT WAS RECORDED. A macro is not in the compiled
 *  rule: expandMacros joins its wires. So a wire out of a macro is asked for the port inside
 *  that feeds it, at any depth, and through a macro that only passes a wire on for the port
 *  outside that feeds that. The same the other way for "did the node it leads to run".
 *
 *  Everything here is in the space of INSTANCE ids: inside a macro with two instances, a
 *  node or a wire is lit when it ran in one of them (see traceGraphMap.ts on the two kinds
 *  of ids). */

import type { TraceOrigin } from '../modeler/vpl/compiler/traceOrigin';
import { isLinkedOrigin, originPort } from '../modeler/vpl/compiler/traceOrigin';
import { diagramOfScope } from '../modeler/vpl/graphState';
import type { TraceValue } from '../simulator/engine/traceRunner';
import type { EditorTraceIndex, TraceEditorEdge, TraceEditorNode, TraceMacroDef, TracePort } from './traceGraphMap';
import { buildEditorTraceIndex, originInEditorScope, traceRootNodeId, valueConeFrom } from './traceGraphMap';
import type { TraceEntry } from './traceState';

/** One user PORT's record. A composite port (vector / colour) was lowered to
 *  one scalar node per component, so its record arrives in pieces. */
export interface TracePortRecord {
  value?: TraceValue;
  components?: Record<string, TraceValue>;
}

export interface TraceNodeView {
  /** How many times a FLOW record named this node at/under the cursor. */
  flowCount: number;
  /** The flow OUTPUT ports taken, in order, first occurrence only. */
  taken: string[];
  /** user port id → its latest record at/under the cursor. */
  ports: Map<string, TracePortRecord>;
}

export interface TraceMarks {
  /** node id → the `data-trace` token it carries. */
  nodes: Map<string, 'hit' | 'hit current' | 'dark'>;
  edges: Map<string, 'value' | 'flow'>;
  view: Map<string, TraceNodeView>;
  index: EditorTraceIndex;
}

interface TracedGraph { size: number; types: Map<string, string | undefined>; index: EditorTraceIndex }
interface Port extends TracePort { path: readonly string[] }

const typeOf = (n: TraceEditorNode): string | undefined => (n.data as { nodeType?: string } | undefined)?.nodeType;
const at = (path: readonly string[], nodeId: string): string => [...path, nodeId].join('/');

/** One index per graph, as long as its wires are the same. */
const graphs = new WeakMap<readonly TraceEditorEdge[], TracedGraph>();
function tracedGraph(nodes: readonly TraceEditorNode[], edges: readonly TraceEditorEdge[]): TracedGraph {
  let g = graphs.get(edges);
  if (g?.size !== nodes.length) graphs.set(edges, g = { size: nodes.length, types: new Map(nodes.map(n => [n.id, typeOf(n)])), index: buildEditorTraceIndex(nodes, edges) });
  return g!;
}

export interface TraceMarksInput {
  entry: Pick<TraceEntry, 'events' | 'root'>;
  /** The event the cursor stands on; null: the whole trace. */
  cursor: number | null;
  /** The open scope, without the leading 'root'. */
  scope: readonly string[];
  /** The graph on the canvas, and the one at the top of it. */
  open: { nodes: readonly TraceEditorNode[]; edges: readonly TraceEditorEdge[] };
  root: { nodes: readonly TraceEditorNode[]; edges: readonly TraceEditorEdge[] };
  defs: readonly TraceMacroDef[];
  defOf: (instanceId: string) => string;
  originOf: (loweredId: string) => TraceOrigin;
  /** Does a node of this type do something? Comments and groups do not. */
  isRule: (nodeType: string) => boolean;
}

export function traceMarks({ entry, cursor, scope, open, root, defs, defOf, originOf, isRule }: TraceMarksInput): TraceMarks {
  const end = cursor === null ? entry.events.length - 1 : Math.min(cursor, entry.events.length - 1);
  const here = tracedGraph(open.nodes, open.edges), index = here.index;
  const defById = new Map(defs.map(d => [d.id, d]));
  const graphOf = (path: readonly string[]): TracedGraph | undefined => {
    const id = path.length > 0 ? defOf(path[path.length - 1]!) : undefined;
    if (id === scope[scope.length - 1]) return here;
    const g = id === undefined ? root : defById.get(id);
    return g && tracedGraph(g.nodes, g.edges);
  };
  const typeAt = (path: readonly string[], nodeId: string): string | undefined => graphOf(path)?.types.get(nodeId);
  /** The wires that lead to the ports of the end node of a macro. */
  const outcomes = (path: readonly string[]): EditorTraceIndex['wires'] => {
    const g = graphOf(path);
    return (g?.index.wires ?? []).filter(w => g!.types.get(w.to.nodeId) === 'macroOutput');
  };

  // --- what was recorded, by instance path ---------------------------------
  const ran = new Set<string>(), taken = new Set<string>(), ports = new Map<string, TracePortRecord>();
  const view = new Map<string, TraceNodeView>();
  const flowHit = new Set<string>(), valueHit = new Set<string>();
  /** The instances of the open graph that a record is in. */
  const prefixes = new Map<string, string[]>();
  const nodeView = (id: string): TraceNodeView => {
    let v = view.get(id);
    if (!v) view.set(id, v = { flowCount: 0, taken: [], ports: new Map() });
    return v;
  };
  for (let i = 0; i <= end; i++) {
    const ev = entry.events[i]!;
    if (ev[0] === 'q') continue; // a stubbed host call, not a node
    const o = originOf(ev[1]);
    if (isLinkedOrigin(o)) continue; // a synthesized colour pass has no node
    const path = o.macroPath ?? [], key = at(path, o.nodeId);
    const step = ev[0] === 'f' && (!o.machine || o.machine.part === 'run');
    const portId = ev[0] === 'f' ? '' : originPort(o, ev[2]);
    if (ev[0] === 'f') ran.add(key);
    if (ev[0] === 'o' && portId) taken.add(`${key}:${portId}`);
    if (ev[0] === 'v' && portId) {
      let rec = ports.get(`${key}:${portId}`);
      if (!rec) ports.set(`${key}:${portId}`, rec = {});
      if (o.component) (rec.components ??= {})[o.component] = ev[3]; else rec.value = ev[3];
    }
    const lit = originInEditorScope(o, scope, defOf);
    if (!lit.visible) continue;
    const start = scope.length > 0 ? path.findIndex(id => defOf(id) === scope[0]) : 0;
    const prefix = path.slice(0, start + scope.length);
    prefixes.set(prefix.join('/'), prefix);
    const inside = path.length > prefix.length, nv = nodeView(lit.nodeId);
    if (ev[0] === 'f') {
      flowHit.add(lit.nodeId);
      if (step && !(inside && diagramOfScope(defOf(lit.nodeId)) !== undefined)) nv.flowCount++;
    } else if (ev[0] === 'v') {
      valueHit.add(lit.nodeId);
      if (!inside && portId) nv.ports.set(portId, ports.get(`${key}:${portId}`)!);
    } else if (!inside && portId && !nv.taken.includes(portId)) nv.taken.push(portId);
  }
  // A macro that only passes wires on has no record: its instances follow from the graphs.
  if (diagramOfScope(scope[0]) === undefined) {
    let found: string[][] = [[]];
    for (const id of scope) found = found.flatMap(p => [...graphOf(p)?.types ?? []].filter(([n, type]) => type === 'macro' && defOf(n) === id).map(([n]) => [...p, n]));
    for (const p of found) prefixes.set(p.join('/'), p);
  }

  // The root normally has a record of its own; a colour pass, or an older trace, has none.
  const rootNodeId = scope.length === 0 ? traceRootNodeId(entry.root, open.nodes) : null;
  if (rootNodeId) {
    flowHit.add(rootNodeId);
    const rv = nodeView(rootNodeId);
    if (rv.flowCount === 0) rv.flowCount = 1;
  }

  // --- through macros ------------------------------------------------------
  /** The real ports that feed an output port of a node of the graph at `path`. */
  const sourcesOf = (path: readonly string[], nodeId: string, portId: string, seen = new Set<string>()): Port[] => {
    const key = `${at(path, nodeId)}:${portId}`, type = typeAt(path, nodeId);
    if (seen.has(key)) return [];
    seen.add(key);
    if (type === 'macro') {
      const inner = [...path, nodeId];
      return outcomes(inner).filter(w => w.to.portId === portId).flatMap(w => sourcesOf(inner, w.from.nodeId, w.from.portId, seen));
    }
    if (type !== 'macroInput' || path.length === 0) return [{ path, nodeId, portId }];
    const outer = path.slice(0, -1), macro = path[path.length - 1]!;
    return (graphOf(outer)?.index.wires ?? []).filter(w => w.to.nodeId === macro && w.to.portId === portId)
      .flatMap(w => sourcesOf(outer, w.from.nodeId, w.from.portId, seen));
  };
  /** Did what a flow wire into this port leads to run? */
  const reached = (path: readonly string[], nodeId: string, portId: string, seen = new Set<string>()): boolean => {
    const key = `${at(path, nodeId)}:${portId}`, type = typeAt(path, nodeId);
    if (seen.has(key)) return false;
    seen.add(key);
    const on = (p: readonly string[], isFrom: (id: string) => boolean): boolean =>
      (graphOf(p)?.index.wires ?? []).some(w => w.from.portId === portId && isFrom(w.from.nodeId) && reached(p, w.to.nodeId, w.to.portId, seen));
    if (type === 'macro') { const inner = [...path, nodeId]; return on(inner, id => typeAt(inner, id) === 'macroInput'); }
    if (type === 'macroOutput') return path.length > 0 && on(path.slice(0, -1), id => id === path[path.length - 1]);
    return ran.has(at(path, nodeId));
  };
  const each = [...prefixes.values()];
  const isTaken = (nodeId: string, portId: string): boolean =>
    each.some(p => sourcesOf(p, nodeId, portId).some(s => taken.has(`${at(s.path, s.nodeId)}:${s.portId}`)));
  const recordOf = (nodeId: string, portId: string): TracePortRecord | undefined => {
    for (const p of each) for (const s of sourcesOf(p, nodeId, portId)) {
      const rec = ports.get(`${at(s.path, s.nodeId)}:${s.portId}`);
      if (rec) return rec;
    }
    return undefined;
  };
  const isReached = (to: TracePort): boolean => each.some(p => reached(p, to.nodeId, to.portId));

  // --- the ports of macros, and of the start of the open one, carry what others recorded ---
  const typeHere = (id: string): string | undefined => here.types.get(id);
  for (const [id, type] of here.types) {
    if (type !== 'macro' && type !== 'macroInput') continue;
    const wires = type === 'macro' ? each.flatMap(p => outcomes([...p, id])).map(w => ({ portId: w.to.portId, category: w.from.category }))
      : index.wires.filter(w => w.from.nodeId === id).map(w => w.from);
    for (const { portId, category } of wires) {
      const rec = category === 'value' ? recordOf(id, portId) : undefined;
      if (!rec) continue;
      nodeView(id).ports.set(portId, rec);
      if (type === 'macro') valueHit.add(id); // also one that only passes the value on
    }
  }

  // --- flow wires ----------------------------------------------------------
  const edges: TraceMarks['edges'] = new Map(), nodes: TraceMarks['nodes'] = new Map();
  const fromStart: string[] = [];
  for (const e of open.edges) {
    const o = index.edgeOrigin.get(e.id);
    if (o?.category !== 'flow') continue;
    // A taken branch whose body has not been reached yet stays dark: that is what makes
    // stepping walk the chain one wire at a time.
    if (!(index.edgeTargets.get(e.id) ?? []).some(isReached)) continue;
    if (o.nodeId === rootNodeId || isTaken(o.nodeId, o.portId)) edges.set(e.id, 'flow');
    else if (typeHere(o.nodeId) === 'macroInput') fromStart.push(e.id);
  }
  // The start of a graph of a state diagram has no wire to it. It led to what ran and what
  // no other wire of the graph led to.
  const led = new Set([...edges.keys()].flatMap(id => (index.edgeTargets.get(id) ?? []).map(t => t.nodeId)));
  for (const id of fromStart) if (!(index.edgeTargets.get(id) ?? []).every(t => led.has(t.nodeId))) edges.set(id, 'flow');
  // A macro that only passes the flow on.
  for (const id of edges.keys()) {
    const from = index.edgeOrigin.get(id)!.nodeId;
    if (typeHere(from) === 'macro') { flowHit.add(from); nodeView(from); }
  }

  // --- what is lit ---------------------------------------------------------
  // With no cursor everything with a record. With one, every flow node that ran up to it and
  // the values those needed: the compiler works most values out ahead of the flow, so a
  // record alone does not say that anything has asked for the value yet.
  const cone = cursor === null ? undefined : valueConeFrom(flowHit, index);
  const lit = new Set([...flowHit, ...[...valueHit].filter(id => !cone || cone.has(id))]);
  const ev = cursor === null ? undefined : entry.events[cursor];
  const current = ev?.[0] === 'f' ? originInEditorScope(originOf(ev[1]), scope, defOf).nodeId : '';
  for (const id of lit) nodes.set(id, id === current ? 'hit current' : 'hit');

  const asked = (id: string): boolean => lit.has(id) || (cursor === null && typeHere(id) === 'macroOutput');
  for (const e of open.edges) {
    const o = index.edgeOrigin.get(e.id);
    if (o?.category !== 'value' || !view.get(o.nodeId)?.ports.has(o.portId)) continue;
    if (lit.has(o.nodeId) || (typeHere(o.nodeId) === 'macroInput' && (index.edgeTargets.get(e.id) ?? []).some(t => asked(t.nodeId)))) edges.set(e.id, 'value');
  }
  // Dots, and the start and the end of a macro, have no record: they light with their wires.
  for (const e of open.edges) {
    if (!edges.has(e.id)) continue;
    for (const id of [e.source, e.target]) {
      if (nodes.has(id)) continue;
      const type = typeHere(id);
      if (index.reroutes.has(id) || type === 'macroInput' || type === 'macroOutput') nodes.set(id, 'hit');
    }
  }
  // 'dark': in this graph, but no record in this trace. For the DOM only, it has no style:
  // the trace adds light and never greys the rest.
  for (const [id, t] of here.types) {
    if (nodes.has(id) || index.reroutes.has(id) || !t || t === 'macroInput' || t === 'macroOutput' || !isRule(t)) continue;
    nodes.set(id, 'dark');
  }
  return { nodes, edges, view, index };
}
