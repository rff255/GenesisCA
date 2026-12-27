/** Shared macro flattening for all three compile targets.
 *
 * `expandMacros` replaces every `macro` instance in the graph with the
 * referenced MacroDef's internal nodes (ids prefixed `m<instanceId>_`) plus
 * rewritten bridge edges (MacroInput ports alias the outer source; MacroOutput
 * inputs become the macro instance's downstream consumers). Boundary nodes
 * (`macroInput` / `macroOutput`) are dropped. Recurses so nested macros expand
 * too, with a depth-20 guard.
 *
 * After expansion the graph is FLAT — no `macro` / `macroInput` / `macroOutput`
 * nodes remain — so every downstream analysis (sink analysis, loop-invariance,
 * accessor-CSE, volatile hoisting) and per-node emitter sees one uniform graph.
 *
 * This was historically duplicated verbatim inside wasm/compile.ts and
 * webgpu/compile.ts; the JS compiler now uses it too (replacing its separate
 * lazy macro-inlining path), so all three targets share one implementation.
 */

import type { CAModel, GraphNode, GraphEdge, MacroDef } from '../../../model/types';
import type { TraceOrigin, TraceOriginMap } from './traceOrigin';

/** The port id in a React Flow handle id, `<input|output>_<value|flow>_<portId>`. */
const portOf = (handleId: string | undefined): string => /^(?:input|output)_(?:value|flow)_(.+)$/.exec(handleId ?? '')?.[1] ?? handleId ?? '';

interface Source { source: string; sourceHandle: string }

/** Rule Trace (S2): compose this level's prefix map with the map the RECURSION
 *  produced. A deeper entry's `macroPath` names instance ids in THIS level's
 *  id-space (`mA_B`), so each is translated back through this level's own map —
 *  yielding a path of instance ids the user can actually walk in the editor
 *  (outermost first). Additive: nothing here touches the emitted graph. */
function composeMacroOrigins(own: TraceOriginMap, deeper: TraceOriginMap | undefined): TraceOriginMap {
  if (!deeper || deeper.size === 0) return own;
  const out: TraceOriginMap = new Map(own);
  for (const [id, o] of deeper) {
    const path: string[] = [];
    for (const p of o.macroPath ?? []) {
      const outer = own.get(p);
      if (outer) path.push(...(outer.macroPath ?? []), outer.nodeId);
      else path.push(p);
    }
    out.set(id, path.length > 0 ? { ...o, macroPath: path } : o);
  }
  return out;
}

/** The definitions `expandMacros` will place for `nodes`, nested ones included. A scan
 *  that runs BEFORE expansion must use this, not `model.macroDefs`: Create Macro followed
 *  by Undo leaves a definition nothing uses, and it must not change what is compiled. */
export function placedMacroDefs(nodes: ReadonlyArray<GraphNode> | undefined, macroDefs: ReadonlyArray<MacroDef> | undefined): MacroDef[] {
  const placed = new Set<MacroDef>();
  const walk = (list: ReadonlyArray<GraphNode> | undefined): void => {
    for (const n of list ?? []) {
      if (n.data?.nodeType !== 'macro') continue;
      const def = macroDefs?.find(d => d.id === n.data.config?.macroDefId);
      if (def && !placed.has(def)) { placed.add(def); walk(def.nodes); }
    }
  };
  walk(nodes);
  return [...placed];
}

export function expandMacros(
  graphNodes: GraphNode[],
  graphEdges: GraphEdge[],
  model: CAModel,
  depth = 0,
): { nodes: GraphNode[]; edges: GraphEdge[]; error?: string; origin?: TraceOriginMap } {
  if (depth > 20) return { nodes: graphNodes, edges: graphEdges, error: 'macro recursion depth > 20' };
  const macroInstances = graphNodes.filter(n => n.data.nodeType === 'macro');
  if (macroInstances.length === 0) return { nodes: graphNodes, edges: graphEdges };

  const macroDefs = model.macroDefs ?? [];

  // Index outer edges by source/target for fast bridge lookup.
  const edgesByTarget = new Map<string, GraphEdge[]>();
  const edgesBySource = new Map<string, GraphEdge[]>();
  for (const e of graphEdges) {
    const t = edgesByTarget.get(e.target); if (t) t.push(e); else edgesByTarget.set(e.target, [e]);
    const s = edgesBySource.get(e.source); if (s) s.push(e); else edgesBySource.set(e.source, [e]);
  }

  const removedNodeIds = new Set(macroInstances.map(m => m.id));
  const newNodes: GraphNode[] = [];
  const newEdges: GraphEdge[] = [];
  /** Rule Trace (S2): `m<instanceId>_<innerId>` → the inner node + the instance
   *  it came from. Built alongside the copy below — one entry per copied node. */
  const origin: TraceOriginMap = new Map();

  // Carry over all non-macro outer nodes.
  for (const n of graphNodes) if (!removedNodeIds.has(n.id)) newNodes.push(n);
  // Carry over outer edges that don't touch any macro instance.
  for (const e of graphEdges) {
    if (!removedNodeIds.has(e.source) && !removedNodeIds.has(e.target)) newEdges.push(e);
  }

  const defOf = new Map(macroInstances.map(m => [m.id, macroDefs.find(d => d.id === m.data.config.macroDefId)]));
  /** The nodes that really feed a macro's input port. ⚠ There may be SEVERAL: a flow input
   *  takes any number of wires (Create Macro emits exactly that for a component with several
   *  sources), and keeping only one made a whole path vanish with no error anywhere. */
  const feedersOf = (instance: string, port: string, seen: ReadonlySet<string> = new Set()): Source[] => {
    // A circle of wires through macros feeds nothing (the graph is refused elsewhere).
    if (seen.has(`${instance}:${port}`)) return [];
    const on = new Set(seen).add(`${instance}:${port}`);
    return (edgesByTarget.get(instance) ?? []).filter(e => portOf(e.targetHandle) === port)
      .flatMap(e => (removedNodeIds.has(e.source) ? sourcesOf(e.source, portOf(e.sourceHandle), on) : [{ source: e.source, sourceHandle: e.sourceHandle ?? '' }]));
  };
  /** The nodes behind a macro's OUTPUT port: inside it, or, where a wire runs straight
   *  through the macro, whatever feeds it from outside. */
  const sourcesOf = (instance: string, port: string, seen: ReadonlySet<string>): Source[] => {
    const def = defOf.get(instance);
    const typeOf = (id: string) => def?.nodes.find(n => n.id === id)?.data.nodeType;
    return (def?.edges ?? []).filter(e => typeOf(e.target) === 'macroOutput' && portOf(e.targetHandle) === port)
      .flatMap(e => (typeOf(e.source) === 'macroInput' ? feedersOf(instance, portOf(e.sourceHandle), seen) : [{ source: `m${instance}_${e.source}`, sourceHandle: e.sourceHandle }]));
  };

  for (const m of macroInstances) {
    const def = defOf.get(m.id);
    if (!def) continue;
    const prefix = `m${m.id}_`;

    // Outer edges consuming the macro instance's output ports. A consumer that is a macro
    // itself is wired from ITS side, where `feedersOf` looks through this one.
    const extOutArr = (edgesBySource.get(m.id) ?? []).filter(e => !removedNodeIds.has(e.target));
    // How many internal bridges into each macro OUTPUT port have been emitted so
    // far — used only to keep the expanded edge ids unique (see that arm).
    const outBridgeSeen = new Map<string, number>();

    // Copy internal non-boundary nodes with prefixed ids.
    for (const inner of def.nodes) {
      if (inner.data.nodeType === 'macroInput' || inner.data.nodeType === 'macroOutput') continue;
      newNodes.push({ ...inner, id: prefix + inner.id });
      const o: TraceOrigin = { nodeId: inner.id, macroPath: [m.id] };
      origin.set(prefix + inner.id, o);
    }

    // Copy internal edges, rewriting endpoints.
    for (const e of def.edges) {
      const srcInner = def.nodes.find(n => n.id === e.source);
      const tgtInner = def.nodes.find(n => n.id === e.target);

      if (srcInner?.data.nodeType === 'macroInput' && tgtInner?.data.nodeType !== 'macroOutput') {
        // MacroInput output → wire from EVERY outer source feeding the matching
        // instance port. Structurally symmetric with the macroOutput arm below,
        // which already loops over every outer consumer: a port with F feeders
        // and B bridges expands to F x B edges, which IS what one merged port
        // means (Create Macro only ever merges a COMPLETE bipartite component,
        // so every one of those pairs is a wire the user really drew).
        const feeders = feedersOf(m.id, portOf(e.sourceHandle));
        feeders.forEach((ext, fi) => {
          newEdges.push({
            ...e,
            // The first feeder keeps the historical id, so a single-feeder port
            // (every macro that shipped before multi-feeder ports existed) emits
            // byte-for-byte what it always did.
            id: fi === 0 ? prefix + e.id : `${prefix}${e.id}_f${fi}`,
            source: ext.source,
            sourceHandle: ext.sourceHandle,
            target: prefix + e.target,
          });
        });
        continue;
      }

      if (tgtInner?.data.nodeType === 'macroOutput') {
        // → MacroOutput input: wire every outer consumer of that port to the source behind
        // it, which is an internal node, or an outer one for a wire that runs straight
        // through. The first source keeps the outer edge's id, a later one gets a suffix.
        const port = portOf(e.targetHandle);
        const sources: Source[] = srcInner?.data.nodeType === 'macroInput'
          ? feedersOf(m.id, portOf(e.sourceHandle)) : [{ source: prefix + e.source, sourceHandle: e.sourceHandle }];
        for (const from of sources) {
          const seen = outBridgeSeen.get(port) ?? 0;
          outBridgeSeen.set(port, seen + 1);
          for (const eOut of extOutArr) {
            if (portOf(eOut.sourceHandle) !== port) continue;
            newEdges.push({ ...eOut, ...(seen === 0 ? {} : { id: `${eOut.id}_s${seen}` }), ...from });
          }
        }
        continue;
      }

      // Internal-to-internal: just prefix endpoints.
      newEdges.push({
        ...e,
        id: prefix + e.id,
        source: prefix + e.source,
        target: prefix + e.target,
      });
    }
  }

  // Recurse — nested macros appear as `macro` nodes in newNodes.
  const rec = expandMacros(newNodes, newEdges, model, depth + 1);
  return { ...rec, origin: composeMacroOrigins(origin, rec.origin) };
}
