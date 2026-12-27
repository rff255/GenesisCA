// KELP WAR WITH A STATE MACHINE — equal to the shipped Kelp War, cell by cell.
//
// The rule of the shipped model is written again as a state diagram (kelp-war-machine.mjs).
// Three calculations run side by side and must agree on every cell after EVERY generation:
//   the shipped rule   its own graph, through the shipped compiler
//   the machine        the diagram, through the shipped compiler
//   the plain rule     below, a page of JavaScript that uses nothing of the app
// The rule draws random numbers, so the row of random numbers must agree too: one draw more
// or less in one cell would shift all cells after it. On WebGPU each cell has its own row,
// so there every cell's row is compared. JS and WebAssembly draw from one row, WebGPU does
// not: across those two groups only the rules can be equal, never the boards.
//
//   A — the shipped start, 1000 generations: JS and WASM.
//   B — random boards of several sizes and settings, 1000 generations each: JS and WASM, and
//       asynchronous updates.
//   C — WebGPU: the shader itself, run by wgsl-on-cpu.mjs, against the shipped rule's shader
//       and the plain rule. (--write <dir> writes both models for a run on a real card.)
//   D — every arrow fired, every state was left and stayed in: nothing above was idle.
//   Z — NEGATIVE CONTROLS, always run: a small change of the diagram, or of how a machine is
//       compiled, must make the comparison fail.
//
// Run from the repo root:  node scripts/verify-kelp-war-machine.mjs
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHIPPED, kelpWarMachine } from './kelp-war-machine.mjs';
import { shaderOnCpu } from './wgsl-on-cpu.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-kelp-'));
const ENTRY = `
export { compileGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
`;
let bundles = 0;
/** The shipped modules, optionally with an edit of stateMachines.ts in memory. */
async function load(from, to) {
  const outfile = join(dir, `bundle${bundles++}.mjs`);
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: from === undefined ? [] : [{ name: 'mutate', setup: b => b.onLoad({ filter: /[\\/]compiler[\\/]stateMachines\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
      if (!source.includes(from)) throw new Error(`mutation anchor is gone: ${from}`);
      return { contents: source.split(from).join(to), loader: 'ts' };
    }) }],
  });
  return import(pathToFileURL(outfile).href);
}

let passed = 0, failed = 0;
const check = (what, problem) => { if (problem) { failed++; console.log(`FAIL  ${what} — ${problem}`); } else { passed++; console.log(`  ok  ${what}`); } };

// ---------------------------------------------------------------------------
// The plain rule
// ---------------------------------------------------------------------------
const [EMPTY, WASTE, RED, BLUE, DISPUTED] = [0, 1, 2, 3, 4], NAMES = ['Empty', 'Waste', 'Red', 'Blue', 'Disputed'];
/** The next state. `draw()` gives the next random number, from 0 up to 1. */
function next(self, waste, red, blue, needed, draw) {
  const integer = (min, max) => min + Math.floor(draw() * (max - min + 1));
  const oneOf = (...options) => options[integer(0, options.length - 1)];
  if (self === EMPTY) {
    if (blue === 0) return red === needed.red ? RED : EMPTY;
    if (red === 0) return blue === needed.blue ? BLUE : EMPTY;
    return DISPUTED;
  }
  if (self === WASTE) return (red > 4 && red > blue) || (red > 3 && blue === 0) ? oneOf(WASTE, EMPTY) : WASTE;
  if (self === RED) {
    if (red + integer(0, 1) > 6) return draw() < 0.5 ? RED : EMPTY;
    return blue > red + waste ? BLUE : RED;
  }
  if (self === BLUE) {
    if (blue + integer(0, 1) > 7) return oneOf(BLUE, EMPTY);
    if (red === 0) { const unlucky = draw() < 0.01; return blue > 4 && unlucky ? WASTE : BLUE; }
    return red + waste > blue ? RED : BLUE;
  }
  if (self !== DISPUTED) return self;
  const defence = blue + integer(0, 1) + integer(1, 2);
  return red > defence ? RED : red < defence ? BLUE : oneOf(RED, BLUE, EMPTY);
}
/** One row of random numbers for everybody, as on JS and WebAssembly … */
const sharedRow = seed => { let s = seed >>> 0; return { draw: () => { s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0; return s / 4294967296; }, now: () => s }; };
/** … and the generator that every cell has for itself on WebGPU. */
const ownRow = (rows, i) => () => {
  let s = (Math.imul(rows[i] + 1, 747796405) + 2891336453) >>> 0;
  s = Math.imul((s >>> ((s >>> 28) + 4)) ^ s, 277803737) >>> 0;
  rows[i] = ((s >>> 22) ^ s) >>> 0;
  return Math.fround(Math.fround(rows[i]) / 4294967296);
};

const MOORE = [[-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1]];
const neighbours = (W, H) => Int32Array.from(Array.from({ length: W * H }, (_, i) => MOORE.map(([dr, dc]) => ((Math.floor(i / W) + dr + H) % H) * W + ((i % W + dc + W) % W))).flat());
/** `changes[from][to]` counts what happened, for section D. */
function plainStep(read, write, nbr, needed, drawOf, changes) {
  for (let i = 0; i < read.length; i++) {
    const n = [0, 0, 0, 0, 0];
    for (let k = i * 8; k < i * 8 + 8; k++) n[read[nbr[k]]]++;
    const self = read[i], to = next(self, n[WASTE], n[RED], n[BLUE], needed, drawOf(i));
    changes[self][to]++;
    write[i] = to;
  }
}

// ---------------------------------------------------------------------------
// The compiled rules. Each gives `run(generation)` → { board, row(s) }.
// ---------------------------------------------------------------------------
const attrOf = (model, name) => model.attributes.find(a => a.name === name).id;
const sized = (model, { W, H, sync }) => ({ ...model, properties: { ...model.properties, gridWidth: W, gridHeight: H, updateMode: sync ? 'synchronous' : 'asynchronous', asyncScheme: 'cyclic' } });

function onJs(M, given, o) {
  const model = sized(given, o), N = o.W * o.H, state = attrOf(model, 'State');
  const { stepCode, error } = M.compileGraph(model.graphNodes, model.graphEdges, model);
  if (error) throw new Error(`JS: ${error}`);
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(stepCode)[1].split(',').map(s => s.trim()).filter(Boolean), fn = (0, eval)(stepCode);
  let read = o.board.slice(), write = o.sync ? o.board.slice() : read;
  const row = Uint32Array.of(o.seed), order = Int32Array.from({ length: N }, (_, i) => i);
  const bag = {
    total: N, W: o.W, H: o.H, D: 1, WH: N, modelAttrs: { [attrOf(model, 'Red Factor')]: o.needed.red, [attrOf(model, 'Blue Factor')]: o.needed.blue }, colors: new Uint8ClampedArray(N * 4),
    activeViewer: '', _indicators: [], _linkedResults: {}, _rngState: row, _stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(N), glyphColors: new Uint32Array(N), order, _skipped: new Uint8Array(N),
    [`nIdx_${model.neighborhoods[0].id}`]: o.nbr, [`nSz_${model.neighborhoods[0].id}`]: 8,
  };
  return g => {
    Object.assign(bag, { [`r_${state}`]: read, [`w_${state}`]: write, _generation: g });
    fn(...params.map(p => { if (!(p in bag)) throw new Error(`the test has no "${p}"`); return bag[p]; }));
    const board = write;
    if (o.sync) [read, write] = [write, read];
    return { board, rows: row };
  };
}

async function onWasm(M, given, o) {
  const model = sized(given, o), N = o.W * o.H, state = attrOf(model, 'State'), layout = M.computeLayoutFromModel(model);
  const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
  if (wasm.error) throw new Error(`WASM: ${wasm.error}`);
  const mem = new WebAssembly.Memory({ initial: Math.max(wasm.minMemoryPages ?? 0, layout.pages) }), { pow, exp, log, sin, cos, tan, tanh } = Math;
  const { instance } = await WebAssembly.instantiate(wasm.bytes, { env: { mem, pow, exp, log, sin, cos, tan, tanh, fmod: (a, b) => a % b } });
  new Int32Array(mem.buffer, layout.nbrIndexOffset[model.neighborhoods[0].id], N * 8).set(o.nbr);
  new Int32Array(mem.buffer, layout.orderOffset, N).set(Int32Array.from({ length: N }, (_, i) => i));
  for (const [name, v] of [['Red Factor', o.needed.red], ['Blue Factor', o.needed.blue]]) new Float64Array(mem.buffer, layout.modelAttrOffset[attrOf(model, name)], 1)[0] = v;
  const row = new Uint32Array(mem.buffer, layout.rngStateOffset, 1), read = new Int32Array(mem.buffer, layout.attrReadOffset[state], N), write = new Int32Array(mem.buffer, layout.attrWriteOffset[state], N);
  row[0] = o.seed;
  read.set(o.board);
  return () => { instance.exports.step(N); if (o.sync) read.set(write); return { board: write, rows: row }; };
}

function onWebgpu(M, given, o) {
  const model = sized(given, o), N = o.W * o.H;
  const gpu = M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  if (gpu.error) throw new Error(`WebGPU: ${gpu.error}`);
  const { layout } = gpu, words = Math.max(...layout.attrs.map(a => a.wordOffset)) + N, at = layout.attrs[0].wordOffset;
  const attrsRead = new Uint32Array(words), attrsWrite = new Uint32Array(words), rngState = o.rows.slice();
  // The shader sees the model attributes as vectors of four.
  const modelAttrs = Array.from({ length: layout.modelAttrsBytes / 16 }, () => ({ x: 0, y: 0, z: 0, w: 0 }));
  for (const [name, v] of [['Red Factor', o.needed.red], ['Blue Factor', o.needed.blue]]) { const at = layout.modelAttrOffset[attrOf(model, name)] / 4; modelAttrs[at >> 2]['xyzw'[at & 3]] = v; }
  attrsRead.set(o.board, at);
  const cell = shaderOnCpu(gpu.shaderCode, gpu.entryPoints.step, {
    attrsRead, attrsWrite, indicators: new Uint32Array(8), rngState, control: { activeViewer: 0 }, colors: new Uint32Array(N), modelAttrs,
    nbrOffsets: layout.nbrs.flatMap(n => n.coords.flat()), varAux: [], glyphCodes: new Uint32Array(N), glyphColors: new Uint32Array(N),
  });
  const board = attrsWrite.subarray(at, at + N);
  return () => { for (let i = 0; i < N; i++) cell(i); attrsRead.set(attrsWrite); return { board, rows: rngState }; };
}

// ---------------------------------------------------------------------------
const differ = (a, b) => { for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return i; return a.length === b.length ? -1 : b.length; };
const noChanges = () => NAMES.map(() => NAMES.map(() => 0));

/** Run the three side by side; '' when all is equal, else where they part. */
async function compare(M, shipped, machine, engine, o, generations, changes = noChanges(), last = noChanges()) {
  const start = { ...o, nbr: neighbours(o.W, o.H) }, N = o.W * o.H;
  const make = { js: onJs, wasm: onWasm, webgpu: onWebgpu }[engine];
  if (engine === 'webgpu') start.rows = Uint32Array.from({ length: N }, (_, i) => Math.imul(i + 1, 2654435761) >>> 0);
  const rules = [['the shipped rule', await make(M, shipped, start)], ['the machine', await make(M, machine, start)]];
  let read = o.board.slice(), write = o.sync ? o.board.slice() : read;
  const row = sharedRow(o.seed), rows = start.rows?.slice(), drawOf = rows ? i => ownRow(rows, i) : () => row.draw;
  for (let g = 0; g < generations; g++) {
    plainStep(read, write, start.nbr, o.needed, drawOf, g < generations - 1 ? changes : last);
    const wantRows = rows ?? [row.now()];
    for (const [name, step] of rules) {
      const got = step(g), cell = differ(got.board, write);
      if (cell >= 0) return `${engine}, generation ${g + 1}, cell ${cell}: ${name} says ${NAMES[got.board[cell]]}, the plain rule ${NAMES[write[cell]]}`;
      if (differ(got.rows, wantRows) >= 0) return `${engine}, generation ${g + 1}: ${name} drew another number of random numbers`;
    }
    if (o.sync) [read, write] = [write, read];
  }
  return '';
}

const shippedFile = JSON.parse(readFileSync(SHIPPED, 'utf8'));
const machineFile = await kelpWarMachine(shippedFile);
const writeTo = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
if (writeTo) {
  mkdirSync(writeTo, { recursive: true });
  writeFileSync(join(writeTo, 'kelp-shipped.json'), JSON.stringify(shippedFile));
  writeFileSync(join(writeTo, 'kelp-machine.json'), JSON.stringify(machineFile));
}
const M = await load();
const shipped = M.migrateForHarness(shippedFile), machine = M.migrateForHarness(machineFile);

const saved = Buffer.from(shippedFile.simulationState.attributes[attrOf(shippedFile, 'State')].data, 'base64');
const shippedBoard = { W: 300, H: 300, sync: true, seed: 20260526, needed: { red: 2, blue: 3 }, board: new Int32Array(saved.buffer.slice(saved.byteOffset, saved.byteOffset + saved.length)) };
/** Each state equally often, or mostly empty: the kelps then meet at different times. */
const randomBoard = (W, H, seed, needed, empty = 0.2, sync = true) => {
  const { draw } = sharedRow(seed);
  return { W, H, sync, seed: seed * 7919, needed, board: Int32Array.from({ length: W * H }, () => (draw() < empty ? EMPTY : 1 + Math.floor(draw() * 4))) };
};
const BOARDS = {
  'random board, shipped settings': randomBoard(80, 60, 11, { red: 2, blue: 3 }),
  'random board, mostly empty': randomBoard(64, 64, 12, { red: 2, blue: 3 }, 0.9),
  'random board, Red 3 and Blue 2': randomBoard(61, 47, 13, { red: 3, blue: 2 }, 0.8),
  'random board, both 0: empty cells grow by themselves': randomBoard(40, 40, 14, { red: 0, blue: 0 }, 0.9),
  'random board, Red 1 and Blue 1': randomBoard(3, 50, 15, { red: 1, blue: 1 }, 0.95),
};
const LONG = 1000, changes = noChanges(), last = noChanges();

const began = performance.now();
check(`A the shipped start (300 × 300), ${LONG} generations, JS`, await compare(M, shipped, machine, 'js', shippedBoard, LONG, changes, last));
check(`A the shipped start (300 × 300), ${LONG} generations, WASM`, await compare(M, shipped, machine, 'wasm', shippedBoard, LONG));
for (const [name, o] of Object.entries(BOARDS)) for (const engine of ['js', 'wasm']) {
  check(`B ${name}, ${LONG} generations, ${engine}`, await compare(M, shipped, machine, engine, o, LONG, changes));
}
for (const engine of ['js', 'wasm']) check(`B asynchronous, one cell after the other, ${LONG} generations, ${engine}`, await compare(M, shipped, machine, engine, { ...BOARDS['random board, shipped settings'], sync: false }, LONG));
for (const [name, o] of Object.entries(BOARDS)) check(`C ${name}, ${LONG} generations, the WebGPU shader`, await compare(M, shipped, machine, 'webgpu', o, LONG, changes));

const busy = last.flatMap((row, a) => row.filter((_, b) => a !== b)).reduce((x, y) => x + y);
check(`D the shipped board is still busy at the end: ${busy} cells changed in generation ${LONG}`, busy > 1000 ? '' : 'hardly anything happened');
const ARROWS = [[EMPTY, RED], [EMPTY, BLUE], [EMPTY, DISPUTED], [WASTE, EMPTY], [RED, EMPTY], [RED, BLUE], [BLUE, EMPTY], [BLUE, WASTE], [BLUE, RED], [DISPUTED, RED], [DISPUTED, BLUE], [DISPUTED, EMPTY]];
for (const [from, to] of ARROWS) check(`D ${NAMES[from]} → ${NAMES[to]} fired ${changes[from][to]} times`, changes[from][to] > 0 ? '' : 'never');
check('D nothing else happened', NAMES.flatMap((_, a) => NAMES.map((_, b) => [a, b])).filter(([a, b]) => a !== b && changes[a][b] > 0 && !ARROWS.some(([x, y]) => x === a && y === b)).map(([a, b]) => `${NAMES[a]} → ${NAMES[b]}`).join());

// ---------------------------------------------------------------------------
// Z. A small change must be seen
// ---------------------------------------------------------------------------
const broken = change => { const m = structuredClone(machine), d = m.attributes.find(a => a.diagram).diagram; change(d, m); return m; };
const checkOf = (m, d, arrow) => m.macroDefs.find(x => x.owner.role === 'check' && x.owner.elementId === d.arrows[arrow].id);
const nodeOf = (def, type, k = 0) => def.nodes.filter(n => n.data.nodeType === type)[k];
const CONTROLS = {
  'an empty cell beside blue also turns red': d => { d.arrows[0].check.expression = 'red == needed'; },
  'blue grows without the test for blue > 0': d => { d.arrows[1].check.expression = 'red == 0 AND blue == needed'; },
  'the arrows of Empty are lost': d => { d.arrows = d.arrows.filter(a => a.check.kind !== 'formula'); },
  'waste needs one red more': (d, m) => { nodeOf(checkOf(m, d, 3), 'statement').data.config._port_y = '5'; },
  'a crowded red is lucky a little more often': (d, m) => { nodeOf(checkOf(m, d, 4), 'getRandom', 1).data.config._port_probability = '0.501'; },
  'a red cell never turns blue': d => { d.arrows.splice(5, 1); },
  'blue dies twice as often': (d, m) => { nodeOf(checkOf(m, d, 6), 'getRandom', 2).data.config._port_probability = '0.02'; },
  'the two last ways out of Disputed are swapped': d => { const [, x, y] = d.arrows[7].exits; [x.to, y.to] = [y.to, x.to]; },
  'one draw more: a formula reads all its inputs': d => { d.arrows[0].check.inputs.push({ name: 'luck', kind: 'random', min: '0', max: '1' }); },
};
const ENGINE = {
  'an arrow does not set the state': ["b.value(b.read(v.to), set, 'value');", ''],
  'no arrow is ever taken': ['return b.all([b.store(v.choice, n + 1), b.store(v.to, to)]);', 'return b.store(v.to, to);'],
  'every exit leads where the first one does': ['const to = arrivalOption(d, x.to);', 'const to = arrivalOption(d, arrow.exits[0]!.to);'],
};
// Every arrow is busy on these two within a few generations; the shipped factors would hide the test for blue > 0.
const small = [BOARDS['random board, shipped settings'], BOARDS['random board, both 0: empty cells grow by themselves'], { ...BOARDS['random board, shipped settings'], needed: { red: 2, blue: 0 } }];
for (const [name, change] of [...Object.entries(CONTROLS), ...Object.entries(ENGINE)]) {
  const other = Array.isArray(change) ? await load(...change) : M, model = Array.isArray(change) ? machine : broken(change);
  const missed = [];
  for (const engine of ['js', 'wasm', 'webgpu']) {
    let seen = '';
    for (const o of small) seen ||= await compare(other, shipped, model, engine, o, 60);
    if (!seen.includes('the machine')) missed.push(`${engine}: ${seen || 'still equal'}`);
  }
  check(`Z control: ${name} ⇒ the comparison fails`, missed.join('; '));
}
rmSync(dir, { recursive: true, force: true });
console.log(`${passed} checks passed, ${failed} failed, ${Math.round((performance.now() - began) / 1000)} s`);
console.log(failed === 0 ? 'KELP WAR ✓ — the machine and the shipped rule are equal cell by cell' : 'FAILED');
process.exit(failed === 0 ? 0 : 1);
