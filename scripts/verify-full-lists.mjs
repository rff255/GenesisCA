// A LIST OF AGENTS THAT IS FULL ON THE GRAPHICS CARD.
//
// WHY THIS EXISTS: there a list holds 2,048 agents. Whoever found more got a cut list, without a word.
// Now the shader raises a flag, and the worker throws the generation away (or the whole batch) and
// computes it again in JavaScript, from the agents as they were before. So the numbers must be those of
// a run that was in JavaScript from the start, whenever the list fills and whatever else goes on:
// nothing lost, nothing done twice, no wrong picture shown. The rules here use whole numbers, so that
// the two agree in every digit. The REAL simulation worker runs, with a card in memory (gpu-on-cpu.mjs).
//
//   places -- each node that makes a list; exactly 2,048 and one more; an agent out of view does not count;
//             which models have a flag at all.
//   when   -- in the first generation, inside a batch, in a later part of it; 2D and 3D; the picture.
//   beside -- bonds, a Periodic Event, an indicator and a Stop Event; cells beside the agents, with a field and
//             without, on every engine.
//   during -- pause, Reset, painting and a new value while the batch runs.
//   again  -- Reset, a loaded state, an edited rule and an experiment try the card again.
//   Z      -- NEGATIVE CONTROLS, always run: over a source changed in memory the section named must fail.
//
// Run from the repo root:  node scripts/verify-full-lists.mjs [--section <name>] [--control <text>] [--no-controls]
//   --write <file>  only writes eight of these models for neighbor-search-gpu-page.mjs (a real card).
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { installGpu } from './gpu-on-cpu.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'full-lists-'));
const option = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const SECTION = option('--section'), ONLY = option('--control');
const SRC = './src/', VPL = `${SRC}modeler/vpl/compiler/`;
const ENTRY = `import '${SRC}simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from '${VPL}compile.ts';
export { compileGraphWasm } from '${VPL}wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from '${VPL}wasm/layout.ts';
export { compileGraphWebGPU } from '${VPL}webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel } from '${VPL}agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from '${VPL}agentWebgpu/forcePass.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { resolveAgentFieldGates } from '${SRC}model/agentFieldGating.ts';
export { engineIndicators, ruleUse, agentGraphUsesField } from '${VPL}graphScans.ts';
export { OverseerRuntime } from '${SRC}simulator/engine/overseerRuntime.ts';
export { migrateForHarness } from '${SRC}dev/compileHarness.ts';`;

let bundles = 0;
/** The app's code with these places changed. Each has a worker of its own. */
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    banner: { js: 'const said = [], ears = new Set(), self = { postMessage: m => { said.push(m); for (const hear of ears) hear({ data: m }); } }; export { said, ears, self as worker };' },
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
  const when = (at, x, op, y) => { const id = node('conditional', {}, { condition: [node('statement', { operation: op, compareType: 'numerical' }, { x, y }), 'result'] }); wire('flow', at, id, 'check'); return [id, 'then']; };
  return { nodes, edges, node, run, when,
    root: (type, config = {}) => [node(type, config), 'do'],
    own: id => [node('getCellAttribute', { attributeId: id }), 'value'],
    now: () => [node('getGeneration'), 'value'], me: () => [node('getSelfHandle'), 'handle'],
    length: array => [node('arrayLength', {}, { array }), 'length'],
    math: (expression, a, b) => [node('expression', { expression, visibleCount: 2 }, { a, ...(b && { b }) }), 'result'] };
}
const attribute = (id, type, more = {}) => ({ id, name: id, type, description: '', isModelAttribute: false, defaultValue: '0', ...more });
const CAP = 2048, FLAT = { W: 64, H: 80 }, DEEP = { W: 17, H: 17, D: 17, bins: 2 };
/** The world is full: an agent on every whole number, `count` of them. All count their generations and move a whole step,
 *  not all in the same direction. Only agent 0 looks around, `look(g)` says how, and keeps what it finds in `found`. */
function modelOf({ W, H, D = 1, count = W * H * D, max = count + 200, look, color, agents, cells, field = false, tags = [], set = {}, caps = {}, indicators = [], bins = 5 }) {
  const a = graph('a'), c = graph('c');
  const init = a.root('agentInit'), loop = a.run(init, 'loop', {}, { count }), body = [loop, 'body'], i = [loop, 'index'];
  const made = a.run(body, 'createAgent', {}, { x: a.math(`a % ${W}`, i), y: a.math(`floor(a / ${W}) % ${H}`, i), z: D > 1 ? a.math(`floor(a / ${W * H})`, i) : 0, radius: 0.5 });
  a.run(body, 'addAgentToWorld', {}, { handle: [made, 'handle'] });
  const at = a.root('behaviourStep');
  a.run(at, 'setAttribute', { attributeId: 'gens' }, { value: a.math('a + 1', a.own('gens')) });
  a.run(at, 'setVelocity', {}, { vx: a.math('a % 3 - 1', a.me()), vy: a.math('a % 2', a.me()), vz: 0 });
  if (look) a.run(a.when(at, a.me(), '==', 0), 'setAttribute', { attributeId: 'found' }, { value: look(a) });
  agents?.(a, at);
  if (color) a.run(a.root('agentOutputMapping', { mappingId: 'look' }), 'setCellLooks', { mappingId: 'look', setBackground: true }, { r: color(a), g: a.math('a % 200', a.own('gens')), b: 0 });
  cells?.(c);
  return {
    schemaVersion: 2,
    properties: { name: 'a full list', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: 'synchronous', asyncScheme: 'cyclic', gridWidth: W, gridHeight: H, gridDepth: D, dimension: D > 1 ? '3d' : '2d', tags: [] },
    topologyMode: { gridCells: !!cells, agents: true },
    centerBased: { enabled: true, maxAgents: max, maxBonds: 0, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: bins, interactionRange: 1, drag: 1, timeStep: 1, momentum: 0, maxSpeed: 0, agentUpdateMode: 'async', ...set,
      agentCapabilities: { motion: 'velocity', body: true, collision: 'off', bonds: 'off', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: true, populationDeath: false, ...caps } },
    attributes: [...(cells ? [attribute('n', 'integer')] : []), ...(field ? [attribute('f', 'float', { agentAccess: 'readWrite' })] : []), attribute('more', 'integer', { isModelAttribute: true, defaultValue: '1' })],
    agentAttributes: [...['gens', 'found', 'mark', 'kind'].map(id => attribute(id, 'integer')), ...tags], bondAttributes: [], neighborhoods: [],
    mappings: [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }], agentMappings: color ? [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }] : [], indicators, variables: [], agentVariables: [], sprites: [],
    graphNodes: c.nodes, graphEdges: c.edges, agentGraphNodes: a.nodes, agentGraphEdges: a.edges, overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}
const near = radius => g => g.length([g.node('getNearbyAgents', {}, { radius: radius(g) }), 'agents']);
/** Looks a step farther each generation, `from` at first. */
const farther = from => near(g => g.math(`a + ${from}`, g.now()));
const ALL = 1000;
const VIEWED = { scalePx: 1, oxPx: 0, oyPx: 0, torus: true, copiesX: 1, copiesY: 1, canvasW: 8, canvasH: 8 };

// --- the worker, started as the app starts it ------------------------------------
const pause = ms => new Promise(done => setTimeout(done, ms));
const VIEW = { integer: Int32Array, float: Float64Array };
/** What the app compiles and sends for `model`, for these engines. */
function compiled(M, model, on) {
  const p = model.properties, { gridCells } = model.topologyMode;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  const wasm = gridCells && on.cells === 'wasm' && M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model));
  const card = gridCells && on.cells === 'webgpu' && M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  const aJs = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, js.stopMessages.length), aCard = on.agents === 'webgpu' && M.compileAgentGraphWebGPUForModel(model);
  const wrong = (gridCells && js.error) || [wasm, card, aJs, aCard].map(x => x && x.error).find(Boolean);
  if (wrong) throw new Error(wrong);
  return {
    width: p.gridWidth, height: p.gridHeight, depth: p.gridDepth, attributes: model.attributes, agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme,
    stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, gridPeriodicCodes: js.gridPeriodicCodes, inputColorCodes: js.inputColorCodes, outputMappingCodes: js.outputMappingCodes, stopMessages: [...js.stopMessages, ...(aJs.stopMessages ?? [])],
    activeViewer: 'look', interactionTables: [], indicators: M.engineIndicators(model), ruleUse: M.ruleUse(model), viewerIds: M.buildViewerIds(model),
    wasmStepBytes: wasm.bytes, wasmMinPages: wasm.minMemoryPages, wasmExports: wasm.exports, useWasm: on.cells === 'wasm', useWebGPU: on.cells === 'webgpu',
    ...(card && { webgpuShaderCode: card.shaderCode, webgpuEntryPoints: card.entryPoints, webgpuLayout: card.layout }),
    webgpuStopCheckInterval: 1, hasGlyphs: false, agents: true, gridCells, centerBased: model.centerBased,
    agentBehaviourCode: aJs.behaviourCode, agentInitCode: aJs.initCode, agentPeriodicCodes: aJs.periodicCodes, agentOutputMappingCodes: aJs.outputMappingCodes, agentInputMappingCodes: [], agentColorViewer: model.agentMappings.length ? 'look' : '',
    agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: aJs.dividePartitions, agentUsesField: M.agentGraphUsesField(model), agentUsesDensity: false,
    agentResidencyClean: !(aCard?.usesStructural || aCard?.usesRadiusWrite), agentTarget: on.agents,
    ...(aCard && { agentWebgpuBehaviourShader: aCard.shaderCode, agentWebgpuForceShader: M.emitAgentForcePassWGSL(aCard.layout, aCard.usesForceScatter), agentWebgpuMaxAgents: aCard.layout.maxAgents, agentWebgpuMaxHashBins: aCard.layout.maxHashBins, agentWebgpuLayout: aCard.layout,
      agentWebgpuUsesI32Write: aCard.usesI32Write, agentWebgpuUsage: aCard, agentWebgpuOmShaders: aCard.omShaders ?? [] }),
  };
}

const CARD = { cells: 'js', agents: 'webgpu' }, JS = { cells: 'js', agents: 'js' };
let requests = 0;
/** A model after Reset. `events`: all that the worker said about engines. */
async function start(M, spec, on, { canvas = false } = {}) {
  const { said, worker } = M, model = M.migrateForHarness(modelOf(spec)), { gridCells } = model.topologyMode, events = [];
  const tell = data => worker.onmessage({ data }), last = (type, reqId) => said.findLast(m => m.type === type && (reqId === undefined || m.reqId === reqId));
  const until = async (is, what) => { for (let t = 0; !is(); t++) { if (t > 1000) throw new Error(`${what}: ${said.map(m => m.message ?? m.type).slice(-4)}`); await pause(1); } };
  const answer = async (message, type = 'stepped') => { const reqId = ++requests; tell({ ...message, reqId }); await until(() => last(type, reqId), `no answer to "${message.type}"`); return last(type, reqId); };
  await pause(10); // what the model before had on its way
  said.length = 0; M.ears.clear();
  M.ears.add(({ data: m }) => {
    if (m.type === 'error' || m.type === 'fallbackOver') events.push(m.listFull ? 'full' : m.type === 'error' ? m.message : 'over');
  });
  const engine = () => { tell({ type: 'getDiagnostics' }); return last('diagnostics'); };
  const ready = () => until(() => { const e = engine().engine; return e.agentEngineActive === on.agents && (!gridCells || e.grid === on.cells) && (on.cells !== 'webgpu' || !gridCells || last('useWebGPUStatus')); }, 'not the engines wanted');
  tell({ type: 'init', ...compiled(M, model, on) });
  await ready();
  const drawn = async () => { if (canvas && on.agents === 'webgpu') { tell({ type: 'attachAgentCanvas', canvas: device.canvasOf(), composite: false }); await until(() => last('agentRenderStatus'), 'no picture'); if (!last('agentRenderStatus').active) throw new Error('no picture'); tell({ type: 'setAgentUiSync', on: false }); said.length = 0; } };
  const it = {
    M, model, on, tell, said, last, events, engine, until, ready, answer, drawn,
    compiled: other => compiled(M, M.migrateForHarness(modelOf(other)), on),
    reset: async () => { const { generation } = await answer({ type: 'reset', activeViewer: 'look' }); await ready(); await drawn(); return generation; },
    step: (count = 1) => answer({ type: 'step', count, activeViewer: 'look' }),
    state: async () => {
      said.splice(0, Infinity, ...said.filter(m => m.type !== 'state'));
      tell({ type: 'getState' });
      await until(() => last('state'), 'no state');
      const s = last('state'), a = s.agents, n = a.highWater, whole = b => [...new Float64Array(b)].slice(0, n);
      return { raw: s, generation: s.generation, x: whole(a.x), y: whole(a.y), z: whole(a.z ?? new ArrayBuffer(0)), red: [...new Uint8Array(a.colors)].filter((_, i) => i % 4 < 2).slice(0, 2 * n), bonds: [...new Int32Array(a.bondCount)].slice(0, n),
        ...Object.fromEntries(model.agentAttributes.map(({ id }) => [id, [...new Int32Array(a.attrs[id].buffer)].slice(0, n)])),
        ...Object.fromEntries(Object.entries(s.attributes ?? {}).filter(([id]) => gridCells && id !== 'more').map(([id, v]) => [`cell ${id}`, [...new VIEW[v.type](v.buffer)]])) };
    },
  };
  await it.reset();
  events.length = 0;
  return it;
}
/** The first thing that is not the same in two states. */
function differs(got, want) {
  for (const key of Object.keys(want)) {
    if (key === 'raw') continue;
    const [a, b] = [[got[key]].flat(), [want[key]].flat()], i = b.findIndex((v, k) => a[k] !== v);
    if (a.length !== b.length) return `${a.length} × ${key}, want ${b.length}`;
    if (i >= 0) return `${key} of ${i} = ${a[i]}, want ${b[i]}`;
  }
  return '';
}
const first = (...bad) => bad.find(Boolean) ?? '';
const same = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? '' : `${what} = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
/** The generation in which agent 0 finds more than fit, for a radius of `from` in generation 0. From a plain loop. */
function fullAt({ W, H, D = 1 }, from) {
  const size = [W, H, D], way = (d, k) => { const m = ((d % size[k]) + size[k]) % size[k]; return Math.min(m, size[k] - m); };
  for (let g = 0; ; g++) {
    let found = 0;
    for (let i = 1; i < W * H * D; i++) {
      const p = [i % W + g * (i % 3 - 1) + g, Math.floor(i / W) % H + g * (i % 2), Math.floor(i / W / H)]; // agent 0 goes to x - 1
      if (p.reduce((s, d, k) => s + way(d, k) ** 2, 0) <= (from + g) ** 2) found++;
    }
    if (found > CAP) return { generation: g, found };
  }
}
/** The same done to a run in JavaScript and to one that starts on the card. `events`: what the worker says of engines; `engine`: who runs at the end. */
async function both(M, spec, script, { events = ['full'], engine = events.at(-1) === 'full' ? 'js' : 'webgpu', on = CARD } = {}) {
  const js = await start(M, spec, JS), wanted = await script(js), want = await js.state();
  const it = await start(M, spec, on), answered = await script(it), got = await it.state(), e = it.engine();
  return first(same('said', it.events, events), differs(got, want), same('answers', answered, wanted), same('the engine that runs', e.engine.agentEngineActive, engine), engine === 'js' && same('batches on the card, says the panel', e.residency.engaged, false));
}

const VIEW_OF = (half, headingX = 1) => g => [g.node('getAgentsInView', { halfAngle: String(half), headingSource: 'wired' }, { radius: ALL, headingX, headingY: 0, headingZ: 0 }), 'agents'];
const SIDE = side => g => g.length([g.node('senseHemifield', { halfAngle: '180', headingSource: 'wired' }, { radius: ALL, headingX: 1, headingY: 0, headingZ: 0 }), side]);
const JOIN = operation => g => [g.node('joinAgents', { operation }, { a: VIEW_OF(60)(g), b: VIEW_OF(60, -1)(g) }), 'count'];
const steps = (...counts) => async it => { const all = []; for (const n of counts) all.push((await it.step(n)).generation); return all; };

/** `check(name, body)` runs `body`, if this name is wanted; it answers with the first thing that is wrong. */
const sections = {
  async places(M, check) {
    const cases = {
      'Get Nearby Agents': near(() => ALL), 'Get Agents In View': g => g.length(VIEW_OF(100)(g)), 'Sense Hemifield, left': SIDE('leftAgents'), 'Sense Hemifield, right': SIDE('rightAgents'),
      'Join Agents, two lists that fit': JOIN('union'), 'Neighbor Density': g => [g.node('neighbourDensity', {}, { radius: ALL }), 'value'], 'Neighbor Census': g => [g.node('neighbourCensus', { attributeId: 'kind', source: 'nearby' }, { radius: ALL }), 'total'],
    };
    for (const [what, look] of Object.entries(cases)) await check(what, () => both(M, { ...FLAT, look }, steps(1)));
    await check('a view with few in it, and many around', () => both(M, { ...FLAT, look: g => g.length(VIEW_OF(30)(g)) }, steps(2), { events: [] }));
    await check('Join Agents, what two lists share', () => both(M, { ...FLAT, look: JOIN('intersection') }, steps(1), { events: [] }));
    // A cut list never says more than 2,048, so with one nobody would change.
    const arrow = { id: 'q', from: 'a', check: { kind: 'formula', expression: 'n > 2100', inputs: [{ name: 'n', kind: 'agentCount', among: 'nearby', radius: String(ALL) }] }, exits: [{ id: 'x_q', to: 'b' }] };
    const machine = attribute('state', 'tag', { tagOptions: ['calm', 'crowded'], diagram: { states: ['a', 'b'].map((id, k) => ({ id, x: k, y: 0 })), groups: [], arrows: [arrow] } });
    await check('a state machine that counts who is near', () => both(M, { W: 40, H: 60, count: 2300, tags: [machine], agents: (g, at) => g.run(at, 'runStateMachine', { attributeId: 'state' }) }, async it => { await it.step(1); const states = [...new Set((await it.state()).state)]; if (states.join() !== '1') throw new Error('the test itself: nobody is crowded'); return states; }));
    for (const others of [CAP, CAP + 1]) await check(`${others} others`, () => both(M, { ...FLAT, count: others + 1, look: near(() => ALL) }, async it => { await it.step(2); return (await it.state()).found[0]; }, { events: others > CAP ? ['full'] : [] }));
    await check('only a model with room for more agents has the flag', () => {
      const [small, large] = [CAP, CAP + 1].map(max => M.compileAgentGraphWebGPUForModel(M.migrateForHarness(modelOf({ ...FLAT, count: 10, max, look: near(() => ALL) })))), flag = c => [c.listsCanFill, /0x80000000u/.test(c.shaderCode)];
      return first(same('2,048 agents', flag(small), [false, false]), same('2,049 agents', flag(large), [true, true]));
    });
  },

  async when(M, check) {
    for (const [what, world, from, at] of [['the first generation', FLAT, 26, 0], ['inside a batch', FLAT, 21, 5], ['a later part of a batch', FLAT, 14, 12], ['inside a batch, 3D', DEEP, 5, 3]]) {
      const spec = { ...world, look: farther(from) };
      await check(what, async () => {
        const { generation, found } = fullAt(world, from), it = await start(M, spec, CARD);
        await it.step(generation + 1);
        return first(same('the test itself: the generation it fills in', generation, at), same('found', (await it.state()).found[0], found), await both(M, spec, steps(generation + 5)));
      });
      await check(`${what}, one generation at a time`, () => both(M, { ...spec, set: { agentUpdateMode: 'sync' } }, steps(at + 5)));
    }
    // One picture for every answer, of that generation and in its colors, before, during and after the change. `sync`: the
    // page wants the numbers too, as for a recording. Without it the card also colors, before the change (`byCard` pictures),
    // unless the color itself could fill a list.
    const share = x => g => g.math('floor(a / 40)', x(g)), found = share(g => g.own('found'));
    const pictures = { 'a rule fills a list': { ...FLAT, look: farther(21), color: found }, 'a rule fills a list, 3D': { ...DEEP, look: farther(5), color: found }, 'only the color fills a list': { W: 40, H: 60, count: 2300, max: 2400, color: share(near(() => ALL)) } };
    for (const [what, spec] of Object.entries(pictures)) for (const sync of [false, true]) await check(`the picture, ${what}${sync ? ', and the numbers' : ''}`, async () => {
      const counts = [2, 1, 4, 3, 1], byCard = spec.look && !sync ? 2 : 0, js = await start(M, spec, JS), wants = [], bad = [];
      for (const n of counts) { await js.step(n); wants.push(await js.state()); }
      const it = await start(M, spec, CARD, { canvas: true }), { x } = M.compileAgentGraphWebGPUForModel(it.model).layout.f32Base;
      it.tell({ type: 'setAgentUiSync', on: sync });
      await pause(20);
      const before = device.passes['agent-om-pass'] ?? 0;
      for (const [k, n] of counts.entries()) {
        device.frames.length = 0;
        const { agents } = await it.step(n);
        it.tell({ type: 'setAgentCamera', view: VIEWED }); // the user moves the view: the same picture again
        const frames = device.frames.slice(), want = wants[k], some = list => list.slice(0, 200);
        bad.push(same('pictures', frames.length, 2), same('numbers sent', !!agents, sync), sync && same('x sent', some([...agents.x]), some(want.x)));
        for (const f of frames) bad.push(same('x in the picture', some([...f.agents.slice(x)]), some(want.x)), same('colors in the picture', some([...f.colors].filter((_, i) => i % 4 < 2)), some(want.red)));
      }
      bad.push(same('pictures the card colored', (device.passes['agent-om-pass'] ?? 0) - before, byCard));
      // Paused, and an agent is painted: a new picture at once, with the color that this agent has now.
      device.frames.length = 0; it.said.length = 0;
      it.tell({ type: 'paintAgents', ids: [5], sets: [{ attrId: 'gens', value: 150 }], torus: true, activeViewer: 'look' });
      await it.until(() => it.last('stepped'), 'no answer to the brush');
      bad.push(same('pictures after the brush', device.frames.length, 1), same('colors after the brush', [...device.frames.at(-1).colors.slice(0, 24)].filter((_, i) => i % 4 < 2), wants.at(-1).red.slice(0, 11).concat(150)));
      const full = !!spec.look;
      return first(...bad, same('said', it.events, full ? ['full'] : []), same('the engine', it.engine().engine.agentEngineActive, full ? 'js' : 'webgpu'));
    });
  },

  async beside(M, check) {
    const total = { id: 'total', name: 'total', kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'accumulated', watched: true };
    const busy = (g, at) => {
      g.run(at, 'updateIndicator', { indicatorId: 'total', operation: 'increment' }, { value: 1 });
      g.run(g.when([...at], g.me(), '==', 3), 'formBond', {}, { targetAgent: g.math('a + 6', g.me()), restLength: 1, stiffness: 1 });
      const made = g.run(g.root('agentPeriodic', { period: 3, phase: 2 }), 'createAgent', {}, { x: 1, y: 1, radius: 0.5 });
      g.run([made, 'next'], 'addAgentToWorld', {}, { handle: [made, 'handle'] });
    };
    // A cut list never says more than 2,048, so with one it would never stop.
    const stops = (g, at) => { busy(g, at); g.run(g.when(at, g.own('found'), '>', 2300), 'stopEvent', { message: 'crowded' }); };
    const told = async it => { const all = []; for (const n of [4, 20, 2]) { const { generation, indicators } = await it.step(n); all.push([generation, indicators?.total, it.last('stopEvent')?.message ?? null]); } return all; };
    const spec = { ...FLAT, look: farther(21), agents: stops, indicators: [total], set: { maxBonds: 2, breakDistance: 50 }, caps: { bonds: 'data' } };   // 3 and 9 go the same way
    await check('bonds, a Periodic Event, an indicator and a Stop Event', async () => {
      const js = await start(M, spec, JS), all = await told(js), { bonds } = await js.state();
      return first(same('the test itself: bonds of 3 and indicator', [bonds[3], all[0][1]], [1, 4 * 5120 + 2]), all[1][2] !== 'crowded' && `the test itself: it stops ${JSON.stringify(all)}`, await both(M, spec, told));
    });
    const live = g => { const at = g.root('step'); g.run(at, 'setAttribute', { attributeId: 'n' }, { value: g.math('a + 1', g.own('n')) }); return at; };
    const fieldCells = g => g.run(live(g), 'setAttribute', { attributeId: 'f' }, { value: g.math('a + 0.5', g.own('f')) });
    const fieldAgents = (g, at) => { g.run(at, 'setAttribute', { attributeId: 'mark' }, { value: g.math('floor(a * 2)', [g.node('sampleField', { attributeId: 'f' }), 'value']) }); g.run(at, 'secreteToField', { attributeId: 'f' }, { rate: 1 }); };
    for (const cells of ['js', 'wasm', 'webgpu']) {
      await check(`cells on ${cells}`, () => both(M, { ...FLAT, look: farther(21), cells: live }, steps(4, 6, 3), { on: { cells, agents: 'webgpu' } }));
      await check(`cells on ${cells} that agents read and write`, () => both(M, { ...FLAT, look: farther(21), cells: fieldCells, field: true, agents: fieldAgents }, steps(4, 6, 3), { on: { cells, agents: 'webgpu' } }));
    }
  },

  async during(M, check) {
    const spec = from => ({ ...FLAT, look: farther(from), agents: (g, at) => g.run(at, 'setAttribute', { attributeId: 'mark' }, { value: g.math('a + b', g.own('mark'), [g.node('getModelAttribute', { attributeId: 'more' }), 'value']) }) });
    /** `act` is sent while a batch of 20 is on its way, in which the list fills. */
    const meanwhile = act => async it => { const batch = it.step(20); act(it); const { generation } = await batch; return [generation, (await it.step(2)).generation]; };
    const paint = it => it.tell({ type: 'paintAgents', ids: [5], sets: [{ attrId: 'mark', value: 500 }], torus: true, activeViewer: 'look' });
    const slide = it => it.tell({ type: 'updateModelAttrs', attrs: { more: 7 } });
    for (const [part, from] of [['the first part', 21], ['a later part', 14]]) {
      await check(`painting, ${part}`, () => both(M, spec(from), meanwhile(paint)));
      await check(`a new value, ${part}`, () => both(M, spec(from), meanwhile(slide)));
      await check(`Reset, ${part}`, () => both(M, spec(from), async it => { const batch = it.step(20); await it.reset(); await batch; return (await it.step(2)).generation; }, { events: ['full', 'over'], engine: 'webgpu' }));
      for (const late of [false, true]) await check(`pause ${late ? 'after' : 'before'} the flag is read, ${part}`, async () => {
        const it = await start(M, spec(from), CARD), stop = () => it.tell({ type: 'cancelStep' });
        it.said.length = 0;
        if (late) M.ears.add(({ data }) => { if (data.listFull) stop(); });
        it.tell({ type: 'step', count: 5000, activeViewer: 'look' });
        if (!late) stop();
        await it.until(() => it.last('stepped'), 'no answer');
        const got = await it.state(), js = await start(M, spec(from), JS);
        await js.step(got.generation);
        return first(got.generation >= 5000 && 'it did not stop', got.generation === 0 && 'nothing ran', differs(got, await js.state()), late && same('said', it.events, ['full']));
      });
    }
  },

  async again(M, check) {
    const spec = { ...FLAT, look: farther(21), color: g => g.math('floor(a / 40)', g.own('found')) }, twice = { events: ['full', 'over', 'full'] };
    await check('Reset', () => both(M, spec, async it => { await it.step(9); await it.reset(); return [(await it.step(4)).generation, (await it.step(5)).generation]; }, twice));
    await check('a loaded state', () => both(M, spec, async it => {
      await it.step(3);
      const { raw } = await it.state();
      await it.step(8);
      await it.answer({ type: 'loadState', width: 64, height: 80, attributes: {}, modelAttrs: raw.modelAttrs ?? {}, colors: raw.colors, agents: raw.agents, activeViewer: 'look' }, 'stateLoaded');
      await it.ready();   // on the card again
      const one = await it.step(1);
      return [one.generation, it.on.agents === 'webgpu' && it.engine().engine.agentEngineActive !== 'webgpu' ? 'the card is not tried' : '', await it.step(8).then(m => m.generation)].map((v, i) => (i === 1 ? v : typeof v));
    }, twice));
    await check('an edited rule keeps the agents', () => both(M, spec, async it => {
      await it.step(9);
      it.tell({ type: 'recompile', ...it.compiled({ ...spec, look: near(() => 3) }) });
      await it.ready();
      return (await it.step(4)).generation;
    }, { events: ['full', 'over'], engine: 'webgpu' }));
    await check('an experiment', () => both(M, spec, async it => {
      const ended = [], worker = { postMessage: message => setTimeout(it.tell, 0, message), addEventListener: (_, f) => M.ears.add(f), removeEventListener: (_, f) => M.ears.delete(f) }, run = new M.OverseerRuntime({
        getWorker: () => worker, getActiveViewer: () => 'look', evalEndConditions: () => null, setModelAttr() {}, randomizeTable() {}, loadPresetLive: () => 'ok',
        restoreBoardAfterReset: async () => { await it.ready(); return false; }, screenshot() {}, startRecording() {}, stopRecording() {}, modelAttrsSnapshot: () => ({}), seedPolicy: 'none', baseSeed: 1, onUpdate() {}, onFinished: (...a) => ended.push(a) });
      run.start('for (let i = 0; i < 2; i++) { await O.reset(); await O.run(10); }');
      await it.until(() => ended.length > 0, 'the experiment does not end');
      return [ended[0][0], run.journal.filter(j => j.kind === 'error').map(j => j.text), run.generationNow()];
    }, twice));
  },
};

// --- for a real graphics card -------------------------------------------------------
/** Models, how many generations at a time, and what must then be found. For neighbor-search-gpu-page.mjs. */
async function forCard(M) {
  const list = [
    ['a list fills inside a batch', { ...FLAT, look: farther(21) }, [4, 6]], ['a list fills inside a batch, 3D', { ...DEEP, look: farther(5) }, [2, 4]],
    ['a list fills, one generation at a time', { ...FLAT, look: farther(24), set: { agentUpdateMode: 'sync' } }, [1, 3]], ['a side fills', { ...FLAT, look: SIDE('leftAgents') }, [2]], ['two lists together', { ...FLAT, look: JOIN('union') }, [2]],
    ['2,048 others, which fit', { ...FLAT, count: CAP + 1, look: near(() => ALL) }, [3], false], ['a view with few in it, and many around', { ...FLAT, look: g => g.length(VIEW_OF(30)(g)) }, [3], false],
    ['only the color fills a list', { W: 40, H: 60, count: 2300, max: 2400, color: g => g.math('floor(a / 40)', near(() => ALL)(g)) }, [3], false],
  ];
  const all = [];
  for (const [name, spec, counts, full = true] of list) {
    const it = await start(M, spec, JS), wants = [];
    for (const n of counts) { await it.step(n); const s = await it.state(); wants.push({ gens: s.gens[0], found: s.found[0], x: s.x.slice(0, 300), y: s.y.slice(0, 300) }); }
    all.push({ name, model: it.model, counts, wants, full });
  }
  return all;
}

// --- Z: the app with one fault each ------------------------------------------------
const WGSL = 'agentWebgpu/compile.ts', CARDS = 'agentWebgpuRuntime.ts', WORKER = 'sim.worker.ts';
const breaks = (section, hits, what, ...edits) => ({ section, hits, what, edits: edits.map(([file, from, to]) => ({ file, from, to })) });
const CONTROLS = [
  breaks('places', 'Get Nearby', 'no flag', [WGSL, ' else { atomicOr(&stopFlag, 0x80000000u); }', ' ']),
  breaks('places', 'In View', 'no flag for a view', [WGSL, "`if (${lenName} < ${arrCapOf(ctx)}) { ${push} }${full}` : push", "`if (${lenName} < ${arrCapOf(ctx)}) { ${push} }` : push"]),
  breaks('places', 'Hemifield', 'no flag for the sides', [WGSL, "leftArr || rightArr ? whenFull(ctx) : ''", "''"]),
  breaks('places', 'two lists that fit', 'no flag for joined lists', [WGSL, '{ ${push} }${full} }`', '{ ${push} } }`']),
  breaks('places', 'a view with few', 'who is out of view counts', [WGSL, 'full ? `      if (${d2} <= ${r2}) {`', 'full ? `      if (${d2} <= ${r2}) { if (${lenName} == 0) { atomicOr(&stopFlag, 0x80000000u); }`']),
  breaks('places', '2048 others', 'the flag comes with the last one that fits', [WGSL, '`if (${lenName} < ${arrCapOf(ctx)}) { ${push} }${full}` : push', '`if (${lenName} + 1 < ${arrCapOf(ctx)}) { ${push} }${full}` : push']),
  breaks('when', 'one generation at a time', 'the flag is looked at after the generation is taken over', [CARDS, '{ release(); return { spawnOverflow: false, agentStop: 0, listFull: true }; }', '{ /* later */ }'], [CARDS, 'return { spawnOverflow, agentStop };', 'return { spawnOverflow, agentStop, listFull: agentStop >= LIST_FULL_BIT };']),
  breaks('when', 'inside a batch', 'the flag is looked at after the batch is taken over', [CARDS, 'LIST_FULL_BIT) { release(); return false; }', 'LIST_FULL_BIT) { (rt as { late?: boolean }).late = true; }'], [CARDS, '  release();\n  return true;', '  release();\n  if ((rt as { late?: boolean }).late) { (rt as { late?: boolean }).late = false; return false; }\n  return true;']),
  breaks('when', 'a later part of a batch', 'all is done again, not only what is missing', [WORKER, 'remainingCount = msg.count - doneGens', 'remainingCount = msg.count']),
  breaks('when', 'inside a batch', 'the worker forgets that a list was full', [WORKER, '  agentListFull = true;\n', '']),
  breaks('when', 'the picture, a rule', 'the picture comes before the flag', [CARDS, 'if (!rt.listsCanFill) encodeColorsAndPresent(', 'encodeColorsAndPresent(']),
  breaks('when', 'the picture, a rule', 'nobody reads the flag while the card draws', [WORKER, 'if (agentRenderActive && !agentUiSync && !rt.listsCanFill) {', 'if (agentRenderActive && !agentUiSync) {']),
  breaks('when', 'only the color', 'the card also makes a color that can fill a list', [CARDS, ' || activeOmOf(rt)?.canFillLists', '']),
  breaks('when', 'the picture, a rule', 'the picture shows the colors of the one before', [CARDS, '  dispatchAgentOMEncode(rt, enc, highWater);\n', '']),
  breaks('when', 'the picture, a rule', 'moving the view shows the colors of the CPU, which are older', [WORKER, 'agentStoreStale = shown;', 'agentStoreStale = false;'], [WORKER, 'if (!agentStoreStale) runAgentColorPass();', 'if (!agentBatchPresented) runAgentColorPass();']),
  breaks('when', 'the picture, a rule', 'after a full list the store still counts as older than the card', [WORKER, 'if (rt.listsCanFill) agentStoreStale = agentBatchPresented = false;', '']),
  breaks('when', 'only the color', 'a color that can fill a list does not count', [WGSL, 'emit.listsCanFill || omCanFill', 'emit.listsCanFill']),
  breaks('when', 'the first generation', 'the panel names the card', [WORKER, 'rt?.ready && !agentListFull', 'rt?.ready']),
  breaks('beside', 'a Stop Event', 'a generation with a full list counts all the same', [WORKER, 'if (rb.listFull) { goOnWithoutCard(); return false; }', 'if (rb.listFull) { goOnWithoutCard(); }']),
  breaks('beside', 'webgpu that agents', 'the cells on the card do not get what the agents wrote', [WORKER, 'if (agentUsesField) { uploadAttrs(webgpuRuntime, readAttrs); gpuOwnsAttrs = false; }', '']),
  breaks('during', 'painting', 'a message may come into the middle', [WORKER, 'asyncStepBatchInFlight = true;', 'asyncStepBatchInFlight = false;']),
  breaks('again', 'Reset', 'Reset does not try the card again', [WORKER, '  tryCardAgain();\n  // Drop', '  // Drop'], [WORKER, 'function initAgents(): void {\n  tryCardAgain();', 'function initAgents(): void {']),
  breaks('again', 'a loaded state', 'a loaded state does not try the card again', [WORKER, 'agentStoreStale = false;\n          tryCardAgain();', 'agentStoreStale = false;']),
  breaks('again', 'a loaded state', 'the flag of the last time is still up', [WORKER, 'resetAgentStopFlag(rt);\n    rt.device', 'rt.device']),
  breaks('again', 'an edited rule', 'an edited rule does not try the card again', [WORKER, '  tryCardAgain();\n  // Drop', '  // Drop']),
  breaks('again', 'an experiment', 'an experiment gives up', ['overseerRuntime.ts', ' && !msg.listFull', '']),
];

const device = installGpu();
if (option('--write')) { writeFileSync(option('--write'), JSON.stringify(await forCard(await load()))); rmSync(dir, { recursive: true, force: true }); console.log('written'); process.exit(0); }
const run = async (edits, name, hits, tell) => {
  const M = await load(edits), failed = [];
  let ran = 0;
  await sections[name](M, async (what, body) => {
    if (hits && !what.includes(hits)) return;
    let bad;
    try { bad = await body(); } catch (e) { bad = `threw: ${e.message}`; }
    ran++;
    if (bad) { failed.push(`${name}: ${what} — ${bad}`); if (tell) console.log(`FAIL  ${failed.at(-1).slice(0, 300)}`); }
  });
  return { ran, failed };
};
let problems = 0;
if (ONLY === null) for (const name of Object.keys(sections)) if (!SECTION || SECTION === name) {
  const t = Date.now(), { ran, failed } = await run([], name, '', true);
  problems += failed.length;
  console.log(`${name}: ${ran - failed.length} of ${ran} right, in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
for (const c of process.argv.includes('--no-controls') ? [] : CONTROLS) {
  if ((ONLY !== null && !c.what.includes(ONLY)) || (SECTION && SECTION !== c.section)) continue;
  const { ran, failed } = await run(c.edits, c.section, c.hits).catch(e => ({ ran: 0, failed: [], e }));
  const good = failed.length > 0 && !failed[0].includes('the test itself');
  console.log(`${good ? '  ok ' : 'FAIL '} control: ${c.what} ⇒ ${good ? `${failed.length} of ${ran} fail, ${failed[0].slice(0, 150)}` : 'nothing notices'}`);
  if (!good) problems++;
}
rmSync(dir, { recursive: true, force: true });
console.log(problems === 0 ? 'FULL LISTS ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
