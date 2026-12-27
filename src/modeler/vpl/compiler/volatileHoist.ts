/**
 * Target-independent "volatile value" hoisting analyzer.
 *
 * A *volatile* value is any value-producing node that transitively reads a
 * `getVariable` (Local Variables) node. Its result depends on per-cell mutable
 * state written by `setVariable` / `setArrayElement` flow nodes, so — unlike a
 * pure value — it must be emitted AFTER the flow that mutates that state, and
 * must NOT be hoisted to cell-top by ordinary sink analysis.
 *
 * The previous scheme emitted each volatile value INLINE at its first use and
 * deduped globally. That breaks when the same volatile value is consumed in
 * multiple sibling flow branches (e.g. several `switch` cases): the first
 * branch declares it inside its own block, and sibling branches reference an
 * out-of-scope variable.
 *
 * This analyzer fixes that: for each volatile value V it computes the
 * lowest-common-ancestor (LCA) flow scope of all V's uses (WITHOUT hoisting
 * past loops — a volatile read inside a loop body must stay there), then picks
 * the FIRST flow node in that scope whose subtree references V. The compilers
 * force-emit V immediately before that flow node, at the enclosing scope:
 *   - after preceding flow siblings (so the variable's writes already ran), and
 *   - dominating every branch under that flow node (so all uses see it).
 *
 * Single-use volatiles resolve to the one node that uses them — identical to
 * the old inline behaviour, so models like Amphiphile are unchanged.
 *
 * The input graph must be FLAT (macros expanded) — same precondition as
 * sinkAnalysis. All three compile targets run macro expansion first, so a
 * volatile read inside what used to be a macro is handled identically.
 */

import type { GraphNode } from '../../../model/types';
import { getNodeDef } from '../nodes/registry';
import { forEachMeetingUse, isRngNode } from './sinkAnalysis';
import { wiresOf } from './wiresOf';

type ScopeId = string;
const CELL_TOP: ScopeId = 'cellTop';

/** Sequence runs `first` / `then` / `then_N` at its OWN scope (no new block) —
 *  identical to sinkAnalysis. Keep these two lists in sync. */
const TRANSPARENT_FLOW_TYPES = new Set(['sequence']);

export interface VolatileHoistInput {
  /** Prebuilt adjacency over the flat (post-macro-expansion) graph — each
   *  compile target already has these, so we don't rebuild from edges. */
  nodeMap: Map<string, GraphNode>;
  inputToSource: Map<string, { nodeId: string; portId: string }>;
  inputToSources: Map<string, Array<{ nodeId: string; portId: string }>>;
  flowOutputToTargets: Map<string, Array<{ nodeId: string; portId: string }>>;
  /** Entry flow node (StepNode / InitEventNode — the roots that declare variables). */
  rootNodeId: string;
  /** Flow output port on the root that starts the chain. */
  rootFlowPortId: string;
  /** Volatile value node ids (transitive value-consumers of any `getVariable`). */
  volatile: Set<string>;
}

export interface VolatileHoistResult {
  /** flow node id → volatile value ids to compile (emit) immediately BEFORE
   *  that flow node, at its enclosing scope. */
  emitBefore: Map<string, string[]>;
  /** volatile value id → the scope it is emitted in. */
  emitScope: Map<string, ScopeId>;
}

/** The plain (non-volatile) values that volatile values in DIFFERENT scopes read, by the
 *  scope that must declare them (`plainScope`, from sinkAnalysis).
 *
 *  Such a value is reached only through volatile ones, so the ordinary pre-emit misses it
 *  and the first volatile that reads it declares it inside ITS branch, where the other
 *  one cannot see it (`_v… is not defined`; an unresolved name in WGSL). The JS and
 *  WebGPU cell compilers emit these at the start of their own scope instead. (WASM emits
 *  every plain value there anyway; the agent compilers read again at each use.) */
export function sharedPlainInputs(
  hoist: VolatileHoistResult,
  plainScope: Map<string, ScopeId>,
  nodeMap: Map<string, GraphNode>,
  inputToSources: Map<string, Array<{ nodeId: string; portId: string }>>,
): Map<ScopeId, Array<{ nodeId: string; portId: string }>> {
  const sourcesOf = new Map<string, Array<{ nodeId: string; portId: string }>>();
  for (const [key, sources] of inputToSources) {
    const id = key.slice(0, key.indexOf(':'));
    sourcesOf.set(id, [...(sourcesOf.get(id) ?? []), ...sources]);
  }
  const readers = new Map<string, { nodeId: string; portId: string; scopes: Set<ScopeId> }>();
  for (const [volatileId, scope] of hoist.emitScope) {
    const seen = new Set([volatileId]);
    for (const id of seen) for (const s of sourcesOf.get(id) ?? []) {
      const n = nodeMap.get(s.nodeId);
      if (!n || hoist.emitScope.has(s.nodeId) || getNodeDef(n.data.nodeType)?.ports.some(p => p.category === 'flow')) continue;
      const key = `${s.nodeId}:${s.portId}`;
      const r = readers.get(key) ?? { ...s, scopes: new Set<ScopeId>() };
      readers.set(key, r);
      r.scopes.add(scope);
      seen.add(s.nodeId);
    }
  }
  const out = new Map<ScopeId, Array<{ nodeId: string; portId: string }>>();
  for (const { nodeId, portId, scopes } of readers.values()) {
    const home = plainScope.get(nodeId);
    if (home !== undefined && scopes.size > 1) out.set(home, [...(out.get(home) ?? []), { nodeId, portId }]);
  }
  return out;
}

/** Compute the transitive value-input closure starting from every `getVariable`
 *  node — a value node is "volatile" iff it IS a getVariable or transitively
 *  consumes one. Volatile values read per-cell mutable Local-Variable state, so
 *  they can't be hoisted to scope entry by ordinary sink analysis. Shared by
 *  the JS / WASM / WebGPU compilers (each previously had its own copy). */
export function computeVolatileValueClosure(
  nodeMap: Map<string, GraphNode>,
  inputToSource: Map<string, { nodeId: string; portId: string }>,
  inputToSources: Map<string, Array<{ nodeId: string; portId: string }>>,
  extraSeeds?: Iterable<string>,
): Set<string> {
  const out = new Set<string>();
  const consumers = new Map<string, Set<string>>();
  const addConsumer = (sourceId: string, targetId: string): void => {
    let s = consumers.get(sourceId);
    if (!s) { s = new Set(); consumers.set(sourceId, s); }
    s.add(targetId);
  };
  for (const [targetKey, src] of inputToSource) {
    const targetId = targetKey.split(':')[0];
    if (targetId) addConsumer(src.nodeId, targetId);
  }
  for (const [targetKey, sources] of inputToSources) {
    const targetId = targetKey.split(':')[0];
    if (!targetId) continue;
    for (const s of sources) addConsumer(s.nodeId, targetId);
  }
  const queue: string[] = [];
  for (const n of nodeMap.values()) {
    if (n.data.nodeType === 'getVariable') { out.add(n.id); queue.push(n.id); }
  }
  // Extra seeds (e.g. async read-after-write hazard reads from asyncWriteHazard.ts)
  // are treated exactly like getVariable: their transitive value consumers also
  // become volatile, so the whole chain is emitted at the use site after writes.
  if (extraSeeds) for (const id of extraSeeds) {
    if (nodeMap.has(id) && !out.has(id)) { out.add(id); queue.push(id); }
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    const cs = consumers.get(id);
    if (!cs) continue;
    for (const c of cs) {
      // What a flow node gives (a loop's index, the element walked) is fixed while its body
      // runs, whatever its inputs were computed from. It is not a value to compute here.
      if (out.has(c) || getNodeDef(nodeMap.get(c)?.data.nodeType ?? '')?.ports.some(p => p.category === 'flow')) continue;
      out.add(c); queue.push(c);
    }
  }
  return out;
}

/** A node's value-input sources in the order the JS compiler asks for them: the ports of its
 *  definition, then those it gained by its settings (a Switch's `case_N_cond`). */
function sourcesInOrder(nodeId: string, nodeMap: VolatileHoistInput['nodeMap'], inputToSource: VolatileHoistInput['inputToSource'], inputToSources: VolatileHoistInput['inputToSources']): string[] {
  const def = getNodeDef(nodeMap.get(nodeId)?.data.nodeType ?? '');
  if (!def) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const port of def.ports) {
    if (port.kind !== 'input' || port.category !== 'value') continue;
    seen.add(port.id);
    if (port.isArray) {
      const m = inputToSources.get(`${nodeId}:${port.id}`);
      if (m) for (const s of m) out.push(s.nodeId);
    } else {
      const s = inputToSource.get(`${nodeId}:${port.id}`);
      if (s) out.push(s.nodeId);
    }
  }
  for (const [key, source] of wiresOf(inputToSource, nodeId)) if (!seen.has(key.slice(nodeId.length + 1))) out.push(source.nodeId);
  return out;
}

/** AGENTS: where every random number is drawn — flow node → the random nodes to emit just
 *  before it, in order. One node gives ONE number per run of the block that holds all its
 *  uses, and the numbers come out of the stream in the order JS takes them: this asks the
 *  same plan, with the same values in it. `hazards`: the reads kept behind a write. */
export function drawsBefore(input: Omit<VolatileHoistInput, 'volatile'>, hazards: Iterable<string>): Map<string, string[]> {
  const { nodeMap, inputToSource, inputToSources } = input;
  const random = [...nodeMap.values()].filter(isRngNode).map(n => n.id);
  const out = new Map<string, string[]>();
  if (random.length === 0) return out;
  const volatile = computeVolatileValueClosure(nodeMap, inputToSource, inputToSources, [...hazards, ...random]);
  const plan = computeVolatileHoist({ ...input, volatile });
  for (const [flowNode, values] of plan.emitBefore) {
    const draws: string[] = [];
    const left = new Set(values);
    /** Its inputs first, as when JS compiles it; those with another place are there already. */
    const visit = (id: string): void => {
      if (!left.delete(id)) return;
      for (const s of sourcesInOrder(id, nodeMap, inputToSource, inputToSources)) visit(s);
      if (isRngNode(nodeMap.get(id)!)) draws.push(id);
    };
    values.forEach(visit);
    if (draws.length) out.set(flowNode, draws);
  }
  return out;
}

export function computeVolatileHoist(input: VolatileHoistInput): VolatileHoistResult {
  const { nodeMap, inputToSource, inputToSources, flowOutputToTargets, rootNodeId, rootFlowPortId, volatile } = input;
  const emitBefore = new Map<string, string[]>();
  const emitScope = new Map<string, ScopeId>();
  if (volatile.size === 0) return { emitBefore, emitScope };

  const valueInputSources = (nodeId: string): string[] => sourcesInOrder(nodeId, nodeMap, inputToSource, inputToSources);

  // --- Flow walk: scope tree + ordered members per scope + use scopes. ---
  const scopeParent = new Map<ScopeId, ScopeId | null>([[CELL_TOP, null]]);
  const scopeDepth = new Map<ScopeId, number>([[CELL_TOP, 0]]);
  const scopeChain = new Map<ScopeId, string[]>();   // scope → ordered member flow node ids
  const directUses = new Map<string, Set<ScopeId>>(); // volatile id → scopes referenced at
  const flowNodeContainingScopes = new Map<string, Set<ScopeId>>();
  const walked = new Map<string, string[]>();
  const visited = new Set<string>();

  function reg(id: ScopeId, parent: ScopeId): void {
    if (scopeParent.has(id)) return;
    scopeParent.set(id, parent);
    scopeDepth.set(id, (scopeDepth.get(parent) ?? 0) + 1);
  }
  function pushMember(scope: ScopeId, nodeId: string): void {
    let a = scopeChain.get(scope);
    if (!a) { a = []; scopeChain.set(scope, a); }
    a.push(nodeId);
  }
  function recordUses(nodeId: string, scope: ScopeId): void {
    for (const srcId of valueInputSources(nodeId)) {
      if (!volatile.has(srcId)) continue;
      let s = directUses.get(srcId);
      if (!s) { s = new Set(); directUses.set(srcId, s); }
      s.add(scope);
    }
  }

  function walkOutput(srcNodeId: string, srcPortId: string, scope: ScopeId): void {
    const targets = flowOutputToTargets.get(`${srcNodeId}:${srcPortId}`);
    if (!targets) return;
    walked.set(srcNodeId, [...(walked.get(srcNodeId) ?? []), ...targets.map(t => t.nodeId)]);
    for (const t of targets) walkNode(t.nodeId, scope);
  }
  function walkNode(nodeId: string, scope: ScopeId): void {
    let cs = flowNodeContainingScopes.get(nodeId);
    if (!cs) { cs = new Set(); flowNodeContainingScopes.set(nodeId, cs); }
    cs.add(scope);

    const node = nodeMap.get(nodeId);
    if (!node) return;
    const type = node.data.nodeType;

    // Value inputs are used at this node's scope — record on EVERY visit so
    // diamond joins get use scopes from every path (mirrors sinkAnalysis).
    recordUses(nodeId, scope);

    if (visited.has(nodeId)) return;
    visited.add(nodeId);

    if (TRANSPARENT_FLOW_TYPES.has(type)) {
      // Sequence emits nothing itself; its branch chains are members of `scope`.
      walkOutput(nodeId, 'first', scope);
      walkOutput(nodeId, 'then', scope);
      const extra = Number(node.data.config.extraCount) || 0;
      for (let si = 2; si < 2 + extra; si++) walkOutput(nodeId, `then_${si}`, scope);
      return;
    }

    // Non-transparent node: a member of its enclosing scope.
    pushMember(scope, nodeId);

    // `assertActiveViewer` — conditional minus the ELSE (its `else` port has no
    // targets, so the shared walk covers it).
    if (type === 'conditional' || type === 'assertActiveViewer') {
      const t = `${nodeId}:then`; reg(t, scope); walkOutput(nodeId, 'then', t);
      const e = `${nodeId}:else`; reg(e, scope); walkOutput(nodeId, 'else', e);
    } else if (type === 'loop') {
      const b = `${nodeId}:body`; reg(b, scope); walkOutput(nodeId, 'body', b);
    } else if (type === 'forEachInArray' || type === 'forEachBond') {
      // forEachBond (Bond-Graph Agents) opens a body scope like forEachInArray —
      // a getVariable-derived value used inside the bond loop must be pinned to
      // the body, not hoisted above it.
      const b = `${nodeId}:body`; reg(b, scope); walkOutput(nodeId, 'body', b);
    } else if (type === 'switch') {
      const caseCount = Number(node.data.config.caseCount) || 0;
      if (caseCount === 0) {
        walkOutput(nodeId, 'default', scope);
      } else {
        for (let ci = 0; ci < caseCount; ci++) {
          const c = `${nodeId}:case_${ci}`; reg(c, scope); walkOutput(nodeId, `case_${ci}`, c);
        }
        if (flowOutputToTargets.has(`${nodeId}:default`)) {
          const d = `${nodeId}:default`; reg(d, scope); walkOutput(nodeId, 'default', d);
        }
      }
    }
    // Pass-through continuation (`next`): runs after this node / construct at
    // the SAME scope — its targets become later members of `scope`, matching
    // compileFlowChain's emission order (node, its next-chain, then the parent
    // port's next sibling). Action nodes have no other flow outputs.
    walkOutput(nodeId, 'next', scope);
  }
  walkOutput(rootNodeId, rootFlowPortId, CELL_TOP);
  forEachMeetingUse(walked, flowNodeContainingScopes, recordUses);

  // --- Propagate uses through volatile→volatile value edges to a fixpoint. ---
  // allUses(V) = directUses(V) ∪ ⋃ allUses(W) for each volatile consumer W of V.
  const allUses = new Map<string, Set<ScopeId>>();
  for (const [k, v] of directUses) allUses.set(k, new Set(v));
  const worklist: string[] = [...allUses.keys()];
  while (worklist.length > 0) {
    const w = worklist.pop()!;
    const wUses = allUses.get(w);
    if (!wUses) continue;
    for (const srcId of valueInputSources(w)) {
      if (!volatile.has(srcId)) continue;
      let pUses = allUses.get(srcId);
      if (!pUses) { pUses = new Set(); allUses.set(srcId, pUses); }
      let added = false;
      for (const sc of wUses) if (!pUses.has(sc)) { pUses.add(sc); added = true; }
      if (added) worklist.push(srcId);
    }
  }

  // --- LCA (no loop-hoist). Unlike a plain value, a volatile one must not climb higher
  // than its uses need: above the branch that writes it, it reads the old value. ---
  function lca2(a: ScopeId, b: ScopeId): ScopeId {
    if (a === b) return a;
    let da = scopeDepth.get(a) ?? 0;
    let db = scopeDepth.get(b) ?? 0;
    let aa = a; let bb = b;
    while (da > db) { aa = scopeParent.get(aa) ?? CELL_TOP; da--; }
    while (db > da) { bb = scopeParent.get(bb) ?? CELL_TOP; db--; }
    while (aa !== bb) {
      const pa = scopeParent.get(aa); const pb = scopeParent.get(bb);
      if (pa == null || pb == null) return CELL_TOP;
      aa = pa; bb = pb;
    }
    return aa;
  }

  for (const [vId, uses] of allUses) {
    if (!volatile.has(vId) || uses.size === 0) continue;
    const arr = [...uses];
    let lca = arr[0]!;
    for (let i = 1; i < arr.length; i++) lca = lca2(lca, arr[i]!);
    // NOTE: deliberately NO hoistPastLoops — a volatile read inside a loop body
    // must be re-evaluated each iteration after the in-loop write.
    emitScope.set(vId, lca);
  }

  // --- usedVolatiles(F): volatile values referenced anywhere in F's subtree. ---
  function volatileCone(valueId: string, acc: Set<string>): void {
    if (!volatile.has(valueId) || acc.has(valueId)) return;
    acc.add(valueId);
    for (const srcId of valueInputSources(valueId)) volatileCone(srcId, acc);
  }
  const subtreeCache = new Map<string, Set<string>>();
  /** Volatiles referenced anywhere in `flowNodeId`'s subtree.
   *
   *  `includeNext` distinguishes the node's TWO roles, and getting it wrong
   *  breaks one case or the other:
   *   - `false` (the top-level call, on a member of the LCA scope): the `next`
   *     continuation runs AFTER this node at the SAME scope — walkNode already
   *     pushed those targets as separate scope members — so a volatile used only
   *     in the next-chain belongs to that LATER SIBLING. Without the skip, a
   *     value read after a loop (`forEach.next → consumer`) is attributed to the
   *     loop and emitted BEFORE it, reading the accumulators pre-loop.
   *   - `true` (every recursive call, i.e. anything reached through a BRANCH
   *     port): we are inside a nested block, where the next-chain is just the
   *     rest of that block's statements and IS part of this subtree. Skipping it
   *     there made a conditional fail to claim a volatile used by the 2nd+
   *     statement of its own branch, so ownership fell to a LATER top-level
   *     sibling and the value was emitted after the branch that reads it — the
   *     JS compiler then declared it inline INSIDE the branch and every later
   *     reference was out of scope (`_v… is not defined`). */
  function usedVolatiles(flowNodeId: string, includeNext: boolean): Set<string> {
    const cacheKey = `${includeNext ? 1 : 0}${flowNodeId}`;
    const cached = subtreeCache.get(cacheKey);
    if (cached) return cached;
    const acc = new Set<string>();
    subtreeCache.set(cacheKey, acc); // set early — guards cycles / diamonds
    for (const srcId of valueInputSources(flowNodeId)) volatileCone(srcId, acc);
    for (const [key, targets] of wiresOf(flowOutputToTargets, flowNodeId)) {
      
      const portId = key.slice(flowNodeId.length + 1);
      if (portId === 'next' && !includeNext) continue;
      // Anything below this node lives in a nested block (or the rest of one),
      // so its own next-chain counts.
      for (const t of targets) for (const v of usedVolatiles(t.nodeId, true)) acc.add(v);
    }
    return acc;
  }

  // --- Assign each volatile to the first member of its LCA scope that uses it, in the order
  // in which that member asks for them: the same whether equal values were merged before
  // (accessorCSE.ts, which not every engine runs alike) or not. Random numbers depend on it.
  const placed = new Set<string>();
  for (const [scope, chain] of scopeChain) for (const fId of chain) {
    const mine = [...usedVolatiles(fId, false)].filter(v => emitScope.get(v) === scope && !placed.has(v));
    if (mine.length > 0) emitBefore.set(fId, mine);
    for (const v of mine) placed.add(v);
  }

  return { emitBefore, emitScope };
}
