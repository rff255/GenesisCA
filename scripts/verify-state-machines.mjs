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
//       Attributes that belong to states, and the Division Event, are part of both.
//   C — chance: JS and WASM draw the same numbers, at the rate the formula asks for.
//   D — what is refused, and that the message names the state or arrow.
//   E — every pass that scans a graph before compiling it sees inside a machine.
//   G — the simulation worker itself: clearing before an asynchronous step, indicators.
//   F — the list of nodes a check may contain, against the node registry.
//   I — every formula of A, and of some of B, opened as a graph: the same answers.
//   J — the diagrams of A, and of some of B, made with the edits of the editor
//       (diagramEdits.ts) from an empty tag, in another order: the same machines.
//   T — Rule Trace: for single entities, what the trace says about each run of a machine
//       (the state, the arrows asked and what their inputs gave, the exit, the rules that
//       ran) against what the interpreter did in that turn; A and B, every combination.
//       And that no generated node is left for a user to see.
//   Z — NEGATIVE CONTROLS, always run: the same suite over a source mutated in memory
//       must FAIL, in the section named.
//
// Of B usually only the machines run that bring code no other brings, on any engine
// (state-machines-random.json, chosen by pick-gpu-models.mjs --machines); no control needs B.
//
// Run from the repo root:  node scripts/verify-state-machines.mjs
//   --full          all of B, once at the end of a large change
//   --write <dir>   all of B, and also write the models of A and B, for a run on a real graphics card
//                   (state-machine-gpu-page.mjs)
import { build } from 'esbuild';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { RADIUS, born, has, interpret, storedOf } from './state-machine-interpreter.mjs';
import { unresolvedNames } from './wgsl-names.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-sm-'));
/** `--only=<text>`: just the controls whose name contains it. */
const ONLY = process.argv.find(a => a.startsWith('--only='))?.slice(7) ?? '';
const FULL = process.argv.includes('--full') || process.argv.includes('--write');
const PICKED = new Set(JSON.parse(readFileSync(join(ROOT, 'scripts/state-machines-random.json'), 'utf8')));
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ENTRY = `
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel, isAgentGraphWebGPUSupported } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, instantiateAgentWasm, buildAgentLayoutExtras, isAgentGraphWasmSupported } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { buildAgentAbiArgs, findsNearby } from './src/modeler/vpl/compiler/agentAbi.ts';
export { createAgentStore, computeAgentMaxHashBins, buildSpatialHash, seedAgents, formBond, divideAgent } from './src/simulator/engine/agentEngine.ts';
export { compileOverseerGraph } from './src/modeler/vpl/compiler/overseer/compile.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
export { getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
export { isNodeAvailable, detectMissingConfig, detectMisplacedNode } from './src/modeler/vpl/nodes/nodeValidation.ts';
export { setActiveGraphKind, setOpenMacroScope } from './src/modeler/vpl/graphState.ts';
export { withStateMachines, stateMachineView, ALLOWED_IN_CHECK, formulaAsGraph } from './src/modeler/vpl/compiler/stateMachines.ts';
export * from './src/model/diagramEdits.ts';
export { agentUsesDivisionRequests } from './src/modeler/vpl/compiler/divisionUse.ts';
export { resolveAgentFieldGates } from './src/model/agentFieldGating.ts';
export { gridWebgpuBlockers, resolveEngines } from './src/model/engineResolution.ts';
export { describeGenerationPipeline } from './src/model/generationPipeline.ts';
export { diagnoseTargets } from './src/model/targetDiagnosis.ts';
export { completeProfile } from './src/model/agentCapabilities.ts';
export { settingsOf } from './src/model/agentSettings.ts';
export { agentGraphReadsEngineDensity } from './src/modeler/vpl/compiler/densityExpand.ts';
export { dividePartitionTableForModel } from './src/modeler/vpl/compiler/dividePartition.ts';
export { agentGraphUsesBondRequests } from './src/modeler/vpl/compiler/bondRequestQueue.ts';
export { cellUsesGeneration, agentUsesGeneration } from './src/modeler/vpl/compiler/generationUse.ts';
export { hasGlyphsInModel } from './src/modeler/vpl/compiler/glyphsUsage.ts';
export { analyzeGeometryTaint } from './src/modeler/vpl/compiler/geometryTaint.ts';
export { agentGraphUsesField, ruleUse } from './src/modeler/vpl/compiler/graphScans.ts';
export { resolveTraceOrigin, originPort } from './src/modeler/vpl/compiler/traceOrigin.ts';
export { runTrace } from './src/simulator/engine/traceRunner.ts';
export { machineRuns, stepEvents } from './src/trace/traceMachines.ts';
export { machineStepText } from './src/trace/machineText.ts';
`;

/** Bundle the shipped modules, optionally with in-memory source edits. */
let seq = 0;
async function load(edits = [], entry = ENTRY, banner = {}) {
  const outfile = join(dir, `bundle${seq++}.mjs`);
  const applied = new Set();
  await build({
    banner, stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' },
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

/** The simulation worker itself, which expects to be alone in its thread. */
const WORKER_ENTRY = `import './src/simulator/engine/sim.worker.ts';\n${ENTRY}`;
const WORKER_BANNER = { js: `
globalThis.workerSays = [];
globalThis.self = { postMessage: m => globalThis.workerSays.push(m) };
globalThis.tellWorker = data => globalThis.self.onmessage({ data });
` };

// ===========================================================================
// The description of a rule
//
//   rule     { attrs, machines, rule: ACTIONS, born?: ACTIONS (under the Division Event) }
//   attr     { id, type, start?, def?, of?, else? }       start: values by entity; def: the default;
//            else: what is read from an entity that does not have it
//            of: [machine, [state or group, ...]] | [attribute, [value, ...]]: only those have it
//   machine  { id, states: [{ name, in?, enter?, while?, leave?, divided? }],
//              groups: [{ name, in?, start?, enter?, while?, leave?, divided? }], arrows: [...], start?, def?, of?, else? }
//   arrow    { from, to, do?, always | if: TEST | graph: TREE }            one exit
//            { from, exits: [{ to, do? }], graph: TREE | answers: [TEST] } several
//   TREE     { if: TEST, then?: TREE, else?: TREE } | { exit: k } | { repeat, sum, then: TREE } | { both: [TREE, TREE] }
//            | { each: n, then: TREE } (inside a loop) | { join: TEST, then: TREE } (both answers lead to the same nodes)
//   TEST     [op, READING, number] | { all: [TEST] } | { any: [TEST] } | { not: TEST } | { is: [machine, state or group] }
//   READING  'attribute' | { nbr: attribute, op, v } | { near: attribute?, op, v } | { bonded: ... }
//            (`filter: true` counts with a Filter node) | { first: attribute } (of the first other)
//            | { part: vector, k } | { daughter: true } (when divided)
//            | { calc: [+ - * / % or max, READING or number, READING or number] } (in a formula)
//            | { model: id } | { ind: id } | { random: [min, max] } | { total: true } (what `repeat` summed)
//   ACTIONS  list of { set, v } | { add, v } | { copy, from } | { run, changed?: ACTIONS }
//            | { when: TEST, do: ACTIONS } | { macro: ACTIONS } | { divide: true }
//            | { join: TEST, yes: ACTIONS, no: ACTIONS } (both branches lead to the next action)
//            | { set: vector, v: [x, y] } | { tell: attribute, v } (writes it in the first other)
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
const COUNT_OP = { '==': 'equals', '!=': 'notEquals', '>': 'greater', '<': 'lesser', '>=': 'greaterEqual', '<=': 'lesserEqual' };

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
  /** The first bonded partner, or the first neighbour. */
  const first = g => {
    const e = g.node('arrayElement', { _port_position: '0' });
    g.value(agents ? [g.node('getBondedAgents'), 'agents'] : [g.node('getAllNeighborIndexes', { neighborhoodId: 'hood' }), 'indexes'], e, 'array');
    return [e, 'value'];
  };
  const reading = (g, r) => {
    const count = (list, nodeType, cfg) => {
      if (r.filter) {
        const f = g.node(agents ? 'filterAgents' : 'filterNeighbors', { ...cfg, operation: COUNT_OP[r.op], _port_compare: String(r.v) });
        g.value(list ?? [g.node('getAllNeighborIndexes', { neighborhoodId: 'hood' }), 'indexes'], f, agents ? 'agents' : 'indexes');
        return [f, 'count'];
      }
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
    if (r.daughter) return g.daughter;
    if (r.part) {
      const parts = g.node('breakVector');
      g.value([g.node('getCellAttribute', { attributeId: r.part }), 'value'], parts, 'vector');
      return [parts, 'xyz'[r.k]];
    }
    if (r.first) {
      const at = g.node(agents ? 'getAgentAttribute' : 'getNeighborAttributeByIndex', { attributeId: r.first, ...(agents ? {} : { neighborhoodId: 'hood' }) });
      g.value(first(g), at, agents ? 'agentId' : 'index');
      return [at, 'value'];
    }
    if (r.nbr) return count(null, 'getNeighborsAttribute', { neighborhoodId: 'hood', attributeId: r.nbr });
    if (r.near) return among([g.node('getNearbyAgents', { _port_radius: String(r.radius ?? RADIUS) }), 'agents'], r.near);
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
      if (Array.isArray(a.v)) {
        const vector = g.node('makeVector', Object.fromEntries(a.v.map((v, k) => [`_port_${'xyz'[k]}`, String(v)]))), s = g.node('setAttribute', { attributeId: a.set });
        g.value([vector, 'vector'], s, 'value');
        step(s, 'do', 'next');
      } else if (a.tell) {
        const s = g.node(agents ? 'setAttribute' : 'setNeighborAttributeByIndex', { attributeId: a.tell, _port_value: String(a.v), ...(agents ? {} : { neighborhoodId: 'hood' }) });
        g.value(first(g), s, agents ? 'agentId' : 'index');
        step(s, 'do', 'next');
      } else if (a.set) step(g.node('setAttribute', { attributeId: a.set, _port_value: String(a.v) }), 'do', 'next');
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
      if (many) return { kind: 'agentCount', among: r.near ? 'nearby' : 'bonded', ...(r.near ? { radius: String(r.radius ?? RADIUS) } : {}), ...(many === true ? {} : { attributeId: many, test: pass(r) }) };
      if (r.model) return { kind: 'modelAttribute', attributeId: r.model };
      if (r.ind) return { kind: 'indicator', indicatorId: r.ind };
      return { kind: 'random', min: String(r.random[0]), max: String(r.random[1]) };
    };
    const calculated = r => (typeof r === 'number' ? String(r) : !r.calc ? name(input(r))
      : r.calc[0] === 'max' ? `max(${calculated(r.calc[1])}, ${calculated(r.calc[2])})` : `(${calculated(r.calc[1])} ${r.calc[0]} ${calculated(r.calc[2])})`);
    const text = x => {
      if (Array.isArray(x) && x[1].calc) return `${x[2]} ${{ '>': '<', '<': '>', '>=': '<=', '<=': '>=' }[x[0]] ?? x[0]} ${calculated(x[1])}`;
      if (Array.isArray(x)) {
        // An input can only ask for a state that is there; the text can compare with any number.
        const single = typeof x[1] === 'string' ? !machine(x[1]) || !!machine(x[1]).states[x[2]] : x[1].model;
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
    g.daughter = [start, 'daughterIndex'];
    const outputs = fill(g, [start, 'do'], end);
    const daughter = role !== 'divided' ? [] : [{ portId: 'daughterIndex', label: 'Daughter #', dataType: 'integer', category: 'value', internalNodeId: start, internalPortId: 'daughterIndex' }];
    macroDefs.push({
      id, name: id, nodes: g.nodes, edges: g.edges, exposedInputs: [flowPort('do', start), ...daughter],
      exposedOutputs: exits.map(x => (outputs === 'value' ? { portId: x, label: x, dataType: 'bool', category: 'value', internalNodeId: end, internalPortId: x } : flowPort(x, end))),
      owner: { attributeId: mid, elementId: element, role },
    });
  };
  const diagramOf = m => {
    const hooks = (x, id) => {
      for (const role of ['enter', 'while', 'leave', 'divided']) if (x[role]) own(m.id, role, id, (g, from) => { actions(g, from, x[role]); });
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
  if (opts.born) {
    const at = main.node('divisionEvent');
    main.daughter = [at, 'daughterIndex'];
    actions(main, [at, 'do'], opts.born);
  }
  const text = v => (Array.isArray(v) ? v.join(',') : String(v ?? 0));
  const ownership = a => {
    if (!a.of) return {};
    const [parent, list] = a.of, m = machine(parent);
    const number = v => (attrs.find(x => x.id === parent)?.type === 'bool' ? String(v === 1) : String(v));
    return {
      parentAttributeId: parent, ...(a.else === undefined ? {} : { undefinedValue: text(a.else) }),
      parentValues: m ? list.filter(n => m.states.some(s => s.name === n)).map(n => String(m.states.findIndex(s => s.name === n))) : list.map(number),
      ...(m ? { parentGroups: list.filter(n => m.groups?.some(x => x.name === n)).map(n => `${parent}_g_${n}`) } : {}),
    };
  };
  const all = [
    ...attrs.map(a => ({
      id: a.id, name: a.id, type: a.type, defaultValue: a.type === 'bool' ? String(a.def === 1) : text(a.def), description: '', isModelAttribute: false, ...ownership(a),
      ...(a.type === 'vector' ? { vectorDims: a.def.length } : {}), ...(a.type === 'tag' ? { tagOptions: ['zero', 'one', 'two', 'three'] } : {}),
    })),
    ...machines.map(m => ({
      id: m.id, name: `${m.id}!`, type: 'tag', tagOptions: m.states.map(s => s.name), defaultValue: text(m.def), description: '', isModelAttribute: false, ...ownership(m),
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
      enabled: true, maxAgents: opts.crowded ? 25 : 600, maxBonds: 4, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 2,
      agentUpdateMode: sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'manual', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: false },
    } } : {}),
    attributes: [
      ...(agents ? [] : all),
      { id: 'limit', name: 'limit', type: 'integer', defaultValue: '5', description: '', isModelAttribute: true },
    ],
    agentAttributes: agents ? all : [], bondAttributes: [],
    neighborhoods: [{ id: 'hood', name: 'hood', description: '', coords: hood.map(c => c.slice(0, 2)), ...(d3 ? { coords3d: hood } : {}), margin: 1, tags: {} }],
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
const TYPES = { bool: Uint8Array, integer: Int32Array, tag: Int32Array, float: Float64Array };
/** Starting values: spread out, so entities do not move in step. */
const START = (a, i) => (a.start ? a.start(i) : 0);

/**
 * Section T. Returns the `watch` of the interpreter, and what it found. `fnOf(born)`: the
 * traced function and its parameters; `argsFor(i, daughter)`: its arguments, with the
 * values as they are now.
 */
function traceWatcher(M, model, compiled, fnOf, argsFor, every) {
  const found = { bad: '', runs: 0, fired: 0, inputs: 0, graphs: 0, stayed: 0, absent: 0 };
  const table = compiled.trace.origin, originOf = id => M.resolveTraceOrigin(id, table);
  const owner = id => model.macroDefs.find(d => d.id === id)?.owner;
  const attrs = [...model.attributes, ...model.agentAttributes], diagram = id => attrs.find(a => a.id === id).diagram;
  /** Every node the user has, by the graph it is in: '' for the rules. */
  const drawn = new Map([['', new Set([...model.graphNodes, ...model.agentGraphNodes].map(n => n.id))], ...model.macroDefs.map(d => [d.id, new Set(d.nodes.map(n => n.id))])]);
  const placed = new Map([...model.graphNodes, ...model.agentGraphNodes, ...model.macroDefs.flatMap(d => d.nodes)].filter(n => n.data.nodeType === 'macro').map(n => [n.id, n.data.config.macroDefId]));
  let turn = 0;
  const watch = (i, daughter) => {
    if (found.bad || turn++ % every !== 0) return undefined;
    const { fn, paramNames, idx } = fnOf(daughter);
    const { events, error, truncated } = M.runTrace({ fn, args: argsFor(i, daughter), paramNames, ...(idx ? { elementIdx: i } : {}), generation: 1 });
    const say = text => { found.bad ||= `entity ${i}${daughter === undefined ? '' : `, daughter ${daughter}`}: ${text}`; };
    if (error || truncated) { say(error ?? 'too many events'); return undefined; }
    const runs = M.machineRuns(events, originOf, owner);
    const steps = M.stepEvents(events, originOf, runs, arrow => attrs.flatMap(a => a.diagram?.arrows ?? []).find(a => a.id === arrow).exits.map(x => x.id));
    for (const k of steps) {
      const o = originOf(events[k][1]), last = o.macroPath?.at(-1);
      const graph = last === undefined ? '' : placed.get(last) ?? last;
      // Vector and multi-attribute nodes have origins of their own; test-rule-trace.mjs looks at those.
      if (!drawn.get(graph)?.has(o.nodeId)) say(`the step ${events[k][1]} is node ${o.nodeId} of graph "${graph}", which is not there`);
      if (/_sm\d|\bsm_|\bk\d+$/.test([...(o.macroPath ?? []), o.nodeId].join(' '))) say(`a generated node is shown: ${JSON.stringify(o)}`);
    }
    // The first node somebody drew in a check stands for the answer of that check as well.
    const inWords = new Set(steps.filter(k => M.machineStepText(model, runs, k))), shownSteps = inWords.size;
    for (const k of steps) if (originOf(events[k][1]).machine && !inWords.has(k)) say(`the step ${events[k][1]} of a machine says nothing`);
    return log => {
      if (runs.length !== log.length) { say(`${runs.length} runs, want ${log.length}`); return; }
      // The run itself, every arrow that was asked, and that the state was set.
      const want = log.reduce((n, w) => n + 1 + w.tested.length + (w.taken ? 1 : 0), 0);
      if (shownSteps !== want) say(`${shownSteps} steps of machines, want ${want}`);
      runs.forEach((r, k) => {
        const want = log[k], d = diagram(r.attributeId), at = `run ${k} of ${want.machine}: `;
        const arrow = id => d.arrows.findIndex(a => a.id === id);
        const place = id => { const s = id.replace(/^.*?_[sg]_/, ''); return s; };
        const taken = r.taken && d.arrows.flatMap((a, n) => a.exits.map((x, e) => [x.id, `${n} ${e}`])).find(([id]) => id === r.taken.exitId)?.[1];
        const tested = [...r.tested.map(t => arrow(t.arrowId)), ...(taken && d.arrows[Number(taken.split(' ')[0])].check.kind === 'always' ? [Number(taken.split(' ')[0])] : [])];
        const rules = r.graphs.map(g => owner(g.id)).filter(o => o.role !== 'check').map(o => (o.role === 'action'
          ? `action ${d.arrows.flatMap((a, n) => a.exits.map((x, e) => [x.id, `${n} ${e}`])).find(([id]) => id === o.elementId)[1]}` : `${o.role} ${place(o.elementId)}`));
        const same = (what, got, expected) => { if (JSON.stringify(got) !== JSON.stringify(expected)) say(`${at}${what} ${JSON.stringify(got)}, want ${JSON.stringify(expected)}`); };
        same('machine', r.attributeId, want.machine);
        same('state', r.from, want.from);
        same('arrows asked', tested, want.tested);
        same('exit', taken, want.taken);
        same('arrives in', r.taken?.to, want.to);
        same('state set', r.arrived !== undefined, want.taken !== undefined);
        same('rules', rules, want.rules);
        for (const t of r.tested) {
          const a = d.arrows[arrow(t.arrowId)];
          if (a.check.kind !== 'formula') continue;
          same(`inputs of arrow ${arrow(t.arrowId)}`, [...t.inputs.keys()].sort(), a.check.inputs.map(x => x.name).sort());
          // The formula worked out again, from the values the trace shows.
          const text = a.check.expression.replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||').replace(/\bNOT\b/g, '!')
            .replace(/(\w+) \/ (\([^()]*\))/g, '($2 === 0 ? 0 : $1 / $2)');
          const answer = !!new Function(...t.inputs.keys(), `const { max } = Math; return ${text}`)(...[...t.inputs.values()].map(Number));
          same(`formula of arrow ${arrow(t.arrowId)} with ${JSON.stringify([...t.inputs])}`, answer, r.taken !== undefined && a.exits.some(x => x.id === r.taken.exitId));
          found.inputs += t.inputs.size;
        }
        found.runs++; found.graphs += r.graphs.length;
        if (want.taken) found.fired++; else if (want.from === undefined) found.absent++; else found.stayed++;
      });
    };
  };
  return { watch, found };
}

async function runCells(M, model, spec, opts, generations) {
  const { sync } = opts;
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties;
  const N = W * H * D;
  const all = storedOf(spec);
  const hood = model.neighborhoods[0], coords = hood.coords3d?.map(([r, c, l]) => [l, r, c]) ?? hood.coords.map(c => [0, ...c]), K = coords.length;
  const nbr = new Int32Array(N * K);
  for (let i = 0; i < N; i++) {
    const l = Math.floor(i / (W * H)), r = Math.floor((i % (W * H)) / W), c = i % W;
    coords.forEach(([dl, dr, dc], k) => { nbr[i * K + k] = ((l + dl + D) % D) * W * H + ((r + dr + H) % H) * W + ((c + dc + W) % W); });
  }
  const world = { together: true, nbr: i => Array.from(nbr.subarray(i * K, i * K + K)) };

  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  if (js.error) return `JS: ${js.error}`;
  let tracer, traceBag;
  if (opts.trace) {
    const compiled = M.compileGraph(model.graphNodes, model.graphEdges, model, { trace: true }), traced = (0, eval)(compiled.stepCode), paramNames = compiled.trace.paramNames.step;
    tracer = traceWatcher(M, model, compiled, () => ({ fn: traced, paramNames, idx: true }), () => paramNames.slice(0, -2).map(p => traceBag()[p]), opts.trace);
    world.watch = tracer.watch;
  }
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(js.stepCode)[1].split(',').map(s => s.trim()).filter(Boolean);
  const fn = (0, eval)(js.stepCode);
  const layout = M.computeLayoutFromModel(model);
  const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
  if (wasm.error) return `WASM: ${wasm.error}`;
  const gpu = M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  if (sync && gpu.error) return `WebGPU: ${gpu.error}`;
  const lost = sync ? unresolvedNames(gpu.shaderCode) : [];
  if (lost.length > 0) return `WebGPU: the shader does not know ${lost}`;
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
  /** The engine does this before an asynchronous step (section G runs the engine itself). */
  const scrub = values => {
    const there = (a, i) => { const p = a.of && all.find(x => x.id === a.of[0]); return !p || (there(p, i) && allowed(a.of, values[p.id][i])); };
    const allowed = ([parent, list], v) => {
      const m = spec.machines.find(x => x.id === parent);
      if (!m) return list.includes(v);
      for (let at = m.states[v]; at; at = m.groups?.find(x => x.name === at.in)) if (list.includes(at.name)) return true;
      return false;
    };
    const gone = all.map(a => Array.from({ length: N }, (_, i) => i).filter(i => !there(a, i)));
    all.forEach((a, k) => gone[k].forEach(i => { values[a.id][i] = a.def ?? 0; }));
  };
  const visited = new Set();
  const trail = [];
  for (let g = 0; g < generations; g++) {
    const w = sync ? copy(inJs) : inJs, expected = sync ? copy(want) : want;
    if (!sync) { scrub(inJs); scrub(Object.fromEntries(all.map(a => [a.id, wasmRead(a)]))); }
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
    if (tracer) {
      const values = { ...bag };
      for (const a of all) { values[`r_${a.id}`] = want[a.id]; values[`w_${a.id}`] = expected[a.id]; }
      traceBag = () => values;
    }
    interpret(spec, want, expected, N, world).visited.forEach(x => visited.add(x));
    if (tracer?.found.bad) return `trace, generation ${g}, ${tracer.found.bad}`;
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
  return { traced: tracer?.found, visited, births: 0, attrs: all.map(a => [a.id, a.type]), start: all.map(a => Array.from(fresh()[a.id])), trail };
}

async function runAgents(M, model, spec, opts, generations) {
  const { sync } = opts;
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties;
  const cfg = model.centerBased;
  const all = storedOf(spec);
  const wasmR = M.compileAgentGraphWasmForModel(model);
  if (wasmR.error || wasmR.bytes.length === 0) return `WASM: ${wasmR.error}`;
  const usualRoom = M.buildAgentLayoutExtras(model).scratchBytes;
  if (spec.usualRoom && wasmR.listBytes > usualRoom) return `WASM: asks for ${wasmR.listBytes} bytes of lists, more than the usual ${usualRoom}`;
  const jsR = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const code = opts.root ? jsR.behaviourCode : jsR.behaviourCode;
  if (jsR.error || !code) return `JS: ${jsR.error}`;
  // A random rule may need more lists at once than WebGPU holds. Then, and only then, it says no.
  const room = M.isAgentGraphWebGPUSupported(model);
  const gpu = M.compileAgentGraphWebGPUForModel(model), lost = room ? unresolvedNames(gpu.shaderCode) : [];
  if (lost.length > 0) return `WebGPU: the shader does not know ${lost}`;
  const needed = room ? 0 : gpu.listsNeeded ?? 0;
  if (!spec.cpuOnly && !room && !(spec.random && needed > 6)) return 'WebGPU: not supported';
  const jsFn = (0, eval)(code);
  let tracer, traceArgs;
  if (opts.trace) {
    const compiled = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0, { trace: true }), { paramNames } = compiled.trace;
    const step = { fn: (0, eval)(compiled.behaviourCode), paramNames: paramNames.agentBehaviour, idx: true };
    const birth = compiled.divisionCode && { fn: (0, eval)(compiled.divisionCode), paramNames: paramNames.agentDivision, idx: false };
    tracer = traceWatcher(M, model, compiled, daughter => (daughter === undefined ? step : birth), (i, daughter) => traceArgs(i, daughter), opts.trace);
  }
  const specs = all.map(a => ({ id: a.id, type: a.type, defaultValue: a.def ?? 0 }));
  const bornFn = spec.born && (0, eval)(jsR.divisionCode);
  if (spec.born && !jsR.divisionCode) return 'JS: no division code';
  const extras = { ...M.buildAgentLayoutExtras(model), scratchBytes: wasmR.layout.scratchBytes, fieldTotal: W * H * D, syncAttrs: sync };
  const common = { syncAttrs: sync, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
  const A = M.createAgentStore(cfg, specs, { wasmBacked: false, ...common });
  const B = M.createAgentStore(cfg, specs, { wasmBacked: true, maxHashBins: wasmR.layout.maxHashBins, layoutExtras: extras, ...common });
  const n0 = 25, apart = spec.crowded ? 0.2 : 1.1;
  for (const s of [A, B]) {
    s.worldWidth = W; s.worldHeight = H; s.worldDepth = D;
    M.seedAgents(s, Array.from({ length: n0 }, (_, i) => ({ x: 4 + (i % 5) * apart, y: 4 + Math.floor(i / 5) * apart, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 })), 0.5);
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
    const worldNow = (n, ids = Array.from({ length: n }, (_, i) => i)) => ({
      near: (i, radius = RADIUS) => ids.filter(j => j !== i && Math.hypot(gap(A.x[i], A.x[j], W), gap(A.y[i], A.y[j], H), D > 1 ? gap(A.z[i], A.z[j], D) : 0) <= radius),
      bonded: i => Array.from({ length: A.bondCount[i] }, (_, k) => A.bondPartner[i * A.maxBonds + k]),
    });
    const world = { ...worldNow(n), watch: tracer?.watch };
    const expected = sync ? structuredClone(want) : want;
    const rtNow = { emptyI32: new Int32Array(0), modelAttrs: { limit: 5 }, viewer: '', indicators: new Float64Array([3]), rngState: new Uint32Array([7]), stopFlag: new Uint32Array(1),
      glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1), lookupTables: {}, width: W, height: H, total: W * H * D, torus: true, fieldArray: () => undefined, generation: g };
    /** The store with the interpreter's values in it. */
    const holding = (read, write) => Object.assign(Object.create(A), { attrRead: read, attrWrite: write });
    traceArgs = () => M.buildAgentAbiArgs('loop', shape, holding(want, expected), { ...rtNow, hash });
    const out = interpret(spec, want, expected, n, world);
    out.visited.forEach(x => visited.add(x));
    want = expected;
    traceArgs = (idx, daughterIndex) => M.buildAgentAbiArgs('division', shape, holding(want, want), { ...rtNow, hash: null, idx, daughterIndex, axisX: 1, axisY: 0, siblingId: 0 });
    for (const [label, s] of [['JS', A], ['WASM', B]]) {
      if (sync) {
        // Copy, not swap: a WASM store's offsets are fixed.
        for (const a of all) s.attrRead[a.id].set(s.attrWrite[a.id]);
      }
      for (const a of all) for (let i = 0; i < n; i++) if (s.attrRead[a.id][i] !== want[a.id][i]) return `${label}, generation ${g}, agent ${i}, ${a.id} = ${s.attrRead[a.id][i]}, want ${want[a.id][i]}`;
      const daughters = [];
      const asked = ids.filter(i => s.divideRequest[i] > 0);
      if (asked.join() !== out.divided.join()) return `${label}, generation ${g}: agents ${asked} asked to divide, want ${out.divided}`;
      for (const i of asked) {
        if (s.highWater >= 500) continue;
        const j = M.divideAgent(s, i, 1, 0, 0, 0.5, 1, true, W, H, D);
        if (j < 0) return `${label}: agent ${i} could not divide`;
        daughters.push([i, 0, j], [j, 1, i]);
      }
      // As the worker runs it: once for each daughter, after the step, on every engine in JS.
      if (bornFn) for (const [idx, daughterIndex, siblingId] of daughters) {
        const rt = { hash: null, emptyI32: new Int32Array(0), modelAttrs: { limit: 5 }, viewer: '', indicators: new Float64Array([3]), rngState: new Uint32Array([7]), stopFlag: new Uint32Array(1),
          glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1), lookupTables: {}, width: W, height: H, total: W * H * D, torus: true, fieldArray: () => undefined, generation: g };
        bornFn(...M.buildAgentAbiArgs('division', { ...shape, agentAttrs: s.attrSpecs, bondAttrs: s.bondAttrSpecs, gates: s.fieldGates }, s, { ...rt, idx, daughterIndex, axisX: 1, axisY: 0, siblingId }));
      }
    }
    const daughters = [];
    for (const i of out.divided) {
      if (want[all[0].id].length >= 500) continue;
      daughters.push([i, 0], [want[all[0].id].length, 1]);
      for (const a of all) want[a.id].push(want[a.id][i]); // a daughter starts as its mother
      births++;
    }
    if (spec.born) for (const [i, daughter] of daughters) born(spec, want, i, daughter, { ...worldNow(A.highWater), watch: tracer?.watch });
    if (tracer?.found.bad) return `trace, generation ${g}, ${tracer.found.bad}`;
    for (const [label, s] of [['JS', A], ['WASM', B]]) for (const a of all) for (const [i, daughter] of daughters) {
      if (s.attrRead[a.id][i] !== want[a.id][i]) return `${label}, generation ${g}, daughter ${daughter} (agent ${i}), ${a.id} = ${s.attrRead[a.id][i]}, want ${want[a.id][i]}`;
    }
    if (A.highWater !== want[all[0].id].length || B.highWater !== A.highWater) return `population ${A.highWater} / ${B.highWater}, want ${want[all[0].id].length}`;
    if (WRITE) trail.push(all.map(a => want[a.id].slice()));
  }
  return { traced: tracer?.found, visited, births, attrs: all.map(a => [a.id, a.type]), start: first, trail, cpuOnly: spec.cpuOnly || !room };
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

  // Everybody counts days up by one, so the neighbours meet the bound itself.
  'counts of others with at least and at most': kind => {
    const n = kind.agents ? 'near' : 'nbr';
    return {
      attrs: NUMBERS,
      machines: [{ id: 'm', states: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
        arrows: [{ from: 'A', to: 'B', if: ['>=', { [n]: 'days', op: '>=', v: 2 }, 1], do: [note(1)] }, { from: 'B', to: 'C', if: ['<', { [n]: 'days', op: '<=', v: 4 }, 1], do: [note(10)] }] }],
      rule: [{ run: 'm' }, { add: 'days', v: 1 }],
    };
  },

  'arrows that calculate': kind => {
    const count = v => ({ [kind.agents ? 'near' : 'nbr']: 'm', op: '==', v }), of = (...calc) => ({ calc });
    return {
      attrs: NUMBERS,
      machines: [{ id: 'm', start: spread(1, 4), states: [{ name: 'A', while: [{ add: 'days', v: 1 }] }, { name: 'B', while: [{ add: 'damage', v: 1 }] }, { name: 'C', while: [{ add: 'energy', v: 2 }] }, { name: 'D' }],
        arrows: [
          { from: 'A', to: 'B', if: ['>', of('+', 'energy', of('*', 'days', 2)), 9], do: [note(1)] }, // a sum of attributes
          { from: 'A', to: 'C', if: { all: [['>', of('-', count(1), count(2)), 0], ['==', of('%', 'days', 3), 1]] }, do: [note(10)] }, // more of one kind than of another
          { from: 'B', to: 'C', if: ['<', of('/', 'energy', of('-', 'damage', 2)), 1], do: [note(100)] }, // divided by zero when damage is 2
          { from: 'C', to: 'D', if: ['>=', of('max', of('-', 'energy', 'damage'), 'days'), { valueOf: () => 7, toString: () => '7' }], do: [note(1000)] },
          { from: 'D', to: 'A', always: true, do: [{ set: 'energy', v: 0 }, { set: 'days', v: 0 }] },
        ] }],
      rule: [{ run: 'm' }],
    };
  },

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

  // `Alive` owns `mass` and `dir`; `Seed` owns `depth`; `Plant` owns the machine `organ`,
  // whose states own `sun` and `wet`, and `wet` owns `rot`: up to four levels.
  'attributes that belong to states, to groups, and to what states own': kind => {
    const others = kind.agents ? 'near' : 'nbr';
    return {
      attrs: [
        ...NUMBERS,
        { id: 'mass', type: 'integer', def: 3, start: spread(5, 9), of: ['life', ['Alive']] },
        { id: 'dir', type: 'vector', def: kind.d3 ? [1, 2, 3] : [1, 2], start: spread(3, 4), of: ['life', ['Alive']], else: kind.d3 ? [7, 8, 9] : [7, 8] },
        { id: 'depth', type: 'float', def: 2.5, start: spread(1, 3), of: ['life', ['Seed', 'Rock']], else: 50 },
        { id: 'sun', type: 'integer', def: 4, start: spread(2, 7), of: ['organ', ['Leaf', 'Top']] },
        { id: 'wet', type: 'bool', def: 1, start: spread(1, 2), of: ['organ', ['Leaf', 'Root']], else: 0 },
        { id: 'rot', type: 'integer', def: 6, start: spread(3, 5), of: ['wet', [1]], else: -1 },
      ],
      machines: [
        { id: 'life', start: spread(1, 4), groups: [{ name: 'Alive', enter: [{ add: 'mass', v: 1 }], leave: [{ copy: 'copy', from: 'mass' }], while: [{ add: 'mass', v: 1 }] }],
          states: [
            { name: 'Rock', while: [{ add: 'days', v: 1 }, { set: 'mass', v: 77 }, { set: 'sun', v: 77 }] }, // it has neither
            { name: 'Seed', in: 'Alive', while: [{ add: 'depth', v: -0.5 }], enter: [{ set: 'dir', v: kind.d3 ? [5, 6, 7] : [5, 6] }] },
            { name: 'Plant', in: 'Alive', while: [{ run: 'organ', changed: [note(1)] }, { add: 'days', v: 1 }] },
            { name: 'Dead', enter: [{ copy: 'copy', from: 'depth' }], leave: [{ add: 'depth', v: 1 }] }],
          arrows: [
            { from: 'Rock', to: 'Seed', if: ['>', 'days', 2], do: [{ set: 'mass', v: 20 }, { set: 'days', v: 0 }] },
            { from: 'Alive', to: 'Rock', if: ['>', 'mass', 30], do: [{ set: 'depth', v: 9 }, { set: 'dir', v: kind.d3 ? [0, 0, 1] : [0, 1] }] },
            { from: 'Seed', to: 'Plant', if: ['<', 'depth', 1], do: [{ add: 'mass', v: 2 }, { set: 'sun', v: 1 }] },
            { from: 'Plant', to: 'Dead', if: ['>', 'days', 6] }, { from: 'Dead', to: 'Alive', always: true, do: [{ set: 'days', v: 0 }] }] },
        { id: 'organ', def: 1, start: spread(1, 3), of: ['life', ['Plant']], else: 2, groups: [{ name: 'Top' }],
          states: [{ name: 'Leaf', while: [{ add: 'sun', v: 1 }, { add: 'rot', v: 1 }] }, { name: 'Root', while: [{ add: 'rot', v: 1 }] }, { name: 'Bud', in: 'Top', while: [{ add: 'sun', v: -1 }] }],
          arrows: [{ from: 'Root', to: 'Leaf', if: ['>', 'rot', 7], do: [{ set: 'wet', v: 1 }] }, { from: 'Leaf', to: 'Bud', if: ['>', 'sun', 5] }, { from: 'Bud', to: 'Root', if: ['<', 'sun', 4] }] },
      ],
      rule: [
        // Written just before an arrow gives the entity the attribute: it still starts at its default.
        { when: { not: { is: ['life', 'Alive'] } }, do: [{ set: 'mass', v: 50 }] },
        { run: 'life' }, { copy: 'energy', from: 'depth' }, { copy: 'log', from: { part: 'dir', k: 1 } },
        { when: ['>', { [others]: 'mass', op: '>', v: 3 }, 1], do: [{ add: 'days', v: 1 }] },
        { when: ['>', { [others]: 'rot', op: '!=', v: 6, filter: true }, 0], do: [{ add: 'days', v: 1 }] },
        { copy: 'damage', from: { first: 'depth' } }, { when: ['==', 'organ', 2], do: [{ set: 'wet', v: 0 }] },
      ],
    };
  },

  // The state is changed by the rule itself, no arrow: what belongs to it follows at the
  // start of the next step, and a value written while it was not there is gone.
  'a state set without an arrow, and values written where they do not belong': () => ({
    attrs: [...NUMBERS, { id: 'sort', type: 'tag', start: spread(1, 4) },
      { id: 'a', type: 'integer', def: 3, start: spread(1, 7), of: ['m', ['A']] }, { id: 'g', type: 'float', def: 1.5, start: spread(1, 7), of: ['m', ['G']], else: 40 },
      { id: 's', type: 'integer', def: 5, start: spread(1, 7), of: ['sort', [1, 2]] }, { id: 'flip', type: 'tag' }, { id: 'f', type: 'integer', def: 7, of: ['flip', [1]], else: 30 }],
    machines: [{ id: 'm', start: i => [-1, 0, 1, 2, 3, 9][i % 6], groups: [{ name: 'G' }], states: [{ name: 'A' }, { name: 'B', in: 'G' }, { name: 'C', in: 'G' }],
      arrows: [{ from: 'A', to: 'B', if: ['==', 'days', 4] }, { from: 'B', to: 'C', if: ['==', 'days', 6] }, { from: 'C', to: 'A', if: ['==', 'days', 7] }] }],
    rule: [
      { run: 'm' }, { copy: 'copy', from: 'a' }, { copy: 'energy', from: 'g' }, { copy: 'log', from: 's' }, { add: 'days', v: 1 },
      { when: ['==', 'days', 2], do: [{ set: 'm', v: 0 }] }, { when: ['==', 'days', 9], do: [{ set: 'm', v: 1 }] }, { when: ['==', 'days', 11], do: [{ set: 'm', v: 7 }, { set: 'days', v: 0 }] },
      { when: ['==', 'days', 3], do: [{ add: 'a', v: 2 }, { add: 'g', v: 2 }] }, { when: { not: { is: ['m', 'A'] } }, do: [{ set: 'a', v: 88 }] }, { when: { is: ['m', 'A'] }, do: [{ set: 'g', v: 88 }] },
      { when: ['==', 'days', 5], do: [{ set: 'sort', v: 2 }] }, { when: ['==', 'days', 8], do: [{ set: 'sort', v: 3 }] }, { add: 's', v: 1 },
      // Read right after what decides whether it is there, set on two paths that meet.
      { copy: 'damage', from: 'f' }, { join: ['>', 'days', 5], yes: [{ set: 'flip', v: 1 }], no: [{ set: 'flip', v: 0 }] }, { copy: 'damage', from: 'f' },
    ],
  }),
};
const CELLS_ONLY = {
  'a machine on a sub-attribute runs only where its parent allows it': () => ({
    attrs: NUMBERS,
    machines: [
      { id: 'kind', start: spread(1, 3), states: [{ name: 'Rock' }, { name: 'Seed' }, { name: 'Plant' }],
        arrows: [{ from: 'Seed', to: 'Plant', if: ['>', 'days', 2] }, { from: 'Plant', to: 'Rock', if: ['>', 'days', 9], do: [{ set: 'days', v: 0 }] }, { from: 'Rock', to: 'Seed', always: true }] },
      { id: 'organ', of: ['kind', ['Plant']], states: [{ name: 'Leaf', while: [note(1)] }, { name: 'Bud', enter: [note(100)] }, { name: 'Flower', leave: [note(10000)] }],
        arrows: [{ from: 'Leaf', to: 'Bud', if: ['>', 'days', 4] }, { from: 'Bud', to: 'Flower', always: true }, { from: 'Flower', to: 'Leaf', if: ['>', 'days', 7] }] },
    ],
    rule: [{ run: 'kind' }, { run: 'organ', changed: [{ add: 'energy', v: 1 }] }, { when: { is: ['organ', 'Leaf'] }, do: [{ add: 'copy', v: 1 }] }, { add: 'days', v: 1 }],
  }),
  // One list of neighbours for all of it; the first to need it is inside a branch.
  'neighbours asked for in a branch and outside it': () => ({
    attrs: NUMBERS,
    machines: [{
      id: 'm', start: spread(1, 3), states: [{ name: 'A' }, { name: 'B', while: [{ copy: 'copy', from: { first: 'days' } }] }, { name: 'C', enter: [{ copy: 'energy', from: { first: 'damage' } }] }],
      arrows: [
        { from: 'A', to: 'B', if: ['>=', { nbr: 'days', op: '>', v: 2, filter: true }, 1] },
        { from: 'B', to: 'C', if: ['>=', { nbr: 'energy', op: '>', v: 2, filter: true }, 2] },
        { from: 'C', to: 'A', if: ['>', 'days', 6], do: [{ copy: 'damage', from: { first: 'energy' } }] },
      ],
    }],
    rule: [{ when: ['>', 'days', 1], do: [{ when: ['>=', { nbr: 'days', op: '>', v: 2, filter: true }, 1], do: [{ add: 'copy', v: 1 }] }] }, { copy: 'damage', from: { first: 'energy' } }, { run: 'm' }, { add: 'days', v: 1 }, { when: ['>', 'days', 8], do: [{ set: 'days', v: 0 }] }],
  }),
};

/** `n` times the same question, with a distance of its own each so that no list is reused. */
const crowd = n => Array.from({ length: n }, (_, k) => ['>', { near: 'days', op: '>', v: 3, radius: 1.2 + k / 100 }, 1]);
const AGENTS_ONLY = {
  // Everybody is near everybody: each list is as long as a list can be. One at a time is alive.
  'many long lists': () => ({
    cpuOnly: true, crowded: true, usualRoom: true,
    attrs: NUMBERS,
    machines: [{ id: 'm', start: spread(1, 2), states: [{ name: 'A', while: [{ add: 'days', v: 1 }] }, { name: 'B', while: [{ add: 'days', v: -1 }] }],
      arrows: [
        ...Array.from({ length: 24 }, (_, k) => ({ from: 'A', to: 'B', if: ['>', { near: 'energy', op: '>', v: 100 + k, radius: 1.2 + k / 100 }, 0] })),
        { from: 'A', to: 'B', if: ['>', { near: 'days', op: '>', v: 3, radius: 1.9 }, 20] }, { from: 'B', to: 'A', if: ['<', 'days', 1] }] }],
    rule: [{ run: 'm' }, { copy: 'copy', from: { model: 'limit' } }], // stored right behind the lists
  }),
  'more lists of agents than an engine holds, but few at a time': () => ({
    attrs: NUMBERS,
    machines: [{ id: 'm', start: spread(1, 9), groups: [{ name: 'G' }], states: Array.from({ length: 9 }, (_, k) => ({ name: `S${k}`, ...(k < 6 ? { in: 'G' } : {}), while: [{ add: 'days', v: 1 }, { when: crowd(20)[19 - k], do: [note(1)] }] })),
      arrows: [
        // One list for both counts at 1.2, filled before another one and still read after it.
        { from: 'G', to: 'S6', if: { all: [{ any: [['>', { near: 'days', op: '>', v: 6, radius: 1.2 }, 1], ['>', { near: 'days', op: '>', v: 7, radius: 1.9 }, 5], ['>', { near: 'energy', op: '>', v: 2, radius: 1.2 }, 1]] }, ['>', 'days', 2]] }, do: [{ set: 'days', v: 0 }] },
        ...crowd(9).map((test, k) => ({ from: `S${k}`, exits: [{ to: `S${(k + 1) % 9}`, do: [{ copy: 'copy', from: test[1] }, { set: 'days', v: 1 }] }], graph: { if: test, then: { exit: 0 } } })),
      ] }],
    rule: [{ when: ['>', 'days', -1], do: [{ run: 'm' }] }, { when: { not: crowd(30)[29] }, do: [{ add: 'days', v: 1 }, { copy: 'damage', from: crowd(30)[28][1] }] }],
  }),
  '"when divided" runs once for each daughter, by its number': () => ({
    attrs: [...NUMBERS, { id: 'half', type: 'integer', def: 8, start: spread(1, 5), of: ['life', ['Alive']] }, { id: 'scar', type: 'integer', def: 2, start: spread(1, 5), of: ['life', ['Old']] }],
    machines: [
      { id: 'life', start: spread(1, 2), groups: [{ name: 'Alive', divided: [note(1), { copy: 'copy', from: { daughter: true } }, { add: 'half', v: 1 }] }, { name: 'Inner', in: 'Alive', divided: [note(10)] }],
        states: [{ name: 'Stem', in: 'Inner', while: [{ add: 'energy', v: 1 }], divided: [{ copy: 'copy', from: 'half' }, { when: ['==', { daughter: true }, 1], do: [{ set: 'life', v: 1 }] }, { macro: [{ set: 'energy', v: 0 }] }] },
          { name: 'Body', in: 'Alive', while: [{ add: 'days', v: 1 }], divided: [{ set: 'scar', v: 50 }] }, { name: 'Old', enter: [{ add: 'scar', v: 1 }], while: [{ add: 'scar', v: 1 }], divided: [note(100), { run: 'mood' }] }],
        arrows: [{ from: 'Stem', to: 'Stem', if: ['>', 'energy', 5], do: [{ divide: true }] }, { from: 'Body', to: 'Old', if: ['==', 'days', 7] }, { from: 'Old', to: 'Stem', if: ['>', 'scar', 6], do: [{ divide: true }] }] },
      { id: 'mood', start: spread(1, 5), states: [{ name: 'Calm', divided: [note(1000)] }, { name: 'Wild', divided: [note(5000), { when: { is: ['life', 'Alive'] }, do: [note(20000)] }] }], arrows: [{ from: 'Calm', to: 'Wild', always: true }] },
    ],
    rule: [{ run: 'life' }, { run: 'mood' }, { when: { any: [['==', 'days', 5], ['==', 'scar', 5]] }, do: [{ divide: true }] }],
    // The second run sits in a macro and reads the state the first one changed.
    born: [{ add: 'damage', v: 1 }, { run: 'life', changed: [{ add: 'damage', v: 100 }] }, { macro: [{ run: 'mood' }] }, { when: ['==', { daughter: true }, 0], do: [{ add: 'damage', v: 10 }] }],
    births: true,
  }),
};
/** One entity writes in another: asynchronous only, and not on the graphics card. */
const ONE_BY_ONE = {
  'a state set by another entity': () => ({
    cpuOnly: true,
    attrs: [...NUMBERS, { id: 'a', type: 'integer', def: 3, start: spread(1, 7), of: ['m', ['A']] }, { id: 'b', type: 'integer', def: 9, start: spread(1, 7), of: ['m', ['G']], else: 60 }],
    machines: [{ id: 'm', start: spread(1, 3), groups: [{ name: 'G' }], states: [{ name: 'A', while: [{ add: 'a', v: 1 }] }, { name: 'B', in: 'G', while: [{ add: 'b', v: 1 }] }, { name: 'C', in: 'G' }],
      arrows: [{ from: 'A', to: 'B', if: ['>', 'a', 5] }, { from: 'B', to: 'C', if: ['>', 'b', 14] }] }],
    rule: [{ add: 'days', v: 1 }, { when: ['==', 'days', 3], do: [{ tell: 'm', v: 0 }, { tell: 'a', v: 4 }] }, { copy: 'copy', from: { first: 'a' } }, { copy: 'damage', from: { first: 'b' } },
      { run: 'm' }, { when: ['==', 'days', 7], do: [{ tell: 'm', v: 1 }, { set: 'days', v: 0 }] }, { copy: 'log', from: 'a' }, { copy: 'energy', from: 'b' }],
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
  const machines = Array.from({ length: 2 }, (_, k) => {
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
  // What states own, `m1` too now and then, and what a plain tag owns.
  const some = m => Array.from({ length: 1 + next(2) }, () => element(m));
  if (next(3) === 0) Object.assign(machines[1], { of: ['m0', some(machines[0])], def: next(2) });
  attrs.push({ id: 't', type: 'tag', start: spread(1, 4) });
  const owner = [() => ['m0', some(machines[0])], () => ['m1', some(machines[1])], () => ['t', [next(4), next(4)]]];
  ['p', 'q', 'r'].forEach((id, k) => attrs.push({ id, type: next(2) ? 'integer' : 'float', start: spread(1 + k, 5), def: next(5), of: owner[k](), else: maybe(30, () => 10 + next(5)) }));
  const NAMES = ['u', 'v', 'w', 'p', 'q', 'r'];
  let dividing = false; // nobody can look for nearby agents then
  const reading = () => {
    if (next(4) !== 0) return one(NAMES);
    const among = kind.agents ? one(dividing ? ['bonded', 'bonded'] : ['near', 'bonded']) : 'nbr', what = one(['u', 'm0', 'm1', 'p', 'q']);
    // A count of a state that is not there is refused (section D has that case).
    return { [among]: what, op: one(['==', '!=', '>', '<']), v: next(machines.find(m => m.id === what)?.states.length ?? 3), filter: next(3) === 0 };
  };
  const test = depth => {
    const k = next(depth > 0 ? 6 : 4);
    if (k < 3) return [one(['==', '!=', '>', '<', '>=', '<=']), reading(), next(5)];
    if (k === 3) { const m = one(machines); return { is: [m.id, element(m)] }; }
    if (k === 4) return { not: test(depth - 1) };
    return { [one(['all', 'any'])]: [test(depth - 1), test(depth - 1)] };
  };
  const change = () => one([
    () => ({ add: one(NAMES), v: 1 + next(3) }), () => ({ set: one(NAMES), v: next(5) }), () => ({ copy: one(['u', 'v', 'q']), from: one(['v', 'm0', 'm1', 'p']) }),
    () => (next(3) ? { set: 'p', v: next(5) } : { set: 't', v: next(4) }), () => ({ copy: 'w', from: { first: one(['p', 'q', 'u']) } }),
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
    for (const x of [...m.states, ...m.groups]) for (const role of ['enter', 'while', 'leave', ...(kind.agents ? ['divided'] : [])]) { dividing = role === 'divided'; x[role] = maybe(55, act); }
    dividing = false;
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
        const graph = { if: test(0), then: tree(2, exits.length), else: tree(1, exits.length) };
        // One that leads to no exit at all is refused.
        if (!JSON.stringify(graph).includes('"exit"')) graph.else = { exit: 0 };
        m.arrows.push(k < 8 ? { from, exits, graph } : { from, exits, answers: exits.map(() => test(0)) });
      }
    }
  }
  if (next(2)) { const host = one([...machines[0].states, ...machines[0].groups]); host.while = [...(host.while ?? []), { run: 'm1', changed: maybe(50, () => [change()]) }]; }
  const rule = [...(next(2) ? [change()] : []), ...(next(3) ? [] : [{ join: test(0), yes: [{ add: 'u', v: 1 }], no: [{ add: 'w', v: 1 }] }]), { run: 'm0', changed: maybe(60, () => [change()]) }, ...(next(2) ? [{ run: 'm1' }] : []), { when: test(1), do: [change()] }, { add: 'v', v: 1 }, { when: ['>', 'v', 6], do: [{ set: 'v', v: 0 }] }];
  if (!kind.agents) return { attrs, machines, rule };
  rule.push({ when: ['==', 'v', 6], do: [{ divide: true }] });
  // A known defect, also without machines (compiler-core.md): for SYNCHRONOUS agents, two
  // reads of an attribute under the Division Event are made one, even around a write.
  if (kind.sync) return { attrs, machines, rule };
  dividing = true;
  return { attrs, machines, rule, born: [...(next(2) ? [{ when: ['==', { daughter: true }, next(2)], do: [change()] }] : []), { run: 'm0', changed: [change()] }, { add: 'u', v: 1 }, ...(next(2) ? [{ run: 'm1' }] : [])] };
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
const RANDOM = 140;

/** Section E: the model must be seen the same with a node in a machine as with the node
 *  in the rule, and differently from a model without it. */
function scanRows(M) {
  const agent = { agents: true, sync: false, d3: false }, cell = { agents: false, sync: true, d3: false }, gpu = { ...cell, gpu: true };
  const nearbyInput = { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'agentCount', among: 'nearby', radius: '2' }] };
  return [
    ['resolveAgentFieldGates', agent, 'setAgentSprite', {}, m => M.resolveAgentFieldGates(m)],
    ['completeProfile', agent, 'killAgent', {}, m => M.completeProfile(m, m.centerBased)],
    ['completeProfile, a formula', agent, 'getBondedAgents', {}, m => M.completeProfile(m, m.centerBased), { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'agentCount', among: 'bonded' }] }],
    ['settingsOf', agent, 'killAgent', {}, m => M.settingsOf(m)],
    ['settingsOf, a formula', agent, 'getBondedAgents', {}, m => M.settingsOf(m), { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'agentCount', among: 'bonded' }] }],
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
    ['describeGenerationPipeline', agent, 'killAgent', {}, m => M.describeGenerationPipeline(m).map(p => [p.id, p.state, p.why, p.detail, p.reasons.length])], // where a node is differs, and is no matter here
    ['analyzeGeometryTaint', agent, 'getSelfPosition', {}, m => M.analyzeGeometryTaint(m)],
    ['ruleUse', cell, 'getIndicator', { indicatorId: 'count' }, m => M.ruleUse(m)],
    ['ruleUse, a formula', cell, 'getIndicator', { indicatorId: 'count' }, m => M.ruleUse(m),
      { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'indicator', indicatorId: 'count' }] }],
    ['isAgentGraphWasmSupported', agent, 'getNearbyAgents', {}, m => M.isAgentGraphWasmSupported(m), nearbyInput, true],
  ];
}

/** Section I. */
function formulasAsGraphs(M, model) {
  let m = model, count = 0;
  for (const attr of [...m.attributes, ...m.agentAttributes]) for (const arrow of attr.diagram?.arrows ?? []) {
    if (arrow.check.kind === 'graph') continue;
    const body = M.formulaAsGraph(m, attr.id, arrow.id, `open${count++}_`);
    if (body.error) throw new Error(`${arrow.id}: ${body.error}`);
    m = M.openAsGraph(m, attr.id, arrow.id, body);
  }
  if ([...m.attributes, ...m.agentAttributes].some(a => a.diagram?.arrows.some(x => x.check.kind !== 'graph'))) throw new Error('a check is left');
  return m;
}

/** Section J: `model` again, its diagrams taken off and made with edits only. */
function builtByEdits(M, model) {
  const tags = [...model.attributes, ...model.agentAttributes].filter(a => a.diagram);
  const bare = a => (a.diagram ? { ...a, tagOptions: [], defaultValue: '0', diagram: undefined } : a);
  let m = { ...model, attributes: model.attributes.map(bare), agentAttributes: model.agentAttributes.map(bare), macroDefs: model.macroDefs.filter(d => !d.owner) };
  /** What the canvas writes: the nodes and wires of a graph. */
  const draw = (id, saved) => { m = { ...m, macroDefs: m.macroDefs.map(d => (d.id === id ? { ...d, nodes: saved.nodes, edges: saved.edges } : d)) }; };
  const savedFor = (attributeId, role, elementId) => model.macroDefs.find(d => d.owner?.attributeId === attributeId && d.owner.role === role && d.owner.elementId === elementId);
  for (const { id: tag, diagram: d, tagOptions, defaultValue } of tags) {
    m = M.addDiagram(m, tag);
    for (const g of d.groups) m = M.renameElement(M.addGroup(m, tag, { x: 500, y: 0 }, undefined, g.id), tag, g.id, g.name);
    d.states.forEach((s, i) => { m = M.renameElement(M.addState(m, tag, { x: 40 * i, y: 90 * i }, i % 2 ? s.groupId : undefined, s.id), tag, s.id, tagOptions[i]); });
    m = M.moveElements(m, tag, {}, Object.fromEntries([...d.states.map(s => [s.id, s.groupId]), ...d.groups.map(g => [g.id, g.parentId])]));
    for (const g of d.groups) if (g.initialStateId) m = M.startOfGroup(m, tag, g.id, g.initialStateId);
    m = M.startIn(m, tag, d.states[Number(defaultValue)].id);
    // A state too many, with arrows, that is deleted at the end.
    m = M.addArrow(M.addState(m, tag, { x: 0, y: 0 }, undefined, `${tag}_extra`), tag, `${tag}_extra`, d.states[0].id);
    for (const a of [...d.arrows].reverse()) {
      m = M.addArrow(m, tag, `${tag}_extra`, `${tag}_extra`, a.id, a.exits[0].id);
      m = M.moveArrowEnd(M.moveArrowEnd(m, tag, a.id, a.from), tag, a.exits[0].id, a.exits[0].to);
      if (a.check.kind !== 'graph') m = M.setCheck(m, tag, a.id, a.check);
      else {
        const saved = savedFor(tag, 'check', a.id);
        m = M.openAsGraph(m, tag, a.id, { nodes: [], edges: [] }, saved.id);
        for (const x of a.exits.slice(1)) m = M.addExit(m, tag, a.id, x.to, x.id);
        // The editor makes exits that are answers. A file may also have exits that are flow.
        if (saved.exposedOutputs[0].category === 'value') draw(saved.id, saved);
        else m = { ...m, macroDefs: m.macroDefs.map(z => (z.id === saved.id ? saved : z)) };
      }
    }
    for (const a of d.arrows) m = M.reorderArrow(m, tag, a.id, undefined);
    for (const saved of model.macroDefs.filter(z => z.owner?.attributeId === tag && z.owner.role !== 'check')) {
      m = M.addGraph(m, saved.owner, saved.id);
      draw(saved.id, saved);
    }
    m = M.deleteElements(m, tag, [`${tag}_extra`]);
  }
  return m;
}

/** `until`: a control is done when a check with this name fails and any other has passed. */
async function suite(M, sections, log, { combos = COMBOS, random = [0, RANDOM], until } = {}) {
  const failed = [];
  let passed = 0;
  const check = (label, ok, detail = '') => {
    if (ok) passed++;
    else { failed.push(label); log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
    if (until && passed > 0 && failed.some(l => l.startsWith(until))) throw { failed, passed };
  };
  const runOne = async (label, spec, opts, generations, change = (_M, m) => m) => {
    let r;
    try { r = await (opts.agents ? runAgents : runCells)(M, change(M, M.migrateForHarness(modelOf(spec.rule, { ...opts, ...spec }))), spec, opts, generations); } catch (e) { r = `threw: ${e.stack?.split('\n').slice(0, 3).join(' ')}`; }
    check(label, typeof r !== 'string', String(r));
    seenTwice(M, label.replace(/^./, 'H'), M.migrateForHarness(modelOf(spec.rule, { ...opts, ...spec })), opts, check);
    if (typeof r !== 'string' && WRITE) written.push({ label, opts, model: modelOf(spec.rule, { ...opts, ...spec }), spec: plain({ cpuOnly: r.cpuOnly, attrs: spec.attrs, machines: spec.machines, rule: spec.rule, born: spec.born }), attrs: r.attrs, start: r.start, trail: r.trail });
    return r;
  };

  if (sections.includes('A')) {
    const named = ([name]) => until?.slice(2).startsWith(name) || `A ${name}`.startsWith(until);
    for (const [name, make] of Object.entries({ ...cases, ...CELLS_ONLY, ...AGENTS_ONLY, ...ONE_BY_ONE }).sort((x, y) => named(y) - named(x))) {
      for (const o of combos) {
        if (o.agents ? CELLS_ONLY[name] : AGENTS_ONLY[name]) continue;
        if (o.sync && ONE_BY_ONE[name]) continue;
        const spec = make(o);
        const r = await runOne(`A ${name} | ${nameOf(o)}`, spec, o, 60);
        if (typeof r === 'string') continue;
        const all = spec.machines.flatMap(m => m.states.map(s => `${m.id}.${s.name}`));
        check(`A ${name} | ${nameOf(o)}: every state visited`, all.every(x => r.visited.has(x)), all.filter(x => !r.visited.has(x)).join());
        if (spec.births) check(`A ${name} | ${nameOf(o)}: agents divided`, r.births >= 20, String(r.births));
      }
    }
    // The other event a machine may run under.
    const o = { agents: true, sync: false, d3: false, root: 'periodicStep' };
    await runOne('A under an Agent Periodic Step', cases['which arrow wins: group arrows first, then the order of the list'](o), o, 30);
  }

  if (sections.includes('B')) {
    for (let i = random[0]; i < random[1]; i++) for (const o of combos) if (FULL || PICKED.has(`${i} | ${nameOf(o)}`)) await runOne(`B random machine ${i} | ${nameOf(o)}`, { ...randomSpec(7919 * (i + 1), o), random: true }, o, 16);
  }

  if (sections.includes('T')) {
    const seen = {};
    const one = async (label, spec, o, generations) => {
      if (spec.machines.length === 0) return;
      const r = await runOne(`T ${label} | ${nameOf(o)}`, spec, { ...o, trace: 5 }, generations);
      if (typeof r === 'string') return;
      check(`T ${label} | ${nameOf(o)}: entities were traced`, r.traced.runs > 20, JSON.stringify(r.traced));
      for (const [k, v] of Object.entries(r.traced)) if (typeof v === 'number') { seen[`${nameOf(o)} ${k}`] = (seen[`${nameOf(o)} ${k}`] ?? 0) + v; }
    };
    for (const o of combos) {
      if (random[0] === 0) for (const [name, make] of Object.entries({ ...cases, ...(o.agents ? AGENTS_ONLY : CELLS_ONLY), ...(o.sync ? {} : ONE_BY_ONE) })) await one(name, make(o), o, 20);
      for (let i = random[0]; i < random[1]; i++) await one(`random machine ${i}`, { ...randomSpec(7919 * (i + 1), o), random: true }, o, 8);
    }
    // Nothing of the kinds below may be missing: a list that is always empty compares equal.
    if (random[1] > 0) for (const [k, v] of Object.entries(seen)) check(`T seen: ${k}`, v > 30, String(v));
    const periodic = { agents: true, sync: false, d3: false, root: 'periodicStep' };
    await one('under an Agent Periodic Step', cases['which arrow wins: group arrows first, then the order of the list'](periodic), periodic, 20);
    log(`traced: ${JSON.stringify(seen)}`);
  }

  for (const [section, what, change] of [['I', 'as graphs', formulasAsGraphs], ['J', 'made with edits', builtByEdits]]) {
    if (!sections.includes(section)) continue;
    for (const o of combos.filter(c => !c.d3)) {
      for (const [name, make] of Object.entries({ ...cases, ...(o.agents ? AGENTS_ONLY : CELLS_ONLY), ...(o.sync ? {} : ONE_BY_ONE) })) await runOne(`${section} ${what}: ${name} | ${nameOf(o)}`, make(o), o, 40, change);
      for (let i = 0; i < Math.min(24, random[1]); i++) await runOne(`${section} ${what}: random machine ${i} | ${nameOf(o)}`, { ...randomSpec(7919 * (i + 1), o), random: true }, o, 12, change);
    }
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
    badFormula('a value that is no number', { expression: 'v', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'energy', test: { op: '>', value: 'abc' } }] }, 'not a number');
    badFormula('a state that is not there', { expression: 'v', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'm', test: { op: '==', value: '9' } }] }, 'no such value');
    badFormula('a count of a state that is not there', { expression: 'v > 1', inputs: [{ name: 'v', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: 'm', test: { op: '==', value: '9' } }] }, 'no such value');
    refused('the tag of the other layer', agent, (m, _a) => { const list = m.agentAttributes; m.attributes.push(list.find(a => a.id === 'q')); m.agentAttributes = list.filter(a => a.id !== 'q'); root(m, agent).push(runner('r2', 'q')); }, '"q!"', 'belongs to the cells');
    refused('a Model Attribute', cell, (m, a) => { a.isModelAttribute = true; }, 'one value for the whole model', 'Grid Periodic Event');
    refused('an attribute that is gone', cell, m => { m.attributes = m.attributes.filter(a => a.id !== 'm'); }, 'not in this model');
    const under = (o, event, words) => refused(`run under ${event}`, o, m => {
      root(m, o).push({ id: 'ev', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: event, config: { period: 2, phase: 0, mappingId: 'look' } } }, runner('r2', 'q'));
      (o.agents ? m.agentGraphEdges : m.graphEdges).push({ id: 'evE', source: 'ev', target: 'r2', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' });
    }, '"q!"', words);
    for (const [e, w] of [['initEvent', 'Init Event'], ['gridInit', 'Grid Init'], ['gridPeriodic', 'Grid Periodic'], ['inputColor', 'Input Mapping'], ['outputMapping', 'Output Mapping']]) under(cell, e, w);
    for (const [e, w] of [['agentInit', 'Agent Init'], ['agentPeriodic', 'Population Periodic'], ['agentInputMapping', 'Input Mapping'], ['agentOutputMapping', 'Output Mapping']]) under(agent, e, w);
    refused('one node under two events', agent, m => {
      root(m, agent).push({ id: 'ev', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'divisionEvent', config: {} } });
      m.agentGraphEdges.push({ id: 'evE', source: 'ev', target: m.agentGraphNodes.find(n => n.data.nodeType === 'runStateMachine').id, sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' });
    }, '"m!" runs under Division Event and under', 'its own Run State Machine');
    refused('states of states of states …', agent, (m, a, list) => {
      const chain = Array.from({ length: 9 }, (_, k) => ({ id: `c${k}`, name: `c${k}`, type: 'bool', defaultValue: 'false', description: '', isModelAttribute: false, ...(k < 8 ? { parentAttributeId: `c${k + 1}`, parentValues: ['true'] } : {}) }));
      list.push(...chain);
      Object.assign(a, { parentAttributeId: 'c0', parentValues: ['true'] });
    }, 'levels deep');
    for (const o of [cell, agent]) { // Not about a machine at all, so said in other words.
      const spec = { attrs: ['x', 'y', 'z'].map((id, k) => ({ id, type: 'bool', of: [['y', 'z', 'x'][k], [1]] })), machines: [], rule: [{ set: 'x', v: 1 }] };
      const errors = errorsOf(modelOf(spec.rule, { ...o, ...spec }), o);
      check(`D attributes that belong to each other, ${nameOf(o)}`, errors.every(e => e === 'The attribute "x" belongs to "y" belongs to "z" belongs to "x". Remove one of these.'), JSON.stringify(errors));
    }
    { // Too many lists at once: the engines say no, and Diagnostics says what needs them.
      const verdicts = tests => {
        const spec = { attrs: NUMBERS, rule: [{ run: 'm' }], machines: [{ id: 'm', states: [{ name: 'A' }, { name: 'B' }], arrows: [{ from: 'A', to: 'B', graph: { if: { any: tests }, then: { exit: 0 } } }] }] };
        const m = M.migrateForHarness(modelOf(spec.rule, { ...agent, ...spec }));
        const { verdicts: v } = M.diagnoseTargets(m).layers.find(l => l.layer === 'agents');
        return { ok: [M.isAgentGraphWasmSupported(m), M.isAgentGraphWebGPUSupported(m)], say: ['wasm', 'webgpu'].map(e => v.find(x => x.engine === e).blockers.map(b => b.text).join(' | ')) };
      };
      const few = verdicts(crowd(3)), many = verdicts(crowd(5));
      check('D three lists at once fit', few.ok.join() === 'true,true' && few.say.join('') === '', JSON.stringify(few));
      check('D five do not, and Diagnostics names the machine', many.ok.join() === 'false,false' && /needs 5 .*room for 4.*“m!”/.test(many.say[0]) && /needs 10 .*room for 6.*“m!”/.test(many.say[1]), JSON.stringify(many));
    }
    whenDivided(M, check);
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
      check('D the nodes are offered', ['runStateMachine', 'isInState'].every(t => M.isNodeAvailable(M.getAllNodeDefs().find(d => d.type === t), model, 'cells')));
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

  if (sections.includes('G')) for (const o of combos) if (!o.agents) await inWorker(M, o, check);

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

/** Every agent node under a plain Division Event and under an Input Mapping: it runs, or the
 *  compiler says why not. A "when divided" action refuses exactly what the Division Event does. */
function whenDivided(M, check) {
  const o = { agents: true, sync: false, d3: false };
  const specOf = () => ({ attrs: NUMBERS, rule: [{ run: 'm' }], born: [{ run: 'm' }], machines: [{ id: 'm', groups: [{ name: 'G', divided: [{ add: 'log', v: 1 }] }], states: [{ name: 'A', in: 'G', divided: [{ add: 'days', v: 1 }] }, { name: 'B' }], arrows: [{ from: 'A', to: 'B', if: ['>', 'energy', 50] }] }] });
  const make = () => {
    const spec = specOf(), model = modelOf(spec.rule, { ...o, ...spec });
    model.attributes.push({ id: 'soil', name: 'soil', type: 'float', defaultValue: '0', description: '', isModelAttribute: false, agentAccess: 'readWrite' });
    model.bondAttributes = [{ id: 'pull', name: 'pull', type: 'float', defaultValue: '0', description: '' }];
    model.centerBased.agentCapabilities = { motion: 'force', body: true, collision: 'soft', charge: 'off', bonds: 'physics', autoBond: false, growth: true, division: true, lifespan: true, populationBirth: true, populationDeath: true, sensing: true, orientation: true, fieldCoupling: true };
    model.indicators = [...(model.indicators ?? []).filter(i => i.id !== 'flag'), { id: 'flag', name: 'flag', kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation' }];
    (model.agentVariables ??= []).push({ id: 'one', name: 'one', kind: 'scalar', dataType: 'integer', initialValue: '0' }, { id: 'many', name: 'many', kind: 'array', length: 3, dataType: 'integer', initialValue: '0' });
    return model;
  };
  const wire = (id, a, out, b, into) => ({ id, source: a, target: b, sourceHandle: `output_${out}`, targetHandle: `input_${into}` });
  const node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
  /** The node so that it really runs: started from `start`, or read by a Set Attribute. */
  const place = (g, start, def, config) => {
    const flow = def.ports.find(p => p.kind === 'input' && p.category === 'flow'), value = def.ports.find(p => p.kind === 'output' && p.category === 'value');
    g.nodes.push(node('probe', def.type, config));
    for (const p of def.ports) if (p.kind === 'input' && p.isArray) { g.nodes.push(node(`in_${p.id}`, 'getBondedAgents')); g.edges.push(wire(`e_${p.id}`, `in_${p.id}`, 'value_agents', 'probe', `value_${p.id}`)); }
    // Agents to work on, or a node that takes one would stop at "no such agent".
    def.ports.filter(p => p.kind === 'input' && !p.isArray && /(Agent|Id)$/.test(p.id)).forEach((p, i) => { g.nodes.push(node(`in_${p.id}`, 'getConstant', { constType: 'integer', constValue: String(2 + i) })); g.edges.push(wire(`e_${p.id}`, `in_${p.id}`, 'value_value', 'probe', `value_${p.id}`)); });
    if (flow) { g.edges.push(wire('go', start, 'flow_do', 'probe', `flow_${flow.id}`)); return; }
    const type = value.dataType, through = value.isArray ? ['arrayLength', 'array', 'length'] : type === 'vector' ? ['breakVector', 'vector', 'x'] : type === 'color' ? ['breakColor', 'color', 'r'] : null;
    g.nodes.push(node('keep', 'setAttribute', { attributeId: 'copy' }));
    if (through) { g.nodes.push(node('part', through[0])); g.edges.push(wire('p', 'probe', `value_${value.id}`, 'part', `value_${through[1]}`)); }
    g.edges.push(wire('v', through ? 'part' : 'probe', `value_${through ? through[2] : value.id}`, 'keep', 'value_value'), wire('go', start, 'flow_do', 'keep', 'flow_do'));
  };
  /** What stops the Division Event (or the Input Mapping) of this model, run once. */
  const runs = (model, abi = 'division') => {
    const m = M.migrateForHarness(model), out = M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0);
    if (out.error) return out.error;
    const code = abi === 'division' ? out.divisionCode : out.inputMappingCodes[0].code;
    const gates = M.buildAgentLayoutExtras(m).fieldGates, bonds = [{ id: 'pull', type: 'float', defaultValue: 0 }];
    const s = M.createAgentStore({ ...m.centerBased, maxAgents: 60 }, m.agentAttributes.map(a => ({ id: a.id, type: a.type, defaultValue: 0 })), { wasmBacked: false, syncAttrs: false, bondReqSlots: M.buildAgentLayoutExtras(m).bondReqSlots ?? 1, bondAttrSpecs: bonds, fieldGates: gates });
    s.worldWidth = 12; s.worldHeight = 12; s.worldDepth = 1;
    M.seedAgents(s, Array.from({ length: 5 }, (_, i) => ({ x: 4 + i, y: 4, radius: 0.5 })), 0.5);
    for (let i = 0; i < 4; i++) M.formBond(s, i, i + 1, 1, 1);
    const shape = { is3d: false, agentAttrs: s.attrSpecs, fieldAttrs: [{ id: 'soil', type: 'float' }], hasLookupTables: false, bondAttrs: s.bondAttrSpecs, usesGeneration: true, usesDivisionRequests: M.agentUsesDivisionRequests(m), findsNearby: M.findsNearby(code), gates: s.fieldGates };
    const rt = { hash: M.buildSpatialHash(s, 2, 12, 12, 1, true, M.computeAgentMaxHashBins(12, 12, 1, 1.5, 0.5, 2)), emptyI32: new Int32Array(0), modelAttrs: { limit: 5 }, viewer: '', indicators: new Float64Array(4), rngState: new Uint32Array([7]), stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(60), glyphColors: new Uint32Array(60), lookupTables: {}, width: 12, height: 12, total: 144, torus: true, fieldArray: () => new Float64Array(144), generation: 1, agentCreate: () => -1, agentAddToWorld: () => {}, idx: 1, daughterIndex: 0, axisX: 1, axisY: 0, siblingId: 2 };
    const fn = (0, eval)(code), args = [...(abi === 'input' ? [0, 0, 0] : []), ...M.buildAgentAbiArgs(abi, shape, s, rt)];
    if (args.length !== fn.length && args.length !== fn.length + 1) return `the test passes ${args.length} values for ${fn.length}`; // one more: the generation
    try { fn(...args); return ''; } catch (e) { return `${e.name}: ${e.message}`; }
  };
  const configOf = def => ({ ...def.defaultConfig, attributeId: ['sampleField', 'fieldGradient', 'readCellsUnder', 'affectCellsUnder', 'secreteToField'].includes(def.type) ? 'soil' : def.type.includes('Bond') ? 'pull' : def.type === 'getModelAttribute' ? 'limit' : 'days', bondAttributeId: 'pull', indicatorId: 'flag', variableId: def.type === 'setArrayElement' ? 'many' : 'one', ...(def.type === 'expression' && { expression: 'a + b' }), ...(def.type === 'logicalExpression' && { expression: 'a > b' }) });
  const inEvent = (def, config, type = 'divisionEvent') => { const m = make(); const event = m.agentGraphNodes.find(n => n.data.nodeType === 'divisionEvent').id; m.agentGraphNodes = m.agentGraphNodes.filter(n => n.data.nodeType !== 'runStateMachine'); const kept = new Set(m.agentGraphNodes.map(n => n.id)); m.agentGraphEdges = m.agentGraphEdges.filter(e => kept.has(e.source) && kept.has(e.target)); if (type !== 'divisionEvent') { m.agentMappings = [{ id: 'paint', name: 'paint', description: '', isAttributeToColor: false }]; m.agentGraphNodes.find(n => n.id === event).data = { nodeType: type, config: { mappingId: 'paint' } }; } place({ nodes: m.agentGraphNodes, edges: m.agentGraphEdges }, event, def, config); return m; };
  const actionOf = (m, element) => m.macroDefs.find(d => d.owner?.role === 'divided' && d.owner.elementId === element);
  /** The node in a macro in a macro, which `start` runs. */
  const twoDeep = (m, graph, start, def, config) => {
    const inner = { id: 'inner', name: 'inner', nodes: [node('in', 'macroInput')], edges: [], exposedInputs: [{ portId: 'do', label: 'DO', dataType: 'any', category: 'flow', internalNodeId: 'in', internalPortId: 'do' }], exposedOutputs: [] };
    place(inner, 'in', def, config);
    m.macroDefs.push(inner, { ...structuredClone(inner), id: 'outer', nodes: [node('in', 'macroInput'), node('m', 'macro', { macroDefId: 'inner' })], edges: [wire('go', 'in', 'flow_do', 'm', 'flow_do')] });
    graph.nodes.push(node('deep', 'macro', { macroDefId: 'outer' })); graph.edges.push(wire('goDeep', start, 'flow_do', 'deep', 'flow_do'));
    return m;
  };
  /** What the editor's badge says on a node of the canvas. */
  const badge = (m, id) => { M.setActiveGraphKind('agents'); const said = M.detectMisplacedNode(id, m).join(' '); M.setActiveGraphKind('cells'); return said; };
  const inAction = (def, config, element, deep) => {
    const m = make(), action = actionOf(m, element), input = action.nodes.find(n => n.data.nodeType === 'macroInput').id;
    if (!deep) { place(action, input, def, config); return m; }
    return twoDeep(m, action, input, def, config);
  };
  M.setActiveGraphKind('agents');
  const defs = M.getAllNodeDefs().filter(d => d.category !== 'event' && !['macro', 'macroInput', 'macroOutput', 'commentNode', 'groupNode', 'rerouteNode'].includes(d.type) && d.ports.some(p => p.kind === 'input' && p.category === 'flow' || p.kind === 'output' && p.category === 'value') && M.isNodeAvailable(d, make()));
  M.setActiveGraphKind('cells');
  check('D "when divided": the event runs without a probe', runs(make()) === '', runs(make()));
  const INPUT_REFUSES = new Set(['applyForce', 'applyForceToAgent', 'applyForceToAgents', 'divideAgent', 'formBond', 'breakBond', 'rewireBond', 'transferBond']);
  let refusedOnes = 0;
  const rows = defs.map(d => [d.type, d, configOf(d)]);
  rows.push(['neighbourDensity with a Radius', defs.find(d => d.type === 'neighbourDensity'), { ...configOf({ type: 'neighbourDensity' }), _port_radius: '2' }]);
  for (const [name, def, config] of rows) {
    const plain = runs(inEvent(def, config)), broken = plain === `Division Event: "${def.label}" does not work right after a division. Use it in the Behavior Step.`;
    if (plain && !broken) { check(`D under a Division Event: ${name}`, false, plain); continue; }
    if (broken) refusedOnes++;
    const marked = badge(inEvent(def, config), 'probe');
    check(`D the editor marks ${name} under a Division Event as the compiler refuses it`, marked === plain.replace('Division Event: ', ''), marked || 'no mark');
    const painted = runs(inEvent(def, config, 'agentInputMapping'), 'input');
    check(`D under an Input Mapping: ${name}`, painted === (INPUT_REFUSES.has(def.type) ? `agent input mapping "paint": "${def.label}" does not work in an Input Mapping. Use it in the Behavior Step.` : ''), painted || 'accepted');
    const inInput = badge(inEvent(def, config, 'agentInputMapping'), 'probe');
    check(`D the editor marks ${name} under an Input Mapping as the compiler refuses it`, inInput === painted.replace('agent input mapping "paint": ', ''), inInput || 'no mark');
    for (const [element, where, deep] of [['m_s_A', 'state "A"', false], ['m_g_G', 'group "G"', true]]) {
      const model = inAction(def, config, element, deep), said = runs(model);
      const right = broken ? said.startsWith('State machine "m!"') && said.includes(where) && said.includes(def.label === 'x' ? '' : def.type.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())) && M.compileAgentGraphWasmForModel(model).error === said && M.compileAgentGraphWebGPUForModel(model).error === said : said === '';
      check(`D "when divided" with ${name}${deep ? ', two macros deep' : ''}`, right, `${said || 'accepted'}${broken ? `, but: ${plain}` : ''}`);
    }
  }
  const kill = defs.find(d => d.type === 'killAgent'), canvas = make(), graph = { nodes: canvas.agentGraphNodes, edges: canvas.agentGraphEdges };
  twoDeep(canvas, graph, graph.nodes.find(n => n.data.nodeType === 'divisionEvent').id, kill, configOf(kill));
  const onMacro = badge(canvas, 'deep');
  check('D the editor marks a macro that has such a node in it, two macros deep', onMacro === `"${kill.label}" does not work right after a division. Use it in the Behavior Step.`, onMacro || 'no mark');
  for (const [scope, id, want] of [[['outer'], 'm', onMacro], [['outer', 'inner'], 'probe', onMacro], [['outer'], 'probe', ''], [[], 'probe', '']]) {
    M.setOpenMacroScope(['root', ...scope]);
    const said = badge(canvas, id);
    check(`D with ${scope.at(-1) ?? 'no macro'} open, the editor marks "${id}" ${want ? 'too' : 'not, it is elsewhere'}`, said === want, said || 'no mark');
  }
  M.setOpenMacroScope([]);
  const free = make();
  place({ nodes: free.agentGraphNodes, edges: free.agentGraphEdges }, free.agentGraphNodes.find(n => n.data.nodeType === 'behaviourStep').id, kill, configOf(kill));
  check('D the editor does not mark it in the Behavior Step', badge(free, 'probe') === '', badge(free, 'probe'));
  check('D "when divided": some nodes run there and some do not', refusedOnes === 7 && rows.length - refusedOnes >= 70, `${refusedOnes} of ${rows.length}`);
}

/** With every model of A and B, as section H: Diagnostics, which the simulator asks for its
 *  engine chip, looks at the lowered model and compiles it, so lowers it again. */
const LIMIT = 4000; // milliseconds; the slowest needs about a tenth, and parts run side by side
function seenTwice(M, label, model, opts, check) {
  const kind = opts.agents ? 'agents' : 'cells', [nodes, edges] = opts.agents ? ['agentGraphNodes', 'agentGraphEdges'] : ['graphNodes', 'graphEdges'];
  const once = M.stateMachineView(model), copy = { ...once, properties: { ...once.properties } }; // as Diagnostics makes them
  const again = M.withStateMachines(copy[nodes], copy[edges], copy, kind);
  check(`${label} — lowering twice is lowering once`, M.stateMachineView(copy) === copy && again.model === copy && again.nodes === once[nodes] && again.edges === once[edges] && new Set(once[nodes].map(n => n.id)).size === once[nodes].length, 'it changed');
  const began = performance.now();
  const layer = M.diagnoseTargets(model).layers.find(l => l.layer === (opts.agents ? 'agents' : 'grid'));
  const took = performance.now() - began;
  slowest = Math.max(slowest, took);
  check(`${label} — Diagnostics takes its time`, took < LIMIT, `${Math.round(took)} ms`);
  if (!opts.agents) return;
  const said = ['wasm', 'webgpu'].map(e => layer.verdicts.find(v => v.engine === e).ok), really = [M.isAgentGraphWasmSupported(model), M.isAgentGraphWebGPUSupported(model)];
  check(`${label} — Diagnostics says what is so`, said.join() === really.join(), `${said}, but ${really}`);
}
let slowest = 0;

/** Section G: cells in the simulation worker itself. It clears what a cell does not have
 *  before an asynchronous step, and indicators leave such cells out. */
async function inWorker(M, o, check) {
  const { workerSays, tellWorker } = globalThis;
  const spec = {
    attrs: [{ id: 'days', type: 'integer', start: spread(3, 8) }, { id: 'copy', type: 'integer' },
      { id: 'mass', type: 'integer', def: 3, start: spread(5, 9), of: ['m', ['G']], else: 70 }, { id: 'wet', type: 'bool', def: 1, start: spread(1, 2), of: ['k', ['Y']] },
      { id: 'rot', type: 'integer', def: 6, start: spread(3, 5), of: ['wet', [1]] }, { id: 'heat', type: 'float', def: 0.5, start: spread(1, 4), of: ['wet', [0]] }],
    machines: [
      { id: 'm', start: i => [-1, 0, 1, 2, 3][i % 5], groups: [{ name: 'G' }], states: [{ name: 'A' }, { name: 'B', in: 'G' }, { name: 'C', in: 'G' }], arrows: [{ from: 'A', to: 'B', if: ['==', 'days', 4] }, { from: 'B', to: 'C', if: ['==', 'days', 6] }] },
      { id: 'k', def: 1, start: spread(1, 2), of: ['m', ['G']], states: [{ name: 'X' }, { name: 'Y' }], arrows: [{ from: 'X', to: 'Y', always: true }] }],
    rule: [{ run: 'm' }, { run: 'k' }, { add: 'days', v: 1 }, { when: ['>', 'days', 8], do: [{ set: 'days', v: 0 }] }, { when: ['==', 'days', 7], do: [{ set: 'm', v: 0 }] }, { when: ['==', 'days', 1], do: [{ set: 'm', v: 2 }] },
      { add: 'rot', v: 1 }, { add: 'mass', v: 2 }, { when: ['==', 'days', 5], do: [{ set: 'wet', v: 0 }] }, { copy: 'copy', from: 'mass' }],
  };
  const model = M.migrateForHarness(modelOf(spec.rule, { ...o, ...spec }));
  const all = storedOf(spec), stored = new Map(all.map(a => [a.id, a]));
  // Without an Output Mapping, loading a board runs one step to colour it.
  model.mappings = [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }];
  model.graphNodes.push({ id: 'look_root', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'outputMapping', config: { mappingId: 'look' } } });
  const { indicators } = model;
  const watch = (attr, aggregation, extra = {}) => indicators.push({ id: `${attr} ${aggregation}${extra.xAxis ?? ''}`, name: attr, kind: 'linked', dataType: 'integer', linkedAttributeId: attr, linkedAggregation: aggregation, watched: true, accumulationMode: 'per-generation', ...extra });
  for (const a of ['mass', 'rot', 'heat']) watch(a, 'total');
  for (const a of ['mass', 'wet', 'k', 'heat']) watch(a, 'frequency', { binCount: 4 });
  for (const a of ['mass', 'heat']) watch(a, 'total', { xAxis: 'rows', spatialBinMode: 'slices', spatialBinCount: 2 });
  for (const a of ['wet', 'k', 'rot']) watch(a, 'frequency', { xAxis: 'rows', spatialBinMode: 'slices', spatialBinCount: 2 });
  const { gridWidth: W, gridHeight: H, gridDepth: D, updateMode, asyncScheme, boundaryTreatment } = model.properties, N = W * H * D;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model));
  /** As the app sends them: the groups' states are among the parent's values (`toAttrDefMsg`). */
  const asSent = a => ({ ...a, diagram: undefined, parentValues: a.parentGroups?.length ? [...a.parentValues, ...spec.machines.find(m => m.id === a.parentAttributeId).states.flatMap((x, k) => (x.in ? [String(k)] : []))] : a.parentValues });
  const ids = Array.from({ length: N }, (_, i) => i);
  for (const useWasm of [false, true]) {
    const label = `${nameOf(o)}, ${useWasm ? 'WASM' : 'JS'}`;
    workerSays.length = 0;
    tellWorker({
      type: 'init', width: W, height: H, depth: D, attributes: model.attributes.map(asSent), agentAttributes: [], neighborhoods: model.neighborhoods, boundaryTreatment, updateMode, asyncScheme,
      stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, inputColorCodes: [], outputMappingCodes: js.outputMappingCodes, stopMessages: [], activeViewer: 'look', interactionTables: [], indicators,
      wasmStepBytes: wasm.bytes, wasmExports: wasm.exports, viewerIds: wasm.viewerIds, useWasm, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false, agents: false, gridCells: true,
    });
    const want = Object.fromEntries(all.map(a => [a.id, TYPES[a.type].from(ids, i => START(a, i))]));
    const reach = type => { const m = workerSays.findLast(x => x.type === type); if (!m) throw new Error(`the worker did not say "${type}": ${JSON.stringify(workerSays.map(x => x.message ?? x.type))}`); return m; };
    for (let t = 0; ; t++) { // the WASM module arrives later
      tellWorker({ type: 'getDiagnostics' });
      const { grid } = reach('diagnostics').engine;
      if (grid === (useWasm ? 'wasm' : 'js')) break;
      if (t > 500) throw new Error(`the worker runs ${grid}`);
      await new Promise(done => setTimeout(done, 20));
    }
    tellWorker({ type: 'loadState', reqId: 1, width: W, height: H, depth: D, modelAttrs: { limit: 5 }, colors: new Uint8ClampedArray(N * 4).buffer, activeViewer: 'look', attributes: Object.fromEntries(all.map(a => [a.id, { type: a.type, buffer: want[a.id].slice().buffer }])) });
    let bad = '', wrong = '', now = want;
    for (let g = 0; g < 12 && !bad; g++) {
      const next = o.sync ? structuredClone(now) : now;
      interpret(spec, now, next, N, { together: true });
      now = next;
      workerSays.length = 0;
      tellWorker({ type: 'step', count: 1, activeViewer: 'look', reqId: 2 + g });
      const got = reach('stepped').indicators;
      tellWorker({ type: 'getState' });
      const { attributes } = reach('state');
      for (const a of all) { const values = new TYPES[a.type](attributes[a.id].buffer); for (const i of ids) if (values[i] !== now[a.id][i]) bad ||= `generation ${g}, cell ${i}, ${a.id} = ${values[i]}, want ${now[a.id][i]}`; }
      const row = i => Math.floor((Math.floor((i % (W * H)) / W) * 2) / H);
      for (const x of indicators.filter(y => y.kind === 'linked')) {
        const a = x.linkedAttributeId, here = ids.filter(i => has(spec, stored, now, a, i));
        const sum = cells => cells.reduce((t, i) => t + now[a][i], 0);
        const name = i => (a === 'wet' ? String(now[a][i] === 1) : a === 'k' ? ['X', 'Y'][now[a][i]] : String(now[a][i]));
        const names = a === 'wet' ? ['true', 'false'] : a === 'k' ? ['X', 'Y'] : [...new Set(here.map(name))];
        const count = cells => Object.fromEntries(names.map(n => [n, cells.filter(i => name(i) === n).length]));
        const said = got[x.id], sorted = v => JSON.stringify(v, (_, y) => (y && typeof y === 'object' && !Array.isArray(y) ? Object.fromEntries(Object.entries(y).sort()) : y));
        let right;
        if (said === undefined) right = false;
        else if (a === 'heat' && x.linkedAggregation === 'frequency') right = Object.values(said).reduce((t, v) => t + v, 0) === here.length;
        else {
          const part = b => here.filter(i => row(i) === b);
          const expected = x.xAxis ? (x.linkedAggregation === 'total' ? { total: [0, 1].map(b => sum(part(b))) } : Object.fromEntries(names.map(n => [n, [0, 1].map(b => count(part(b))[n])])))
            : x.linkedAggregation === 'total' ? sum(here) : count(here);
          right = sorted(said) === sorted(expected);
          if (!right) wrong ||= `generation ${g}, indicator ${x.id} = ${sorted(said)}, want ${sorted(expected)}`;
        }
        if (!right) wrong ||= `generation ${g}, indicator ${x.id} = ${sorted(said)} for ${here.length} cells`;
      }
    }
    check(`G the worker, values, ${label}`, !bad, bad);
    check(`G the worker, indicators, ${label}`, !wrong, wrong);
  }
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
    const extras = { ...M.buildAgentLayoutExtras(model), scratchBytes: wasmR.layout.scratchBytes, fieldTotal: 400, syncAttrs: true };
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
const CLEAR_NEW = '        ...cleared(v.to, v.from), // what only the new state has\n', CLEAR_OLD = '        ...cleared(v.from, v.to), // what only the old state had\n';
const DIVIDED_GROUPS = "      ...groups.map(g => b.when(() => b.formula(oneOf('a', g.options), [b.read(from)]), this.action(b, attr, 'divided', g.id))),\n";
const DIVIDED_STATE = "      b.pick(from, states.map(s => [s.option, this.action(b, attr, 'divided', s.id)])),\n";
const SUB = 'src/modeler/vpl/compiler/subAttribute.ts', AW = 'src/modeler/vpl/compiler/agentWasm/compile.ts', ABI = 'src/modeler/vpl/compiler/agentAbi.ts', MARKS = 'src/modeler/vpl/nodes/misplacedNodes.ts', SLOTS = 'src/modeler/vpl/compiler/listSlots.ts', WORKER = 'src/simulator/engine/sim.worker.ts';
const OWN = 'A attributes that belong', DIVIDED = 'A "when divided"', LISTS = 'A more lists of agents';
const swap = (a, b) => [a + b, b + a];
const VIEW = '  model = stateMachineView(model);\n';
const MARK = 'src/modeler/vpl/compiler/machineTrace.ts', READ = 'src/trace/traceMachines.ts';
const CONTROLS = [
  breaks('Rule Trace: the state that was read is not marked', 'T', ["b.as({ part: 'from' }, () => b.store(v.from", "b.as({ part: 'other' }, () => b.store(v.from"]),
  breaks('Rule Trace: an arrow leads to the next option', 'T', ["part: 'take', at: x.id, to }", "part: 'take', at: x.id, to: to + 1 }"]),
  breaks('Rule Trace: the arrows that are asked are not marked', 'T', ["b.as({ part: 'test', at: a.id }", "b.as({ part: 'other', at: a.id }"]),
  breaks('Rule Trace: any port of a list is the value of an input', 'T', ['name: x.name, out: from.port }', 'name: x.name }']),
  breaks('Rule Trace: an owned graph goes by its place in the machine', 'T', ['return made?.graph ?? made?.node ?? id;', 'return made?.node ?? id;', MARK]),
  breaks('Rule Trace: what stands in an owned graph keeps the path of the generated macro', 'T', ['if (!made && !machine) continue;', 'if (!made) continue;', MARK]),
  breaks('Rule Trace: values are read when the trace is over', 'T', ['    settle();\n    path.forEach', '    path.forEach', READ]),
  breaks('Rule Trace: every generated node is a step', 'T', ['(machine.has(i) || !originOf(e[1]).machine)', 'true', READ]),
  breaks('Rule Trace: an arrow that said no is no step', 'T', ['if (!r.taken || !exitsOf(t.arrowId).includes(r.taken.exitId)) machine.add(t.at)', 'if (false) machine.add(t.at)', READ]),
  breaks('inner arrows are tested before group arrows', 'A',
    ['      ...groupsWithArrows.map((g, i) => b.when(isIn(g.options), arrowsFrom(g.id, i === 0))),\n', ''],
    ['arrowsFrom(s.id, groupsWithArrows.length === 0)])),\n', 'arrowsFrom(s.id, true)])),\n      ...groupsWithArrows.map(g => b.when(isIn(g.options), arrowsFrom(g.id, false))),\n']),
  breaks('at least is more than', 'A', ["'>=': 'greaterEqual'", "'>=': 'greater'"]),
  breaks('at most is less than', 'A', ["'<=': 'lesserEqual'", "'<=': 'lesser'"]),
  breaks('inner groups come before outer ones', 'A', ['.sort((x, y) => depth(x.id) - depth(y.id))', '.sort((x, y) => depth(y.id) - depth(x.id))']),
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
  breaks('a check that is just a wire never answers', 'A', ["? feedersOf(m.id, portOf(e.sourceHandle)) : [", '? [] : [', 'src/modeler/vpl/compiler/macroExpand.ts']),
  breaks('the initial state of a group is ignored', 'A', ['inside?.find(i => d.states[i]!.id === initial) ?? inside?.[0]', 'inside?.[0]', ST]),
  breaks('"just changed" compares states instead of saying an arrow fired', 'A',
    ["b.formula('a != 0', [b.read(this.names(attr).choice)])", "b.formula('a != b', [b.read(this.names(attr).from), this.own(b, attr.id)])"]),
  breaks('a sub-attribute machine runs without its parent', 'A a machine on a sub-attribute', ['has.text ? b.when(() => b.formula(has.text, has.inputs), turn) : turn', 'turn']),
  breaks('Is In State ignores the parent', 'A a machine on a sub-attribute', ['const has = this.presence(b, attr, 1);', "const has = { text: '', inputs: [] as Port[] };"]),
  breaks('Is In State knows only states', 'A', ["return d.states.flatMap((s, i) => (groupPath(d, s.groupId).some(g => g.id === elementId) ? [i] : []));", 'return d.states.flatMap((s, i) => (s.groupId === elementId ? [i] : []));', ST]),
  // --- attributes that belong to states ---
  breaks('what the new state owns does not start at its default', OWN, [CLEAR_NEW, '']),
  breaks('what the old state owned is kept', OWN, [CLEAR_OLD, '']),
  breaks('the arrow cannot set what the new state owns', OWN, [CLEAR_NEW + LEAVE_STATE + LEAVE_GROUPS + ACTION, LEAVE_STATE + LEAVE_GROUPS + ACTION + CLEAR_NEW]),
  breaks('an attribute that both states own starts again', OWN, ['b.when(crossing(x.options, outOf, into), b.all(x.attributes', 'b.when(isIn(x.options), b.all(x.attributes']),
  breaks('what an owned tag owns is forgotten on the arrow', OWN, ['this.ownersOf(a).find(o => o.parent === tag)', 'this.ownersOf(a).slice(0, 1).find(o => o.parent === tag)']),
  breaks('an agent keeps what it does not have', 'A a state set without an arrow', ['this.clearAtStart(this.passDaughter(graph))', 'this.passDaughter(graph)']),
  breaks('a vector starts at zero', OWN, ["[`_port_${'xyz'[i]!}`, a.defaultValue]", "[`_port_${'xyz'[i]!}`, '0']"]),
  breaks('only the nearest parent counts', OWN, ['    a = parent;\n  }\n  return direct', '    a = undefined;\n  }\n  return direct', SUB]),
  breaks('groups own nothing', OWN, ['groups.flatMap(g => optionsIn(parent.diagram!, g) ?? [])', '[]', SUB]),
  breaks('one matching parent is enough, JS', OWN, [".join(' && ')", ".join(' || ')", SUB]),
  breaks('one matching parent is enough, WASM cells', OWN, ['if (i > 0) ctx.emitter.op(OP_I32_AND);', 'if (i > 0) ctx.emitter.op(OP_I32_OR);', 'src/modeler/vpl/compiler/wasm/compile.ts']),
  breaks('one matching parent is enough, WASM agents', OWN, ['if (i > 0) em.op(OP_I32_AND);', 'if (i > 0) em.op(OP_I32_OR);', AW]),
  breaks('Update Attribute counts on from a value that is not there, WASM', 'A a state set without an arrow', ['emitCellRead(ctx, attr, true); // the fallback', 'emitCellRead({ ...ctx, model: { ...ctx.model, attributes: [] } }, attr, true); // the fallback', 'src/modeler/vpl/compiler/wasm/compile.ts']),
  breaks('a list of values holds agents without the attribute, JS', OWN, ['ctx?.parentMatchesExpr(attr, id)', "''", 'src/modeler/vpl/nodes/GetAgentsAttributeNode.ts']),
  breaks('Filter Agents keeps agents without the attribute, JS', OWN, ['ctx?.parentMatchesExpr(attr, id)', "''", 'src/modeler/vpl/nodes/FilterAgentsNode.ts']),
  breaks('lists hold agents without the attribute, WASM', OWN, ['if (pushHasAgentAttr(ctx, attrId, a)) em.op(OP_I32_AND);', '', AW]),
  breaks('an agent without the attribute reads 0, WASM', OWN, ['ctx.em.f64Const(undefinedNumber(attr))', 'ctx.em.f64Const(0)', AW]),
  breaks('a write to the parent is not a write to what it owns', 'A a state set without an arrow', ['.flatMap(k => [k, ...ownersOf(k)])', '', 'src/modeler/vpl/compiler/asyncWriteHazard.ts']),
  breaks('… nor where paths meet', 'A a state set without an arrow', ['const read = allRead(n, attributes, ownersOf)', 'const read = allRead(n, attributes, () => [])', 'src/modeler/vpl/compiler/unshareFlow.ts']),
  breaks('attributes may belong to each other', 'D attributes that belong to each other', ['if (loop) return { model, error: loop };', '']),
  // --- when divided ---
  breaks('both daughters are number 0', DIVIDED, ['this.clearAtStart(this.passDaughter(graph))', 'this.clearAtStart(graph)']),
  breaks('the state comes before the group around it', DIVIDED, swap(DIVIDED_GROUPS, DIVIDED_STATE)),
  breaks('a division runs the arrows', DIVIDED, ['n.data.config._divided === true', 'n.data.config._divided === 1']),
  breaks('a machine in a macro runs the arrows', DIVIDED, ['if (!def || this.runsIn(def.nodes).length === 0) return id;', 'if (def) return id;']),
  breaks('one node may run under two events', 'D one node under two events', ['if (divided.has(placed) && stepped.has(placed)) {', 'if (divided.has(placed) && false) {']),
  breaks('one node too few is refused', 'D under a Division Event', ["'addAgentToWorld', 'killAgent']", "'addAgentToWorld']", ABI]),
  breaks('one node too many is refused', 'D "when divided": some nodes', ["'addAgentToWorld', 'killAgent']", "'addAgentToWorld', 'killAgent', 'secreteToField']", ABI]),
  breaks('the editor does not look into macros', 'D the editor marks a macro', ['from ? [...from.macroPath ?? [], from.nodeId] : [placed]', '[placed]', MARKS]),
  breaks('the editor marks only the macro on the canvas', 'D with inner open', ['from ? [...from.macroPath ?? [], from.nodeId]', 'from ? from.macroPath', MARKS]),
  breaks('the editor does not mark what an Input Mapping refuses', 'D the editor marks applyForce under an Input Mapping', ["return NEEDS_THE_STEP.input.has(type) ?", "return false ?", MARKS]),
  breaks('one node too few is refused while painting', 'D under an Input Mapping', ["'rewireBond', 'transferBond']", "'rewireBond']", ABI]),
  breaks('a node inside a macro is not looked at', 'D "when divided" with', ['    walkNodes(this.model, def.nodes, n => {\n      const type', '    walkNodes({ ...this.model, macroDefs: [] }, def.nodes, n => {\n      const type']),
  breaks('what is lowered is lowered again', 'H attributes that belong', ['if (graph.nodes.some(n => n.id === `${OWN_START}0`)) return graph;', '']),
  breaks('a shared list stays in the branch that first needs it, WebGPU', 'A neighbours asked for', ['(scope === CELL_TOP && !ctx.captureBase)', 'scope === CELL_TOP', 'src/modeler/vpl/compiler/webgpu/compile.ts']),
  // --- lists of agents ---
  breaks('lists are never shared', LISTS, ['if (this.shared) this.taken = before;', '', SLOTS]),
  breaks('room is never freed for the next lists', 'A many long lists', ['if (ctx.arraysMade === snap.arraysBefore) return;', 'return;', AW]),
  breaks('lists are shared while they are in use', LISTS, ['new Set(this.taken.values())', 'new Set<number>()', SLOTS]),
  breaks('an engine takes a rule it has no room for', 'D five do not', ['if (ctx.nearbySlots.used > agentLayout.nearbyScratchSlots)', 'if (ctx.nearbySlots.used < 0)', AW]),
  breaks('Diagnostics does not say which machine', 'D five do not', ['names.push(', 'void (', 'src/model/targetDiagnosis.ts']),
  // --- the worker ---
  breaks('nothing is cleared before an asynchronous step', 'G the worker, values, cells, async', ['  applySubAttributeAsyncScrub();', '', WORKER]),
  breaks('indicators count cells without the attribute, WASM', 'G the worker, indicators', ['const has = cellHasAttr(cellAttrs.find(a => a.id === def.attrId));', 'const has = cellHasAttr(undefined);', WORKER]),
  breaks('indicators look at one parent, WASM', 'G the worker, indicators', ['parents.every(p =>', 'parents.some(p =>', WORKER]),
  breaks('indicators count cells without the attribute, JS', 'G the worker, indicators', ["`(${parentMatchExprJS(subInf.owners, '_i', 'w')})`", "'true'", 'src/modeler/vpl/compiler/compile.ts']),
  breaks('an indicator in a formula has no position', 'A counts of others', ['n.data.config._indicatorIdx = (model.indicators', 'n.data.config._nothing = (model.indicators', 'src/modeler/vpl/compiler/webgpu/compile.ts']),
  breaks('a random number is drawn once for good', 'C', ["_port_max: number(x.max, 'the maximum')", '_port_max: x.min']),
  breaks('a machine may run itself', 'D a machine that runs itself', ['if (path.includes(attr)) {', 'if (false) {']),
  breaks('a machine may run under any event', 'D run under', ['if (OTHER_ROOTS[type]) fail(', 'if (false) fail(']),
  breaks('a check may write', 'D a check with', ['if (EDITOR_ONLY.has(n.type) || ALLOWED_IN_CHECK.has(n.data.nodeType)) return;', 'if (n) return;']),
  breaks('a check may write inside a macro', 'D a check that writes inside a macro', ['walkNodes(this.model, def.nodes, n => {\n      if (EDITOR_ONLY', 'def.nodes.forEach(n => {\n      if (EDITOR_ONLY']),
  breaks('a lost check always fires', 'D a check that is missing', ["        ?? failAt(attr, arrow.id, 'its check is missing.');", '        ;\n      if (!saved) return take(arrow, 0);']),
  breaks('a machine reached along two paths reads its variables too early', 'A wires that meet', ['if (![...into.values()].some(n => n > 1))', 'if (true)', 'src/modeler/vpl/compiler/unshareFlow.ts']),
  breaks('a copied path still reads the shared value', 'A wires that meet', ['source: value(e.source, c), target: copy', 'source: e.source, target: copy', 'src/modeler/vpl/compiler/unshareFlow.ts']),
  breaks('a number that is no state runs the last state', 'A a number that is no state', ['this.flow(id, `case_${i}`, f)', "this.flow(id, i === real.length - 1 ? 'default' : `case_${i}`, f)"]),
  breaks('a number too large is in a group', 'A a number that is no state', ["options.map(o => `${name} == ${o}`).join(' OR ')", "`${name} >= ${Math.min(...options)}`"]),
  breaks('a number below zero is in a group', 'A a number that is no state', ["options.map(o => `${name} == ${o}`).join(' OR ')", "`${name} <= ${Math.max(...options)}`"]),
  breaks('a check may set an indicator', 'F setIndicator', ["'getIndicator', 'lookupInteraction',", "'getIndicator', 'setIndicator', 'lookupInteraction',"]),
  breaks('a node that only reads is forgotten', 'F getNearbyAgents', ["'getNearbyAgents', 'getAgentsInView',", "'getAgentsInView',"]),
  breaks('a formula opened as a graph compares with another value', 'I', ["? { constType: 'tag', tagAttributeId: a.id, constValue: fixed(t) }", "? { constType: 'tag', tagAttributeId: a.id, constValue: '0' }"]),
  breaks('a formula opened as a graph asks for another state', 'I', ['b.node(IS_IN, { attributeId: tag.id, stateId: x.stateId })', 'b.node(IS_IN, { attributeId: tag.id, stateId: tag.diagram!.states[0]!.id })']),
  breaks('the order of the arrows is not the one the user made', 'J', ['rest.findIndex(a => a.id === beforeId) : rest.length', 'rest.findIndex(a => a.id === beforeId) : 0', 'src/model/diagramEdits.ts']),
  // One per scan that follows macros from the nodes that use them. (Those that look into
  // every macro of the model see an owned graph without the view.)
  breaks('scan blind: ruleScan', 'E resolveAgentFieldGates', ["if (type === 'runStateMachine') machine(", "if (type === 'nothing') machine(", 'src/model/ruleScan.ts']),
  breaks('scan blind: agentCapabilities', 'E completeProfile', ['  model = stateMachineView({ ...model, centerBased: undefined });\n', '', 'src/model/agentCapabilities.ts']),
  breaks('scan blind: engineResolution', 'E gridWebgpuBlockers', [VIEW, '', 'src/model/engineResolution.ts']),
  breaks('scan blind: ruleScan, for the pipeline', 'E describeGenerationPipeline', ["if (type === 'runStateMachine') machine(", "if (type === 'nothing') machine(", 'src/model/ruleScan.ts']),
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
    if (!c.what.includes(ONLY)) continue;
    let r;
    try { r = await suite(await (c.hits[0] === 'G' ? load(c.edits, WORKER_ENTRY, WORKER_BANNER) : load(c.edits)), [c.hits[0] === 'H' ? 'A' : c.hits[0]], () => {}, { ...QUICK, until: c.hits }).catch(e => { if (e.failed) return e; throw e; }); } catch (e) { bad++; console.log(`FAIL  control: ${c.what} — ${e.message.split('\n')[0]}`); continue; }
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
    const r = await suite(await (kind === 'G' ? load([], WORKER_ENTRY, WORKER_BANNER) : load()), kind.split(''), console.log, a ? { random: [+a, +b] } : {});
    bad = r.failed.length;
    console.log(`${r.passed} checks passed, ${bad} failed  (${kind}${a ? ` ${a}-${b}` : ''})${slowest ? `, slowest Diagnostics ${Math.round(slowest)} ms` : ''}`);
    if (WRITE) writeFileSync(join(WRITE, `state-machines-${partArg.replace(/:/g, '-')}.json`), JSON.stringify(written));
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(bad === 0 ? 0 : 1);
}
rmSync(dir, { recursive: true, force: true });
if (WRITE) mkdirSync(WRITE, { recursive: true });
const slice = (kind, n, parts) => Array.from({ length: parts }, (_, i) => `${kind}:${Math.floor((i * n) / parts)}:${Math.floor(((i + 1) * n) / parts)}`);
const parts = ['A', 'I', 'J', 'T:0:10', 'T:10:40', ...slice('B', RANDOM, 4), 'CDEF', 'G', ...(WRITE ? [] : slice('Z', CONTROLS.length, 6))];
let failures = 0;
const queue = [...parts];
const lane = async () => {
  for (let part = queue.shift(); part; part = queue.shift()) {
    const out = [];
    const code = await new Promise(done => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--part=${part}`, ...(WRITE ? ['--write', WRITE] : FULL ? ['--full'] : [])], { cwd: ROOT });
      child.stdout.on('data', d => out.push(d));
      child.stderr.on('data', d => out.push(d));
      child.on('close', done);
    });
    if (code !== 0) failures++;
    process.stdout.write(Buffer.concat(out));
  }
};
await Promise.all(Array.from({ length: 2 }, lane));
console.log(failures === 0 ? `STATE MACHINES ✓ — cells and agents, JS and WASM, sync and async, 2D and 3D${WRITE ? '' : `, ${CONTROLS.length} controls discriminate`}` : `${failures} PART(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
