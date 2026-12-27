// STATE MACHINES — the generated rule against an INDEPENDENT interpreter.
//
// WHY THIS EXISTS: a Run State Machine node is rewritten into ordinary nodes before
// any compiler sees it (`stateMachines.ts`), so JS and WASM agreeing proves nothing
// about the ORDER of what runs: both run the same generated nodes. Here a machine is
// written once as a small plain description. `modelOf` turns it into a model file (a
// diagram plus the graphs it owns); `interpret` runs the description itself, from the
// rules in docs/areas/state-machines.md. They share nothing but the description.
//
//   A — hand-written machines, each about some rules; every state must be visited.
//   B — random machines, fixed seed. A and B: cells and agents, JS and WASM,
//       synchronous and asynchronous, 2D and 3D, every attribute, every generation.
//   C — chance: JS and WASM draw the same numbers, at the rate the formula asks for.
//   D — what is refused, and that the message names the state or arrow.
//   E — every pass that scans a graph before compiling it sees inside a machine.
//   F — the list of nodes a check may contain, against the node registry.
//   Z — NEGATIVE CONTROLS, always run: the same suite over a source mutated in memory
//       must FAIL, in the section named.
//
// Run from the repo root:  node scripts/verify-state-machines.mjs
//   --write <dir>   also write the models of A and B, for a run on a real graphics card
//                   (state-machine-gpu-page.mjs)
import { build } from 'esbuild';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import { availableParallelism, tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { RADIUS, interpret } from './state-machine-interpreter.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-sm-'));
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ENTRY = `
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel, isAgentGraphWebGPUSupported } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, instantiateAgentWasm, buildAgentLayoutExtras, isAgentGraphWasmSupported } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { buildAgentAbiArgs } from './src/modeler/vpl/compiler/agentAbi.ts';
export { createAgentStore, computeAgentMaxHashBins, buildSpatialHash, seedAgents, formBond, divideAgent } from './src/simulator/engine/agentEngine.ts';
export { compileOverseerGraph } from './src/modeler/vpl/compiler/overseer/compile.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
export { getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
export { isNodeAvailable, detectMissingConfig } from './src/modeler/vpl/nodes/nodeValidation.ts';
export { withStateMachines, stateMachineView, ALLOWED_IN_CHECK } from './src/modeler/vpl/compiler/stateMachines.ts';
export { resolveAgentFieldGates } from './src/model/agentFieldGating.ts';
export { gridWebgpuBlockers, resolveEngines } from './src/model/engineResolution.ts';
export { describeGenerationPipeline } from './src/model/generationPipeline.ts';
export { diagnoseTargets } from './src/model/targetDiagnosis.ts';
export { inferAgentProfile } from './src/model/agentCapabilities.ts';
export { agentGraphReadsEngineDensity } from './src/modeler/vpl/compiler/densityExpand.ts';
export { dividePartitionTableForModel } from './src/modeler/vpl/compiler/dividePartition.ts';
export { agentGraphUsesBondRequests } from './src/modeler/vpl/compiler/bondRequestQueue.ts';
export { cellUsesGeneration, agentUsesGeneration } from './src/modeler/vpl/compiler/generationUse.ts';
export { hasGlyphsInModel } from './src/modeler/vpl/compiler/glyphsUsage.ts';
export { analyzeGeometryTaint } from './src/modeler/vpl/compiler/geometryTaint.ts';
export { agentGraphUsesField, rulesReadComputedIndicators } from './src/modeler/vpl/compiler/graphScans.ts';
`;

/** Bundle the shipped modules, optionally with in-memory source edits. */
let seq = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${seq++}.mjs`);
  const applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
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
          return { contents: src, loader: path.endsWith('x') ? 'tsx' : 'ts' };
        });
      },
    }],
  });
  if (applied.size !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// ===========================================================================
// The description of a rule
//
//   machine  { id, states: [{ name, in?, enter?, while?, leave? }],
//              groups: [{ name, in?, start?, enter?, while?, leave? }], arrows: [...], sub? }
//   arrow    { from, to, do?, always | if: TEST | graph: TREE }            one exit
//            { from, exits: [{ to, do? }], graph: TREE | answers: [TEST] } several
//   TREE     { if: TEST, then?: TREE, else?: TREE } | { exit: k } | { repeat, sum, then: TREE } | { both: [TREE, TREE] }
//            | { each: n, then: TREE } (inside a loop) | { join: TEST, then: TREE } (both answers lead to the same nodes)
//   TEST     [op, READING, number] | { all: [TEST] } | { any: [TEST] } | { not: TEST } | { is: [machine, state or group] }
//   READING  'attribute' | { nbr: attribute, op, v } | { near: attribute?, op, v } | { bonded: ... }
//            | { model: id } | { ind: id } | { random: [min, max] } | { total: true } (what `repeat` summed)
//   ACTIONS  list of { set, v } | { add, v } | { copy, from } | { run, changed?: ACTIONS }
//            | { when: TEST, do: ACTIONS } | { macro: ACTIONS } | { divide: true }
//            | { join: TEST, yes: ACTIONS, no: ACTIONS } (both branches lead to the next action)
// ===========================================================================

// ---------------------------------------------------------------------------
// 1. Description → model file
// ---------------------------------------------------------------------------
const flowPort = (id, internal) => ({ portId: id, label: id, dataType: 'any', category: 'flow', internalNodeId: internal, internalPortId: id });
function graphWriter(prefix) {
  let k = 0;
  const nodes = [], edges = [];
  const w = {
    nodes, edges,
    node: (nodeType, config = {}) => {
      const n = { id: `${prefix}${k++}`, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } };
      nodes.push(n);
      return n.id;
    },
    wire: (cat, from, to) => edges.push({ id: `${prefix}e${k++}`, source: from[0], target: to[0], sourceHandle: `output_${cat}_${from[1]}`, targetHandle: `input_${cat}_${to[1]}` }),
    value: (from, id, port) => w.wire('value', from, [id, port]),
    flow: (from, id, port) => { if (from) w.wire('flow', from, [id, port]); },
  };
  return w;
}
const AND = { '>=': 1, '<=': 1 };
const COUNT_OP = { '==': 'equals', '!=': 'notEquals', '>': 'greater', '<': 'lesser' };

function modelOf(rule, opts) {
  const { agents, sync, d3, attrs, machines } = opts;
  const macroDefs = [];
  let macros = 0;
  const machine = id => machines.find(m => m.id === id);
  const elementId = (mid, name) => {
    const m = machine(mid);
    return m.states.some(s => s.name === name) ? `${mid}_s_${name}` : `${mid}_g_${name}`;
  };

  // --- values, as nodes ---
  const reading = (g, r) => {
    const count = (list, nodeType, cfg) => {
      const at = g.node(nodeType, cfg);
      if (list) g.value(list, at, 'agents');
      const c = g.node('groupCounting', { operation: COUNT_OP[r.op] });
      g.value([at, 'values'], c, 'values');
      g.value([g.node('getConstant', { constType: 'integer', constValue: String(r.v) }), 'value'], c, 'compare');
      return [c, 'count'];
    };
    const among = (list, id) => {
      if (id !== true) return count(list, 'getAgentsAttribute', { attributeId: id });
      const len = g.node('arrayLength');
      g.value(list, len, 'array');
      return [len, 'length'];
    };
    if (typeof r === 'string') return [g.node('getCellAttribute', { attributeId: r }), 'value'];
    if (r.nbr) return count(null, 'getNeighborsAttribute', { neighborhoodId: 'hood', attributeId: r.nbr });
    if (r.near) return among([g.node('getNearbyAgents', { _port_radius: String(RADIUS) }), 'agents'], r.near);
    if (r.bonded) return among([g.node('getBondedAgents'), 'agents'], r.bonded);
    if (r.model) return [g.node('getModelAttribute', { attributeId: r.model }), 'value'];
    if (r.ind) return [g.node('getIndicator', { indicatorId: r.ind }), 'value'];
    if (r.random) return [g.node('getRandom', { randomType: 'float', _port_min: String(r.random[0]), _port_max: String(r.random[1]) }), 'value'];
    return [g.node('getVariable', { variableId: 'total' }), 'value'];
  };
  /** A test as nodes: comparisons and gates on purpose, never the formula node the
   *  generator itself uses, so the two do not lean on the same thing. */
  const test = (g, t) => {
    if (Array.isArray(t)) {
      const c = g.node('statement', { operation: t[0], compareType: 'numerical', _port_y: String(t[2]) });
      g.value(reading(g, t[1]), c, 'x');
      return [c, 'result'];
    }
    if (t.is) return [g.node('isInState', { attributeId: t.is[0], stateId: elementId(...t.is) }), 'result'];
    if (t.not) {
      const n = g.node('logicOperator', { operation: 'NOT' });
      g.value(test(g, t.not), n, 'a');
      return [n, 'result'];
    }
    return (t.all ?? t.any).map(x => test(g, x)).reduce((a, b) => {
      const n = g.node('logicOperator', { operation: t.all ? 'AND' : 'OR' });
      g.value(a, n, 'a');
      g.value(b, n, 'b');
      return [n, 'result'];
    });
  };

  // --- actions, as a chain of flow ---
  const actions = (g, from, list) => {
    let at = from;
    const step = (id, port, out) => { g.flow(at, id, port); at = [id, out]; };
    for (const a of list) {
      if (a.set) step(g.node('setAttribute', { attributeId: a.set, _port_value: String(a.v) }), 'do', 'next');
      else if (a.add) step(g.node('updateAttribute', { attributeId: a.add, operation: a.v < 0 ? 'decrement' : 'increment', _port_value: String(Math.abs(a.v)) }), 'do', 'next');
      else if (a.copy) {
        const s = g.node('setAttribute', { attributeId: a.copy });
        g.value(reading(g, a.from), s, 'value');
        step(s, 'do', 'next');
      } else if (a.when) {
        const c = g.node('conditional');
        g.value(test(g, a.when), c, 'condition');
        const s = g.node('sequence', {});
        step(s, 'do', 'then');
        g.flow([s, 'first'], c, 'check');
        actions(g, [c, 'then'], a.do);
      } else if (a.run) {
        const r = g.node('runStateMachine', { attributeId: a.run });
        step(r, 'do', 'next');
        if (a.changed) {
          const c = g.node('conditional'), s = g.node('sequence', {});
          g.value([r, 'justChanged'], c, 'condition');
          step(s, 'do', 'then');
          g.flow([s, 'first'], c, 'check');
          actions(g, [c, 'then'], a.changed);
        }
      } else if (a.macro) {
        const id = `user${macros++}`;
        const inner = graphWriter(`${id}_`);
        const start = inner.node('macroInput', { macroDefId: id }), end = inner.node('macroOutput', { macroDefId: id });
        inner.flow(actions(inner, [start, 'do'], a.macro), end, 'next');
        macroDefs.push({ id, name: id, nodes: inner.nodes, edges: inner.edges, exposedInputs: [flowPort('do', start)], exposedOutputs: [flowPort('next', end)] });
        step(g.node('macro', { macroDefId: id }), 'do', 'next');
      } else if (a.join) {
        const c = g.node('conditional'), s = g.node('sequence', {});
        g.flow(at, c, 'check');
        g.value(test(g, a.join), c, 'condition');
        for (const [port, list] of [['then', a.yes], ['else', a.no]]) g.flow(actions(g, [c, port], list), s, 'do');
        at = [s, 'first'];
      } else if (a.divide) step(g.node('divideAgent', { partition: 'tension', daughterBond: 'auto', _port_asymmetry: '0.5' }), 'do', 'next');
      else throw new Error(`action ${JSON.stringify(a)}`);
    }
    return at;
  };

  // --- a check drawn as a graph ---
  const tree = (g, from, t, exit) => {
    if (!t) return;
    if (t.exit !== undefined) { exit(from, t.exit); return; }
    if (t.both) {
      const s = g.node('sequence', {});
      g.flow(from, s, 'do');
      tree(g, [s, 'first'], t.both[0], exit);
      tree(g, [s, 'then'], t.both[1], exit);
      return;
    }
    if (t.each) {
      const loop = g.node('loop', { mode: 'count', _port_count: String(t.each) });
      g.flow(from, loop, 'do');
      tree(g, [loop, 'body'], t.then, exit);
      return;
    }
    if (t.join) {
      const c = g.node('conditional'), s = g.node('sequence', {});
      g.flow(from, c, 'check');
      g.value(test(g, t.join), c, 'condition');
      g.flow([c, 'then'], s, 'do');
      g.flow([c, 'else'], s, 'do');
      tree(g, [s, 'first'], t.then, exit);
      return;
    }
    if (t.repeat) {
      const zero = g.node('setVariable', { variableId: 'total', _port_value: '0' });
      const loop = g.node('loop', { mode: 'count', _port_count: String(t.repeat) });
      const sum = g.node('arithmeticOperator', { operation: '+' }), store = g.node('setVariable', { variableId: 'total' });
      g.flow(from, zero, 'do');
      g.flow([zero, 'next'], loop, 'do');
      g.value(reading(g, { total: true }), sum, 'x');
      g.value(reading(g, t.sum), sum, 'y');
      g.value([sum, 'result'], store, 'value');
      g.flow([loop, 'body'], store, 'do');
      tree(g, [loop, 'next'], t.then, exit);
      return;
    }
    const c = g.node('conditional');
    g.flow(from, c, 'check');
    g.value(test(g, t.if), c, 'condition');
    tree(g, [c, 'then'], t.then, exit);
    tree(g, [c, 'else'], t.else, exit);
  };

  // --- a formula: a comparison is either inside an input or in the text ---
  const formula = t => {
    const inputs = [];
    const name = x => { inputs.push({ name: `v${inputs.length}`, ...x }); return `v${inputs.length - 1}`; };
    const pass = r => ({ op: r.op, value: String(r.v) });
    const input = r => {
      if (typeof r === 'string') return { kind: 'attribute', attributeId: r };
      if (r.nbr) return { kind: 'neighborCount', neighborhoodId: 'hood', attributeId: r.nbr, test: pass(r) };
      const many = r.near ?? r.bonded;
      if (many) return { kind: 'agentCount', among: r.near ? 'nearby' : 'bonded', ...(r.near ? { radius: String(RADIUS) } : {}), ...(many === true ? {} : { attributeId: many, test: pass(r) }) };
      if (r.model) return { kind: 'modelAttribute', attributeId: r.model };
      if (r.ind) return { kind: 'indicator', indicatorId: r.ind };
      return { kind: 'random', min: String(r.random[0]), max: String(r.random[1]) };
    };
    const text = x => {
      if (Array.isArray(x)) {
        const single = typeof x[1] === 'string' || x[1].model;
        if (single && inputs.length % 2 === 0) return name({ ...input(x[1]), test: { op: x[0], value: String(x[2]) } });
        return `${name(input(x[1]))} ${x[0]} ${x[2]}`;
      }
      if (x.is) return name({ kind: 'state', attributeId: x.is[0], stateId: elementId(...x.is) });
      if (x.not) return `NOT (${text(x.not)})`;
      return `(${(x.all ?? x.any).map(text).join(x.all ? ' AND ' : ' OR ')})`;
    };
    const expression = text(t);
    return { kind: 'formula', expression, inputs };
  };

  const own = (mid, role, element, fill, exits = []) => {
    const id = `own_${mid}_${role}_${element}`;
    const g = graphWriter(`${id}_`);
    const start = g.node('macroInput', { macroDefId: id }), end = g.node('macroOutput', { macroDefId: id });
    const outputs = fill(g, [start, 'do'], end);
    macroDefs.push({
      id, name: id, nodes: g.nodes, edges: g.edges, exposedInputs: [flowPort('do', start)],
      exposedOutputs: exits.map(x => (outputs === 'value' ? { portId: x, label: x, dataType: 'bool', category: 'value', internalNodeId: end, internalPortId: x } : flowPort(x, end))),
      owner: { attributeId: mid, elementId: element, role },
    });
  };
  const diagramOf = m => {
    const hooks = (x, id) => {
      for (const role of ['enter', 'while', 'leave']) if (x[role]) own(m.id, role, id, (g, from) => { actions(g, from, x[role]); });
    };
    const states = m.states.map((s, i) => {
      const id = `${m.id}_s_${s.name}`;
      hooks(s, id);
      return { id, x: i, y: 0, ...(s.in ? { groupId: `${m.id}_g_${s.in}` } : {}) };
    });
    const groups = (m.groups ?? []).map(x => {
      const id = `${m.id}_g_${x.name}`;
      hooks(x, id);
      return { id, name: x.name, ...(x.in ? { parentId: `${m.id}_g_${x.in}` } : {}), ...(x.start ? { initialStateId: `${m.id}_s_${x.start}` } : {}), x: 0, y: 0, w: 1, h: 1 };
    });
    const arrows = m.arrows.map((a, i) => {
      const id = `${m.id}_a${i}`;
      const exits = (a.exits ?? [{ to: a.to, do: a.do }]).map((x, k) => {
        if (x.do) own(m.id, 'action', `${id}_x${k}`, (g, from) => { actions(g, from, x.do); });
        return { id: `${id}_x${k}`, to: elementId(m.id, x.to) };
      });
      const ports = exits.map(x => x.id);
      if (a.graph) own(m.id, 'check', id, (g, from, end) => { tree(g, from, a.graph, (at, k) => g.flow(at, end, ports[k])); }, ports);
      if (a.answers) own(m.id, 'check', id, (g, _from, end) => { a.answers.forEach((t, k) => g.value(test(g, t), end, ports[k])); return 'value'; }, ports);
      const check = a.always ? { kind: 'always' } : a.if ? formula(a.if) : { kind: 'graph' };
      return { id, from: elementId(m.id, a.from), check, exits };
    });
    return { states, groups, arrows };
  };

  const main = graphWriter('n');
  actions(main, [main.node(agents ? (opts.root ?? 'behaviourStep') : 'step', opts.root ? { period: 1, phase: 0 } : {}), 'do'], rule);
  const all = [
    ...attrs.map(a => ({ id: a.id, name: a.id, type: a.type, defaultValue: '0', description: '', isModelAttribute: false })),
    ...machines.map(m => ({
      id: m.id, name: `${m.id}!`, type: 'tag', tagOptions: m.states.map(s => s.name), defaultValue: '0', description: '', isModelAttribute: false,
      ...(m.sub ? { parentAttributeId: m.sub[0], parentValues: m.sub[1].map(String), undefinedValue: '0' } : {}),
      diagram: diagramOf(m),
    })),
  ];
  const total = { id: 'total', name: 'total', kind: 'scalar', dataType: 'float', initialValue: '0' };
  const hood = d3 ? [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]] : [[-1, 0], [0, -1], [0, 1], [1, 0]];
  const [W, H] = agents ? [20, 20] : [7, 5], D = d3 ? (agents ? 8 : 3) : 1;
  return {
    schemaVersion: 2,
    properties: {
      name: 'state machines', author: '', goal: '', description: '', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: sync ? 'synchronous' : 'asynchronous',
      asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: D, dimension: d3 ? '3d' : '2d', useWasm: true, tags: [],
    },
    topologyMode: { gridCells: !agents, agents: !!agents },
    ...(agents ? { centerBased: {
      enabled: true, maxAgents: 600, maxBonds: 4, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 2,
      agentUpdateMode: sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'manual', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: false },
    } } : {}),
    attributes: [
      ...(agents ? [] : all),
      { id: 'limit', name: 'limit', type: 'integer', defaultValue: '5', description: '', isModelAttribute: true },
    ],
    agentAttributes: agents ? all : [], bondAttributes: [],
    neighborhoods: [{ id: 'hood', name: 'hood', description: '', coords: d3 ? [] : hood, ...(d3 ? { coords3d: hood } : {}), margin: 1, tags: {} }],
    mappings: [], agentMappings: [],
    indicators: [{ id: 'level', name: 'level', kind: 'standalone', dataType: 'integer', defaultValue: '3', accumulationMode: 'accumulated', watched: true }],
    variables: agents ? [] : [total], agentVariables: agents ? [total] : [],
    graphNodes: agents ? [] : main.nodes, graphEdges: agents ? [] : main.edges,
    agentGraphNodes: agents ? main.nodes : [], agentGraphEdges: agents ? main.edges : [],
    overseerGraphNodes: [], overseerGraphEdges: [], macroDefs, presets: [],
  };
}

// ---------------------------------------------------------------------------
// 2. The interpreter: the same description, from the rules alone
// ---------------------------------------------------------------------------
// Lives in state-machine-interpreter.mjs.

// ---------------------------------------------------------------------------
// 3. Running the compiled rule
// ---------------------------------------------------------------------------
const TYPES = { integer: Int32Array, tag: Int32Array, float: Float64Array };
/** Starting values: spread out, so entities do not move in step. */
const START = (a, i) => (a.start ? a.start(i) : 0);

async function runCells(M, model, spec, opts, generations) {
  const { sync } = opts;
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties;
  const N = W * H * D;
  const all = [...spec.attrs, ...spec.machines.map(m => ({ id: m.id, type: 'tag', start: m.start }))];
  const hood = model.neighborhoods[0], coords = hood.coords3d ?? hood.coords.map(c => [0, ...c]), K = coords.length;
  const nbr = new Int32Array(N * K);
  for (let i = 0; i < N; i++) {
    const l = Math.floor(i / (W * H)), r = Math.floor((i % (W * H)) / W), c = i % W;
    coords.forEach(([dl, dr, dc], k) => { nbr[i * K + k] = ((l + dl + D) % D) * W * H + ((r + dr + H) % H) * W + ((c + dc + W) % W); });
  }
  const world = { nbr: i => Array.from(nbr.subarray(i * K, i * K + K)) };

  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  if (js.error) return `JS: ${js.error}`;
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(js.stepCode)[1].split(',').map(s => s.trim()).filter(Boolean);
  const fn = (0, eval)(js.stepCode);
  const layout = M.computeLayoutFromModel(model);
  const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
  if (wasm.error) return `WASM: ${wasm.error}`;
  const gpu = M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  if (sync && gpu.error) return `WebGPU: ${gpu.error}`;
  const mem = new WebAssembly.Memory({ initial: layout.pages });
  const env = { mem, pow: Math.pow, exp: Math.exp, log: Math.log, sin: Math.sin, cos: Math.cos, tan: Math.tan, tanh: Math.tanh, fmod: (a, b) => a % b };
  const { instance } = await WebAssembly.instantiate(wasm.bytes, { env });
  new Int32Array(mem.buffer, layout.nbrIndexOffset.hood, N * K).set(nbr);
  if (layout.modelAttrOffset.limit !== undefined) new Float64Array(mem.buffer, layout.modelAttrOffset.limit, 1)[0] = 5;
  if (layout.indicatorOffset.level !== undefined) new Float64Array(mem.buffer, layout.indicatorOffset.level, 1)[0] = 3;
  new Int32Array(mem.buffer, layout.orderOffset, N).set(Int32Array.from({ length: N }, (_, i) => i));
  const fresh = () => Object.fromEntries(all.map(a => [a.id, TYPES[a.type].from({ length: N }, (_, i) => START(a, i))]));
  let want = fresh(), inJs = fresh();
  const wasmRead = a => new TYPES[a.type](mem.buffer, layout.attrReadOffset[a.id], N);
  const wasmWrite = a => new TYPES[a.type](mem.buffer, layout.attrWriteOffset[a.id], N);
  for (const a of all) wasmRead(a).set(want[a.id]);
  const copy = v => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.slice()]));
  /** The engine clears a sub-attribute whose parent has another value, before the step. */
  const scrub = (parents, target) => {
    for (const m of spec.machines) if (m.sub) for (let i = 0; i < N; i++) if (!m.sub[1].includes(parents[m.sub[0]][i])) target[m.id][i] = 0;
  };
  const visited = new Set();
  const trail = [];
  for (let g = 0; g < generations; g++) {
    const w = sync ? copy(inJs) : inJs, expected = sync ? copy(want) : want;
    if (sync) scrub(want, expected);
    else { scrub(want, want); scrub(inJs, inJs); const v = Object.fromEntries(all.map(a => [a.id, wasmRead(a)])); scrub(v, v); }
    const bag = {
      total: N, W, H, D, WH: W * H, modelAttrs: { limit: 5 }, colors: new Uint8ClampedArray(N * 4), activeViewer: '', _indicators: [3], _linkedResults: {},
      _rngState: new Uint32Array([g + 1]), _stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(0), glyphColors: new Uint32Array(0),
      order: Int32Array.from({ length: N }, (_, i) => i), _skipped: new Uint8Array(N), _generation: g,
    };
    for (const a of all) { bag[`r_${a.id}`] = inJs[a.id]; bag[`w_${a.id}`] = w[a.id]; }
    for (const p of params) if (!(p in bag)) bag[p] = /Sz|size/i.test(p) ? K : nbr;
    fn(...params.map(p => bag[p]));
    inJs = w;
    new Uint32Array(mem.buffer, layout.rngStateOffset, 1)[0] = g + 1;
    instance.exports.step(N);
    interpret(spec.rule, spec.machines, want, expected, N, world).visited.forEach(x => visited.add(x));
    want = expected;
    for (const a of all) {
      const inWasm = wasmWrite(a);
      for (let i = 0; i < N; i++) {
        if (inJs[a.id][i] !== want[a.id][i]) return `JS, generation ${g}, cell ${i}, ${a.id} = ${inJs[a.id][i]}, want ${want[a.id][i]}`;
        if (inWasm[i] !== want[a.id][i]) return `WASM, generation ${g}, cell ${i}, ${a.id} = ${inWasm[i]}, want ${want[a.id][i]}`;
      }
      wasmRead(a).set(inWasm);
    }
    if (WRITE) trail.push(all.map(a => Array.from(want[a.id])));
  }
  return { visited, births: 0, attrs: all.map(a => [a.id, a.type]), start: all.map(a => Array.from(fresh()[a.id])), trail };
}

async function runAgents(M, model, spec, opts, generations) {
  const { sync } = opts;
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties;
  const cfg = model.centerBased;
  const all = [...spec.attrs, ...spec.machines.map(m => ({ id: m.id, type: 'tag', start: m.start }))];
  const wasmR = M.compileAgentGraphWasmForModel(model);
  if (wasmR.error || wasmR.bytes.length === 0) return `WASM: ${wasmR.error}`;
  const jsR = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const code = opts.root ? jsR.behaviourCode : jsR.behaviourCode;
  if (jsR.error || !code) return `JS: ${jsR.error}`;
  if (!M.isAgentGraphWebGPUSupported(model)) return 'WebGPU: not supported';
  const jsFn = (0, eval)(code);
  const specs = all.map(a => ({ id: a.id, type: a.type, defaultValue: 0 }));
  const extras = { ...M.buildAgentLayoutExtras(model), fieldTotal: W * H * D, syncAttrs: sync };
  const common = { syncAttrs: sync, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
  const A = M.createAgentStore(cfg, specs, { wasmBacked: false, ...common });
  const B = M.createAgentStore(cfg, specs, { wasmBacked: true, maxHashBins: wasmR.layout.maxHashBins, layoutExtras: extras, ...common });
  const n0 = 25;
  for (const s of [A, B]) {
    s.worldWidth = W; s.worldHeight = H; s.worldDepth = D;
    M.seedAgents(s, Array.from({ length: n0 }, (_, i) => ({ x: 4 + (i % 5) * 1.1, y: 4 + Math.floor(i / 5) * 1.1, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 })), 0.5);
    for (let i = 0; i < n0; i++) M.formBond(s, i, (i + 1) % n0, 1, 1);
    for (const a of all) for (let i = 0; i < n0; i++) { s.attrRead[a.id][i] = START(a, i); s.attrWrite[a.id][i] = START(a, i); }
  }
  const inst = await M.instantiateAgentWasm(wasmR.bytes, B.memory);
  const L = B.layout, buf = () => B.memory.buffer;
  const list = s => Object.fromEntries(all.map(a => [a.id, Array.from(s.attrRead[a.id].subarray(0, s.highWater))]));
  let want = list(A);
  const first = all.map(a => want[a.id].slice());
  const bins = M.computeAgentMaxHashBins(W, H, D, 1.5, 0.5, 2);
  const visited = new Set(), trail = [];
  let births = 0;
  for (let g = 0; g < generations; g++) {
    for (const s of [A, B]) {
      s.divideRequest.fill(0);
      if (sync) for (const a of all) if (s.attrRead[a.id] !== s.attrWrite[a.id]) s.attrWrite[a.id].set(s.attrRead[a.id]);
    }
    const hash = M.buildSpatialHash(A, 2, W, H, D, true, bins);
    const rngState = new Uint32Array([g + 1]);
    const shape = { is3d: D > 1, agentAttrs: A.attrSpecs, fieldAttrs: [], hasLookupTables: false, bondAttrs: A.bondAttrSpecs, usesGeneration: true, gates: A.fieldGates };
    jsFn(...M.buildAgentAbiArgs('loop', shape, A, {
      hash, emptyI32: new Int32Array(0), modelAttrs: { limit: 5 }, viewer: '', indicators: new Float64Array([3]), rngState, stopFlag: new Uint32Array(1),
      glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1), lookupTables: {}, width: W, height: H, total: W * H * D, torus: true, fieldArray: () => undefined, generation: g,
    }));
    new Uint32Array(buf(), L.rngStateOffset, 1)[0] = g + 1;
    new Float64Array(buf(), L.generationOffset, 1)[0] = g;
    if (L.modelAttrOffset.limit !== undefined) new Float64Array(buf(), L.modelAttrOffset.limit, 1)[0] = 5;
    if (L.indicatorCount > 0) new Float64Array(buf(), L.indicatorsOffset, L.indicatorCount)[0] = 3;
    const nb = hash.nBinsX * hash.nBinsY * hash.nBinsZ;
    new Int32Array(buf(), L.hashBinStartOffset, nb + 1).set(hash.binStart.subarray(0, nb + 1));
    new Int32Array(buf(), L.hashBinAgentsOffset, hash.binStart[nb]).set(hash.binAgents.subarray(0, hash.binStart[nb]));
    inst.behaviour(B.highWater, 1, hash.nBinsX, hash.nBinsY, hash.nBinsZ, hash.binSizeX, hash.binSizeY, hash.binSizeZ, W, H, D, 1, hash.originX, hash.originY, hash.originZ);

    const n = A.highWater;
    const gap = (p, q, size) => { const d = Math.abs(p - q); return Math.min(d, size - d); };
    const ids = Array.from({ length: n }, (_, i) => i);
    const world = {
      near: i => ids.filter(j => j !== i && Math.hypot(gap(A.x[i], A.x[j], W), gap(A.y[i], A.y[j], H), D > 1 ? gap(A.z[i], A.z[j], D) : 0) <= RADIUS),
      bonded: i => Array.from({ length: A.bondCount[i] }, (_, k) => A.bondPartner[i * A.maxBonds + k]),
    };
    const expected = sync ? structuredClone(want) : want;
    const out = interpret(spec.rule, spec.machines, want, expected, n, world);
    out.visited.forEach(x => visited.add(x));
    want = expected;
    for (const [label, s] of [['JS', A], ['WASM', B]]) {
      if (sync) {
        // Copy, not swap: a WASM store's offsets are fixed.
        for (const a of all) s.attrRead[a.id].set(s.attrWrite[a.id]);
      }
      for (const a of all) for (let i = 0; i < n; i++) if (s.attrRead[a.id][i] !== want[a.id][i]) return `${label}, generation ${g}, agent ${i}, ${a.id} = ${s.attrRead[a.id][i]}, want ${want[a.id][i]}`;
      const asked = ids.filter(i => s.divideRequest[i] > 0);
      if (asked.join() !== out.divided.join()) return `${label}, generation ${g}: agents ${asked} asked to divide, want ${out.divided}`;
      for (const i of asked) {
        if (s.highWater >= 500) continue;
        const j = M.divideAgent(s, i, 1, 0, 0, 0.5, 1, true, W, H, D);
        if (j < 0) return `${label}: agent ${i} could not divide`;
      }
    }
    for (const i of out.divided) {
      if (want[all[0].id].length >= 500) continue;
      for (const a of all) want[a.id].push(want[a.id][i]); // a daughter starts as its mother
      births++;
    }
    if (A.highWater !== want[all[0].id].length || B.highWater !== A.highWater) return `population ${A.highWater} / ${B.highWater}, want ${want[all[0].id].length}`;
    if (WRITE) trail.push(all.map(a => want[a.id].slice()));
  }
  return { visited, births, attrs: all.map(a => [a.id, a.type]), start: first, trail };
}

// ===========================================================================
// A. Hand-written machines
// ===========================================================================
const spread = (k, m, from = 0) => i => from + ((i * k) % m);
const NUMBERS = [
  { id: 'energy', type: 'float', start: spread(7, 5) }, { id: 'damage', type: 'float', start: spread(5, 4) },
  { id: 'days', type: 'integer' }, { id: 'log', type: 'integer' }, { id: 'copy', type: 'integer' },
];
/** Appends a digit to `log`: the order of the actions of one step, readable. */
const note = k => ({ add: 'log', v: k });

const cases = {
  'an organism: nested machine, group arrow, two exits, loop, division': kind => ({
    attrs: NUMBERS,
    machines: [
      { id: 'life', start: spread(1, 3),
        groups: [{ name: 'Alive', start: 'Young', while: [{ add: 'days', v: 1 }], leave: [{ set: 'days', v: 0 }] }],
        states: [
          { name: 'Stem', in: 'Alive', while: [{ add: 'energy', v: 1 }] }, { name: 'Young', in: 'Alive', while: [{ add: 'energy', v: 2 }] },
          { name: 'Mature', in: 'Alive', enter: [{ set: 'metab', v: 0 }], while: [{ run: 'metab', changed: [note(1)] }] },
          { name: 'Dying', while: [{ add: 'damage', v: -1 }] },
        ],
        arrows: [
          { from: 'Alive', to: 'Dying', if: ['>', 'damage', 5], do: [note(10)] },
          { from: 'Stem', exits: [{ to: 'Mature', do: [note(100)] }, { to: 'Young', do: [{ add: 'energy', v: -1 }] }],
            graph: { if: ['>', 'energy', 3], then: { repeat: 3, sum: 'energy', then: { if: ['>', { total: true }, 14], then: { exit: 0 }, else: { exit: 1 } } } } },
          { from: 'Young', to: 'Stem', if: { all: [['>', 'days', 4], ['>', kind.agents ? { near: 'life', op: '==', v: 0 } : { nbr: 'life', op: '==', v: 0 }, 1]] } },
          { from: 'Young', to: 'Mature', if: ['>=', 'days', { valueOf: () => 7, toString: () => '7' }] },
          { from: 'Dying', to: 'Alive', if: ['<=', 'damage', 1], do: [{ set: 'energy', v: 0 }] },
        ] },
      { id: 'metab', states: [{ name: 'Rest', while: [{ add: 'energy', v: 1 }] }, { name: 'Grow', enter: [{ add: 'energy', v: -1 }] }, { name: 'Split', leave: [note(1000)] }],
        arrows: [
          { from: 'Rest', to: 'Grow', if: ['>', 'energy', 6] }, { from: 'Grow', to: 'Split', if: { is: ['life', 'Alive'] } },
          { from: 'Split', to: 'Rest', always: true, do: [{ add: 'energy', v: -4 }, { add: 'damage', v: 2 }, ...(kind.agents ? [{ divide: true }] : [])] },
        ] },
    ],
    rule: [{ run: 'life', changed: [note(10000)] }, { when: { is: ['life', 'Alive'] }, do: [{ add: 'copy', v: 1 }] }],
    births: kind.agents,
  }),

  'the order of leave, action and enter, across nested groups': () => {
    // Each piece multiplies nothing and reads nothing: `log` is copied into a slot, so the ORDER shows.
    const slots = 10;
    const mark = k => [{ add: 'clock', v: 1 }, { copy: `at${k}`, from: 'clock' }];
    return {
      attrs: [{ id: 'clock', type: 'integer' }, { id: 'wait', type: 'integer', start: spread(3, 4) }, ...Array.from({ length: slots }, (_, k) => ({ id: `at${k}`, type: 'integer' }))],
      machines: [{ id: 'm', start: spread(1, 4),
        groups: [
          { name: 'Out', enter: mark(0), while: [{ add: 'wait', v: 1 }], leave: mark(1) }, { name: 'In', in: 'Out', start: 'B', enter: mark(2), while: mark(8), leave: mark(3) }],
        states: [
          { name: 'A', in: 'In', enter: mark(4), leave: mark(5), while: [...mark(9), { add: 'wait', v: 2 }] }, { name: 'B', in: 'In', enter: mark(4), leave: mark(5) },
          { name: 'C', in: 'Out', enter: mark(6), leave: mark(5) }, { name: 'D', enter: [...mark(6), { copy: 'wait', from: 'm' }], leave: mark(5), while: [{ add: 'wait', v: 1 }] },
        ],
        arrows: [
          { from: 'A', to: 'B', if: ['>', 'wait', 9], do: [...mark(7), { set: 'wait', v: 0 }] },
          { from: 'B', to: 'C', if: ['>', 'wait', 3], do: mark(7) },
          { from: 'C', to: 'D', if: ['>', 'wait', 5], do: [...mark(7), { set: 'wait', v: 0 }] },
          { from: 'D', to: 'In', if: ['>', 'wait', 4], do: mark(7) },
          { from: 'B', to: 'A', if: ['>', 'clock', 40] },
        ] }],
      rule: [{ run: 'm' }],
    };
  },

  'which arrow wins: group arrows first, then the order of the list': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', start: spread(1, 5),
      groups: [{ name: 'Big' }, { name: 'Small', in: 'Big' }],
      states: [{ name: 'A', in: 'Small' }, { name: 'B', in: 'Small' }, { name: 'C', in: 'Big' }, { name: 'D' }, { name: 'E' }],
      arrows: [
        { from: 'A', to: 'B', if: ['>', 'energy', 1], do: [note(1)] }, { from: 'A', to: 'C', if: ['>', 'energy', 0], do: [note(2)] },
        { from: 'Small', to: 'D', if: ['==', 'damage', 1], do: [note(3)] }, { from: 'Small', to: 'C', if: ['==', 'damage', 2], do: [note(4)] },
        { from: 'Big', to: 'E', if: ['==', 'damage', 2], do: [note(5)] },
        { from: 'B', to: 'A', always: true, do: [{ add: 'damage', v: 1 }] }, { from: 'B', to: 'E', always: true },
        { from: 'C', to: 'Small', if: ['>=', 'energy', 0] }, { from: 'D', to: 'A', always: true, do: [{ set: 'damage', v: 2 }] },
        { from: 'E', to: 'E', if: ['<', 'days', 4], do: [{ add: 'days', v: 1 }] }, { from: 'E', to: 'Big', always: true, do: [{ set: 'days', v: 0 }, { set: 'damage', v: 0 }] },
      ] }],
    rule: [{ run: 'm', changed: [{ add: 'copy', v: 1 }] }, { add: 'energy', v: 1 }, { when: ['>', 'energy', 6], do: [{ set: 'energy', v: 0 }] }],
  }),

  'an arrow back to the same state leaves and enters it, not its group': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', groups: [{ name: 'G', enter: [note(1)], leave: [note(10)] }],
      states: [{ name: 'A', in: 'G', enter: [note(100)], leave: [note(1000)], while: [{ add: 'days', v: 1 }] }, { name: 'B', while: [{ add: 'days', v: -1 }] }],
      arrows: [{ from: 'A', to: 'A', if: ['==', 'days', 1], do: [{ add: 'days', v: 1 }] }, { from: 'G', to: 'B', if: ['>', 'days', 3] }, { from: 'B', to: 'G', if: ['<', 'days', 1] }] }],
    rule: [{ run: 'm', changed: [{ add: 'copy', v: 1 }] }],
  }),

  'a check with several exits: the first one reached, the first true answer, or none': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', start: spread(1, 4), states: ['A', 'B', 'C', 'D'].map(name => ({ name, while: [{ add: 'days', v: 1 }] })),
      arrows: [
        { from: 'A', exits: [{ to: 'B', do: [note(1)] }, { to: 'C', do: [note(10)] }, { to: 'D', do: [note(100)] }], answers: [['==', 'energy', 1], ['>', 'energy', 0], ['>', 'damage', 0]] },
        { from: 'A', to: 'D', if: ['>', 'days', 2] },
        { from: 'B', exits: [{ to: 'A' }, { to: 'C' }], graph: { both: [{ if: ['>', 'energy', 1], then: { if: ['==', 'damage', 2], then: { exit: 1 } } }, { if: ['>', 'energy', 0], then: { exit: 0 } }] } },
        { from: 'B', to: 'B', if: ['==', 'days', 5], do: [note(1000)] },
        { from: 'C', to: 'A', graph: { exit: 0 }, do: [note(10000)] }, { from: 'D', exits: [{ to: 'A' }], answers: [['>=', { model: 'limit' }, 5]] },
      ] }],
    rule: [{ run: 'm' }, { add: 'energy', v: 1 }, { when: ['>', 'energy', 3], do: [{ set: 'energy', v: 0 }, { add: 'damage', v: 1 }] }, { when: ['>', 'damage', 3], do: [{ set: 'damage', v: 0 }, { set: 'days', v: 0 }] }],
  }),

  'empty graphs: a check that always answers yes, actions with nothing in them, user macros': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', groups: [{ name: 'G', enter: [], while: [], leave: [] }],
      states: [{ name: 'A', in: 'G', enter: [], while: [{ macro: [note(1), { macro: [note(10)] }] }], leave: [] }, { name: 'B', enter: [{ macro: [{ add: 'days', v: 1 }] }], while: [] }],
      arrows: [{ from: 'A', to: 'B', graph: { if: ['>', 'log', 30], then: { exit: 0 } }, do: [] }, { from: 'B', to: 'A', graph: { exit: 0 }, do: [{ set: 'log', v: 0 }] }] }],
    rule: [{ macro: [{ run: 'm', changed: [{ add: 'copy', v: 1 }] }] }],
  }),

  'wires that meet: before a machine, in a check, and an exit reached in a loop': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', start: spread(1, 3), states: [{ name: 'A', while: [{ add: 'days', v: 1 }] }, { name: 'B', enter: [note(1)] }, { name: 'C', leave: [note(10)] }],
      arrows: [
        { from: 'A', exits: [{ to: 'B' }, { to: 'C' }], graph: { both: [{ join: ['>', 'energy', 2], then: { both: [{ exit: 1 }, { exit: 0 }] } }, { exit: 0 }] } },
        { from: 'B', exits: [{ to: 'A' }, { to: 'C' }], graph: { each: 3, then: { if: ['>', 'days', 1], then: { both: [{ exit: 0 }, { exit: 1 }] }, else: { exit: 1 } } } },
        { from: 'C', to: 'A', if: ['>=', 'days', 0] },
      ] }],
    rule: [{ join: ['>', 'damage', 1], yes: [{ add: 'days', v: 1 }], no: [{ add: 'days', v: -1 }] }, { run: 'm', changed: [{ add: 'copy', v: 1 }] }],
  }),

  // Deleting a state converts no board, so a machine meets numbers that name nothing. `m`
  // has a group around ALL its states, `p` none. What follows the machine still runs, and
  // an entity works again once something gives it a real state.
  'a number that is no state': () => {
    const strays = i => [-1, 0, 7, 1, 2, -3, 1000, 3][i % 8]; // both have 3 states: 3 is the first too large
    return {
      attrs: NUMBERS,
      machines: [
        { id: 'm', start: strays, groups: [{ name: 'All', while: [{ add: 'energy', v: 1 }], enter: [note(1)], leave: [note(1)] }],
          states: [{ name: 'A', in: 'All', while: [note(10)] }, { name: 'B', in: 'All', enter: [note(100)] }, { name: 'C', in: 'All', leave: [note(100)] }],
          arrows: [{ from: 'All', to: 'C', if: ['==', 'days', 3] }, { from: 'A', to: 'B', if: ['>', 'days', 1] }, { from: 'B', to: 'A', always: true }, { from: 'C', to: 'B', if: { is: ['p', 'Y'] } }] },
        { id: 'p', start: i => strays(i + 3),
          states: [{ name: 'X', while: [note(1000)] }, { name: 'Y', leave: [note(1000)] }, { name: 'Z', while: [note(1000)] }],
          arrows: [{ from: 'X', to: 'Y', always: true }, { from: 'Y', to: 'Z', if: { not: { is: ['m', 'A'] } } }, { from: 'Z', to: 'X', if: ['>', 'days', 2] }] },
      ],
      rule: [
        { run: 'm', changed: [{ add: 'damage', v: 1 }] }, { run: 'p', changed: [{ add: 'damage', v: 1 }] }, { add: 'days', v: 1 },
        { when: { is: ['m', 'All'] }, do: [{ add: 'copy', v: 1 }] }, { when: { not: { is: ['m', 'All'] } }, do: [{ add: 'copy', v: 100 }] },
        { when: { all: [['==', 'days', 8], ['>', 'm', 2]] }, do: [{ set: 'm', v: 0 }] },
      ],
    };
  },

  // Shows what an ENGINE does with one entity reading what another just wrote, so that a
  // difference on the graphics card is not blamed on machines.
  'no machine at all: reading what others wrote': kind => ({
    attrs: [{ id: 'u', type: 'integer', start: i => (i === 0 ? 1 : 0) }],
    machines: [],
    rule: [{ when: ['>', { [kind.agents ? 'bonded' : 'nbr']: 'u', op: '==', v: 1 }, 0], do: [{ set: 'u', v: 1 }] }],
  }),

  'two machines in one rule, one read by the other, and one run twice': () => ({
    attrs: NUMBERS,
    machines: [
      { id: 'p', start: spread(1, 3), states: [{ name: 'A' }, { name: 'B', enter: [note(1)] }, { name: 'C' }],
        arrows: [{ from: 'A', to: 'B', if: { any: [{ is: ['q', 'Y'] }, ['>', 'days', 6]] } }, { from: 'B', to: 'C', if: { not: { is: ['q', 'Y'] } } }, { from: 'C', to: 'A', always: true }] },
      { id: 'q', groups: [{ name: 'All' }], states: [{ name: 'X', in: 'All', while: [{ add: 'days', v: 1 }] }, { name: 'Y', in: 'All', while: [{ add: 'days', v: -1 }] }],
        arrows: [{ from: 'X', to: 'Y', if: { all: [{ is: ['p', 'A'] }, { is: ['q', 'All'] }, ['>', 'days', 3]] } }, { from: 'Y', to: 'X', if: ['<', 'days', 1] }] },
    ],
    rule: [{ run: 'p', changed: [note(10)] }, { run: 'q', changed: [note(100)] }, { run: 'p', changed: [note(1000)] }, { when: { is: ['p', 'C'] }, do: [{ add: 'copy', v: 1 }] }],
  }),

  'counts of others, a model attribute, an indicator, numbers at random': kind => {
    const n = kind.agents ? 'near' : 'nbr', m = kind.agents ? 'bonded' : 'nbr';
    return {
      attrs: NUMBERS,
      machines: [{ id: 'm', start: spread(3, 4), states: [{ name: 'A', while: [{ add: 'days', v: 1 }] }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
        arrows: [
          { from: 'A', to: 'B', if: { any: [['>', { [n]: 'm', op: '==', v: 1 }, 1], ['>', 'days', 5]] } }, { from: 'B', to: 'C', if: ['>=', { [m]: 'm', op: '!=', v: 1 }, 1] },
          { from: 'B', to: 'D', graph: { if: ['<', { [n]: 'damage', op: '>', v: 1 }, 3], then: { exit: 0 } } },
          { from: 'C', to: 'D', if: { all: [['==', { model: 'limit' }, 5], ['>=', { model: 'limit' }, 5], ['==', { ind: 'level' }, 3], ['>', { random: [2, 3] }, 1.5]] } },
          { from: 'D', to: 'C', if: ['<', { random: [2, 3] }, 1.5] },
          ...(kind.agents ? [{ from: 'D', to: 'A', if: ['>', { near: true }, 2] }] : []),
          { from: 'D', to: 'A', if: ['<', 'energy', 9], do: [{ set: 'days', v: 0 }] },
        ] }],
      rule: [{ run: 'm' }],
    };
  },
};
const CELLS_ONLY = {
  'a machine on a sub-attribute runs only where its parent allows it': () => ({
    attrs: NUMBERS,
    machines: [
      { id: 'kind', start: spread(1, 3), states: [{ name: 'Rock' }, { name: 'Seed' }, { name: 'Plant' }],
        arrows: [{ from: 'Seed', to: 'Plant', if: ['>', 'days', 2] }, { from: 'Plant', to: 'Rock', if: ['>', 'days', 9], do: [{ set: 'days', v: 0 }] }, { from: 'Rock', to: 'Seed', always: true }] },
      { id: 'organ', sub: ['kind', [2]], states: [{ name: 'Leaf', while: [note(1)] }, { name: 'Bud', enter: [note(100)] }, { name: 'Flower', leave: [note(10000)] }],
        arrows: [{ from: 'Leaf', to: 'Bud', if: ['>', 'days', 4] }, { from: 'Bud', to: 'Flower', always: true }, { from: 'Flower', to: 'Leaf', if: ['>', 'days', 7] }] },
    ],
    rule: [{ run: 'kind' }, { run: 'organ', changed: [{ add: 'energy', v: 1 }] }, { when: { is: ['organ', 'Leaf'] }, do: [{ add: 'copy', v: 1 }] }, { add: 'days', v: 1 }],
  }),
};

// ===========================================================================
// B. Random machines
// ===========================================================================
function randomSpec(seed, kind) {
  let s = seed >>> 0;
  const next = n => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  const maybe = (p, f) => (next(100) < p ? f() : undefined);
  const one = l => l[next(l.length)];
  const attrs = ['u', 'v', 'w'].map((id, i) => ({ id, type: i === 2 ? 'float' : 'integer', start: spread(3 + 2 * i, 5) }));
  const count = 2;
  const machines = Array.from({ length: count }, (_, k) => {
    const groups = Array.from({ length: next(4) }, (_, i) => ({ name: `G${i}`, ...(i > 0 ? { in: maybe(60, () => `G${next(i)}`) } : {}) }));
    const states = Array.from({ length: 2 + next(4) }, (_, i) => ({ name: `S${i}`, in: groups.length ? maybe(75, () => one(groups).name) : undefined }));
    return { id: `m${k}`, start: spread(1, states.length), groups, states, arrows: [] };
  });
  const element = m => one([...m.states, ...m.groups.filter(g => inside(m, g.name).length > 0)]).name;
  const inside = (m, name) => m.states.filter(x => {
    if (x.name === name) return true;
    for (let g = x.in; g; g = m.groups.find(y => y.name === g).in) if (g === name) return true;
    return false;
  });
  const reading = () => (next(4) === 0
    ? { [kind.agents ? one(['near', 'bonded']) : 'nbr']: one(['u', 'm0', 'm1']), op: one(['==', '!=', '>', '<']), v: next(3) } : one(['u', 'v', 'w']));
  const test = depth => {
    const k = next(depth > 0 ? 6 : 4);
    if (k < 3) return [one(['==', '!=', '>', '<', '>=', '<=']), reading(), next(5)];
    if (k === 3) { const m = one(machines); return { is: [m.id, element(m)] }; }
    if (k === 4) return { not: test(depth - 1) };
    return { [one(['all', 'any'])]: [test(depth - 1), test(depth - 1)] };
  };
  const change = () => one([
    () => ({ add: one(['u', 'v', 'w']), v: 1 + next(3) }), () => ({ set: one(['u', 'v', 'w']), v: next(5) }), () => ({ copy: one(['u', 'v']), from: one(['v', 'm0', 'm1']) }),
    () => ({ when: test(1), do: [{ add: one(['u', 'v', 'w']), v: 1 }] }), () => ({ macro: [{ add: one(['u', 'v', 'w']), v: 1 }] }),
  ])();
  /** Two macros in a row are kept apart: expandMacros drops a wire between them (a known
   *  defect that has nothing to do with state machines). */
  const apart = list => list.flatMap((a, i) => (a.macro && list[i - 1]?.macro ? [{ add: 'u', v: 1 }, a] : [a]));
  const act = () => apart(Array.from({ length: next(3) }, change));
  let loops = 0;
  const tree = (depth, exits) => {
    if (depth === 0 || next(4) === 0) return one([{ exit: next(exits) }, undefined, { exit: next(exits) }]);
    if (next(6) === 0 && loops++ < 1) return { repeat: 1 + next(3), sum: one(['u', 'v', 'w']), then: { if: ['>', { total: true }, next(9)], then: { exit: next(exits) }, else: tree(depth - 1, exits) } };
    if (next(8) === 0) return { each: 1 + next(3), then: tree(depth - 1, exits) };
    if (next(8) === 0) return { join: test(0), then: tree(depth - 1, exits) };
    if (next(6) === 0) return { both: [tree(depth - 1, exits), tree(depth - 1, exits)] };
    return { if: test(0), then: tree(depth - 1, exits), else: tree(depth - 1, exits) };
  };
  for (const m of machines) {
    for (const x of [...m.states, ...m.groups]) for (const role of ['enter', 'while', 'leave']) x[role] = maybe(55, act);
    for (const g of m.groups) g.start = maybe(50, () => one([...inside(m, g.name), undefined])?.name);
    const total = 3 + next(5);
    for (let i = 0; i < total; i++) {
      loops = 0;
      const from = element(m);
      const k = next(10);
      if (k < 1) m.arrows.push({ from, to: element(m), always: true, do: maybe(60, act) });
      else if (k < 6) m.arrows.push({ from, to: element(m), if: test(1), do: maybe(60, act) });
      else {
        const exits = Array.from({ length: 1 + next(3) }, () => ({ to: element(m), do: maybe(60, act) }));
        m.arrows.push(k < 8 ? { from, exits, graph: { if: test(0), then: tree(2, exits.length), else: tree(1, exits.length) } } : { from, exits, answers: exits.map(() => test(0)) });
      }
    }
  }
  if (next(2)) { const host = one([...machines[0].states, ...machines[0].groups]); host.while = [...(host.while ?? []), { run: 'm1', changed: maybe(50, () => [change()]) }]; }
  const rule = [...(next(2) ? [change()] : []), ...(next(3) ? [] : [{ join: test(0), yes: [{ add: 'u', v: 1 }], no: [{ add: 'w', v: 1 }] }]), { run: 'm0', changed: maybe(60, () => [change()]) }, ...(next(2) ? [{ run: 'm1' }] : []), { when: test(1), do: [change()] }, { add: 'v', v: 1 }, { when: ['>', 'v', 6], do: [{ set: 'v', v: 0 }] }];
  // The agent engines have 4 lists of agents (WASM) or 6 (WebGPU), and a
  // machine that runs twice needs its lists twice.
  const uses = what => JSON.stringify([machines, rule]).split(what).length - 1;
  return uses(/"near"|"bonded"/) * Math.max(1, uses('"run":"m1"')) > 2 ? randomSpec(s, kind) : { attrs, machines, rule };
}

// ===========================================================================
// The suite
// ===========================================================================
const COMBOS = [];
for (const agents of [false, true]) for (const sync of [true, false]) for (const d3 of [false, true]) COMBOS.push({ agents, sync, d3 });
const nameOf = o => `${o.agents ? 'agents' : 'cells'}, ${o.sync ? 'sync' : 'async'}, ${o.d3 ? '3D' : '2D'}`;
const written = [];
/** The description as JSON keeps it: a threshold that is written as an object becomes its number. */
const plain = x => JSON.parse(JSON.stringify(x, (_, v) => (typeof v?.valueOf() === 'number' ? v.valueOf() : v)));
const RANDOM = 40;

/** Section E: the model must be seen the same with a node in a machine as with the node
 *  in the rule, and differently from a model without it. */
function scanRows(M) {
  const agent = { agents: true, sync: false, d3: false }, cell = { agents: false, sync: true, d3: false }, gpu = { ...cell, gpu: true };
  const nearbyInput = { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'agentCount', among: 'nearby', radius: '2' }] };
  return [
    ['resolveAgentFieldGates', agent, 'setAgentSprite', {}, m => M.resolveAgentFieldGates(m)],
    ['inferAgentProfile', agent, 'killAgent', {}, m => M.inferAgentProfile(m)],
    ['inferAgentProfile, a formula', agent, 'getBondedAgents', {}, m => M.inferAgentProfile(m), { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'agentCount', among: 'bonded' }] }],
    ['agentGraphReadsEngineDensity', agent, 'divideAgent', { partition: 'tension' }, m => M.agentGraphReadsEngineDensity(m)],
    ['dividePartitionTableForModel', agent, 'divideAgent', { partition: 'alternate' }, m => M.dividePartitionTableForModel(m)],
    ['agentGraphUsesBondRequests', agent, 'breakBond', {}, m => M.agentGraphUsesBondRequests(m)],
    ['agentGraphUsesField', agent, 'affectCellsUnder', { attributeId: 'soil', op: 'add', _port_value: '1' }, m => M.agentGraphUsesField(m)],
    ['agentUsesGeneration', agent, 'getGeneration', {}, m => M.agentUsesGeneration(m)],
    ['cellUsesGeneration', cell, 'getGeneration', {}, m => M.cellUsesGeneration(m)],
    ['hasGlyphsInModel', cell, 'setCellLooks', { mappingId: 'look', useGlyph: true }, m => M.hasGlyphsInModel(m)],
    ['gridWebgpuBlockers', cell, 'updateIndicator', { indicatorId: 'flag', operation: 'toggle' }, m => M.gridWebgpuBlockers(m)],
    ['resolveEngines', gpu, 'updateIndicator', { indicatorId: 'flag', operation: 'toggle' }, m => M.resolveEngines(m)],
    ['diagnoseTargets, cells', cell, 'updateIndicator', { indicatorId: 'flag', operation: 'toggle' }, m => M.diagnoseTargets(m)],
    ['diagnoseTargets, agents', agent, 'updateIndicator', { indicatorId: 'flag', operation: 'toggle' }, m => M.diagnoseTargets(m)],
    ['describeGenerationPipeline', agent, 'killAgent', {}, m => M.describeGenerationPipeline(m)],
    ['analyzeGeometryTaint', agent, 'getSelfPosition', {}, m => M.analyzeGeometryTaint(m)],
    ['rulesReadComputedIndicators', cell, 'getIndicator', { indicatorId: 'count' }, m => M.rulesReadComputedIndicators(m)],
    ['rulesReadComputedIndicators, a formula', cell, 'getIndicator', { indicatorId: 'count' }, m => M.rulesReadComputedIndicators(m),
      { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'indicator', indicatorId: 'count' }] }],
    ['isAgentGraphWasmSupported', agent, 'getNearbyAgents', {}, m => M.isAgentGraphWasmSupported(m), nearbyInput, true],
  ];
}

async function suite(M, sections, log, { combos = COMBOS, random = [0, RANDOM] } = {}) {
  const failed = [];
  let passed = 0;
  const check = (label, ok, detail = '') => {
    if (ok) { passed++; return; }
    failed.push(label);
    log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  };
  const runOne = async (label, spec, opts, generations) => {
    let r;
    try { r = await (opts.agents ? runAgents : runCells)(M, M.migrateForHarness(modelOf(spec.rule, { ...opts, ...spec })), spec, opts, generations); } catch (e) { r = `threw: ${e.stack?.split('\n').slice(0, 3).join(' ')}`; }
    check(label, typeof r !== 'string', String(r));
    if (typeof r !== 'string' && WRITE) written.push({ label, opts, model: modelOf(spec.rule, { ...opts, ...spec }), rule: plain(spec.rule), machines: plain(spec.machines), attrs: r.attrs, start: r.start, trail: r.trail });
    return r;
  };

  if (sections.includes('A')) {
    for (const [name, make] of [...Object.entries(cases), ...Object.entries(CELLS_ONLY)]) {
      for (const o of combos) {
        if (o.agents && CELLS_ONLY[name]) continue;
        const spec = make(o);
        const r = await runOne(`A ${name} | ${nameOf(o)}`, spec, o, 60);
        if (typeof r === 'string') continue;
        const all = spec.machines.flatMap(m => m.states.map(s => `${m.id}.${s.name}`));
        check(`A ${name} | ${nameOf(o)}: every state visited`, all.every(x => r.visited.has(x)), all.filter(x => !r.visited.has(x)).join());
        if (spec.births) check(`A ${name} | ${nameOf(o)}: agents divided`, r.births > 20, String(r.births));
      }
    }
    // The other event a machine may run under.
    const o = { agents: true, sync: false, d3: false, root: 'periodicStep' };
    await runOne('A under an Agent Periodic Step', cases['which arrow wins: group arrows first, then the order of the list'](o), o, 30);
  }

  if (sections.includes('B')) {
    for (let i = random[0]; i < random[1]; i++) for (const o of combos) await runOne(`B random machine ${i} | ${nameOf(o)}`, randomSpec(7919 * (i + 1), o), o, 16);
  }

  if (sections.includes('C')) {
    for (const agents of [false, true]) {
      const spec = { attrs: NUMBERS, machines: [{ id: 'm', states: [{ name: 'A' }, { name: 'B' }], arrows: [{ from: 'A', to: 'B', if: ['<', { random: [0, 1] }, 0.25] }, { from: 'B', to: 'A', if: ['<', { random: [0, 1] }, 0.75] }] }], rule: [{ run: 'm' }] };
      const model = M.migrateForHarness(modelOf(spec.rule, { agents, sync: true, d3: false, ...spec }));
      const { share, same } = await chance(M, model, agents);
      check(`C ${agents ? 'agents' : 'cells'}: JS and WASM draw the same numbers`, same);
      check(`C ${agents ? 'agents' : 'cells'}: the formula's rate`, Math.abs(share - 0.25) < 0.03, share.toFixed(3));
    }
  }

  if (sections.includes('D')) {
    const cell = { agents: false, sync: true, d3: false }, agent = { agents: true, sync: false, d3: false };
    const base = () => ({ attrs: NUMBERS, rule: [{ run: 'm' }], machines: [{ id: 'm', groups: [{ name: 'G' }], states: [{ name: 'A' }, { name: 'B', in: 'G' }], arrows: [{ from: 'A', to: 'B', graph: { if: ['>', 'energy', 0], then: { exit: 0 } } }] }, { id: 'q', states: [{ name: 'X' }, { name: 'Y' }], arrows: [] }] });
    const errorsOf = (model, o) => (o.agents
      ? [M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0).error, M.compileAgentGraphWasmForModel(model).error, M.compileAgentGraphWebGPUForModel(model).error]
      : [M.compileGraph(model.graphNodes, model.graphEdges, model).error, M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model)).error,
        M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model).error]);
    const refused = (name, o, change, ...words) => {
      const spec = base();
      const model = modelOf(spec.rule, { ...o, ...spec });
      const list = o.agents ? model.agentAttributes : model.attributes;
      change(model, list.find(a => a.id === 'm'), list);
      let errors;
      try { errors = errorsOf(model, o); } catch (e) { errors = [`threw ${e.message}`]; }
      check(`D ${name}`, errors.length === 3 && errors.every(e => e && e.startsWith('State machine') && words.every(w => e.includes(w)) && !/\bsm_|own_|undefined/.test(e)), JSON.stringify(errors));
    };
    { // The base itself must compile, or every row below would pass for the wrong reason.
      for (const o of [cell, agent]) { const s = base(); const m = modelOf(s.rule, { ...o, ...s }); const e = errorsOf(m, o); check(`D the base compiles, ${nameOf(o)}`, e.every(x => !x), JSON.stringify(e)); }
    }
    const root = (m, o) => (o.agents ? m.agentGraphNodes : m.graphNodes);
    const checkDef = m => m.macroDefs.find(d => d.owner?.role === 'check');
    const put = (def, nodeType, config = {}, port = 'do') => {
      def.nodes.push({ id: 'bad', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
      def.edges.push({ id: 'badE', source: def.nodes[0].id, target: 'bad', sourceHandle: 'output_flow_do', targetHandle: `input_flow_${port}` });
    };
    const WRITERS = {
      cells: { setAttribute: 'Set Attribute', updateAttribute: 'Update Attribute', setIndicator: 'Set Indicator', updateIndicator: 'Update Indicator', stopEvent: 'Stop Event', setNeighborhoodAttribute: '', setCellLooks: '', runStateMachine: 'Run State Machine' },
      agents: { setAttribute: 'Set Attribute', killAgent: 'Kill Agent', divideAgent: 'Divide Agent', createAgent: 'Create Agent', formBond: 'Form Bond', breakBond: 'Break Bond', setBondAttribute: '', applyForce: 'Apply Force', affectCellsUnder: '', secreteToField: '' },
    };
    for (const o of [cell, agent]) {
      for (const [type, spelled] of Object.entries(WRITERS[o.agents ? 'agents' : 'cells'])) {
        refused(`a check with ${type}`, o, m => put(checkDef(m), type, { attributeId: type === 'runStateMachine' ? 'q' : 'energy' }), '"m!"', '"A → B"', spelled);
      }
    }
    refused('a check that writes inside a macro of a macro', cell, m => {
      const def = (id, inner) => ({ id, name: id, nodes: [{ id: `${id}i`, type: 'caNode', position: { x: 0, y: 0 }, data: inner }], edges: [], exposedInputs: [], exposedOutputs: [] });
      m.macroDefs.push(def('deep', { nodeType: 'setAttribute', config: { attributeId: 'energy' } }), def('mid', { nodeType: 'macro', config: { macroDefId: 'deep' } }));
      put(checkDef(m), 'macro', { macroDefId: 'mid' });
    }, '"A → B"', 'Set Attribute');
    const runner = (id, attributeId) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'runStateMachine', config: { attributeId } } });
    const whileDef = (attributeId, state, runs) => ({ id: `w${attributeId}`, name: '', nodes: [{ id: 'i', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'macroInput', config: {} } }, runner('r', runs)], edges: [{ id: 'e', source: 'i', target: 'r', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }], exposedInputs: [flowPort('do', 'i')], exposedOutputs: [], owner: { attributeId, elementId: `${attributeId}_s_${state}`, role: 'while' } });
    refused('a machine that runs itself', cell, m => { m.macroDefs.push(whileDef('m', 'A', 'm')); }, '"m!" runs itself');
    refused('two machines that run each other', agent, m => { m.macroDefs.push(whileDef('m', 'A', 'q'), whileDef('q', 'X', 'm')); }, '"m!" runs "q!" runs "m!"');
    refused('a check that is missing', cell, m => { m.macroDefs = m.macroDefs.filter(d => d.owner?.role !== 'check'); }, '"A → B"', 'missing');
    refused('several exits without a graph', cell, (m, a) => { a.diagram.arrows[0].check = { kind: 'always' }; a.diagram.arrows[0].exits.push({ id: 'z', to: 'm_s_A' }); }, '"A → B / A"', 'several exits');
    refused('an arrow into an empty group', cell, (m, a) => { a.diagram.states[1].groupId = undefined; a.diagram.arrows[0].exits[0].to = 'm_g_G'; }, '"G" has no states');
    refused('an arrow to a state that is gone', cell, (m, a) => { a.diagram.arrows[0].exits[0].to = 'nowhere'; }, '"A → (deleted)"');
    refused('an arrow from a state that is gone', agent, (m, a) => { a.diagram.arrows[0].from = 'nowhere'; }, '"(deleted) → B"');
    refused('Is In State with a state that is gone', cell, m => { root(m, cell).push({ id: 'is', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'isInState', config: { attributeId: 'm', stateId: 'nowhere' } } }); }, '"m!"', 'Is In State');
    const badFormula = (name, check, ...words) => refused(`a formula: ${name}`, cell, (m, a) => { a.diagram.arrows[0].check = { kind: 'formula', ...check }; }, '"A → B"', ...words);
    badFormula('it does not parse', { expression: 'v >', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'energy' }] });
    badFormula('an unknown name', { expression: 'other > 1', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'energy' }] });
    badFormula('empty', { expression: '', inputs: [] });
    badFormula('nine inputs', { expression: 'v0 > 1', inputs: Array.from({ length: 9 }, (_, i) => ({ name: `v${i}`, kind: 'attribute', attributeId: 'energy' })) }, '8 inputs');
    badFormula('an attribute that is gone', { expression: 'v > 1', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'nope' }] }, '"v"', 'missing');
    badFormula('an indicator that is gone', { expression: 'v > 1', inputs: [{ name: 'v', kind: 'indicator', indicatorId: 'nope' }] }, 'missing');
    badFormula('a count of agents, for cells', { expression: 'v > 1', inputs: [{ name: 'v', kind: 'agentCount', among: 'bonded' }] }, 'agents');
    badFormula('a count with >=', { expression: 'v > 1', inputs: [{ name: 'v', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: 'energy', test: { op: '>=', value: '1' } }] }, '>');
    badFormula('a value that is no number', { expression: 'v', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'energy', test: { op: '>', value: 'abc' } }] }, 'not a number');
    refused('the tag of the other layer', agent, (m, _a) => { const list = m.agentAttributes; m.attributes.push(list.find(a => a.id === 'q')); m.agentAttributes = list.filter(a => a.id !== 'q'); root(m, agent).push(runner('r2', 'q')); }, '"q!"', 'belongs to the cells');
    refused('a Model Attribute', cell, (m, a) => { a.isModelAttribute = true; }, 'Model Attribute');
    refused('an attribute that is gone', cell, m => { m.attributes = m.attributes.filter(a => a.id !== 'm'); }, 'not in this model');
    const under = (o, event, words) => refused(`run under ${event}`, o, m => {
      root(m, o).push({ id: 'ev', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: event, config: { period: 2, phase: 0, mappingId: 'look' } } }, runner('r2', 'q'));
      (o.agents ? m.agentGraphEdges : m.graphEdges).push({ id: 'evE', source: 'ev', target: 'r2', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' });
    }, '"q!"', words);
    for (const [e, w] of [['initEvent', 'Init Event'], ['gridInit', 'Grid Init'], ['gridPeriodic', 'Grid Periodic'], ['inputColor', 'Input Mapping'], ['outputMapping', 'Output Mapping']]) under(cell, e, w);
    for (const [e, w] of [['agentInit', 'Agent Init'], ['agentPeriodic', 'Population Periodic'], ['divisionEvent', 'Division Event'], ['agentInputMapping', 'Input Mapping'], ['agentOutputMapping', 'Output Mapping']]) under(agent, e, w);
    { // The Overseer has no entity to run a machine for.
      const spec = base(), model = modelOf(spec.rule, { ...cell, ...spec });
      for (const [type, port] of [['runStateMachine', 'do']]) {
        model.overseerGraphNodes = [{ id: 'o', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'experiment', config: {} } }, { ...runner('r', 'm'), data: { nodeType: type, config: { attributeId: 'm' } } }];
        model.overseerGraphEdges = [{ id: 'oe', source: 'o', target: 'r', sourceHandle: 'output_flow_do', targetHandle: `input_flow_${port}` }];
        const r = M.compileOverseerGraph(model.overseerGraphNodes, model.overseerGraphEdges, model);
        check('D the Overseer refuses the node', /cannot run in the Overseer/.test(r.error ?? ''), JSON.stringify(r.error ?? Object.keys(r)));
      }
    }
    { // Nothing chosen yet, or a tag without a diagram: the node does nothing, and says so.
      const spec = base(), model = modelOf(spec.rule, { ...cell, ...spec });
      model.graphNodes.push(runner('r2', ''), { ...runner('i2', ''), data: { nodeType: 'isInState', config: {} } });
      delete model.attributes.find(a => a.id === 'q').diagram;
      model.graphNodes.push(runner('r3', 'q'));
      model.graphEdges.push({ id: 'x1', source: 'n0', target: 'r2', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }, { id: 'x2', source: 'r2', target: 'r3', sourceHandle: 'output_flow_next', targetHandle: 'input_flow_do' });
      check('D a node with nothing chosen does nothing', errorsOf(model, cell).every(e => !e), JSON.stringify(errorsOf(model, cell)));
      const issue = n => M.detectMissingConfig(n.data.nodeType, n.data.config, model, new Set());
      check('D … and carries a warning', ['r2', 'i2', 'r3'].every(id => issue(model.graphNodes.find(n => n.id === id))), JSON.stringify(['r2', 'i2', 'r3'].map(id => issue(model.graphNodes.find(n => n.id === id)))));
      check('D the nodes are not offered while no editor can fill them in', ['runStateMachine', 'isInState'].every(t => !M.isNodeAvailable(M.getAllNodeDefs().find(d => d.type === t), model, 'cells')));
      const plain = { ...model, graphNodes: model.graphNodes.filter(n => n.data.nodeType === 'step'), graphEdges: [], macroDefs: [] };
      const same = M.withStateMachines(plain.graphNodes, plain.graphEdges, plain, 'cells');
      check('D a model without machines comes back untouched', same.nodes === plain.graphNodes && same.edges === plain.graphEdges && same.model === plain && M.stateMachineView(plain) === plain);
      const before = JSON.stringify(model);
      M.withStateMachines(model.graphNodes, model.graphEdges, model, 'cells'); M.stateMachineView(model);
      check('D the model itself is never changed', JSON.stringify(model) === before);
    }
  }

  if (sections.includes('E')) {
    for (const [name, o, type, config, scan, formula, sameAsWithout] of scanRows(M)) {
      const build = where => {
        const spec = { attrs: NUMBERS, rule: [{ run: 'm' }], machines: [{ id: 'm', groups: [{ name: 'G' }], states: [{ name: 'A', in: 'G' }, { name: 'B' }], arrows: [{ from: 'A', to: 'B', if: ['>', 'energy', 0] }] }] };
        const m = modelOf(spec.rule, { ...o, ...spec });
        m.indicators.push({ id: 'count', name: 'count', kind: 'linked', dataType: 'integer', linkedAttributeId: 'energy', linkedAggregation: 'total', watched: true, accumulationMode: 'per-generation' },
          { id: 'flag', name: 'flag', kind: 'standalone', dataType: 'bool', defaultValue: 'false', accumulationMode: 'accumulated', watched: true });
        m.mappings.push({ id: 'look', name: 'look', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '', description: '' });
        if (o.gpu) Object.assign(m.properties, { useWasm: false, useWebGPU: true });
        if (o.agents) {
          m.topologyMode.gridCells = true;
          m.attributes.push({ id: 'soil', name: 'soil', type: 'float', defaultValue: '0', description: '', isModelAttribute: false, agentAccess: 'readWrite' });
          if (type !== 'divideAgent') delete m.centerBased.agentCapabilities;
        }
        const def = M.getAllNodeDefs().find(d => d.type === type);
        if (!def) throw new Error(`no node ${type}`);
        const flow = def.ports.find(p => p.kind === 'input' && p.category === 'flow');
        const value = def.ports.find(p => p.kind === 'output' && p.category === 'value');
        const place = (g, start) => {
          const at = g.node(type, config);
          if (flow) { g.flow([start, 'do'], at, flow.id); return; }
          const s = g.node('setAttribute', { attributeId: 'energy' });
          g.flow([start, 'do'], s, 'do');
          g.value([at, value.id], s, 'value');
        };
        if (where === 'formula') m[o.agents ? 'agentAttributes' : 'attributes'].find(a => a.id === 'm').diagram.arrows[0].check = formula;
        else if (where === 'rule') {
          const g = graphWriter('x');
          place(g, 'n0');
          m[o.agents ? 'agentGraphNodes' : 'graphNodes'].push(...g.nodes);
          m[o.agents ? 'agentGraphEdges' : 'graphEdges'].push(...g.edges);
        } else if (where) {
          const [role, elementId] = where;
          const g = graphWriter('own');
          const start = g.node('macroInput', {});
          place(g, start);
          m.macroDefs.push({ id: 'owned', name: '', nodes: g.nodes, edges: g.edges, exposedInputs: [flowPort('do', start)], exposedOutputs: [], owner: { attributeId: 'm', elementId, role } });
        }
        return m;
      };
      const text = m => JSON.stringify(scan(m), (_, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
      const inRule = text(build('rule')), without = text(build(null));
      // The same graph with no machine at all, so a scan that merely counts nodes would show.
      if (!sameAsWithout) check(`E ${name}: the node matters`, inRule !== without, inRule.slice(0, 200));
      const places = formula ? ['formula'] : [['action', 'm_a0_x0'], ['enter', 'm_s_B'], ['while', 'm_s_A'], ['leave', 'm_s_A'], ['while', 'm_g_G']];
      for (const p of places) {
        const got = text(build(p));
        const want = name.startsWith('analyzeGeometryTaint') ? got !== without : got === inRule;
        check(`E ${name}: seen in ${Array.isArray(p) ? `${p[0]} of ${p[1].slice(2)}` : p}`, want, `${got.slice(0, 300)} | in the rule: ${inRule.slice(0, 300)}`);
      }
    }
  }

  if (sections.includes('E')) { // A Stop Event in an action: its message is numbered by the JS compile.
    const spec = { attrs: NUMBERS, rule: [{ run: 'm' }], machines: [{ id: 'm', states: [{ name: 'A' }, { name: 'B' }], arrows: [{ from: 'A', to: 'B', if: ['>', 'energy', 3], do: [{ add: 'log', v: 1 }] }] }] };
    const model = modelOf(spec.rule, { agents: false, sync: true, d3: false, ...spec });
    Object.assign(model.macroDefs.find(d => d.owner?.role === 'action').nodes.find(n => n.data.nodeType === 'updateAttribute').data, { nodeType: 'stopEvent', config: { message: 'enough' } });
    const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
    const layout = M.computeLayoutFromModel(model), wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
    const mem = new WebAssembly.Memory({ initial: layout.pages });
    const { instance } = await WebAssembly.instantiate(wasm.bytes, { env: { mem, pow: Math.pow, exp: Math.exp, log: Math.log, sin: Math.sin, cos: Math.cos, tan: Math.tan, tanh: Math.tanh, fmod: (a, b) => a % b } });
    const flag = new Uint32Array(mem.buffer, layout.stopFlagOffset, 1);
    instance.exports.step(35);
    const quiet = flag[0];
    new Float64Array(mem.buffer, layout.attrReadOffset.energy, 35)[7] = 4;
    instance.exports.step(35);
    check('E a Stop Event in an action stops, with its message', js.stopMessages?.join() === 'enough' && quiet === 0 && flag[0] === 1
      && /stop/i.test(M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model).shaderCode), `${js.stopMessages} ${quiet} ${flag[0]}`);
  }

  if (sections.includes('F')) {
    // Written out here on purpose: the flow nodes that change nothing but local variables.
    const FLOW = new Set(['sequence', 'conditional', 'switch', 'loop', 'forEachInArray', 'forEachBond', 'setVariable', 'setArrayElement', 'macro', 'macroInput', 'macroOutput']);
    // They have no flow port and are still refused.
    const REFUSED = new Set(['assertActiveViewer', 'commentNode', 'groupNode', 'rerouteNode']);
    const defs = M.getAllNodeDefs();
    for (const d of defs) {
      const event = d.category === 'event', overseer = d.type.startsWith('ov') || d.category === 'overseer';
      const reads = !event && !overseer && !d.ports.some(p => p.category === 'flow') && !REFUSED.has(d.type);
      const want = !overseer && (FLOW.has(d.type) || reads);
      check(`F ${d.type}`, M.ALLOWED_IN_CHECK.has(d.type) === want, want ? 'only reads, but a check refuses it' : 'may change something, but a check allows it');
    }
    for (const t of M.ALLOWED_IN_CHECK) check(`F ${t} exists`, FLOW.has(t) || defs.some(d => d.type === t));
  }
  return { passed, failed };
}

/** Section C: many entities, one step at a time, JS and WASM from the same seed. */
async function chance(M, model, agents) {
  const spec = { attrs: NUMBERS, machines: [{ id: 'm', states: [{ name: 'A' }, { name: 'B' }], arrows: [] }], rule: [] };
  // Reuse the runners with an interpreter that knows nothing: they return the first difference,
  // so run the engines directly instead.
  let fired = 0, tried = 0, same = true;
  if (agents) {
    const wasmR = M.compileAgentGraphWasmForModel(model), jsR = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
    const fn = (0, eval)(jsR.behaviourCode);
    const all = [...spec.attrs, { id: 'm', type: 'tag' }].map(a => ({ id: a.id, type: a.type, defaultValue: 0 }));
    const extras = { ...M.buildAgentLayoutExtras(model), fieldTotal: 400, syncAttrs: true };
    const common = { syncAttrs: true, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
    const A = M.createAgentStore(model.centerBased, all, { wasmBacked: false, ...common }), B = M.createAgentStore(model.centerBased, all, { wasmBacked: true, maxHashBins: wasmR.layout.maxHashBins, layoutExtras: extras, ...common });
    for (const s of [A, B]) { s.worldWidth = 20; s.worldHeight = 20; s.worldDepth = 1; M.seedAgents(s, Array.from({ length: 200 }, (_, i) => ({ x: i % 20, y: Math.floor(i / 20), radius: 0.5 })), 0.5); }
    const inst = await M.instantiateAgentWasm(wasmR.bytes, B.memory);
    for (let g = 0; g < 40; g++) {
      for (const s of [A, B]) { s.attrRead.m.fill(0); s.attrWrite.m.fill(0); }
      const shape = { is3d: false, agentAttrs: A.attrSpecs, fieldAttrs: [], hasLookupTables: false, bondAttrs: [], usesGeneration: true, gates: A.fieldGates };
      fn(...M.buildAgentAbiArgs('loop', shape, A, { hash: null, emptyI32: new Int32Array(0), modelAttrs: {}, viewer: '', indicators: new Float64Array(3), rngState: new Uint32Array([99 + g * 7919]), stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1), lookupTables: {}, width: 20, height: 20, total: 400, torus: true, fieldArray: () => undefined, generation: g }));
      new Uint32Array(B.memory.buffer, B.layout.rngStateOffset, 1)[0] = 99 + g * 7919;
      inst.behaviour(200, 0, 0, 0, 0, 1, 1, 1, 20, 20, 1, 1, 0, 0, 0);
      for (let i = 0; i < 200; i++) { tried++; fired += A.attrWrite.m[i]; same &&= A.attrWrite.m[i] === B.attrWrite.m[i]; }
    }
    return { share: fired / tried, same };
  }
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model), fn = (0, eval)(js.stepCode);
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(js.stepCode)[1].split(',').map(s => s.trim()).filter(Boolean);
  const layout = M.computeLayoutFromModel(model), wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
  const mem = new WebAssembly.Memory({ initial: layout.pages }), N = 35;
  const { instance } = await WebAssembly.instantiate(wasm.bytes, { env: { mem, pow: Math.pow, exp: Math.exp, log: Math.log, sin: Math.sin, cos: Math.cos, tan: Math.tan, tanh: Math.tanh, fmod: (a, b) => a % b } });
  for (let g = 0; g < 200; g++) {
    const w = new Int32Array(N), zero = new Float64Array(N), seed = 99 + g * 7919;
    fn(...params.map(p => ({ total: N, r_m: new Int32Array(N), w_m: w, modelAttrs: {}, _indicators: [], _linkedResults: {}, _rngState: new Uint32Array([seed]), _stopFlag: new Uint32Array(1), colors: new Uint8ClampedArray(N * 4), activeViewer: '' }[p] ?? zero)));
    new Int32Array(mem.buffer, layout.attrReadOffset.m, N).fill(0);
    new Uint32Array(mem.buffer, layout.rngStateOffset, 1)[0] = seed;
    instance.exports.step(N);
    const inWasm = new Int32Array(mem.buffer, layout.attrWriteOffset.m, N);
    for (let i = 0; i < N; i++) { tried++; fired += w[i]; same &&= w[i] === inWasm[i]; }
  }
  return { share: fired / tried, same };
}

// ===========================================================================
// Z. Negative controls
// ===========================================================================
const SM = 'src/modeler/vpl/compiler/stateMachines.ts', ST = 'src/model/stateMachine.ts';
/** `hits`: the section whose checks must fail, or the start of their label. */
const breaks = (what, hits, ...edits) => ({ what, hits, edits: edits.map(([from, to, file = SM]) => ({ from, to, file })) });
const LEAVE_STATE = "        b.pick(v.from, states.map(s => [s.option, this.action(b, attr, 'leave', s.id)])),\n";
const LEAVE_GROUPS = "        ...[...groups].reverse().map(g => b.when(crossing(g.options, v.from, v.to), this.action(b, attr, 'leave', g.id))),\n";
const ACTION = "        b.pick(v.choice, exits.map((x, i) => [i + 1, this.action(b, attr, 'action', x.id)])),\n";
const SET = "        { node: set, port: 'do' },\n";
const ENTER_GROUPS = "        ...groups.map(g => b.when(crossing(g.options, v.to, v.from), this.action(b, attr, 'enter', g.id))),\n";
const ENTER_STATE = "        b.pick(v.to, states.map(s => [s.option, this.action(b, attr, 'enter', s.id)])),\n";
const WHILE_GROUPS = "      ...groups.map(g => b.when(isIn(g.options), this.action(b, attr, 'while', g.id))),\n";
const WHILE_STATE = "      b.pick(v.from, states.map(s => [s.option, this.action(b, attr, 'while', s.id)])),\n";
const swap = (a, b) => [a + b, b + a];
const VIEW = '  model = stateMachineView(model);\n';
const CONTROLS = [
  breaks('inner arrows are tested before group arrows', 'A',
    ['      ...groupsWithArrows.map((g, i) => b.when(isIn(g.options), arrowsFrom(g.id, i === 0))),\n', ''],
    ['arrowsFrom(s.id, groupsWithArrows.length === 0)])),\n', 'arrowsFrom(s.id, true)])),\n      ...groupsWithArrows.map(g => b.when(isIn(g.options), arrowsFrom(g.id, false))),\n']),
  breaks('inner groups come before outer ones', 'A', ['.sort((x, y) => x.depth - y.depth)', '.sort((x, y) => y.depth - x.depth)']),
  breaks("the user's order of the arrows is ignored", 'A', ['d.arrows.filter(a => a.from === id && a.exits.length > 0)', 'd.arrows.filter(a => a.from === id && a.exits.length > 0).reverse()']),
  breaks('a second arrow replaces the first', 'A', ['return first && i === 0 ? f : b.when(undecided, f);', 'return f;']),
  breaks('the action runs before "leave"', 'A', [LEAVE_STATE + LEAVE_GROUPS + ACTION, ACTION + LEAVE_STATE + LEAVE_GROUPS]),
  breaks('a group is left before the state in it', 'A', swap(LEAVE_STATE, LEAVE_GROUPS)),
  breaks('the state is set after "enter"', 'A', [SET + ENTER_GROUPS + ENTER_STATE, ENTER_GROUPS + ENTER_STATE + SET]),
  breaks('a state is entered before the group around it', 'A', swap(ENTER_GROUPS, ENTER_STATE)),
  breaks('groups are left and entered without crossing their border', 'A', [" AND NOT ${oneOf('b', options)}", '']),
  breaks('"while here" also runs when an arrow fires', 'A', ['b.when(undecided, stay, go())', 'b.all([stay, b.when(undecided, null, go())])']),
  breaks('"while here" of a group runs after that of the state', 'A', swap(WHILE_GROUPS, WHILE_STATE)),
  breaks('the last exit reached wins', 'A', ['b.flow(at, x.id, b.when(undecided, take(arrow, i)))', 'b.flow(at, x.id, take(arrow, i))']),
  breaks('the last true answer wins', 'A', ['answers.push(b.when(undecided, b.when(() => ({ node: at, port: x.id }), take(arrow, i))))', 'answers.push(b.when(() => ({ node: at, port: x.id }), take(arrow, i)))']),
  breaks('a check that is just a wire never answers', 'A', ['if (!now.edges.some(straight)) return now;', 'if (now) return now;']),
  breaks('the initial state of a group is ignored', 'A', ['inside?.find(i => d.states[i]!.id === initial) ?? inside?.[0]', 'inside?.[0]', ST]),
  breaks('"just changed" compares states instead of saying an arrow fired', 'A',
    ["b.formula('a != 0', [b.read(this.names(attr).choice)])", "b.formula('a != b', [b.read(this.names(attr).from), this.own(b, attr.id)])"]),
  breaks('a sub-attribute machine runs without its parent', 'A a machine on a sub-attribute', ['has.text ? b.when(() => b.formula(has.text, has.inputs), turn) : turn', 'turn']),
  breaks('Is In State ignores the parent', 'A a machine on a sub-attribute', ['const has = this.presence(b, attr, 1);', "const has = { text: '', inputs: [] as Port[] };"]),
  breaks('Is In State knows only states', 'A', ["return d.states.flatMap((s, i) => (groupPath(d, s.groupId).some(g => g.id === elementId) ? [i] : []));", 'return d.states.flatMap((s, i) => (s.groupId === elementId ? [i] : []));', ST]),
  breaks('an indicator in a formula has no position', 'A counts of others', ['indicatorId: x.indicatorId, _indicatorIdx:', 'indicatorId: x.indicatorId, _nothing:']),
  breaks('a random number is drawn once for good', 'C', ["_port_max: number(x.max, 'the maximum')", '_port_max: x.min']),
  breaks('a machine may run itself', 'D a machine that runs itself', ['if (path.includes(attr)) {', 'if (false) {']),
  breaks('a machine may run under any event', 'D run under', ['if (roots.length === 0 ||', 'if (true ||']),
  breaks('a check may write', 'D a check with', ['if (EDITOR_ONLY.has(n.type) || ALLOWED_IN_CHECK.has(n.data.nodeType)) return;', 'if (n) return;']),
  breaks('a check may write inside a macro', 'D a check that writes inside a macro', ['walkNodes(this.model, def.nodes, n => {\n      if (EDITOR_ONLY', 'def.nodes.forEach(n => {\n      if (EDITOR_ONLY']),
  breaks('a lost check always fires', 'D a check that is missing', ["        ?? fail(`\"${attr.name}\", arrow ${arrowName(attr, arrow)}: its check is missing.`);", '        ;\n      if (!saved) return take(arrow, 0);']),
  breaks('a machine reached along two paths reads its variables too early', 'A wires that meet', ['if (![...into.values()].some(n => n > 1))', 'if (true)', 'src/modeler/vpl/compiler/unshareFlow.ts']),
  breaks('a copied path still reads the shared value', 'A wires that meet', ['source: value(e.source, c), target: copy', 'source: e.source, target: copy', 'src/modeler/vpl/compiler/unshareFlow.ts']),
  breaks('a number that is no state runs the last state', 'A a number that is no state', ['this.flow(id, `case_${i}`, f)', "this.flow(id, i === real.length - 1 ? 'default' : `case_${i}`, f)"]),
  breaks('a number too large is in a group', 'A a number that is no state', ["options.map(o => `${name} == ${o}`).join(' OR ')", "`${name} >= ${Math.min(...options)}`"]),
  breaks('a number below zero is in a group', 'A a number that is no state', ["options.map(o => `${name} == ${o}`).join(' OR ')", "`${name} <= ${Math.max(...options)}`"]),
  breaks('a check may set an indicator', 'F setIndicator', ["'getIndicator', 'lookupInteraction',", "'getIndicator', 'setIndicator', 'lookupInteraction',"]),
  breaks('a node that only reads is forgotten', 'F getNearbyAgents', ["'getNearbyAgents', 'getAgentsInView',", "'getAgentsInView',"]),
  // One per scan that follows macros from the nodes that use them. (Those that look into
  // every macro of the model see an owned graph without the view.)
  breaks('scan blind: agentFieldGating', 'E resolveAgentFieldGates', [VIEW, '', 'src/model/agentFieldGating.ts']),
  breaks('scan blind: agentCapabilities', 'E inferAgentProfile', [VIEW, '', 'src/model/agentCapabilities.ts']),
  breaks('scan blind: densityExpand', 'E agentGraphReadsEngineDensity', [VIEW, '', 'src/modeler/vpl/compiler/densityExpand.ts']),
  breaks('scan blind: engineResolution', 'E gridWebgpuBlockers', [VIEW, '', 'src/model/engineResolution.ts']),
  breaks('scan blind: generationPipeline', 'E describeGenerationPipeline', [VIEW, '', 'src/model/generationPipeline.ts']),
  breaks('scan blind: targetDiagnosis', 'E diagnoseTargets', [VIEW, '', 'src/model/targetDiagnosis.ts']),
  breaks('scan blind: geometryTaint', 'E analyzeGeometryTaint', [VIEW, '', 'src/modeler/vpl/compiler/geometryTaint.ts']),
  breaks('scan blind: the two of the simulator', 'E agentGraphUsesField', ['const m = stateMachineView(model);', 'const m = model;', 'src/modeler/vpl/compiler/graphScans.ts']),
];
/** Fewer combinations than the suite: a control only has to be noticed. */
const QUICK = { combos: COMBOS.filter(o => !o.d3 && (o.sync || !o.agents)), random: [0, 0] };

async function controls(from, to) {
  let bad = 0;
  for (let i = from; i < Math.min(to, CONTROLS.length); i++) {
    const c = CONTROLS[i];
    let r;
    try { r = await suite(await load(c.edits), [c.hits[0]], () => {}, QUICK); } catch (e) { bad++; console.log(`FAIL  control: ${c.what} — ${e.message.split('\n')[0]}`); continue; }
    const hit = r.failed.filter(l => l.startsWith(c.hits));
    // Broken so badly that nothing runs would prove nothing.
    if (hit.length === 0 || r.passed === 0) { bad++; console.log(`FAIL  control: ${c.what} ⇒ the suite still PASSED (${r.failed.length} other failures, ${r.passed} passed)`); }
    else console.log(`  ok  control: ${c.what} ⇒ ${hit.length} checks FAIL`);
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
    console.log(`${r.passed} checks passed, ${bad} failed  (${kind}${a ? ` ${a}-${b}` : ''})`);
    if (WRITE) writeFileSync(join(WRITE, `state-machines-${partArg.replace(/:/g, '-')}.json`), JSON.stringify(written));
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(bad === 0 ? 0 : 1);
}
rmSync(dir, { recursive: true, force: true });
if (WRITE) mkdirSync(WRITE, { recursive: true });
const slice = (kind, n, parts) => Array.from({ length: parts }, (_, i) => `${kind}:${Math.floor((i * n) / parts)}:${Math.floor(((i + 1) * n) / parts)}`);
const parts = ['A', ...slice('B', RANDOM, 4), 'CDEF', ...(WRITE ? [] : slice('Z', CONTROLS.length, 6))];
let failures = 0;
const queue = [...parts];
const lane = async () => {
  for (let part = queue.shift(); part; part = queue.shift()) {
    const out = [];
    const code = await new Promise(done => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--part=${part}`, ...(WRITE ? ['--write', WRITE] : [])], { cwd: ROOT });
      child.stdout.on('data', d => out.push(d));
      child.stderr.on('data', d => out.push(d));
      child.on('close', done);
    });
    if (code !== 0) failures++;
    process.stdout.write(Buffer.concat(out));
  }
};
await Promise.all(Array.from({ length: Math.min(6, Math.max(2, availableParallelism() - 1)) }, lane));
console.log(failures === 0 ? `STATE MACHINES ✓ — cells and agents, JS and WASM, sync and async, 2D and 3D${WRITE ? '' : `, ${CONTROLS.length} controls discriminate`}` : `${failures} PART(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
