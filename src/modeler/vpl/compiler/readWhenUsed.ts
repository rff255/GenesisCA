import type { GraphEdge, GraphNode } from '../../../model/types';
import { copyNode, isFlow, isFollowed, originalId, withListOwner, withWalkOverCopy } from './flowCopies';
import type { TraceOriginMap } from './traceOrigin';

/**
 * A LOCAL VARIABLE IS READ WHEN IT IS USED. One Get Variable node may be wired to several
 * places, and a rule may set the variable between two of them: "store v in A, set v to 5,
 * store v in B" gives A the old value and B the new one. The same for everything that is
 * computed from the variable. (Decided by the user on 2026-12-27.)
 *
 * The compilers compute a node's value once and keep it. So a value that is used at
 * moments between which its variable can change gets one copy per moment here, and every
 * compiler reads each copy in its place. A value whose variable cannot change between its
 * uses stays ONE node, and a graph without such values is returned as it came.
 *
 * Only what depends on the variable is copied. A random number or an attribute that a
 * copied sum also adds stays one node, so it is still drawn or read once
 * (docs/areas/compiler-core.md).
 *
 * Runs as the last part of `unshareFlow`: there every flow node already belongs to one
 * path, as far as what it reads can differ from path to path.
 */

interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }

const variableRead = (n: GraphNode): string | undefined =>
  (n.data.nodeType === 'getVariable' ? String(n.data.config.variableId ?? '') : undefined);
const variableWritten = (n: GraphNode): string | undefined =>
  (n.data.nodeType === 'setVariable' || n.data.nodeType === 'setArrayElement' ? String(n.data.config.variableId ?? '') : undefined);

export function readWhenUsed(graph: Graph, origin: TraceOriginMap): Graph {
  if (!graph.nodes.some(variableRead) || !graph.nodes.some(variableWritten)) return graph;
  const from = new Set<string>(), into = new Set<string>();
  for (const e of graph.edges) if (isFlow(e)) { from.add(e.source); into.add(e.target); }
  // Each root is compiled on its own, so only the uses under ONE root matter to each other.
  for (const n of graph.nodes) if (from.has(n.id) && !into.has(n.id)) graph = readUnderRoot(graph, n.id, origin);
  return graph;
}

function readUnderRoot(graph: Graph, root: string, origin: TraceOriginMap): Graph {
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const flowOut = new Map<string, Map<string, string[]>>();
  const valueIn = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    if (!isFlow(e)) { const list = valueIn.get(e.target); if (list) list.push(e); else valueIn.set(e.target, [e]); continue; }
    if (!isFollowed(e, byId.get(e.source))) continue;
    const ports = flowOut.get(e.source) ?? new Map<string, string[]>();
    flowOut.set(e.source, ports);
    const port = e.sourceHandle.slice('output_flow_'.length);
    ports.set(port, [...(ports.get(port) ?? []), e.target]);
  }
  const follow = (starts: Iterable<string>): Set<string> => {
    const out = new Set(starts);
    for (const id of out) for (const targets of flowOut.get(id)?.values() ?? []) for (const t of targets) out.add(t);
    return out;
  };
  const targetsOf = (id: string, port: string): string[] => flowOut.get(id)?.get(port) ?? [];
  const reached = follow([root]);
  const writes = (ids: Iterable<string>): Set<string> => {
    const out = new Set<string>();
    for (const id of ids) { const v = variableWritten(byId.get(id)!); if (v !== undefined) out.add(v); }
    return out;
  };
  const written = writes(reached);

  /** The variables a value depends on that this root also sets, in a fixed order. */
  const variablesOf = new Map<string, string[]>();
  const variables = (id: string): string[] => {
    const known = variablesOf.get(id);
    if (known) return known;
    variablesOf.set(id, []); // a circle of value wires is reported elsewhere
    if (reached.has(id)) return []; // what a flow node gives (a loop's index) is not a read
    const own = variableRead(byId.get(id)!);
    const all = new Set((valueIn.get(id) ?? []).flatMap(e => variables(e.source)));
    if (own !== undefined && written.has(own)) all.add(own);
    const list = [...all].sort();
    variablesOf.set(id, list);
    return list;
  };

  // --- When does each flow node run? A MOMENT is a stretch in which a variable keeps its
  //     value: it ends where the variable is set, where branches meet that did not both
  //     leave it alone, and with every pass of a loop that sets it. ---
  const momentOf = new Map<string, Map<string, number>>();
  const order: string[] = [];
  const seen = new Set<string>();
  const inBody = new Map<string, Set<string>>();
  const bodyOf = (id: string): Set<string> => {
    const known = inBody.get(id) ?? follow(targetsOf(id, 'body'));
    inBody.set(id, known);
    return known;
  };
  for (const variable of written) {
    const at = new Map<string, number>();
    momentOf.set(variable, at);
    let moments = 0;
    const after = new Map<string, number>(); // `node|moment` → the moment it leaves behind
    const open = new Set<string>(); // the nodes `run` is in
    // Written with loops where a callback would do: a rule can be thousands of nodes long,
    // and every function on the way to a node takes a piece of the stack.
    const chain = (id: string, port: string, now: number): number => {
      for (const t of targetsOf(id, port)) now = run(t, now);
      return now;
    };
    const meet = (ends: number[]): number => (ends.every(m => m === ends[0]) ? ends[0]! : ++moments);
    const run = (id: string, now: number): number => {
      const passed: Array<[id: string, key: string]> = [];
      for (;;) {
        const key = `${id}|${now}`, known = after.get(key);
        if (known !== undefined) { now = known; break; }
        if (open.has(id)) break; // a circle of flow wires: the compile fails on it later
        open.add(id);
        passed.push([id, key]);
        if (!at.has(id)) at.set(id, now);
        if (!seen.has(id)) { seen.add(id); order.push(id); }
        now = through(id, now);
        const next = targetsOf(id, 'next');
        if (next.length !== 1) { now = chain(id, 'next', now); break; }
        id = next[0]!;
      }
      for (const [done, key] of passed) { open.delete(done); after.set(key, now); }
      return now;
    };
    /** Run the node itself with all of its branches. */
    const through = (id: string, now: number): number => {
      const { nodeType, config } = byId.get(id)!.data;
      switch (nodeType) {
        case 'sequence': {
          for (const port of ['first', 'then', ...Array.from({ length: Number(config.extraCount) || 0 }, (_, i) => `then_${i + 2}`)]) now = chain(id, port, now);
          return now;
        }
        case 'conditional': case 'assertActiveViewer':
          return meet([chain(id, 'then', now), chain(id, 'else', now)]);
        case 'switch': {
          const cases = Array.from({ length: Number(config.caseCount) || 0 }, (_, i) => `case_${i}`);
          if (cases.length === 0) return chain(id, 'default', now);
          if (config.firstMatchOnly !== false) return meet([...cases.map(port => chain(id, port, now)), chain(id, 'default', now)]);
          // Every case that matches runs, one after another; the default when none did.
          const last = cases.reduce((m, port) => meet([m, chain(id, port, m)]), now);
          return meet([last, chain(id, 'default', now)]);
        }
        case 'loop': case 'forEachInArray': case 'forEachBond':
          if (!writes(bodyOf(id)).has(variable)) return chain(id, 'body', now);
          chain(id, 'body', ++moments);
          return ++moments;
        default:
          return variableWritten(byId.get(id)!) === variable ? ++moments : now;
      }
    };
    for (const port of flowOut.get(root)?.keys() ?? []) chain(root, port, 0);
  }

  // --- One node per value and moment. The first moment keeps the node itself. ---
  const nodes = [...graph.nodes];
  const extra: GraphEdge[] = [];
  const retargeted = new Map<GraphEdge, string>();
  const versions = new Map<string, Map<string, string>>();
  const valueAt = (id: string, user: string): string => {
    const mine = variables(id);
    if (mine.length === 0) return id;
    const moment = mine.map(v => momentOf.get(v)!.get(user)).join();
    const known = versions.get(id) ?? new Map<string, string>();
    versions.set(id, known);
    const version = known.get(moment);
    if (version !== undefined) return version;
    if (known.size === 0) { known.set(moment, id); inputsAt(id, user); return id; }
    const copy = `${id}_use${nodes.length}`;
    known.set(moment, copy);
    nodes.push(copyNode(byId.get(id)!, copy));
    origin.set(copy, { nodeId: id });
    for (const e of valueIn.get(id) ?? []) extra.push({ ...e, id: `${e.id}_${copy}`, source: valueAt(e.source, user), target: copy });
    return copy;
  };
  const inputsAt = (id: string, user: string): void => {
    for (const e of valueIn.get(id) ?? []) { const to = valueAt(e.source, user); if (to !== e.source) retargeted.set(e, to); }
  };
  for (const id of order) inputsAt(id, id);
  const edges = nodes.length === graph.nodes.length ? graph.edges : [...graph.edges.map(e => { const to = retargeted.get(e); return to ? { ...e, source: to } : e; }), ...extra];
  return { nodes: keepWalkedLists(nodes, edges, order, bodyOf), edges };
}

/** A LIST THAT IS BEING WALKED STAYS AS IT WAS when the loop started. An array variable that
 *  the body sets is walked in a copy. And the agent engines let all copies of a node fill
 *  one list, because no two are needed at the same time; that is not so while a For Each
 *  walks the list of one copy and its body asks another, so those get different lists. */
function keepWalkedLists(nodes: GraphNode[], edges: GraphEdge[], flow: string[], bodyOf: (id: string) => Set<string>): GraphNode[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const inputs = new Map<string, GraphEdge[]>();
  for (const e of edges) if (!isFlow(e)) { const list = inputs.get(e.target); if (list) list.push(e); else inputs.set(e.target, [e]); }
  /** The nodes whose list `id` hands on: itself, or for a Value Switch either input. */
  const lists = (id: string): string[] => (byId.get(id)?.data.nodeType === 'valueSwitch'
    ? (inputs.get(id) ?? []).filter(e => /_(ifValue|elseValue)$/.test(e.targetHandle)).flatMap(e => lists(e.source)) : [id]);
  const apart = new Map<string, Set<string>>();
  const changing = new Set<string>();
  for (const walker of flow) {
    if (byId.get(walker)!.data.nodeType !== 'forEachInArray') continue;
    const walked = (inputs.get(walker) ?? []).filter(e => e.targetHandle === 'input_value_array').flatMap(e => lists(e.source));
    const used = new Set(bodyOf(walker));
    const written = new Set([...used].map(id => variableWritten(byId.get(id)!)).filter(v => v !== undefined));
    if (walked.some(id => { const v = byId.get(id) && variableRead(byId.get(id)!); return v !== undefined && written.has(v); })) changing.add(walker);
    for (const id of used) for (const e of inputs.get(id) ?? []) used.add(e.source);
    for (const a of walked) for (const b of used) {
      if (a === b || !byId.has(a) || !byId.has(b) || originalId(byId.get(a)!) !== originalId(byId.get(b)!)) continue;
      for (const [x, y] of [[a, b], [b, a]] as const) apart.set(x, (apart.get(x) ?? new Set()).add(y));
    }
  }
  const place = new Map<string, number>();
  for (const [id, others] of apart) {
    const taken = new Set([...others].map(o => place.get(o)));
    let k = 0;
    while (taken.has(k)) k++;
    place.set(id, k);
  }
  return nodes.map(n => {
    const k = place.get(n.id);
    return k ? withListOwner(n, `${originalId(n)}~${k}`) : changing.has(n.id) ? withWalkOverCopy(n) : n;
  });
}
