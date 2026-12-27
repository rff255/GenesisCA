/** Finding a node's wires in the edge maps of the compilers, whose keys are `<node id>:<port>`.
 *
 *  Ports that a node gains by its settings (a Switch's cases) are only in these maps, so
 *  many passes look through a map for the keys of ONE node. Going through the whole map
 *  each time made compiling a graph quadratic: seconds for a few thousand nodes, which
 *  wires that meet (`unshareFlow.ts`) can produce from a small drawing. */
const indexes = new WeakMap<object, { size: number; byNode: Map<string, Array<[string, unknown]>> }>();

/** The entries of `map` whose key belongs to `nodeId`, in the map's own order. The map must
 *  not be changed after the first call, except by adding keys. */
export function wiresOf<T>(map: Map<string, T>, nodeId: string): Array<[string, T]> {
  let index = indexes.get(map);
  if (!index || index.size !== map.size) {
    index = { size: map.size, byNode: new Map() };
    for (const entry of map) {
      const id = entry[0].slice(0, entry[0].indexOf(':'));
      const list = index.byNode.get(id);
      if (list) list.push(entry); else index.byNode.set(id, [entry]);
    }
    indexes.set(map, index);
  }
  return (index.byNode.get(nodeId) ?? []) as Array<[string, T]>;
}
