// FLOW WIRES THAT MEET — the compiled rule against an INDEPENDENT interpreter.
//
// WHY THIS EXISTS: when two flow wires lead into one node, the compilers write that node
// once per path, but they used to compute a value it reads only once, before the paths
// split. `if A > 0 then v = 1 else v = 2`, both leading to one Set Attribute that stores
// v, stored the v from BEFORE the branches, on every engine, with no error. A parity test
// cannot see that: every engine was wrong alike.
//
// A rule is written once as a small program. `modelOf` draws it as a graph, `interpret`
// runs the program itself, one statement after another. They share nothing else.
//
//   A — hand-written rules: branches, switches, loops, nested meeting points; scalar and
//       array variables, attributes written and read again, lists of nearby agents.
//   B — random rules, fixed seed.
//       A and B under every root a rule can start from, cells and agents, JS and (where
//       the root runs on it) WASM, synchronous and asynchronous, 2D and 3D.
//   C — chance: a rule with a meeting point against the same rule drawn out by hand, same
//       seed. Set Indicator + Get Indicator too: whatever they do, they do it alike.
//   D — what must stay as it was: nothing is copied where nothing on the way can change
//       what is read, one shared read stays one read, copies share their list of agents
//       (so no engine is lost), and Rule Trace finds the user's node behind every copy.
//   Z — NEGATIVE CONTROLS, always run: over a source mutated in memory, the section named
//       must fail.
//
// Run from the repo root:  node scripts/verify-meeting-paths.mjs
//   --write <dir>   also write the models of A and B that run on a graphics card, with the
//                   values expected after one generation (state-machine-gpu-page.mjs)
import { build } from 'esbuild';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { unresolvedNames } from './wgsl-names.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-meet-'));
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ENTRY = `
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { isAgentGraphWebGPUSupported, compileAgentGraphWebGPUForModel } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, instantiateAgentWasm, buildAgentLayoutExtras, isAgentGraphWasmSupported } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { buildAgentAbiArgs } from './src/modeler/vpl/compiler/agentAbi.ts';
export { createAgentStore, computeAgentMaxHashBins, buildSpatialHash, seedAgents } from './src/simulator/engine/agentEngine.ts';
`;

let bundles = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`);
  const applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: edits.length === 0 ? [] : [{ name: 'mutate', setup(b) {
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

// ===========================================================================
// A program
//   STATEMENT  ['set', out, E] | ['var', name, E] | ['arr', E index, E] | ['ind', name, E]
//              | ['if', COND, [..], [..]]     what follows is drawn once, after the If
//              | ['meet', COND, [..], [..], DONE?]   both branches are WIRED INTO what
//                                             follows; DONE hangs on the If and runs last
//              | ['pick', E, [[..], [..], …]] a Switch whose every case is wired into what follows
//              | ['twice', [..], [..]]        a Sequence: both parts lead into what follows, so it runs twice
//              | ['loop', n, [..]] | ['macro', [..]]
//   E          number | { a: attribute } | { v: variable } | { at: E } array element
//              | { k: indicator } | { i: 1 } the loop's index | { sum: [E, E] }
//              | { near: E } how many agents are that near | { chance: 1 } a whole number from 0 to 999
//              | { one: name, of: E } the SAME node wherever the name is used
//   COND       [op, E, number]
// Outputs `b`, `c` are attributes, or indicators under a root that has no entity of its own.
// ===========================================================================
const COMPARE = { '==': (x, y) => x === y, '>': (x, y) => x > y, '<': (x, y) => x < y };

/** `read`/`write`: name → value for this entity. The same object when a write is seen at once. */
function interpret(program, read, write, indicators, near) {
  const vars = { v: 7, w: 0 }, arr = [5, 5, 5, 5], loops = [];
  const value = e => {
    if (typeof e === 'number') return e;
    if (e.a) return read[e.a];
    if (e.v) return vars[e.v];
    if (e.k) return indicators[e.k];
    if (e.i) return loops.at(-1);
    if (e.one) return value(e.of); // only used with something no path changes
    if (e.near !== undefined) return near(value(e.near));
    if (e.at !== undefined) return arr[value(e.at)];
    return value(e.sum[0]) + value(e.sum[1]);
  };
  /** `then`: what the wires at the end of the list lead into. */
  const run = (list, then = () => {}) => {
    if (list.length === 0) return then();
    const [s, ...rest] = list, on = () => run(rest, then);
    if (s[0] === 'meet') { run(COMPARE[s[1][0]](value(s[1][1]), s[1][2]) ? s[2] : s[3], on); if (s[4]) run(s[4]); return; }
    if (s[0] === 'pick') return run(s[2][value(s[1])], on);
    if (s[0] === 'twice') { run(s[1], on); return run(s[2], on); }
    if (s[0] === 'macro') return run(s[1], on);
    if (s[0] === 'set') write[s[1]] = value(s[2]);
    else if (s[0] === 'var') vars[s[1]] = value(s[2]);
    else if (s[0] === 'arr') { const at = value(s[1]); arr[at] = value(s[2]); }
    else if (s[0] === 'ind') indicators[s[1]] = value(s[2]);
    else if (s[0] === 'if') run(COMPARE[s[1][0]](value(s[1][1]), s[1][2]) ? s[2] : s[3]);
    else for (let k = 0; k < s[1]; k++) { loops.push(k); run(s[2]); loops.pop(); }
    on();
  };
  run(program);
}

/** The same program without meeting points or macros: what follows them drawn once per path. */
function byHand(list) {
  const out = [];
  for (const [i, s] of list.entries()) {
    const rest = list.slice(i + 1), then = part => byHand([...part, ...rest]);
    if (s[0] === 'meet') return [...out, ['if', s[1], then(s[2]), then(s[3])], ...byHand(s[4] ?? [])];
    if (s[0] === 'pick') return [...out, ['pick', s[1], s[2].map(then)]];
    if (s[0] === 'twice') return [...out, ...then(s[1]), ...then(s[2])];
    if (s[0] === 'macro') return [...out, ...then(s[1])];
    out.push(s[0] === 'if' ? ['if', s[1], byHand(s[2]), byHand(s[3])] : s[0] === 'loop' ? ['loop', s[1], byHand(s[2])] : s);
  }
  return out;
}

// --- program → graph --------------------------------------------------------
const ROOTS = {
  step: { kind: 'cells', entity: true, wasm: 'step' },
  initEvent: { kind: 'cells', entity: true, wasm: 'init' },
  inputColor: { kind: 'cells', entity: true, wasm: 'inputColor_map', config: { mappingId: 'map' } },
  outputMapping: { kind: 'cells', entity: false, reads: true, wasm: 'outputMapping_map', config: { mappingId: 'map' } },
  gridInit: { kind: 'cells', entity: false },
  gridPeriodic: { kind: 'cells', entity: false, config: { period: 1, phase: 0 } },
  behaviourStep: { kind: 'agents', entity: true, wasm: 'behaviour', abi: 'loop' },
  periodicStep: { kind: 'agents', entity: true, wasm: 'behaviour', abi: 'loop', config: { period: 1, phase: 0 } },
  divisionEvent: { kind: 'agents', entity: true, abi: 'division' },
  agentInputMapping: { kind: 'agents', entity: true, abi: 'input', config: { mappingId: 'map' } },
  agentInit: { kind: 'agents', entity: false, abi: 'init' },
  agentPeriodic: { kind: 'agents', entity: false, abi: 'init', config: { period: 1, phase: 0 } },
  agentOutputMapping: { kind: 'agents', entity: false, reads: true, abi: 'loop', config: { mappingId: 'map' } },
};
const INDICATORS = ['k', 'b', 'c'];
// KNOWN FAULT, not of meeting points: under these three roots the JS engine never declares
// the Local Variables, so one that is read before it is set throws. They are declared here
// and every rule sets them first.
for (const root of ['initEvent', 'inputColor', 'outputMapping']) ROOTS[root].undeclared = true;
Object.assign(globalThis, { _var_v: 0, _var_w: 0, _var_arr: [0, 0, 0, 0] });
const PROLOGUE = [['var', 'v', 7], ['var', 'w', 0], ...[0, 1, 2, 3].map(i => ['arr', i, 5])];

function modelOf(program, { root, sync, d3, cells = sync }) {
  const spec = ROOTS[root], agents = spec.kind === 'agents';
  let made = 0;
  const macroDefs = [], loops = [], shared = new Map();
  const writer = () => {
    const nodes = [], edges = [];
    const g = {
      nodes, edges,
      node: (nodeType, config = {}) => { const id = `n${made++}`; nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } }); return id; },
      wire: (cat, from, to) => edges.push({ id: `e${made++}`, source: from[0], target: to[0], sourceHandle: `output_${cat}_${from[1]}`, targetHandle: `input_${cat}_${to[1]}` }),
      into: (froms, id, port) => { for (const f of froms) g.wire('flow', f, [id, port]); },
    };
    return g;
  };
  const value = (g, e, id, port, config) => {
    if (typeof e === 'number') { config[`_port_${port}`] = String(e); return; }
    g.wire('value', output(g, e), [id, port]);
  };
  const output = (g, e) => {
    if (typeof e === 'number') return [g.node('getConstant', { constType: 'integer', constValue: String(e) }), 'value'];
    if (e.one) { if (!shared.has(e.one)) shared.set(e.one, output(g, e.of)); return shared.get(e.one); }
    if (e.i) return [loops.at(-1), 'index'];
    if (e.chance) return [g.node('getRandom', { randomType: 'integer', _port_min: '0', _port_max: '999' }), 'value'];
    if (e.near !== undefined) {
      const config = {}, id = g.node('getNearbyAgents', config), count = g.node('arrayLength');
      value(g, e.near, id, 'radius', config);
      g.wire('value', [id, 'agents'], [count, 'array']);
      return [count, 'length'];
    }
    if (e.a) return spec.entity || spec.reads ? [g.node('getCellAttribute', { attributeId: e.a }), 'value'] : [g.node('getConstant', { constType: 'integer', constValue: '1' }), 'value'];
    if (e.v) return [g.node('getVariable', { variableId: e.v }), 'value'];
    if (e.k) return [g.node('getIndicator', { indicatorId: e.k }), 'value'];
    if (e.at !== undefined) {
      const config = {}, id = g.node('arrayElement', config);
      g.wire('value', [g.node('getVariable', { variableId: 'arr' }), 'value'], [id, 'array']);
      value(g, e.at, id, 'position', config);
      return [id, 'value'];
    }
    const config = { operation: '+' }, id = g.node('arithmeticOperator', config);
    value(g, e.sum[0], id, 'x', config);
    value(g, e.sum[1], id, 'y', config);
    return [id, 'result'];
  };
  /** Draw `list` after `from`, a list of flow outputs; returns the open ends. */
  // KNOWN FAULT, not of meeting points: expandMacros loses a flow wire that goes straight
  // from one macro to another, or through an empty one. A Sequence goes between them.
  const macros = new Set();
  const apart = (g, from) => {
    if (!from.some(([id]) => macros.has(id))) return from;
    const id = g.node('sequence', {});
    g.into(from, id, 'do');
    return [[id, 'first']];
  };
  const draw = (g, from, list) => {
    for (const s of list) {
      const step = (type, config, port = 'do') => { const id = g.node(type, config); g.into(from, id, port); return id; };
      if (s[0] === 'set' || s[0] === 'var' || s[0] === 'ind') {
        const [type, config] = s[0] === 'var' ? ['setVariable', { variableId: s[1] }]
          : s[0] === 'set' && spec.entity ? ['setAttribute', { attributeId: s[1] }] : ['setIndicator', { indicatorId: s[1] }];
        const id = step(type, config);
        value(g, s[2], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'arr') {
        const config = { variableId: 'arr' }, id = step('setArrayElement', config);
        value(g, s[1], id, 'index', config);
        value(g, s[2], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'if' || s[0] === 'meet') {
        const id = step('conditional', {}, 'check'), config = { operation: s[1][0], compareType: 'numerical' }, test = g.node('statement', config);
        value(g, s[1][1], test, 'x', config);
        value(g, s[1][2], test, 'y', config);
        g.wire('value', [test, 'result'], [id, 'condition']);
        const ends = [...draw(g, [[id, 'then']], s[2]), ...draw(g, [[id, 'else']], s[3])];
        if (s[4]) draw(g, [[id, 'next']], s[4]);
        from = s[0] === 'meet' ? ends : [[id, 'next']];
      } else if (s[0] === 'pick') {
        const config = { mode: 'value', firstMatchOnly: true, valueType: 'integer', caseCount: s[2].length };
        s[2].forEach((_, k) => { config[`case_${k}_value`] = String(k); config[`_port_case_${k}_val`] = String(k); config[`case_${k}_op`] = '=='; });
        const id = step('switch', config, 'check');
        value(g, s[1], id, 'value', config);
        from = s[2].flatMap((branch, k) => draw(g, [[id, `case_${k}`]], branch));
      } else if (s[0] === 'loop') {
        const id = step('loop', { mode: 'count', _port_count: String(s[1]) });
        loops.push(id);
        draw(g, [[id, 'body']], s[2]);
        loops.pop();
        from = [[id, 'next']];
      } else if (s[0] === 'macro') {
        const id = `macro${made++}`, inner = writer(), start = inner.node('macroInput', { macroDefId: id }), end = inner.node('macroOutput', { macroDefId: id });
        inner.into(apart(inner, draw(inner, [[start, 'do']], s[1])), end, 'next');
        const port = (portId, internalNodeId) => ({ portId, label: portId, dataType: 'any', category: 'flow', internalNodeId, internalPortId: portId });
        macroDefs.push({ id, name: id, nodes: inner.nodes, edges: inner.edges, exposedInputs: [port('do', start)], exposedOutputs: [port('next', end)] });
        from = apart(g, from);
        from = [[step('macro', { macroDefId: id }), 'next']];
        macros.add(from[0][0]);
      } else {
        const id = step('sequence', {});
        from = [...draw(g, [[id, 'first']], s[1]), ...draw(g, [[id, 'then']], s[2])];
      }
    }
    return from;
  };
  const main = writer();
  draw(main, [[main.node(root, { ...spec.config }), 'do']], [...(spec.undeclared ? PROLOGUE : []), ...program]);
  if (!agents && root !== 'step') main.node('step');
  if (agents && spec.wasm === undefined) main.node('behaviourStep');
  const attributes = ['a', 'b', 'c'].map(id => ({ id, name: id, type: 'integer', defaultValue: '0', description: '', isModelAttribute: false }));
  const variables = [
    { id: 'v', name: 'v', kind: 'scalar', dataType: 'integer', initialValue: '7' }, { id: 'w', name: 'w', kind: 'scalar', dataType: 'integer', initialValue: '0' },
    { id: 'arr', name: 'arr', kind: 'array', dataType: 'integer', length: 4, initialValue: '5' },
  ];
  const [W, H] = agents ? [20, 20] : [4, 3], D = d3 ? (agents ? 8 : 2) : 1;
  const mapping = { id: 'map', name: 'map', description: '', isAttributeToColor: /output/i.test(root) };
  return {
    schemaVersion: 2,
    properties: {
      name: 'meeting paths', author: '', goal: '', description: '', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: cells ? 'synchronous' : 'asynchronous',
      asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: D, dimension: d3 ? '3d' : '2d', useWasm: true, tags: [],
    },
    topologyMode: { gridCells: !agents, agents },
    ...(agents ? { centerBased: {
      enabled: true, maxAgents: 100, maxBonds: 4, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 2, agentUpdateMode: sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'manual', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: false },
    } } : {}),
    attributes: agents ? [] : attributes, agentAttributes: agents ? attributes : [], bondAttributes: [],
    neighborhoods: [{ id: 'hood', name: 'hood', description: '', coords: [[0, 1]], ...(d3 ? { coords3d: [[0, 0, 1]] } : {}), margin: 1, tags: {} }],
    mappings: agents ? [] : [mapping], agentMappings: agents ? [mapping] : [],
    indicators: INDICATORS.map(id => ({ id, name: id, kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'accumulated', watched: true })),
    variables: agents ? [] : variables, agentVariables: agents ? variables : [],
    graphNodes: agents ? [] : main.nodes, graphEdges: agents ? [] : main.edges, agentGraphNodes: agents ? main.nodes : [], agentGraphEdges: agents ? main.edges : [],
    overseerGraphNodes: [], overseerGraphEdges: [], macroDefs, presets: [],
  };
}

// --- running it ---------------------------------------------------------------
const START = { a: i => i % 4, b: () => 0, c: () => 0 };
const NAMES = Object.keys(START);

/** Where agent `i` starts; state-machine-gpu-page.mjs puts them at the same places. */
const place = (i, D) => ({ x: 4 + (i % 5) * 1.1, y: 4 + Math.floor(i / 5) * 1.1, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 });

/** The program itself, over every entity. */
function expected(program, opts, count) {
  const spec = ROOTS[opts.root], [W, H, D] = [20, 20, opts.d3 ? 8 : 1], at = i => place(i, D);
  const gap = (p, q, size) => { const d = Math.abs(p - q); return Math.min(d, size - d); };
  const now = Object.fromEntries(NAMES.map(n => [n, Array.from({ length: count }, (_, i) => START[n](i))]));
  const indicators = { k: 0, b: 0, c: 0 };
  const atOnce = !opts.sync || spec.abi === 'division' || spec.abi === 'input';
  for (let i = 0; i < (spec.entity || spec.reads ? count : 1); i++) {
    const read = spec.entity || spec.reads ? Object.fromEntries(NAMES.map(n => [n, now[n][i]])) : { a: 1, b: 1, c: 1 };
    const write = !spec.entity ? indicators : atOnce ? read : { ...read };
    const near = radius => {
      let n = 0;
      for (let j = 0; j < count; j++) if (j !== i && Math.hypot(gap(at(i).x, at(j).x, W), gap(at(i).y, at(j).y, H)) <= radius) n++;
      return n;
    };
    interpret(program, read, write, indicators, near);
    if (spec.entity) for (const n of NAMES) now[n][i] = write[n];
  }
  return { ...now, ind: Object.values(indicators) };
}
/** What each engine gave: [engine, values or an error message]. */
const differs = (got, want) => {
  if (typeof got === 'string') return got;
  for (const n of [...NAMES, 'ind']) for (let i = 0; i < want[n].length; i++) if (got[n][i] !== want[n][i]) return `${n}[${i}] = ${got[n][i]}, want ${want[n][i]}`;
  return null;
};
const N_CELLS = d3 => (d3 ? 24 : 12), N_AGENTS = 10;

async function runCells(M, model, opts) {
  const spec = ROOTS[opts.root], out = [];
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties, N = W * H * D;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  const code = { step: js.stepCode, initEvent: js.initCode, inputColor: js.inputColorCodes[0]?.code, outputMapping: js.outputMappingCodes[0]?.code, gridInit: js.gridInitCode, gridPeriodic: js.gridPeriodicCodes[0]?.code }[opts.root];
  if (js.error || !code) return [['JS', js.error ?? 'no code']];
  const fresh = () => Object.fromEntries(NAMES.map(n => [n, Int32Array.from({ length: N }, (_, i) => START[n](i))]));
  const read = fresh(), write = opts.sync ? fresh() : read, indicators = [0, 0, 0];
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(code)[1].split(',').map(s => s.trim()).filter(Boolean);
  const order = Int32Array.from({ length: N }, (_, i) => i);
  const bag = {
    total: N, W, H, D, WH: W * H, modelAttrs: {}, colors: new Uint8ClampedArray(N * 4), activeViewer: 'map', _indicators: indicators, _linkedResults: {}, _rngState: new Uint32Array([1]), _stopFlag: new Uint32Array(1),
    glyphCodes: new Uint32Array(0), glyphColors: new Uint32Array(0), order, _skipped: new Uint8Array(N), _generation: 0, _r: 0, _g: 0, _b: 0,
  };
  for (const n of NAMES) { bag[`r_${n}`] = read[n]; bag[`w_${n}`] = write[n]; }
  const nbr = new Int32Array(N);
  const call = idx => { bag.idx = idx; (0, eval)(code)(...params.map(p => (p in bag ? bag[p] : /Sz|size/i.test(p) ? 1 : nbr))); };
  try {
    if (opts.root === 'inputColor') for (let i = 0; i < N; i++) call(i); else call(0);
    out.push(['JS', { ...write, ind: indicators }]);
  } catch (e) { out.push(['JS', e.message]); }
  if (spec.wasm) {
    const layout = M.computeLayoutFromModel(model);
    const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
    if (wasm.error) out.push(['WASM', wasm.error ?? 'no code']);
    else {
      const mem = new WebAssembly.Memory({ initial: layout.pages });
      const { pow, exp, log, sin, cos, tan, tanh } = Math;
      const { instance } = await WebAssembly.instantiate(wasm.bytes, { env: { mem, pow, exp, log, sin, cos, tan, tanh, fmod: (a, b) => a % b } });
      new Int32Array(mem.buffer, layout.orderOffset, N).set(order);
      new Uint32Array(mem.buffer, layout.rngStateOffset, 1)[0] = 1;
      const first = fresh();
      for (const n of NAMES) for (const at of [layout.attrReadOffset, layout.attrWriteOffset]) new Int32Array(mem.buffer, at[n], N).set(first[n]);
      if (opts.root === 'inputColor') for (let i = 0; i < N; i++) instance.exports[spec.wasm](i, 0, 0, 0); else instance.exports[spec.wasm](N);
      const got = Object.fromEntries(NAMES.map(n => [n, new Int32Array(mem.buffer, layout.attrWriteOffset[n], N)]));
      out.push(['WASM', { ...got, ind: INDICATORS.map(n => new Float64Array(mem.buffer, layout.indicatorOffset[n], 1)[0]) }]);
    }
  }
  if (opts.root === 'step' && opts.sync) { const gpu = M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model); const lost = gpu.error ? [] : unresolvedNames(gpu.shaderCode); if (gpu.error || lost.length) out.push(['WebGPU', gpu.error || `the shader does not know ${lost}`]); }
  return out;
}

async function runAgents(M, model, opts) {
  const spec = ROOTS[opts.root], out = [];
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties, N = N_AGENTS;
  const js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const code = { divisionEvent: js.divisionCode, agentInputMapping: js.inputMappingCodes[0]?.code, agentInit: js.initCode, agentPeriodic: js.periodicCodes[0]?.code, agentOutputMapping: js.outputMappingCodes[0]?.code }[opts.root] ?? js.behaviourCode;
  if (js.error || !code) return [['JS', js.error ?? 'no code']];
  const wasm = spec.wasm ? M.compileAgentGraphWasmForModel(model) : null;
  const specs = NAMES.map(id => ({ id, type: 'integer', defaultValue: 0 }));
  const extras = { ...M.buildAgentLayoutExtras(model), fieldTotal: W * H * D, syncAttrs: opts.sync };
  const common = { syncAttrs: opts.sync, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
  const bins = M.computeAgentMaxHashBins(W, H, D, 1.5, 0.5, 2);
  const store = more => {
    const s = M.createAgentStore(model.centerBased, specs, { ...more, ...common });
    s.worldWidth = W; s.worldHeight = H; s.worldDepth = D;
    M.seedAgents(s, Array.from({ length: N }, (_, i) => place(i, D)), 0.5);
    for (const n of NAMES) for (let i = 0; i < N; i++) { s.attrRead[n][i] = START[n](i); s.attrWrite[n][i] = START[n](i); }
    return s;
  };
  const A = store({ wasmBacked: false }), hash = M.buildSpatialHash(A, 2, W, H, D, true, bins), indicators = new Float64Array(3);
  const shape = { is3d: D > 1, agentAttrs: A.attrSpecs, fieldAttrs: [], hasLookupTables: false, bondAttrs: A.bondAttrSpecs, usesGeneration: opts.root === 'periodicStep' || opts.root === 'agentPeriodic', gates: A.fieldGates };
  const call = idx => (0, eval)(code)(...(spec.abi === 'input' ? [0, 0, 0] : []), ...M.buildAgentAbiArgs(spec.abi, shape, A, {
    hash, emptyI32: new Int32Array(0), modelAttrs: {}, viewer: 'map', indicators, rngState: new Uint32Array([1]), stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1),
    lookupTables: {}, width: W, height: H, total: W * H * D, torus: true, fieldArray: () => undefined, generation: 0, idx, daughterIndex: 0, axisX: 1, axisY: 0, agentCreate: () => -1, agentAddToWorld: () => {}, seedBase: 0,
  }));
  const single = spec.abi === 'division' || spec.abi === 'input';
  try {
    if (single) for (let i = 0; i < N; i++) call(i); else call(0);
    out.push(['JS', { ...Object.fromEntries(NAMES.map(n => [n, (single ? A.attrRead : A.attrWrite)[n]])), ind: indicators }]);
  } catch (e) { out.push(['JS', e.message]); }
  if (wasm) {
    if (wasm.error || wasm.bytes.length === 0) out.push(['WASM', wasm.error ?? 'no code']);
    else {
      const B = store({ wasmBacked: true, maxHashBins: wasm.layout.maxHashBins, layoutExtras: extras }), buf = B.memory.buffer, L = B.layout;
      const inst = await M.instantiateAgentWasm(wasm.bytes, B.memory);
      new Uint32Array(buf, L.rngStateOffset, 1)[0] = 1;
      const nb = hash.nBinsX * hash.nBinsY * hash.nBinsZ;
      new Int32Array(buf, L.hashBinStartOffset, nb + 1).set(hash.binStart.subarray(0, nb + 1));
      new Int32Array(buf, L.hashBinAgentsOffset, hash.binStart[nb]).set(hash.binAgents.subarray(0, hash.binStart[nb]));
      inst.behaviour(B.highWater, 1, hash.nBinsX, hash.nBinsY, hash.nBinsZ, hash.binSizeX, hash.binSizeY, hash.binSizeZ, W, H, D, 1, hash.originX, hash.originY, hash.originZ);
      out.push(['WASM', { ...Object.fromEntries(NAMES.map(n => [n, B.attrWrite[n]])), ind: new Float64Array(B.memory.buffer, L.indicatorsOffset, 3) }]);
    }
    if (!M.isAgentGraphWebGPUSupported(model)) out.push(['WebGPU', 'not supported']);
    else { const lost = unresolvedNames(M.compileAgentGraphWebGPUForModel(model).shaderCode); if (lost.length) out.push(['WebGPU', `the shader does not know ${lost}`]); }
  }
  return out;
}
const run = (M, program, opts) => (ROOTS[opts.root].kind === 'cells' ? runCells : runAgents)(M, modelOf(program, opts), opts);
const countOf = opts => (ROOTS[opts.root].kind === 'agents' ? N_AGENTS : N_CELLS(opts.d3));
/** Every engine against the program itself; '' when all agree. */
async function check(M, program, opts) {
  const want = expected(program, opts, countOf(opts));
  return (await run(M, program, opts)).map(([engine, got]) => { const d = differs(got, want); return d && `${engine}: ${d}`; }).filter(Boolean).join(' | ');
}

// ===========================================================================
// A. Hand-written rules
// ===========================================================================
const V = { v: 'v' }, W_ = { v: 'w' }, A_ = { a: 'a' }, K = { k: 'k' };
const plus = (x, y) => ({ sum: [x, y] });
const RULES = {
  'both branches set a variable, the next node stores it': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', V]],
  'the same, drawn without a meeting point': [['if', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', V]],
  'only one branch sets it': [['meet', ['>', A_, 1], [['var', 'v', 1]], []], ['set', 'b', V]],
  'set before the branches, never on the way': [['var', 'v', 3], ['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'b', V]],
  'the value goes through arithmetic': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', plus(plus(V, 10), A_)]],
  'a branch reads what it set itself, and meets the other later': [['meet', ['>', A_, 0], [['var', 'v', 1], ['set', 'b', V]], []], ['set', 'c', 5]],
  'a loop in a branch, its index in a sum': [['meet', ['>', A_, 1], [], [['loop', 3, [['arr', { i: 1 }, plus({ i: 1 }, 1)], ['var', 'v', plus(V, 1)]]], ['set', 'c', V]]], ['set', 'b', 5]],
  'two meeting points in a row, then more nodes': [['meet', ['>', A_, 1], [], []], ['meet', ['>', A_, 2], [], []], ['var', 'v', 1], ['set', 'b', V], ['set', 'c', W_]],
  'a meeting point in a branch, nothing set on the way': [['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [], []]], []], ['set', 'b', 1], ['set', 'c', plus(W_, 3)]],
  'a second meeting point is first reached past the other': [['pick', A_, [[], [['var', 'w', 1]], [['meet', ['>', A_, 5], [], []], ['set', 'c', 1]], []]], ['var', 'v', 1], ['set', 'b', V], ['set', 'c', W_]],
  'run twice, with a plain value in a branch': [['twice', [], []], ['if', ['>', A_, 0], [['set', 'b', plus(A_, 1)]], []]],
  'one plain value, read in both branches with the variable': [['if', ['>', A_, 0], [['if', ['>', A_, 1], [['var', 'v', 1], ['set', 'b', plus(V, { one: 'a', of: A_ })]], [['var', 'v', 2], ['set', 'b', plus(V, { one: 'a', of: A_ })]]]], []]],
  'the same inside a branch': [['if', ['>', A_, 0], [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', plus(V, A_)], ['set', 'c', plus(A_, V)]], [['set', 'b', 9]]]],
  'a second variable is computed from it after the meeting': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['var', 'w', plus(V, V)], ['set', 'b', W_], ['set', 'c', V]],
  'a switch with four ways into one node': [['pick', A_, [[['var', 'v', 10]], [['var', 'v', 20]], [], [['var', 'v', 40]]]], ['set', 'b', V]],
  'an array element': [['arr', A_, 9], ['meet', ['>', A_, 1], [['arr', 0, 1]], [['arr', 0, 2]]], ['set', 'b', { at: 0 }], ['set', 'c', { at: A_ }]],
  'an array element whose place is a variable': [['meet', ['>', A_, 1], [['var', 'v', 1], ['arr', 1, 11]], [['var', 'v', 2], ['arr', 2, 22]]], ['set', 'b', { at: V }]],
  'nested: a meeting point inside a branch of another': [
    ['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [['var', 'v', 1]], [['var', 'v', 2]]], ['var', 'w', V]], [['var', 'w', 3]]], ['set', 'b', W_], ['set', 'c', V]],
  'one meeting point after another': [
    ['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', V], ['meet', ['==', V, 1], [['var', 'v', plus(V, 10)]], [['var', 'v', plus(V, 20)]]], ['set', 'c', V]],
  'three in a row': [['meet', ['>', A_, 0], [['var', 'v', 1]], []], ['meet', ['>', A_, 1], [['var', 'w', V]], []], ['meet', ['>', A_, 2], [['var', 'v', plus(W_, 5)]], []], ['set', 'b', V], ['set', 'c', W_]],
  'a loop leads to the meeting point': [['meet', ['>', A_, 1], [['loop', 3, [['var', 'v', plus(V, 1)]]]], [['var', 'v', 0]]], ['set', 'b', V]],
  'a meeting point inside a loop': [['var', 'v', 0], ['loop', 3, [['meet', ['>', A_, 1], [['var', 'w', plus(V, 1)]], [['var', 'w', plus(V, 2)]]], ['var', 'v', W_]]], ['set', 'b', V]],
  'a loop after the meeting point': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['loop', 2, [['var', 'w', plus(W_, V)]]], ['set', 'b', W_]],
  'the same nodes run twice, one after the other': [['twice', [['var', 'v', 1]], [['var', 'v', 2]]], ['var', 'w', plus(W_, V)], ['set', 'b', W_]],
  'the same nodes run twice and count for themselves': [['var', 'v', 0], ['twice', [], []], ['var', 'v', plus(V, 1)], ['set', 'b', V]],
  'the branches are in a macro': [['macro', [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', V]]], ['set', 'c', V]],
  'the branches meet at a macro': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['macro', [['set', 'b', V]]]],
  'the DONE of the If runs last': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]], [['set', 'c', plus(W_, V)]]], ['var', 'w', plus(V, 10)], ['set', 'b', W_], ['var', 'v', 50]],
  "a loop's index after the meeting point": [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['loop', 4, [['arr', { i: 1 }, plus(V, { i: 1 })]]], ['set', 'b', { at: 3 }], ['set', 'c', { at: 1 }]],
  'a condition reads it after the meeting': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['if', ['==', V, 1], [['set', 'b', 5]], [['set', 'b', 6]]]],
};
/** Agents only: how many are near, by a radius that was set on the way. */
const NEAR_RULES = {
  'the radius of a list is set on the way': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', { near: V }]],
  'as many lists as the engines have, met four ways': [
    ['pick', A_, [[['var', 'v', 1], ['var', 'w', 2]], [['var', 'v', 2], ['var', 'w', 1]], [['var', 'v', 2], ['var', 'w', 2]], [['var', 'v', 1], ['var', 'w', 1]]]],
    ['set', 'b', plus(plus({ near: V }, { near: W_ }), plus({ near: V }, 100))], ['if', ['>', V, 1], [['set', 'c', { near: W_ }]], [['set', 'c', 3]]]],
};
/** KNOWN FAULT, not of meeting points: an indicator read after it was set gives the value
 *  from before, on every engine. Only compared with the same rule drawn by hand. */
const INDICATOR_RULES = {
  'an indicator, without a meeting point': [['ind', 'k', plus(A_, 1)], ['set', 'b', K]],
  'an indicator set in both branches': [['meet', ['>', A_, 1], [['ind', 'k', 1]], [['ind', 'k', 2]]], ['set', 'b', K]],
};
/** An attribute is written and read again: only under roots where a write is seen at once. */
const ATTRIBUTE_RULES = {
  'an attribute, without a meeting point': [['set', 'c', plus(A_, 1)], ['set', 'b', { a: 'c' }]],
  'an attribute read, written and read again, without a meeting point': [['set', 'b', { a: 'c' }], ['set', 'c', plus(A_, 1)], ['set', 'b', { a: 'c' }]],
  'an attribute set in both branches': [['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'b', { a: 'c' }]],
  'an attribute set in one branch': [['meet', ['>', A_, 1], [['set', 'a', 9]], []], ['set', 'b', plus(A_, 1)], ['set', 'c', A_]],
  'an attribute and a variable': [['meet', ['>', A_, 1], [['set', 'c', 1], ['var', 'v', 3]], [['set', 'c', 2]]], ['set', 'b', plus({ a: 'c' }, V)]],
};
const cases = function* () {
  for (const root of Object.keys(ROOTS)) for (const d3 of [false, true]) for (const sync of [true, false]) {
    yield { root, sync, d3 };
    if (ROOTS[root].kind === 'agents') yield { root, sync, d3, cells: !sync };
  }
};
const nameOf = o => `${o.root} ${o.sync ? 'sync' : 'async'}${o.cells === undefined ? '' : o.cells ? ' (cells sync)' : ' (cells async)'} ${o.d3 ? '3D' : '2D'}`;
const isStep = o => ['step', 'initEvent', 'behaviourStep', 'periodicStep'].includes(o.root);
/** Does the rule see its own writes to an attribute? */
const seesWrites = o => (isStep(o) ? !o.sync : o.root === 'divisionEvent' || o.root === 'agentInputMapping');
/** KNOWN FAULT, not of meeting points: two nodes that read one attribute are merged into
 *  one read (accessor CSE) although a write between them is seen — on WASM and WebGPU when
 *  the agents are asynchronous and the CELLS are not, on JS in a Division Event or an input
 *  mapping of synchronous agents. */
const mergesReads = o => ROOTS[o.root].kind === 'agents' && (isStep(o) ? !o.sync && o.cells === true : o.sync);
const READS_TWICE = ['an attribute read, written and read again, without a meeting point', 'an attribute set in one branch'];

// ===========================================================================
// B. Random rules
// ===========================================================================
function randomRule(seed, o) {
  let state = (seed * 2654435761) >>> 0 || 1, meetings = 0;
  const int = n => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % n; };
  const pickOne = list => list[int(list.length)];
  const attributes = ['a', ...(mergesReads(o) || (o.root === 'inputColor' && !o.sync) ? [] : ['b', 'c'])];
  const E = (depth, inLoop) => pickOne([
    () => int(9), () => ({ a: pickOne(attributes) }), () => ({ v: pickOne(['v', 'w']) }), () => ({ v: pickOne(['v', 'w']) }), () => ({ at: pickOne([int(4), A_]) }),
    () => (inLoop ? { i: 1 } : { v: 'v' }), () => (depth > 0 ? { sum: [E(depth - 1, inLoop), E(depth - 1, inLoop)] } : { v: 'w' }),
  ])();
  const COND = inLoop => [pickOne(['==', '>', '<']), E(1, inLoop), int(8)];
  const body = (depth, inLoop, n = 1 + int(3)) => Array.from({ length: n }, () => statement(depth, inLoop));
  const statement = (depth, inLoop) => {
    const kind = int(depth > 0 ? 13 : 5);
    if (kind < 2) return ['var', pickOne(['v', 'w']), E(1, inLoop)];
    if (kind === 2) return ['arr', pickOne([int(4), A_]), E(1, inLoop)];
    if (kind < 5) return ['set', pickOne(['b', 'c']), E(1, inLoop)];
    const branch = () => (int(4) ? body(depth - 1, inLoop) : []);
    if (kind > 8 && meetings < 3) {
      meetings++;
      if (kind === 12) return ['pick', A_, [branch(), branch(), branch(), branch()]];
      if (kind === 11) return ['twice', branch(), branch()];
      return ['meet', COND(inLoop), branch(), branch(), ...(int(3) ? [] : [body(0, inLoop)])];
    }
    if (kind < 8) return ['if', COND(inLoop), body(depth - 1, inLoop), branch()];
    return int(2) ? ['loop', 1 + int(3), body(depth - 1, true)] : ['macro', [['var', 'v', E(1, false)], ...body(depth - 1, false)]];
  };
  return [...body(3, false, 3 + int(3)), ['set', 'b', plus(V, { at: int(4) })], ['set', 'c', W_]];
}

// ===========================================================================
// C. Chance, and indicators: against the same rule drawn by hand
// ===========================================================================
const R = { chance: 1 };
const CHANCE = {
  'a number drawn after the meeting point': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['set', 'b', plus(V, R)]],
  'a number drawn in a loop after it': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['loop', 4, [['arr', { i: 1 }, R]]], ['set', 'b', { at: 0 }], ['set', 'c', { at: 3 }]],
  'a number drawn in a loop, added to the variable': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['loop', 4, [['arr', { i: 1 }, plus(V, R)]]], ['set', 'b', { at: 0 }], ['set', 'c', { at: 3 }]],
  'a number drawn in a loop, nothing set on the way': [['meet', ['>', A_, 1], [['set', 'c', 1]], []], ['loop', 4, [['set', 'b', R]]]],
};

// ===========================================================================
// Running it
// ===========================================================================
const SEEDS = 60;
const written = [];
async function sections(M, report, only) {
  const wants = x => !only || only.includes(x);
  for (const o of cases()) {
    const name = nameOf(o), agents = ROOTS[o.root].kind === 'agents';
    const rules = [];
    if (wants('A')) {
      const near = agents && (o.root === 'behaviourStep' || o.root === 'periodicStep') ? NEAR_RULES : {};
      for (const [rule, program] of Object.entries({ ...RULES, ...near, ...(seesWrites(o) ? ATTRIBUTE_RULES : {}) })) {
        if (!(mergesReads(o) && READS_TWICE.includes(rule))) rules.push([`A ${rule} [${name}]`, program]);
      }
    }
    if (wants('B')) for (let seed = 1; seed <= SEEDS; seed++) rules.push([`B rule ${seed} [${name}]`, randomRule(seed + 1000 * Object.keys(ROOTS).indexOf(o.root), o)]);
    for (const [label, program] of rules) {
      report(label, await check(M, program, o));
      if (WRITE && (o.root === 'step' ? o.sync : ['behaviourStep', 'periodicStep'].includes(o.root))) {
        const n = countOf(o), want = expected(program, o, n);
        written.push({ label, opts: { agents, sync: o.sync, d3: o.d3 }, model: modelOf(program, o), attrs: NAMES.map(id => [id, 'integer']), start: NAMES.map(id => Array.from({ length: n }, (_, i) => START[id](i))), want: NAMES.map(id => Array.from(want[id])) });
      }
    }
    if (wants('C')) for (const [rule, program] of Object.entries({ ...CHANCE, ...INDICATOR_RULES })) {
      const drawn = await run(M, byHand(program), o), met = await run(M, program, o);
      report(`C ${rule} [${name}]`, met.map(([engine, got], i) => { const d = typeof drawn[i][1] === 'string' ? drawn[i][1] : differs(got, drawn[i][1]); return d && `${engine}: ${d} (by hand)`; }).filter(Boolean).join(' | '));
      if (rule.includes('in a loop') && program[1][0] === 'loop') for (const [engine, got] of met) {
        if (typeof got !== 'string' && rule !== 'a number drawn in a loop, nothing set on the way') report(`C ${rule}: a new number each time [${name}] ${engine}`, (ROOTS[o.root].entity ? [...got.b].every((x, i) => x === got.c[i]) : got.ind[1] === got.ind[2]) ? 'every pass gave the same number' : '');
      }
    }
  }
  if (wants('D')) await unchanged(M, report);
}

/** D. What must stay as it was. */
async function unchanged(M, report) {
  const cell = { root: 'step', sync: true, d3: false }, agent = { root: 'behaviourStep', sync: false, d3: false };
  const copies = (program, o, trace) => {
    const m = modelOf(program, o);
    const r = o === cell ? M.compileGraph(m.graphNodes, m.graphEdges, m, trace ? { trace: true } : undefined) : M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0, trace ? { trace: true } : undefined);
    const code = o === cell ? r.stepCode : r.behaviourCode;
    return { code, copied: /_path\d+/.test(code), origin: r.trace?.origin, model: m, error: r.error };
  };
  const meet = ['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]];
  for (const o of [cell, agent]) {
    const none = (what, program) => report(`D ${what} [${nameOf(o)}]`, copies(program, o).copied ? 'copied' : '');
    none('a variable that is set before the paths split', RULES['set before the branches, never on the way']);
    none('two paths that change nothing', [['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'b', plus(V, 1)]]);
    none('one node read after the meeting point AND after the If', [[...meet, [['set', 'c', { one: 'v', of: V }]]], ['set', 'b', { one: 'v', of: V }]]);
    report(`D and one that needs it is copied [${nameOf(o)}]`, copies([meet, ['set', 'b', V]], o).copied ? '' : 'not copied');
    // WebGPU does not run here (see --write); that each path computes for itself is seen in its shader.
    const m = modelOf([['twice', [['var', 'w', 1]], [['var', 'w', 2]]], ['set', 'b', plus(W_, 3)]], o), shader = JSON.stringify(o === cell ? M.compileGraphWebGPU(m.graphNodes, m.graphEdges, m) : M.compileAgentGraphWebGPUForModel(m));
    const sums = shader.match(/_var_?w\b[^;]*\+/g)?.length ?? 0;
    report(`D and on WebGPU each path computes its own [${nameOf(o)}]`, sums === 2 ? '' : `computed ${sums} times`);
    const t = copies([meet, ['loop', 2, [['var', 'w', plus(W_, V)]]], ['macro', [['set', 'b', W_]]]], o, true);
    const ids = [...new Set(t.code.match(/"[^"]*_path\d+"/g) ?? [])].map(x => JSON.parse(x));
    const known = new Set([...t.model.graphNodes, ...t.model.agentGraphNodes, ...t.model.macroDefs.flatMap(d => d.nodes)].map(n => n.id));
    const behind = id => { let at = t.origin[id]; while (at && t.origin[at.nodeId]) at = t.origin[at.nodeId]; return at?.nodeId; };
    const dark = ids.filter(id => !known.has(behind(id)));
    report(`D Rule Trace knows the node behind every copy [${nameOf(o)}]`, ids.length < 4 ? `only ${ids.length} copies in the trace` : dark.length ? `unknown: ${dark}` : '');
  }
  // One read used after an inner meeting point AND past it is read before the paths split, on
  // every path. JS only. KNOWN FAULT, not of meeting points: WASM reads the variable again
  // at each use of the node, so there the uses can differ.
  const shape = (before, use) => [['meet', ['>', A_, 0], [['var', 'v', 1]], [['var', 'v', 2]]], ...before, ['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [['var', 'v', 3]], [['var', 'v', 4]]], ['set', 'b', use]], []], ['set', 'c', use]];
  const [, once] = (await run(M, shape([], { one: 'v', of: V }), cell))[0];
  report('D one read used on both sides of a meeting point is the same on every path', differs(once, expected(shape([['var', 'w', V]], W_), cell, countOf(cell))));
  // A Sequence made shorter keeps the wire of the output it lost; nothing follows it.
  const stale = modelOf([['twice', [['var', 'v', 1]], []], ['set', 'b', V]], cell), sequence = stale.graphNodes.find(n => n.data.nodeType === 'sequence');
  const wire = stale.graphEdges.find(e => e.source === sequence.id && e.sourceHandle === 'output_flow_then');
  wire.sourceHandle = 'output_flow_then_2';
  stale.graphEdges.sort((a, b) => (b === wire) - (a === wire));
  report('D a wire left over from a removed output is not a path', /_path\d/.test(M.compileGraph(stale.graphNodes, stale.graphEdges, stale).stepCode) ? 'copied' : '');
  // The engines' few lists: 4 on WASM, 6 on WebGPU. Met four ways, a rule still needs only its own.
  const lists = n => [['pick', A_, [0, 1, 2, 3].map(k => [['var', 'v', 1 + (k % 2)]])], ...Array.from({ length: n }, () => ['set', 'b', { near: V }])];
  for (const [engine, limit, supported, compile] of [['WASM', 4, M.isAgentGraphWasmSupported, M.compileAgentGraphWasmForModel], ['WebGPU', 6, M.isAgentGraphWebGPUSupported, M.compileAgentGraphWebGPUForModel]]) {
    const model = modelOf(lists(limit), agent);
    report(`D ${limit} lists met four ways still run on ${engine}`, supported(model) ? compile(model).error ?? '' : 'refused');
    report(`D and ${limit + 1} do not`, supported(modelOf(lists(limit + 1), agent)) ? 'accepted' : '');
  }
}

// ===========================================================================
// Z. Negative controls
// ===========================================================================
const dirOf = 'src/modeler/vpl/compiler/';
const breaks = (what, hits, file, from, to) => ({ what, hits, edits: [{ file: dirOf + file, from, to }] });
const IN = 'unshareFlow.ts';
const CONTROLS = [
  breaks('no path gets its own copy', 'A', IN, 'if (![...into.values()].some(n => n > 1))', 'if (true)'),
  ...[['compile.ts', 'unshareFlow(graphNodes, graphEdges, model)', '{ nodes: graphNodes, edges: graphEdges, origin: undefined }', 'JS cells'],
    ['compile.ts', 'unshareFlow(agentNodes, agentEdges, model)', '{ nodes: agentNodes, edges: agentEdges, origin: undefined }', 'JS agents'],
    ['wasm/compile.ts', 'unshareFlow(graphNodes, graphEdges, model)', '{ nodes: graphNodes, edges: graphEdges }', 'WASM cells'],
    ['agentWasm/compile.ts', 'unshareFlow(n, e, model)', '{ nodes: n, edges: e }', 'WASM agents'],
    ['webgpu/compile.ts', 'unshareFlow(injected.nodes, injected.edges, model)', 'injected', 'WebGPU cells', 'D'],
    ['agentWebgpu/compile.ts', 'unshareFlow(n, e, model)', '{ nodes: n, edges: e }', 'WebGPU agents', 'D']]
    .map(([file, from, to, engine, hits = 'A']) => breaks(`one compiler does not do it: ${engine}`, hits, file, from, to)),
  breaks('an array element is not something a path can change', 'A', IN, "t === 'setVariable' || t === 'setArrayElement'", "t === 'setVariable'"),
  breaks('nor is an attribute', 'A', IN, "case 'behaviourStep': return model.centerBased?.agentUpdateMode !== 'sync';", ''),
  breaks('only what is set right before the meeting point counts', 'A', IN, 'following(split.get(id)!)', 'new Set(wiresIn.get(id)!)'),
  breaks('a copy keeps reading the shared value', 'A', IN, 'source: value(e.source, c), target: copy', 'source: e.source, target: copy'),
  breaks("a copied loop's index comes from the first path", 'A', IN, 'if (position.has(id)) return flowCopy(id, c) ?? id;', 'if (position.has(id)) return id;'),
  breaks('a second meeting point inside a copy is not split', 'A', IN, 'if (before !== undefined && !at)', 'if (before !== undefined && (!at || c))'),
  breaks('one that only leads to another is not split', 'A', IN, '|| [...following(id)].some(x => meeting.has(x))', ''),
  breaks('a value reached around the meeting point is copied too', 'D', IN, 'after: behind(id)', 'after: following(id)'),
  breaks('what follows a meeting point is placed by its first path only', 'A', 'volatileHoist.ts', 'forEachMeetingUse(walked, flowNodeContainingScopes, recordUses);', ''),
  breaks('the same for a plain value', 'A', 'sinkAnalysis.ts', 'forEachMeetingUse(walked, flowNodeContainingScopes, recordValueInputs);', ''),
  breaks("a loop's index leaves the loop", 'A', 'sinkAnalysis.ts', '&& (isLoopPinned(valueId) || elementDependentsByForEach.get(k.flowNodeId)?.has(valueId))) break;', '&& isLoopPinned(valueId)) break;'),
  breaks('a random number leaves the loop', 'C', IN, '|| (isRngNode(n) &&', '|| (false &&'),
  breaks('copies of a read are merged again', 'A', 'accessorCSE.ts', 'if (originalId(node) !== node.id) return false;', ''),
  breaks('a plain value is declared inside the first branch', 'A', 'compile.ts', 'for (const s of shared) compileValueNode(s.nodeId);', ''),
  breaks('a wire left over from a removed output counts', 'D', IN, 'if (isFlow(e) && !isFollowed(e, byId.get(e.source))) continue;', ''),
  breaks('everything is copied, needed or not', 'D', IN, 'const written = new Set<string>();\n    for (const x of following(split.get(id)!))', 'const written = new Set<string>();\n    for (const x of order)'),
  breaks('a value read elsewhere too is copied', 'D', IN, '!!users && [...users].every(u => at.after.has(u)) && changes(id, at)', '!!users && changes(id, at)'),
  // Not on WebGPU: there, counting and emitting ask one table, and a rule counted too high
  // only shares its lists (listSlots.ts), which changes no result.
  breaks('every copy takes a list of its own: WASM', 'D', 'agentWasm/compile.ts', 'ctx.nearbySlots.take(originalId(naNode))', 'ctx.nearbySlots.take(naNode.id)'),
  breaks('Rule Trace is not told about the copies', 'D', IN, 'origin.set(copy, { nodeId: id });', ''),
];

try {
  let passed = 0;
  const failed = [];
  const shipped = await load();
  await sections(shipped, (label, problem) => { if (problem) failed.push(`${label}: ${problem}`); else passed++; });
  for (const f of failed.slice(0, 40)) console.log(`✗ ${f}`);
  console.log(`${passed} passed, ${failed.length} failed`);
  let missed = 0;
  if (WRITE) {
    mkdirSync(WRITE, { recursive: true });
    for (let i = 0; i * 200 < written.length; i++) writeFileSync(join(WRITE, `meeting-paths-${i}.json`), JSON.stringify(written.slice(i * 200, (i + 1) * 200)));
    console.log(`${written.length} models written`);
  } else for (const c of CONTROLS) {
    const M = await load(c.edits);
    let hit = '';
    const noticed = {};
    try { await sections(M, (label, problem) => { if (problem) { hit = `${label}: ${problem}`; throw noticed; } }, c.hits); } catch (e) { if (e !== noticed) throw e; }
    if (!hit) missed++;
    console.log(`${hit ? '✓' : '✗'} control: ${c.what}${hit ? ` → ${hit.slice(0, 110)}` : ' — NOT CAUGHT'}`);
  }
  console.log(failed.length + missed === 0 ? `MEETING PATHS ✓${WRITE ? '' : ` — ${CONTROLS.length} controls discriminate`}` : 'FAILED');
  process.exitCode = failed.length + missed === 0 ? 0 : 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
