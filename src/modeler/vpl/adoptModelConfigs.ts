import type { GraphNode } from '../../model/types';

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
 * its identity. Positions, sizes, wires and node add / remove stay the editor's.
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
