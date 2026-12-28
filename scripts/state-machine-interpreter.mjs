// The INDEPENDENT interpreter of `verify-state-machines.mjs`: it runs the plain
// description of a rule from the rules in docs/areas/state-machines.md, and shares
// nothing with the generator. In a file of its own because `state-machine-gpu-page.mjs`
// runs it inside the app, beside the graphics card.

/** Agents nearer than this are "nearby". Reaches the nearest of agents spaced 1.1 apart,
 *  not the diagonals. */
export const RADIUS = 1.3;

const compare = (op, a, b) => ({ '==': a === b, '!=': a !== b, '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b }[op]);
const machineOf = (spec, id) => spec.machines.find(m => m.id === id);
/** Outermost first. */
const groupsAround = (m, state) => {
  const path = [];
  for (let g = state.in; g;) { const x = m.groups.find(y => y.name === g); path.unshift(x); g = x.in; }
  return path;
};
/** Is the number `v` of machine `m` a state called `name`, or one inside a group of that name? */
const isIn = (m, v, name) => !!m.states[v] && (m.states[v].name === name || groupsAround(m, m.states[v]).some(g => g.name === name));

/** Attributes and machines, each a list of numbers by entity: a vector is its parts. */
export function storedOf(spec) {
  return [...spec.attrs, ...spec.machines.map(m => ({ id: m.id, type: 'tag', start: m.start, def: m.def, of: m.of, else: m.else }))].flatMap(a => (a.type !== 'vector' ? [a]
    : a.def.map((def, k) => ({ id: `${a.id}_v${'xyz'[k]}`, type: 'float', start: a.start && (i => a.start(i) + k), def, of: a.of, else: a.else?.[k] }))));
}

/** Does entity `i` HAVE the attribute? `of: [parent, allowed]`, and the parent must be there too. */
export function has(spec, stored, values, id, i) {
  const { of } = stored.get(id);
  if (!of) return true;
  if (!has(spec, stored, values, of[0], i)) return false;
  return allowed(spec, of, values[of[0]][i]);
}
const allowed = (spec, [parent, list], v) => {
  const m = machineOf(spec, parent);
  return m ? list.some(name => isIn(m, v, name)) : list.includes(v);
};

/** One generation. `read` holds the values rules see, `write` those they change (the same
 *  object when updates are asynchronous). `world.nbr/near/bonded(i)` list the others; `world.others`,
 *  if given, holds the values a rule sees of THEM. `world.together`: what an entity does not
 *  have is cleared for all of them before the first one runs, not at the start of its own turn.
 *  `world.watch(i)`, if given, is called before the turn of an entity; what it returns gets
 *  the list of machine runs of that turn. */
export function interpret(spec, read, write, count, world) {
  const divided = [];
  const visited = new Set();
  const stored = new Map(storedOf(spec).map(a => [a.id, a]));
  const absent = i => [...stored.values()].filter(a => !has(spec, stored, read, a.id, i));
  const clear = i => { for (const a of absent(i)) write[a.id][i] = a.def ?? 0; };
  if (world.together) for (let i = 0; i < count; i++) clear(i);
  for (let i = 0; i < count; i++) {
    const saw = world.watch?.(i), log = [];
    if (!world.together) clear(i);
    entity(spec, stored, read, write, i, world, { divided, visited, log }).act(spec.rule);
    saw?.(log);
  }
  return { divided, visited };
}

/** The Division Event of one daughter: `values` is read and written. */
export function born(spec, values, i, daughter, world) {
  const saw = world.watch?.(i, daughter), log = [];
  entity(spec, new Map(storedOf(spec).map(a => [a.id, a])), values, values, i, world, { divided: [], visited: new Set(), daughter, log }).act(spec.born);
  saw?.(log);
}

function entity(spec, stored, read, write, i, world, out) {
  let total = 0;
  /** What a rule reads: the attribute, or the value set for "does not have it". */
  const seen = (values, id, j) => { const a = stored.get(id); return has(spec, stored, values, id, j) ? values[id][j] : a.else ?? a.def ?? 0; };
  const hasTag = m => has(spec, stored, read, m.id, i);
  const others = r => (r.nbr ? world.nbr(i) : r.near ? world.near(i, r.radius) : world.bonded(i));
  const theirs = world.others ?? read;
  const value = r => {
    if (typeof r === 'number') return r;
    if (r.calc) {
      const [op, x, y] = r.calc, a = value(x), b = value(y);
      return { '+': a + b, '-': a - b, '*': a * b, '/': b === 0 ? 0 : a / b, '%': b === 0 ? 0 : a % b, max: a > b ? a : b }[op];
    }
    if (typeof r === 'string') return seen(read, r, i);
    if (r.part) return seen(read, `${r.part}_v${'xyz'[r.k]}`, i);
    if (r.model) return 5;
    if (r.ind) return 3;
    if (r.random) return (r.random[0] + r.random[1]) / 2; // only used where every draw answers alike
    if (r.total) return total;
    if (r.daughter) return out.daughter;
    if (r.first) { const j = (world.nbr ?? world.bonded)(i)[0]; return j === undefined ? 0 : seen(theirs, r.first, j); }
    const attribute = r.nbr ?? r.near ?? r.bonded;
    return attribute === true ? others(r).length
      : others(r).filter(j => has(spec, stored, theirs, attribute, j) && compare(r.op, theirs[attribute][j], r.v)).length;
  };
  const holds = t => {
    if (Array.isArray(t)) return compare(t[0], value(t[1]), t[2]);
    if (t.all) return t.all.every(holds);
    if (t.any) return t.any.some(holds);
    if (t.not) return !holds(t.not);
    const m = machineOf(spec, t.is[0]);
    return hasTag(m) && isIn(m, read[m.id][i], t.is[1]);
  };
  const exitOf = t => {
    if (!t) return -1;
    if (t.exit !== undefined) return t.exit;
    if (t.both) { const a = exitOf(t.both[0]), b = exitOf(t.both[1]); return a >= 0 ? a : b; }
    if (t.each || t.join) return exitOf(t.then);
    if (t.repeat) { total = 0; for (let k = 0; k < t.repeat; k++) total += value(t.sum); return exitOf(t.then); }
    return exitOf(holds(t.if) ? t.then : t.else);
  };
  const act = list => {
    for (const a of list ?? []) {
      if (a.set && Array.isArray(a.v)) a.v.forEach((v, k) => { write[`${a.set}_v${'xyz'[k]}`][i] = v; });
      else if (a.set) write[a.set][i] = a.v;
      else if (a.add) write[a.add][i] = seen(write, a.add, i) + a.v;
      else if (a.copy) write[a.copy][i] = value(a.from);
      else if (a.tell) { const j = (world.nbr ?? world.bonded)(i)[0]; if (j !== undefined) write[a.tell][j] = a.v; }
      else if (a.when) { if (holds(a.when)) act(a.do); }
      else if (a.macro) act(a.macro);
      else if (a.join) act(holds(a.join) ? a.yes : a.no);
      else if (a.divide) out.divided.push(i);
      else if ((out.daughter === undefined ? run : runDivided)(machineOf(spec, a.run))) act(a.changed);
    }
  };
  /** The current state with the groups around it, outermost first; null when the machine
   *  does not run: the entity does not have the tag, or its number is no state (an old board). */
  const placesOf = m => { const now = hasTag(m) && m.states[read[m.id][i]]; return now ? [...groupsAround(m, now), now] : null; };
  /** One run of a machine: the state (none: it does not have the tag), the arrows that were
   *  asked, the exit that was taken, the rules that ran. */
  const logRun = m => {
    const entry = { machine: m.id, from: hasTag(m) ? read[m.id][i] : undefined, tested: [], rules: [] };
    out.log.push(entry);
    return entry;
  };
  const ruleOf = (entry, role, place, list) => { if (list?.length) entry.rules.push(`${role} ${place}`); act(list); };
  const runDivided = m => { const entry = logRun(m); for (const place of placesOf(m) ?? []) ruleOf(entry, 'divided', place.name, place.divided); return false; };
  const run = m => {
    const entry = logRun(m), places = placesOf(m);
    if (!places) return false;
    const now = places.at(-1), around = places.slice(0, -1);
    out.visited.add(`${m.id}.${now.name}`);
    for (const place of places) {
      for (const a of m.arrows.filter(x => x.from === place.name)) {
        entry.tested.push(m.arrows.indexOf(a));
        const chosen = a.always ? 0 : a.if ? (holds(a.if) ? 0 : -1) : a.graph ? exitOf(a.graph) : a.answers.findIndex(holds);
        if (chosen < 0) continue;
        const exit = a.exits ? a.exits[chosen] : a;
        const inside = m.states.filter((_, k) => isIn(m, k, exit.to));
        const start = (m.groups ?? []).find(g => g.name === exit.to)?.start;
        const next = inside.find(s => s.name === start) ?? inside[0];
        const target = groupsAround(m, next);
        // What a state owns, also through a tag it owns, starts at its default and ends with
        // it, unless both states own it.
        const from = m.states.indexOf(now), to = m.states.indexOf(next);
        const link = a => { for (let x = a; x?.of; x = stored.get(x.of[0])) if (x.of[0] === m.id) return x.of; return null; };
        const reset = (yes, no) => { for (const a of stored.values()) { const l = link(a); if (l && allowed(spec, l, yes) && !allowed(spec, l, no)) write[a.id][i] = a.def ?? 0; } };
        reset(to, from);
        Object.assign(entry, { taken: `${m.arrows.indexOf(a)} ${chosen}`, to });
        ruleOf(entry, 'leave', now.name, now.leave);
        for (const g of [...around].reverse()) if (!target.includes(g)) ruleOf(entry, 'leave', g.name, g.leave);
        ruleOf(entry, 'action', entry.taken, exit.do);
        reset(from, to);
        write[m.id][i] = to;
        for (const g of target) if (!around.includes(g)) ruleOf(entry, 'enter', g.name, g.enter);
        ruleOf(entry, 'enter', next.name, next.enter);
        return true;
      }
    }
    for (const place of places) ruleOf(entry, 'while', place.name, place.while);
    return false;
  };
  return { act };
}
