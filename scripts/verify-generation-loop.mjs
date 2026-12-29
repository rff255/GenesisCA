// WHAT HAPPENS AROUND A GENERATION, on every engine: the real simulation worker runs small
// models whose right numbers can be counted by hand.
//
// WHY THIS EXISTS: the order inside a generation, and who holds a number at each moment, is
// made by the worker and not by a compiler, and the other harnesses run it without a graphics
// card. On a WebGPU grid the card holds the cells and the indicators while the agents and the
// periodic events run beside it, so there a number can be old, be lost or count twice. Here
// the card is one in memory (gpu-on-cpu.mjs), for the cells and for the agents.
//
// Each case stands for ONE fault that was in the app; the table CASES says which.
// Z -- NEGATIVE CONTROLS, always run: over a source mutated in memory the case named must fail.
//
// Run from the repo root:  node scripts/verify-generation-loop.mjs [--case <text>] [--no-controls]
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { installGpu } from './gpu-on-cpu.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'generation-loop-'));
const ONLY = process.argv.includes('--case') ? process.argv[process.argv.indexOf('--case') + 1] : '';
const SRC = './src/', VPL = `${SRC}modeler/vpl/compiler/`;
const ENTRY = `import '${SRC}simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from '${VPL}compile.ts';
export { compileGraphWasm } from '${VPL}wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from '${VPL}wasm/layout.ts';
export { compileGraphWebGPU } from '${VPL}webgpu/compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from '${VPL}agentWasm/compile.ts';
export { compileAgentGraphWebGPUForModel } from '${VPL}agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from '${VPL}agentWebgpu/forcePass.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { resolveAgentFieldGates } from '${SRC}model/agentFieldGating.ts';
export { engineIndicators, ruleUse, agentGraphUsesField } from '${VPL}graphScans.ts';
export { migrateForHarness } from '${SRC}dev/compileHarness.ts';
export { traceCodesFromCompile } from '${SRC}simulator/engine/traceProtocol.ts';`;

let bundles = 0;
/** The app's code with these places changed. Each has a worker of its own. */
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    banner: { js: 'const said = [], self = { postMessage: m => said.push(m) }; export { said, self as worker };' },
    plugins: [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /\.ts$/ }, ({ path }) => {
        const mine = edits.filter(e => path.replace(/\\/g, '/').endsWith(e.file));
        if (mine.length === 0) return undefined;
        let src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
        for (const e of mine) {
          if (!src.includes(e.from)) throw new Error(`mutation anchor is gone: ${e.from}`);
          src = src.split(e.from).join(e.to);
          applied.add(e);
        }
        return { contents: src, loader: 'ts' };
      });
    } }],
  });
  if (applied.size !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// --- a model -------------------------------------------------------------------
/** A graph drawn step by step. `run` hangs a node on the last flow output. */
function graph(prefix) {
  const nodes = [], edges = [];
  const wire = (kind, [from, out], to, into) => edges.push({ id: `${prefix}e${edges.length}`, source: from, sourceHandle: `output_${kind}_${out}`, target: to, targetHandle: `input_${kind}_${into}` });
  const node = (nodeType, config = {}, inputs = {}) => {
    const id = `${prefix}${nodes.length}`, set = {};
    nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config: Object.assign(set, config) } });
    for (const [port, x] of Object.entries(inputs)) if (Array.isArray(x)) wire('value', x, id, port); else set[`_port_${port}`] = String(x);
    return id;
  };
  const run = (at, nodeType, config, inputs) => { const id = node(nodeType, config, inputs); wire('flow', at, id, 'do'); at.splice(0, 2, id, 'next'); return id; };
  return { nodes, edges, node, run,
    root: (type, config = {}) => [node(type, config), 'do'],
    get: (id, more = {}) => [node('getIndicator', { indicatorId: id, ...more }), 'value'],
    own: id => [node('getCellAttribute', { attributeId: id }), 'value'],
    now: () => [node('getGeneration'), 'value'],
    math: (expression, a, b) => [node('expression', { expression, visibleCount: 2 }, { a, ...(b && { b }) }), 'result'] };
}
const attribute = (id, type, more = {}) => ({ id, name: id, type, description: '', isModelAttribute: false, defaultValue: '0', ...more });
/** An indicator that rules write, and one that is counted from the cells or agents. */
const written = (id, accumulationMode, more = {}) => ({ id, name: id, kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode, watched: true, ...more });
const counted = (id, linkedAttributeId, linkedAggregation, more = {}) => ({ id, name: id, kind: 'linked', dataType: 'integer', defaultValue: '0', linkedAttributeId, linkedAggregation, accumulationMode: 'accumulated', watched: true, ...more });

const W = 4, H = 3, D = 2;
/** `cells(g)` and `agents(g)` draw the rules; two agents stand still from the start, each at
 *  the x and z of its place. The picture is made by an Output Mapping, unless `stepPaints`. */
function modelOf({ cells, agents, stepPaints = false, attributes = [attribute('n', 'integer')], agentAttributes = [attribute('mark', 'integer')], variables = [], indicators = [], async: serial = false, d3 = false, places = [[1, 0], [3, 0]] }) {
  const g = graph('c'), a = graph('a');
  cells?.(g);
  if (cells && !stepPaints) g.run(g.root('outputMapping', { mappingId: 'look' }), 'setCellLooks', { mappingId: 'look', setBackground: true }, { r: g.math('a * 10 + 3', g.now()) });
  if (agents) {
    const init = a.root('agentInit');
    for (const [x, z] of places) { const made = a.run(init, 'createAgent', {}, { x, y: 1, z, radius: 0.5 }); a.run(init, 'addAgentToWorld', {}, { handle: [made, 'handle'] }); }
    agents(a);
  }
  return {
    schemaVersion: 2,
    properties: { name: 'a generation', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: serial ? 'asynchronous' : 'synchronous', asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: d3 ? D : 1, dimension: d3 ? '3d' : '2d', tags: [] },
    topologyMode: { gridCells: !!cells, agents: !!agents },
    ...(agents && { centerBased: { enabled: true, maxAgents: 8, maxBonds: 0, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 1, interactionRange: 1, agentUpdateMode: 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'off', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: true, populationDeath: false } } }),
    attributes: cells ? attributes : [], agentAttributes: agents ? agentAttributes : [], bondAttributes: [], neighborhoods: [],
    mappings: [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }, { id: 'brush', name: 'brush', description: '', isAttributeToColor: false }], agentMappings: [{ id: 'brush', name: 'brush', description: '', isAttributeToColor: false }], indicators, variables, agentVariables: variables, sprites: [],
    graphNodes: g.nodes, graphEdges: g.edges, agentGraphNodes: a.nodes, agentGraphEdges: a.edges, overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}

// --- the worker, started as the app starts it ------------------------------------
const pause = ms => new Promise(done => setTimeout(done, ms));
const VIEW = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array };
const KIND = { int32: Int32Array, float64: Float64Array, uint8: Uint8Array };
const attrsOf = ({ attrs, highWater }) => Object.fromEntries(Object.entries(attrs).map(([id, a]) => [id, [...new KIND[a.kind](a.buffer)].slice(0, highWater)]));
/** What the app compiles and sends for `model`, for these engines. */
function compiled(M, model, on) {
  const p = model.properties, { gridCells, agents } = model.topologyMode;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  // Only for its own engine, as the app does: a compiler may leave marks on the nodes that another one then misses.
  const wasm = gridCells && on.cells === 'wasm' && M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model));
  const card = gridCells && on.cells === 'webgpu' && M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  const aJs = agents && M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, js.stopMessages.length);
  const aWasm = agents && on.agents === 'wasm' && M.compileAgentGraphWasmForModel(model), aCard = agents && on.agents === 'webgpu' && M.compileAgentGraphWebGPUForModel(model);
  const wrong = (gridCells && js.error) || [wasm, card, aJs, aWasm, aCard].map(x => x && x.error).find(Boolean);
  if (wrong) throw new Error(wrong);
  return {
    width: W, height: H, depth: p.gridDepth, attributes: model.attributes, agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme,
    stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, gridPeriodicCodes: js.gridPeriodicCodes, inputColorCodes: js.inputColorCodes, outputMappingCodes: js.outputMappingCodes, stopMessages: [...js.stopMessages, ...(aJs.stopMessages ?? [])],
    activeViewer: 'look', interactionTables: [], indicators: M.engineIndicators(model), ruleUse: M.ruleUse(model), viewerIds: M.buildViewerIds(model),
    wasmStepBytes: wasm.bytes, wasmMinPages: wasm.minMemoryPages, wasmExports: wasm.exports, useWasm: on.cells === 'wasm', useWebGPU: on.cells === 'webgpu',
    ...(card && { webgpuShaderCode: card.shaderCode, webgpuEntryPoints: card.entryPoints, webgpuLayout: card.layout }),
    webgpuStopCheckInterval: 1, hasGlyphs: false, agents, gridCells, centerBased: model.centerBased,
    ...(agents && {
      agentBehaviourCode: aJs.behaviourCode, agentInitCode: aJs.initCode, agentPeriodicCodes: aJs.periodicCodes, agentOutputMappingCodes: [], agentInputMappingCodes: aJs.inputMappingCodes ?? [], agentColorViewer: '',
      agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: aJs.dividePartitions, agentUsesField: M.agentGraphUsesField(model), agentUsesDensity: false, agentResidencyClean: true, agentTarget: on.agents,
    }),
    ...(aWasm && { agentWasmBytes: aWasm.bytes, agentWasmViewerGuardIds: aWasm.viewerGuardIds, agentLayoutExtras: { ...M.buildAgentLayoutExtras(model), scratchBytes: aWasm.layout.scratchBytes, syncAttrs: false },
      agentWasmLayoutSig: { maxHashBins: aWasm.layout.maxHashBins, totalBytes: aWasm.layout.totalBytes, scratchBytes: aWasm.layout.scratchBytes } }),
    ...(aCard && { agentWebgpuBehaviourShader: aCard.shaderCode, agentWebgpuForceShader: M.emitAgentForcePassWGSL(aCard.layout, aCard.usesForceScatter), agentWebgpuMaxAgents: aCard.layout.maxAgents, agentWebgpuMaxHashBins: aCard.layout.maxHashBins, agentWebgpuLayout: aCard.layout,
      agentWebgpuUsesI32Write: aCard.usesI32Write, agentWebgpuUsage: aCard, agentWebgpuOmShaders: [] }),
  };
}

let requests = 0;
/** A running model. `ready` false: the engines may still be on their way. */
async function start(M, spec, on, { ready = true } = {}) {
  const { said, worker } = M, model = M.migrateForHarness(modelOf(spec));
  const tell = data => worker.onmessage({ data }), last = (type, reqId) => said.findLast(m => m.type === type && (reqId === undefined || m.reqId === reqId));
  const answer = async (message, type = 'stepped') => {
    const reqId = ++requests;
    tell({ ...message, reqId });
    for (let t = 0; !last(type, reqId); t++) { if (t > 400) throw new Error(`no answer to "${message.type}": ${said.map(m => m.message ?? m.type).slice(-4)}`); await pause(2); }
    const wrong = said.find(m => m.type === 'error' || /falling back/.test(m.message ?? ''));
    if (wrong) throw new Error(wrong.message);
    return last(type, reqId);
  };
  await pause(10); // what the model before had on its way
  said.length = 0;
  tell({ type: 'init', ...compiled(M, model, on) });
  const engines = () => { tell({ type: 'getDiagnostics' }); return last('diagnostics').engine; };
  const { gridCells, agents } = model.topologyMode;
  for (let t = 0; ready; t++) {
    const e = engines();
    if ((!gridCells || e.grid === on.cells) && (!agents || e.agents === on.agents) && (on.cells !== 'webgpu' || !gridCells || last('useWebGPUStatus')) && (on.agents !== 'webgpu' || !agents || last('agentRuntimeReady'))) break;
    if (t > 300) throw new Error(`the worker runs ${JSON.stringify(e)}: ${said.map(m => m.message ?? '').join(' ')}`);
    await pause(5);
  }
  // Until its module is there, a WASM grid runs on JS and nothing but this answer says so.
  for (let t = 0; ready && gridCells && on.cells === 'wasm' && !last('useWasmStatus')?.ready; t++) {
    if (t > 300) throw new Error('no WASM step');
    if (t) await pause(2);
    tell({ type: 'setUseWasm', enabled: true });
  }
  const it = {
    M, model, on, tell, said, last, answer,
    // Reset makes the agents' engine anew. Until it is there they run on JS, and the case would say nothing about it.
    reset: async () => {
      const answered = await answer({ type: 'reset', activeViewer: 'look' });
      for (let t = 0; agents && engines().agentEngineActive !== on.agents; t++) { if (t > 300) throw new Error('the engine of the agents did not come back'); await pause(2); }
      return answered;
    },
    step: (count = 1) => answer({ type: 'step', count, activeViewer: 'look' }),
    state: async () => {
      said.splice(0, Infinity, ...said.filter(m => m.type !== 'state'));
      tell({ type: 'getState' });
      for (let t = 0; !last('state'); t++) { if (t > 400) throw new Error('no state'); await pause(2); }
      const s = last('state'), colors = new Uint8ClampedArray(s.colors);
      return { generation: s.generation, red: colors[0],
        ...Object.fromEntries(Object.entries(s.attributes ?? {}).map(([id, a]) => [id, [...new VIEW[a.type](a.buffer)]])),
        ...(s.agents && { mark: attrsOf(s.agents).mark, agents: attrsOf(s.agents) }) };
    },
  };
  return it;
}
const same = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? '' : `${what} = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const first = (...bad) => bad.find(Boolean) ?? '';
const on = (...list) => list.map(x => { const [cells, agents] = x.split('+'); return { cells, agents }; });
const CELLS = on('js', 'wasm', 'webgpu'), BOTH = on('js+js', 'wasm+wasm', 'webgpu+js', 'webgpu+wasm', 'webgpu+webgpu');
const AGENTS = on('+js', '+wasm', '+webgpu');
const all = v => Array(W * H).fill(v);

/** name: the engines, and `run`, which answers with the first thing that is wrong. `edits`:
 *  what is changed in the app so that the case can be reached without a screen. */
const CASES = {
  // The visit order of an asynchronous model was handed to rules that do not take it.
  'an asynchronous model reads the generation outside its step': {
    engines: on('js', 'wasm'),
    run: async (M, e) => {
      const it = await start(M, { async: true, cells: g => {
        g.run(g.root('step'), 'setAttribute', { attributeId: 'n' }, { value: g.math('a + 1', g.own('n')) });
        g.run(g.root('initEvent'), 'setAttribute', { attributeId: 'n' }, { value: g.math('a + 10', g.now()) });
        g.run(g.root('gridInit'), 'setCellAtPosition', { attributeId: 'n' }, { x: 1, y: 0, value: g.math('a + 20', g.now()) });
      } }, e);
      await it.reset();
      const s = await it.state();
      await it.step(2);
      return first(same('the start', s.n.slice(0, 3), [10, 20, 10]), same('red', s.red, 3), same('red after 2', (await it.state()).red, 23));
    },
  },
  // Cells on the card kept their own copy of an indicator, and the agents another.
  'cells and agents write one indicator': {
    engines: BOTH,
    run: async (M, e) => {
      const it = await start(M, { indicators: [written('S', 'accumulated')],
        cells: g => { const at = g.root('step'); g.run(at, 'setAttribute', { attributeId: 'n' }, { value: g.get('S') }); g.run(at, 'updateIndicator', { indicatorId: 'S', operation: 'increment' }, { value: 1 }); },
        agents: g => { const at = g.root('behaviourStep'); g.run(at, 'setAttribute', { attributeId: 'mark' }, { value: g.get('S') }); g.run(at, 'updateIndicator', { indicatorId: 'S', operation: 'increment' }, { value: 100 }); } }, e);
      await it.reset();
      const { indicators } = await it.step(3), s = await it.state();
      // A generation adds 200, then 12.
      return first(same('S', indicators.S, 636), same('what the first agent read', s.mark[0], 424), same('all cells read the agents', s.n.every(v => v >= 624), true));
    },
  },
  // The same number, written where no generation runs: by the Init Event and by the brushes.
  'the start and the brushes write an indicator': {
    engines: [...CELLS, ...on('webgpu+js')],
    run: async (M, e) => {
      const more = (g, at, value) => g.run(at, 'updateIndicator', { indicatorId: 'S', operation: 'increment' }, { value });
      const it = await start(M, { indicators: [written('S', 'accumulated')],
        cells: g => { more(g, g.root('step'), 1); more(g, g.root('initEvent'), 10); more(g, g.root('inputColor', { mappingId: 'brush' }), 1000); },
        ...(e.agents && { agents: g => { g.root('behaviourStep'); more(g, g.root('agentInputMapping', { mappingId: 'brush' }), 5000); } }) }, e);
      await it.reset();
      await it.step();
      it.said.length = 0;
      it.tell({ type: 'paint', activeViewer: 'look', mappingId: 'brush', values: [0, 0, 0], cells: [{ row: 1, col: 1 }] });
      while (!it.last('stepped')) await pause(2);
      if (e.agents) it.tell({ type: 'paintAgentsColor', activeViewer: 'look', mappingId: 'brush', values: [0, 0, 0], ids: [0] });
      return same('S', (await it.step()).indicators.S, 1144 + (e.agents ? 5000 : 0));
    },
  },
  'an indicator summed over the generations': {
    engines: CELLS,
    run: async (M, e) => {
      const attributes = [attribute('n', 'integer'), attribute('f', 'float'), attribute('k', 'tag', { tagOptions: ['a', 'b'] })];
      const it = await start(M, { attributes, indicators: [counted('sum', 'n', 'total'), counted('part', 'f', 'total'), counted('kinds', 'k', 'frequency', { tagOptions: ['a', 'b'] })], cells: g => {
        const at = g.root('step');
        for (const [attributeId, value] of [['n', g.math('a + 1', g.now())], ['f', g.math('(a + 1) / 2', g.now())], ['k', g.math('a % 2', g.now())]]) g.run(at, 'setAttribute', { attributeId }, { value });
      } }, e);
      await it.reset();
      const want = [[1, 12, 6, { a: 12, b: 0 }], [4, 120, 60, { a: 24, b: 24 }], [5, 180, 90, { a: 36, b: 24 }]];
      let bad = '';
      for (const [count, [upTo, sum, part, kinds]] of [1, 3, 1].map((c, i) => [c, want[i]])) { const { indicators } = await it.step(count); bad ||= first(same(`sum after ${upTo}`, indicators.sum, sum), same(`part after ${upTo}`, indicators.part, part), same(`kinds after ${upTo}`, indicators.kinds, kinds)); }
      it.said.length = 0;
      it.tell({ type: 'colorPass', activeViewer: 'look' });
      while (!it.last('stepped')) await pause(2);
      return bad || same('sum after the picture was drawn again', it.last('stepped').indicators.sum, 180);
    },
  },
  'an indicator that agents write starts again each generation': {
    engines: [...BOTH, ...on('+js', '+wasm', '+webgpu')],
    run: async (M, e) => {
      const it = await start(M, { indicators: [written('P', 'per-generation', { defaultValue: '2' }), written('Q', 'per-generation'), written('E', 'accumulated')],
        ...(e.cells && { cells: g => { const at = g.root('step'); g.run(at, 'setAttribute', { attributeId: 'n' }, { value: g.get('P') }); g.run(at, 'updateIndicator', { indicatorId: 'Q', operation: 'increment' }, { value: 1 }); } }),
        agents: g => { g.run(g.root('agentPeriodic'), 'setIndicator', { indicatorId: 'E' }, { value: g.get('P') }); const at = g.root('behaviourStep'); g.run(at, 'setAttribute', { attributeId: 'mark' }, { value: g.get('Q') }); g.run(at, 'updateIndicator', { indicatorId: 'P', operation: 'increment' }, { value: 1 }); } }, { cells: 'js', ...e });
      await it.reset();
      const { indicators } = await it.step(3), s = await it.state();
      // What only cells write stays until their next step: the agents see the generation before.
      return first(same('P', indicators.P, 4), same('P as an event saw it', indicators.E, 4), e.cells && same('n', s.n, all(4)), same('Q as the agents saw it', s.mark, e.cells ? [12, 12] : [0, 0]));
    },
  },
  'Reset without an Output Mapping shows generation 0': {
    engines: [...CELLS, { cells: 'js', serial: true }, { cells: 'wasm', serial: true }],
    run: async (M, e) => {
      const it = await start(M, { stepPaints: true, async: e.serial, attributes: [attribute('n', 'integer'), attribute('f', 'float')], indicators: [written('S', 'accumulated')], cells: g => {
        const at = g.root('step');
        g.run(at, 'setAttribute', { attributeId: 'f' }, { value: [g.node('getRandom', { randomType: 'float', min: '0', max: '1' }), 'value'] });
        g.run(at, 'setAttribute', { attributeId: 'n' }, { value: g.math('a + 1', g.own('n')) });
        g.run(at, 'updateIndicator', { indicatorId: 'S', operation: 'increment' }, { value: 1 });
        g.run(at, 'setCellLooks', { mappingId: 'look', setBackground: true }, { r: g.math('a * 2 + 90', g.own('n')) });
        g.run(g.root('initEvent'), 'setAttribute', { attributeId: 'n' }, { value: 5 });
        g.run(g.root('gridPeriodic', { period: 10, phase: 0 }), 'setCellAtPosition', { attributeId: 'n' }, { x: 0, y: 0, value: 50 });
      } }, e);
      const drawn = async times => {
        it.tell({ type: 'setRngSeed', seed: 7 });
        const { generation, indicators } = await it.reset(), s = await it.state();
        for (; times > 0; times--) { it.said.length = 0; it.tell({ type: 'colorPass', activeViewer: 'look' }); while (!it.last('stepped')) await pause(2); }
        await it.step();
        return { generation, indicators, s, t: await it.state() };
      };
      const { generation, indicators, s, t } = await drawn(0), again = await drawn(2);
      return first(same('generation', generation, 0), same('n', s.n, all(5)), same('S', indicators.S, 0), same('red', s.red, e.serial ? 102 : 100),
        same('after one', [t.generation, t.n[0], t.n[1]], [1, 51, 6]), same('S after one', it.last('stepped').indicators.S, 12),
        same('random numbers', new Set(t.f).size > 1, true), same('after one, if the picture was drawn twice more', again.t, t));
    },
  },
  // The stores of the engines cut a decimal, round it, keep it, or ask whether it is 0.
  'what is stored fits its type': {
    engines: [...BOTH],
    run: async (M, e) => {
      const variable = (id, dataType, kind) => ({ id, name: id, dataType, kind, initialValue: '0', ...(kind === 'array' && { length: 3 }) });
      const card = e.agents === 'webgpu'; // agents that write into a Binary attribute of the cells run on the CPU
      const attributes = [attribute('yes', 'bool', { defaultValue: 'false' }), ...['y', 'ys', 'w', 'ws'].map(id => attribute(id, 'float'))];
      const field = card ? [] : ['under', 'most'].map(id => attribute(id, 'bool', { defaultValue: 'false', agentAccess: 'readWrite' }));
      const rule = (g, side, at) => {
        const no = x => g.math('a + b * 0', x, g.now()); // a number that no compiler knows
        g.run(at, 'setAttribute', { attributeId: 'yes' }, { value: no(0.5) });
        for (const [one, list, x] of [['y', 'ys', 0.5], ['w', 'ws', -2.7]]) {
          g.run(at, 'setVariable', { variableId: one }, { value: no(x) });
          g.run(at, 'setArrayElement', { variableId: list }, { index: 1, value: no(x) });
          g.run(at, 'setAttribute', { attributeId: one }, { value: [g.node('getVariable', { variableId: one }), 'value'] });
          g.run(at, 'setAttribute', { attributeId: list }, { value: [g.node('arrayElement', {}, { array: [g.node('getVariable', { variableId: list }), 'value'], position: 1 }), 'value'] });
        }
        g.run(at, 'setIndicator', { indicatorId: `${side}Y` }, { value: no(0.5) });
        g.run(at, 'setIndicator', { indicatorId: `${side}S` }, { value: no(-2.7) });
        g.run(at, 'updateIndicator', { indicatorId: `${side}Sum`, operation: 'increment' }, { value: no(2.7) });
        g.run(at, 'updateIndicator', { indicatorId: `${side}Max`, operation: 'max' }, { value: no(4.7) });
      };
      const it = await start(M, { attributes: [...attributes, ...field], agentAttributes: attributes, variables: [variable('y', 'bool', 'scalar'), variable('ys', 'bool', 'array'), variable('w', 'integer', 'scalar'), variable('ws', 'integer', 'array')],
        indicators: ['c', 'a'].flatMap(s => [written(`${s}Y`, 'accumulated', { dataType: 'bool', defaultValue: 'false' }), written(`${s}S`, 'accumulated'), written(`${s}Sum`, 'accumulated'), written(`${s}Max`, 'accumulated', { defaultValue: '-9' })]),
        cells: g => rule(g, 'c', g.root('step')),
        agents: g => { const at = g.root('behaviourStep'); rule(g, 'a', at); if (!card) for (const [attributeId, op] of [['under', 'set'], ['most', 'max']]) g.run(at, 'affectCellsUnder', { attributeId, op }, { value: 0.5, radius: 0.6 }); } }, e);
      await it.reset();
      const { indicators } = await it.step(), s = await it.state(), want = { yes: 1, y: 1, ys: 1, w: -2, ws: -2 };
      return first(...Object.entries(want).flatMap(([id, x]) => [same(`cells, ${id}`, s[id], all(x)), same(`agents, ${id}`, s.agents[id], [x, x])]),
        !card && same('the cells under an agent', [s.under[5], s.most[5]], [1, 1]),
        same('the indicators', Object.fromEntries(Object.entries(indicators).map(([id, x]) => [id, Number(x)])), { cY: 1, cS: -2, cSum: 24, cMax: 4, aY: 1, aS: -2, aSum: 4, aMax: 4 }));
    },
  },
  // An input for a list takes several wires; the last or first of them was all that arrived.
  'two lists in one input': {
    engines: [...BOTH],
    run: async (M, e) => {
      const list = id => ({ id, name: id, dataType: 'integer', kind: 'array', initialValue: '0', length: 3 }), ids = ['long', 'fifth', 'sum'];
      const attributes = ids.map(id => attribute(id, 'integer'));
      const rule = (g, at, big) => { // big: more digits than an f32 holds, like the place of a neighbour
        for (const [variableId, numbers] of [['one', [big, 2, 3]], ['two', [10, 11, 12]]]) numbers.forEach((x, index) => g.run(at, 'setArrayElement', { variableId }, { index, value: x }));
        const both = (type, inputs = {}) => {
          const id = g.node(type, {}, inputs);
          for (const variableId of ['one', 'two']) g.edges.push({ id: `${id}${variableId}`, source: g.node('getVariable', { variableId }), sourceHandle: 'output_value_value', target: id, targetHandle: 'input_value_array' });
          return id;
        };
        g.run(at, 'setAttribute', { attributeId: 'long' }, { value: [both('arrayLength'), 'length'] });
        g.run(at, 'setAttribute', { attributeId: 'fifth' }, { value: g.math('a + b', [both('arrayElement', { position: 4 }), 'value'], [both('arrayElement', { position: 0 }), 'value']) });
        const each = both('forEachInArray');
        g.edges.push({ id: `${each}do`, source: at[0], sourceHandle: `output_flow_${at[1]}`, target: each, targetHandle: 'input_flow_do' });
        g.run([each, 'body'], 'updateAttribute', { attributeId: 'sum', operation: 'increment' }, { value: [each, 'element'] });
      };
      const it = await start(M, { attributes, agentAttributes: attributes, variables: ['one', 'two'].map(list), indicators: [],
        cells: g => rule(g, g.root('step'), 16777217), agents: g => rule(g, g.root('behaviourStep'), 1) }, e);
      await it.reset();
      await it.step();
      const s = await it.state(), want = big => ({ long: 6, fifth: 11 + big, sum: 38 + big });
      return first(...ids.flatMap(id => [same(`cells, ${id}`, s[id][0], want(16777217)[id]), same(`agents, ${id}`, s.agents[id][0], want(1)[id])]));
    },
  },
  // WASM stops at the instruction that makes a whole number of what is none. A card has the nearest one.
  'a number that no whole number can hold': {
    engines: on('js+js', 'wasm+wasm'),
    run: async (M, e) => {
      const rule = (g, at) => { for (const [attributeId, sum] of [['none', '0 / (a * 0)'], ['far', '1 / (a * 0)'], ['large', '3000000000 + a * 0']]) g.run(at, 'setAttribute', { attributeId }, { value: g.math(sum, g.now()) }); };
      const attributes = ['none', 'far', 'large'].map(id => attribute(id, 'integer', { defaultValue: '7' }));
      const it = await start(M, { attributes, agentAttributes: attributes, cells: g => rule(g, g.root('step')), agents: g => rule(g, g.root('behaviourStep')) }, e);
      await it.reset();
      await it.step();
      const s = await it.state(), large = 3000000000 | 0;
      return first(...Object.entries({ none: 0, far: 0, large }).flatMap(([id, x]) => [same(`cells, ${id}`, s[id], all(x)), same(`agents, ${id}`, s.agents[id], [x, x])]));
    },
  },
  'agents wait until the card has the cells': {
    engines: on('webgpu+js', 'webgpu+webgpu'),
    run: async (M, e) => {
      const { createComputePipelineAsync } = card;
      card.createComputePipelineAsync = x => (x.label === 'genesisca-step' ? new Promise(() => {}) : createComputePipelineAsync(x));
      try {
        const it = await start(M, { cells: g => g.run(g.root('step'), 'setAttribute', { attributeId: 'n' }, { value: g.now() }), agents: g => g.run(g.root('behaviourStep'), 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + 1', g.own('mark')) }) }, e, { ready: false });
        for (let t = 0; e.agents === 'webgpu' && !it.last('agentRuntimeReady'); t++) { if (t > 300) throw new Error('no agents on the card'); await pause(5); }
        await it.step(3);
        const s = await it.state();
        return same('generation and the agents', [s.generation, s.mark], [0, [0, 0]]);
      } finally { card.createComputePipelineAsync = createComputePipelineAsync; }
    },
  },
  // The trace is made before the agents' step, and called itself exact.
  'a trace knows that agents change what the rule reads': {
    engines: on('js+js', 'wasm+wasm'),
    run: async (M, e) => {
      const reasonOf = async writes => {
        const it = await start(M, { indicators: [written('S', 'accumulated')], cells: g => g.run(g.root('step'), 'setAttribute', { attributeId: 'n' }, { value: g.get('S') }),
          agents: g => { const at = g.root('behaviourStep'); if (writes) g.run(at, 'updateIndicator', { indicatorId: 'S', operation: 'increment' }, { value: 100 }); } }, e);
        const c = M.compileGraph(it.model.graphNodes, it.model.graphEdges, it.model, { trace: true });
        it.tell({ type: 'setTrace', target: { kind: 'cell', idx: 0 }, codes: M.traceCodesFromCompile(c, null), breakpoints: [], states: [], everyGen: false });
        for (let i = 0; i < 200 && !it.last('trace'); i++) await pause(2);
        await it.step();
        const t = it.said.find(m => m.type === 'trace' && m.root === 'step'), said = t?.writes.find(w => w.param === 'w_n' && w.index === 0)?.value;
        return [said === (await it.state()).n[0], t?.approximateReason ?? null];
      };
      return first(same('with agents that write: right, reason', await reasonOf(true), [false, 'agentIndicators']), same('without', await reasonOf(false), [true, null]));
    },
  },
  'an edited indicator leaves the others alone': {
    engines: CELLS,
    run: async (M, e) => {
      const indicators = [written('S', 'accumulated'), written('T', 'accumulated'), counted('sum', 'n', 'total')];
      const it = await start(M, { indicators, cells: g => { const at = g.root('step'); g.run(at, 'setAttribute', { attributeId: 'n' }, { value: 1 }); for (const indicatorId of ['S', 'T']) g.run(at, 'updateIndicator', { indicatorId, operation: 'increment' }, { value: 1 }); } }, e);
      await it.reset();
      await it.step(2);
      it.tell({ type: 'updateIndicators', indicators: it.model.indicators.map(i => (i.id === 'T' ? { ...i, defaultValue: '7' } : i)) });
      const { indicators: v } = await it.step();
      return first(same('S', v.S, 36), same('sum', v.sum, 36), same('T starts again', v.T, 19));
    },
  },
  // An indicator that is linked to an attribute of agents counted cells, so it found nothing.
  'a linked indicator counts living agents that have the attribute': {
    engines: [...AGENTS, ...on('js+js')],
    run: async (M, e) => {
      const tagOptions = ['a', 'b'], shown = { accumulationMode: 'per-generation' }, along = { ...shown, spatialBinMode: 'absolute', spatialBinSize: 1 };
      const it = await start(M, { d3: true, places: [[1, 0], [3, 1], [3, 1], [2, 1]],
        agentAttributes: [attribute('mark', 'integer'), attribute('kind', 'tag', { tagOptions }), attribute('level', 'integer', { defaultValue: '5', parentAttributeId: 'kind', parentValues: ['1'] })],
        indicators: [counted('marks', 'mark', 'total', shown), counted('kinds', 'kind', 'frequency', { ...shown, dataType: 'tag' }), counted('levels', 'level', 'total', shown),
          ...['columns', 'rows', 'layers'].map(xAxis => counted(xAxis, 'mark', 'total', { ...along, xAxis }))],
        ...(e.cells && { cells: g => g.root('step') }),
        agents: g => g.run(g.root('behaviourStep'), 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + 1', g.own('mark')) }) }, e);
      const start0 = (await it.reset()).indicators.kinds;
      it.tell({ type: 'paintAgents', activeViewer: 'look', ids: [1, 2, 3], sets: [{ attrId: 'kind', value: 1 }] });
      it.tell({ type: 'killAgents', activeViewer: 'look', ids: [2] });
      const { indicators: v } = await it.step(3);
      // Living: one "a" at column 1, layer 0, and two "b" at columns 3 and 2, layer 1.
      return first(same('kinds at the start', start0, { a: 4, b: 0 }), same('marks', v.marks, 9), same('kinds', v.kinds, { a: 1, b: 2 }), same('levels', v.levels, 10),
        same('columns', v.columns, { total: [0, 3, 3, 3] }), same('rows', v.rows, { total: [0, 9, 0] }), same('layers', v.layers, { total: [3, 6] }));
    },
  },
  // A whole batch may run on the card, and only its last generation comes back.
  'agents are counted after every generation': {
    engines: [...AGENTS, ...on('js+webgpu', 'webgpu+js')],
    run: async (M, e) => {
      const it = await start(M, { indicators: [counted('sum', 'mark', 'total')], ...(e.cells && { cells: g => g.root('step') }),
        agents: g => g.run(g.root('behaviourStep'), 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + 1', g.own('mark')) }) }, e);
      await it.reset();
      const three = (await it.step(3)).indicators.sum, four = (await it.step()).indicators.sum;
      await it.reset();
      return first(same('sum after 3', three, 2 + 4 + 6), same('sum after 4', four, 12 + 8), same('sum after Reset and one', (await it.step()).indicators.sum, 2));
    },
  },
  'a rule reads how many agents there are': {
    engines: [...BOTH, ...AGENTS],
    run: async (M, e) => {
      const it = await start(M, { agentAttributes: [attribute('mark', 'integer'), attribute('kind', 'tag', { tagOptions: ['a', 'b'] })],
        indicators: [counted('marks', 'mark', 'total', { accumulationMode: 'per-generation', watched: false }), counted('kinds', 'kind', 'frequency', { dataType: 'tag', accumulationMode: 'per-generation', watched: false })],
        ...(e.cells && { cells: g => g.run(g.root('step'), 'setAttribute', { attributeId: 'n' }, { value: g.math('a * 10 + b', g.get('marks'), g.get('kinds', { category: 'b' })) }) }),
        agents: g => { const at = g.root('behaviourStep'); g.run(at, 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + b + 1', g.get('marks'), g.get('kinds', { category: 'b' })) }); } }, e);
      await it.reset();
      it.tell({ type: 'paintAgents', activeViewer: 'look', ids: [1], sets: [{ attrId: 'kind', value: 1 }] });
      await it.step(3);
      // Each agent: 0 + 1 + 1 = 2, then 4 + 2 = 6, then 12 + 2 = 14. The cells read the start of the generation, too.
      const s = await it.state();
      return first(same('mark', s.mark, [14, 14]), e.cells && same('n', s.n, all(121)));
    },
  },
  // Here the agents stay on the card, as they do when the card also draws them.
  'agents that stay on the card are read back to be counted': {
    engines: on('+webgpu', 'js+webgpu'),
    edits: [{ file: 'engine/sim.worker.ts', from: 'if (agentRenderActive && !agentUiSync && !rt.listsCanFill) {', to: 'if (!agentUiSync) {' }],
    run: async (M, e) => {
      const now = counted('now', 'mark', 'total', { accumulationMode: 'per-generation' }), sum = counted('sum', 'mark', 'total');
      const it = await start(M, { indicators: [now, sum].map(i => ({ ...i, watched: false })), ...(e.cells && { cells: g => g.root('step') }),
        agents: g => g.run(g.root('behaviourStep'), 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + 1', g.own('mark')) }) }, e);
      const show = (...ids) => it.tell({ type: 'updateIndicators', indicators: it.model.indicators.map(i => ({ ...i, watched: ids.includes(i.id) })) });
      const stays = () => { it.tell({ type: '__graphIndicatorStats' }); return it.last('__graphIndicatorStats').agentStoreStale; };
      it.tell({ type: 'setAgentUiSync', on: false });
      await it.reset();
      const hidden = (await it.step(3)).indicators, left = stays();
      show('now');
      const seen = (await it.step(2)).indicators.now;
      show();
      await it.step(2);
      show('sum');
      const { indicators } = await it.step(2);
      return first(same('not shown', hidden, {}), same('left on the card', left, true), same('now after 5', seen, 10), same('sum of 8 and 9', indicators.sum, 16 + 18));
    },
  },
};

// --- controls ----------------------------------------------------------------------
const WORKER = 'engine/sim.worker.ts';
const breaks = (what, hits, from, to, file = WORKER) => ({ what, hits, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('every rule gets the visit order', 'asynchronous model', 'visitOrder = false', 'visitOrder = true'),
  breaks('agents do not get the numbers of the card', 'agents write one', '(agentStore && simulateAgents ? ruleUse.agentIndicators : [])', '[]'),
  breaks('the Init Event runs on the card', 'the start and', 'ruleUse.initWrites.length > 0', 'false'),
  breaks('what a brush wrote stays on the CPU', 'the start and', 'syncIndicatorsCpuToGpu();   // the brush', '// the brush'),
  breaks('the card counts at the end of a batch', 'summed over', 'if (linkedHasAccumulated) await accumulateOnCard();', 'if (linkedHasAccumulated && i === msg.count - 1) await accumulateOnCard();'),
  breaks('the cells begin the numbers of the agents', 'starts again', '[...ruleUse.eventWrites, ...ruleUse.agentWrites]', 'ruleUse.eventWrites'),
  breaks('an event finds no count', 'starts again', 'slotsOf(ruleUse.eventWrites, perGeneration)', 'slotsOf([...ruleUse.eventWrites, ...ruleUse.agentWrites], perGeneration)'),
  breaks('a picture costs a generation, CPU', 'Reset without', '    paintByStep();', '    runStep();'),
  breaks('a picture costs a generation, card', 'Reset without', '  dispatchStepForColors(rt);', '  runStepWebGPU();'),
  breaks('a picture takes random numbers and counts, card', 'Reset without', 'enc.copyBufferToBuffer(copy, 0, buf, 0, buf.size)', '0', 'engine/webgpuRuntime.ts'),
  breaks('the agents go on alone', 'agents wait', 'if (!generationCanAdvance()) {', 'if (false) {'),
  breaks('what is stored as Yes or No is left as it is', 'stored fits', 'if (added.length + typed.size === 0)', 'if (true)', 'compiler/storedKinds.ts'),
  breaks('decimals stay in a whole number', 'stored fits', '_cut: true', '_cut: false', 'compiler/storedKinds.ts'),
  breaks('For Each walks one list, JS', 'two lists', 'if (arraySources.length > 1) {', 'if (false) {', 'compiler/compile.ts'),
  breaks('one list arrives, WASM cells', 'two lists', 'if (joinsLists(ctx, sources)) return listOfSources(ctx, sources);', '', 'compiler/wasm/compile.ts'),
  breaks('whole numbers go through an f32, cells of the card', 'two lists', "p.elemType === 'i32') ? 'i32' : 'f32'", "p.elemType === 'i32') ? 'f32' : 'f32'", 'compiler/webgpu/compile.ts'),
  breaks('a negative number is a large one, cells', 'stored fits', "const kind = isInt ? 'i32' : 'f32'", "const kind = isInt ? 'u32' : 'f32'", 'compiler/webgpu/compile.ts'),
  breaks('a negative number is a large one, agents', 'stored fits', "const kind = isInt ? 'i32' : 'f32'", "const kind = isInt ? 'u32' : 'f32'", 'compiler/agentWebgpu/compile.ts'),
  breaks('a whole number is made as before', 'no whole number', 'this.f64Const(2 ** 62); this.emit(OP_F64_MIN);', 'if (true) return this.f64ToI32();', 'wasm/emitter.ts'),
  breaks('the card trusts another compiler for the place of an indicator', 'stored fits', 'n.data.config._indicatorIdx = (model.indicators ?? []).findIndex(d => d.id === n.data.config.indicatorId);', '', 'compiler/webgpu/compile.ts'),
  breaks('a trace forgets the agents', 'a trace knows', 'agentWriteSlots = slotsOf(ruleUse.agentWrites)', 'agentWriteSlots = []'),
  breaks('an edit starts all again', 'an edited', 'if (k < 0 || meaning(', 'if (true || meaning('),
  breaks('dead agents count', 'living agents', 'owned ? i => s.alive[i] !== 0 && owned(i) : i => s.alive[i] !== 0', 'owned ? owned : () => true'),
  breaks('agents count without having the attribute', 'living agents', 'const owned = hasAttrIn(attr, agentAttrs, s.attrRead)', 'const owned = null'),
  breaks('a layer is taken for a row', 'living agents', "def.xAxis === 'layers' ? s?.z", "def.xAxis === 'layers' ? s?.y"),
  breaks('nobody says that a sum needs every generation', 'after every generation', 'agentLinkedDefs.some(d => d.watched && addsUp(d))', 'false'),
  breaks('a rule finds no agents', 'a rule reads how many', 'agents.set(m.attrId!, [...(agents.get(m.attrId!) ?? []), m]); continue;', 'continue;'),
  breaks('the picture counts old agents', 'stay on the card', 'if (agentLinkedDefs.some(d => d.watched)) await ensureAgentStoreFresh();', ''),
  breaks('a sum starts from old agents', 'stay on the card', " || msg.type === 'updateIndicators'))", '))'),
];

/** Over the app with these places changed. */
async function run(edits, only = '') {
  const M = await load(edits);
  const failed = [];
  let passed = 0;
  for (const [name, { engines, run: body, edits: own }] of Object.entries(CASES)) if (name.includes(only)) for (const e of engines) {
    let bad;
    try { bad = await body(own ? await load([...edits, ...own]) : M, e); } catch (x) { bad = `threw: ${x.message}`; }
    if (bad) failed.push(`${name}, ${[e.cells, e.agents].filter(Boolean).join(' and ')}: ${bad}`); else passed++;
  }
  return { failed, passed };
}
const card = installGpu();
let bad = 0;
try {
  const { failed, passed } = await run([], ONLY);
  for (const f of failed) console.log(`  ✗ ${f}`);
  console.log(`${passed} passed, ${failed.length} failed`);
  bad = failed.length || (passed === 0 ? 1 : 0);
  for (const c of process.argv.includes('--no-controls') ? [] : CONTROLS) {
    if (!c.hits.includes(ONLY)) continue;
    const { failed: hit } = await run(c.edits, c.hits);
    console.log(`  ${hit.length ? '✓' : '✗ NOT CAUGHT:'} control: ${c.what}${hit.length ? ` (${hit.length})` : ''}`);
    if (!hit.length) bad++;
  }
  console.log(bad ? 'GENERATION LOOP FAILED' : 'GENERATION LOOP ✓');
} finally { rmSync(dir, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
