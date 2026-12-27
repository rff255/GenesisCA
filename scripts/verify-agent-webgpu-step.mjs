// ONE GENERATION OF THE AGENTS ON WEBGPU, all of it, against JS, WebAssembly and an own calculation.
//
// WHY THIS EXISTS: the shaders were tested by themselves, and what lies around them was not.
// Set Target Radius wrote its number on the card, nobody read it back, and the next upload put
// the old one there again; the axis of a division was never written in 3D; bond springs did not
// exist on this engine at all, without a word to the user. Here the REAL simulation worker runs,
// in Node, on a device that keeps its buffers in memory (gpu-on-cpu.mjs), so a generation is
// uploaded, computed, read back and followed by bonds, divisions and deaths as in the app.
//
//   A -- what a rule writes stays: size, velocity, position, colour, attributes, requests, for the
//        agent itself and for one it has just made.
//   B -- bond springs: two agents and a chain, stiffness and rest length of each bond, across the
//        edge of a torus, with a bond to an agent that has died, several passes a generation, and
//        together with the other forces; `Bonds: data` pulls nothing.
//   Z -- NEGATIVE CONTROLS, always run: over a source mutated in memory the section named must fail.
//
// Run from the repo root:  node scripts/verify-agent-webgpu-step.mjs [--section <A|B>] [--control <text>]
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { installGpu } from './gpu-on-cpu.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'agent-step-'));
const ONLY = process.argv.includes('--control') ? process.argv[process.argv.indexOf('--control') + 1] : null;
const SECTION = process.argv.includes('--section') ? process.argv[process.argv.indexOf('--section') + 1] : null;
const SRC = './src/', VPL = `${SRC}modeler/vpl/compiler/`;
const ENTRY = `import '${SRC}simulator/engine/sim.worker.ts';
export { compileAgentGraph } from '${VPL}compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from '${VPL}agentWasm/compile.ts';
export { compileAgentGraphWebGPUForModel } from '${VPL}agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from '${VPL}agentWebgpu/forcePass.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { resolveAgentFieldGates } from '${SRC}model/agentFieldGating.ts';
export { migrateForHarness } from '${SRC}dev/compileHarness.ts';`;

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

// --- a rule and its model ------------------------------------------------------
/** A graph drawn step by step. `run` hangs a node on the last flow output. */
function graph() {
  const nodes = [], edges = [];
  const wire = (kind, [from, out], to, into) => edges.push({ id: `e${edges.length}`, source: from, sourceHandle: `output_${kind}_${out}`, target: to, targetHandle: `input_${kind}_${into}` });
  const node = (nodeType, config = {}, inputs = {}) => {
    const id = `n${nodes.length}`, set = {};
    nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config: Object.assign(set, config) } });
    for (const [port, x] of Object.entries(inputs)) if (Array.isArray(x)) wire('value', x, id, port); else set[`_port_${port}`] = String(x);
    return id;
  };
  const run = (at, nodeType, config, inputs, out = 'next') => { const id = node(nodeType, config, inputs); wire('flow', at, id, 'do'); at.splice(0, 2, id, out); return id; };
  const when = (at, x, op, y) => { const id = node('conditional', {}, { condition: [node('statement', { operation: op, compareType: 'numerical' }, { x, y }), 'result'] }); wire('flow', at, id, 'check'); return [id, 'then']; };
  return { nodes, edges, node, run, when };
}
const W = 40, H = 30, DEEP = 20;
const CAPS = { motion: 'force', body: true, collision: 'off', bonds: 'off', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: true };
/** `start`: the agents as they are at first. `rule(g, at)` draws the Behaviour Step. */
function modelOf({ rule, start, caps = {}, set = {}, d3 = false, torus = false }) {
  const g = graph(), init = [g.node('agentInit'), 'do'];
  for (const { x, y, z = 0, radius = 1 } of start) { const made = g.run(init, 'createAgent', {}, { x, y, z, radius }); g.run(init, 'addAgentToWorld', {}, { handle: [made, 'handle'] }); }
  rule(g, [g.node('behaviourStep'), 'do']);
  return {
    schemaVersion: 2,
    properties: { name: 'one generation', topology: '2d-grid', boundaryTreatment: torus ? 'torus' : 'constant', updateMode: 'asynchronous', asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: d3 ? DEEP : 1, dimension: d3 ? '3d' : '2d', tags: [] },
    topologyMode: { gridCells: false, agents: true },
    centerBased: { enabled: true, maxAgents: 12, maxBonds: 4, seedCount: 0, seedPattern: 'none', defaultRadius: 1, neighbourQueryRadius: 30, drag: 1, timeStep: 1, momentum: 0, maxSpeed: 0, agentUpdateMode: 'async', growthRate: 0, ...set, agentCapabilities: { ...CAPS, ...caps } },
    attributes: [], agentAttributes: [{ id: 'mark', name: 'mark', type: 'integer', defaultValue: '0', isModelAttribute: false }], bondAttributes: [], neighborhoods: [], mappings: [], agentMappings: [], indicators: [], variables: [], agentVariables: [], sprites: [],
    graphNodes: [], graphEdges: [], agentGraphNodes: g.nodes, agentGraphEdges: g.edges, overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}

// --- running it ----------------------------------------------------------------
const FIELDS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'radius', 'targetRadius'];
/** The agents after each of `count` generations, as the worker saves them. */
async function runs(M, spec, engine, count) {
  const { said, worker } = M, model = M.migrateForHarness(modelOf(spec)), p = model.properties;
  const tell = data => worker.onmessage({ data }), heard = type => said.findLast(m => m.type === type);
  const js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const wasm = engine === 'wasm' && M.compileAgentGraphWasmForModel(model), gpu = engine === 'webgpu' && M.compileAgentGraphWebGPUForModel(model);
  const wrong = js.error ?? (wasm || gpu || {}).error;
  if (wrong) throw new Error(wrong);
  said.length = 0;
  tell({
    type: 'init', width: W, height: H, depth: p.gridDepth, attributes: [], agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme,
    stepCode: '', inputColorCodes: [], outputMappingCodes: [], stopMessages: [], activeViewer: '', interactionTables: [], indicators: [], useWasm: false, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false, agents: true, gridCells: false,
    centerBased: model.centerBased, agentBehaviourCode: js.behaviourCode, agentInitCode: js.initCode, agentColorViewer: '', agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: js.dividePartitions,
    agentUsesDensity: true, agentTarget: engine,
    ...(wasm && { agentWasmBytes: wasm.bytes, agentWasmViewerGuardIds: wasm.viewerGuardIds, agentLayoutExtras: { ...M.buildAgentLayoutExtras(model), scratchBytes: wasm.layout.scratchBytes, syncAttrs: false }, agentWasmLayoutSig: { maxHashBins: wasm.layout.maxHashBins, totalBytes: wasm.layout.totalBytes, scratchBytes: wasm.layout.scratchBytes } }),
    ...(gpu && {
      agentWebgpuBehaviourShader: gpu.shaderCode, agentWebgpuForceShader: M.emitAgentForcePassWGSL(gpu.layout, gpu.usesForceScatter), agentWebgpuMaxAgents: gpu.layout.maxAgents, agentWebgpuMaxHashBins: gpu.layout.maxHashBins, agentWebgpuLayout: gpu.layout,
      agentWebgpuUsesI32Write: gpu.usesI32Write, agentWebgpuUsage: gpu, agentWebgpuOmShaders: [],
    }),
  });
  for (let t = 0; ; t++) {
    tell({ type: 'getDiagnostics' });
    if (heard('diagnostics').engine.agents === engine && (engine !== 'webgpu' || heard('agentRuntimeReady'))) break;
    if (t > 300) throw new Error(`the worker runs ${JSON.stringify(heard('diagnostics').engine)}: ${said.map(m => m.message ?? '').join(' ')}`);
    await new Promise(done => setTimeout(done, 10));
  }
  const all = [];
  for (let g = 0; g < count; g++) {
    said.length = 0;
    tell({ type: 'step', count: 1, activeViewer: '', reqId: g + 1 });
    for (let t = 0; !heard('stepped'); t++) { if (t > 300) throw new Error(`no answer: ${said.map(m => m.message ?? m.type)}`); await new Promise(done => setTimeout(done, 5)); }
    tell({ type: 'getState' });
    const error = said.find(m => m.type === 'error' || /falling back/.test(m.message ?? ''));
    if (error) throw new Error(error.message);
    const s = heard('state').agents, D = Object.fromEntries(FIELDS.map(f => [f, s[f] ? new Float64Array(s[f]) : null])), alive = new Uint8Array(s.alive), marks = new Int32Array(s.attrs.mark.buffer), colors = new Uint8Array(s.colors), bonds = new Int32Array(s.bondCount);
    all.push(Array.from(alive, (_, i) => i).filter(i => alive[i]).map(i => ({ ...Object.fromEntries(FIELDS.map(f => [f, D[f]?.[i] ?? 0])), mark: marks[i], alpha: colors[i * 4 + 3], green: colors[i * 4 + 1], bonds: bonds[i] })));
  }
  return all;
}

/** The first number that is not as wanted. `want`: per agent the fields that matter. */
function differs(got, want) {
  if (got.length !== want.length) return `${got.length} agents, want ${want.length}`;
  for (const [i, w] of want.entries()) for (const [f, v] of Object.entries(w)) if (!(Math.abs(got[i][f] - v) < 2e-3)) return `agent ${i}: ${f} = ${got[i][f]}, want ${v}`;
  return '';
}

/** What the engine makes of a time step of 1, so that springs stay calm: 0.2 / (repulsion 2 + bond stiffness 1). */
const DT = 0.2 / 3;

// --- A: what a rule writes stays -------------------------------------------------
const FIRST = (g, at) => g.when(at, [g.node('getGeneration'), 'value'], '==', 0);
const ONE = [{ x: 10, y: 10, z: 5 }];
const still = { ...ONE[0], radius: 1, vx: 0, vy: 0, vz: 0 };
/** Rules, the generations they run, and what the agents are then. */
const STAYS = d3 => {
  const z = d3 ? 5 : 0, at = { x: 10, y: 10, z };
  /** Makes an agent in generation 0, and `then` does something to it by its handle. */
  const making = then => (g, flow) => { const t = FIRST(g, flow), made = g.run(t, 'createAgent', {}, { x: 20, y: 15, z: d3 ? 8 : 0, radius: 1 }); then(g, t, [made, 'handle']); g.run(t, 'addAgentToWorld', {}, { handle: [made, 'handle'] }); };
  const child = { x: 20, y: 15, z: d3 ? 8 : 0, radius: 1 };
  return {
    'a size to grow to, set once': { rule: (g, f) => g.run(FIRST(g, f), 'setTargetRadius', {}, { value: 3 }), caps: { growth: true }, set: { growthRate: 0.1 }, count: 30, want: [{ ...at, radius: 3, targetRadius: 3 }] },
    'half way there': { rule: (g, f) => g.run(FIRST(g, f), 'setTargetRadius', {}, { value: 3 }), caps: { growth: true }, set: { growthRate: 0.1 }, count: 7, want: [{ ...at, radius: 1.7, targetRadius: 3 }] },
    'a velocity set once': { rule: (g, f) => g.run(FIRST(g, f), 'setVelocity', {}, { vx: 0.5, vy: 0.25, vz: 0.125 }), caps: { motion: 'velocity' }, count: 4, want: [{ x: 12, y: 11, z: d3 ? 5.5 : 0, vx: 0.5, vy: 0.25, vz: d3 ? 0.125 : 0 }] },
    ...Object.fromEntries([['force', 'pushed by forces'], ['velocity', 'moved by its velocity'], ['static', 'standing still']].flatMap(([motion, how]) => [1, 3].map(layoutIterations =>
      [`a place of its own, ${how}, ${layoutIterations} a generation`, { rule: (g, f) => g.run(FIRST(g, f), 'setAgentPosition', {}, { agentId: [g.node('getSelfHandle'), 'handle'], x: 14, y: 7, z: 3 }), caps: { motion, populationBirth: motion !== 'static' }, set: { layoutIterations }, count: 3, want: [{ x: 14, y: 7, z: d3 ? 3 : 0 }] }]))),
    'how clear it is': { rule: (g, f) => g.run(FIRST(g, f), 'setAgentSprite', { setSprite: false, setAlpha: true }, { alpha: 99 }), count: 3, want: [{ ...at, alpha: 99, green: 201 }] },
    'its size': { rule: (g, f) => g.run(FIRST(g, f), 'setAgentRadius', {}, { agentId: [g.node('getSelfHandle'), 'handle'], radius: 2 }), caps: { growth: true }, set: { growthRate: 0.1 }, count: 4, want: [{ ...at, radius: 2, targetRadius: 2 }] },
    'a push': { rule: (g, f) => g.run(FIRST(g, f), 'applyForce', {}, { fx: 2, fy: -1, fz: 0.5 }), count: 3, want: [{ x: 10 + 2 * DT, y: 10 - DT, z: d3 ? 5 + 0.5 * DT : 0 }] },
    'a number of its own': { rule: (g, f) => g.run(FIRST(g, f), 'setAttribute', { attributeId: 'mark' }, { value: 7 }), count: 3, want: [{ ...at, mark: 7 }] },
    'a division across, by its axis': { rule: (g, f) => g.run(FIRST(g, f), 'divideAgent', {}, { axisX: [g.node('getConstant', { constType: 'float', constValue: '1' }), 'value'], axisY: [g.node('getConstant', { constType: 'float', constValue: '0' }), 'value'], asymmetry: 0.5 }), count: 1, along: 'x' },
    'a division by one part of the axis': { rule: (g, f) => g.run(FIRST(g, f), 'divideAgent', {}, { axisY: [g.node('getConstant', { constType: 'float', constValue: '1' }), 'value'], asymmetry: 0.5 }), count: 1, along: 'y' },
    ...(d3 && { 'a division upwards, by its axis': { rule: (g, f) => { const k = v => [g.node('getConstant', { constType: 'float', constValue: v }), 'value']; g.run(FIRST(g, f), 'divideAgent', {}, { axisX: k('0'), axisY: k('0'), axisZ: k('1'), asymmetry: 0.5 }); }, count: 1, along: 'z' } }),
    // The first division leaves its axis in the store; the second has none of its own and must not find it.
    // (A free agent then takes a direction from its number: agent 0 one with x and z.)
    ...(d3 && { 'a division without an axis, after one that had one': { rule: (g, f) => {
      const [branch] = FIRST(g, f), divide = inputs => g.node('divideAgent', {}, { ...inputs, asymmetry: 0.5 });
      g.edges.push({ id: 'up', source: branch, sourceHandle: 'output_flow_then', target: divide({ axisZ: [g.node('getConstant', { constType: 'float', constValue: '1' }), 'value'] }), targetHandle: 'input_flow_do' }, { id: 'free', source: branch, sourceHandle: 'output_flow_else', target: divide({}), targetHandle: 'input_flow_do' });
    }, count: 2, along: 'x,z', halves: [0, 2] } }),
    'the velocity of a new agent': { rule: making((g, t, agentId) => g.run(t, 'setVelocity', {}, { agentId, vx: 0.5, vy: 0.25, vz: 0.125 })), caps: { motion: 'velocity' }, count: 5, want: [{ ...at }, { x: 22, y: 16, z: d3 ? 8.5 : 0, vx: 0.5 }] },
    'the size of a new agent': { rule: making((g, t, agentId) => g.run(t, 'setAgentRadius', {}, { agentId, radius: 2 })), count: 2, want: [{ ...at }, { ...child, radius: 2, targetRadius: 2 }] },
    'the size a new agent grows to': { rule: making((g, t, agentId) => g.run(t, 'setTargetRadius', {}, { agentId, value: 2 })), caps: { growth: true }, set: { growthRate: 0.1 }, count: 4, want: [{ ...at }, { ...child, radius: 1.3, targetRadius: 2 }] },
    'the place of a new agent': { rule: making((g, t, agentId) => g.run(t, 'setAgentPosition', {}, { agentId, x: 25, y: 5, z: 3 })), count: 2, want: [{ ...at }, { x: 25, y: 5, z: d3 ? 3 : 0 }] },
    'the number of a new agent': { rule: making((g, t, agentId) => g.run(t, 'setAttribute', { attributeId: 'mark' }, { agentId, value: 7 })), count: 2, want: [{ ...at, mark: 0 }, { ...child, mark: 7 }] },
    'how clear a new agent is': { rule: making((g, t, agentId) => g.run(t, 'setAgentSprite', { setSprite: false, setAlpha: true }, { agentId, alpha: 99 })), count: 2, want: [{ ...at }, { ...child, alpha: 99, green: 201 }] },
    'a new agent killed at once': { rule: making((g, t, agentId) => g.run(t, 'killAgent', {}, { agentId })), count: 2, want: [{ ...at }] },
  };
};

const sections = {
  async A(M, report) {
    for (const d3 of [false, true]) for (const [what, { count, want, along, halves = [0, 1], ...spec }] of Object.entries(STAYS(d3))) for (const engine of ['js', 'wasm', 'webgpu']) {
      let bad;
      try {
        const got = (await runs(M, { start: ONE, d3, ...spec }, engine, count)).at(-1);
        if (want) bad = differs(got, want);
        else { // the two halves lie on either side of where the mother was, on that axis only
          const [a, b] = halves.map(i => got[i]), apart = ['x', 'y', 'z'].map(f => !(Math.abs(a[f] - (b?.[f] ?? NaN)) <= 1e-3) && f).filter(Boolean).join();
          bad = got.length !== 2 * count ? `${got.length} agents, want ${2 * count}` : apart === along ? '' : `they lie apart on ${apart || 'no axis'}, want ${along}`;
        }
      } catch (e) { bad = e.message; }
      report(`A ${what}, ${d3 ? '3D' : '2D'}, ${engine}`, bad);
    }
  },
};

// --- B: bond springs -----------------------------------------------------------------
/** The springs by themselves, moved for `count` generations: every agent goes dt * the sum of
 *  stiffness * (distance - rest length) along its bonds, all at once. The bonds hold from the
 *  second generation on, because a rule asks for them and they are made after the first. */
function swing(start, bonds, count, { torus = false, momentum = 0, passes = 1, d3 }) {
  let at = start.map(({ x, y, z = 0 }) => [x, y, z]), speed = at.map(() => [0, 0, 0]);
  const size = [W, H, d3 ? DEEP : 1], short = (d, k) => torus ? d - size[k] * Math.round(d / size[k]) : d;
  for (let n = 0; n < (count - 1) * passes; n++) {
    const force = at.map(() => [0, 0, 0]);
    for (const [a, b, rest, stiffness] of bonds) {
      const d = at[a].map((v, k) => short(at[b][k] - v, k)), far = Math.hypot(...d);
      if (far > 0) d.forEach((v, k) => { const f = stiffness * (far - rest) * v / far; force[a][k] += f; force[b][k] -= f; });
    }
    speed = speed.map((v, i) => v.map((s, k) => momentum * s + DT * force[i][k]));
    at = at.map((v, i) => v.map((s, k) => torus ? (s + speed[i][k] + size[k]) % size[k] : Math.min(size[k], Math.max(0, s + speed[i][k]))));
  }
  return at.map(([x, y, z], i) => ({ x, y, z: d3 ? z : 0, bonds: bonds.filter(b => b[0] === i || b[1] === i).length }));
}
/** A rule that makes these bonds in generation 0. Each is asked for by its first agent. */
const bonding = bonds => (g, f) => {
  const first = FIRST(g, f);
  let at = first;
  for (const [a, b, restLength, stiffness] of bonds) {
    const mine = g.when(at, [g.node('getSelfHandle'), 'handle'], '==', a);
    g.run([...mine], 'formBond', {}, { targetAgent: [g.node('getConstant', { constType: 'integer', constValue: String(b) }), 'value'], restLength, stiffness });
    at = [mine[0], 'else'];
  }
};
const SPRINGS = d3 => {
  const z = v => d3 ? v : 0, two = [{ x: 10, y: 15, z: z(5) }, { x: 16, y: 7, z: z(5) }], chain = [{ x: 5, y: 5, z: z(4) }, { x: 9, y: 8, z: z(9) }, { x: 15, y: 6, z: z(12) }, { x: 14, y: 14, z: z(7) }];
  // Agent 4 has four bonds, all it can have; the list after it in the buffer begins with 5's bond to 3.
  const star = [{ x: 26, y: 15, z: z(12) }, { x: 20, y: 22, z: z(10) }, { x: 12, y: 13, z: z(10) }, { x: 30, y: 6, z: z(4) }, { x: 20, y: 15, z: z(10) }, { x: 19, y: 9, z: z(6) }];
  const pull = [[0, 1, 4, 1]], links = [[0, 1, 3, 0.5], [1, 2, 9, 1], [2, 3, 4, 0.25]], rays = [[0, 4, 5, 0.25], [1, 4, 5, 0.5], [2, 4, 5, 0.75], [3, 5, 6, 1], [5, 4, 5, 1]], edges = [{ x: 2, y: 28, z: z(1) }, { x: 38, y: 3, z: z(18) }];
  return {
    'two agents, pulled together': { start: two, bonds: pull, count: 50 },
    'two agents, pushed apart': { start: two, bonds: [[0, 1, 13, 1]], count: 20 },
    'a chain, each bond with its own length and stiffness': { start: chain, bonds: links, count: 12 },
    'as many bonds as an agent can have': { start: star, bonds: rays, count: 12 },
    'across the edges of a torus': { start: edges, bonds: pull, count: 12, torus: true },
    'the same place without a torus': { start: edges, bonds: pull, count: 12 },
    'two agents on one spot': { start: [two[0], two[0]], bonds: pull, count: 5 },
    'with momentum': { start: chain, bonds: links, count: 12, set: { momentum: 0.6 } },
    'three passes a generation': { start: chain, bonds: links, count: 8, set: { layoutIterations: 3 } },
    'bonds that only connect': { start: chain, bonds: links, count: 8, caps: { bonds: 'data' }, want: chain },
    'one end has died': { start: chain, bonds: links, count: 8, dies: 3 },
    // Together with the other forces: as on JS, which the cases above have compared with an own calculation.
    'with collision and cohesion': { start: chain, bonds: links, count: 8, caps: { collision: 'soft' }, set: { adhesionStiffness: 0.4, interactionRange: 3, defaultRadius: 2, useBondingPhysics: true }, asJs: true },
    'with charge': { start: chain, bonds: links, count: 8, caps: { charge: 'on' }, set: { chargeMaxDist: 12 }, asJs: true },
    'with charge from everywhere': { start: chain, bonds: links, count: 8, caps: { charge: 'on' }, set: { chargeRange: 'global' }, asJs: true },
  };
};
const RUNTIME = 'engine/agentWebgpuRuntime.ts', WORKER = 'engine/sim.worker.ts', SHADER = 'agentWebgpu/compile.ts', FORCE = 'agentWebgpu/forcePass.ts', LAYOUT = 'agentWebgpu/layout.ts';
const breaks = (what, hits, file, from, to) => ({ what, hits, edits: [{ file, from, to }] });
sections.B = async (M, report) => {
  for (const d3 of [false, true]) for (const [what, { start, bonds, count, caps = {}, set = {}, torus = false, want, dies, asJs }] of Object.entries(SPRINGS(d3))) {
    const spec = { start, d3, torus, caps: { bonds: 'physics', ...caps }, set, rule: (g, f) => {
      const [branch] = f; // both hang on the Behaviour Step: what makes the bonds, and what ends an agent later
      const both = g.node('sequence', { extraCount: 0 });
      g.edges.push({ id: 'both', source: branch, sourceHandle: 'output_flow_do', target: both, targetHandle: 'input_flow_do' });
      bonding(bonds)(g, [both, 'first']);
      if (dies !== undefined) g.run(g.when(g.when([both, 'then'], [g.node('getGeneration'), 'value'], '==', dies), [g.node('getSelfHandle'), 'handle'], '==', 3), 'killAgent', {}, {});
    } };
    let wanted = want ?? swing(start, bonds, count, { torus, d3, momentum: set.momentum, passes: set.layoutIterations });
    if (dies !== undefined) { // agent 3 is moved in the generation it is killed in, then its bond is gone
      const before = swing(start, bonds, dies + 1, { d3 }), rest = bonds.filter(b => b[1] !== 3);
      wanted = swing(before.slice(0, 3), rest, count - dies, { d3 });
    }
    for (const engine of ['js', 'wasm', 'webgpu']) {
      let bad;
      try {
        const got = (await runs(M, spec, engine, count)).at(-1);
        if (asJs && engine === 'js') { wanted = got.map(({ x, y, z, bonds }) => ({ x, y, z, bonds })); bad = differs(got, swing(start, bonds, count, { d3 })) ? '' : 'the other force does nothing'; }
        else bad = differs(got, wanted);
      } catch (e) { bad = e.message; }
      report(`B ${what}, ${d3 ? '3D' : '2D'}, ${engine}`, bad);
    }
  }
};

const CONTROLS = [
  breaks('the size to grow to is not read back', 'A', RUNTIME, 's.targetRadius[i] = f[trB + i]!;', ''),
  breaks('the size to grow to of a new agent', 'A', RUNTIME, 's.targetRadius[k] = f[trB + k]!;', ''),
  breaks('the velocity of a new agent', 'A', RUNTIME, 's.vx[k] = f[vxB + k]!; s.vy[k] = f[vyB + k]!;', ''),
  breaks('the death of a new agent', 'A', RUNTIME, 's.killRequest[k] = f[krB + k]! >= 0.5 ? 1 : 0;', ''),
  breaks('the colour of a new agent is not read back', 'A', RUNTIME, 'readColor(k);', ''),
  breaks('a new agent begins black', 'A', SHADER, 'ctx.lines.push(`    agentColors[${raw}] =', 'if (0) ctx.lines.push(`    agentColors[${raw}] ='),
  breaks('the third part of the axis is not written', 'A', SHADER, "resolveOptionalF32(ctx, node, 'axisZ') ?? '0.0'", "'0.0'"),
  breaks('the third part of the axis is not read back', 'A', RUNTIME, 'if (is3d) s.divideAxisZ[i] = f[dazB + i]!;', ''),
  breaks('an axis given in part is no axis', 'A', 'engine/agentEngine.ts', 'if (!Number.isFinite(axisX)) axisX = 0;', ''),
  breaks('the place given to a new agent', 'A', WORKER, 's.xNext[id] = s.x[id]!; s.yNext[id] = s.y[id]!; s.zNext[id] = s.z[id]!;\n  }\n\n  // Sync', '}\n\n  // Sync'),
  breaks('standing still, the place is taken from what nobody wrote', 'A', WORKER, 'readbackAgentStep(rt, s, gpuMotionMode !== 0)', 'readbackAgentStep(rt, s, true)'),
  breaks('standing still, several passes a generation put the old place back', 'A', RUNTIME, 'if (fc.motionMode != 0u) { // static', 'if (true) { // static'),
  breaks('no springs', 'B', LAYOUT, 'extras.springSlots ?? 0', '0'),
  breaks('the length and the stiffness of a bond change places', 'B', RUNTIME, 'asF32[o + 1] = s.bondRestLength[b]!; asF32[o + 2] = s.bondStiffness[b]!;', 'asF32[o + 2] = s.bondRestLength[b]!; asF32[o + 1] = s.bondStiffness[b]!;'),
  breaks('the list of an agent that has all its bonds runs on', 'B', FORCE, 'bk < ${slots}u;', 'bk < ${slots + 1}u;'),
  breaks('the last bond is left out', 'B', FORCE, 'bk < ${slots}u;', 'bk < ${slots - 1}u;'),
  breaks('a bond ends for the partner only', 'B', RUNTIME, 'if (o < (i + 1) * perAgent) out[o] = -1;', ''),
  breaks('across the left and right edge', 'B', FORCE, 'if (bdx > hW) { bdx = bdx - fc.fieldW; }', 'if (false) { }'),
  breaks('across the edge in depth', 'B', FORCE, 'if (bdz > hD) { bdz = bdz - fc.fieldD; }', 'if (false) { }'),
  breaks('no depth in the distance', 'B', FORCE, "' + bdz * bdz'", "''"),
  breaks('two agents on one spot', 'B', FORCE, 'if (bd > 0.0) {', 'if (true) {'),
  breaks('bonds that only connect pull too', 'B', SHADER, 'usesEngineSprings(model.centerBased) ? maxBonds : 0', 'maxBonds'),
];

async function run(M, only) {
  const failed = [];
  let passed = 0;
  for (const [name, section] of Object.entries(sections)) if (!only || only === name) await section(M, (label, bad) => { if (bad) failed.push(`${label}: ${bad}`); else passed++; });
  return { failed, passed };
}
try {
  installGpu();
  let bad = 0;
  if (!ONLY) {
    const { failed, passed } = await run(await load(), SECTION);
    for (const f of failed) console.log(`  ✗ ${f}`);
    console.log(`${passed} passed, ${failed.length} failed`);
    bad = failed.length;
  }
  for (const c of CONTROLS) {
    if (SECTION || (ONLY && !c.what.includes(ONLY))) continue;
    const { failed } = await run(await load(c.edits), c.hits);
    console.log(`  ${failed.length ? '✓' : '✗ NOT CAUGHT:'} control: ${c.what}${failed.length ? ` (${failed.length})` : ''}`);
    if (!failed.length) bad++;
  }
  console.log(bad ? 'AGENT STEP FAILED' : 'AGENT STEP ✓');
  process.exitCode = bad ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
process.exit();
