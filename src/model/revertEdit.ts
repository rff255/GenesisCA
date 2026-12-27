import { deepEqualPlain } from './graphEquality';

/**
 * Take ONE edit back out of a model that has changed since: `from` is the model the edit
 * left, `to` the one it was made on, `cur` the model now. Only what the edit changed is
 * touched, so an attribute added in between, or a node moved, stays. (Redo is the same
 * with the two swapped.)
 *
 * Lists of things with an id are matched by id. Where the same value changed again since,
 * the undo wins.
 */
export function revertEdit<T>(cur: T, from: T, to: T): T {
  if (deepEqualPlain(from, to)) return cur;
  if (deepEqualPlain(cur, from)) return to;
  if (Array.isArray(cur) && Array.isArray(from) && Array.isArray(to)) {
    const lists = [byId(cur), byId(from), byId(to)];
    return lists.every(l => l) ? mergeLists(cur, lists as Array<Map<string, unknown>>, to) as T : to;
  }
  if (!isObject(cur) || !isObject(from) || !isObject(to)) return to;
  const out: Record<string, unknown> = { ...cur };
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const v = revertEdit(cur[k], from[k], to[k]);
    if (v === undefined) delete out[k]; else out[k] = v;
  }
  return out as T;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Items by their id; null when they have none, or share one. */
function byId(list: readonly unknown[]): Map<string, unknown> | null {
  const out = new Map<string, unknown>();
  for (const x of list) {
    const id = isObject(x) ? x.id ?? x.portId : undefined;
    if (typeof id !== 'string' || out.has(id)) return null;
    out.set(id, x);
  }
  return out;
}

function mergeLists(cur: unknown[], [now, from, to]: Array<Map<string, unknown>>, target: unknown[]): unknown[] {
  const ids = [...now!.keys()].filter(id => !from!.has(id) || to!.has(id)); // what the edit added goes
  // What the edit deleted comes back, after the one it used to follow.
  const order = [...to!.keys()];
  order.forEach((id, i) => {
    if (from!.has(id) || now!.has(id)) return;
    const before = order.slice(0, i).reverse().find(x => ids.includes(x));
    ids.splice(before === undefined ? 0 : ids.indexOf(before) + 1, 0, id);
  });
  // If the edit changed the order, put those it knew back in theirs.
  const known = (m: Map<string, unknown>): string[] => [...m.keys()].filter(id => from!.has(id) && to!.has(id));
  if (known(from!).join() !== known(to!).join()) {
    const back = known(to!).filter(id => ids.includes(id));
    ids.forEach((id, i) => { if (from!.has(id) && to!.has(id)) ids[i] = back.shift()!; });
  }
  const out = ids.map(id => (now!.has(id) && from!.has(id) && to!.has(id)
    ? revertEdit(now!.get(id), from!.get(id), to!.get(id)) : now!.get(id) ?? to!.get(id)));
  if (out.length === cur.length && out.every((x, i) => x === cur[i])) return cur;
  return out.length === target.length && out.every((x, i) => x === target[i]) ? target : out;
}
