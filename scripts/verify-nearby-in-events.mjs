// NEARBY AGENTS RIGHT AFTER A DIVISION AND WHILE PAINTING.
//
// A Division Event and an agent Input Mapping run outside the agents' step, between two
// generations. They ask for nearby agents all the same: both daughters must be found, and
// agents that were moved by hand, or by an earlier call of the same event, must be found where
// they are now.
//
//   Get Nearby Agents, Get Agents In View, Sense Hemifield and Neighbour Density with a Radius,
//   run by the simulation worker itself, compared with a plain loop over all agents: JS and
//   WASM, synchronous and asynchronous, 2D and 3D, torus and bounded; events that leave the
//   agents where they are, that move them, and that make new ones.
//   Each control breaks the shipped source and must make the test fail.
//
// Run from the repo root:  node scripts/verify-nearby-in-events.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-near-'));
const ENTRY = `
import './src/simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { agentUsesDivisionSibling } from './src/modeler/vpl/compiler/divisionUse.ts';
`;
/** The worker, alone in its thread, optionally with in-memory source edits. */
async function load(edits) {
  const outfile = join(dir, 'worker.mjs'), applied = new Set();
  await build({
    banner: { js: 'globalThis.said = []; globalThis.self = { postMessage: m => globalThis.said.push(m) }; globalThis.tell = data => globalThis.self.onmessage({ data });' },
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /\.ts$/ }, ({ path }) => {
        let src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
        for (const e of edits.filter(x => path.replace(/\\/g, '/').endsWith(x.file))) {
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

const W = 20, H = 20, R = 2.5, HEADING = [1, 0.3, 0.2], HALF = 50, MOVE = 5;
const ATTRS = ['go', 'sibling', 'near', 'view', 'left', 'right', 'density'];

/** What an event does: it writes down who is near, then `then`: nothing, `move`s its agent, or `create`s one beside it. */
function modelOf({ d3, torus, sync, then }) {
  const D = d3 ? 8 : 1, nodes = [], edges = [];
  const node = (nodeType, config = {}) => { const id = `n${nodes.length}`; nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } }); return id; };
  const wire = (cat, a, out, b, into) => edges.push({ id: `e${edges.length}`, source: a, target: b, sourceHandle: `output_${cat}_${out}`, targetHandle: `input_${cat}_${into}` });
  const step = node('behaviourStep'), go = node('getCellAttribute', { attributeId: 'go' }), is = node('statement', { operation: '>', _port_y: '0' }), cond = node('conditional'), divide = node('divideAgent');
  wire('value', go, 'value', is, 'x'); wire('value', is, 'result', cond, 'condition'); wire('flow', step, 'do', cond, 'check'); wire('flow', cond, 'then', divide, 'do');
  const event = root => {
    let [at, out] = [root, 'do'];
    const flow = id => { wire('flow', at, out, id, 'do'); [at, out] = [id, 'next']; };
    const keep = (attributeId, from, port) => { const set = node('setAttribute', { attributeId, _port_value: '0' }); if (from) wire('value', from, port, set, 'value'); flow(set); };
    const count = (list, port) => { const n = node('arrayLength'); wire('value', list, port, n, 'array'); return n; };
    const eyes = halfAngle => ({ halfAngle, headingSource: 'wired', _port_radius: String(R), _port_headingX: String(HEADING[0]), _port_headingY: String(HEADING[1]), _port_headingZ: String(HEADING[2]) });
    if (nodes.find(n => n.id === root).data.nodeType === 'divisionEvent') { keep('go'); keep('sibling', root, 'siblingId'); }
    keep('near', count(node('getNearbyAgents', { _port_radius: String(R) }), 'agents'), 'length');
    keep('view', count(node('getAgentsInView', eyes(String(HALF))), 'agents'), 'length');
    const sides = node('senseHemifield', eyes('90'));
    keep('left', sides, 'leftCount'); keep('right', sides, 'rightCount');
    keep('density', node('neighbourDensity', { _port_radius: String(R) }), 'value');
    if (!then) return;
    const here = node('getSelfPosition'), x = node('arithmeticOperator', { operation: '+', _port_y: String(then === 'move' ? MOVE : 1) }), on = node(then === 'move' ? 'setAgentPosition' : 'createAgent', { _port_radius: '0.5' });
    wire('value', here, 'x', x, 'x'); wire('value', x, 'result', on, 'x'); wire('value', here, 'y', on, 'y'); if (d3) wire('value', here, 'z', on, 'z');
    if (then === 'move') wire('value', node('getSelfHandle'), 'handle', on, 'agentId');
    flow(on);
    if (then === 'create') { const add = node('addAgentToWorld'); wire('value', on, 'handle', add, 'handle'); flow(add); }
  };
  if (then !== 'create') event(node('divisionEvent')); // Create Agent does not work there
  event(node('agentInputMapping', { mappingId: 'paint' }));
  return {
    schemaVersion: 2,
    properties: { name: 'nearby in events', author: '', goal: '', description: '', topology: '2d-grid', boundaryTreatment: torus ? 'torus' : 'constant', updateMode: 'synchronous', gridWidth: W, gridHeight: H, gridDepth: D, dimension: d3 ? '3d' : '2d', useWasm: true, tags: [] },
    topologyMode: { gridCells: false, agents: true },
    centerBased: { enabled: true, maxAgents: 200, maxBonds: 0, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: R, agentUpdateMode: sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'off', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: false } },
    attributes: [], agentAttributes: ATTRS.map(id => ({ id, name: id, type: 'integer', defaultValue: '0', description: '', isModelAttribute: false })), bondAttributes: [],
    neighborhoods: [], mappings: [], agentMappings: [{ id: 'paint', name: 'paint', description: '', isAttributeToColor: false }], indicators: [], variables: [], agentVariables: [],
    graphNodes: [{ id: 's', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'step', config: {} } }], graphEdges: [], agentGraphNodes: nodes, agentGraphEdges: edges, overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}

/** Who is near agent `i`: a loop over all agents. */
function lookAround(agents, i, { d3, torus }) {
  const size = [W, H, 8], out = { near: 0, view: 0, left: 0, right: 0 };
  agents.forEach((other, j) => {
    if (j === i) return;
    const off = other.map((v, k) => { const d = v - agents[i][k]; return torus && Math.abs(d) > size[k] / 2 ? d - Math.sign(d) * size[k] : d; });
    const far = Math.hypot(...off);
    if (far > R) return;
    const heading = d3 ? HEADING : HEADING.slice(0, 2), along = off.reduce((s, v, k) => s + v * heading[k], 0) / Math.hypot(...heading);
    out.near++;
    if (along >= Math.cos(HALF * Math.PI / 180) * far) out.view++;
    if (along >= 0) out[heading[0] * off[1] - heading[1] * off[0] >= 0 ? 'left' : 'right']++;
  });
  return { ...out, density: out.near };
}

async function suite(edits, quick) {
  const M = await load(edits), { said, tell } = globalThis;
  let passed = 0;
  const failed = [];
  for (const d3 of [false, true]) for (const torus of [true, false]) for (const sync of [true, false]) for (const wasm of [false, true]) for (const then of ['', 'move', 'create']) {
    if (quick && (!sync || wasm)) continue;
    const o = { d3, torus, sync, then }, model = modelOf(o);
    const name = `${d3 ? '3D' : '2D'}, ${torus ? 'torus' : 'bounded'}, ${sync ? 'sync' : 'async'}, ${wasm ? 'WASM' : 'JS'}${then && `, the event can ${then}`}`;
    const check = (what, bad) => { if (bad) failed.push(`${what} (${name}) — ${bad}`); else passed++; };
    said.length = 0;
    const cells = M.compileGraph(model.graphNodes, model.graphEdges, model), js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0), w = M.compileAgentGraphWasmForModel(model), extras = M.buildAgentLayoutExtras(model);
    if (js.error || w.error) { check('compiles', js.error || w.error); continue; }
    tell({
      type: 'init', width: W, height: H, depth: d3 ? 8 : 1, attributes: [], agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: model.properties.boundaryTreatment, updateMode: 'synchronous', asyncScheme: 'cyclic',
      stepCode: cells.stepCode, inputColorCodes: [], outputMappingCodes: [], stopMessages: [], activeViewer: '', interactionTables: [], indicators: [], viewerIds: {}, useWasm: false, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: false,
      agents: true, gridCells: false, centerBased: model.centerBased, agentBehaviourCode: js.behaviourCode, agentDivisionCode: js.divisionCode, agentOutputMappingCodes: [], agentInputMappingCodes: js.inputMappingCodes,
      agentFieldGates: extras.fieldGates, agentBondReqSlots: 1, agentDividePartitions: js.dividePartitions, agentUsesDivisionSibling: M.agentUsesDivisionSibling(model), agentUsesDivisionRequests: false,
      agentTarget: wasm ? 'wasm' : 'js', agentWasmBytes: w.bytes, agentWasmViewerGuardIds: w.viewerGuardIds, agentLayoutExtras: extras,
      agentWasmLayoutSig: { maxHashBins: w.layout.maxHashBins, totalBytes: w.layout.totalBytes, scratchBytes: w.layout.scratchBytes },
    });
    await new Promise(done => setTimeout(done, 30)); // the WASM module arrives later
    /** Where every agent is, and what it knows. */
    const now = () => {
      tell({ type: 'getState' });
      const { agents } = said.findLast(m => m.type === 'state');
      const of = b => new Float64Array(b), x = of(agents.x), y = of(agents.y), z = d3 ? of(agents.z) : null;
      return { at: [...x].map((v, i) => (d3 ? [v, y[i], z[i]] : [v, y[i]])), attrs: Object.fromEntries(ATTRS.map(a => [a, [...new Int32Array(agents.attrs[a].buffer)]])) };
    };
    /** The calls of an event in their order, against `before`, where everybody was at the start. */
    const compare = (what, before, order, after) => {
      const at = before.map(p => [...p]);
      let bad = '', most = 0;
      for (const i of order) {
        const want = lookAround(at, i, o);
        most = Math.max(most, want.near);
        for (const [k, v] of Object.entries(want)) if (after.attrs[k][i] !== v) bad ||= `agent ${i}: ${k} = ${after.attrs[k][i]}, want ${v}`;
        if (then === 'move') at[i][0] += MOVE;
        if (then === 'create') at.push([at[i][0] + 1, ...at[i].slice(1)]);
      }
      check(what, bad || (most < 3 ? 'the test itself: nobody is near anybody' : ''));
      check(`${what}: where all are afterwards`, JSON.stringify(at) === JSON.stringify(after.at) ? '' : 'other places');
    };
    // Close to both ends of the world, and far enough from the right end to move.
    const agents = Array.from({ length: 50 }, (_, i) => ({ x: ((i * 7.13) % 14) + 0.2, y: (i * 11.71) % 19.9, z: d3 ? (i * 3.37) % 7.9 : 0, radius: 0.5 }));
    tell({ type: 'seedAgents', agents, activeViewer: '' });
    const mothers = agents.map((_, i) => i).filter(i => i % 3 === 0);
    tell({ type: 'paintAgents', ids: mothers, sets: [{ attrId: 'go', value: 1 }], torus, activeViewer: '' });
    tell({ type: 'step', count: 1, activeViewer: '', reqId: 1 });
    let after = now();
    if (then !== 'create') {
      const order = mothers.flatMap(m => [m, after.attrs.sibling[m]]);
      check('every mother has two daughters', order.length === 2 * mothers.length && after.at.length === 50 + mothers.length ? '' : `${after.at.length} agents`);
      const born = after.at.map((p, i) => (then === 'move' && order.includes(i) ? [p[0] - MOVE, ...p.slice(1)] : p));
      compare('Division Event', born, order, { ...after, at: then === 'move' ? born.map((p, i) => (order.includes(i) ? [p[0] + MOVE, ...p.slice(1)] : p)) : after.at });
    }
    // Moved by hand after the step: the index of the step is wrong now.
    const moves = after.at.map((p, id) => ({ id, x: ((p[0] * 3) % 14) + 0.1, y: (p[1] * 5) % 19.9, ...(d3 && { z: (p[2] * 3) % 7.9 }) }));
    tell({ type: 'moveAgents', moves, torus, activeViewer: '' });
    const before = now().at, painted = before.map((_, i) => i).filter(i => i % 2 === 0).reverse();
    tell({ type: 'paintAgentsColor', ids: painted, values: [0, 0, 0], mappingId: 'paint', activeViewer: '' });
    after = now();
    compare('Input Mapping', before, painted, after);
    const errors = said.filter(m => m.type === 'error' || m.type === 'agentOverflow').map(m => m.message);
    check('no message', errors[0]);
    tell({ type: 'getDiagnostics' });
    const engine = said.findLast(m => m.type === 'diagnostics').engine.agents;
    check('the engine', engine === (wasm ? 'wasm' : 'js') ? '' : `it runs on ${engine}`);
  }
  return { passed, failed };
}

const WORKER = 'src/simulator/engine/sim.worker.ts', ABI = 'src/modeler/vpl/compiler/agentAbi.ts';
const breaks = (what, hits, file, from, to) => ({ what, hits, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('a division uses the index of the step', 'Division Event', WORKER, "  if (nearby === 'hash') indexAgentsNow(s);\n", ''),
  breaks('painting uses the index of the step', 'Input Mapping', WORKER, "  if (im.nearby === 'hash' && targets.length > 0) indexAgentsNow(s);\n", ''),
  breaks('an event that moves agents trusts the index', 'Input Mapping', WORKER, '/_agentX\\[\\w+\\] = |_agentAddToWorld\\(/', '/_agentAddToWorld\\(/'),
  breaks('an event that creates agents trusts the index', 'Input Mapping', WORKER, '/_agentX\\[\\w+\\] = |_agentAddToWorld\\(/', '/_agentX\\[\\w+\\] = /'),
  breaks('the bins are smaller than the radius', 'Input Mapping', WORKER, "indexAgentsNow(s: AgentStore): void {\n  currentAgentHash = buildSpatialHash(s, Math.max(1e-3, agentBinEdges(s).binEdge)", "indexAgentsNow(s: AgentStore): void {\n  currentAgentHash = buildSpatialHash(s, 1"),
  breaks('the index has no third dimension', 'Division Event', ABI, '...(is3d ? HASH_FIELDS_3D : [])', ''),
];

const only = process.argv.find(a => a.startsWith('--control='))?.slice(10);
if (only !== undefined) { // each in a process of its own: a worker keeps its state
  const c = CONTROLS[+only], r = await suite(c.edits, true), hit = r.failed.filter(f => f.startsWith(c.hits));
  console.log(hit.length > 0 && r.passed > 0 ? `  ok  control: ${c.what} ⇒ ${hit.length} checks FAIL` : `FAIL  control: ${c.what} ⇒ ${r.passed} passed, ${r.failed[0] ?? 'none failed'}`);
  rmSync(dir, { recursive: true, force: true });
  process.exit(hit.length > 0 && r.passed > 0 ? 0 : 1);
}
const r = await suite([], false);
rmSync(dir, { recursive: true, force: true });
for (const f of r.failed) console.log(`FAIL  ${f}`);
console.log(`${r.passed} checks passed, ${r.failed.length} failed`);
let bad = r.failed.length;
for (let i = 0; i < CONTROLS.length; i++) {
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), `--control=${i}`], { cwd: ROOT, encoding: 'utf8' });
  process.stdout.write(run.stdout + run.stderr);
  if (run.status !== 0) bad++;
}
console.log(bad === 0 ? 'NEARBY IN EVENTS ✓' : `${bad} PROBLEM(S)`);
process.exit(bad === 0 ? 0 : 1);
