// WHAT THE SIMULATION WORKER TELLS A STATE DIAGRAM IN LIVE, and the two things that reach
// states from outside a rule. The worker itself runs here, in Node, on JS and WebAssembly,
// and every answer is compared with one that this file works out from the saved board.
//
//   A - counts: agents with tags of tags, through births and deaths (Organism); cells with
//       and without a tag that belongs to a state, 2D and 3D (Kelp War as a machine).
//   B - a breakpoint on a state stops right after the generation in which the traced one
//       comes to it: the same run without a breakpoint says which one that is. A group too.
//   C - the brushes: an attribute goes only to those that have it.
//   D - an EMPTY graph: the other tier runs as if the model had never had this one.
//   Z - NEGATIVE CONTROLS, always run: the source broken in memory must fail its section.
//
// The graphics card counts by a shader of its own: `countStatesOnGpu` is not reached here.
//
// Run from the repo root:  node scripts/verify-live-diagram.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { kelpWarMachine } from './kelp-war-machine.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-live-'));
const ENTRY = `
import './src/simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileAgentGraphWasmForModel, isAgentGraphWasmSupported, buildAgentLayoutExtras } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { compileAgentGraphWebGPUForModel } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { agentUsesDivisionSibling, agentUsesDivisionRequests } from './src/modeler/vpl/compiler/divisionUse.ts';
export { subAttrInfo } from './src/modeler/vpl/compiler/subAttribute.ts';
export { traceCodesFromCompile } from './src/simulator/engine/traceProtocol.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
`;
/** The worker expects to be alone in its thread. */
const BANNER = { js: `
globalThis.workerSays = [];
globalThis.self = { postMessage: m => globalThis.workerSays.push(m) };
globalThis.tellWorker = data => globalThis.self.onmessage({ data });
` };
let bundles = 0;
/** The shipped modules, with one source edit in memory. */
async function load(edit) {
  const outfile = join(dir, `bundle${bundles++}.mjs`);
  let applied = !edit;
  await build({
    banner: BANNER, stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT, define: { 'import.meta.env': '{}' },
    plugins: !edit ? [] : [{
      name: 'mutate',
      setup(b) {
        b.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          if (!path.replace(/\\/g, '/').endsWith(edit.file)) return undefined;
          const src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
          if (!src.includes(edit.from)) throw new Error(`mutation anchor is gone: ${edit.from}`);
          applied = true;
          return { contents: src.split(edit.from).join(edit.to), loader: 'ts' };
        });
      },
    }],
  });
  if (!applied) throw new Error('the mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// ---------------------------------------------------------------------------
// The worker, started as the app starts it
// ---------------------------------------------------------------------------
const pause = ms => new Promise(done => setTimeout(done, ms));
const heard = type => globalThis.workerSays.findLast(m => m.type === type);
async function until(what, ready) {
  for (let t = 0; t < 400; t++) { const r = ready(); if (r) return r; await pause(5); }
  throw new Error(`${what}: ${JSON.stringify(globalThis.workerSays.filter(m => m.message).map(m => m.message).slice(-3))}`);
}
const tell = message => globalThis.tellWorker(message);
let asked = 100;

async function start(M, model, wasm) {
  const p = model.properties, cells = model.topologyMode?.gridCells !== false, agents = !!model.topologyMode?.agents, D = p.dimension === '3d' ? p.gridDepth : 1;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model, { trace: false });
  const cw = cells ? M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model)) : {};
  const a = agents ? M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, js.stopMessages.length) : null;
  // An empty Agents graph has nothing to compile: its physics run on JS (engines-and-targets.md).
  const agentsWasm = wasm && agents && M.isAgentGraphWasmSupported(model);
  const w = agentsWasm ? M.compileAgentGraphWasmForModel(model) : null, extras = agents ? M.buildAgentLayoutExtras(model) : null;
  const wrong = (cells && (js.error || cw.error)) || a?.error || w?.error;
  if (wrong) throw new Error(wrong);
  const sent = list => list.map(x => ({ ...x, diagram: undefined, parentValues: x.parentGroups?.length ? M.subAttrInfo(x, { attributes: list }).parentValues : x.parentValues }));
  await pause(10); // a module of the model before may still be on its way
  globalThis.workerSays.length = 0;
  tell({
    type: 'init', width: p.gridWidth, height: p.gridHeight, depth: D, attributes: sent(model.attributes), agentAttributes: sent(model.agentAttributes ?? []), bondAttributes: model.bondAttributes ?? [], neighborhoods: model.neighborhoods,
    boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme, stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, gridPeriodicCodes: js.gridPeriodicCodes,
    inputColorCodes: [], outputMappingCodes: js.outputMappingCodes ?? [], stopMessages: [...(js.stopMessages ?? []), ...(a?.stopMessages ?? [])], activeViewer: '', interactionTables: [], indicators: [],
    wasmStepBytes: cw.bytes, wasmMinPages: cw.minMemoryPages, wasmExports: cw.exports, viewerIds: cw.viewerIds ?? {}, useWasm: wasm, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false,
    agents, gridCells: cells, centerBased: model.centerBased,
    ...(agents ? {
      agentBehaviourCode: a.behaviourCode, agentInitCode: a.initCode, agentPeriodicCodes: a.periodicCodes, agentDivisionCode: a.divisionCode, agentOutputMappingCodes: [], agentInputMappingCodes: [], agentFieldGates: extras.fieldGates, agentBondReqSlots: extras.bondReqSlots ?? 1,
      agentDividePartitions: a.dividePartitions, agentUsesDivisionSibling: M.agentUsesDivisionSibling(model), agentUsesDivisionRequests: M.agentUsesDivisionRequests(model),
      agentTarget: agentsWasm ? 'wasm' : 'js', agentLayoutExtras: extras,
      ...(w ? { agentWasmBytes: w.bytes, agentWasmViewerGuardIds: w.viewerGuardIds, agentWasmLayoutSig: { maxHashBins: w.layout.maxHashBins, totalBytes: w.layout.totalBytes, scratchBytes: w.layout.scratchBytes } } : {}),
    } : {}),
  });
  const engine = wasm ? 'wasm' : 'js';
  await until(`the worker runs on ${engine}`, () => { tell({ type: 'getDiagnostics' }); const e = heard('diagnostics')?.engine; return e && (!cells || e.grid === engine) && (!agents || e.agentEngineActive === (agentsWasm ? 'wasm' : 'js')); });
  tell({ type: 'setRngSeed', seed: 7 });
  tell({ type: 'reset', activeViewer: '' });
}
let generation = 0;
/** `reqId`: a batch asked for by name runs through; without one, as Play does it, it heeds
 *  breakpoints. A long batch gives way now and then, and answers later. */
async function run(count, reqId) {
  const before = heard('stepped');
  tell({ type: 'step', count, activeViewer: '', reqId });
  const { generation: g } = await until('stepped', () => { const m = heard('stepped'); return m !== before && m; });
  await pause(0); // what is said after it
  return generation = g;
}
const step = count => run(count, asked++), play = count => run(count);

/** The board as it would be saved, by entity: { n, alive, of(attribute) }. */
function board(model) {
  tell({ type: 'getState' });
  const s = heard('state'), TYPES = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array };
  const read = (list, from) => id => { const { type } = list.find(a => a.id === id), b = from[id].buffer ?? from[id]; return new TYPES[type](b.buffer ?? b); };
  return { cells: read(model.attributes, s.attributes), agents: s.agents && { n: s.agents.highWater, alive: new Uint8Array(s.agents.alive.buffer ?? s.agents.alive), of: read(model.agentAttributes, s.agents.attrs), x: s.agents.x } };
}
/** Does entity i have the attribute, by the model file: every parent holds a value of its list
 *  or a state inside one of its groups. */
function has(list, of, id, i) {
  const a = list.find(x => x.id === id), parent = list.find(x => x.id === a.parentAttributeId);
  if (!parent) return true;
  const inside = k => { for (let g = parent.diagram?.states[k]?.groupId; g; g = parent.diagram.groups.find(x => x.id === g).groupId) if (a.parentGroups?.includes(g)) return true; return false; };
  const v = of(parent.id)[i];
  return ((a.parentValues ?? []).includes(String(v)) || inside(v)) && has(list, of, parent.id, i);
}

// ---------------------------------------------------------------------------
const organism = () => JSON.parse(readFileSync(join(ROOT, 'public/models/Organism.gcaproj'), 'utf8'));
const idOf = (list, name) => list.find(a => a.name === name).id;
/** Kelp War, small, with a tag that only Red and Blue have. */
async function kelp(D) {
  const m = structuredClone(await kelpWarMachine());
  delete m.simulationState;
  Object.assign(m.properties, { gridWidth: 40, gridHeight: 30, gridDepth: D, dimension: D > 1 ? '3d' : '2d' });
  const state = m.attributes.find(a => a.name === 'State');
  m.attributes.push({ id: 'mood', name: 'Mood', type: 'tag', description: '', isModelAttribute: false, defaultValue: '1', tagOptions: ['Calm', 'Wild'], parentAttributeId: state.id, parentValues: ['Red', 'Blue'].map(x => String(state.tagOptions.indexOf(x))) });
  return { m, state: state.id };
}
/** Something on the board: the shipped start is a drawing for another size. */
function scatter(m, state, D) {
  const N = 40 * 30 * D, at = i => (i * 7919 + (i >> 5) * 31) % 5;
  tell({ type: 'loadState', reqId: asked++, width: 40, height: 30, depth: D, modelAttrs: {}, colors: new Uint8ClampedArray(N * 4).buffer, activeViewer: '',
    attributes: { [state]: { type: 'tag', buffer: Int32Array.from({ length: N }, (_, i) => at(i)).buffer }, mood: { type: 'tag', buffer: Int32Array.from({ length: N }, (_, i) => i % 2).buffer } } });
}

async function suite(M, sections, report = () => {}) {
  const failed = [];
  let passed = 0;
  const check = (name, ok, detail = '') => {
    if (ok) { passed++; report(`  ok  ${name}`); } else { failed.push(name); report(`FAIL  ${name}${detail && ` — ${detail}`}`); }
  };
  const countsOf = async id => {
    globalThis.workerSays.length = 0;
    tell({ type: 'setStateCounts', attributeId: id });
    const c = await until('counts', () => heard('stateCounts'));
    tell({ type: 'setStateCounts', attributeId: null });
    return { ...c, right: c.generation === generation && c.attributeId === id };
  };
  const recount = (list, e, id) => {
    const values = e.of(id), counts = list.find(a => a.id === id).tagOptions.map(() => 0);
    let none = 0;
    for (let i = 0; i < e.n; i++) { if (e.alive && !e.alive[i]) continue; if (has(list, e.of, id, i)) counts[values[i]]++; else none++; }
    return { counts, none };
  };

  for (const wasm of [false, true]) {
    const on = wasm ? 'WASM' : 'JS';
    if (sections.includes('A')) {
      const m = M.migrateForHarness(organism()), list = m.agentAttributes, died = [], lost = [];
      await start(M, m, wasm);
      // Long enough for cells that die: their slots stay, their values too.
      for (const g of [1, 700, 1300]) {
        await step(g);
        const now = board(m).agents;
        died.push(now.n - now.alive.subarray(0, now.n).reduce((x, y) => x + y, 0));
        for (const name of ['Life', 'Type', 'Metabolism']) {
          const id = idOf(list, name), c = await countsOf(id), want = recount(list, now, id);
          if (name === 'Type') lost.push(want.none);
          check(`A: Organism on ${on}, ${name} after ${g} more`, c.right && String(c.counts) === String(want.counts) && c.none === want.none, `${c.counts} and ${c.none} without, not ${want.counts} and ${want.none}`);
        }
      }
      check(`A: ...with free slots of dead agents and agents without the tag (${on})`, died.some(n => n > 0) && lost.some(n => n > 0), `${died}; ${lost}`);
      for (const D of [1, 3]) {
        const { m: k, state } = await kelp(D);
        await start(M, k, wasm);
        scatter(k, state, D);
        await step(3);
        const b = { n: 1200 * D, of: board(k).cells };
        for (const id of [state, 'mood']) {
          const c = await countsOf(id), want = recount(k.attributes, b, id);
          check(`A: Kelp War ${D > 1 ? '3D' : '2D'} on ${on}, ${id === state ? 'State' : 'a tag of Red and Blue'}`, c.right && String(c.counts) === String(want.counts) && c.none === want.none && want.counts.filter(n => n > 0).length > 1, `${c.counts} and ${c.none} without, not ${want.counts} and ${want.none}`);
        }
      }
    }

    if (sections.includes('B')) {
      const m = M.migrateForHarness(organism()), type = m.agentAttributes.find(a => a.name === 'Type');
      const quiet = type.tagOptions.indexOf('Quiet'), group = type.diagram.states[quiet].groupId;
      const neuron = type.tagOptions.flatMap((_, k) => (type.diagram.states[k].groupId === group ? [k] : [])), firing = type.tagOptions.indexOf('Firing');
      await start(M, m, wasm);
      const seen = [];
      for (let g = 0; g < 420; g++) { seen.push(board(m).agents); await step(1); }
      const at = (g, i) => (i < seen[g].n && seen[g].alive[i] && has(m.agentAttributes, seen[g].of, type.id, i) ? seen[g].of(type.id)[i] : -1);
      /** The first generation of the undisturbed run, after `from`, in which agent i comes into `options`. */
      const comes = (i, options, from) => { for (let g = from + 1; g < seen.length; g++) if (options.includes(at(g, i)) && !options.includes(at(g - 1, i))) return g; return -1; };
      const js = M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0, { trace: true });
      for (const [what, options] of [['a state', [firing]], ['a group', neuron]]) {
        // One that was something else before; a neuron is made in the generation after the birth.
        const born = i => seen.findIndex(e => i < e.n && e.alive[i]);
        const i = Array.from({ length: 40 }, (_, k) => k).find(k => born(k) >= 0 && comes(k, options, born(k)) > 0), from = born(i), want = comes(i, options, from);
        const watchFrom = async g => {
          await start(M, m, wasm);
          await step(g);
          tell({ type: 'setTrace', target: { kind: 'agent', id: i }, codes: M.traceCodesFromCompile(null, js), breakpoints: [], everyGen: true, states: [{ agents: true, attributeId: type.id, elementId: 'e', options }] });
          await pause(1); // it traces once, on its own
        };
        // A batch of one, as Play sends them for a small model, takes another way through the worker.
        await watchFrom(want - 1);
        await play(1);
        check(`B: a batch of one, ${what} (${on})`, heard('traceBreak')?.entered === type.id);
        await watchFrom(from);
        globalThis.workerSays.length = 0;
        const stopped = await play(419 - from), said = heard('traceBreak');
        check(`B: a breakpoint on ${what} stops right after the generation in which agent ${i} comes to it (${on})`, i !== undefined && stopped === want && said?.gen === want - 1 && said.entered === type.id && said.nodeId === 'e', `at ${stopped}, not ${want}; ${JSON.stringify(said)}`);
        // It is there now: going on, the same breakpoint waits until it comes again.
        const next = comes(i, options, want), end = next < 0 ? 419 : next;
        globalThis.workerSays.length = 0;
        check(`B: ...and then only when it comes again (${on})`, await play(419 - stopped) === end, `at ${generation}, not ${end}`);
        tell({ type: 'clearTrace' });
      }
    }

    if (sections.includes('C')) {
      const m = M.migrateForHarness(organism()), list = m.agentAttributes, id = n => idOf(list, n), type = list.find(a => a.name === 'Type'), life = list.find(a => a.name === 'Life');
      const red = type.tagOptions.indexOf('Red cell'), dying = life.tagOptions.indexOf('Dying');
      await start(M, m, wasm);
      const paint = (ids, sets) => { tell({ type: 'paintAgents', ids, sets, activeViewer: '' }); return board(m).agents.of; };
      paint([0], [{ attrId: id('Oxygen'), value: 5 }]);
      const stem = board(m).agents.of(id('Oxygen'))[0];
      const both = paint([1], [{ attrId: id('Oxygen'), value: 5 }, { attrId: type.id, value: red }]);
      check(`C: a stem cell does not get Oxygen, one that is made a red cell with it does (${on})`, stem === 0 && both(id('Oxygen'))[1] === 5 && both(type.id)[1] === red, `${stem}, ${both(id('Oxygen'))[1]}`);
      paint([2], [{ attrId: life.id, value: dying }]);
      const after = paint([2], [{ attrId: id('Oxygen'), value: 5 }, { attrId: type.id, value: red }]);
      check(`C: a dying cell gets neither (${on})`, after(id('Oxygen'))[2] === 0 && after(type.id)[2] === 0, `${after(id('Oxygen'))[2]}, ${after(type.id)[2]}`);
    }

    if (sections.includes('D')) {
      const alone = M.migrateForHarness(organism()), empty = structuredClone(alone);
      Object.assign(empty, { graphNodes: [], graphEdges: [], topologyMode: { gridCells: true, agents: true } });
      const runs = async (m, look) => { await start(M, m, wasm); await step(150); return look(board(m)); };
      const agents = b => JSON.stringify(alone.agentAttributes.map(a => [...b.agents.of(a.id).subarray(0, b.agents.n)]));
      const want = await runs(alone, agents);
      let got = ''; try { got = await runs(empty, agents); } catch (e) { got = e.message; }
      check(`D: agents beside an empty Cells graph (${on})`, got === want, got.slice(0, 120));
      const { m: k, state } = await kelp(1), withAgents = { ...structuredClone(k), topologyMode: { gridCells: true, agents: true }, centerBased: { ...alone.centerBased, worldWidth: 40, worldHeight: 30 }, agentAttributes: [], agentGraphNodes: [], agentGraphEdges: [] };
      const cells = async m => { await start(M, m, wasm); scatter(m, state, 1); tell({ type: 'setRngSeed', seed: 7 }); await step(40); return String(board(m).cells(state)); };
      const rule = await cells(k);
      try { got = await cells(M.migrateForHarness(withAgents)); } catch (e) { got = e.message; }
      check(`D: cells beside an empty Agents graph (${on})`, got === rule && new Set(rule.split(',')).size > 2, got.slice(0, 120));
    }
  }
  if (sections.includes('D')) {
    // No card here: the shaders are made, in 2D and 3D, and the rule of the other tier is in them.
    for (const dimension of ['2d', '3d']) {
      const m = M.migrateForHarness(organism());
      Object.assign(m, { graphNodes: [], graphEdges: [], topologyMode: { gridCells: true, agents: true } });
      Object.assign(m.properties, { dimension, gridDepth: dimension === '3d' ? 20 : 1 });
      const c = M.compileGraphWebGPU(m.graphNodes, m.graphEdges, m), a = M.compileAgentGraphWebGPUForModel(m);
      check(`D: an empty Cells graph on WebGPU, ${dimension}`, !c.error && c.shaderCode.length > 0 && !a.error, c.error || a.error);
    }
  }
  return { failed, passed };
}

// ---------------------------------------------------------------------------
const WORKER = 'src/simulator/engine/sim.worker.ts', COUNTS = 'src/simulator/engine/stateCounts.ts';
const CONTROLS = [
  { hits: 'A', what: 'counting the slots of dead agents', file: COUNTS, from: 'if (alive && !alive[i]) continue;', to: '' },
  { hits: 'A', what: 'counting those that do not have the tag', file: COUNTS, from: 'there = allowed[k]!.has(owners[k]!.values[i]!)', to: 'there = true' },
  { hits: 'A', what: 'asking only the nearest parent', file: COUNTS, from: 'there && k < owners.length', to: 'there && k < Math.min(1, owners.length) && !alive' },
  { hits: 'B', what: 'a breakpoint also when it was there before', file: WORKER, from: '!before[k] && tracedIsIn(b)', to: 'tracedIsIn(b)' },
  { hits: 'B', what: 'a batch of one that does not look', file: WORKER, from: 'const stopped = runOneGeneration(), entered = traceEnteredSync();', to: 'const stopped = runOneGeneration(), entered = traceEnteredSync() && false;' },
  { hits: 'B', what: 'a batch that goes on', file: WORKER, from: 'if (stoppedByEvent !== null || await traceEntered()) break;', to: 'await traceEntered(); if (stoppedByEvent !== null) break;' },
  { hits: 'C', what: 'a brush that writes everywhere', file: WORKER, from: 'const has = entries.filter(', to: 'const has = entries.slice(); void (' },
  { hits: 'C', what: 'a brush that forgets what it paints itself', file: WORKER, from: 'painted.get(p) ?? store', to: 'store' },
  { hits: 'D', what: 'no step for an empty graph', file: 'src/modeler/vpl/compiler/emptyStep.ts', from: 'if (!there ||', to: 'if (true ||' },
];
let failures = 0;
const all = await suite(await load(), 'ABCD', console.log);
failures += all.failed.length;
for (const c of CONTROLS) {
  let r;
  try { r = await suite(await load(c), c.hits); } catch (e) { r = { failed: [], passed: 0, why: e.message }; }
  const caught = r.failed.length > 0;
  if (!caught) failures++;
  console.log(caught ? `  ok  control: ${c.what} ⇒ ${r.failed.length} checks FAIL` : `FAIL  control: ${c.what} ⇒ not noticed ${r.why ?? ''}`);
}
rmSync(dir, { recursive: true, force: true });
console.log(failures === 0 ? `LIVE DIAGRAM ✓ — ${all.passed} checks, ${CONTROLS.length} controls` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
