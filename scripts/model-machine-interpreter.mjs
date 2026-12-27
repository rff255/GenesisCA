// The INDEPENDENT side of `verify-model-machines.mjs`: rules of a whole model as plain
// descriptions, what they mean (`World`), and random ones (`randomSpec`). It shares nothing
// with the compilers or the worker. In a file of its own because
// `model-machine-gpu-page.mjs` runs it inside the app, beside the graphics card.
//
//   spec     { sync, d3, cells, agents, sparse?, plain?, start: { model attribute: number }, machines, events, step, behaviour, script }
//   machine  { id, states: [{ name, in? }], groups: [{ name, in?, start? }], arrows: [{ from, to, if? , do? }], hooks: { 'enter X': ACTIONS, ... } }
//   event    { on: 'cells' | 'agents', period, phase, do: ACTIONS }
//   ACTIONS  { set, v } | { ind, v, op? } | { run } | { when: EXPR, do } | { stop } | { cell, x, y, v } | { birth }
//   EXPR     a number | { e: 'a * 2 + b', a: READING, b: READING }
//   READING  { m: model attribute } | { c: own attribute } | { i: indicator, cat? } | { g: 1 } | { in: [machine, state or group] } | { at: 'x' }
//   script   [{ step: n } | { slide: { model attribute: number } } | { reset } | { save } | { load } | { paint: [cell, number] } | { bond: [a, b] }]

export const KINDS = ['x', 'y', 'z'];
export const SIZE = spec => ({ W: 6, H: 5, D: spec.d3 ? 3 : 1 });
const OF_CELLS = { n: 0, kind: 0, on: 0, m: 2, w: 0 };
const AGENTS_AT_START = 5;
/** Totals and counts, from the cells or agents as they stand. */
export const COMPUTED = {
  sumN: { attr: 'n' }, sumAcc: { attr: 'n', accumulated: true }, sumM: { attr: 'm' }, sumW: { attr: 'w' },
  byKind: { attr: 'kind', names: KINDS }, byN: { attr: 'n', count: true }, byOn: { attr: 'on', names: ['false', 'true'], accumulated: true }, byM: { attr: 'm', count: true },
};
export const STANDALONE = { evAcc: { start: 3 }, evGen: { start: 5, perGeneration: true }, cellGen: { start: 0, perGeneration: true } };
export const LEVEL = { min: 0, max: 6 };

const js = e => e.replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||').replace(/\bNOT\b/g, '!').replace(/(^|[^=!<>])=(?!=)/g, '$1==');

export class World {
  constructor(spec) {
    this.spec = spec;
    this.m = { ...spec.start };
    this.start = { ...spec.start };
    this.bonds = [];
    this.reset();
  }
  reset() {
    const { W, H, D } = SIZE(this.spec);
    this.m = { ...this.start };
    this.generation = 0;
    this.sums = {};
    this.standalone = Object.fromEntries(Object.entries(STANDALONE).map(([id, s]) => [id, s.start]));
    this.computed = Object.fromEntries(Object.keys(COMPUTED).map(id => [id, 0]));
    this.cells = Object.fromEntries(Object.entries(OF_CELLS).map(([id, v]) => [id, Array(this.spec.cells ? W * H * D : 0).fill(v)]));
    // The Init Event: `startOf` in the model.
    for (let i = 0; i < this.cells.n.length; i++) {
      const x = i % W, y = Math.floor(i / W) % H, z = Math.floor(i / (W * H));
      this.cells.n[i] = Math.max(0, (x * 3 + y * 5 + z + this.m.level) % 6 - 2);
      // Two columns with values, so that the others are far enough to be skipped.
      if (this.spec.sparse && x > 1) this.cells.n[i] = 0;
      this.cells.kind[i] = (x + y + z) % 3;
    }
    this.e = Array(this.spec.agents ? AGENTS_AT_START : 0).fill(1);
    this.bonds = [];
  }
  save() { return structuredClone({ m: this.m, start: this.start, cells: this.cells, e: this.e, bonds: this.bonds }); }
  load(saved) {
    const start = this.start;
    this.reset();
    Object.assign(this, structuredClone(saved));
    this.start = { ...start, ...saved.m, ...saved.start };
  }
  slide(values) { Object.assign(this.m, values); Object.assign(this.start, values); }

  // --- indicators ---
  has(attr, i, of = this.cells) { return attr !== 'm' || of.kind[i] === 1; }
  /** The computed ones, from the board before anything of this generation has run. */
  measure() {
    const add = (id, accumulated, value) => {
      if (!accumulated) return value;
      return this.sums[id] = (this.sums[id] ?? 0) + (this.generation === 0 ? 0 : value);
    };
    this.counts = {};
    for (const [id, { attr, names, count, accumulated }] of Object.entries(COMPUTED)) {
      const values = this.cells[attr].filter((_, i) => this.has(attr, i));
      if (names || count) {
        const counted = {};
        const of = names ? names.map((name, v) => [name, v]) : [...Array(12).keys()].map(v => [String(v), v]);
        for (const [name, v] of of) counted[name] = add(`${id}=${name}`, accumulated, values.filter(x => x === v).length);
        this.counts[id] = counted;
      } else this.computed[id] = add(id, accumulated, values.reduce((a, b) => a + b, 0));
    }
    const degree = this.e.map((_, i) => this.bonds.filter(b => b.includes(i)).length);
    this.computed.nodes = this.e.length;
    this.counts.degree = Object.fromEntries([0, 1, 2, 3, 4].map(k => [String(k), degree.filter(d => d === k).length]));
  }

  // --- one generation ---
  /** Returns the message of a Stop Event, if one was reached. */
  step() {
    const { spec } = this;
    this.stopped = null;
    this.measure();
    const byEvents = new Set(spec.events.flatMap(e => writes(spec, e.do)));
    const restart = yes => { for (const [id, s] of Object.entries(STANDALONE)) if (s.perGeneration && byEvents.has(id) === yes) this.standalone[id] = s.start; };
    restart(true);
    for (const on of ['cells', 'agents']) {
      if (!spec[on]) continue;
      for (const e of spec.events) if (e.on === on && this.generation % e.period === e.phase) this.act(e.do, {});
    }
    if (spec.agents) {
      const old = [...this.e];
      for (let i = 0; i < this.e.length; i++) this.act(spec.behaviour, { c: spec.sync ? { e: old } : { e: this.e }, w: { e: this.e }, i });
    }
    if (spec.cells) {
      restart(false);
      const old = spec.sync ? structuredClone(this.cells) : this.cells;
      const absent = this.cells.kind.map(k => k !== 1);
      absent.forEach((a, i) => { if (a) this.cells.m[i] = OF_CELLS.m; });
      for (let i = 0; i < this.cells.n.length; i++) this.act(spec.step, { c: old, w: this.cells, i });
    }
    this.generation++;
    return this.stopped;
  }

  read(r, at) {
    if (r.m) return this.m[r.m];
    if (r.c) return this.has(r.c, at.i, at.c) ? at.c[r.c][at.i] : OF_CELLS[r.c];
    if (r.g) return this.generation;
    if (r.in) return this.isIn(r.in[0], this.m[r.in[0]], r.in[1]) ? 1 : 0;
    if (r.cat !== undefined) return this.counts[r.i][r.cat];
    return this.standalone[r.i] ?? this.computed[r.i];
  }
  value(e, at) {
    if (typeof e === 'number') return e;
    const names = Object.keys(e).filter(k => k !== 'e');
    return Number(new Function(...names, `return ${js(e.e)};`)(...names.map(n => this.read(e[n], at))));
  }
  act(list, at) {
    for (const a of list ?? []) {
      if (a.when) { if (this.value(a.when, at)) this.act(a.do, at); }
      else if (a.run) this.run(a.run);
      else if (a.stop) this.stopped ??= a.stop;
      else if (a.birth) this.e.push(1);
      else if (a.ind) this.standalone[a.ind] = (a.op === 'increment' ? this.standalone[a.ind] : 0) + this.value(a.v, at);
      else if (a.cell) { const { W, H } = SIZE(this.spec); this.cells[a.cell][(this.value(a.y, at) % H) * W + (this.value(a.x, at) % W)] = this.value(a.v, at); }
      else {
        const v = this.value(a.v, at);
        if (a.set in this.m) this.m[a.set] = a.set === 'level' ? Math.min(LEVEL.max, Math.max(LEVEL.min, Math.trunc(v))) : v;
        else at.w[a.set][at.i] = v;
      }
    }
  }

  // --- a diagram ---
  machine(id) { return this.spec.machines.find(m => m.id === id); }
  around(m, state) { const out = []; for (let g = state.in; g;) { const x = m.groups.find(y => y.name === g); out.unshift(x); g = x.in; } return out; }
  isIn(id, v, name) { const m = this.machine(id), s = m.states[v]; return !!s && (s.name === name || this.around(m, s).some(g => g.name === name)); }
  run(id) {
    const m = this.machine(id), now = m.states[this.m[id]];
    if (!now) return;
    const around = this.around(m, now), hook = (role, x) => this.act(m.hooks[`${role} ${x.name}`], {});
    (this.visited ??= new Set()).add(`${id}.${now.name}`);
    for (const place of [...around, now]) {
      const arrow = m.arrows.find(a => a.from === place.name && (!a.if || this.value(a.if, {})));
      if (!arrow) continue;
      const inside = m.states.filter((_, k) => this.isIn(id, k, arrow.to));
      const next = inside.find(s => s.name === m.groups.find(g => g.name === arrow.to)?.start) ?? inside[0], target = this.around(m, next);
      hook('leave', now);
      for (const g of [...around].reverse()) if (!target.includes(g)) hook('leave', g);
      this.act(arrow.do, {});
      this.m[id] = m.states.indexOf(next);
      for (const g of target) if (!around.includes(g)) hook('enter', g);
      hook('enter', next);
      (this.taken ??= new Set()).add(arrow);
      return;
    }
    for (const place of [...around, now]) hook('while', place);
  }
}

/** The standalone indicators an event changes, through the diagrams it runs. */
function writes(spec, list) {
  return (list ?? []).flatMap(a => [...(a.ind ? [a.ind] : []), ...writes(spec, a.do),
    ...(a.run ? (m => [...Object.values(m.hooks), ...m.arrows.map(x => x.do)].flatMap(l => writes(spec, l)))(spec.machines.find(x => x.id === a.run)) : [])]);
}

// ---------------------------------------------------------------------------
// Random descriptions
// ---------------------------------------------------------------------------
export function randomSpec(seed, shape) {
  let s = seed * 7919 + 13;
  const next = n => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n; };
  const one = list => list[next(list.length)];
  const { cells, agents } = shape;
  const whole = () => one([{ m: 'level' }, { m: 'level' }, { m: 'flag' }, { g: 1 }, { m: 'season' }, { m: 'sky' }, { i: 'evAcc' }, { i: 'evGen' },
    ...(cells ? [{ i: 'sumN' }, { i: 'sumAcc' }, { i: 'sumM' }, { i: 'byKind', cat: one(KINDS) }, { i: 'byN', cat: String(next(5)) }, { i: 'byOn', cat: one(['true', 'false']) }, { i: 'byM', cat: String(2 + next(3)) }, { i: 'cellGen' }] : []),
    ...(agents ? [{ i: 'nodes' }, { i: 'degree', cat: String(next(3)) }] : [])]);
  const machines = ['season', 'sky'].map((id, k) => {
    const [G, H] = [0, 1].map(n => `${'GH'[k]}${n}`);
    const states = Array.from({ length: 3 + next(3) }, (_, i) => ({ name: `${'AB'[k]}${i}`, ...(i < 2 ? { in: [G, H][i] } : next(3) ? { in: one([G, H]) } : {}) }));
    return { id, states, groups: [{ name: G }, { name: H, ...(next(2) ? { in: G } : {}) }], arrows: [], hooks: {} };
  });
  const place = m => one([...m.states, ...m.groups]).name;
  const test = () => {
    const n = 2 + next(3);
    return one([
      { e: `a % ${n} == ${next(n)}`, a: whole() }, { e: `a > ${next(9)}`, a: whole() }, { e: 'a > b', a: whole(), b: whole() },
      (m => ({ e: one(['a', 'NOT a']), a: { in: [m.id, place(m)] } }))(one(machines)),
      { e: `a > ${next(6)} AND b != ${next(4)}`, a: whole(), b: whole() },
    ]);
  };
  const change = () => one([
    { set: 'level', v: { e: `(a * 2 + b) % 9 - 1`, a: whole(), b: whole() } }, { set: 'level', v: { e: 'a + 1', a: { m: 'level' } } },
    { set: 'gain', v: { e: '(a % 5) / 2', a: whole() } }, { set: 'flag', v: { e: 'a % 2', a: whole() } },
    { ind: 'evAcc', op: 'increment', v: 1 + next(3) }, { ind: 'evGen', op: 'increment', v: { e: 'a % 4', a: whole() } }, { ind: 'evGen', v: next(6) },
    { when: test(), do: [{ set: 'level', v: next(7) }] },
    ...(cells ? [{ cell: 'n', x: { e: 'a % 6', a: { g: 1 } }, y: { e: 'a % 5', a: whole() }, v: next(5) }] : []),
  ]);
  /** Only a Grid Periodic Event can write a cell. */
  const anywhere = a => !a.cell;
  const inMachine = a => !agents || anywhere(a);
  const changes = (most, keep = () => true) => Array.from({ length: next(most + 1) }, change).filter(keep);
  // An arrow's check: `%` is arithmetic, which a formula of a diagram does not have.
  const check = () => { const t = test(); return /%/.test(t.e) ? { e: `a > ${next(8)} OR b == ${next(4)}`, a: whole(), b: whole() } : t; };
  for (const m of machines) {
    for (const x of m.states) m.arrows.push({ from: x.name, to: place(m), if: check(), do: changes(1, inMachine) });
    for (const g of m.groups) if (next(2)) m.arrows.push({ from: g.name, to: place(m), if: check(), do: changes(1, inMachine) });
    if (next(2)) m.arrows.push({ from: one(m.states).name, to: place(m) });
    for (const x of [...m.states, ...m.groups]) for (const role of ['enter', 'while', 'leave']) if (next(4) === 0) m.hooks[`${role} ${x.name}`] = [change()].filter(inMachine);
    for (const g of m.groups) if (next(2)) g.start = one(m.states.filter(x => { for (let y = x.in; y; y = m.groups.find(z => z.name === y)?.in) if (y === g.name) return true; return false; })).name;
  }
  const events = [];
  for (const on of ['cells', 'agents']) {
    if (!shape[on]) continue;
    for (let k = 0; k < 1 + next(2); k++) {
      const period = 1 + next(3);
      events.push({ on, period, phase: next(period), do: [
        ...changes(1, a => on === 'cells' || anywhere(a)), { run: machines[events.length % 2].id }, ...changes(2, a => on === 'cells' || anywhere(a)),
        ...(next(3) === 0 ? [{ run: one(machines).id }] : []), ...(next(4) === 0 ? [{ when: { e: `a % 7 == 3`, a: { g: 1 } }, do: [{ stop: `stop ${events.length}` }] }] : []),
        ...(on === 'agents' && next(2) ? [{ when: { e: 'a % 5 == 1', a: { g: 1 } }, do: [{ birth: 1 }] }] : []),
      ] });
    }
  }
  const number = () => one([{ m: 'level' }, { m: 'season' }, whole()].filter(r => !(r.i === 'cellGen')));
  const step = [{ when: { e: 'a > 0', a: { c: 'n' } }, do: [
    { set: 'n', v: { e: '1 + (a * 3 + b + 5 * c + d) % 7', a: { c: 'n' }, b: number(), c: { m: 'season' }, d: number() } },
    { set: 'kind', v: { e: '(a + b + c) % 3', a: { c: 'kind' }, b: number(), c: { c: 'n' } } },
    { set: 'on', v: { e: '(a + b) % 2', a: { c: 'n' }, b: { m: 'sky' } } },
    { set: 'w', v: { e: '((a + b * 2) % 8) / 2', a: { c: 'n' }, b: { m: 'gain' } } },
    { set: 'm', v: { e: '(a + b) % 5', a: { c: 'm' }, b: number() } },
    { ind: 'cellGen', op: 'increment', v: 1 }, ...(next(2) ? [{ ind: 'evGen', op: 'increment', v: 1 }] : []),
    { when: { e: 'a', a: { in: ['season', place(machines[0])] } }, do: [{ set: 'on', v: 1 }] },
  ] }];
  // Reading an indicator that other cells change in the same step has no one answer.
  const cellWrites = JSON.stringify(step).includes('"ind":"evGen"');
  const readable = JSON.parse(JSON.stringify(step), (_, v) => (cellWrites && v?.i === 'evGen' ? { i: 'evAcc' } : v));
  const behaviour = [{ set: 'e', v: { e: '(a * 3 + b + c) % 11', a: { c: 'e' }, b: number(), c: { m: 'level' } } }];
  const script = [];
  for (let k = 0; k < 14; k++) {
    script.push({ step: one([1, 1, 2, 3, 5]) });
    const op = next(9);
    if (op === 0) script.push({ slide: { level: next(7) } });
    if (op === 1) script.push({ slide: { season: next(3) } });
    if (op === 2) script.push({ reset: 1 });
    if (op === 3) script.push({ save: 1 });
    if (op === 4 && script.some(o => o.save)) script.push({ load: 1 });
    if (op === 5 && cells) script.push({ paint: [next(30), 1 + next(6)] });
    if (op === 6 && agents) script.push({ bond: one([[0, 1], [1, 2], [3, 4]]) });
  }
  // With `plain`, no indicator is of the attribute that only some cells have.
  const spec = { ...shape, start: { level: next(7), gain: next(4) / 2, flag: next(2), season: next(3), sky: next(3) }, machines, events, step: cells ? readable : [], behaviour: agents ? behaviour : [], script };
  return !shape.plain ? spec : JSON.parse(JSON.stringify(spec), (_, v) => (v?.i === 'sumM' || v?.i === 'byM' ? { ...v, i: v.i === 'sumM' ? 'sumN' : 'byN' } : v));
}
