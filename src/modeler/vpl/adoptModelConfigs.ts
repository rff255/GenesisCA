import type { GraphEdge, GraphNode } from '../../model/types';

type Config = Record<string, unknown>;
type NodeLike = { id: string; data?: unknown };

const configOf = (n: NodeLike): Config | undefined => (n.data as { config?: Config } | undefined)?.config;

/**
 * Bring node settings the REDUCER rewrote onto the editor's own copy of the graph.
 *
 * The canvas owns a copy of the shown graph and writes it back wholesale, so a
 * model cascade (deleting a tag option shifts every stored index, deleting an
 * attribute clears its references …) used to survive only until the next
 * write-back — and a node that merely RESIZED triggers one.
 *
 * Three-way, per config KEY: `base` is the graph both sides last agreed on,
 * `next` the model's new one. Only a key the model changed is taken over, and
 * only where `nodes` still holds the base value — an edit made meanwhile wins.
 * Returns `nodes` itself when there is nothing to adopt; an untouched node keeps
 * its identity. Positions, sizes and node add / remove stay the editor's; wires:
 * `adoptModelEdges` below.
 */
export function adoptModelConfigs<T extends NodeLike>(
  nodes: T[], base: readonly GraphNode[], next: readonly GraphNode[],
): T[] {
  const baseById = new Map(base.map(n => [n.id, configOf(n)]));
  const changed = new Map<string, { was: Config; now: Config; keys: string[] }>();
  for (const n of next) {
    const was = baseById.get(n.id), now = configOf(n);
    if (!was || !now || was === now) continue;
    const keys = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(k => !Object.is(was[k], now[k]));
    if (keys.length > 0) changed.set(n.id, { was, now, keys });
  }
  if (changed.size === 0) return nodes;
  let any = false;
  const out = nodes.map(n => {
    const c = changed.get(n.id), cur = configOf(n);
    if (!c || !cur) return n;
    const keys = c.keys.filter(k => Object.is(cur[k], c.was[k]));
    if (keys.length === 0) return n;
    const config = { ...cur };
    for (const k of keys) { if (c.now[k] === undefined) delete config[k]; else config[k] = c.now[k]; }
    any = true;
    return { ...n, data: { ...(n.data as object), config } };
  });
  return any ? out : nodes;
}

type EdgeLike = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

const sameWire = (a: EdgeLike, b: EdgeLike): boolean =>
  a.source === b.source && a.target === b.target
  && (a.sourceHandle ?? '') === (b.sourceHandle ?? '') && (a.targetHandle ?? '') === (b.targetHandle ?? '');

/**
 * The wire half of the same rule: a cascade can DROP a wire (its port is gone) or
 * move it to another port of the same node (a Neighbour Census has one output per
 * tag option). Matched by id, and only where the editor still holds the wire the
 * model started from. Wires the model ADDS are not adopted — no cascade does.
 */
export function adoptModelEdges<T extends EdgeLike>(
  edges: T[], base: readonly GraphEdge[], next: readonly GraphEdge[],
): T[] {
  if (base === next) return edges;
  const nextById = new Map(next.map(e => [e.id, e]));
  const changed = new Map(base.flatMap(b => {
    const n = nextById.get(b.id);
    return n && sameWire(b, n) ? [] : [[b.id, { was: b, now: n }] as const];
  }));
  if (changed.size === 0) return edges;
  let any = false;
  const out = edges.flatMap(e => {
    const c = changed.get(e.id);
    if (!c || !sameWire(e, c.was)) return [e];
    any = true;
    return c.now ? [{ ...e, source: c.now.source, target: c.now.target, sourceHandle: c.now.sourceHandle, targetHandle: c.now.targetHandle }] : [];
  });
  return any ? out : edges;
}
