// The INDEPENDENT interpreter of `verify-state-machines.mjs`: it runs the plain
// description of a machine from the rules in docs/areas/state-machines.md, and shares
// nothing with the generator. In a file of its own because `state-machine-gpu-page.mjs`
// runs it inside the app, beside the graphics card.

/** Agents nearer than this are "nearby". Reaches the nearest of agents spaced 1.1 apart,
 *  not the diagonals. */
export const RADIUS = 1.3;

const compare = (op, a, b) => ({ '==': a === b, '!=': a !== b, '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b }[op]);

/** One generation. `read` holds the values rules see, `write` those they change (the same
 *  object when updates are asynchronous). `world.nbr/near/bonded(i)` list the others; `world.others`,
 *  if given, holds the values a rule sees of THEM. */
export function interpret(rule, machines, read, write, count, world) {
  const divided = [];
  const visited = new Set();
  for (let i = 0; i < count; i++) {
    let total = 0;
    const machineOf = id => machines.find(m => m.id === id);
    /** Outermost first. */
    const groupsAround = (m, state) => {
      const path = [];
      for (let g = state.in; g;) { const x = m.groups.find(y => y.name === g); path.unshift(x); g = x.in; }
      return path;
    };
    const hasTag = m => !m.sub || m.sub[1].includes(read[m.sub[0]][i]);
    const value = r => {
      if (typeof r === 'string') return read[r][i];
      if (r.model) return 5;
      if (r.ind) return 3;
      if (r.random) return (r.random[0] + r.random[1]) / 2; // only used where every draw answers alike
      if (r.total) return total;
      const attribute = r.nbr ?? r.near ?? r.bonded;
      const others = world[r.nbr ? 'nbr' : r.near ? 'near' : 'bonded'](i);
      return attribute === true ? others.length : others.filter(j => compare(r.op, (world.others ?? read)[attribute][j], r.v)).length;
    };
    const holds = t => {
      if (Array.isArray(t)) return compare(t[0], value(t[1]), t[2]);
      if (t.all) return t.all.every(holds);
      if (t.any) return t.any.some(holds);
      if (t.not) return !holds(t.not);
      const m = machineOf(t.is[0]), now = m.states[read[m.id][i]];
      return hasTag(m) && !!now && (now.name === t.is[1] || groupsAround(m, now).some(g => g.name === t.is[1]));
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
        if (a.set) write[a.set][i] = a.v;
        else if (a.add) write[a.add][i] += a.v;
        else if (a.copy) write[a.copy][i] = value(a.from);
        else if (a.when) { if (holds(a.when)) act(a.do); }
        else if (a.macro) act(a.macro);
        else if (a.join) act(holds(a.join) ? a.yes : a.no);
        else if (a.divide) divided.push(i);
        else if (run(machineOf(a.run))) act(a.changed);
      }
    };
    const run = m => {
      if (!hasTag(m)) return false;
      const now = m.states[read[m.id][i]];
      if (!now) return false; // a number that is no state (an old board): the machine does nothing
      visited.add(`${m.id}.${now.name}`);
      const around = groupsAround(m, now);
      for (const place of [...around, now]) {
        for (const a of m.arrows.filter(x => x.from === place.name)) {
          const chosen = a.always ? 0 : a.if ? (holds(a.if) ? 0 : -1) : a.graph ? exitOf(a.graph) : a.answers.findIndex(holds);
          if (chosen < 0) continue;
          const exit = a.exits ? a.exits[chosen] : a;
          const inside = m.states.filter(s => s.name === exit.to || groupsAround(m, s).some(g => g.name === exit.to));
          const start = (m.groups ?? []).find(g => g.name === exit.to)?.start;
          const next = inside.find(s => s.name === start) ?? inside[0];
          const target = groupsAround(m, next);
          act(now.leave);
          for (const g of [...around].reverse()) if (!target.includes(g)) act(g.leave);
          act(exit.do);
          write[m.id][i] = m.states.indexOf(next);
          for (const g of target) if (!around.includes(g)) act(g.enter);
          act(next.enter);
          return true;
        }
      }
      for (const place of [...around, now]) act(place.while);
      return false;
    };
    act(rule);
  }
  return { divided, visited };
}
