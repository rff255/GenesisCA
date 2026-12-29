// STATE MACHINES ON A REAL GRAPHICS CARD. Runs INSIDE the app (WebGPU is not in Node):
//
//   1. node scripts/verify-state-machines.mjs --write <dir>, and serve <dir> over HTTP
//      with `Access-Control-Allow-Origin: *`
//   2. in a dev-server page, whose worker is exposed as window.__simWorker:
//        (await import('/scripts/state-machine-gpu-page.mjs')).run('<url>', ['state-machines-A.json', …])
//      It returns at once; read window.__sm until `done`. A last argument 'js' or 'wasm'
//      runs the same thing on that engine, to tell a fault of the card from one of this file.
//
// Every model goes through the app's own File > Load. After each generation the state is
// read back and compared with the interpreter, which is given the values, positions and
// bonds of the generation before. A model whose engine was not WebGPU, before or after,
// is a FAILURE. `unsettled` lists asynchronous rules whose answer depended on whether one
// agent saw what another wrote in the same generation, which the card does not define, or
// in which a division did not fit. The same start is then run again as one batch, since a batch may keep
// everything on the card.
//
// The models of `verify-meeting-paths.mjs --write <dir>` (meeting-paths-0.json, …)
// and those of `verify-machine-operations.mjs --write <dir>` (machine-operations-X.json, …) run
// here too: they carry the values expected after ONE generation instead of a rule to interpret.
import { RADIUS, born, interpret } from './state-machine-interpreter.mjs';

const TYPES = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array };
const STORED = { float64: Float64Array, int32: Int32Array, uint8: Uint8Array };
// A page in the background has its timers slowed to one a second or less; a worker's are not.
const clock = new Worker(URL.createObjectURL(new Blob(['onmessage = e => setTimeout(() => postMessage(e.data[0]), e.data[1])'])));
const sleep = ms => new Promise(done => {
  const id = Math.random();
  const hear = e => { if (e.data !== id) return; clock.removeEventListener('message', hear); done(); };
  clock.addEventListener('message', hear);
  clock.postMessage([id, ms]);
});

export function ask(worker, message, type, reqId, transfer = []) {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => { worker.removeEventListener('message', hear); fail(new Error(`no "${type}" after "${message.type}"`)); }, 15000);
    const hear = e => {
      if (e.data.type !== type || (reqId !== undefined && e.data.reqId !== reqId)) return;
      clearTimeout(timer);
      worker.removeEventListener('message', hear);
      done(e.data);
    };
    worker.addEventListener('message', hear);
    worker.postMessage(message, transfer);
  });
}

/** File > Load, then the new worker, once its WebGPU engine is up. */
export async function load(model, agents, want) {
  const before = window.__simWorker;
  const input = [...document.querySelectorAll('input[type=file]')].find(i => i.accept.includes('.gcaproj'));
  const files = new DataTransfer();
  files.items.add(new File([JSON.stringify(model)], 'state-machine.gcaproj', { type: 'application/json' }));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  for (let t = 0; window.__simWorker === before; t++) { if (t > 400) throw new Error('the model did not load'); await sleep(20); }
  const worker = window.__simWorker;
  for (let t = 0; ; t++) {
    const { engine } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
    if ((agents ? engine.agentEngineActive : engine.grid) === want) return worker;
    // The first build of a very long shader takes the card's driver some 15 seconds.
    if (t > 1000) throw new Error(`engine is ${JSON.stringify(engine)}`);
    await sleep(50);
  }
}

let req = 1e6;
const step = async (worker, count) => { const reqId = ++req; await ask(worker, { type: 'step', count, activeViewer: 'look', reqId }, 'stepped', reqId); };
const getState = worker => ask(worker, { type: 'getState' }, 'state');

async function check(entry, engine) {
  const { opts, attrs, start, spec, want } = entry;
  const agents = opts.agents;
  const model = structuredClone(entry.model);
  model.properties.name = `sm ${++req}`;
  // Without an Output Mapping, loading a board runs one step to colour it.
  model.mappings = [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }];
  if (!agents) model.graphNodes.push({ id: 'look_root', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'outputMapping', config: { mappingId: 'look' } } });
  Object.assign(model.properties, agents ? {} : { engine, useWasm: engine === 'wasm', useWebGPU: engine === 'webgpu' });
  if (agents) model.centerBased.agentTarget = engine;
  const worker = await load(model, agents, engine);
  const errors = [];
  // A division is skipped, with this notice, when one daughter would get more bonds than fit.
  // Which bonds go to which one hangs on the last digits of the positions, so it cannot be
  // foretold for the card's shorter numbers.
  let skipped = false;
  const listen = e => { if (e.data.type === 'error') errors.push(e.data.message); if (e.data.type === 'agentOverflow' && /^There is room for/.test(e.data.message)) skipped = true; };
  worker.addEventListener('message', listen);
  try {
    const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties;
    const n0 = start[0].length;
    if (agents) {
      worker.postMessage({ type: 'seedAgents', activeViewer: 'look', agents: Array.from({ length: n0 }, (_, i) => ({ x: 4 + (i % 5) * 1.1, y: 4 + Math.floor(i / 5) * 1.1, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 })) });
      for (let i = 0; i < n0; i++) worker.postMessage({ type: 'formBond', a: i, b: (i + 1) % n0, activeViewer: 'look' });
    }
    const base = await getState(worker);
    if (agents && base.agents.highWater !== n0) return `${base.agents.highWater} agents at the start, want ${n0}`;
    const put = async () => {
      const values = Object.fromEntries(attrs.map(([id, type], k) => [id, { type, buffer: TYPES[type].from(start[k]).buffer }]));
      const reqId = ++req;
      const message = { type: 'loadState', reqId, width: W, height: H, modelAttrs: base.modelAttrs, colors: base.colors.slice(0), activeViewer: 'look', attributes: agents ? {} : values };
      if (agents) {
        message.agents = structuredClone(base.agents);
        attrs.forEach(([id], k) => { const a = message.agents.attrs[id]; a.buffer = STORED[a.kind].from(start[k]).buffer; });
      }
      await ask(worker, message, 'stateLoaded', reqId);
    };
    const getValues = async () => {
      const s = await getState(worker);
      if (!agents) return { values: Object.fromEntries(attrs.map(([id, type]) => [id, Array.from(new TYPES[type](s.attributes[id].buffer))])) };
      const a = s.agents, f = k => new Float64Array(a[k]);
      return {
        values: Object.fromEntries(attrs.map(([id]) => [id, Array.from(new STORED[a.attrs[id].kind](a.attrs[id].buffer))])),
        x: f('x'), y: f('y'), z: a.z ? f('z') : null, count: new Int32Array(a.bondCount), partner: new Int32Array(a.bondPartner), stride: a.maxBonds,
      };
    };
    const hood = model.neighborhoods[0], coords = hood?.coords3d ?? hood?.coords.map(c => [...c, 0]); // row, column, layer
    const worldOf = s => {
      if (!agents) return { together: true, nbr: i => { const l = Math.floor(i / (W * H)), r = Math.floor((i % (W * H)) / W), c = i % W; return coords.map(([dr, dc, dl]) => ((l + dl + D) % D) * W * H + ((r + dr + H) % H) * W + ((c + dc + W) % W)); } };
      const gap = (p, q, size) => { const d = Math.abs(p - q); return Math.min(d, size - d); };
      const ids = Array.from(s.x.keys());
      return {
        near: (i, radius = RADIUS) => ids.filter(j => j !== i && Math.hypot(gap(s.x[i], s.x[j], W), gap(s.y[i], s.y[j], H), D > 1 ? gap(s.z[i], s.z[j], D) : 0) <= radius),
        bonded: i => Array.from({ length: s.count[i] }, (_, k) => s.partner[i * s.stride + k]),
      };
    };
    const compareAll = (got, want, when) => {
      for (const [id] of attrs) {
        if (got[id].length !== want[id].length) return `${when}: ${got[id].length} entities, want ${want[id].length}`;
        for (let i = 0; i < want[id].length; i++) if (got[id][i] !== want[id][i]) return `${when}, entity ${i}, ${id} = ${got[id][i]}, want ${want[id][i]}`;
      }
      return null;
    };
    await put();
    let state = await getValues(), compared = 0, births = 0, unsettled = '';
    const wrongStart = compareAll(state.values, Object.fromEntries(attrs.map(([id], k) => [id, start[k]])), 'start');
    if (wrongStart) return wrongStart;
    if (want) {
      await step(worker, 1);
      const bad = compareAll((await getValues()).values, Object.fromEntries(attrs.map(([id], k) => [id, want[k]])), 'after one generation');
      const { engine: ran } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
      if ((agents ? ran.agentEngineActive : ran.grid) !== engine) return `the engine became ${JSON.stringify(ran)}`;
      return bad ?? (errors.length ? `engine said: ${JSON.stringify(errors)}` : { compared: 1, births: 0, batch: false, unsettled: '' });
    }
    const generations = Math.min(16, entry.trail.length);
    for (let g = 0; g < generations; g++) {
      const before = state.values, n = before[attrs[0][0]].length;
      if (n > 450) break; // near the model's limit of agents
      const expected = opts.sync ? structuredClone(before) : before;
      // The card runs all agents at once. An asynchronous rule sees its OWN writes at once,
      // but whether it sees one that ANOTHER agent makes in the same generation is undefined;
      // mostly it does not. (The other engines go one by one.) So: expect the values from the
      // start of the generation, and note every value of another that was read AND changed.
      const world = worldOf(state);
      const racing = engine === 'webgpu' && agents && !opts.sync;
      const seen = new Set(), changed = new Set();
      let read = before, write = expected;
      if (racing) {
        const start = structuredClone(before);
        const spied = (values, traps) => Object.fromEntries(Object.entries(values).map(([id, v]) => [id, new Proxy(v, traps(id))]));
        world.others = spied(start, id => ({ get: (v, k) => { seen.add(`${id}:${String(k)}`); return v[k]; } }));
        read = write = spied(before, id => ({ set: (v, k, x) => { if (v[k] !== x) changed.add(`${id}:${k}`); v[k] = x; return true; } }));
      }
      const out = interpret(spec, read, write, n, world);
      const daughters = [];
      for (const i of out.divided) {
        daughters.push([i, 0], [expected[attrs[0][0]].length, 1]);
        for (const [id] of attrs) expected[id].push(expected[id][i]);
        births++;
      }
      await step(worker, 1);
      state = await getValues();
      // The Division Event comes after the step, when the agents have moved and divided.
      if (spec.born) { const after = worldOf(state); for (const [i, daughter] of daughters) born(spec, expected, i, daughter, after); }
      const bad = compareAll(state.values, expected, `generation ${g}`);
      if (bad && racing && [...seen].some(x => changed.has(x))) { unsettled = bad; break; }
      if (bad && skipped && engine === 'webgpu') { unsettled = `${bad} (a division was skipped)`; break; }
      if (bad) return bad;
      compared++;
    }
    // One batch, where the answer cannot depend on how agents moved.
    let batch = false;
    if (!unsettled && !/"near"|"divide"/.test(JSON.stringify(spec))) {
      await put();
      await step(worker, compared);
      const bad = compareAll((await getValues()).values, state.values, `a batch of ${compared}`);
      if (bad) return bad;
      batch = true;
    }
    const { engine: ran } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
    if ((agents ? ran.agentEngineActive : ran.grid) !== engine) return `the engine became ${JSON.stringify(ran)}`;
    if (ran.fallbackEvents.length || errors.length) return `engine said: ${JSON.stringify([ran.fallbackEvents, errors])}`;
    return { compared, births, batch, unsettled };
  } finally { worker.removeEventListener('message', listen); }
}

export function run(url, files, keep = () => true, engine = 'webgpu') {
  const began = performance.now();
  const out = window.__sm = { done: false, seconds: 0, passed: {}, generations: 0, births: 0, batches: 0, unsettled: [], failed: [] };
  (async () => {
    for (const file of files) {
      for (const entry of await (await fetch(`${url}/${file}`)).json()) {
        // WebGPU has no asynchronous cells.
        if ((!entry.opts.agents && !entry.opts.sync) || (engine === 'webgpu' && entry.spec?.cpuOnly) || !keep(entry)) continue;
        const kind = `${entry.opts.agents ? 'agents' : 'cells'} ${entry.opts.sync ? 'sync' : 'async'} ${entry.opts.d3 ? '3D' : '2D'}`;
        let r;
        try { r = await check(entry, engine); } catch (e) { r = `threw: ${e?.message ?? e}`; }
        if (typeof r === 'string') out.failed.push(`${entry.label} — ${r}`);
        out.seconds = Math.round((performance.now() - began) / 1000);
        if (typeof r !== 'string') { out.passed[kind] = (out.passed[kind] ?? 0) + 1; out.generations += r.compared; out.births += r.births; out.batches += r.batch ? 1 : 0; if (r.unsettled) out.unsettled.push(`${entry.label} — ${r.unsettled} (after ${r.compared} equal)`); }
      }
    }
    out.done = true;
  })().catch(e => { out.failed.push(String(e)); out.done = true; });
}
