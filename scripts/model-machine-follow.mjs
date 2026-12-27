// The script of a description, given to a running simulation worker, and what the worker
// holds compared with the interpreter after each part of it. Used in Node by
// `verify-model-machines.mjs` and beside a real graphics card by `model-machine-gpu-page.mjs`;
// each brings a `port`:
//   send(message)            to the worker
//   latest(type, reqId?)     its last message of that type, or undefined
//   state()                  a promise of its answer to `getState`
//   wait()                   a promise: a moment later
//   patience                 how many moments a wrong value may take to become right (the
//                            card answers later; in Node the answer is there at once)
//   near                     true: Decimal numbers may differ in their last digits (the card
//                            has shorter ones)
import { SIZE, World } from './model-machine-interpreter.mjs';

const TYPES = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array };

/** The first difference between the worker and the interpreter, or ''. */
function difference(model, world, stepped, state, near) {
  const out = [];
  const same = (what, got, want) => { if (got !== want && !(near && Math.abs(got - want) <= 1e-5 * Math.max(1, Math.abs(want)))) out.push(`${what} = ${got}, want ${want}`); };
  const exact = (what, got, want) => { if (got !== want) out.push(`${what} = ${got}, want ${want}`); };
  exact('generation', stepped.generation, world.generation);
  for (const [id, v] of Object.entries(world.m)) same(id, state.modelAttrs[id], v);
  for (const [id, v] of Object.entries(stepped.modelAttrs ?? {})) same(`${id} as reported`, v, world.m[id]);
  for (const id of Object.keys(world.start)) exact(`start of ${id}`, (state.startModelAttrs ?? state.modelAttrs)[id], world.start[id]);
  for (const a of model.attributes.filter(x => !x.isModelAttribute)) {
    // Where a cell does not have `m`, what lies in its place is nobody's business.
    new TYPES[a.type](state.attributes[a.id].buffer).forEach((v, i) => { if (a.id !== 'm' || world.cells.kind[i] === 1) (a.type === 'float' ? same : exact)(`cell ${i}, ${a.id}`, v, world.cells[a.id][i]); });
  }
  if (state.agents) {
    const e = new Int32Array(state.agents.attrs.e.buffer);
    exact('agents', state.agents.highWater, world.e.length);
    world.e.forEach((v, i) => exact(`agent ${i}`, e[i], v));
  }
  for (const [id, v] of Object.entries(world.standalone)) exact(`indicator ${id}`, stepped.indicators[id], v);
  if (world.spec.cells) {
    const colors = new Uint8ClampedArray(stepped.colors?.byteLength ? stepped.colors : state.colors);
    const sum = world.cells.n.reduce((x, y) => x + y, 0), want = [world.m.season * 40 + world.m.level, sum % 200, world.standalone.evAcc % 250];
    for (let i = 0; i < world.cells.n.length; i++) for (let k = 0; k < 3; k++) exact(`colour ${'rgb'[k]} of cell ${i}`, colors[i * 4 + k], want[k]);
  }
  return out[0] ?? '';
}

let req = 1e6;
/** `batches`: several generations at once, as Play does. Answers { bad } with the first
 *  difference, or { bad: '', world, stops }. */
export async function follow(spec, model, port, batches) {
  const world = new World(spec), { W, H } = SIZE(spec);
  let bad = '', saved = null, stops = 0;
  const compare = async stepped => {
    for (let t = 0; ; t++) {
      bad = difference(model, world, stepped ?? port.latest('stepped'), await port.state(), port.near);
      if (!bad || t >= port.patience) return bad;
      await port.wait();
    }
  };
  /** For a message without a number: its answer is the next one. On the card it comes late,
   *  and would take the number of a step that was sent meanwhile. */
  const next = async message => {
    const before = port.latest('stepped'), began = performance.now();
    port.send(message);
    while (port.latest('stepped') === before) { if (performance.now() - began > 20000) throw new Error(`no answer to "${message.type}"`); await port.wait(); }
  };
  const answer = async (type, reqId) => {
    const began = performance.now();
    while (!port.latest(type, reqId)) { if (performance.now() - began > 20000) throw new Error(`no "${type}"`); await port.wait(); }
    return port.latest(type, reqId);
  };
  port.send({ type: 'updateModelAttrs', attrs: spec.start });
  port.send({ type: 'reset', activeViewer: 'look', reqId: ++req });
  if (await compare(await answer('stepped', req))) return { bad: `at the start: ${bad}` };
  for (const [k, op] of spec.script.entries()) {
    const where = () => `after ${k}: ${JSON.stringify(op)}, generation ${world.generation}: ${bad}`;
    for (let left = op.step ?? 0; left > 0;) {
      const count = batches ? left : 1, reqId = ++req;
      let stop = null, n = 0;
      while (n < count && !stop) { stop = world.step(); n++; }
      port.send({ type: 'step', count, activeViewer: 'look', reqId });
      const stepped = await answer('stepped', reqId);
      await port.wait();
      if (await compare(stepped)) return { bad: where() };
      const said = port.latest('stopEvent', reqId)?.message ?? null;
      if (said !== stop) { bad = `the stop message is ${said}, want ${stop}`; return { bad: where() }; }
      if (stop) stops++;
      left = stop ? 0 : left - count;
    }
    if (op.slide) { world.slide(op.slide); port.send({ type: 'updateModelAttrs', attrs: op.slide }); }
    if (op.save) saved = [structuredClone(await port.state()), world.save()];
    if (op.reset) { world.reset(); port.send({ type: 'reset', activeViewer: 'look', reqId: ++req }); await answer('stepped', req); }
    if (op.load) {
      world.load(saved[1]);
      const { attributes, modelAttrs, startModelAttrs, colors, agents, orderArray } = structuredClone(saved[0]);
      port.send({ type: 'loadState', reqId: ++req, width: W, height: H, attributes, modelAttrs, startModelAttrs, colors, agents, orderArray, activeViewer: 'look' });
      await answer('stateLoaded', req);
    }
    if (op.paint) {
      const [i, v] = op.paint;
      world.cells.n[i] = v;
      await next({ type: 'paintManual', cells: [{ row: Math.floor(i / W) % H, col: i % W, layer: Math.floor(i / (W * H)) }], sets: [{ attrId: 'n', value: v }], activeViewer: 'look' });
    }
    if (op.bond) {
      if (!world.bonds.some(b => String(b) === String(op.bond))) world.bonds.push(op.bond);
      await next({ type: 'formBond', a: op.bond[0], b: op.bond[1], activeViewer: 'look' });
    }
    // A slider shows with the next generation, and a restored picture is the saved one until then.
    if ((op.reset || op.paint || op.bond) && await compare()) return { bad: where() };
  }
  return { bad: '', world, stops };
}
