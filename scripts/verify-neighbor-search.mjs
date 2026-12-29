// AN AGENT FINDS EVERY NEIGHBOR, FOR ANY RADIUS, ON EVERY ENGINE.
//
// WHY THIS EXISTS: a search looked into the 3x3 bins around its agent, so with a radius larger than
// a bin it lost neighbors without a word. Now the walk covers the radius, however large the bins
// are. The bins only decide how fast it is, and that is what is held here: the REAL simulation
// worker runs on JavaScript, WebAssembly and WebGPU (gpu-on-cpu.mjs, its numbers as rough as on a
// card), every agent with a radius of its own, against a plain loop over all agents.
//
//   search -- Get Nearby Agents, Get Agents In View, Sense Hemifield, Neighbor Density and Neighbor
//             Census: who is found, once each, for radii from nothing to infinite; torus and bounded,
//             2D and 3D, 3 and 4 bins, no bins, bins made larger by the reserve, agents on the
//             border of a bin and outside the world.
//   moves  -- a rule that moves agents and looks around: everybody is found where they are now,
//             also after a move to nowhere (not a number). JavaScript and WebAssembly; on WebGPU all
//             agents take their turn at once.
//   born   -- an agent made in this generation is found from the next one on, with bins and without.
//   colors -- a color that looks around shows the places after the last move, also when a whole
//             batch stays on the card.
//   trace  -- Rule Trace foretells what the rule will find.
//   forces -- with agents outside a torus: the forces of all pairs, and nobody pushes who is not
//             pushed back; the same for hard collision and new bonds.
//   sizes  -- bins from the rules (`searchBins: 'auto'`): any size finds the same agents, a radius larger
//             than the world still leaves three bins on a side, and only the start of a run takes a new size
//             (Reset, a loaded state), not an edited rule. A number in the file stays.
//   Z      -- NEGATIVE CONTROLS, always run: over a source changed in memory the section named must
//             fail, on the engine named.
//
// Run from the repo root:  node scripts/verify-neighbor-search.mjs [--section <name>] [--control <text>] [--no-controls]
//   --write <file>  only writes five of these models for neighbor-search-gpu-page.mjs (a real card).
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { installGpu } from './gpu-on-cpu.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'neighbor-search-'));
const option = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const SECTION = option('--section'), ONLY = option('--control');
const SRC = './src/', VPL = `${SRC}modeler/vpl/compiler/`;
const ENTRY = `import '${SRC}simulator/engine/sim.worker.ts';
export { compileAgentGraph } from '${VPL}compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from '${VPL}agentWasm/compile.ts';
export { compileAgentGraphWebGPUForModel } from '${VPL}agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from '${VPL}agentWebgpu/forcePass.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { resolveAgentFieldGates } from '${SRC}model/agentFieldGating.ts';
export { traceCodesFromCompile } from '${SRC}simulator/engine/traceProtocol.ts';
export { searchReach } from '${SRC}model/searchRadii.ts';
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
  const get = attributeId => [node('getCellAttribute', { attributeId }), 'value'], me = () => [node('getSelfHandle'), 'handle'];
  return { nodes, edges, node, run, when, get, me };
}
const HEADING = [1, 0.377, 0.21], HALF = 60;
/** What a search finds: how many, and the sum of their weights `w`, which are all different. */
// (`dense` and not `density`, which is a number the engine itself keeps for an agent)
const FOUND = ['near', 'nearW', 'view', 'viewW', 'left', 'leftW', 'right', 'rightW', 'dense', 'census'], SIDES = ['left', 'leftW', 'right', 'rightW'];
/** Hangs all searches on the flow, or those named, with the agent's own radius `r`. */
function lookAround(g, at, only = FOUND) {
  const keep = (id, from) => { if (only.includes(id)) g.run(at, 'setAttribute', { attributeId: id }, { value: from }); };
  const list = (id, from) => {
    keep(id, [g.node('arrayLength', {}, { array: from }), 'length']);
    if (only.includes(`${id}W`)) keep(`${id}W`, [g.node('aggregate', { operation: 'sum' }, { values: [g.node('getAgentsAttribute', { attributeId: 'w' }, { agents: from }), 'values'] }), 'result']);
  };
  const eyes = { radius: g.get('r'), headingX: HEADING[0], headingY: HEADING[1], headingZ: HEADING[2] };
  if (only.includes('near')) list('near', [g.node('getNearbyAgents', {}, { radius: g.get('r') }), 'agents']);
  if (only.includes('view')) list('view', [g.node('getAgentsInView', { halfAngle: String(HALF), headingSource: 'wired' }, eyes), 'agents']);
  if (only.includes('left')) { const s = g.node('senseHemifield', { halfAngle: '90', headingSource: 'wired' }, eyes); list('left', [s, 'leftAgents']); list('right', [s, 'rightAgents']); }
  if (only.includes('dense')) keep('dense', [g.node('neighbourDensity', {}, { radius: g.get('r') }), 'value']);
  if (only.includes('census')) keep('census', [g.node('neighbourCensus', { attributeId: 'on', source: 'nearby' }, { radius: g.get('r') }), 'total']);
}
const CAPS = { motion: 'static', body: true, collision: 'off', bonds: 'off', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: true, populationDeath: false };
const NUMBERS = ['r', 'tx', 'ty', 'tz'];
/** `rule(g, at)` draws the Behavior Step, `color(g, at)` an output mapping named `c`. */
function modelOf({ rule, color, W, H, D = 1, torus = true, bins = 5, caps = {}, set = {} }) {
  const g = graph();
  rule(g, [g.node('behaviourStep'), 'do']);
  if (color) color(g, [g.node('agentOutputMapping', { mappingId: 'c' }), 'do']);
  const attribute = (id, type) => ({ id, name: id, type, defaultValue: '0', isModelAttribute: false });
  return {
    schemaVersion: 2,
    properties: { name: 'who is near', topology: '2d-grid', boundaryTreatment: torus ? 'torus' : 'constant', updateMode: 'synchronous', asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: D, dimension: D > 1 ? '3d' : '2d', tags: [] },
    topologyMode: { gridCells: false, agents: true },
    centerBased: { enabled: true, maxAgents: 420, maxBonds: 0, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: bins, drag: 1, timeStep: 1, momentum: 0, maxSpeed: 0, agentUpdateMode: 'async', growthRate: 0, ...set, agentCapabilities: { ...CAPS, ...caps } },
    attributes: [], bondAttributes: [], neighborhoods: [], mappings: [], indicators: [], variables: [], agentVariables: [], sprites: [],
    agentAttributes: [...NUMBERS.map(id => attribute(id, 'float')), attribute('on', 'bool'), ...['w', 'other', ...FOUND].map(id => attribute(id, 'integer'))],
    agentMappings: color ? [{ id: 'c', name: 'c', description: '', isAttributeToColor: true }] : [],
    graphNodes: [], graphEdges: [], agentGraphNodes: g.nodes, agentGraphEdges: g.edges, overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}

// --- running it ----------------------------------------------------------------
const device = installGpu({ rough: true });
const pause = ms => new Promise(done => setTimeout(done, ms));
/** The rule in JavaScript for the other engines: the worker falls back to it without a word (a WebAssembly module
 *  takes a moment to arrive, and until then the worker already says `wasm`), so here it says one. */
const NEVER = code => code.replace('{', "{ throw new Error('JavaScript ran instead');");
/** What the app sends to start a model, or to go on with an edited one. `js`: what was compiled for JavaScript. */
function compiled(M, model, spec, engine) {
  const js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const wasm = engine === 'wasm' && M.compileAgentGraphWasmForModel(model), gpu = engine === 'webgpu' && M.compileAgentGraphWebGPUForModel(model);
  const wrong = js.error ?? (wasm || gpu || {}).error;
  if (wrong) throw new Error(wrong);
  const extras = M.buildAgentLayoutExtras(model), p = model.properties;
  return { js, message: {
    width: p.gridWidth, height: p.gridHeight, depth: p.gridDepth, attributes: [], agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme,
    stepCode: '', inputColorCodes: [], outputMappingCodes: [], stopMessages: [], activeViewer: '', interactionTables: [], indicators: [], useWasm: false, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false, agents: true, gridCells: false,
    centerBased: model.centerBased, agentSearchReach: M.searchReach(model), agentBehaviourCode: engine === 'js' ? js.behaviourCode : NEVER(js.behaviourCode), agentOutputMappingCodes: js.outputMappingCodes, agentColorViewer: spec.color ? 'c' : '', agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: js.dividePartitions,
    agentUsesDensity: false, agentTarget: engine,
    ...(wasm && { agentWasmBytes: wasm.bytes, agentWasmViewerGuardIds: wasm.viewerGuardIds, agentLayoutExtras: { ...extras, scratchBytes: wasm.layout.scratchBytes }, agentWasmLayoutSig: { maxHashBins: wasm.layout.maxHashBins, totalBytes: wasm.layout.totalBytes, scratchBytes: wasm.layout.scratchBytes } }),
    ...(gpu && {
      agentWebgpuBehaviourShader: gpu.shaderCode, agentWebgpuForceShader: M.emitAgentForcePassWGSL(gpu.layout, gpu.usesForceScatter), agentWebgpuMaxAgents: gpu.layout.maxAgents, agentWebgpuMaxHashBins: gpu.layout.maxHashBins, agentWebgpuLayout: gpu.layout,
      agentWebgpuUsesI32Write: gpu.usesI32Write, agentWebgpuUsage: gpu, agentWebgpuOmShaders: gpu.omShaders ?? [], agentResidencyClean: !gpu.usesStructural && !gpu.usesRadiusWrite,
    }),
  } };
}
/** The worker with this model and these agents (`x`, `y`, `z` and attributes). `engine`: js, wasm or webgpu. */
async function start(M, spec, engine, agents) {
  const { said, worker } = M, model = M.migrateForHarness(modelOf(spec)), torus = model.properties.boundaryTreatment === 'torus', bonds = spec.set?.maxBonds > 0;
  const tell = data => worker.onmessage({ data }), heard = type => said.findLast(m => m.type === type), { js, message } = compiled(M, model, spec, engine);
  said.length = 0;
  tell({ type: 'init', ...message });
  const ready = async (first = false) => {
    for (let t = 0; ; t++) {
      tell({ type: 'getDiagnostics' });
      const runs = heard('diagnostics').engine;
      if (runs.agents === engine && (engine !== 'wasm' || runs.agentEngineActive === 'wasm') && (engine !== 'webgpu' || (first ? heard('agentRuntimeReady') : runs.agentEngineActive === 'webgpu'))) return;
      if (t > 300) throw new Error(`the worker runs ${JSON.stringify(heard('diagnostics').engine)}: ${said.map(m => m.message ?? '').join(' ')}`);
      await pause(5);
    }
  };
  await ready(true);
  const seed = () => {
    tell({ type: 'seedAgents', agents: agents.map(({ x, y, z = 0, radius = 0.5 }) => ({ x, y, z, radius })), activeViewer: '' });
    const names = Object.keys(agents[0]).filter(k => !['x', 'y', 'z', 'radius'].includes(k));
    if (names.length > 0) agents.forEach((a, i) => tell({ type: 'paintAgents', ids: [i], sets: names.map(attrId => ({ attrId, value: a[attrId] })), torus, activeViewer: '' }));
  };
  seed();
  const it = {
    M, js, model, tell, heard, engine, seed, ready,
    /** Go on with an edited rule. */
    async edit(changed) { said.length = 0; tell({ type: 'recompile', ...compiled(M, M.migrateForHarness(modelOf(changed)), changed, engine).message }); await ready(); },
    /** The size of the bins of the last generation; 0 when there were none. */
    bins() { tell({ type: 'getDiagnostics' }); const at = heard('diagnostics').spatialIndex; return at.built ? at.binEdge : 0; },
    async step(count = 1) {
      said.length = 0;
      tell({ type: 'step', count, activeViewer: '', reqId: 1 });
      for (let t = 0; !heard('stepped'); t++) { if (t > 2000) throw new Error(`no answer: ${said.map(m => m.message ?? m.type)}`); await pause(2); }
      const error = said.find(m => m.type === 'error' || /falling back/.test(m.message ?? ''));
      if (error) throw new Error(error.message);
    },
    /** Every agent: its place, its attributes, its color, its bonds. */
    async state() {
      said.length = 0;
      tell({ type: 'getState' });
      for (let t = 0; !heard('state'); t++) { if (t > 300) throw new Error('no state'); await pause(2); }
      const s = heard('state').agents, list = (b, T = Float64Array) => (b ? new T(b) : null), x = list(s.x), y = list(s.y), z = list(s.z), red = new Uint8Array(s.colors), bonds = list(s.bondCount, Int32Array);
      const numbers = Object.fromEntries(model.agentAttributes.map(a => [a.id, a.type === 'float' ? new Float64Array(s.attrs[a.id].buffer) : a.type === 'integer' ? new Int32Array(s.attrs[a.id].buffer) : null]));
      return Array.from(x, (_, i) => ({ x: x[i], y: y[i], z: z?.[i] ?? 0, red: red[i * 4], bonds: bonds?.[i] ?? 0, ...Object.fromEntries(Object.entries(numbers).filter(e => e[1]).map(([id, v]) => [id, v[i]])) }));
    },
  };
  return it;
}

// --- a plain loop over all agents ------------------------------------------------
/** Who is in reach of agent `i`. `F` rounds every step as the engine does. */
function around(all, i, r, { W, H, D = 1, torus = true }, F) {
  const size = D > 1 ? [W, H, D] : [W, H], axes = D > 1 ? ['x', 'y', 'z'] : ['x', 'y'], out = Object.fromEntries(FOUND.map(f => [f, 0]));
  const long = Math.hypot(...HEADING.slice(0, axes.length)), reach = F(F(r) * F(r));
  all.forEach((other, j) => {
    if (j === i || other.missing) return;
    const off = axes.map((a, k) => { let d = F(F(other[a]) - F(all[i][a])); if (torus) { if (d > size[k] / 2) d = F(d - size[k]); else if (d < -size[k] / 2) d = F(d + size[k]); } return d; });
    const far2 = off.reduce((s, d) => F(s + F(d * d)), 0);
    if (!(far2 <= reach)) return;
    const along = off.reduce((s, d, k) => s + d * HEADING[k], 0) / long, add = id => { out[id]++; out[`${id}W`] += other.w; };
    add('near');
    if (along >= Math.cos(HALF * Math.PI / 180) * Math.sqrt(far2)) add('view');
    if (along >= 0) add(HEADING[0] * off[1] - HEADING[1] * off[0] >= 0 ? 'left' : 'right');
  });
  return { ...out, dense: out.near, census: out.near };
}
/** The first agent that found something else. */
function differs(got, wants, only = FOUND) {
  const bad = wants.flatMap((want, i) => only.filter(f => got[i][f] !== want[f]).map(f => `agent ${i}: ${f} = ${got[i][f]}, want ${want[f]}`));
  return bad.length === 0 ? '' : `${bad.length} wrong, ${bad[0]}`;
}
const roundOf = engine => (engine === 'webgpu' ? Math.fround : x => x);
const chance = seed => { let s = seed; return (low = 0, high = 1) => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return low + (s >>> 0) / 2 ** 32 * (high - low); }; };
/** Agents at these places, each with a weight of its own and one of the radii in turn. */
const crowd = (places, radii) => places.map(([x, y, z = 0], i) => ({ x, y, z, w: 1 + i * 97 % 40009, r: radii[i % radii.length] }));

// --- search ----------------------------------------------------------------------
/** Pairs in rows of their own: one agent on the first number of a bin, the other so far away that the
 *  distance test just takes it, while "place plus radius", rounded, is still in the bin before. */
function onBorders(F) {
  const at = chance(11), W = 100, H = 130, s = W / 14, agents = [];
  const next = F === Math.fround ? x => x * (1 + 2 ** -23) : x => x * (1 + 2 ** -52);
  for (let row = 1; agents.length < 60;) {
    const k = 3 + Math.floor(at(0, 9)), x = F(at(1, k * s - s));
    let border = F(k * s * (1 - 2 ** -20)); for (border = F(k * s - 8 * (next(k * s) - k * s)); Math.floor(F(border / F(s))) < k;) border = F(next(border));
    const r = F(border - x);
    if (Math.floor(F(F(x + r) / F(s))) >= k) continue;
    agents.push({ x, y: row, z: 0, r, w: agents.length + 1 }, { x: border, y: row, z: 0, r: 0.5, w: agents.length + 2 });
    row += 2;
  }
  return { W, H, bins: 7, agents: () => agents };
}
const fill = (n, seed, ...ranges) => { const at = chance(seed); return Array.from({ length: n }, () => ranges.map(([low, high]) => at(low, high))); };
const RADII = [3, 5, 7.5, 12, 22.5, 29, 40, 1e6, -7, 0, Infinity, NaN];
const WORLDS = {
  'a torus, some agents outside it': { W: 60, H: 45, agents: () => crowd([...fill(250, 3, [0, 60], [0, 45]), ...fill(40, 4, [-9, 0], [40, 54])], RADII) },
  'a bounded world, the crowd in a corner and beyond it': { W: 60, H: 45, torus: false, agents: () => crowd(fill(260, 5, [25, 70], [-8, 30]), RADII) },
  'a 3D torus, 6 x 4 x 3 bins': { W: 30, H: 24, D: 18, agents: () => crowd([...fill(280, 6, [0, 30], [0, 24], [0, 18]), ...fill(20, 7, [28, 34], [-3, 2], [16, 21])], [3, 5, 6, 9, 13, 100]) },
  'a bounded 3D world': { W: 30, H: 24, D: 18, torus: false, bins: 4, agents: () => crowd(fill(280, 8, [0, 30], [0, 24], [0, 18]), [3, 4, 6, 9, 13, 100]) },
  'whole numbers, where bins and radii meet': { W: 32, H: 32, bins: 2, agents: () => crowd([...Array.from({ length: 256 }, (_, i) => [i % 16 * 2, (i >> 4) * 2]), [32, 6], [32, 20], [14, 32]], [2, 4, 6, 16, 1.5]) },
  'on the border of a bin': { js: onBorders(x => x), wasm: onBorders(x => x), webgpu: onBorders(Math.fround) },
  'bins made larger by the reserve': { W: 3000, H: 3000, agents: () => crowd(fill(400, 9, [0, 3000], [0, 3000]), [30, 100, 250, 600]) },
  'too small for bins': { W: 12, H: 12, agents: () => crowd(fill(120, 10, [0, 12], [0, 12]), [2, 5, 6, 8]) },
};
const sections = {
  async search(M, report, engines) {
    for (const [what, world] of Object.entries(WORLDS)) for (const engine of engines) {
      const w = world[engine] ?? world, agents = w.agents(), F = roundOf(engine);
      const wants = agents.map((a, i) => around(agents, i, a.r, w, F)), bad = [];
      // A shader has room for six lists of agents. With synchronous agents the CPU makes the bins, without them the card does.
      for (const only of engine === 'webgpu' ? [FOUND.filter(f => !SIDES.includes(f)), SIDES] : [FOUND]) for (const agentUpdateMode of engine === 'webgpu' ? ['sync', 'async'] : ['async']) {
        const it = await start(M, { ...w, set: { agentUpdateMode }, rule: (g, at) => lookAround(g, at, only) }, engine, agents);
        await it.step();
        const wrong = differs(await it.state(), wants, only);
        bad.push(wrong && `${agentUpdateMode}, ${wrong}`);
      }
      report(`search: ${what}, ${engine}`, bad.find(b => b) ?? (wants.some(x => x.near > 0) ? '' : 'the test itself: nobody is near anybody'));
    }
  },

  async moves(M, report, engines) {
    const cases = {
      '2D torus': { W: 60, H: 45 }, '2D bounded': { W: 60, H: 45, torus: false }, '3D torus': { W: 30, H: 24, D: 18 },
      'a move to nowhere': { W: 60, H: 45, odd: { tx: NaN } }, 'an endless move': { W: 60, H: 45, torus: false, odd: { ty: Infinity } },
      'only Neighbor Density looks around': { W: 60, H: 45, only: ['dense'] },
    };
    for (const [what, { odd, only = FOUND, ...w }] of Object.entries(cases)) for (const engine of engines) {
      if (engine === 'webgpu') continue;
      const at = chance(21), D = w.D ?? 1, place = () => [at(0, w.W), at(0, w.H), D > 1 ? at(0, D) : 0], agents = crowd(Array.from({ length: 200 }, place), [2, 5, 9]);
      // One in two moves itself, the others move somebody else, some already seen and some not.
      agents.forEach((a, i) => {
        // After the odd one all is calm, so that only what is remembered from before finds the far ones.
        const calm = odd && i > 60, [x, y, z] = calm ? [a.x + 0.1, a.y, a.z] : i % 3 ? [a.x + at(-3, 3), a.y + at(-3, 3), a.z + at(-1, 1)] : place();
        Object.assign(a, { other: calm || i % 2 ? i : (i * 7 + 3) % 200, tx: x, ty: y, tz: D > 1 ? z : 0 });
      });
      if (odd) { const a = agents[60], b = agents[a.other]; Object.assign(a, { tx: b.x, ty: b.y }, odd); }
      const rule = (g, flow) => { g.run(flow, 'setAgentPosition', {}, { agentId: g.get('other'), x: g.get('tx'), y: g.get('ty'), z: g.get('tz') }); lookAround(g, flow, only); };
      const it = await start(M, { ...w, rule }, engine, agents), now = agents.map(a => ({ ...a }));
      const wants = agents.map((a, i) => { Object.assign(now[a.other], { x: a.tx, y: a.ty, z: a.tz }); return around(now, i, a.r, w, x => x); });
      await it.step();
      report(`moves: ${what}, ${engine}`, differs(await it.state(), wants, only));
    }
  },

  async sizes(M, report, engines) {
    // Every agent looks with a radius of its own, which nobody can know before; one search has a number, `far`.
    const flat = { W: 60, H: 45 }, deep = { W: 30, H: 24, D: 18 };
    const places = { [60]: crowd(fill(250, 91, [0, 60], [0, 45]), [3, 7, 20]), [30]: crowd(fill(250, 92, [0, 30], [0, 24], [0, 18]), [3, 7, 20]) };
    const spec = (w, far, set = { searchBins: 'auto' }) => ({ ...w, set: { agentUpdateMode: 'async', ...set }, rule: (g, at) => { lookAround(g, at, ['near', 'nearW', 'view', 'viewW']); g.run(at, 'setAttribute', { attributeId: 'dense' }, { value: [g.node('neighbourDensity', {}, { radius: far }), 'value'] }); } });
    const wrong = async (it, w, far) => {
      const agents = places[w.W], F = roundOf(it.engine);
      return differs(await it.state(), agents.map((a, i) => ({ ...around(agents, i, a.r, w, F), dense: around(agents, i, far, w, F).near })), ['near', 'nearW', 'view', 'viewW', 'dense']);
    };
    const size = (it, want) => (Math.abs(it.bins() - want) < 1e-6 ? '' : `bins of ${it.bins()}, want ${want}`);
    for (const engine of engines) {
      // The bins fill the torus: 45 / 40 would leave one of them.
      for (const [what, w, far, want] of [['2D, small', flat, 2, 2], ['2D', flat, 12, 12], ['2D, farther than the world', flat, 200, 15], ['3D', deep, 5, 5], ['3D, farther than the world', deep, 90, 6]]) {
        const it = await start(M, spec(w, far), engine, places[w.W]);
        await it.step();
        report(`sizes: ${what}, ${engine}`, size(it, want) || await wrong(it, w, far));
      }
      const it = await start(M, spec(flat, 6), engine, places[60]), bad = [];
      const check = async (when, far, want) => { await it.step(); const b = size(it, want) || await wrong(it, flat, far); if (b) bad.push(`${when}: ${b}`); };
      await check('at the start', 6, 6);
      await it.edit(spec(flat, 12));
      await check('after an edit', 12, 6);
      it.tell({ type: 'reset', activeViewer: '' }); await it.ready(); it.seed();
      await check('after Reset', 12, 12);
      await it.edit(spec(flat, 3));
      await check('after another edit', 3, 12);
      M.said.length = 0; it.tell({ type: 'getState' }); await pause(5);
      const { agents, ...cells } = it.heard('state');
      it.tell({ ...cells, type: 'loadState', attributes: cells.attributes ?? {}, agents, activeViewer: '' }); await it.ready(); await pause(20);
      await check('after a loaded state', 3, 3);
      report(`sizes: only the start of a run takes a new one, ${engine}`, bad.join('; '));

      const old = await start(M, spec(flat, 12, {}), engine, places[60]);
      await old.step();
      report(`sizes: the number of an old file stays, ${engine}`, size(old, 5) || await wrong(old, flat, 12));
    }
  },

  async born(M, report, engines) {
    for (const [what, w] of Object.entries({ 'with bins': { W: 60, H: 45 }, 'without bins': { W: 12, H: 12 }, 'with bins, 3D': { W: 30, H: 24, D: 18 } })) for (const engine of engines) {
      const agents = crowd(fill(60, 31, [1, w.W - 1], [1, w.H - 1], [1, (w.D ?? 3) - 1]), [4]);
      const rule = (g, at) => {
        const self = g.node('getSelfPosition'), then = g.when(at, [g.node('getGeneration'), 'value'], '==', 0), [first] = then;
        const made = g.run(then, 'createAgent', {}, { x: [self, 'x'], y: [self, 'y'], ...(w.D && { z: [self, 'z'] }), radius: 0.5 });
        g.run(then, 'addAgentToWorld', {}, { handle: [made, 'handle'] });
        const list = [g.node('getNearbyAgents', {}, { radius: 4 }), 'agents'], count = [g.node('arrayLength', {}, { array: list }), 'length'];
        g.run(then, 'setAttribute', { attributeId: 'near' }, { value: count });
        g.run([first, 'else'], 'setAttribute', { attributeId: 'dense' }, { value: count });
      };
      const it = await start(M, { ...w, rule }, engine, agents), F = roundOf(engine);
      await it.step();
      const first = await it.state();
      report(`born: ${what}, not found in the generation they are made, ${engine}`, first.length !== 120 ? `${first.length} agents` : differs(first.slice(0, 60), agents.map((_, i) => around(agents, i, 4, w, F)), ['near']));
      await it.step();
      const after = await it.state();
      report(`born: ${what}, found from the next one on, ${engine}`, differs(after, after.map((_, i) => around(first, i, 4, w, F)), ['dense']));
    }
  },

  async colors(M, report, engines) {
    const drift = (g, at) => g.run(at, 'setVelocity', {}, { vx: g.get('tx'), vy: g.get('ty') });
    const color = (g, at) => g.run(at, 'setCellLooks', { mappingId: 'c' }, { r: [g.node('arrayLength', {}, { array: [g.node('getNearbyAgents', {}, { radius: 6 }), 'agents'] }), 'length'], g: 0, b: 0 });
    const agents = crowd(fill(250, 41, [0, 60], [0, 45]), [6]).map((a, i) => ({ ...a, tx: (i * 37 % 9) - 4, ty: (i * 53 % 7) - 3 })), w = { W: 60, H: 45, caps: { motion: 'velocity' } };
    for (const engine of engines) for (const agentUpdateMode of ['sync', 'async']) {
      const it = await start(M, { ...w, rule: drift, color, set: { agentUpdateMode } }, engine, agents);
      const scans = device.passes.hashScan ?? 0;
      await it.step(3);
      // An asynchronous model without bonds stays on the card for the whole batch, and is colored there.
      const stays = engine === 'webgpu' && agentUpdateMode === 'async', card = stays ? new Uint8Array(device.named.agentColors.memory.slice(0)) : null;
      const now = await it.state(), wants = now.map((_, i) => ({ red: around(now, i, 6, w, roundOf(engine)).near }));
      report(`colors: agents that moved, ${agentUpdateMode}, ${engine}`, differs(now, wants, ['red']));
      if (stays) report('colors: made on the card at the end of a batch, webgpu', Object.values(device.passes).length > 0 && scans === 0 && !device.named['agent-hash-counts'] ? 'the test itself: the batch did not stay on the card' : differs(now.map((_, i) => ({ red: card[i * 4] })), wants, ['red']));
    }
  },

  async trace(M, report, engines) {
    const w = { W: 60, H: 45, set: { agentUpdateMode: 'sync' } }, agents = crowd(fill(250, 51, [0, 60], [0, 45]), [6, 14]).map((a, i) => ({ ...a, tx: (i * 37 % 9) - 4, ty: (i * 53 % 7) - 3 }));
    for (const engine of engines) {
      const rule = (g, at) => { g.run(at, 'setVelocity', {}, { vx: g.get('tx'), vy: g.get('ty') }); lookAround(g, at, ['near']); };
      const it = await start(M, { ...w, rule, caps: { motion: 'velocity' } }, engine, agents), bad = [];
      const codes = M.traceCodesFromCompile(null, M.compileAgentGraph(it.model.agentGraphNodes, it.model.agentGraphEdges, it.model, 0, { trace: true }));
      await it.step(2);
      for (const id of [0, 17, 101, 203]) {
        M.said.length = 0;
        it.tell({ type: 'setTrace', target: { kind: 'agent', id }, codes, breakpoints: [], states: [], everyGen: false });
        for (let t = 0; t < 200 && !it.heard('trace'); t++) await pause(2);
        const said = it.heard('trace'), foretold = said?.writes.find(x => /near/.test(x.param) && x.index === id)?.value;
        await it.step();
        const found = (await it.state())[id].near;
        if (said?.approximate !== false) bad.push(`agent ${id}: approximate because of ${said?.approximateReason}`);
        if (foretold !== found) bad.push(`agent ${id}: ${foretold} foretold, ${found} found`);
      }
      report(`trace: the neighbors foretold are those found, ${engine}`, bad.join('; '));
    }
  },

  async forces(M, report, engines) {
    const soft = { motion: 'force', collision: 'soft' }, nothing = (g, at) => g.run(at, 'setAttribute', { attributeId: 'near' }, { value: 1 });
    for (const [what, w, ranges] of [['2D', { W: 40, H: 30 }, [[-6, 46], [-5, 35]]], ['3D', { W: 20, H: 18, D: 16 }, [[-3, 23], [-3, 21], [-2, 18]]]]) {
      const agents = fill(what === '2D' ? 260 : 380, 61, ...ranges).map(([x, y, z = 0]) => ({ x, y, z, radius: 1 })), size = [w.W, w.H, w.D ?? 1];
      const home = agents.map(a => ({ ...a, x: a.x - Math.floor(a.x / w.W) * w.W, y: a.y - Math.floor(a.y / w.H) * w.H, z: what === '3D' ? a.z - Math.floor(a.z / w.D) * w.D : 0 }));
      const short = (d, k) => d - Math.round(d / size[k]) * size[k], shift = (now, was) => now.map((p, i) => ['x', 'y', 'z'].map((a, k) => short(p[a] - was[i][a], k)));
      const farthest = (a, b) => Math.max(...a.map((p, i) => Math.hypot(...p.map((v, k) => v - b[i][k]))));
      const run = async (engine, crowded, set, caps = soft) => { const it = await start(M, { ...w, rule: nothing, caps, set: { repulsionStiffness: 1, adhesionStiffness: 0.3, interactionRange: 1.4, drag: 4, ...set } , bins: set.bins ?? 3 }, engine, crowded); await it.step(); return it.state(); };
      for (const engine of engines) for (const agentUpdateMode of engine === 'webgpu' ? ['sync', 'async'] : ['async']) {
        const how = `${what}, ${engine}${agentUpdateMode === 'async' && engine === 'webgpu' ? ', whole batches on the card' : ''}`, near = engine === 'webgpu' ? 2e-4 : 1e-9;
        const pushed = shift(await run(engine, agents, { agentUpdateMode }), agents), pairs = shift(await run(engine, agents, { agentUpdateMode, bins: 100 }), agents);
        const sum = [0, 1, 2].map(k => pushed.reduce((s, p) => s + p[k], 0)), most = Math.max(...pushed.map(p => Math.hypot(...p)));
        report(`forces: those of all pairs, ${how}`, most < 0.01 ? 'the test itself: nobody is pushed' : farthest(pushed, pairs) > near ? `off by ${farthest(pushed, pairs)}` : '');
        report(`forces: every push is pushed back, ${how}`, Math.hypot(...sum) > near * agents.length ? `${sum} are left over` : '');
      }
      // On the CPU for every engine: the same as when all of them had been put inside before.
      if (!engines.includes('js')) continue;
      const hard = [await run('js', agents, { positionalIterations: 3 }, { motion: 'force', collision: 'positional' }), await run('js', home, { positionalIterations: 3 }, { motion: 'force', collision: 'positional' })];
      report(`forces: hard collision, ${what}`, farthest(shift(hard[0], agents), shift(hard[1], home)) > 1e-9 ? `off by ${farthest(shift(hard[0], agents), shift(hard[1], home))}` : '');
      const bonded = async crowded => (await run('js', crowded, { maxBonds: 12, formDistance: 0.8, breakDistance: 1.5, autoBond: true, useBondingPhysics: true }, { motion: 'force', bonds: 'springs', autoBond: true })).map(a => a.bonds);
      const [there, here] = [await bonded(agents), await bonded(home)];
      report(`forces: new bonds, ${what}`, here.every(b => b === 0) ? 'the test itself: no bonds' : there.join() === here.join() ? '' : `${there.reduce((a, b) => a + b, 0)} bond ends, want ${here.reduce((a, b) => a + b, 0)}`);
    }
  },

  async after(M, report, engines) {
    const DT = 0.1, soft = { motion: 'force', collision: 'soft' };
    const move = (g, f, deep) => { const at = g.node('getSelfPosition'), plus = (a, b) => [g.node('arithmeticOperator', { operation: '+' }, { x: [at, a], y: g.get(b) }), 'result']; g.run(f, 'setAgentPosition', {}, { agentId: g.me(), x: plus('x', 'tx'), y: plus('y', 'ty'), z: deep ? plus('z', 'tz') : 0 }); };
    const grow = (g, f) => g.run(f, 'setAgentRadius', {}, { agentId: g.me(), radius: g.get('r') });
    const make = (g, f) => { const at = g.node('getSelfPosition'), id = [g.run(f, 'createAgent', {}, { x: [at, 'x'], y: [at, 'y'], radius: 1 }), 'handle']; g.run(f, 'addAgentToWorld', {}, { handle: id }); };
    const flat = { W: 60, H: 45 }, deep = { W: 26, H: 24, D: 20 }, bonds = { bonds: 'physics' };
    const cases = {
      '2D torus': { ...flat }, '2D bounded': { ...flat, torus: false }, '3D torus': { ...deep }, '3D bounded': { ...deep, torus: false },
      '2D torus, three generations': { ...flat, gens: 3 }, '3D bounded, three generations': { ...deep, torus: false, gens: 3 },
      // Bonds, a radius, new agents and the global charge keep the card from running whole batches.
      '2D torus, with bonds': { ...flat, caps: bonds, set: { maxBonds: 2 } }, '3D bounded, with bonds, three generations': { ...deep, torus: false, gens: 3, caps: bonds, set: { maxBonds: 2 } },
      'charge up to a distance': { ...flat, caps: { collision: 'off', charge: 'on' }, set: { chargeRange: 'cutoff', chargeMaxDist: 7 } },
      'radii that the rule enlarges, 2D': { ...flat, bins: 1, rules: [grow] }, 'radii that the rule enlarges, 3D bounded': { ...deep, torus: false, bins: 1, rules: [grow] },
      // The forces run three times in a generation, each time on where the agents are then.
      'three rounds of forces': { ...flat, rules: [], bins: 5, gens: 2, rounds: 3 }, 'three rounds of forces, 3D bounded, after a move': { ...deep, torus: false, bins: 5, gens: 2, rounds: 3 },
      'new agents, who are not felt yet': { ...flat, rules: [move, make], count: 200 }, 'how many are near, for the next generation': { ...flat, gens: 2, caps: { collision: 'off' }, crowded: true },
    };
    for (const [what, { gens = 1, caps, set, rules = [move], count = 400, crowded, rounds = 1, ...w }] of Object.entries(cases)) for (const engine of engines) {
      const D = w.D ?? 1, size = [w.W, w.H, D], axes = D > 1 ? ['x', 'y', 'z'] : ['x', 'y'], torus = w.torus !== false, at = chance(83), grows = rules.includes(grow), moves = rules.includes(move);
      const agents = Array.from({ length: count }, (_, i) => ({ x: at(0, w.W), y: at(0, w.H), z: D > 1 ? at(0, D) : 0, radius: grows ? 0.5 : 1, r: 0.5 + i % 4 * 0.6, tx: moves ? at(-4, 4) : 0, ty: moves ? at(-4, 4) : 0, tz: moves && D > 1 ? at(-4, 4) : 0 }));
      const short = (d, k) => (torus ? d - Math.round(d / size[k]) * size[k] : d), k = -3, charged = caps?.charge === 'on', far = set?.chargeMaxDist ?? Infinity;
      // The same by hand: move, add up the forces of all pairs, take the step.
      let now = agents.map(a => axes.map(x => a[x])), near = agents.map(() => 0), pushed = 0;
      for (let g = 0; g < gens; g++) {
        const radius = i => (grows ? agents[i].r : agents[i].radius), seen = agents.map(() => 0);
        now = now.map((p, i) => p.map((v, a) => v + agents[i][`t${axes[a]}`]));
        for (let round = 0, old; old = now, round < rounds; round++) now = old.map((p, i) => {
          const force = axes.map(() => 0);
          old.forEach((q, j) => {
            const off = q.map((v, a) => short(v - p[a], a)), d = Math.hypot(...off), s = radius(i) + radius(j);
            if (j === i || d === 0) return;
            if (d < 1.4 * s) seen[i]++;
            const f = charged ? (d <= far ? k * (1 / (1 + d * d) - 1 / (1 + far * far)) : 0) : crowded || d >= s ? 0 : (d - s) / d;
            off.forEach((v, a) => { force[a] += f * v; });
          });
          pushed = Math.max(pushed, DT * Math.hypot(...force));
          return p.map((v, a) => { const x = v + DT * force[a]; return torus ? x : Math.min(size[a], Math.max(0, x)); });
        });
        if (g < gens - 1) near = seen;
      }
      const rule = (g, f) => { if (crowded) g.run(f, 'setAttribute', { attributeId: 'near' }, { value: [g.node('neighbourDensity'), 'value'] }); for (const r of rules) r(g, f, D > 1); };
      const it = await start(M, { ...w, bins: w.bins ?? 3, rule, caps: { ...soft, ...caps }, set: { repulsionStiffness: 1, adhesionStiffness: 0, interactionRange: 1.4, drag: 1, timeStep: DT, bondStiffness: 0, chargeStrength: k, layoutIterations: rounds, ...set } }, engine, agents);
      await it.step(gens);
      const got = await it.state(), off = now.map((p, i) => Math.hypot(...p.map((v, a) => short(got[i][axes[a]] - v, a)))), bad = off.filter(o => !(o < (engine === 'webgpu' ? 2e-3 : 1e-9))).length;
      report(`after: ${what}, ${engine}`, !crowded && pushed < 0.05 ? 'the test itself: nobody is pushed' : bad > 0 ? `${bad} of ${count} agents elsewhere, by up to ${Math.max(...off).toFixed(4)}` : crowded ? differs(got, near.map(n => ({ near: n })), ['near']) : '');
    }
    // The charge of all is an approximation, so it is compared with itself: the same agents, already where the rule puts them.
    for (const [what, w, gens] of [['2D torus', flat, 1], ['3D bounded, two generations', { ...deep, torus: false }, 2]]) for (const engine of engines) {
      const D = w.D ?? 1, at = chance(85), agents = Array.from({ length: 300 }, () => ({ x: at(0, w.W), y: at(0, w.H), z: D > 1 ? at(0, D) : 0, tx: at(-4, 4), ty: at(-4, 4), tz: D > 1 ? at(-4, 4) : 0 }));
      const go = async (rule, from, count) => { const it = await start(M, { ...w, rule, caps: { motion: 'force', charge: 'on' }, set: { chargeRange: 'global', chargeStrength: -3, timeStep: 0.1 } }, engine, from); await it.step(count); return it.state(); };
      const got = await go((g, f) => move(g, f, D > 1), agents, gens);
      let want = agents;
      for (let g = 0; g < gens; g++) want = await go((g, f) => g.run(f, 'setAttribute', { attributeId: 'near' }, { value: 1 }), want.map((p, i) => ({ x: p.x + agents[i].tx, y: p.y + agents[i].ty, z: p.z + agents[i].tz })), 1);
      const off = got.map((p, i) => Math.hypot(p.x - want[i].x, p.y - want[i].y, p.z - want[i].z)), bad = off.filter(o => !(o < (engine === 'webgpu' ? 2e-3 : 1e-9))).length;
      report(`after: charge of all, ${what}, ${engine}`, bad > 0 ? `${bad} of 300 agents elsewhere, by up to ${Math.max(...off).toFixed(4)}` : '');
    }
    // Every round of forces looks at the places of now. Alone, an agent feels no charge, so nothing but the constant
    // force moves it; and one that is brought near another in the first round pushes it in the second, and is pushed.
    for (const [dim, w] of [['2D', { W: 60, H: 45 }], ['3D', { W: 30, H: 24, D: 24 }]]) for (const engine of engines) for (const agentUpdateMode of engine === 'webgpu' ? ['sync', 'async'] : ['async']) {
      const deep = dim === '3D', y = 7, z = deep ? 7 : 0, how = `${dim}, ${engine}${engine === 'webgpu' && agentUpdateMode === 'async' ? ', whole batches on the card' : ''}`, near = engine === 'webgpu' ? 5e-5 : 1e-9;
      const go = async (fx, rounds, caps, agents) => {
        const it = await start(M, { ...w, bins: 3, caps: { motion: 'force', ...caps }, rule: (g, f) => g.run(f, 'applyForce', {}, { fx: g.get('tx'), fy: 0, fz: 0 }),
          set: { repulsionStiffness: 1, adhesionStiffness: 0, interactionRange: 1.4, drag: 1, timeStep: 0.1, chargeRange: 'global', chargeStrength: -3, layoutIterations: rounds, agentUpdateMode } }, engine, agents);
        await it.step();
        return (await it.state()).map(a => [a.x, a.y, a.z ?? 0]);
      };
      const off = (got, want) => Math.max(...got.map((p, i) => Math.hypot(...p.map((v, a) => v - want[i][a])))), told = (got, want) => (off(got, want) < near ? '' : `at ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
      // Four steps of 0.1 with a force of 2. The global charge keeps the card from running whole batches.
      if (agentUpdateMode === 'sync' || engine !== 'webgpu') report(`after: alone with the charge of all, four rounds, ${how}`, told(await go(2, 4, { charge: 'on' }, [{ x: 5, y, z, tx: 2, radius: 1 }]), [[5.8, y, z]]));
      // From 1 to 6, half a unit too near the other at 7.5; then the force and the push together.
      report(`after: a pair that comes near in the first round, ${how}`, told(await go(50, 2, { collision: 'soft' }, [{ x: 1, y, z, tx: 50, radius: 1 }, { x: 7.5, y, z, tx: 0, radius: 1 }]), [[6 + 0.1 * (50 - 0.5), y, z], [7.5 + 0.1 * 0.5, y, z]]));
    }
    // Hard collision runs on the CPU for every engine, with bins of its own.
    const w = { ...flat, bins: 1 }, at = chance(84), agents = Array.from({ length: 200 }, (_, i) => ({ x: at(0, 60), y: at(0, 45), radius: 0.5, r: 0.5 + i % 4 * 0.6 }));
    for (const engine of engines) {
      const go = async bins => { const it = await start(M, { ...w, bins, rule: grow, caps: { motion: 'force', collision: 'positional' }, set: { positionalIterations: 1, interactionRange: 1 } }, engine, agents); await it.step(); return it.state(); };
      const [bins, pairs] = [await go(1), await go(100)], off = bins.map((p, i) => Math.hypot(p.x - pairs[i].x, p.y - pairs[i].y)), bad = off.filter(o => !(o < 1e-3)).length;
      report(`after: hard collision with radii that the rule enlarges, ${engine}`, bad > 0 ? `${bad} of 200 agents elsewhere, by up to ${Math.max(...off).toFixed(4)}` : pairs.every((p, i) => Math.hypot(p.x - agents[i].x, p.y - agents[i].y) < 0.01) ? 'the test itself: nobody is pushed' : '');
    }
  },
};

// --- for a real graphics card -------------------------------------------------------
/** Rules and agents, and who must be found. An agent with somebody exactly at the end of its radius is left out:
 *  a card may round the distance itself in another way. */
function forCard(M) {
  const entry = (name, w, only, set) => {
    const agents = w.agents().map(a => ({ ...a, r: Number.isFinite(a.r) ? a.r : 5 })), wants = agents.map((a, i) => around(agents, i, a.r, w, x => x));
    const sure = agents.map((a, i) => [1 - 1e-5, 1 + 1e-5].every(k => around(agents, i, a.r * k, w, x => x).near === wants[i].near));
    return { name, only, agents, wants: wants.map((want, i) => (sure[i] ? want : null)), model: M.migrateForHarness(modelOf({ ...w, set, rule: (g, at) => lookAround(g, at, only) })) };
  };
  // Between walls all are inside: the engine puts back who is not, after the first generation.
  const walls = { W: 60, H: 45, torus: false, agents: () => crowd(fill(260, 5, [25, 60], [0, 30]), RADII) };
  const flat = WORLDS['a torus, some agents outside it'], deep = WORLDS['a 3D torus, 6 x 4 x 3 bins'], front = FOUND.filter(f => !SIDES.includes(f));
  return [
    entry('2D torus, bins made on the card', flat, front, { agentUpdateMode: 'async' }), entry('2D torus, bins made on the CPU, left and right', flat, SIDES, { agentUpdateMode: 'sync' }),
    entry('3D torus, bins made on the card, left and right', deep, SIDES, { agentUpdateMode: 'async' }), entry('3D torus, bins made on the CPU', deep, front, { agentUpdateMode: 'sync' }),
    entry('2D bounded, bins made on the card', walls, front, { agentUpdateMode: 'async' }),
  ];
}

// --- Z: the app with one fault each ------------------------------------------------
const WALK = 'compiler/agentHashWalk.ts', WASM = 'agentWasm/compile.ts', WGSL = 'agentWebgpu/hashBin.ts', BIN = 'engine/hashBin.ts', WORKER = 'sim.worker.ts', CARD = 'agentWebgpuRuntime.ts';
const breaks = (section, engine, what, file, from, to) => ({ section, engine, what, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('search', 'js', 'one bin short', WALK, '__${a}0|=0;__${a}1|=0;', '__${a}0|=0;__${a}1|=0;if(__${a}1>__${a}0)__${a}1--;'),
  breaks('search', 'wasm', 'one bin short', WASM, 'em.localGet(hiL); em.op(OP_I32_TRUNC_SAT_F64_S); em.localSet(b);', 'em.localGet(hiL); em.op(OP_I32_TRUNC_SAT_F64_S); em.i32Const(1); em.op(OP_I32_SUB); em.localSet(b);'),
  breaks('search', 'webgpu', 'one bin short', WGSL, '${last} = ${first} + ${first}_c;', '${last} = ${first} + ${first}_c - 1;'),
  breaks('search', 'js', 'a bin twice around a torus', WALK, '__c=${n}-1;}', '__c=${n};}'),
  breaks('search', 'wasm', 'a bin twice around a torus', WASM, 'em.localGet(nL); em.f64Const(1); em.op(OP_F64_SUB); em.localSet(cL);', 'em.localGet(nL); em.localSet(cL);'),
  breaks('search', 'webgpu', 'a bin twice around a torus', WGSL, 'var ${first}_c: i32 = ${m} - 1;', 'var ${first}_c: i32 = ${m};'),
  breaks('search', 'js', 'no margin for rounding', WALK, 'HASH_PAD_F64 = 2 ** -40', 'HASH_PAD_F64 = 0'),
  breaks('search', 'wasm', 'no margin for rounding', WALK, 'HASH_PAD_F64 = 2 ** -40', 'HASH_PAD_F64 = 0'),
  breaks('search', 'webgpu', 'no margin for rounding', WALK, 'HASH_PAD_F32 = 2 ** -18', 'HASH_PAD_F32 = 0'),
  ...['js', 'wasm', 'webgpu'].map(engine => breaks('search', engine, 'an index that keeps agents outside a torus at the edge', BIN, 'if (!torus) return', 'return')),
  breaks('search', 'webgpu', 'an index made on the card that keeps agents outside a torus at the edge', WGSL, 'if (torus != 0u) { return', 'if (n == 0u) { return'),
  breaks('moves', 'js', 'moves that nobody remembers', WALK, "${moves ? '__reach+=_moved;' : ''}", ''),
  breaks('moves', 'wasm', 'moves that nobody remembers', WASM, 'if (ctx.movedLocal >= 0) { em.localGet(reachL);', 'if (ctx.movedLocal < -9) { em.localGet(reachL);'),
  breaks('moves', 'js', 'a move to nowhere hides the moves before it', WALK, '_moved = d >= 0 ? d : Infinity', '_moved = d'),
  breaks('moves', 'wasm', 'a move to nowhere hides the moves before it', WASM, 'em.localGet(dL); em.f64Const(Infinity); em.localGet(dL); em.f64Const(0); em.op(OP_F64_GE); em.op(OP_SELECT);', 'em.localGet(dL);'),
  ...['js', 'wasm', 'webgpu'].map(engine => breaks('colors', engine, 'colors that use the index of the step', WORKER, 'if (om.searches) indexAgentsNow(s);', '')),
  { ...breaks('colors', 'webgpu', 'colors on the card that use the index of the step', CARD, 'if (activeOmOf(rt)?.searches) encodeResidentHash(res, enc, Math.max(1, highWater), hp);', ''), hits: 'made on the card' },
  breaks('trace', 'js', 'a trace that uses the index of the last step', WORKER, 'traceFns.get(omKey)?.usesAgentHash) indexAgentsNow(s);', 'traceFns.get(omKey)?.usesAgentHash) void 0;'),
  breaks('forces', 'js', 'an agent outside a torus looks around at the edge', BIN, 'if (!torus) return', 'return'),
  breaks('forces', 'wasm', 'an agent outside a torus looks around at the edge', WASM, 'em.localGet(torusL);\n    em.ifThenElse(', 'em.i32Const(0);\n    em.ifThenElse('),
  breaks('forces', 'webgpu', 'an agent outside a torus looks around at the edge', WGSL, 'if (torus != 0u) { return', 'if (n == 0u) { return'),
  ...['js', 'wasm', 'webgpu'].flatMap(engine => [
    { ...breaks('sizes', engine, 'an edited rule moves the bins', WORKER, 'agentSearchReach = rc.agentSearchReach;', '{ agentSearchReach = rc.agentSearchReach; takeSearchReach(); }'), hits: 'only the start' },
    { ...breaks('sizes', engine, 'a loaded state keeps the bins of the run before', WORKER, 'takeSearchReach();\n          agentStoreStale = false;', 'agentStoreStale = false;'), hits: 'only the start' },
    { ...breaks('sizes', engine, 'a radius larger than the world leaves no bins', 'engine/agentEngine.ts', 'Math.min(reach, Math.min(W, H, D > 1 ? D : Infinity) / 3)', 'reach + 0 * (W + H + D)'), hits: 'farther' },
    { ...breaks('sizes', engine, 'an old file gets the size from its rules', WORKER, "centerBasedConfig?.searchBins === 'auto'", 'centerBasedConfig'), hits: 'old file', refused: engine === 'wasm' && 'does not match the worker store layout' },
  ]),
  { ...breaks('sizes', 'webgpu', 'whole batches with bins of the usual size', WORKER, 'maxR, agentSearchEdge,', 'maxR, 5,'), hits: '2D, small' },
  { ...breaks('sizes', 'wasm', 'a memory layout that knows the size', 'engine/agentEngine.ts', "(cfg?.searchBins === 'auto' ? AGENT_HASH_BIN_CAP : undefined)", '(cfg ? undefined : undefined)'), refused: 'does not match the worker store layout' },
  ...['js', 'wasm', 'webgpu'].flatMap(engine => [
    breaks('after', engine, 'forces with the index of before the rule', WORKER, 'const indexAgain = agentRuleReshapes', 'const indexAgain = false'),
    { ...breaks('after', engine, 'a larger radius does not count as a change', WORKER, '/_agent(?:X|Radius)', '/_agent(?:X)'), hits: 'radii that the rule enlarges, 2D' },
    { ...breaks('after', engine, 'hard collision with bins for the radii of before the rule', WORKER, engine === 'webgpu' ? 'agentBinEdges(s).binEdge, agentHashReserve' : 'agentBinEdges(s).collisionBinEdge', engine === 'webgpu' ? 'binEdge, agentHashReserve' : 'binEdge'), hits: 'hard collision' },
  ]),
  ...['js', 'wasm'].flatMap(engine => [
    { section: 'after', engine, what: 'the charge of all with the tree of before the rule', hits: 'charge of all', edits: [{ file: WORKER, from: 'doChargeTree && !indexAgain ?', to: 'doChargeTree ?' }, { file: WORKER, from: '({ hash, tree: chargeTree } = ', to: '({ hash } = ' }] },
    { ...breaks('after', engine, 'agents that feel a new one', WORKER, '{ highWater: hw, x:', '{ highWater: s.highWater, x:'), hits: 'not felt yet' },
  ]),
  breaks('after', 'wasm', 'an index made again that does not reach the memory', WORKER, 'if (forcePassReady) copyIndexIn(s, hash, chargeTree);', 'if (forcePassReady) copyIndexIn(s, null, chargeTree);'),
  { ...breaks('after', 'webgpu', 'the charge of all with the tree of before the rule', WORKER, '? 1 : 0, now.tree);', '? 1 : 0, doChargeTree ? buildAgentOctree(s, s.worldDepth > 1) : null);'), hits: 'charge of all' },
  { ...breaks('after', 'webgpu', 'whole batches with one index for the rule and the forces', CARD, 'if (ruleMovesAgents) encodeHash();', ''), hits: 'three generations' },
  { ...breaks('after', 'webgpu', 'a mirror that is older than the last round of forces', CARD, 'if (round > 0) beforeRound?.();', ''), hits: 'whole batches' },
  { ...breaks('after', 'webgpu', 'one index for all rounds of forces', WORKER, 'round < rounds; round++) cuts.push(round);', 'round < 0; round++) cuts.push(round);'), hits: 'four rounds' },
  ...['js', 'wasm'].map(engine => ({ ...breaks('after', engine, 'one index for all rounds of forces', WORKER, 'if (_lit > 0 && (doScan || doChargeTree)) indexNow();', ''), hits: engine === 'js' ? 'four rounds' : 'comes near' })),
];

const passed = [], failed = [];
const report = (name, bad) => { if (bad) { failed.push(name); console.log(`FAIL  ${name} — ${bad}`); } else passed.push(name); };
if (ONLY === null) {
  const M = await load();
  if (option('--write')) { writeFileSync(option('--write'), JSON.stringify(forCard(M))); rmSync(dir, { recursive: true, force: true }); console.log('written'); process.exit(0); }
  for (const [name, section] of Object.entries(sections)) if (!SECTION || SECTION === name) { const t = Date.now(); await section(M, report, ['js', 'wasm', 'webgpu']); console.log(`${name}: done in ${((Date.now() - t) / 1000).toFixed(1)} s`); }
  console.log(`${passed.length} checks passed, ${failed.length} failed`);
}
for (const c of process.argv.includes('--no-controls') ? [] : CONTROLS) {
  if ((ONLY !== null && !`${c.section} ${c.engine} ${c.what}`.includes(ONLY)) || (SECTION && SECTION !== c.section)) continue;
  const hits = [];
  let ran = 0;
  try { await sections[c.section](await load(c.edits), (name, bad) => { ran++; if (bad && (!c.hits || name.includes(c.hits))) hits.push(`${name} — ${bad}`); }, [c.engine]); } catch (e) {
    hits.length = 0;
    // `refused`: the app itself notices and does not run the module.
    if (c.refused && e.message.includes(c.refused)) hits.push(c.refused); else { hits.push(''); console.log(`      ${e.message}`); }
  }
  const good = hits.length > 0 && hits[0] !== '' && !hits[0].includes('the test itself');
  console.log(`${good ? '  ok ' : 'FAIL '} control, ${c.engine}: ${c.what} ⇒ ${good ? `${hits.length} of ${ran} checks fail` : 'nothing notices'}`);
  if (!good) failed.push(c.what);
}
rmSync(dir, { recursive: true, force: true });
console.log(failed.length === 0 ? 'NEIGHBOR SEARCH ✓' : `${failed.length} PROBLEM(S)`);
process.exit(failed.length === 0 ? 0 : 1);
