// The asynchronous cell step in the simulation WORKER itself: which cell comes when, and
// which random numbers it gets, for a given seed.
//
//   node scripts/verify-async-order.mjs
//
// Every cell writes down its place in the visit order and a number at random. The expected
// boards come from this file's own copy of the generator and of the shuffle, never from an
// engine. Run three ways: JS, JS while a WASM module is loaded too, and WASM. Then Snake, as
// the app loads it, from a random board: all three must agree.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = `import './src/simulator/engine/sim.worker.ts';
export { compileGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { hasGlyphsInModel } from './src/modeler/vpl/compiler/glyphsUsage.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
export { migrateSetCellLooksNodes } from './src/model/setCellLooksMigration.ts';`;
const dir = mkdtempSync(join(tmpdir(), 'gca-async-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

let loads = 0;
/** The worker of its own, with one place in its source changed if asked for. */
async function load([from, to] = []) {
  const outfile = join(dir, `w${loads++}.mjs`);
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error',
    banner: { js: 'globalThis.workerSays = []; globalThis.self = { postMessage: m => globalThis.workerSays.push(m) }; globalThis.tellWorker = data => globalThis.self.onmessage({ data });' },
    plugins: [{ name: 'mutate', setup: b => b.onLoad({ filter: /sim\.worker\.ts$/ }, ({ path }) => {
      const text = readFileSync(path, 'utf8');
      if (from && !text.includes(from)) throw new Error(`mutation anchor is gone: ${from}`);
      return { contents: from ? text.replace(from, () => to) : text, loader: 'ts' };
    }) }],
  });
  return import(pathToFileURL(outfile).href);
}

const WAYS = { JS: [false, false], 'JS with a WASM module loaded': [false, true], WASM: [true, true] };
const SEED = 20261227;
/** `gens` generations from `start`, one Int32Array per attribute and generation. */
async function run(M, model, [useWasm, sendWasm], start, gens) {
  const { workerSays, tellWorker } = globalThis, { gridWidth: W, gridHeight: H, gridDepth: D, boundaryTreatment, updateMode, asyncScheme } = model.properties;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model), wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model));
  if (js.error || wasm.error) throw new Error(js.error || wasm.error);
  const activeViewer = model.mappings.find(m => m.isAttributeToColor).id;
  const reach = type => workerSays.findLast(m => m.type === type) ?? (() => { throw new Error(`the worker did not say ${type}`); })();
  workerSays.length = 0;
  tellWorker({
    type: 'init', width: W, height: H, depth: D, attributes: model.attributes, agentAttributes: [], neighborhoods: model.neighborhoods, boundaryTreatment, updateMode, asyncScheme,
    stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, inputColorCodes: js.inputColorCodes, outputMappingCodes: js.outputMappingCodes, stopMessages: [], activeViewer, interactionTables: [], indicators: model.indicators,
    ...(sendWasm && { wasmStepBytes: wasm.bytes, wasmMinPages: wasm.minMemoryPages, wasmExports: wasm.exports, viewerIds: wasm.viewerIds }),
    useWasm, useWebGPU: false, webgpuStopCheckInterval: 1, hasGlyphs: M.hasGlyphsInModel(model), agents: false, gridCells: true,
  });
  await new Promise(done => setTimeout(done, 100)); // the module arrives later
  tellWorker({ type: 'getDiagnostics' });
  if (reach('diagnostics').engine.grid !== (useWasm ? 'wasm' : 'js')) throw new Error(`runs on ${reach('diagnostics').engine.grid}`);
  tellWorker({ type: 'loadState', reqId: 1, width: W, height: H, depth: D, modelAttrs: {}, colors: new Uint8ClampedArray(W * H * D * 4).buffer, activeViewer, attributes: Object.fromEntries(Object.entries(start).map(([id, v]) => [id, { type: 'integer', buffer: v.slice().buffer }])) });
  tellWorker({ type: 'setRngSeed', seed: SEED });
  return Array.from({ length: gens }, (_, g) => {
    tellWorker({ type: 'step', count: 1, activeViewer, reqId: 2 + g });
    tellWorker({ type: 'getState' });
    return Object.fromEntries(Object.keys(start).map(id => [id, new Int32Array(reach('state').attributes[id].buffer)]));
  });
}
const differs = (got, want) => {
  for (const [g, board] of want.entries()) for (const id in board) for (let i = 0; i < board[id].length; i++) if (got[g][id][i] !== board[id][i]) return `generation ${g + 1}, cell ${i}, ${id} = ${got[g][id][i]}, want ${board[id][i]}`;
  return '';
};

/** Every cell: count `n` up, keep it as `place`, keep a number from 0 to 999 as `drawn`. */
function placesModel(M, asyncScheme, d3) {
  const node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
  const wire = (cat, a, out, b, into) => ({ id: `${a}${b}${into}`, source: a, target: b, sourceHandle: `output_${cat}_${out}`, targetHandle: `input_${cat}_${into}` });
  const attr = id => ({ id, name: id, type: 'integer', defaultValue: '0', description: '', isModelAttribute: false });
  return M.migrateForHarness({
    schemaVersion: 2, properties: { name: 'places', updateMode: 'asynchronous', asyncScheme, gridWidth: 9, gridHeight: 7, dimension: d3 ? '3d' : '2d', gridDepth: d3 ? 3 : 1, boundaryTreatment: 'torus', tags: [] },
    attributes: [attr('place'), attr('drawn')], neighborhoods: [], variables: [], macroDefs: [],
    mappings: [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }],
    indicators: [{ id: 'n', name: 'n', kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', watched: true }],
    graphNodes: [node('step', 'step'), node('up', 'updateIndicator', { indicatorId: 'n', operation: 'increment', _port_value: '1' }), node('n', 'getIndicator', { indicatorId: 'n' }), node('place', 'setAttribute', { attributeId: 'place' }),
      node('r', 'getRandom', { randomType: 'integer', _port_min: '0', _port_max: '999' }), node('drawn', 'setAttribute', { attributeId: 'drawn' }), node('look', 'outputMapping', { mappingId: 'look' })],
    graphEdges: [wire('flow', 'step', 'do', 'up', 'do'), wire('flow', 'up', 'next', 'place', 'do'), wire('flow', 'place', 'next', 'drawn', 'do'), wire('value', 'n', 'value', 'place', 'value'), wire('value', 'r', 'value', 'drawn', 'value')],
  });
}
/** What that must give, from the seed alone. */
function places(asyncScheme, N, gens) {
  let s = SEED;
  const random = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32; };
  const order = Array.from({ length: N }, (_, i) => i), board = { place: new Int32Array(N), drawn: new Int32Array(N) };
  return Array.from({ length: gens }, () => {
    if (asyncScheme === 'random-order') for (let i = N - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    else for (let i = 0; i < N; i++) order[i] = Math.floor(random() * N);
    order.forEach((cell, k) => { board.place[cell] = k + 1; board.drawn[cell] = Math.floor(random() * 1000); });
    return structuredClone(board);
  });
}

async function suite(M, report) {
  for (const scheme of ['random-order', 'random-independent']) for (const d3 of [false, true]) {
    const model = placesModel(M, scheme, d3), N = 9 * 7 * (d3 ? 3 : 1), want = places(scheme, N, 5);
    for (const [way, how] of Object.entries(WAYS)) report(`${scheme}, ${d3 ? '3D' : '2D'}, ${way}`, differs(await run(M, model, how, { place: new Int32Array(N), drawn: new Int32Array(N) }, 5), want));
  }
  let snake = JSON.parse(readFileSync(join(ROOT, 'public/models/snake.gcaproj'), 'utf8'));
  snake = M.migrateForHarness({ ...snake, ...M.migrateSetCellLooksNodes(snake.graphNodes, snake.graphEdges, snake.macroDefs) });
  Object.assign(snake.properties, { gridWidth: 40, gridHeight: 30 });
  let s = 7;
  const upTo = n => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n; };
  const values = { tag: () => upTo(5), integer: () => upTo(6), neighborIndex: () => [-65536, 65535, 1, 65536][upTo(4)] }; // north, west, east, south
  const start = Object.fromEntries(snake.attributes.filter(a => !a.isModelAttribute).map(a => [a.id, Int32Array.from({ length: 1200 }, values[a.type])]));
  const boards = [];
  for (const how of Object.values(WAYS)) boards.push(await run(M, snake, how, start, 60));
  const [first, ...others] = boards;
  const moving = first.filter((b, g) => g > 0 && differs([b], [first[g - 1]])).length;
  report('Snake moves', moving > 50 ? '' : `only in ${moving} generations`);
  others.forEach((got, k) => report(`Snake from a random board, ${Object.keys(WAYS)[k + 1]} as on JS`, differs(got, first)));
}

let failed = 0, passed = 0;
await suite(await load(), (what, problem) => { if (problem) { failed++; console.log(`✗ ${what}: ${problem}`); } else passed++; });
for (const [what, from, to] of [
  ['the order is drawn from the numbers of an engine that does not run', '(rngCellView && useWasm && wasmStepFn)', '(rngCellView && wasmStepFn)'],
  ['the order is drawn from numbers that WASM does not use', '(rngCellView && useWasm && wasmStepFn)', '(false && rngCellView)'],
  ['the order is not drawn again', "if (asyncScheme === 'random-order') {", 'if (false) {'],
]) {
  let hit = '';
  await suite(await load([from, to]), (name, problem) => { hit ||= problem && `${name}: ${problem}`; });
  console.log(hit ? `✓ control: ${what} → ${hit}` : `✗ control: ${what} — NOT CAUGHT`);
  if (!hit) failed++;
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
