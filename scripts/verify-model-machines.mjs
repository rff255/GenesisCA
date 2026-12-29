// STATE MACHINES OF THE WHOLE MODEL, and rules that set model attributes: what the
// simulation worker does, against an INDEPENDENT interpreter.
//
// WHY THIS EXISTS: here the ORDER inside a generation is the feature (what a rule reads of
// an indicator, when cells see a new value, what Reset gives back), and that order is made
// by the worker, not by a compiler. So the worker itself runs, in Node, through long random
// scripts of steps, batches, sliders, resets, saved boards, brush strokes and bonds, and is
// compared with `model-machine-interpreter.mjs` after each of them.
//
//   A - random rules and scripts: cells on JS and WASM, agents on JS and WASM, synchronous
//       and asynchronous, 2D and 3D, sparse stepping; steps in batches and one by one.
//   B - chance: an arrow with a random number, at the rate it asks for, the same on JS and WASM.
//   C - what is refused, on every engine, and that the message says where it can be done.
//   D - nodes under an event that cannot run them: refused by name and marked in the editor,
//       and only those whose function would ask for what the event does not have.
//   E - what the worker reports: the start values, the count of outside changes.
//   Z - NEGATIVE CONTROLS, always run: the same suite over a source mutated in memory must
//       FAIL, in the section named.
//
// Run from the repo root:  node scripts/verify-model-machines.mjs
//   --write <dir>   also write the models of A for a real graphics card (model-machine-gpu-page.mjs)
import { build } from 'esbuild';
import ts from 'typescript';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { KINDS, LEVEL, SIZE, randomSpec } from './model-machine-interpreter.mjs';
import { follow } from './model-machine-follow.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-mm-'));
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ENTRY = `
import './src/simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { engineIndicators, ruleUse } from './src/modeler/vpl/compiler/graphScans.ts';
export { CELL_SELF_ONLY_TYPES, AGENT_SELF_ONLY_TYPES, AGENT_SELF_ONLY_WHEN_UNWIRED } from './src/modeler/vpl/compiler/needsOne.ts';
export { OTHER_EVENTS, WHOLE_MODEL_ROOTS } from './src/modeler/vpl/compiler/modelAttrWrites.ts';
export { getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
export { isNodeAvailable, detectMisplacedNode } from './src/modeler/vpl/nodes/nodeValidation.ts';
export { setActiveGraphKind } from './src/modeler/vpl/graphState.ts';
export { describeGenerationPipeline } from './src/model/generationPipeline.ts';
export { diagnoseTargets } from './src/model/targetDiagnosis.ts';
export { traceCodesFromCompile } from './src/simulator/engine/traceProtocol.ts';
export { resolveTraceOrigin } from './src/modeler/vpl/compiler/traceOrigin.ts';
export { machineRuns } from './src/trace/traceMachines.ts';
`;
/** The worker expects to be alone in its thread. */
const BANNER = { js: `
globalThis.workerSays = [];
globalThis.self = { postMessage: m => globalThis.workerSays.push(m) };
globalThis.tellWorker = data => globalThis.self.onmessage({ data });
` };

let bundles = 0;
/** The shipped modules, with source edits in memory. */
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    banner: BANNER, stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: edits.length === 0 ? [] : [{
      name: 'mutate',
      setup(b) {
        b.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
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
      },
    }],
  });
  if (applied.size !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// ---------------------------------------------------------------------------
// A description as a model file
// ---------------------------------------------------------------------------
const flowPort = (id, internal) => ({ portId: id, label: id, dataType: 'any', category: 'flow', internalNodeId: internal, internalPortId: id });
function graphWriter(prefix) {
  let k = 0;
  const nodes = [], edges = [];
  const wire = (cat, from, to) => edges.push({ id: `${prefix}e${k++}`, source: from[0], target: to[0], sourceHandle: `output_${cat}_${from[1]}`, targetHandle: `input_${cat}_${to[1]}` });
  return {
    nodes, edges,
    node: (nodeType, config = {}) => { const id = `${prefix}${k++}`; nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } }); return id; },
    value: (from, id, port) => wire('value', from, [id, port]),
    flow: (from, id, port) => wire('flow', from, [id, port]),
  };
}
const isTest = e => /[<>=]|\b(AND|OR|NOT)\b|^a$/.test(e);

function modelOf(spec) {
  const { W, H, D } = SIZE(spec);
  const place = (mid, name) => `${mid}_${name}`;
  const reading = (g, r) => {
    if (r.m) return [g.node('getModelAttribute', { attributeId: r.m }), 'value'];
    if (r.c) return [g.node('getCellAttribute', { attributeId: r.c }), 'value'];
    if (r.i) return [g.node('getIndicator', { indicatorId: r.i, category: r.cat ?? '' }), 'value'];
    if (r.g) return [g.node('getGeneration'), 'value'];
    if (r.at) return [g.root, r.at];
    return [g.node('isInState', { attributeId: r.in[0], stateId: place(...r.in) }), 'result'];
  };
  const names = e => Object.keys(e).filter(k => k !== 'e');
  /** An expression, wired into `port` of a node, or as the number in its field. */
  const put = (g, e, id, port) => {
    if (typeof e === 'number') { g.nodes.find(n => n.id === id).data.config[`_port_${port}`] = String(e); return; }
    let text = e.e, math = null;
    if (isTest(text) && /%/.test(text)) { // the logic node has no arithmetic: compute first
      math = g.node('expression', { expression: text.split(/ ?==/)[0], visibleCount: 8 });
      for (const n of names(e)) g.value(reading(g, e[n]), math, n);
      text = `a ==${text.split('==')[1]}`;
    }
    const at = g.node(isTest(text) ? 'logicalExpression' : 'expression', { expression: text, visibleCount: 8 });
    if (math) g.value([math, 'result'], at, 'a'); else for (const n of names(e)) g.value(reading(g, e[n]), at, n);
    g.value([at, 'result'], id, port);
  };
  const actions = (g, from, list) => {
    let at = from;
    const step = id => { g.flow(at, id, 'do'); at = [id, 'next']; };
    for (const a of list ?? []) {
      if (a.when) {
        const c = g.node('conditional'), s = g.node('sequence', {});
        put(g, a.when, c, 'condition');
        g.flow(at, s, 'do');
        g.flow([s, 'first'], c, 'check');
        actions(g, [c, 'then'], a.do);
        at = [s, 'then'];
      } else if (a.birth) {
        const c = g.node('createAgent', { _port_x: '2', _port_y: '2', _port_z: '1', _port_radius: '0.5' }), add = g.node('addAgentToWorld');
        step(c);
        g.value([c, 'handle'], add, 'handle');
        step(add);
      } else if (a.cell) {
        const c = g.node('setCellAtPosition', { attributeId: a.cell });
        // The board repeats, so a place outside it is another place.
        for (const [port, e] of [['x', a.x], ['y', a.y], ['value', a.v]]) put(g, e, c, port);
        step(c);
      } else if (a.run) step(g.node('runStateMachine', { attributeId: a.run }));
      else if (a.stop) step(g.node('stopEvent', { message: a.stop }));
      else {
        const id = a.ind ? g.node(a.op ? 'updateIndicator' : 'setIndicator', { indicatorId: a.ind, ...(a.op ? { operation: a.op } : {}) }) : g.node('setAttribute', { attributeId: a.set });
        put(g, a.v, id, 'value');
        step(id);
      }
    }
  };

  const macroDefs = [];
  const own = (attributeId, role, elementId, list) => {
    if (!list?.length) return;
    const id = `own_${attributeId}_${role}_${elementId}`, g = graphWriter(`${id}_`);
    const start = g.node('macroInput', { macroDefId: id }), end = g.node('macroOutput', { macroDefId: id });
    actions(g, [start, 'do'], list);
    macroDefs.push({ id, name: id, nodes: g.nodes, edges: g.edges, exposedInputs: [flowPort('do', start)], exposedOutputs: [flowPort('next', end)], owner: { attributeId, elementId, role } });
  };
  const formula = e => ({
    kind: 'formula', expression: e.e,
    inputs: names(e).map(name => {
      const r = e[name];
      return { name, ...(r.m ? { kind: 'modelAttribute', attributeId: r.m } : r.i ? { kind: 'indicator', indicatorId: r.i, ...(r.cat ? { category: r.cat } : {}) }
        : r.g ? { kind: 'generation' } : r.random ? { kind: 'random', min: String(r.random[0]), max: String(r.random[1]) } : { kind: 'state', attributeId: r.in[0], stateId: place(...r.in) }) };
    }),
  });
  const diagram = m => {
    for (const [name, list] of Object.entries(m.hooks)) { const [role, x] = name.split(' '); own(m.id, role, place(m.id, x), list); }
    return {
      states: m.states.map((x, i) => ({ id: place(m.id, x.name), x: i, y: 0, ...(x.in ? { groupId: place(m.id, x.in) } : {}) })),
      groups: m.groups.map(x => ({ id: place(m.id, x.name), name: x.name, x: 0, y: 0, w: 1, h: 1, ...(x.in ? { parentId: place(m.id, x.in) } : {}), ...(x.start ? { initialStateId: place(m.id, x.start) } : {}) })),
      arrows: m.arrows.map((a, i) => {
        own(m.id, 'action', `${m.id}_x${i}`, a.do);
        return { id: `${m.id}_a${i}`, from: place(m.id, a.from), check: a.if ? formula(a.if) : { kind: 'always' }, exits: [{ id: `${m.id}_x${i}`, to: place(m.id, a.to) }] };
      }),
    };
  };

  const cellGraph = graphWriter('c'), agentGraph = graphWriter('a');
  const root = (g, type, config = {}) => { g.root = g.node(type, config); return [g.root, 'do']; };
  if (spec.cells) {
    actions(cellGraph, root(cellGraph, 'step'), spec.step);
    // What `World.reset` computes.
    const x = { at: 'x' }, y = { at: 'y' }, init = root(cellGraph, 'initEvent');
    const z = spec.d3 ? { z: { at: 'z' } } : {}, addZ = spec.d3 ? ' + c' : '';
    actions(cellGraph, init, [
      { set: 'n', v: { e: `max(0, (a * 3 + b * 5${addZ} + d) % 6 - 2)${spec.sparse ? ' * max(0, min(1, 2 - a))' : ''}`, a: x, b: y, ...(z.z ? { c: z.z } : {}), d: { m: 'level' } } },
      { set: 'kind', v: { e: `(a + b${addZ}) % 3`, a: x, b: y, ...(z.z ? { c: z.z } : {}) } },
    ]);
    const look = root(cellGraph, 'outputMapping', { mappingId: 'look' });
    const paint = cellGraph.node('setCellLooks', { mappingId: 'look', setBackground: true });
    cellGraph.flow(look, paint, 'do');
    put(cellGraph, { e: 'a * 40 + b', a: { m: 'season' }, b: { m: 'level' } }, paint, 'r');
    put(cellGraph, { e: 'a % 200', a: { i: 'sumN' } }, paint, 'g');
    put(cellGraph, { e: 'a % 250', a: { i: 'evAcc' } }, paint, 'b');
  }
  if (spec.agents) {
    actions(agentGraph, root(agentGraph, 'behaviourStep'), spec.behaviour);
    actions(agentGraph, root(agentGraph, 'agentInit'), Array(5).fill({ birth: 1 }));
  }
  for (const e of spec.events) {
    const g = e.on === 'cells' ? cellGraph : agentGraph;
    actions(g, root(g, e.on === 'cells' ? 'gridPeriodic' : 'agentPeriodic', { period: e.period, phase: e.phase }), e.do);
  }
  const attr = (id, type, isModelAttribute, defaultValue, more = {}) => ({ id, name: id, description: '', type, isModelAttribute, defaultValue: String(defaultValue), ...more });
  const linked = (id, attributeId, linkedAggregation, more = {}) => ({ id, name: id, kind: 'linked', dataType: 'integer', defaultValue: '0', linkedAttributeId: attributeId, linkedAggregation, watched: false, accumulationMode: 'per-generation', ...more });
  const accumulated = { accumulationMode: 'accumulated', watched: true };
  return {
    schemaVersion: 2,
    properties: {
      name: 'machines of the model', author: '', goal: '', description: '', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: spec.sync ? 'synchronous' : 'asynchronous', asyncScheme: 'cyclic',
      gridWidth: W, gridHeight: H, gridDepth: D, dimension: spec.d3 ? '3d' : '2d', useWasm: true, tags: [],
      ...(spec.sparse ? { skipIsolatedEmpty: { enabled: true, emptyAttributeId: 'n', emptyValue: '0', rangeKind: 'radius', radius: 1 } } : {}),
    },
    topologyMode: { gridCells: spec.cells, agents: spec.agents },
    ...(spec.agents ? { centerBased: {
      enabled: true, maxAgents: 200, maxBonds: 4, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 2, agentUpdateMode: spec.sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'manual', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: true, populationDeath: false },
    } } : {}),
    attributes: [
      ...(spec.cells ? [
        attr('n', 'integer', false, 0), attr('kind', 'tag', false, 0, { tagOptions: KINDS }), attr('on', 'bool', false, false),
        attr('m', 'integer', false, 2, { parentAttributeId: 'kind', parentValues: ['1'] }), attr('w', 'float', false, 0),
      ] : []),
      attr('level', 'integer', true, spec.start.level, { hasBounds: true, ...LEVEL }), attr('gain', 'float', true, spec.start.gain), attr('flag', 'bool', true, spec.start.flag === 1),
      ...spec.machines.map(m => attr(m.id, 'tag', true, spec.start[m.id], { tagOptions: m.states.map(s => s.name), diagram: diagram(m) })),
    ],
    agentAttributes: spec.agents ? [attr('e', 'integer', false, 1)] : [], bondAttributes: [], neighborhoods: [],
    mappings: spec.cells ? [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }] : [], agentMappings: [],
    indicators: [
      ...(spec.cells ? [
        linked('sumN', 'n', 'total', { watched: true }), linked('sumAcc', 'n', 'total', accumulated), linked('sumM', 'm', 'total'), linked('byKind', 'kind', 'frequency'),
        linked('byN', 'n', 'frequency', { watched: true }), linked('byOn', 'on', 'frequency', accumulated), linked('byM', 'm', 'frequency'),
      ].filter(i => !spec.plain || i.linkedAttributeId !== 'm') : []),
      ...(spec.agents ? ['nodes', 'degree'].map((id, k) => ({ id, name: id, kind: 'graph', graphMetric: ['nodeCount', 'degreeHistogram'][k], dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', watched: true })) : []),
      ...[['evAcc', 3], ['evGen', 5], ['cellGen', 0]].map(([id, d]) => ({ id, name: id, kind: 'standalone', dataType: 'integer', defaultValue: String(d), accumulationMode: id === 'evAcc' ? 'accumulated' : 'per-generation', watched: true })),
    ],
    variables: [], agentVariables: [],
    graphNodes: cellGraph.nodes, graphEdges: cellGraph.edges, agentGraphNodes: agentGraph.nodes, agentGraphEdges: agentGraph.edges,
    overseerGraphNodes: [], overseerGraphEdges: [], macroDefs, presets: [],
  };
}

// ---------------------------------------------------------------------------
// The worker, started as the app starts it
// ---------------------------------------------------------------------------
const pause = ms => new Promise(done => setTimeout(done, ms));
const heard = (type, reqId) => globalThis.workerSays.findLast(m => m.type === type && (reqId === undefined || m.reqId === reqId));
function say(message, type) {
  globalThis.tellWorker(message);
  const answer = heard(type, message.reqId);
  if (!answer) throw new Error(`no "${type}" after "${message.type}": ${JSON.stringify(globalThis.workerSays.map(m => m.message ?? m.type).slice(-5))}`);
  return answer;
}
function messageOf(M, model, { cellsWasm, agentsWasm }) {
  const { gridWidth: W, gridHeight: H, gridDepth: D, updateMode, asyncScheme, boundaryTreatment, skipIsolatedEmpty } = model.properties, { cells, agents } = { cells: model.topologyMode.gridCells, agents: model.topologyMode.agents };
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model), wasm = cells ? M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model)) : { error: '', viewerIds: {} };
  const a = agents ? M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, js.stopMessages.length) : null, w = agents ? M.compileAgentGraphWasmForModel(model) : null, extras = agents ? M.buildAgentLayoutExtras(model) : null;
  const wrong = (cells && (js.error || wasm.error)) || a?.error || w?.error;
  if (wrong) throw new Error(wrong);
  return {
    type: 'init', width: W, height: H, depth: D, attributes: model.attributes, agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment, updateMode, asyncScheme, skipIsolatedEmpty,
    stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, gridPeriodicCodes: js.gridPeriodicCodes, inputColorCodes: [], outputMappingCodes: js.outputMappingCodes, stopMessages: [...js.stopMessages, ...(a?.stopMessages ?? [])],
    activeViewer: 'look', interactionTables: [], indicators: M.engineIndicators(model), ruleUse: M.ruleUse(model), wasmStepBytes: wasm.bytes, wasmMinPages: wasm.minMemoryPages, wasmExports: wasm.exports, viewerIds: wasm.viewerIds,
    useWasm: cellsWasm, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false, agents, gridCells: cells, centerBased: model.centerBased,
    ...(agents ? {
      agentBehaviourCode: a.behaviourCode, agentInitCode: a.initCode, agentPeriodicCodes: a.periodicCodes, agentOutputMappingCodes: [], agentInputMappingCodes: [], agentFieldGates: extras.fieldGates, agentBondReqSlots: extras.bondReqSlots ?? 1, agentDividePartitions: [],
      agentTarget: agentsWasm ? 'wasm' : 'js', agentWasmBytes: w.bytes, agentWasmViewerGuardIds: w.viewerGuardIds, agentLayoutExtras: extras,
      agentWasmLayoutSig: { maxHashBins: w.layout.maxHashBins, totalBytes: w.layout.totalBytes, scratchBytes: w.layout.scratchBytes },
    } : {}),
  };
}
async function start(M, model, how) {
  // In the app every model gets a new worker. Here a WASM module of the model before may
  // still be on its way.
  await pause(10);
  globalThis.workerSays.length = 0;
  globalThis.tellWorker(messageOf(M, model, how));
  const { cellsWasm, agentsWasm } = how, { gridCells: cells, agents } = model.topologyMode;
  for (let t = 0; ; t++) { // the WASM modules arrive later
    const { engine } = say({ type: 'getDiagnostics' }, 'diagnostics');
    if ((!cells || engine.grid === (cellsWasm ? 'wasm' : 'js')) && (!agents || engine.agentEngineActive === (agentsWasm ? 'wasm' : 'js'))) break;
    if (t > 200) throw new Error(`the worker runs ${JSON.stringify(engine)}, said ${JSON.stringify(globalThis.workerSays.filter(m => m.message).map(m => m.message))}`);
    await pause(5);
  }
}

let req = 10;
/** The port of `follow` to the worker of this process, which answers at once. */
const port = {
  send: message => globalThis.tellWorker(message), latest: heard, near: false, patience: 0,
  state: async () => say({ type: 'getState' }, 'state'), wait: () => pause(0),
};

// ===========================================================================
// The suite
// ===========================================================================
const SHAPES = [];
for (const d3 of [false, true]) for (const sync of [true, false]) for (const [cells, agents] of [[true, false], [true, true], [false, true]]) SHAPES.push({ cells, agents, sync, d3 });
SHAPES.push({ cells: true, agents: false, sync: true, d3: false, sparse: true });
// Here the engine keeps the totals and counts up to date itself, from the cells that change.
SHAPES.push({ cells: true, agents: false, sync: true, d3: true, sparse: true, plain: true });
const nameOf = s => `${[s.cells && 'cells', s.agents && 'agents', s.sparse && 'sparse', s.plain && 'plain'].filter(Boolean).join(' and ')}, ${s.sync ? 'sync' : 'async'}, ${s.d3 ? '3D' : '2D'}`;
const RANDOM = 84;
const written = [];
const bare = (more = {}) => ({ cells: true, agents: false, sync: true, d3: false, start: { level: 1, gain: 0, flag: 0, season: 0, sky: 0 }, events: [], step: [], behaviour: [], script: [],
  machines: ['season', 'sky'].map((id, k) => ({ id, states: [{ name: `${'AB'[k]}0` }, { name: `${'AB'[k]}1` }], groups: [], arrows: [], hooks: {} })), ...more });

/** `untilOne`: stop the random rules at the first failure, which is all a control asks for. */
async function suite(M, sections, log, { random = [0, RANDOM], untilOne = false } = {}) {
  const failed = [];
  let passed = 0;
  const check = (what, bad) => { if (bad) { failed.push(what); log(`FAIL  ${what} - ${bad}`); } else passed++; };
  if (sections.includes('A')) {
    const taken = { arrows: 0, of: 0, generations: 0, stops: 0 };
    for (let seed = random[0]; seed < random[1] && !(untilOne && failed.length); seed++) {
      const shape = SHAPES[seed % SHAPES.length], spec = randomSpec(seed, shape), model = modelOf(spec), label = `A ${nameOf(shape)}, random ${seed}`;
      for (const wasm of [false, true]) for (const batches of [true, false]) {
        const way = `${label}, ${wasm ? 'WASM' : 'JS'}, ${batches ? 'in batches' : 'one by one'}`;
        let r;
        const its = structuredClone(model);
        try { await start(M, its, { cellsWasm: wasm && shape.cells, agentsWasm: wasm }); r = await follow(spec, its, port, batches); } catch (e) { r = { bad: `threw: ${e.message}` }; }
        check(way, r.bad);
        if (r.world) { taken.arrows += r.world.taken?.size ?? 0; taken.of += spec.machines.reduce((n, m) => n + m.arrows.length, 0); taken.generations += r.world.generation; taken.stops += r.stops; }
      }
      const forCard = structuredClone(model), gpu = [];
      // As in the app: the JS compile numbers the indicators and stop messages first.
      M.compileGraph(forCard.graphNodes, forCard.graphEdges, forCard);
      if (shape.agents) M.compileAgentGraph(forCard.agentGraphNodes, forCard.agentGraphEdges, forCard, 0);
      if (shape.cells && shape.sync) gpu.push(M.compileGraphWebGPU(forCard.graphNodes, forCard.graphEdges, forCard));
      if (shape.agents) gpu.push(M.compileAgentGraphWebGPUForModel(forCard));
      check(`${label}, WebGPU compiles`, gpu.map(g => g.error).filter(Boolean).join());
      const pipeline = M.describeGenerationPipeline(model);
      const phase = pipeline.find(p => p.id === 'indicators.rules'), use = M.ruleUse(model);
      check(`${label}, Diagnostics`, (phase.state === 'on') !== (use.reads.length + use.eventReads.length > 0) ? 'the cost is not named' : pipeline.findIndex(p => p.id === 'indicators.rules') > pipeline.findIndex(p => p.id.startsWith('periodic.')) ? 'the order is wrong' : '');
      written.push({ label, spec, model });
    }
    if (!untilOne && random[1] - random[0] >= SHAPES.length) {
      // A test in which nothing happens proves nothing.
      check('A arrows are taken', taken.arrows > taken.of * 0.2 ? '' : `${taken.arrows} of ${taken.of}`);
      log(`      ${taken.arrows} of ${taken.of} arrows taken, ${taken.stops} stops`);
    }
  }
  if (sections.includes('B')) {
    const spec = bare({ events: [{ on: 'cells', period: 1, phase: 0, do: [{ run: 'season' }] }] });
    spec.machines[0].arrows = [{ from: 'A0', to: 'A1', if: { e: 'a < 1', a: { random: [0, 4] } }, do: [{ ind: 'evAcc', op: 'increment', v: 1 }] }, { from: 'A1', to: 'A0' }];
    const counts = [];
    for (const wasm of [false, true]) {
      await start(M, modelOf(spec), { cellsWasm: wasm });
      say({ type: 'reset', activeViewer: 'look', reqId: ++req }, 'stepped');
      globalThis.tellWorker({ type: 'setRngSeed', seed: 77 });
      const reqId = ++req;
      globalThis.tellWorker({ type: 'step', count: 5000, activeViewer: 'look', reqId });
      while (!heard('stepped', reqId)) await pause(5);
      counts.push(heard('stepped', reqId).indicators.evAcc - 3);
    }
    // One arrow in 4 tries, then one generation back: a fifth of the generations.
    check('B a random number', Math.abs(counts[0] - 1000) < 90 ? '' : `${counts[0]} arrows, want about 1000`);
    check('B the same on JS and WASM', counts[0] === counts[1] ? '' : String(counts));
  }
  if (sections.includes('C')) refusals(M, check);
  if (sections.includes('D')) await misplaced(M, check);
  if (sections.includes('E')) await reports(M, check);
  if (sections.includes('F')) await foretold(M, check, log);
  return { passed, failed };
}

/** Section C. */
function refusals(M, check) {
  const engines = { JS: (m, g) => (g ? M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0) : M.compileGraph(m.graphNodes, m.graphEdges, m)).error,
    WASM: (m, g) => (g ? M.compileAgentGraphWasmForModel(m) : M.compileGraphWasm(m.graphNodes, m.graphEdges, m, M.computeLayoutFromModel(m), M.buildViewerIds(m))).error,
    WebGPU: (m, g) => engines.JS(m, g) || (g ? M.compileAgentGraphWebGPUForModel(m) : M.compileGraphWebGPU(m.graphNodes, m.graphEdges, m)).error };
  const set = { set: 'level', v: 2 };
  const refused = (what, says, spec, edit = () => {}) => {
    for (const [engine, compile] of Object.entries(engines)) {
      const model = modelOf(spec);
      edit(model);
      let error;
      try { error = compile(model, spec.agents) || ''; } catch (e) { error = e.message; }
      check(`C ${what}, ${engine}`, says ? (says.test(error) ? '' : `it says "${error}"`) : error);
    }
  };
  const where = /can only be set where a rule runs once for the whole model: under a Grid Periodic Event or a Population Periodic Event/;
  const event = (list, more) => bare({ events: [{ on: 'cells', period: 1, phase: 0, do: list }], ...more });
  refused('it is accepted under a Grid Periodic Event', null, event([set]));
  refused('Set Attribute under the Generation Step', where, bare({ step: [set] }));
  refused('Set Attribute in an Output Mapping', where, bare(), m => { m.graphNodes.push({ id: 'late', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'setAttribute', config: { attributeId: 'level', _port_value: '1' } } }); m.graphEdges.push({ id: 'late_e', source: m.graphNodes.find(n => n.data.nodeType === 'setCellLooks').id, target: 'late', sourceHandle: 'output_flow_next', targetHandle: 'input_flow_do' }); });
  refused('Set Attribute under the Behavior Step', where, bare({ cells: false, agents: true, behaviour: [set] }));
  const typed = type => m => { m.attributes.find(a => a.id === 'level').type = type; };
  refused('a colour', /"level" is a color, which a rule cannot set/, event([set]), typed('color'));
  refused('a Lookup Table', /"level" is a Lookup Table, which a rule cannot set/, event([set]), typed('lookupTable'));
  refused('a machine of the model under the Generation Step', /season.*(Grid Periodic Event|Population Periodic Event)/, bare({ step: [{ run: 'season' }] }));
  refused('a machine of the model under the Behavior Step', /season.*(Grid Periodic Event|Population Periodic Event)/, bare({ cells: false, agents: true, behaviour: [{ run: 'season' }] }));
  const kindMachine = m => { const kind = m.attributes.find(a => a.id === 'kind'); kind.diagram = { states: KINDS.map((k, i) => ({ id: k, x: i, y: 0 })), groups: [], arrows: [] }; m.graphNodes.find(n => n.data.nodeType === 'runStateMachine').data.config.attributeId = 'kind'; };
  refused('a machine of the cells under a Grid Periodic Event', /kind/, event([{ run: 'season' }]), kindMachine);
  refused('a machine that runs itself', /itself/, (() => { const s = event([{ run: 'season' }]); s.machines[0].hooks['enter A1'] = [{ run: 'season' }]; s.machines[0].arrows = [{ from: 'A0', to: 'A1' }]; return s; })());
  const own = (() => { const s = event([{ run: 'season' }]); s.machines[0].arrows = [{ from: 'A0', to: 'A1', if: { e: 'a > 1', a: { m: 'level' } } }]; return s; })();
  refused('an arrow that reads an attribute of a cell', /A0.*A1/, own, m => { m.attributes.find(a => a.id === 'season').diagram.arrows[0].check.inputs[0] = { name: 'a', kind: 'attribute', attributeId: 'n' }; });
  const reads = category => m => { m.attributes.find(a => a.id === 'season').diagram.arrows[0].check.inputs[0] = { name: 'a', kind: 'indicator', indicatorId: 'byKind', ...(category ? { category } : {}) }; };
  refused('an arrow that reads one value of an indicator', null, own, reads('y'));
  refused('an indicator without a chosen value', /byKind.*choose/, own, reads(''));
  refused('a value that the tag does not have', /byKind.*"gone"/, own, reads('gone'));
}

/** Section D: each node under each event that cannot run them all (misplacedNodes.ts). A node
 *  whose function would ask for what is not there ("idx is not defined") is refused by name and
 *  marked in the editor; every other one runs. What a function asks for is found by compiling
 *  it with the rule switched off, so the lists in needsOne.ts can have none too few and none
 *  too many. */
async function misplaced(M, check) {
  const known = [...M.OTHER_EVENTS, ...M.WHOLE_MODEL_ROOTS], defs = M.getAllNodeDefs();
  for (const d of defs.filter(x => x.category === 'event' && !x.requirements?.overseer && !x.ports.some(p => p.kind === 'input' && p.category === 'flow'))) check(`D the event ${d.type} is known`, known.includes(d.type) ? '' : 'modelAttrWrites.ts does not list it');
  const Raw = await load([{ file: 'src/modeler/vpl/nodes/misplacedNodes.ts', from: 'const type = n.data.nodeType, at', to: "if (n) return '';\n  const type = n.data.nodeType, at" }]);
  const rows = [];
  // [event, its setup, its code in the result, the name in front of the message]
  const EVENTS = {
    cells: [
      ['gridInit', {}, r => r.gridInitCode], ['gridPeriodic', { period: 1, phase: 0 }, r => r.gridPeriodicCodes?.[0]?.code], ['initEvent', {}, r => r.initCode],
      ['inputColor', { mappingId: 'brush' }, r => r.inputColorCodes?.find(c => c.mappingId === 'brush')?.code], ['outputMapping', { mappingId: 'look' }, r => r.outputMappingCodes?.find(c => c.mappingId === 'look')?.code],
    ],
    agents: [
      ['agentInit', {}, r => r.initCode], ['agentPeriodic', { period: 1, phase: 0 }, r => r.periodicCodes?.[0]?.code],
      ['agentInputMapping', { mappingId: 'spawn' }, r => r.inputMappingCodes?.find(c => c.mappingId === 'spawn')?.code],
    ],
  };
  for (const agents of [false, true]) for (const def of defs) {
    const { type } = def;
    if (known.includes(type) || /^(macro|macroInput|macroOutput|runStateMachine|setVariable|getVariable)$/.test(type)) continue;
    // What is not wired may be left out of the code, or do nothing without an agent.
    for (const [event, setup, codeOf] of EVENTS[agents ? 'agents' : 'cells']) for (const wired of agents ? [true, false] : [true]) {
      const model = modelOf(bare({ cells: !agents, agents, sync: false })), nodes = agents ? model.agentGraphNodes : model.graphNodes, edges = agents ? model.agentGraphEdges : model.graphEdges;
      for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i].data.nodeType === event) nodes.splice(i, 1);
      model.variegatedCells = { enabled: !agents, faceLabels: [], palettes: [], sourceAttributeId: 'kind', facePatterns: {} };
      model.neighborhoods = [{ id: 'hood', name: 'hood', description: '', coords: [[0, 1], [1, 0]], margin: 1, tags: { 0: 'east' } }];
      model.bondAttributes = [{ id: 'bond', name: 'bond', description: '', type: 'integer', isModelAttribute: false, defaultValue: '0' }];
      model.attributes.push({ id: 'table', name: 'table', description: '', type: 'lookupTable', isModelAttribute: true, defaultValue: '0', rowKeySource: { kind: 'tagAttr', attributeId: 'sky' }, colKeySource: { kind: 'tagAttr', attributeId: 'sky' }, valueType: 'float', tableValues: {} });
      if (agents) model.agentMappings = [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }, { id: 'spawn', name: 'spawn', description: '', isAttributeToColor: false, brushKind: 'spawner' }];
      else model.mappings.push({ id: 'brush', name: 'brush', description: '', isAttributeToColor: false, redDescription: '', greenDescription: '', blueDescription: '' });
      M.setActiveGraphKind(agents ? 'agents' : 'cells');
      if (!M.isNodeAvailable(def, model)) continue;
      const at = (id, nodeType, config = {}) => nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
      const link = (source, out, target, into, cat) => edges.push({ id: `l${edges.length}`, source, target, sourceHandle: `output_${cat}_${out}`, targetHandle: `input_${cat}_${into}` });
      at('root', event, setup);
      const elements = { attributeId: type === 'getModelAttribute' ? 'level' : /ondAttribute/.test(type) ? 'bond' : /nteraction/.test(type) ? 'table' : agents ? 'e' : 'n', neighborhoodId: 'hood', indicatorId: 'evAcc', mappingId: 'look', tagIndex: 0, directionTag: 'E' };
      at('it', type, { ...def.defaultConfig, ...(def.defaultConfig?.expression === '' && { expression: 'a' }), ...Object.fromEntries(Object.entries(elements).filter(([k]) => k in (def.defaultConfig ?? {}))) });
      if (wired) for (const p of def.ports.filter(x => x.kind === 'input' && x.category === 'value' && !x.isArray)) { at(`one_${p.id}`, 'getConstant', { constType: 'integer', constValue: '1' }); link(`one_${p.id}`, 'value', 'it', p.id, 'value'); }
      if (wired) for (const p of def.ports.filter(x => x.kind === 'input' && x.isArray)) { at(`list_${p.id}`, 'getAllNeighborIndexes', { neighborhoodId: 'hood' }); link(`list_${p.id}`, 'indexes', 'it', p.id, 'value'); }
      const flowIn = def.ports.find(p => p.kind === 'input' && p.category === 'flow'), out = def.ports.find(p => p.kind === 'output' && p.category === 'value');
      if (flowIn) link('root', 'do', 'it', flowIn.id, 'flow');
      else if (out) {
        at('use', 'setIndicator', { indicatorId: 'evAcc' });
        link('root', 'do', 'use', 'do', 'flow');
        const part = { vector: ['breakVector', 'vector', 'x'], color: ['breakColor', 'color', 'r'] }[out.dataType];
        if (out.isArray) { at('part', 'arrayLength'); link('it', out.id, 'part', 'array', 'value'); link('part', 'length', 'use', 'value', 'value'); }
        else if (part) { at('part', part[0]); link('it', out.id, 'part', part[1], 'value'); link('part', part[2], 'use', 'value', 'value'); }
        else link('it', out.id, 'use', 'value', 'value');
      } else continue;
      const ask = X => (agents ? X.compileAgentGraph(nodes, edges, model, 0) : X.compileGraph(nodes, edges, model));
      const now = ask(M), raw = ask(Raw);
      rows.push({ where: `D ${type}${wired ? '' : ', nothing wired,'} under ${event}`, label: def.label, code: codeOf(now) ?? '', error: now.error ?? '', raw: codeOf(raw) ?? '', rawError: raw.error ?? '', mark: M.detectMisplacedNode('it', model).join(' ') });
    }
  }
  M.setActiveGraphKind('cells');
  // The names that a function neither has nor gets: asked of TypeScript, for all of them at once.
  const starts = [];
  let text = '';
  for (const r of rows) { starts.push(text.length); text += `(${r.raw || '0'});\n`; }
  const host = ts.createCompilerHost({}), file = host.getSourceFile.bind(host);
  host.getSourceFile = (name, v) => (name === 'all.js' ? ts.createSourceFile(name, text, v, true) : file(name, v));
  const program = ts.createProgram(['all.js'], { allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts'], types: [] }, host);
  for (const d of program.getSemanticDiagnostics(program.getSourceFile('all.js'))) {
    if (![2304, 2552, 2663].includes(d.code)) continue;   // "Cannot find name"
    let i = starts.findLastIndex(s => s <= d.start);
    (rows[i].missing ??= new Set()).add(text.slice(d.start, d.start + d.length));
  }
  for (const r of rows) {
    const missing = [...r.missing ?? []].join(', '), refused = r.error.includes(`"${r.label}" does not work `);
    check(r.where, !r.raw || r.rawError ? `it was not tested: ${r.rawError || 'no code'}`
      : missing && !refused ? `its function has no ${missing}, and it is not refused: ${r.error || 'accepted'}`
        : !missing && r.error ? `it would run, and is refused: ${r.error}`
          : refused && r.code ? 'it is refused, and its function is there'
            : !refused && r.code !== r.raw ? 'its function changed'
              : refused && !(r.mark && r.error.endsWith(r.mark)) ? `the editor says "${r.mark}", the compiler "${r.error}"` : '');
  }
  check('D enough nodes were tested', rows.length > 700 && rows.filter(r => r.missing).length > 100 ? '' : `only ${rows.length}, ${rows.filter(r => r.missing).length} of them refused`);
}

/** Section E. */
async function reports(M, check) {
  const spec = bare({ events: [{ on: 'cells', period: 1, phase: 0, do: [{ set: 'level', v: { e: 'a + 1', a: { m: 'level' } } }] }] });
  await start(M, modelOf(spec), { cellsWasm: false });
  const step = () => say({ type: 'step', count: 1, activeViewer: 'look', reqId: ++req }, 'stepped');
  globalThis.tellWorker({ type: 'updateModelAttrs', attrs: { level: 3 }, seq: 7 });
  const s = step();
  check('E a step reports the value and the last outside change', s.modelAttrs?.level === 4 && s.modelAttrsSeq === 7 ? '' : JSON.stringify([s.modelAttrs, s.modelAttrsSeq]));
  check('E only what rules set is reported', String(Object.keys(s.modelAttrs)) === 'level' ? '' : String(Object.keys(s.modelAttrs)));
  const saved = say({ type: 'getState' }, 'state');
  check('E a saved board knows its start', saved.modelAttrs.level === 4 && saved.startModelAttrs?.level === 3 ? '' : JSON.stringify([saved.modelAttrs, saved.startModelAttrs]));
  const back = say({ type: 'reset', activeViewer: 'look', reqId: ++req }, 'stepped');
  check('E Reset reports the start', back.modelAttrs?.level === 3 ? '' : JSON.stringify(back.modelAttrs));
  check('E at its start a board needs no other', say({ type: 'getState' }, 'state').startModelAttrs === undefined ? '' : 'it says one');
  globalThis.tellWorker({ type: 'setSimLayers', simulateCells: false, simulateAgents: true });
  step(); step();
  check('E events wait while the layer is frozen', say({ type: 'getState' }, 'state').modelAttrs.level === 3 ? '' : 'they ran');
  globalThis.tellWorker({ type: 'setSimLayers', simulateCells: true, simulateAgents: true });
  // Cells that are skipped still show a model attribute. From generation 2 on nothing but `level` changes.
  for (const cellsWasm of [false, true]) {
    await start(M, modelOf({ ...spec, sparse: true, step: [{ set: 'n', v: 0 }] }), { cellsWasm });
    const wrong = [];
    for (let g = 1; g <= 5; g++) {
      step();
      const { colors, modelAttrs } = say({ type: 'getState' }, 'state'), red = new Uint8ClampedArray(colors).filter((_, i) => i % 4 === 0);
      if (modelAttrs.level !== 1 + g || red.some(r => r !== modelAttrs.level)) wrong.push(`generation ${g}: level ${modelAttrs.level}, red ${red.join()}`);
    }
    check(`E skipped cells show the new value, ${cellsWasm ? 'WASM' : 'JS'}`, wrong.join('; '));
  }
  // Live: the rule changes while the model runs.
  const by = n => modelOf(bare({ events: [{ on: 'cells', period: 1, phase: 0, do: n ? [{ set: 'level', v: { e: 'a + min(b, 3)', a: { m: 'level' }, b: { i: 'sumM' } } }, { ind: 'evAcc', op: 'increment', v: n }] : [] }] }));
  for (const cellsWasm of [false, true]) {
    await start(M, by(0), { cellsWasm });
    const at = async () => { const s = step(); return JSON.stringify([s.generation, say({ type: 'getState' }, 'state').modelAttrs.level, s.indicators.evAcc, s.modelAttrs?.level]); };
    const quiet = await at();
    globalThis.tellWorker({ ...messageOf(M, by(1), { cellsWasm }), type: 'recompile' });
    await pause(30);
    const first = await at(), second = await at();
    globalThis.tellWorker({ ...messageOf(M, by(0), { cellsWasm }), type: 'recompile' });
    await pause(30);
    const after = await at();
    check(`E a rule added and removed while it runs, ${cellsWasm ? 'WASM' : 'JS'}`, [quiet, first, second, after].join() === '[1,1,3,null],[2,4,4,4],[3,6,5,6],[4,6,5,null]' ? '' : [quiet, first, second, after].join());
  }
  await start(M, modelOf(bare()), { cellsWasm: false });
  check('E a model without such rules reports nothing', 'modelAttrs' in step() ? 'it does' : '');
}

/** Section F: Rule Trace runs before a generation. The events of that generation may give
 *  the model attributes, and so a machine of the model, other values before the rule reads
 *  them. A trace that calls itself exact must say what the cell or agent really becomes. */
async function foretold(M, check, log) {
  const seen = { exact: 0, moved: 0, unsure: 0 };
  const watch = async (label, model, how, spec, generations, look = () => '') => {
    const its = structuredClone(model), { gridCells: cells, agents } = its.topologyMode;
    await start(M, its, how);
    globalThis.tellWorker({ type: 'updateModelAttrs', attrs: spec.start });
    say({ type: 'reset', activeViewer: 'look', reqId: ++req }, 'stepped');
    const c = cells ? M.compileGraph(its.graphNodes, its.graphEdges, its, { trace: true }) : null, a = agents ? M.compileAgentGraph(its.agentGraphNodes, its.agentGraphEdges, its, 0, { trace: true }) : null;
    const codes = M.traceCodesFromCompile(c, a), arrays = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array }, typeOf = id => [...its.attributes, ...its.agentAttributes].find(x => x.id === id).type;
    for (const kind of [cells && 'cell', agents && 'agent'].filter(Boolean)) {
      const at = kind === 'cell' ? 7 : 2;
      globalThis.tellWorker({ type: 'setTrace', target: kind === 'cell' ? { kind, idx: at } : { kind, id: at }, codes, breakpoints: [], states: [], everyGen: true });
      for (let g = 0; g < generations; g++) {
        const before = say({ type: 'getState' }, 'state').modelAttrs;
        globalThis.workerSays.length = 0;
        globalThis.tellWorker({ type: 'step', count: 1, activeViewer: 'look' });
        const t = globalThis.workerSays.find(m => m.type === 'trace' && m.root === (kind === 'cell' ? 'step' : 'agentBehaviour'));
        const s = say({ type: 'getState' }, 'state'), now = kind === 'cell' ? s.attributes : s.agents.attrs, moved = JSON.stringify(before) !== JSON.stringify(s.modelAttrs);
        if (!t) { check(`F ${label}, ${kind}`, `no trace: ${JSON.stringify(globalThis.workerSays.map(m => m.message ?? m.type))}`); return; }
        const event = globalThis.workerSays.find(m => m.type === 'trace' && /eriodic/.test(m.root));
        if (event?.approximate && event.approximateReason !== 'rng') { check(`F ${label}, ${kind}`, `an event is called approximate: ${event.approximateReason}`); return; }
        const wrong = look(t, before, s, c);
        if (wrong) { check(`F ${label}, ${kind}`, `generation ${t.gen}: ${wrong}`); return; }
        if (t.approximate) { seen.unsure++; continue; }
        seen.exact++;
        if (moved) seen.moved++;
        for (const [id, x] of Object.entries(now)) {
          const real = new arrays[typeOf(id)](x.buffer)[at], said = t.writes.find(w => w.index === at && w.param === `w_${id}`)?.value ?? t.snapshot[id];
          if (Number(said) !== real) { check(`F ${label}, ${kind}`, `generation ${t.gen}: ${id} becomes ${real}, the trace says ${said}`); return; }
        }
      }
      check(`F ${label}, ${kind}`, '');
    }
  };
  for (let seed = 0; seed < SHAPES.length; seed++) {
    const shape = SHAPES[seed], spec = randomSpec(seed, shape);
    await watch(nameOf(shape), modelOf(spec), { cellsWasm: shape.cells && seed % 2 === 1, agentsWasm: seed % 2 === 1 }, spec, 12);
  }
  // A machine of the cells that asks for the generation, for how many cells have a value, and
  // for the state of the machine of the model, which changes in this very generation.
  const spec = bare({ events: [{ on: 'cells', period: 1, phase: 0, do: [{ run: 'season' }] }], step: [{ run: 'season' }] });
  spec.machines[0].arrows = [{ from: 'A0', to: 'A1' }, { from: 'A1', to: 'A0' }];
  const model = modelOf(spec), kind = model.attributes.find(a => a.id === 'kind');
  const ask = [{ name: 'g', kind: 'generation' }, { name: 'n', kind: 'indicator', indicatorId: 'byKind', category: KINDS[0] }, { name: 's', kind: 'state', attributeId: 'season', stateId: model.attributes.find(a => a.id === 'season').diagram.states[1].id }];
  const arrow = (from, to, expression) => ({ id: `k${from}`, from: KINDS[from], check: { kind: 'formula', expression, inputs: ask }, exits: [{ id: `x${from}`, to: KINDS[to] }] });
  kind.diagram = { states: KINDS.map((id, i) => ({ id, x: i, y: 0 })), groups: [], arrows: [arrow(0, 1, 'g > 1 AND n > 0 AND s'), arrow(1, 2, 'g > 1 AND n = 0 AND s'), arrow(2, 0, 'g > 1 AND n = 0 AND NOT s')] };
  model.graphNodes.filter(n => n.data.nodeType === 'runStateMachine').at(-1).data.config.attributeId = 'season';
  const runs = model.graphNodes.filter(n => n.data.nodeType === 'runStateMachine'), under = n => { const e = model.graphEdges.find(x => x.target === n.id && x.targetHandle.includes('flow')); return model.graphNodes.find(x => x.id === e.source).data.nodeType; };
  runs.find(n => under(n) === 'step').data.config.attributeId = 'kind';
  let asked = 0, start0 = null;
  for (const cellsWasm of [false, true]) {
    await watch(`what a formula was asked with, ${cellsWasm ? 'WASM' : 'JS'}`, model, { cellsWasm }, spec, 14, (t, before, after, compiled) => {
      const table = compiled.trace.origin, run = M.machineRuns(t.events, id => M.resolveTraceOrigin(id, table), id => model.macroDefs.find(d => d.id === id)?.owner)[0];
      const holds = start0; // the board before this generation
      start0 = Array.from(new Int32Array(after.attributes.kind.buffer));
      if (!run || run.tested.length !== 1) return `${run?.tested.length ?? 'no'} arrows asked, want 1`;
      const got = Object.fromEntries([...run.tested[0].inputs].map(([k, v]) => [k, Number(v)]));
      const want = { g: t.gen, n: holds && t.gen > 0 ? holds.filter(k => k === 0).length : start0.filter(k => k === 0).length, s: after.modelAttrs.season };
      asked++;
      return JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort()) ? '' : `asked with ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
    });
  }
  // While it plays, the trace after a step is of the generation that comes next.
  await start(M, structuredClone(model), { cellsWasm: true });
  const c = M.compileGraph(model.graphNodes, model.graphEdges, model, { trace: true });
  globalThis.tellWorker({ type: 'setTrace', target: { kind: 'cell', idx: 7 }, codes: M.traceCodesFromCompile(c, null), breakpoints: [], states: [], everyGen: false });
  await pause(5);
  const wrong = [];
  for (let g = 1; g < 10; g++) {
    globalThis.workerSays.length = 0;
    globalThis.tellWorker({ type: 'step', count: 1, activeViewer: 'look' });
    const t = globalThis.workerSays.findLast(m => m.type === 'trace' && m.root === 'step'), s = say({ type: 'getState' }, 'state');
    const run = t && M.machineRuns(t.events, id => M.resolveTraceOrigin(id, c.trace.origin), id => model.macroDefs.find(d => d.id === id)?.owner)[0];
    const got = run && ['g', 'n', 's'].map(k => Number(run.tested[0]?.inputs.get(k))), want = [g, new Int32Array(s.attributes.kind.buffer).filter(k => k === 0).length, 1 - s.modelAttrs.season];
    if (String(got) !== String(want)) wrong.push(`${got}, want ${want}`);
  }
  check('F a trace after a step is of the next generation', wrong.join('; '));
  check('F enough was foretold', seen.moved > 30 && seen.unsure > 10 && asked === 28 ? '' : JSON.stringify({ ...seen, asked }));
  log(`      ${JSON.stringify(seen)}, ${asked} formulas`);
}

// ===========================================================================
// Negative controls
// ===========================================================================
const WORKER = 'src/simulator/engine/sim.worker.ts', VALUES = 'src/simulator/engine/ruleValues.ts', SCANS = 'src/modeler/vpl/compiler/graphScans.ts', MACHINES = 'src/modeler/vpl/compiler/stateMachines.ts';
const breaks = (what, hits, from, to, file = WORKER) => ({ what, hits, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('a trace reads the model attributes of before the events', 'F', 'attrs = r.modelAttrs ?? attrs;', ''),
  breaks('a trace calls itself exact although an event changes more', 'F', "return 'unknown';\n    attrs", 'continue;\n    attrs'),
  breaks('indicators are measured once per frame', 'A', 'setGeneration(generation + by); boardChanged();', 'setGeneration(generation + by); generationBegun = false;'),
  breaks('an edit does not measure again', 'A', "if (msg.type !== 'step') boardChanged();", ''),
  breaks('WASM does not get the new value', 'A', 'function shareModelAttrs(): void {\n  syncModelAttrsToMemory();', 'function shareModelAttrs(): void {'),
  breaks('the picture does not follow, sparse', 'E', "  colorsDirty = true;\n  sieColorDirtyAll = true;\n}", '  colorsDirty = true;\n}'),
  breaks('skipped cells do not show a changed indicator', 'A', '    sieColorDirtyAll = true;   // an Output Mapping may read it\n', ''),
  breaks('Reset keeps what rules did', 'A', 'Object.assign(cachedModelAttrs, startModelAttrs);', ''),
  breaks('a slider is not a start value', 'A', '        startModelAttrs[key] = val;\n', ''),
  breaks('a loaded board forgets its start', 'A', 'startModelAttrs = { ...cachedModelAttrs, ...msg.startModelAttrs };', 'startModelAttrs = { ...cachedModelAttrs };'),
  breaks('the cell step wipes what an event wrote', 'A', '(perGeneration(d) && !earlyWriteSlots.includes(i) ? [i] : [])', '(perGeneration(d) ? [i] : [])'),
  breaks('an event indicator does not start again', 'A', 'for (const i of eventPerGenSlots) cachedIndicators[i] = standaloneDefaults[i]!;', ''),
  breaks('sums count a board twice', 'A', 's.value = s.before + (generation === this.start ? 0 : measured);', 's.value += generation === this.start ? 0 : measured;', VALUES),
  breaks('sums count the start', 'A', '(generation === this.start ? 0 : measured)', 'measured', VALUES),
  breaks('the kept-up counts are read under the wrong name', 'A', 'sieLinkedFreq.get(m.of)?.get(m.held)', 'sieLinkedFreq.get(m.id)?.get(m.held)'),
  breaks('cells without the attribute are counted', 'A', 'if (has && !has(i)) continue;', '', VALUES),
  breaks('an event overwrites the cells of the one before', 'A', 'if (!wrote && p.cells && isSync) {', 'if (p.cells && isSync) {'),
  breaks('what an event did to cells is lost', 'A', '  if (!wrote) return ran;', '  if (ran) return ran;'),
  breaks('an asynchronous event gets the visit order as the generation', 'A', 'const eventArgs = (): unknown[] => buildLoopArgs();', 'const eventArgs = (): unknown[] => buildLoopArgs(true, undefined, true);'),
  breaks('events run in a frozen world', 'E', 'if (!generationCanAdvance()) {', 'if (false) {'),
  breaks('a changed rule keeps the old list of what to measure', 'E', "    case 'recompile': {", "    case 'recompile': {\n      delete (msg as { ruleUse?: unknown }).ruleUse;"),
  breaks('everything is reported', 'E', 'Object.fromEntries(ruleUse.sets.map(', 'Object.fromEntries(Object.keys(cachedModelAttrs).map('),
  breaks('the scan does not look into machines', 'A', 'const m = stateMachineView(model);\n  const computed', 'const m = model;\n  const computed', SCANS),
  breaks('the scan forgets the mappings and steps', 'A', 'for (const id of reads) eventReads.delete(id);', 'reads.clear();', SCANS),
  breaks('Set Attribute is accepted anywhere', 'C', "elsewhere.has(n.id) ? ONLY_IN_PERIODIC_EVENTS", 'false ? ONLY_IN_PERIODIC_EVENTS', 'src/modeler/vpl/compiler/modelAttrWrites.ts'),
  breaks('the bounds are not kept', 'A', '`Math.min(${Number(config._max)}, Math.max(${Number(config._min)}, ${typed}))`', 'typed', 'src/modeler/vpl/compiler/modelAttrWrites.ts'),
  breaks('a node is missing from the list for cells', 'D', "'getCellAttribute', 'updateAttribute', 'getCellPosition',", "'getCellAttribute', 'updateAttribute',", 'src/modeler/vpl/compiler/needsOne.ts'),
  breaks('a node too many in the list for cells', 'D', "'getCellAttribute', 'updateAttribute', 'getCellPosition',", "'getCellAttribute', 'updateAttribute', 'getCellPosition', 'getConstant',", 'src/modeler/vpl/compiler/needsOne.ts'),
  breaks('a misplaced node of the agents is not refused', 'D', 'if (why && failsWithoutAgent(initCode))', 'if (false)', 'src/modeler/vpl/compiler/compile.ts'),
  breaks('what only does nothing is refused too', 'D', 'if (why && failsWithoutAgent(code)) omErrors', 'if (why) omErrors', 'src/modeler/vpl/compiler/compile.ts'),
  breaks('the editor marks nothing', 'D', "return [...last[kind]!.issues.get(`${openMacro}/${nodeId}`) ?? []];", 'return [];', 'src/modeler/vpl/nodes/misplacedNodes.ts'),
];

async function controls(from, to) {
  let bad = 0;
  for (const c of CONTROLS.slice(from, to)) {
    let r;
    try { r = await suite(await load(c.edits), c.hits, () => {}, { untilOne: true }); } catch (e) { bad++; console.log(`FAIL  control: ${c.what} - ${e.message.split('\n')[0]}`); continue; }
    if (r.failed.length === 0 || r.passed === 0) { bad++; console.log(`FAIL  control: ${c.what} => the suite still PASSED (${r.passed} passed)`); } else console.log(`  ok  control: ${c.what} => ${r.failed.length} checks FAIL`);
  }
  return bad;
}

// ===========================================================================
// Parts run side by side, each in its own process.
// ===========================================================================
const partArg = process.argv.find(a => a.startsWith('--part='))?.slice(7);
if (partArg) {
  const [kind, a, b] = partArg.split(':');
  let bad;
  if (kind === 'Z') bad = await controls(+a, +b);
  else {
    const r = await suite(await load(), kind.split(''), console.log, a ? { random: [+a, +b] } : {});
    bad = r.failed.length;
    console.log(`${r.passed} checks passed, ${bad} failed  (${partArg})`);
    if (WRITE && written.length) writeFileSync(join(WRITE, `model-machines-${partArg.replace(/:/g, '-')}.json`), JSON.stringify(written));
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(bad === 0 ? 0 : 1);
}
rmSync(dir, { recursive: true, force: true });
if (WRITE) mkdirSync(WRITE, { recursive: true });
const slice = (kind, n, parts) => Array.from({ length: parts }, (_, i) => `${kind}:${Math.floor((i * n) / parts)}:${Math.floor(((i + 1) * n) / parts)}`);
const queue = [...slice('A', RANDOM, 3), 'BCDEF', ...(WRITE ? [] : slice('Z', CONTROLS.length, 4))];
let failures = 0;
const lane = async () => {
  for (let part = queue.shift(); part; part = queue.shift()) {
    const out = [];
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--part=${part}`, ...(WRITE ? ['--write', WRITE] : [])]);
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => out.push(d));
    const code = await new Promise(done => child.on('close', done));
    process.stdout.write(Buffer.concat(out));
    if (code !== 0) failures++;
  }
};
await Promise.all(Array.from({ length: 2 }, lane));
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} PARTS FAILED`);
process.exit(failures === 0 ? 0 : 1);
