// WHEN A VALUE IS READ — the compiled rule against an INDEPENDENT interpreter: where flow
// wires meet, and where one Get Variable is used before and after its variable was set.
//
// WHY THIS EXISTS: when two flow wires lead into one node, the compilers write that node
// once per path, but they used to compute a value it reads only once, before the paths
// split. `if A > 0 then v = 1 else v = 2`, both leading to one Set Attribute that stores
// v, stored the v from BEFORE the branches, on every engine, with no error. A parity test
// cannot see that: every engine was wrong alike. The same without a meeting point: v = 7,
// store v in A, v = 5, store v in B gave B the 7 on JS and the 5 on WASM.
//
// A rule is written once as a small program. `modelOf` draws it as a graph, `interpret`
// runs the program itself, one statement after another. They share nothing else.
//
//   A — hand-written rules: branches, switches, loops, nested meeting points; scalar and
//       array variables, attributes written and read again, lists of nearby agents; one
//       node used at several moments; For Each over a list that its body changes.
//   B — random rules, fixed seed.
//       A and B under every root a rule can start from, cells and agents, synchronous
//       and asynchronous, 2D and 3D, on JS and, where the root runs on it, WASM and
//       WebGPU (Generation Step, Behaviour Step). The shader runs in Node, by a
//       translation (wgsl-on-cpu.mjs); on a real card with --write.
//   C — chance: a rule with a meeting point against the same rule drawn out by hand, same
//       seed. Set Indicator + Get Indicator too: whatever they do, they do it alike.
//   D — what must stay as it was: nothing is copied where nothing on the way can change
//       what is read, one shared read stays one read, copies share their list of agents
//       (so no engine is lost), and Rule Trace finds the user's node behind every copy.
//   E — the room WebAssembly has for the lists of an agent: enough for a long array
//       variable, and never written past (A has loops that fill a list with every pass).
//   H — random numbers: one node gives one number per run of the block that holds all its
//       uses. The interpreter has the two generators written again, and draws for itself.
//   I — lists: every node that takes a list takes it from everywhere: an array variable, the
//       agents nearby, a Value Switch between two lists,
//       a union of unions; and lists longer than any neighbourhood.
//   J — decimals: every operation of Count Matching, Group Assert, Aggregate, Group Reduce and
//       the two Filters, over whole numbers and decimals, compared with either; the result and
//       the Positions; lists of an attribute that only some have.
//   K — decimals where a node asks for Yes or No, or adds to a whole number.
//   M — formulas that calculate: every operator and function of a Logical Expression; and
//       the answer of a Compare or a Group Assert used as the number 1 or 0.
//   L — lists and single numbers wired into one input; Group Reduce of nothing; places that are decimals.
//   Z — NEGATIVE CONTROLS, always run: over a source mutated in memory, the section named
//       must fail.
//
// WHICH CASES RUN: every rule that someone wrote down, for cells and for agents; and of the
// 61,000 made by combining and by chance those that bring a line of JS or WGSL or a row of
// WASM instructions that no other brings, or that a control needs (meeting-paths-cases.json).
//
// Run from the repo root:  node scripts/verify-meeting-paths.mjs
//   --full          every case, once at the end of a large change of the compilers
//   --pick          runs every case and chooses anew which a usual run needs: after cases were
//                   added or changed (it says so), or when the compilers emit something new
//   --section <M>   every rule of that section, and no controls: for work in progress
//   --root <name>   every rule under that root, and no controls: for work in progress
//   --control <text> only the controls whose name matches
//   --write <dir>   every case, and writes the models that run on a graphics card, with the values
//                   expected after one generation; then pick-gpu-models.mjs, state-machine-gpu-page.mjs
import { build } from 'esbuild';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { unresolvedNames, wrongTypes } from './wgsl-names.mjs';
import { shaderOnCpu } from './wgsl-on-cpu.mjs';
import { cover, gatherer, textFeatures, wasmFeatures } from './code-features.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-meet-'));
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ONLY = process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1] : null;
const SECTION = process.argv.includes('--section') ? process.argv[process.argv.indexOf('--section') + 1] : null;
const CONTROL = process.argv.includes('--control') ? new RegExp(process.argv[process.argv.indexOf('--control') + 1]) : null;
const FULL = process.argv.includes('--full');
const PICKED_FILE = join(ROOT, 'scripts/meeting-paths-cases.json'), PICKED_CASES = existsSync(PICKED_FILE) ? JSON.parse(readFileSync(PICKED_FILE, 'utf8')) : {};
/** The code of the case that runs, for `--pick`. */
let emitted = null;
const ENTRY = `
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { isAgentGraphWebGPUSupported, compileAgentGraphWebGPUForModel } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, agentWasmFailure, instantiateAgentWasm, buildAgentLayoutExtras, isAgentGraphWasmSupported } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { buildAgentAbiArgs, findsNearby } from './src/modeler/vpl/compiler/agentAbi.ts';
export { createAgentStore, computeAgentMaxHashBins, buildSpatialHash, seedAgents, formBond } from './src/simulator/engine/agentEngine.ts';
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
  return { ...(await import(pathToFileURL(outfile).href)), edits };
}

// ===========================================================================
// A program
//   STATEMENT  ['set', out, E] | ['var', name, E] | ['arr', E index, E] | ['ind', name, E]
//              | ['two', E index, E] the second array | ['all', LIST, E] writes `c` of every agent in the list
//              | ['up', name, E] adds to an indicator
//              | ['if', COND, [..], [..]]     what follows is drawn once, after the If
//              | ['meet', COND, [..], [..], DONE?]   both branches are WIRED INTO what
//                                             follows; DONE hangs on the If and runs last
//              | ['pick', E, [[..], [..], …]] a Switch whose every case is wired into what follows
//              | ['twice', [..], [..]]        a Sequence: both parts lead into what follows, so it runs twice
//              | ['move', E] the agent goes to that x (only in D)
//              | ['loop', E, [..]] | ['range', E, E, [..]] | ['macro', [..]]
//              | ['each', LIST, [..]]         LIST: { arr: 1 } the array, { nearby: E } the agents that near,
//                                             { join: [LIST, LIST] } the agents of both, { around: E } the
//                                             neighbours of a cell that hold E in `a` (`by`: another operation of
//                                             Filter Neighbors; the same for `filter`)
//                                             { two: 1 } the second array, { hood: name } all of a
//                                             neighbourhood, { filter: LIST, holds: E } the agents that hold E in
//                                             `a`, { attr: LIST, of? } what the agents hold in `a`, { held: name, of?,
//                                             places? } what the neighbours of a cell hold (`places`: asked by their
//                                             places), { matching: LIST, is: E } where E is in the list (`by`: another
//                                             operation of Count Matching or Group Assert), { choose: [E, LIST, LIST] },
//                                             { these: [E or LIST, ..] } several wires into one input
//              | ['yes', E, [..], [..]]      a Conditional on the number itself: everything but 0 is Yes
//              | ['grow', name, operation, E] Update Attribute (Update Indicator without an entity)
//              | ['bonds', [..]]              once for every bond of an agent: two passes
//              | ['cases', [E, ..], [[..], ..], [..] otherwise]        a Switch that runs every case that is not 0
//              | ['casesOf', E, [E, ..], [[..], ..], [..] otherwise]   the same for every case equal to the first E
//   E          number | { a: attribute } | { v: variable } | { at: E } array element
//              | { k: indicator } | { i: 1 } the loop's index | { x: 1 } the element walked | { sum: [E, E] }
//              | { near: E } how many agents are that near | { len: LIST } | { count: FILTERED LIST }
//              | { choose: [E, E, E] } a Value Switch | { get: LIST, place: E } | { fold: node, op, of: LIST, is: E }
//              | { any: LIST } one of the list at random | { anyAgent: LIST } | { someAgents: LIST } a list of one
//              | { chance: 1, from: E? } a whole number from 0 (or E) to 999 | { minus: [E, E] } | { half: E } | { times: [E, E] }
//              | { logic: AND .. NOT, of: [E, E] } | { formula: 'a and ..', of: [E, ..] } Logical Expression
//              | { one: name, of: E } the SAME node wherever the name is used, but read where it is used
//   COND       [op, E, number]
// Outputs `b`, `c` are attributes, or indicators under a root that has no entity of its own.
// `d` is an attribute that only the holders of 1 or 2 in `a` have.
// ===========================================================================
const COMPARE = { '==': (x, y) => x === y, '>': (x, y) => x > y, '<': (x, y) => x < y };

/** The largest number a rule has worked with: a graphics card counts exactly up to 2^24. */
let largest = 0;
/** `read`/`write`: name → value for this entity. The same object when a write is seen at once. */
function interpret(program, read, write, indicators, near, draw) {
  const vars = { v: 7, w: 0 }, arr = [5, 5, 5, 5], two = Array(12).fill(2), loops = [];
  const home = homesOf(program), drawn = new Map();
  /** Everything a statement needs is taken before it does anything. */
  const value = e => {
    if (typeof e === 'number') return e;
    if (e.a) return read[e.a];
    if (e.v) return vars[e.v];
    if (e.k) return indicators[e.k];
    if (e.i) return loops.at(-1).index;
    if (e.x) return loops.at(-1).element;
    if (drawn.has(e.one)) return drawn.get(e.one);
    if (e.one) return value(e.of);
    if (e.chance) { const from = value(e.from ?? 0); return Math.floor(draw() * (1000 - from)) + from; }
    if (e.arr) return [...arr];
    if (e.two) return [...two];
    if (e.these) return e.these.flatMap(x => value(x));
    if (e.hood) return HOODS[e.hood].map(String);
    if (e.filter) { const holds = value(e.holds); return value(e.filter).filter(j => KEEPS[e.by ?? 'equals'](near.a(j), holds)); }
    if (e.held || e.attr) return (e.held ? near.of(e.held) : value(e.attr)).map(near[e.of ?? 'a']).filter(a => a !== undefined);
    if (e.half) return value(e.half) / 2;
    if (e.times) return value(e.times[0]) * value(e.times[1]);
    if (e.matching) { const x = value(e.is), to = value(e.to ?? 5); return value(e.matching).flatMap((y, k) => (PASSES[e.by ?? 'equals'](y, x, to) ? [k] : [])); }
    if (e.get) return value(e.get)[value(e.place)] ?? 0;
    if (e.fold) {
      const list = value(e.of);
      return e.fold === 'groupOperator' && /^m..$/.test(e.op) && list.length === 0 ? 0 : folds(e.op)(list, value(e.is ?? 0), value(e.to ?? 5));
    }
    if (e.any || e.anyAgent) { const list = value(e.any ?? e.anyAgent); return list[Math.floor(draw() * list.length)]; }
    if (e.someAgents) return [value({ any: e.someAgents })];
    if (e.nearby !== undefined) return near(value(e.nearby));
    if (e.join) return [...new Set(e.join.flatMap(value))].filter(x => x !== -1);
    if (e.around !== undefined) return near(value(e.around), e.by);
    if (e.count) return value(e.count).length;
    if (e.placeOf) { // of one picked at random any place is right; the first is the simplest
      const { op, of } = e.placeOf.one ? e.placeOf.of : e.placeOf, list = value(of);
      return op === 'random' ? Math.min(list.length, 1) - 1 : list.indexOf(FOLDS[op](list));
    }
    if (e.choose) return value(e.choose[0]) !== 0 ? value(e.choose[1]) : value(e.choose[2]);
    if (e.near !== undefined) return near(value(e.near)).length;
    if (e.len) return value(e.len).length;
    if (e.at !== undefined) return arr[Math.trunc(value(e.at))];
    if (e.logic) return +LOGIC[e.logic](...e.of.map(x => Boolean(value(x))));
    if (e.formula) return +!!(e.means ?? FORMULAS[e.formula] ?? CALCULATING[e.formula])(...e.of.map(value));
    if (e.than) return +(COMPARE[e.than[0]] ?? PASSES[e.than[0]])(...e.than.slice(1).map(value));
    if (e.power) return Math.pow(...e.power.map(value));
    if (e.minus) return value(e.minus[0]) - value(e.minus[1]);
    const sum = value(e.sum[0]) + value(e.sum[1]);
    largest = Math.max(largest, Math.abs(sum));
    return sum;
  };
  /** Enter a block: what is drawn in it is drawn anew. */
  const run = (block, then) => {
    for (const [name, [at, e]] of home) if (at === block) drawn.set(name, value(e));
    part(block, then);
  };
  /** `then`: what the wires at the end of the list lead into. */
  const part = (list, then = () => {}) => {
    if (list.length === 0) return then();
    const [s, ...rest] = list, on = () => part(rest, then);
    if (s[0] === 'meet') { run(COMPARE[s[1][0]](value(s[1][1]), s[1][2]) ? s[2] : s[3], on); if (s[4]) part(s[4]); return; }
    if (s[0] === 'pick') return run(s[2][value(s[1])], on);
    if (s[0] === 'twice') { part(s[1], on); return part(s[2], on); }
    if (s[0] === 'macro') return part(s[1], on);
    if (s[0] === 'set') write[s[1]] = write === indicators ? Math.trunc(value(s[2])) : value(s[2]) | 0;
    else if (s[0] === 'var') vars[s[1]] = value(s[2]);
    else if (s[0] === 'arr') { const at = Math.trunc(value(s[1])); if (at in arr) arr[at] = value(s[2]); }
    else if (s[0] === 'two') { const at = value(s[1]); two[at] = value(s[2]); }
    else if (s[0] === 'all') { const c = value(s[2]); for (const j of value(s[1])) near.setC(j, c); }
    else if (s[0] === 'ind') indicators[s[1]] = Math.trunc(value(s[2]));
    else if (s[0] === 'up') { indicators[s[1]] += value(s[2]); largest = Math.max(largest, Math.abs(indicators[s[1]])); }
    else if (s[0] === 'grow') { // of an indicator, which many add to, every number is cut by itself
      const x = value(s[3]);
      write[s[1]] = write === indicators ? GROW[s[2]](write[s[1]], /or|and/.test(s[2]) ? x : Math.trunc(x)) : GROW[s[2]](write[s[1]], x) | 0;
    }
    else if (s[0] === 'yes') run(value(s[1]) !== 0 ? s[2] : s[3]);
    else if (s[0] === 'if') run(COMPARE[s[1][0]](value(s[1][1]), s[1][2]) ? s[2] : s[3]);
    else if (s[0] === 'cases' || s[0] === 'casesOf') {
      const of = s[0] === 'casesOf' ? value(s[1]) : 0, [tests, branches, otherwise] = s.slice(-3);
      const runs = tests.map(t => (s[0] === 'casesOf' ? value(t) === of : value(t) !== 0));
      branches.forEach((branch, k) => { if (runs[k]) run(branch); });
      if (!runs.includes(true)) run(otherwise);
    } else {
      const passes = s[0] === 'bonds' ? [{ index: 0 }, { index: 1 }] : s[0] === 'each' ? value(s[1]).map((element, index) => ({ index, element }))
        : s[0] === 'loop' ? Array.from({ length: Math.max(0, value(s[1])) }, (_, index) => ({ index }))
          : (first => Array.from({ length: Math.max(0, value(s[2]) - first + 1) }, (_, k) => ({ index: first + k })))(value(s[1]));
      for (const pass of passes) { loops.push(pass); run(s.at(-1)); loops.pop(); }
    }
    on();
  };
  run(program);
}

/** Random numbers with a name → the smallest block (a branch, the body of a loop, the whole
 *  rule) that holds every use of it. */
function homesOf(program) {
  const paths = new Map();
  const inE = (e, blocks) => {
    if (!e || typeof e !== 'object') return;
    if (Array.isArray(e)) { e.forEach(x => inE(x, blocks)); return; }
    if (e.one && e.of.chance) { inE(e.of.from, blocks); paths.set(e.one, { of: e.of, all: [...(paths.get(e.one)?.all ?? []), blocks] }); }
    else Object.values(e).forEach(x => inE(x, blocks));
  };
  const inList = (list, blocks) => {
    for (const s of list) {
      const own = { if: [2, 3], meet: [2, 3], loop: [2], range: [3], each: [2], bonds: [1] }[s[0]]?.map(k => s[k])
        ?? (s[0] === 'pick' ? s[2] : s[0] === 'cases' || s[0] === 'casesOf' ? [...s.at(-2), s.at(-1)] : []);
      const same = { meet: [s[4] ?? []], twice: [s[1], s[2]], macro: [s[1]] }[s[0]] ?? [];
      const lists = [...own, ...same, ...(s[0] === 'pick' ? [s[2]] : s[0].startsWith('cases') ? [s.at(-2)] : [])];
      for (const x of s.slice(1)) if (!lists.includes(x)) inE(x, blocks);
      for (const b of own) inList(b, [...blocks, b]);
      for (const p of same) inList(p, blocks);
    }
  };
  inList(program, [program]);
  return new Map([...paths].map(([name, { of, all }]) => [name, [all[0].findLast(block => all.every(p => p.includes(block))), of]]));
}

/** The two generators, from the seed 1: one stream for all (JS, WASM), or one for each (WebGPU). */
const SHARED = () => { let s = 1; return () => () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2 ** 32; }; };
const ONE_EACH = () => () => {
  let s = 1;
  return () => { const x = (Math.imul(s + 1, 747796405) + 2891336453) >>> 0, w = Math.imul((x >>> ((x >>> 28) + 4)) ^ x, 277803737) >>> 0; s = ((w >>> 22) ^ w) >>> 0; return s / 2 ** 32; };
};

const FOLDS = {
  random: l => l[0] ?? 0,
  sum: l => l.reduce((x, y) => x + y, 0), product: l => l.reduce((x, y) => x * y, 1), min: l => Math.min(...l), max: l => Math.max(...l), and: l => +l.every(Boolean), or: l => +l.some(Boolean),
  median: l => { const s = [...l].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }, average: l => l.reduce((x, y) => x + y, 0) / l.length,
};
const LOGIC = { AND: (x, y) => x && y, OR: (x, y) => x || y, XOR: (x, y) => x !== y, NOT: x => !x };
const FORMULAS = { 'a and (b or not a)': (a, b) => a && (b || !a), 'a xor b': (a, b) => !a !== !b, 'a > b or a = 0': (a, b) => a > b || a === 0 };
const over = (a, b) => (b === 0 ? 0 : a / b), rest = (a, b) => (b === 0 ? 0 : a % b);
/** What a side of a comparison can calculate. Each gives Yes for some of the inputs and No for others. */
const CALCULATING = {
  'a + b == 1': (a, b) => a + b === 1,
  'a + b > 0.5': (a, b) => a + b > 0.5, 'a - b - a > 0.4': (a, b) => -b > 0.4, 'a - (b - a) > 1.6': (a, b) => 2 * a - b > 1.6, 'a * 2 + b * 4 > 1': (a, b) => 2 * a + 4 * b > 1,
  '2 * (a + b) <= a': (a, b) => 2 * a + 2 * b <= a, 'a / b < -0.5': (a, b) => over(a, b) < -0.5, 'b / a == 0': (a, b) => over(b, a) === 0, 'b % 0.75 < 0': (a, b) => b % 0.75 < 0, 'mod(a, b) == 0': (a, b) => rest(a, b) === 0,
  '-b * 2 > a AND NOT -b == 1': (a, b) => -2 * b > a && b !== -1, '1 - -b > a': (a, b) => 1 + b > a, '((a + b) * 2 > 1 OR b) XOR a < 1': (a, b) => (2 * a + 2 * b > 1 || b !== 0) !== a < 1,
  'min(a, b) < -0.5': (a, b) => b < -0.5, 'max(a, 1) == 1': a => a <= 1, 'abs(b) == a': (a, b) => Math.abs(b) === a, 'sqrt(a + 3) >= 2': a => a >= 1, 'floor(b) == -1': (a, b) => b >= -1 && b < 0,
  'ceil(b) == 0': (a, b) => b > -1 && b <= 0, 'round(b) == 0': (a, b) => b >= -0.5 && b < 0.5, 'pow(b, 2) == 1': (a, b) => b * b === 1, 'pow(b, 3) < 0': (a, b) => b < 0, 'pow(2, b) < 0.6': (a, b) => b < -0.7,
  'pow(b, a * 2) == 1 OR pow(b, a * 2) < -0.4': a => a < 0.7, 'pow(a, a) == 1': a => a === 0 || a === 1, // of negative numbers and of 0, with an exponent only known in the run
  'exp(b) > 0.9': (a, b) => b >= 0, 'log(a + 1) > 0.5': a => a >= 1, 'sin(b) < 0': (a, b) => b < 0, 'cos(a) < 0.6': a => a >= 1, 'tan(b) > -0.1': (a, b) => b >= 0, 'tanh(a) > 0.5': a => a >= 1,
  '5 / (2 - 2) == mod(a, 0) AND a': a => a !== 0,
};
const GROW = { increment: (y, x) => y + x, decrement: (y, x) => y - x, max: (y, x) => Math.max(y, x), min: (y, x) => Math.min(y, x), or: (y, x) => +Boolean(y || x), and: (y, x) => +Boolean(y && x) };
/** Which numbers Count Matching counts and Group Assert means. */
const PASSES = {
  equals: (y, x) => y === x, notEquals: (y, x) => y !== x, greater: (y, x) => y > x, lesser: (y, x) => y < x, greaterEqual: (y, x) => y >= x, lesserEqual: (y, x) => y <= x,
  allIs: (y, x) => y === x, noneIs: (y, x) => y !== x, hasA: (y, x) => y === x, allGreater: (y, x) => y > x, anyGreater: (y, x) => y > x, allLesser: (y, x) => y < x, anyLesser: (y, x) => y < x,
};
const ASSERTS = Object.keys(PASSES).slice(6);
/** Which Filter Neighbors and Filter Agents keep. */
const KEEPS = { equals: PASSES.equals, notEquals: PASSES.notEquals, greater: PASSES.greater, lesser: PASSES.lesser, greaterEqual: PASSES.greaterEqual, lesserEqual: PASSES.lesserEqual };
/** From `is` to `to`, each end with or without the number itself: [operation, lowOp, highOp]. */
const RANGES = ['between', 'notBetween'].flatMap(op => ['>=', '>'].flatMap(low => ['<=', '<'].map(high => [op, low, high])));
for (const [op, low, high] of RANGES) PASSES[`${op} ${low} ${high}`] = (y, x, to) => (op === 'between') === ((y > x || (low === '>=' && y === x)) && (y < to || (high === '<=' && y === to)));
const COUNTS = Object.keys(PASSES).filter(op => !ASSERTS.includes(op));
const folds = op => FOLDS[op] ?? ((l, x, to) => { const n = l.filter(y => PASSES[op](y, x, to)).length; return COUNTS.includes(op) ? n : +(/^(all|none)/.test(op) ? n === l.length : n > 0); });

/** The same program without meeting points or macros: what follows them drawn once per path. */
function byHand(list) {
  const out = [];
  for (const [i, s] of list.entries()) {
    const rest = list.slice(i + 1), then = part => byHand([...part, ...rest]);
    if (s[0] === 'meet') return [...out, ['if', s[1], then(s[2]), then(s[3])], ...byHand(s[4] ?? [])];
    if (s[0] === 'pick') return [...out, ['pick', s[1], s[2].map(then)]];
    if (s[0] === 'twice') return [...out, ...then(s[1]), ...then(s[2])];
    if (s[0] === 'macro') return [...out, ...then(s[1])];
    out.push(s[0] === 'if' ? ['if', s[1], byHand(s[2]), byHand(s[3])] : ['loop', 'range', 'each'].includes(s[0]) ? [...s.slice(0, -1), byHand(s.at(-1))] : s);
  }
  return out;
}

// --- program → graph --------------------------------------------------------
const ROOTS = {
  step: { kind: 'cells', entity: true, wasm: 'step', gpu: e => e.step },
  initEvent: { kind: 'cells', entity: true, wasm: 'init', gpu: e => e.init },
  inputColor: { kind: 'cells', entity: true, wasm: 'inputColor_map', config: { mappingId: 'map' } },
  outputMapping: { kind: 'cells', entity: false, reads: true, wasm: 'outputMapping_map', gpu: e => e.outputMappings[0].entry, config: { mappingId: 'map' } },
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

function modelOf(program, { root, sync, d3, cells = sync, full = false }) {
  const spec = ROOTS[root], agents = spec.kind === 'agents';
  let made = 0;
  const macroDefs = [], loops = [];
  const writer = () => {
    const nodes = [], edges = [];
    const g = {
      nodes, edges, shared: new Map(),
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
  const withOp = op => { const [operation, lowOp, highOp] = op.split(' '); return { operation, lowOp, highOp }; };
  const output = (g, e) => {
    if (typeof e === 'number') return [g.node('getConstant', { constType: Number.isInteger(e) ? 'integer' : 'float', constValue: String(e) }), 'value'];
    if (e.one) { if (!g.shared.has(e.one)) g.shared.set(e.one, output(g, e.of)); return g.shared.get(e.one); }
    if (e.i) return [loops.at(-1), 'index'];
    if (e.x) return [loops.at(-1), 'element'];
    if (e.arr || e.two) return [g.node('getVariable', { variableId: e.arr ? 'arr' : 'two' }), 'value'];
    if (e.hood) return [g.node('getAllNeighborIndexes', { neighborhoodId: e.hood }), 'indexes'];
    if (e.held && !e.places) return [g.node('getNeighborsAttribute', { neighborhoodId: e.held, attributeId: e.of ?? 'a' }), 'values'];
    if (e.held || e.filter || e.attr || e.matching || e.get || e.fold || e.any || e.anyAgent || e.someAgents) {
      const [type, port, list, out, more, config] = e.filter ? ['filterAgents', 'agents', e.filter, 'result', { compare: e.holds }, { attributeId: 'a', operation: e.by ?? 'equals' }]
        : e.attr ? ['getAgentsAttribute', 'agents', e.attr, 'values', {}, { attributeId: e.of ?? 'a' }] : e.held ? ['getNeighborsAttrByIndexes', 'indexes', { hood: e.held }, 'values', {}, { attributeId: e.of ?? 'a' }]
          : ASSERTS.includes(e.by) ? ['groupStatement', 'values', e.matching, 'indexes', { x: e.is }, { operation: e.by }] : e.matching ? ['groupCounting', 'values', e.matching, 'indexes', { compare: e.is, ...(e.by?.includes(' ') && { compareHigh: e.to ?? 5 }) }, withOp(e.by ?? 'equals')]
            : e.get ? ['arrayElement', 'array', e.get, 'value', { position: e.place }, {}]
              : e.anyAgent ? ['pickRandomAgent', 'agents', e.anyAgent, 'value', {}, {}] : e.someAgents ? ['pickNRandomAgents', 'agents', e.someAgents, 'value', {}, { _port_n: '1' }]
              : e.any ? ['getRandom', 'options', e.any, 'value', {}, { randomType: 'options' }]
                : [e.fold, 'values', e.of, e.fold === 'groupCounting' ? 'count' : 'result', e.fold === 'groupCounting' ? { compare: e.is, ...(e.op.includes(' ') && { compareHigh: e.to ?? 5 }) } : e.fold === 'groupStatement' ? { x: e.is } : {}, withOp(e.op === 'product' && e.fold === 'groupOperator' ? 'mul' : e.op === 'average' && e.fold === 'groupOperator' ? 'mean' : e.op)];
      const id = g.node(type, config);
      for (const l of list.these ?? [list]) g.wire('value', output(g, l), [id, port]);
      for (const [into, x] of Object.entries(more)) g.wire('value', output(g, x), [id, into]);
      return [id, out];
    }
    if (e.nearby !== undefined) {
      const config = {}, id = g.node('getNearbyAgents', config);
      value(g, e.nearby, id, 'radius', config);
      return [id, 'agents'];
    }
    if (e.join) {
      const id = g.node(agents ? 'joinAgents' : 'joinNeighbors', { operation: 'union' });
      e.join.forEach((list, k) => g.wire('value', output(g, list), [id, 'ab'[k]]));
      return [id, 'result'];
    }
    if (e.around !== undefined) {
      const config = { attributeId: 'a', operation: e.by ?? 'equals' }, id = g.node('filterNeighbors', config);
      value(g, e.around, id, 'compare', config);
      if (!g.shared.has('ring')) g.shared.set('ring', [g.node('getAllNeighborIndexes', { neighborhoodId: 'ring' }), 'indexes']);
      g.wire('value', g.shared.get('ring'), [id, 'indexes']);
      return [id, 'result'];
    }
    if (e.count) return [output(g, e.count)[0], 'count'];
    if (e.placeOf) return [output(g, e.placeOf)[0], 'index'];
    if (e.than) {
      const config = { compareType: 'numerical', ...withOp(e.than[0]) }, id = g.node('statement', config);
      e.than.slice(1).forEach((x, k) => value(g, x, id, ['x', 'y', 'y2'][k], config));
      return [id, 'result'];
    }
    if (e.logic || e.formula) {
      const config = e.logic ? { operation: e.logic } : { expression: e.formula, visibleCount: e.of.length }, id = g.node(e.logic ? 'logicOperator' : 'logicalExpression', config);
      e.of.forEach((x, k) => g.wire('value', output(g, x), [id, e.logic ? 'ab'[k] : 'ab'[k]]));
      return [id, 'result'];
    }
    if (e.choose) {
      const config = {}, id = g.node('valueSwitch', config);
      ['condition', 'ifValue', 'elseValue'].forEach((port, k) => value(g, e.choose[k], id, port, config));
      return [id, 'result'];
    }
    if (e.chance) {
      const config = { randomType: 'integer', _port_max: '999' }, id = g.node('getRandom', config);
      value(g, e.from ?? 0, id, 'min', config);
      return [id, 'value'];
    }
    if (e.near !== undefined || e.len) {
      const count = g.node('arrayLength');
      g.wire('value', output(g, e.len ?? { nearby: e.near }), [count, 'array']);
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
    const config = { operation: e.sum ? '+' : e.half ? '/' : e.times ? '*' : e.power ? 'pow' : '-' }, id = g.node('arithmeticOperator', config), [x, y] = e.sum ?? e.power ?? e.minus ?? e.times ?? [e.half, 2];
    value(g, x, id, 'x', config);
    value(g, y, id, 'y', config);
    return [id, 'result'];
  };
  /** Draw `list` after `from`, a list of flow outputs; returns the open ends. */
  const draw = (g, from, list) => {
    for (const s of list) {
      const step = (type, config, port = 'do') => { const id = g.node(type, config); g.into(from, id, port); return id; };
      if (s[0] === 'set' || s[0] === 'var' || s[0] === 'ind' || s[0] === 'up') {
        const [type, config] = s[0] === 'up' ? ['updateIndicator', { indicatorId: s[1], operation: 'increment' }] : s[0] === 'var' ? ['setVariable', { variableId: s[1] }]
          : s[0] === 'set' && spec.entity ? ['setAttribute', { attributeId: s[1] }] : ['setIndicator', { indicatorId: s[1] }];
        const id = step(type, config);
        value(g, s[2], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'move') {
        const config = { _port_y: '4' }, id = step('setAgentPosition', config);
        g.wire('value', [g.node('getSelfHandle'), 'handle'], [id, 'agentId']);
        value(g, s[1], id, 'x', config);
        from = [[id, 'next']];
      } else if (s[0] === 'all') {
        const config = { attributeId: 'c' }, id = step('setAttribute', config);
        g.wire('value', output(g, s[1]), [id, 'agentId']);
        value(g, s[2], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'arr' || s[0] === 'two') {
        const config = { variableId: s[0] }, id = step('setArrayElement', config);
        value(g, s[1], id, 'index', config);
        value(g, s[2], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'grow') {
        const config = { [spec.entity ? 'attributeId' : 'indicatorId']: s[1], operation: s[2] }, id = step(spec.entity ? 'updateAttribute' : 'updateIndicator', config);
        value(g, s[3], id, 'value', config);
        from = [[id, 'next']];
      } else if (s[0] === 'yes') {
        const id = step('conditional', {}, 'check');
        g.wire('value', output(g, s[1]), [id, 'condition']);
        draw(g, [[id, 'then']], s[2]); draw(g, [[id, 'else']], s[3]);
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
      } else if (s[0] === 'cases' || s[0] === 'casesOf') {
        const [tests, branches, otherwise] = s.slice(-3), config = { mode: s[0] === 'cases' ? 'conditions' : 'value', firstMatchOnly: false, valueType: tests.some(t => typeof t === 'number' && t % 1) ? 'float' : 'integer', caseCount: tests.length };
        const id = step('switch', config, 'check');
        if (s[0] === 'casesOf') value(g, s[1], id, 'value', config);
        tests.forEach((t, k) => { config[`case_${k}_op`] = '=='; value(g, t, id, `case_${k}_${s[0] === 'cases' ? 'cond' : 'val'}`, config); if (s[0] === 'cases' && typeof t === 'number') config[`_port_case_${k}_cond`] = String(t !== 0); draw(g, [[id, `case_${k}`]], branches[k]); });
        draw(g, [[id, 'default']], otherwise);
        from = [[id, 'next']];
      } else if (s[0] === 'loop' || s[0] === 'range' || s[0] === 'each' || s[0] === 'bonds') {
        const config = { mode: s[0] === 'range' ? 'range' : 'count' }, id = step({ each: 'forEachInArray', bonds: 'forEachBond' }[s[0]] ?? 'loop', config);
        (s[0] === 'bonds' ? [] : s[0] === 'each' ? ['array'] : s[0] === 'loop' ? ['count'] : ['from', 'to']).forEach((port, k) => value(g, s[1 + k], id, port, config));
        loops.push(id);
        draw(g, [[id, 'body']], s.at(-1));
        loops.pop();
        from = [[id, 'next']];
      } else if (s[0] === 'macro') {
        const id = `macro${made++}`, inner = writer(), start = inner.node('macroInput', { macroDefId: id }), end = inner.node('macroOutput', { macroDefId: id });
        inner.into(draw(inner, [[start, 'do']], s[1]), end, 'next');
        const port = (portId, internalNodeId) => ({ portId, label: portId, dataType: 'any', category: 'flow', internalNodeId, internalPortId: portId });
        macroDefs.push({ id, name: id, nodes: inner.nodes, edges: inner.edges, exposedInputs: [port('do', start)], exposedOutputs: [port('next', end)] });
        from = [[step('macro', { macroDefId: id }), 'next']];
      } else {
        const id = step('sequence', {});
        from = [...draw(g, [[id, 'first']], s[1]), ...draw(g, [[id, 'then']], s[2])];
      }
    }
    return from;
  };
  const main = writer();
  draw(main, [[main.node(root, { ...spec.config }), 'do']], program);
  if (!agents && root !== 'step') main.node('step');
  if (agents && spec.wasm === undefined) main.node('behaviourStep');
  const uses = text => JSON.stringify(program).includes(text);
  const attributes = [...NAMES, ...(uses('"of":"d"') ? ['d'] : [])].map(id => ({ id, name: id, type: 'integer', defaultValue: '0', description: '', isModelAttribute: false, ...(id === 'd' && { parentAttributeId: 'a', parentValues: ['1', '2'], undefinedValue: '0' }), ...(id === 'a' && uses('"of":"d"') && { type: 'tag', tagOptions: ['none', 'some', 'more', 'all'] }) }));
  const variables = [
    { id: 'v', name: 'v', kind: 'scalar', dataType: 'integer', initialValue: '7' }, { id: 'w', name: 'w', kind: 'scalar', dataType: 'integer', initialValue: '0' },
    { id: 'arr', name: 'arr', kind: 'array', dataType: 'integer', length: 4, initialValue: '5' },
    // Only where it is used: in WebAssembly it lies before all other lists, and would be in the way of a fault there.
    ...(uses('"two"') ? [{ id: 'two', name: 'two', kind: 'array', dataType: 'integer', length: 12, initialValue: '2' }] : []),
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
      enabled: true, maxAgents: full ? N_AGENTS : 100, maxBonds: 4, worldWidth: W, worldHeight: H, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, neighbourQueryRadius: 2, agentUpdateMode: sync ? 'sync' : 'async',
      agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'manual', autoBond: false, growth: false, division: true, lifespan: false, populationBirth: true, populationDeath: false },
    } } : {}),
    attributes: agents ? [] : attributes, agentAttributes: agents ? attributes : [], bondAttributes: [],
    neighborhoods: Object.entries(HOODS).map(([id, coords]) => ({ id, name: id, description: '', coords, ...(d3 ? { coords3d: coords.map(([y, x]) => [y, x, layerOf(x)]) } : {}), margin: 1, tags: {} })),
    mappings: agents ? [] : [mapping], agentMappings: agents ? [mapping] : [],
    indicators: INDICATORS.map(id => ({ id, name: id, kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'accumulated', watched: true })),
    variables: agents ? [] : variables, agentVariables: agents ? variables : [],
    graphNodes: agents ? [] : main.nodes, graphEdges: agents ? [] : main.edges, agentGraphNodes: agents ? main.nodes : [], agentGraphEdges: agents ? main.edges : [],
    overseerGraphNodes: [], overseerGraphEdges: [], macroDefs, presets: [],
  };
}

// --- running it ---------------------------------------------------------------
const RING = [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1]];
const HOODS = { hood: [[0, 1]], ring: RING, row: [[0, 2], [0, 3], [0, 4], [0, 5], [0, 6]], next: [[1, 2], [1, 3], [1, 4], [1, 5], [1, 6]], last: [[2, 2], [2, 3], [2, 4], [2, 5], [2, 6]] };
/** In 3D, whoever is one column to the right is one layer up too. */
const layerOf = x => +(x === 1);
/** The cells a neighbourhood leads to from cell `i`. The board is 4 × 3, two layers of it in 3D. */
const leadsTo = (hood, i, d3) => HOODS[hood].map(([y, x]) => (d3 ? (Math.floor(i / 12) + layerOf(x)) % 2 : 0) * 12 + ((Math.floor((i % 12) / 4) + y + 3) % 3) * 4 + ((i % 4) + x + 4) % 4);
const NAMES = ['a', 'b', 'c'];
const START = { a: i => i % 4, b: () => 0, c: () => 0, d: i => ([1, 2].includes(i % 4) ? 1 + (i * 3) % 4 : 0) };
/** What a model starts with: all attributes that it has. */
const namesIn = model => [...model.attributes, ...model.agentAttributes].map(a => a.id);

/** Where agent `i` starts; state-machine-gpu-page.mjs puts them at the same places. */
const place = (i, D) => ({ x: 4 + (i % 5) * 1.1, y: 4 + Math.floor(i / 5) * 1.1, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 });

/** The program itself, over every entity. */
function expected(program, opts, count, numbers = SHARED()) {
  const spec = ROOTS[opts.root], [W, H, D] = [20, 20, opts.d3 ? 8 : 1], at = i => place(i, D);
  const gap = (p, q, size) => { const d = Math.abs(p - q); return Math.min(d, size - d); };
  const now = Object.fromEntries(NAMES.map(n => [n, Array.from({ length: count }, (_, i) => START[n](i))]));
  const indicators = { k: 0, b: 0, c: 0 };
  const atOnce = !opts.sync || spec.abi === 'division' || spec.abi === 'input';
  for (let i = 0; i < (spec.entity || spec.reads ? count : 1); i++) {
    const read = spec.entity || spec.reads ? Object.fromEntries(NAMES.map(n => [n, now[n][i]])) : { a: 1, b: 1, c: 1 };
    const write = !spec.entity ? indicators : atOnce ? read : { ...read };
    const near = radius => {
      const found = [];
      for (let j = 0; j < count; j++) if (j !== i && Math.hypot(gap(at(i).x, at(j).x, W), gap(at(i).y, at(j).y, H)) <= radius) found.push(j);
      return found;
    };
    /** Cells: which of the ring hold this value in `a`. */
    const around = (v, by = 'equals') => leadsTo('ring', i, opts.d3).filter(j => KEEPS[by](near.a(j), v));
    near.a = around.a = j => (atOnce ? now.a : now.a.map((_, k) => START.a(k)))[j];
    near.d = around.d = j => ([1, 2].includes(near.a(j)) ? START.d(j) : undefined);
    around.of = hood => leadsTo(hood, i, opts.d3);
    near.setC = (j, c) => { if (j >= 0 && j < count) { now.c[j] = c; if (j === i) read.c = write.c = c; } };
    interpret(program, read, write, indicators, spec.kind === 'cells' ? around : near, numbers());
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

/** What a shader gives when it runs, or why it cannot: a name a card would not find, or an error. */
const attempt = (shader, f) => {
  emitted?.push(['WebGPU', shader]);
  const lost = unresolvedNames(shader);
  if (lost.length) return `the shader does not know ${lost}`;
  const [mixed] = wrongTypes(shader);
  if (mixed) return `another type is stored: ${mixed}`;
  // A card refuses a place behind the end of an array; in JavaScript the array would grow.
  for (const [, name, size] of shader.matchAll(/var (\w+): array<\w+, (\d+)>/g)) for (const [, k] of shader.matchAll(new RegExp(`\\b${name}\\[(\\d+)\\]`, 'g'))) if (+k >= +size) return `${name} has ${size} places, not ${k}`;
  try { return f(); } catch (e) { return e.message; }
};
async function runCells(M, model, opts) {
  const spec = ROOTS[opts.root], out = [];
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties, N = W * H * D;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  const code = { step: js.stepCode, initEvent: js.initCode, inputColor: js.inputColorCodes[0]?.code, outputMapping: js.outputMappingCodes[0]?.code, gridInit: js.gridInitCode, gridPeriodic: js.gridPeriodicCodes[0]?.code }[opts.root];
  if (js.error || !code) return [['JS', js.error ?? 'no code']];
  emitted?.push(['JS', code]);
  const names = namesIn(model), fresh = () => Object.fromEntries(names.map(n => [n, Int32Array.from({ length: N }, (_, i) => START[n](i))]));
  const read = fresh(), write = opts.sync ? fresh() : read, indicators = [0, 0, 0];
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(code)[1].split(',').map(s => s.trim()).filter(Boolean);
  const order = Int32Array.from({ length: N }, (_, i) => i);
  const bag = {
    total: N, W, H, D, WH: W * H, modelAttrs: {}, colors: new Uint8ClampedArray(N * 4), activeViewer: 'map', _indicators: indicators, _linkedResults: {}, _rngState: new Uint32Array([1]), _stopFlag: new Uint32Array(1),
    glyphCodes: new Uint32Array(0), glyphColors: new Uint32Array(0), order, _skipped: new Uint8Array(N), _generation: 0, _r: 0, _g: 0, _b: 0,
  };
  for (const n of names) { bag[`r_${n}`] = read[n]; bag[`w_${n}`] = write[n]; }
  const places = Object.fromEntries(Object.keys(HOODS).map(hood => [hood, Int32Array.from(Array.from({ length: N }, (_, i) => leadsTo(hood, i, opts.d3)).flat())]));
  for (const hood in HOODS) { bag[`nIdx_${hood}`] = places[hood]; bag[`nSz_${hood}`] = HOODS[hood].length; }
  const call = idx => { bag.idx = idx; (0, eval)(code)(...params.map(p => { if (!(p in bag)) throw new Error(`no ${p}`); return bag[p]; })); };
  try {
    if (opts.root === 'inputColor') for (let i = 0; i < N; i++) call(i); else call(0);
    out.push(['JS', { ...write, ind: indicators.map(Number) }]);
  } catch (e) { out.push(['JS', e.message]); }
  if (spec.wasm) {
    // A page of nothing behind the model, so that writing past the room for lists is seen.
    const real = M.computeLayoutFromModel(model), layout = { ...real, totalBytes: real.totalBytes + 65536, pages: real.pages + 1 };
    const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
    if (wasm.error) out.push(['WASM', wasm.error ?? 'no code']);
    else {
      emitted?.push(['WASM', wasm.bytes]);
      const mem = new WebAssembly.Memory({ initial: wasm.minMemoryPages });
      const behind = new Uint8Array(mem.buffer, layout.scratchOffset + layout.scratchBytes, layout.totalBytes - layout.scratchOffset - layout.scratchBytes).fill(171);
      const { pow, exp, log, sin, cos, tan, tanh } = Math;
      const { instance } = await WebAssembly.instantiate(wasm.bytes, { env: { mem, pow, exp, log, sin, cos, tan, tanh, fmod: (a, b) => a % b } });
      new Int32Array(mem.buffer, layout.orderOffset, N).set(order);
      new Uint32Array(mem.buffer, layout.rngStateOffset, 1)[0] = 1;
      const first = fresh();
      for (const hood in HOODS) new Int32Array(mem.buffer, layout.nbrIndexOffset[hood], places[hood].length).set(places[hood]);
      for (const n of names) for (const at of [layout.attrReadOffset, layout.attrWriteOffset]) new Int32Array(mem.buffer, at[n], N).set(first[n]);
      let stopped = '';
      try { if (opts.root === 'inputColor') for (let i = 0; i < N; i++) instance.exports[spec.wasm](i, 0, 0, 0); else instance.exports[spec.wasm](N); } catch (e) { stopped = e.message; }
      const got = Object.fromEntries(NAMES.map(n => [n, new Int32Array(mem.buffer, layout.attrWriteOffset[n], N)]));
      out.push(['WASM', behind.some(b => b !== 171) ? 'wrote behind the room for lists' : stopped || { ...got, ind: INDICATORS.map(n => new Float64Array(mem.buffer, layout.indicatorOffset[n], 1)[0]) }]);
    }
  }
  if (spec.gpu && opts.sync) {
    const gpu = M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
    out.push(['WebGPU', gpu.error ?? attempt(gpu.shaderCode, () => {
      const first = fresh(), attrs = gpu.layout.attrs, words = Math.max(...attrs.map(a => a.wordOffset)) + N, at = id => attrs.find(a => a.id === id).wordOffset;
      const attrsRead = new Uint32Array(words), attrsWrite = new Uint32Array(words), indicators = new Uint32Array(3);
      const nbrOffsets = gpu.layout.nbrs.flatMap(n => (n.coords3d ?? n.coords).flat());
      for (const n of names) for (const buffer of spec.reads ? [attrsRead, attrsWrite] : [attrsRead]) buffer.set(first[n], at(n)); // an output mapping writes no attribute
      const step = shaderOnCpu(gpu.shaderCode, spec.gpu(gpu.entryPoints), { attrsRead, attrsWrite, indicators, rngState: new Uint32Array(N).fill(1), control: { activeViewer: 0 }, colors: new Uint32Array(N), modelAttrs: [], nbrOffsets, varAux: [], glyphCodes: [], glyphColors: [] });
      for (let i = 0; i < N; i++) step(i);
      return { ...Object.fromEntries(NAMES.map(n => [n, new Int32Array(attrsWrite.buffer, at(n) * 4, N)])), ind: [...new Int32Array(indicators.buffer)] };
    })]);
  }
  return out;
}

async function runAgents(M, model, opts) {
  const spec = ROOTS[opts.root], out = [];
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties, N = N_AGENTS;
  const js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  const code = { divisionEvent: js.divisionCode, agentInputMapping: js.inputMappingCodes[0]?.code, agentInit: js.initCode, agentPeriodic: js.periodicCodes[0]?.code, agentOutputMapping: js.outputMappingCodes[0]?.code }[opts.root] ?? js.behaviourCode;
  if (js.error || !code) return [['JS', js.error ?? 'no code']];
  const wasm = spec.wasm ? M.compileAgentGraphWasmForModel(model) : null;
  emitted?.push(['JS', code], ...(wasm?.bytes ? [['WASM', wasm.bytes]] : []));
  const names = namesIn(model), specs = names.map(id => ({ id, type: 'integer', defaultValue: 0 }));
  const extras = { ...M.buildAgentLayoutExtras(model), ...(wasm && { scratchBytes: wasm.layout.scratchBytes }), fieldTotal: W * H * D, syncAttrs: opts.sync };
  const common = { syncAttrs: opts.sync, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
  const bins = M.computeAgentMaxHashBins(W, H, D, 1.5, 0.5, 2);
  const store = more => {
    const s = M.createAgentStore(model.centerBased, specs, { ...more, ...common });
    s.worldWidth = W; s.worldHeight = H; s.worldDepth = D;
    M.seedAgents(s, Array.from({ length: N }, (_, i) => place(i, D)), 0.5);
    for (let i = 0; i < N; i++) M.formBond(s, i, (i + 1) % N, 1, 1);
    for (const n of names) for (let i = 0; i < N; i++) { s.attrRead[n][i] = START[n](i); s.attrWrite[n][i] = START[n](i); }
    return s;
  };
  const A = store({ wasmBacked: false }), hash = M.buildSpatialHash(A, 2, W, H, D, true, bins), indicators = new Float64Array(3);
  const shape = { is3d: D > 1, agentAttrs: A.attrSpecs, fieldAttrs: [], hasLookupTables: false, bondAttrs: A.bondAttrSpecs, usesGeneration: opts.root === 'periodicStep' || opts.root === 'agentPeriodic', findsNearby: M.findsNearby(code), gates: A.fieldGates };
  const rngState = new Uint32Array([1]);
  const call = idx => (0, eval)(code)(...(spec.abi === 'input' ? [0, 0, 0] : []), ...M.buildAgentAbiArgs(spec.abi, shape, A, {
    hash, emptyI32: new Int32Array(0), modelAttrs: {}, viewer: 'map', indicators, rngState, stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1),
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
      // Behind the room for lists lie the model's numbers, the indicators, the fields.
      const end = L.scratchOffset + L.scratchBytes, behind = new Uint8Array(buf, end), before = behind.slice();
      const ruleWrites = [[L.indicatorsOffset, 24], ...NAMES.map(n => [B.attrWrite[n].byteOffset, B.attrWrite[n].byteLength])];
      const untouched = () => behind.every((b, i) => b === before[i] || ruleWrites.some(([at, size]) => end + i >= at && end + i < at + size));
      let stopped = '';
      try { inst.behaviour(B.highWater, 1, hash.nBinsX, hash.nBinsY, hash.nBinsZ, hash.binSizeX, hash.binSizeY, hash.binSizeZ, W, H, D, 1, hash.originX, hash.originY, hash.originZ); } catch (e) { stopped = M.agentWasmFailure(e); }
      out.push(['WASM', !untouched() ? 'wrote behind the room for lists' : stopped || { ...Object.fromEntries(NAMES.map(n => [n, B.attrWrite[n]])), ind: new Float64Array(B.memory.buffer, L.indicatorsOffset, 3) }]);
    }
    const gpu = M.isAgentGraphWebGPUSupported(model) ? M.compileAgentGraphWebGPUForModel(model) : { error: 'not supported' };
    out.push(['WebGPU', gpu.error ?? attempt(gpu.shaderCode, () => {
      const L = gpu.layout, first = store({ wasmBacked: false }), agentF32 = new Float32Array(L.f32Len), indicators = new Uint32Array(3);
      for (const n of ['x', 'y', 'z', 'radius']) if (first[n] && L.f32Base[n] !== undefined) agentF32.set(first[n], L.f32Base[n]);
      for (const n of names) for (const at of [L.agentAttrBase[n], L.agentAttrWriteBase[n]]) agentF32.set(first.attrRead[n], at);
      const agentI32 = new Int32Array(L.i32Len), bondStore = new Int32Array(L.bondStoreLen);
      agentI32.set(first.bondCount, L.i32Base.bondCount);
      first.bondPartner.forEach((partner, slot) => { bondStore[slot * L.bondSlotStride] = partner; });
      const step = shaderOnCpu(gpu.shaderCode, 'behaviour', {
        agentF32, indicators, agentI32, bondStore, agentAlive: first.alive, hashBins: [], rngState: new Uint32Array(100).fill(1), agentColors: new Uint32Array(100), genCounter: [0],
        control: { highWater: first.highWater, maxAgents: 100, hashValid: 0, fieldTorus: 1, fieldW: W, fieldH: H, fieldD: D, maxBonds: 4 },
      });
      for (let i = 0; i < first.highWater; i++) step(i);
      return { ...Object.fromEntries(NAMES.map(n => [n, agentF32.subarray(L.agentAttrWriteBase[n])])), ind: [...new Int32Array(indicators.buffer)] };
    })]);
  }
  return out;
}
const run = (M, program, opts) => (ROOTS[opts.root].kind === 'cells' ? runCells : runAgents)(M, modelOf(program, opts), opts);
const countOf = opts => (ROOTS[opts.root].kind === 'agents' ? N_AGENTS : N_CELLS(opts.d3));
/** Every engine against the program itself (or against what it means); '' when all agree. */
async function check(M, program, opts, meaning = program) {
  const wants = [SHARED(), ONE_EACH()].map(numbers => expected(meaning, opts, countOf(opts), numbers));
  return (await run(M, program, opts)).map(([engine, got]) => { const d = differs(got, wants[+(engine === 'WebGPU')]); return d && `${engine}: ${d}`; }).filter(Boolean).join(' | ');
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
  'one macro leads straight into the next, through an empty one': [['macro', [['var', 'v', 1]]], ['macro', []], ['macro', [['var', 'v', plus(V, 1)], ['macro', []], ['macro', [['set', 'b', V]]]]], ['set', 'c', V]],
  'branches that meet in macros end in one': [['meet', ['>', A_, 1], [['macro', [['var', 'v', 1]]]], [['macro', []]]], ['macro', [['set', 'b', V]]], ['macro', [['set', 'c', plus(V, 1)]]]],
  'the branches meet at a macro': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['macro', [['set', 'b', V]]]],
  'the DONE of the If runs last': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]], [['set', 'c', plus(W_, V)]]], ['var', 'w', plus(V, 10)], ['set', 'b', W_], ['var', 'v', 50]],
  "a loop's index after the meeting point": [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['loop', 4, [['arr', { i: 1 }, plus(V, { i: 1 })]]], ['set', 'b', { at: 3 }], ['set', 'c', { at: 1 }]],
  'a condition reads it after the meeting': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['if', ['==', V, 1], [['set', 'b', 5]], [['set', 'b', 6]]]],
};
/** One node wired to several places, and a variable it depends on set between them. */
const one = (name, of) => ({ one: name, of });
const V1 = one('v', V), ARR = { arr: 1 };
Object.assign(RULES, {
  'the variable is set between two uses of one node': [['set', 'b', V1], ['var', 'v', 5], ['set', 'c', V1]],
  'the same with a sum': [['var', 'v', plus(A_, 1)], ['set', 'b', one('s', plus(V, 10))], ['var', 'v', 5], ['set', 'c', one('s', plus(V, 10))]],
  'the same with an array element': [['set', 'b', one('e', { at: 1 })], ['arr', 1, 8], ['set', 'c', one('e', { at: 1 })]],
  'it counts itself up': [['var', 'v', plus(V1, 1)], ['var', 'v', plus(V1, 1)], ['set', 'b', V1]],
  'two sums over one read, one of them used again': [['set', 'b', plus(one('s', plus(V1, 1)), V1)], ['var', 'v', 2], ['set', 'c', plus(one('s', plus(V1, 1)), 100)]],
  'one read, set in one branch, used in both and after': [['if', ['>', A_, 1], [['var', 'v', 1], ['set', 'b', V1]], [['set', 'b', V1]]], ['set', 'c', V1]],
  'used before, in and after a loop that sets it': [['set', 'b', V1], ['loop', 3, [['var', 'v', plus(V1, 1)], ['var', 'w', plus(W_, V1)]]], ['set', 'c', plus(V1, { sum: [W_, W_] })]],
  'used before and in a loop that does not set it': [['set', 'b', V1], ['loop', 3, [['var', 'w', plus(W_, V1)]]], ['set', 'c', plus(V1, W_)]],
  'a condition and what it guards share one read': [['if', ['>', V1, 5], [['var', 'v', 2], ['set', 'b', V1]], []], ['if', ['>', V1, 5], [['set', 'c', 1]], [['set', 'c', V1]]]],
  'one read on both sides of a meeting point': [['meet', ['>', A_, 0], [['meet', ['>', A_, 1], [['var', 'v', 3]], [['var', 'v', 4]]], ['set', 'b', V1]], []], ['set', 'c', V1]],
  'one read after a meeting point and after the If': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]], [['set', 'c', V1]]], ['set', 'b', V1], ['var', 'v', 9]],
  'how often a loop runs is set in the loop': [['var', 'v', 3], ['loop', V1, [['var', 'v', plus(V1, 1)], ['var', 'w', plus(W_, 1)], ['if', ['>', W_, 20], [['var', 'v', 0]], []]]], ['set', 'b', V1], ['set', 'c', W_]],
  'so is where it ends': [['var', 'v', 3], ['range', 1, V1, [['var', 'v', plus(V1, -1)], ['var', 'w', plus(W_, { i: 1 })]]], ['set', 'b', V1], ['set', 'c', W_]],
  'a case sets what the next case asks': [['var', 'w', 1], ['cases', [V1, W_], [[['var', 'w', 0]], [['set', 'b', 1]]], []], ['cases', [W_, V1], [[], [['var', 'w', 1], ['set', 'c', 1]]], [['set', 'c', 2]]]],
  'the same, by value': [['casesOf', V1, [7, 1, W_], [[['var', 'v', 1]], [['set', 'b', 1]], [['set', 'b', 2]]], []], ['casesOf', V1, [7, 1, W_], [[['set', 'c', 1]], [['var', 'w', 1]], [['set', 'c', plus(W_, 5)]]], []]],
  'no case matches': [['casesOf', A_, [1, 2], [[['set', 'b', 1]], [['set', 'b', 2]]], [['set', 'b', 3]]]],
});
/** A list that is walked stays as it was when the loop started. */
const EACH_RULES = {
  'a Value Switch between two variables': [['var', 'w', 3], ['var', 'v', plus(V, 1)], ['set', 'b', { choose: [{ v: 'w' }, V, W_] }], ['var', 'w', 0], ['set', 'c', { choose: [W_, V, plus(W_, 9)] }]],
  'an array is walked while it changes': [['arr', 0, 1], ['arr', 1, 2], ['each', ARR, [['arr', 3, 100], ['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_], ['set', 'c', { at: 3 }]],
  'one node is the array walked and the array asked': [['each', one('arr', ARR), [['arr', plus({ i: 1 }, 0), plus({ i: 1 }, 10)], ['arr', 2, plus(W_, 1)], ['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_], ['set', 'c', { at: 2 }]],
  'one array is walked in either branch': [['if', ['>', A_, 1], [['each', one('arr', ARR), [['var', 'w', plus(W_, { x: 1 })]]]], [['each', one('arr', ARR), [['var', 'w', plus(W_, plus({ x: 1 }, 1))]]]]], ['set', 'b', W_]],
  "a loop two paths reach, its index in a sum, no variable": [['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [['set', 'c', 1]], [['set', 'c', 2]]], ['loop', 3, [['if', ['>', A_, 2], [['set', 'b', plus({ i: 1 }, 1)]], [['set', 'c', plus({ i: 1 }, 1)]]]]]], []], ['set', 'c', 7]],
  'an array is walked in a branch and again after it': [['if', ['>', A_, 1], [['each', one('arr', ARR), [['var', 'w', plus(W_, { x: 1 })]]]], []], ['arr', 0, 1], ['each', one('arr', ARR), [['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
};
/** Agents only: how many are near, by a radius that was set on the way. */
const NEAR_RULES = {
  'the radius of a list is set on the way': [['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]], ['set', 'b', { near: V }]],
  'as many lists as the engines have, met four ways': [
    ['pick', A_, [[['var', 'v', 1], ['var', 'w', 2]], [['var', 'v', 2], ['var', 'w', 1]], [['var', 'v', 2], ['var', 'w', 2]], [['var', 'v', 1], ['var', 'w', 1]]]],
    ['set', 'b', plus(plus({ near: V }, { near: W_ }), plus({ near: V }, 100))], ['if', ['>', V, 1], [['set', 'c', { near: W_ }]], [['set', 'c', 3]]]],
  'one list, its radius set between two uses': [['var', 'v', 2], ['set', 'b', one('n', { near: V })], ['var', 'v', 1], ['set', 'c', one('n', { near: V })]],
  'one list is walked and asked again with another radius': [
    ['var', 'v', 2], ['each', one('l', { nearby: V }), [['var', 'v', 1], ['each', one('l', { nearby: V }), [['var', 'w', plus(W_, 1)]]], ['var', 'v', 0]]], ['set', 'b', W_], ['set', 'c', V]],
  'one list is walked while its body asks for a longer one': [
    ['var', 'v', 2], ['each', one('l', { nearby: V }), [['var', 'v', 3], ['each', one('l', { nearby: V }), [['var', 'w', plus(W_, 1)]]], ['var', 'v', 2], ['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
};
/** Agents only: rules that fill many lists. WebAssembly has room for 16 as long as there may
 *  be agents (100 here), all at the same time; a pass of a loop gives its room back. */
const BOTH = { join: [{ nearby: 2 }, { nearby: 1.2 }] }, CLOSE = one('l', { join: [{ nearby: 1 }, { nearby: 1.2 }] });
const ROOM_RULES = {
  'a loop fills a new list with every pass': [['loop', 900, [['var', 'w', plus(W_, { len: BOTH })]]], ['set', 'b', W_], ['set', 'c', { len: BOTH }]],
  'a list from before the loop, read in it and after it': [
    ['set', 'c', { len: CLOSE }], ['loop', 900, [['var', 'w', plus(W_, { len: { join: [{ nearby: 2 }, CLOSE] } })]]], ['each', CLOSE, [['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
  'loops in loops, around a list that is walked': [
    ['each', BOTH, [['loop', 200, [['each', { join: [{ nearby: 1.2 }, { nearby: 2 }] }, [['var', 'w', plus(W_, 1)]]]]], ['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
  'lists in the branches of a loop': [
    ['loop', 900, [['if', ['>', { i: 1 }, 450], [['var', 'w', plus(W_, { len: BOTH })]], [['var', 'v', { len: BOTH }], ['var', 'w', plus(W_, 1)]]]]], ['set', 'b', W_], ['set', 'c', V]],
  'an array is copied to be walked, with every pass': [['loop', 900, [['each', ARR, [['arr', 0, plus({ x: 1 }, 1)]]]]], ['set', 'b', { at: 0 }]],
};
/** The same for cells. A list that is the same in every pass is made once, before the loop, so
 *  here they ask for a variable that the loop sets. */
const MANY = { join: [{ around: 1 }, { join: [{ around: 2 }, { around: 3 }] }] }, OF_V = { join: [{ around: V }, one('l', { around: 1 })] };
const CELL_LIST_RULES = {
  'a Value Switch between two arrays': [['var', 'w', 1], ['arr', 1, 8], ['each', { choose: [W_, ARR, ARR] }, [['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
  'neighbours that hold the number in a variable': [['var', 'v', plus(A_, 1)], ['set', 'b', { len: { around: V } }], ['set', 'c', { count: { around: V } }]],
  'neighbours that hold the count of others': [['set', 'b', { len: { around: { count: { around: 1 } } } }]],
};
const CELL_ROOM_RULES = {
  'a loop fills a new list with every pass': [['var', 'v', 3], ['loop', 900, [['var', 'w', plus(W_, { len: OF_V })], ['var', 'v', 2]]], ['set', 'b', W_], ['set', 'c', { len: MANY }]],
  'a list from before the loop, read in it and after it': [
    ['set', 'c', { len: one('l', { around: 1 }) }], ['loop', 900, [['var', 'v', 2], ['var', 'w', plus(W_, { len: OF_V })]]], ['set', 'b', plus(W_, { len: { join: [one('l', { around: 1 }), { around: 3 }] } })]],
  'loops in loops, around a list that is walked': [['var', 'v', 2], ['each', OF_V, [['loop', 300, [['each', { join: [{ around: V }, { around: 1 }] }, [['var', 'w', plus(W_, 1)]]], ['var', 'v', 0]]], ['var', 'w', plus(W_, 1)]]], ['set', 'b', W_]],
  'lists in the branches of a loop': ROOM_RULES['lists in the branches of a loop'].map(function swap(x) { return x === BOTH ? MANY : Array.isArray(x) ? x.map(swap) : x?.len || x?.sum ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, swap(v)])) : x; }),
};
/** An indicator is written and read again: under EVERY root, one number for all. */
const INDICATOR_RULES = {
  'an indicator, without a meeting point': [['ind', 'k', plus(A_, 1)], ['set', 'b', K]],
  'an indicator read, written and read again': [['set', 'b', K], ['up', 'k', plus(A_, 1)], ['set', 'c', plus(K, 1)]],
  'an indicator set in both branches': [['meet', ['>', A_, 1], [['ind', 'k', 1]], [['ind', 'k', 2]]], ['set', 'b', K]],
  'an indicator set in one branch and asked in a condition': [['if', ['>', A_, 1], [['ind', 'k', 5]], []], ['if', ['>', K, 3], [['set', 'b', 1], ['ind', 'k', 0]], [['set', 'b', 2]]], ['set', 'c', K]],
  'an indicator counted up in a loop and read in it': [['loop', 3, [['up', 'k', 1], ['var', 'v', plus(V, K)]]], ['set', 'b', V], ['set', 'c', K]],
  'an indicator read in a loop before it is counted up': [['loop', 3, [['var', 'v', plus(V, K)], ['up', 'k', 2]]], ['set', 'b', V]],
  'an indicator after the paths, one of which counts': [['twice', [['up', 'k', 1]], [['var', 'v', K]]], ['set', 'b', plus(K, V)]],
};
/** The one of them that has ONE answer where all cells or agents run side by side. */
const ALL_ALIKE = 'an indicator that everyone sets to the same number';
INDICATOR_RULES[ALL_ALIKE] = [['set', 'c', 1], ['ind', 'k', 4], ['set', 'b', plus(K, 1)]];
/** One Get Indicator wired to several places reads ONCE, before the first of them. */
const ONCE = one('once', K);
const READ_ONCE = {
  'before and after it is set': r => [['set', 'b', r], ['ind', 'k', plus(A_, 5)], ['set', 'c', r]],
  'in a branch that sets it, and after the branch': r => [['if', ['>', A_, 1], [['set', 'b', r], ['ind', 'k', 50]], []], ['set', 'c', plus(r, 1)]],
};
/** An attribute is written and read again: only under roots where a write is seen at once. */
const ATTRIBUTE_RULES = {
  'an attribute, without a meeting point': [['set', 'c', plus(A_, 1)], ['set', 'b', { a: 'c' }]],
  'an attribute read, written and read again, without a meeting point': [['set', 'b', { a: 'c' }], ['set', 'c', plus(A_, 1)], ['set', 'b', { a: 'c' }]],
  'an attribute set in both branches': [['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'b', { a: 'c' }]],
  'an attribute set in one branch': [['meet', ['>', A_, 1], [['set', 'a', 9]], []], ['set', 'b', plus(A_, 1)], ['set', 'c', A_]],
  'a meeting point in one branch, the attribute read behind the next': [['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'a', 9]], [['set', 'c', 3]]], ['set', 'b', { a: 'c' }]],
  'an attribute and a variable': [['meet', ['>', A_, 1], [['set', 'c', 1], ['var', 'v', 3]], [['set', 'c', 2]]], ['set', 'b', plus({ a: 'c' }, V)]],
};
/** Agents only: read again in a loop over the bonds. Everyone has two. */
const AGENT_ATTRIBUTE_RULES = {
  'an attribute read before a loop over the bonds and in it, after a write': [['set', 'b', { a: 'c' }], ['bonds', [['set', 'c', plus({ a: 'c' }, 1)], ['var', 'v', plus(V, { a: 'c' })]]], ['set', 'b', V]],
  'an attribute that the loop over the bonds writes last': [['var', 'w', { a: 'c' }], ['bonds', [['var', 'v', plus(V, { a: 'c' })], ['set', 'c', plus(W_, 4)]]], ['set', 'b', V]],
};
const cases = function* () {
  for (const root of Object.keys(ROOTS)) if (!ONLY || root === ONLY) for (const d3 of [false, true]) for (const sync of [true, false]) {
    yield { root, sync, d3 };
    if (ROOTS[root].kind === 'agents') yield { root, sync, d3, cells: !sync };
  }
};
const nameOf = o => `${o.root} ${o.sync ? 'sync' : 'async'}${o.cells === undefined ? '' : o.cells ? ' (cells sync)' : ' (cells async)'} ${o.d3 ? '3D' : '2D'}`;
const isStep = o => ['step', 'initEvent', 'behaviourStep', 'periodicStep'].includes(o.root);
/** Does the rule see its own writes to an attribute? */
const seesWrites = o => (isStep(o) ? !o.sync : o.root === 'divisionEvent' || o.root === 'agentInputMapping');

// ===========================================================================
// B. Random rules
// ===========================================================================
function randomRule(seed, o) {
  for (let salt = 0; ; salt += 100000) {
    const program = anyRule(seed + salt, o);
    largest = 0;
    expected(program, o, countOf(o));
    if (largest < 2 ** 24) return program;
  }
}
function anyRule(seed, o) {
  let state = (seed * 2654435761) >>> 0 || 1, meetings = 0;
  const int = n => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % n; };
  const pickOne = list => list[int(list.length)];
  // Where indicators are asked for, two more things to read and to do.
  const ind = o.indicators;
  const attributes = ['a', ...(o.root === 'inputColor' && !o.sync ? [] : ['b', 'c'])];
  const E = (depth, inLoop) => pickOne([
    () => int(9), () => ({ a: pickOne(attributes) }), () => ({ v: pickOne(['v', 'w']) }), () => ({ v: pickOne(['v', 'w']) }), () => ({ at: pickOne([int(4), A_]) }),
    () => (inLoop ? { i: 1 } : { v: 'v' }), () => pickOne(shared), () => (depth > 0 ? { sum: [E(depth - 1, inLoop), E(depth - 1, inLoop)] } : { v: 'w' }),
    ...(ind ? [() => K, () => K] : []), ...(o.chance ? [() => R1, () => R1, () => plus(V, R1)] : []), ...(o.chance > 1 ? [() => R2, () => R, () => plus(R1, R2)] : []),
  ])();
  // One node each, wherever it is used. `a` is never written here: one node that reads an
  // attribute reads it once (compiler-core.md), which this file has no word for.
  const shared = [V, W_, { at: 1 }, plus(V, W_), plus(V, A_), plus({ at: A_ }, V)].map((of, k) => one(`shared${k}`, of));
  const COND = inLoop => [pickOne(['==', '>', '<']), E(1, inLoop), int(8)];
  const body = (depth, inLoop, n = 1 + int(3)) => Array.from({ length: n }, () => statement(depth, inLoop));
  const statement = (depth, inLoop) => {
    if (ind && int(4) === 0) return [pickOne(['ind', 'up']), 'k', E(1, inLoop)];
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
    const other = int(6);
    if (other === 0) return ['cases', [E(0, inLoop), E(0, inLoop)], [body(depth - 1, inLoop), branch()], branch()];
    if (other === 1) return ['casesOf', E(0, inLoop), [E(0, inLoop), int(8)], [body(depth - 1, inLoop), branch()], branch()];
    if (other === 2) return ['each', one('list', ARR), body(depth - 1, true)];
    if (other === 3) return ['range', int(3), pickOne([A_, int(4)]), body(depth - 1, true)];
    return int(2) || o.chance /* a node is shared within one canvas */ ? ['loop', pickOne([1 + int(3), A_]), body(depth - 1, true)] : ['macro', [['var', 'v', E(1, false)], ...body(depth - 1, false)]];
  };
  return [...body(3, false, 3 + int(3)), ['set', 'b', plus(V, { at: int(4) })], ['set', 'c', W_]];
}

// ===========================================================================
// C. Chance: against the same rule drawn by hand
// ===========================================================================
const R = { chance: 1 };
const CHANCE = {
  'a number drawn after the meeting point': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['set', 'b', plus(V, R)]],
  'a number drawn in a loop after it': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['loop', 4, [['arr', { i: 1 }, R]]], ['set', 'b', { at: 0 }], ['set', 'c', { at: 3 }]],
  'a number drawn in a loop, added to the variable': [['meet', ['>', A_, 1], [['var', 'v', 1000]], [['var', 'v', 2000]]], ['loop', 4, [['arr', { i: 1 }, plus(V, R)]]], ['set', 'b', { at: 0 }], ['set', 'c', { at: 3 }]],
  'a number drawn in a loop, nothing set on the way': [['meet', ['>', A_, 1], [['set', 'c', 1]], []], ['loop', 4, [['set', 'b', R]]]],
};

// ===========================================================================
// H. One random node, several uses
// ===========================================================================
const R1 = one('r1', R), R2 = one('r2', R);
const minus = (x, y) => ({ minus: [x, y] });
const FOR_ANY_NUMBER = 'in both branches and after them, compared';
const DRAWN_ONCE = {
  'in a branch and after it': [['if', ['>', A_, 1], [['set', 'b', R1]], []], ['set', 'c', R1]],
  'in both branches': [['if', ['>', A_, 1], [['set', 'b', R1]], [['set', 'c', R1]]]],
  'only in a branch': [['if', ['>', A_, 1], [['set', 'b', R1], ['set', 'c', plus(R1, 1)]], []]],
  'after branches that meet': [['meet', ['>', A_, 1], [['var', 'v', 1]], []], ['set', 'b', plus(V, R1)], ['set', 'c', R1]],
  'in a branch and after they meet': [['meet', ['>', A_, 1], [['var', 'v', R1]], []], ['set', 'b', V], ['set', 'c', R1]],
  'computed with, before and after a variable is set': [['set', 'b', plus(V, R1)], ['var', 'v', 2], ['if', ['>', A_, 1], [['set', 'b', plus(V, R1)]], []], ['set', 'c', plus(V, R1)]],
  'before a loop, in it and after it': [['set', 'b', R1], ['loop', 3, [['var', 'w', plus(W_, R1)]]], ['set', 'c', plus(W_, R1)]],
  'anew with every pass, in a branch of the loop and after it': [['loop', 3, [['if', ['>', A_, 1], [['var', 'w', plus(W_, R1)]], []], ['var', 'v', plus(V, plus(R1, { i: 1 }))]]], ['set', 'b', V], ['set', 'c', W_]],
  'in the cases of a Switch and after it': [['cases', [A_, 1], [[['var', 'v', plus(V, R1)]], [['var', 'w', R1]]], [['var', 'v', 0]]], ['set', 'b', V], ['set', 'c', plus(W_, R1)]],
  'from a number the loop gives, in a branch and after it': [['arr', 1, 500], ['each', ARR, [['if', ['>', A_, 1], [['var', 'v', plus(V, one('r1', { chance: 1, from: { x: 1 } }))]], []], ['var', 'w', plus(W_, one('r1', { chance: 1, from: { x: 1 } }))]]], ['set', 'b', V], ['set', 'c', W_]],
  'which another one starts from': [['if', ['>', A_, 1], [['set', 'b', one('r2', { chance: 1, from: R1 })]], []], ['set', 'c', plus(one('r2', { chance: 1, from: R1 }), R1)]],
  'as the test of a branch, and in it': [['if', ['>', R1, 499], [['set', 'b', R1]], [['set', 'c', R1]]]],
  'in a branch of a macro and in the macro after it': [['macro', [['if', ['>', A_, 1], [['set', 'b', R1]], []], ['set', 'c', R1]]]],
  // Whatever the number is, the answer is known: also for a real card.
  [FOR_ANY_NUMBER]: [['if', ['>', A_, 1], [['var', 'w', plus(R1, 3)]], [['var', 'w', plus(R1, 4)]]], ['set', 'b', minus(W_, R1)]],
};

// ===========================================================================
// I. Lists
// ===========================================================================
const TWO = { two: 1 }, NEAR2 = { nearby: 2 }, HAS_A = one('has', A_);
/** The arrays hold numbers of agents, one place without an agent, some numbers twice. */
const FILL = [['arr', 0, 1], ['arr', 1, plus(A_, 2)], ['arr', 2, -1], ['arr', 3, 9], ['two', 0, 3], ['two', 5, 0], ['two', 11, plus(A_, 4)]];
const LISTS = { 'an array variable': ARR, 'a Value Switch between two arrays': { choose: [HAS_A, ARR, TWO] }, 'a Value Switch in a Value Switch': { choose: [HAS_A, { choose: [{ at: 2 }, TWO, ARR] }, { choose: [HAS_A, ARR, TWO] }] } };
LISTS['where the array holds 2'] = { matching: TWO, is: 2 };
LISTS['where another list holds not 9'] = { matching: { choose: [HAS_A, ARR, TWO] }, is: 9, by: 'noneIs' };
LISTS['a Value Switch between positions and an array'] = { choose: [HAS_A, { matching: ARR, is: -1, by: 'anyGreater' }, ARR] };
const AGENT_LISTS = {
  'the agents nearby': NEAR2, 'a Value Switch between the agents nearby and an array': { choose: [HAS_A, NEAR2, ARR] }, 'the same, the other way round': { choose: [HAS_A, TWO, NEAR2] },
  'a Value Switch between what agents hold and an array': { choose: [HAS_A, { attr: NEAR2 }, ARR] }, 'a Value Switch between an array and what agents hold': { choose: [HAS_A, ARR, { attr: NEAR2 }] }, 'a Value Switch between filtered and joined agents': { choose: [HAS_A, { filter: ARR, holds: 1 }, { join: [ARR, NEAR2] }] },
};
const folded = (fold, op, is) => l => [['set', 'b', { fold, op, of: l, is }]];
const TAKERS = {
  'For Each': l => [['each', l, [['var', 'w', plus(W_, plus({ x: 1 }, { i: 1 }))]]], ['set', 'b', W_]], 'Array Length': l => [['set', 'b', { len: l }]],
  'Get Array Element': l => [['set', 'b', { get: l, place: 1 }], ['set', 'c', { get: l, place: 30 }]],
  ...Object.fromEntries([['aggregate', ['sum', 'product', 'min', 'max', 'and', 'or']], ['groupOperator', ['sum', 'product', 'min', 'max', 'and', 'or']], ['groupCounting', ['equals', 'greater', ...RANGES.map(r => r.join(' '))]], ['groupStatement', ['hasA', 'allGreater']]]
    .flatMap(([node, ops]) => ops.map(op => [`${node} ${op}`, folded(node, op, 2)]))),
  'Get Random from options': l => [['set', 'b', { any: l }]],
  'For Each that changes the arrays': l => [['each', l, [['arr', 3, 1], ['two', 11, 1], ['var', 'w', plus(W_, { x: 1 })]]], ['set', 'b', W_]],
};
const AGENT_TAKERS = {
  'Filter Agents': l => [['set', 'b', { len: one('kept', { filter: l, holds: 1 }) }], ['set', 'c', { fold: 'aggregate', op: 'sum', of: one('kept', { filter: l, holds: 1 }) }]], 'Get Agents Attribute': l => [['set', 'b', { fold: 'aggregate', op: 'sum', of: { attr: l } }]],
  'Join Agents': l => [['set', 'b', { len: { join: [one('l', l), ARR] } }], ['set', 'c', { fold: 'aggregate', op: 'sum', of: { join: [ARR, one('l', l)] } }]],
};
AGENT_TAKERS['Pick Random Agent'] = l => [['set', 'b', { anyAgent: l }]];
AGENT_TAKERS['Pick N Random Agents'] = l => [['set', 'b', { get: { someAgents: l }, place: 0 }]];
/** A list that was asked for its median is as it was: in the order it had. */
const AFTER_MEDIAN = agents => {
  const asked = (l, op) => [...FILL, ['set', 'b', { times: [{ fold: 'aggregate', op, of: l }, 2] }], ['set', 'c', { fold: 'aggregate', op: 'sum', of: { matching: l, is: 3, by: 'greater' } }]], own = one('own', agents ? { attr: ARR } : { matching: ARR, is: -1, by: 'greater' });
  return { 'the order of an array after its median': asked(ARR, 'median'), 'the order of a list after its median': asked(own, 'median') };
};
/** One node in both branches, and again after its array was set. */
const IN_BOTH = x => [['if', ['>', A_, 1], [['arr', 1, 2], ['set', 'b', x]], [['arr', 2, 2], ['set', 'b', x]]], ['arr', 3, 2], ['set', 'c', x]];
const COUNTED = {
  'the count': one('n', { fold: 'groupCounting', op: 'equals', of: ARR, is: 2 }), 'the assertion': one('n', { fold: 'groupStatement', op: 'hasA', of: ARR, is: 2 }),
  'the positions': one('n', { fold: 'aggregate', op: 'sum', of: { matching: ARR, is: 2 } }), 'the positions of the assertion': one('n', { fold: 'aggregate', op: 'sum', of: { matching: ARR, is: 2, by: 'noneIs' } }),
  'the count and the positions': plus({ count: one('n', { matching: ARR, is: 2 }) }, { fold: 'aggregate', op: 'sum', of: one('n', { matching: ARR, is: 2 }) }),
};
const NUMBERS = { these: [...Array(31)].map((_, k) => plus(A_, (k * 7) % 31)) };
/** Longer than the world has room for agents. */
const LONGER_THAN_AGENTS = { 'what they hold': { attr: TWO }, 'the agents that hold the same': { filter: TWO, holds: A_ }, 'the positions above 0': { matching: TWO, is: -1, by: 'anyGreater' }, 'the positions among 31 numbers': { matching: NUMBERS, is: -1, by: 'greater' } };
const MANY_WRITTEN = 'Set Attribute of many agents';
/** Longer than twice the largest neighbourhood, which is 5. */
/** The last wire leads from a number that is the same for all. */
const SEVERAL = { 'the sum of two numbers, one of them the same everywhere': { fold: 'aggregate', op: 'sum', of: { these: [A_, 3] } }, 'the smallest of two, one of them the same everywhere': { fold: 'groupOperator', op: 'min', of: { these: [A_, 1] } } };
/** Lists and a loop's index, reached only through the second of several wires. */
const BEHIND = agents => ({
  'the length of a list as the second of two numbers': [['set', 'b', { fold: 'aggregate', op: 'sum', of: { these: [A_, { len: agents ? { nearby: 2 } : { around: 1 } }] } }]],
  "a loop's index as the second of two numbers": [['loop', 3, [['var', 'w', plus(W_, { fold: 'aggregate', op: 'sum', of: { these: [A_, { i: 1 }] } })]]], ['set', 'b', W_]],
});
const LONG = {
  'median of 31 numbers': { fold: 'aggregate', op: 'median', of: NUMBERS },
  'a union of three neighbourhoods': { len: { join: [{ join: [{ hood: 'ring' }, { hood: 'row' }] }, { hood: 'next' }] } }, 'a union of four, with one twice': { len: { join: [{ join: [{ hood: 'ring' }, { hood: 'row' }] }, { join: [{ join: [{ hood: 'next' }, { hood: 'ring' }] }, { hood: 'last' }] }] } },
  'a union of a neighbourhood and a long array': { len: { join: [{ hood: 'ring' }, TWO] } },
};

// ===========================================================================
// J. Decimals: what a list holds and what it is compared with, whole or not
// ===========================================================================
const half = x => ({ half: x }), HALVES = { these: [half(A_), 1.5, plus(half(A_), 1), 2] };
const HOLDING = { 'an array of whole numbers': ARR, 'several whole numbers': { these: [A_, plus(A_, 1), 3, 0] }, 'one whole number': { these: [A_] }, 'several decimals': HALVES, 'one decimal': { these: [half(A_)] } };
const HELD_BY_CELLS = { 'what neighbours hold': { held: 'ring' }, 'the same, by their places': { held: 'ring', places: 1 }, 'what only some neighbours have': { held: 'ring', of: 'd' }, 'the same of those, by their places': { held: 'ring', of: 'd', places: 1 } };
const HELD_BY_AGENTS = { 'what agents hold': { attr: NEAR2 }, 'what only some agents have': { attr: NEAR2, of: 'd' } };
/** [compared with, the high end of a range] */
const FOLDED = [['aggregate', ['sum', 'product', 'min', 'max', 'and', 'or', 'average', 'median']], ['groupOperator', ['sum', 'product', 'min', 'max', 'and', 'or', 'average']]].flatMap(([fold, ops]) => ops.map(op => ({ fold, op })));
/** A number picked at random is the one at the Position given; of nothing it is 0, at -1. */
const PICKED = none => {
  const pick = of => one('pick', { fold: 'groupOperator', op: 'random', of }), off = of => plus(pick(of), { times: [{ get: of, place: { placeOf: pick(of) } }, -1] });
  return { 'one picked of an array': off(ARR), 'one picked of one': plus(pick({ these: [plus(A_, 1)] }), { placeOf: pick({ these: [plus(A_, 1)] }) }), ...(none && { 'one picked of nothing': plus(pick(none), { placeOf: pick(none) }) }), ...(none?.around && { 'is there anything to pick of what only some neighbours have': { fold: 'aggregate', op: 'min', of: { these: [{ placeOf: pick({ held: 'hood', of: 'd' }) }, 0] } } }) };
};
const TO_B = x => [['set', 'b', x]], HALF = half(A_), PART = { minus: [HALF, 1] }; // 0, 0.5, 1, 1.5 and one less
/** A yes or no from every node that does not calculate it with 1 and 0 itself. */
const ANSWERS = {
  'Compare': { than: ['>', A_, 0] }, 'Compare in a range': { than: ['between >= <', A_, 1, 3] }, 'Compare outside a range': { than: ['notBetween >= <', A_, 1, 3] },
  'Group Assert': { fold: 'groupStatement', op: 'hasA', of: ARR, is: plus(A_, 1) }, 'Group Assert with its Positions': one('n', { fold: 'groupStatement', op: 'hasA', of: ARR, is: plus(A_, 1) }),
};
/** Decimals where a Yes or No, a whole number or a count is asked for. */
const DECIMALS = {
  'a Conditional': [['yes', HALF, TO_B(1), TO_B(2)]], 'a Conditional on a negative one': [['yes', PART, TO_B(1), TO_B(2)]], 'a Value Switch': TO_B({ choose: [HALF, 1, 2] }),
  'a Value Switch between lists': TO_B({ len: { choose: [HALF, ARR, TWO] } }),
  ...Object.fromEntries(Object.keys(LOGIC).map(op => [`Logic ${op}`, TO_B({ logic: op, of: op === 'NOT' ? [HALF] : [HALF, PART] })])),
  ...Object.fromEntries(Object.keys(FORMULAS).map(f => [`the formula ${f}`, TO_B({ formula: f, of: [HALF, PART] })])),
  'a Switch with conditions': [['cases', [HALF, PART], [TO_B(1), [['set', 'c', 3]]], TO_B(9)]], 'a Switch on a decimal': [['casesOf', HALF, [1.5, 1, HALF], [TO_B(1), TO_B(2), [['set', 'c', 3]]], TO_B(9)]],
  'a Switch on a whole number': [['casesOf', HALF, [0, 1, HALF], [TO_B(1), TO_B(2), [['set', 'c', 3]]], TO_B(9)]],
};
/** Whole numbers set to a decimal, or changed by one. */
const WHOLE = { 'Set to a decimal': [['set', 'b', HALF], ['set', 'c', PART]], ...Object.fromEntries(Object.keys(GROW).map(op => [`Update, ${op}`, [['set', 'b', 1], ['grow', 'b', op, PART]]])), 'Update, from below 0': [['set', 'b', -4], ['grow', 'b', 'increment', HALF]] };
/** Cells only: an agent's whole number is a decimal of the card, with room for 24 bits. */
const LARGE = { 'Update, past the largest whole number': [['set', 'b', 2 ** 31 - 1], ['grow', 'b', 'increment', HALF]], 'Update, near the largest whole number': [['set', 'b', 2e9 + 1], ['grow', 'b', 'decrement', HALF]] };
function decimalRules(o) {
  const { kind, entity } = ROOTS[o.root];
  return { ...DECIMALS, ...WHOLE, ...(kind === 'cells' && entity && LARGE) };
}
/** The Position that belongs to the result, and the result. */
const SMALLEST = (op, of) => [['set', 'b', plus({ placeOf: { fold: 'groupOperator', op, of } }, 3)], ['set', 'c', plus({ fold: 'groupOperator', op, of }, 1)]];
/** Lists and numbers in one input, a list with nothing in it, a place that is a decimal. */
function listRules(o) {
  const { kind, entity, reads } = ROOTS[o.root], agents = kind === 'agents', there = entity || reads, mixed = { these: [A_, ARR, 5] };
  const none = one('none', agents ? { filter: NEAR2, holds: 99 } : { around: 99 }), total = of => ({ fold: 'aggregate', op: 'sum', of });
  const lists = { 'two arrays': [ARR, TWO], ...(there && (agents ? { 'what agents hold': [{ attr: NEAR2 }, A_], 'what only some agents have': [A_, { attr: NEAR2, of: 'd' }] }
    : { 'what neighbours hold': [{ held: 'ring' }, A_], 'the same, by their places': [{ held: 'ring', places: 1 }, A_], 'what only some neighbours have': [A_, { held: 'ring', of: 'd' }, 7] })) };
  return {
    ...Object.fromEntries(Object.entries(lists).map(([what, these]) => [`the sum of a list and more: ${what}`, [['set', 'b', total({ these })]]])),
    'the median of numbers and a list': [['set', 'b', { times: [{ fold: 'aggregate', op: 'median', of: mixed }, 2] }]],
    'the largest of numbers and a list': SMALLEST('max', mixed),
    'which of numbers and a list are larger': [['set', 'b', { fold: 'groupCounting', op: 'greater', of: mixed, is: 2 }], ['set', 'c', total({ matching: mixed, is: 2, by: 'greater' })]],
    'are any of numbers and a list larger': [['set', 'b', { fold: 'groupStatement', op: 'anyGreater', of: mixed, is: plus(A_, 7) }]],
    'one of numbers and a list at random': [['set', 'b', { any: { these: [ARR, ARR] } }]],
    'the smallest of several numbers': SMALLEST('min', { these: [2, A_, plus(A_, 1)] }), 'the largest of several numbers': SMALLEST('max', { these: [2, A_, plus(A_, 1)] }),
    ...(there && { 'the smallest of nothing': SMALLEST('min', none), 'the largest of nothing, as a list': SMALLEST('max', { these: [none, none] }) }),
    'an array element at a decimal place': [['arr', half(A_), 7], ['arr', PART, 8], ['set', 'b', plus({ at: 0 }, { times: [{ at: 1 }, 100] })], ['set', 'c', { at: half(A_) }]],
  };
}
const WITH = { 'a decimal': [1.5, 2.5], 'a computed decimal': [half(A_), plus(half(A_), 1)], 'a whole number': [plus(A_, 1), 3] };

// ===========================================================================
// Running it
// ===========================================================================
const SEEDS = 60;
const written = [];
/** For a real card: what a WebGPU engine can run, with the values it must give. */
function keep({ label, program, o }) {
  if (!(o.root === 'step' ? o.sync : ['behaviourStep', 'periodicStep'].includes(o.root))) return;
  const n = countOf(o), want = expected(program, o, n), model = modelOf(program, o), names = namesIn(model);
  written.push({ label, opts: { agents: ROOTS[o.root].kind === 'agents', sync: o.sync, d3: o.d3 }, model, attrs: names.map(id => [id, 'integer']), start: names.map(id => Array.from({ length: n }, (_, i) => START[id](i))), want: names.map(id => (want[id] ? Array.from(want[id]) : Array.from({ length: n }, (_, i) => START[id](i)))) });
}
const random = (seed, o) => randomRule(seed + 1000 * Object.keys(ROOTS).indexOf(o.root), o);
/** The rules of a section under one root: { rule: its name, program (or a function that makes
 *  it), o?, made?: by combining lists or by chance, card?: also for a real card, meaning?: what
 *  it means, if not what it says }. */
const RULES_OF = {
  *A(o) {
    const { entity, reads, kind } = ROOTS[o.root], agents = kind === 'agents';
    const near = agents && entity ? { ...NEAR_RULES, ...ROOM_RULES } : !agents && (entity || reads) ? { ...CELL_LIST_RULES, ...CELL_ROOM_RULES } : {};
    const own = seesWrites(o) ? { ...ATTRIBUTE_RULES, ...(agents && AGENT_ATTRIBUTE_RULES) } : {};
    for (const [rule, program] of Object.entries({ ...RULES, ...EACH_RULES, ...near, ...own })) yield { rule, program, card: true };
  },
  *B(o) { for (let seed = 1; seed <= SEEDS; seed++) yield { rule: `rule ${seed}`, program: () => random(seed, o), made: true, card: true }; },
  *G(o) {
    for (const [rule, program] of Object.entries(INDICATOR_RULES)) yield { rule, program, card: rule === ALL_ALIKE };
    for (let seed = 1; seed <= SEEDS; seed++) yield { rule: `random rule ${seed}`, program: () => random(seed, { ...o, indicators: true }), made: true };
    // The same rule that first puts it into a variable says what reading once gives.
    for (const [rule, program] of Object.entries(READ_ONCE)) yield { rule: `one Get Indicator used ${rule}`, program: program(ONCE), meaning: [['var', 'w', K], ...program(W_)] };
  },
  *H(o) {
    for (const [rule, program] of Object.entries(DRAWN_ONCE)) yield { rule: `one random node, ${rule}`, program, card: rule === FOR_ANY_NUMBER };
    for (let seed = 1; seed <= SEEDS; seed++) yield { rule: `random rule ${seed}`, program: () => random(seed, { ...o, chance: true }), made: true };
    // Several nodes: which draws first is not written down anywhere, but agents have it alike.
    if (ROOTS[o.root].abi === 'loop' && ROOTS[o.root].entity) for (let seed = 1; seed <= SEEDS; seed++) yield { rule: `random rule ${seed} with several random nodes`, program: () => random(seed, { ...o, chance: 2 }), made: true, alike: true };
  },
  *I(o) {
    const spec = ROOTS[o.root], agents = spec.kind === 'agents', alone = !spec.entity;
    const lists = { ...LISTS, ...(agents && !alone && AGENT_LISTS) }, takers = { ...TAKERS, ...(agents && !alone && { ...AGENT_TAKERS, ...(seesWrites(o) && { [MANY_WRITTEN]: l => [['all', l, 6]] }) }) };
    for (const [list, l] of Object.entries(lists)) for (const [taker, rule] of Object.entries(takers)) {
      if (/Element|Random/.test(taker) && JSON.stringify(l).includes('nearby')) continue; // they come in no order
      yield { rule: `${taker}: ${list}`, program: [...FILL, ...rule(l)], made: true, card: !taker.includes('Random') && taker !== MANY_WRITTEN, noGpu: taker === MANY_WRITTEN }; // no order between agents there
    }
    for (const [rule, program] of Object.entries(AFTER_MEDIAN(agents && !alone))) yield { rule, program, card: true };
    for (const [what, x] of Object.entries(COUNTED)) yield { rule: `${what} in both branches and after them`, program: IN_BOTH(x), card: true };
    if (agents && !alone) for (const [what, l] of Object.entries(LONGER_THAN_AGENTS)) {
      yield { rule: `an array that names more agents than there are, ${what}`, program: [['set', 'b', { len: one('l', l) }], ['set', 'c', { fold: 'aggregate', op: 'sum', of: one('l', l) }]], o: { ...o, full: true }, card: true };
    }
    for (const [rule, e] of Object.entries({ ...SEVERAL, ...(!agents && LONG) })) yield { rule, program: [['set', 'b', e]], card: true };
    if (!alone) for (const [rule, program] of Object.entries(BEHIND(agents))) yield { rule, program, card: true };
  },
  *J(o) {
    const spec = ROOTS[o.root], agents = spec.kind === 'agents', there = spec.entity || spec.reads;
    const rules = PICKED(there && (agents ? { filter: NEAR2, holds: 99 } : { around: 99 }));
    // Sixteen times the result is whole for these lists.
    for (const { fold, op } of FOLDED) for (const list of ['an array of whole numbers', 'several decimals', 'one decimal']) rules[`${fold} ${op}: ${list}`] = { times: [{ fold, op, of: HOLDING[list] }, 16] };
    if (there) for (const by of Object.keys(KEEPS)) for (const [other, [is]] of Object.entries(WITH)) rules[`${by}: those who hold it, with ${other}`] = { len: agents ? { filter: NEAR2, holds: is, by } : { around: is, by } };
    const programs = Object.entries(rules).map(([rule, e]) => [rule, [['set', 'b', e]]]);
    let k = 0;
    for (const [list, l] of Object.entries({ ...HOLDING, ...(there && (agents ? HELD_BY_AGENTS : HELD_BY_CELLS)) })) for (const [other, [is, to]] of Object.entries(WITH)) for (const op of Object.keys(PASSES)) {
      if (!['step', 'behaviourStep'].includes(o.root) && k++ % 7) continue;
      const where = one('where', { matching: l, is, to, by: op });
      programs.push([`${op}: ${list}, with ${other}`, [['set', 'b', { fold: ASSERTS.includes(op) ? 'groupStatement' : 'groupCounting', op, of: l, is, to }], ['set', 'c', l.attr ? { len: where } : plus({ fold: 'aggregate', op: 'sum', of: where }, { len: where })]]]); // agents nearby come in no order
    }
    for (const [rule, program] of programs) yield { rule, program: [...FILL, ...program], made: true, card: true };
  },
  *K(o) { for (const [rule, program] of Object.entries(decimalRules(o))) yield { rule, program: [...FILL, ...program], card: true }; },
  *M(o) {
    if (!['step', 'behaviourStep'].includes(o.root) || o.d3 || o.cells !== undefined) return;
    for (const f of Object.keys(CALCULATING)) yield { rule: f, program: TO_B({ formula: f, of: [HALF, PART] }), card: true };
    // A whole number and a yes or no as the inputs: other types on two of the engines.
    yield { rule: 'a + b == 1, of a whole number and a yes or no', program: TO_B({ formula: 'a + b == 1', of: [A_, { logic: 'NOT', of: [A_, A_] }] }), card: true };
    yield { rule: 'the powers of a Math node', program: TO_B({ formula: 'a == 1 OR a < -0.4', means: a => a === 1 || a < -0.4, of: [{ power: [PART, A_] }] }), card: true };
    const answers = { ...ANSWERS, ...(ROOTS[o.root].kind === 'cells' && Object.fromEntries(['hasA', 'allLesser'].map(op => [`Group Assert of the neighbours, ${op}`, { fold: 'groupStatement', op, of: { held: 'ring' }, is: plus(A_, 1) }]))) };
    for (const [name, x] of Object.entries(answers)) for (const [use, program] of Object.entries({
      'a formula compares it with 1': TO_B({ formula: 'a == 1', means: a => a === 1, of: [x] }), 'a formula divides by it': TO_B({ formula: '2 / a == 0', means: a => a === 0, of: [x] }),
      'a Compare compares it with 1': TO_B({ than: ['==', x, 1] }), 'a Compare compares it with another': TO_B({ than: ['==', x, { than: ['>', 1, 0] }] }),
      'counted in a list': [['arr', 0, x], ...TO_B({ fold: 'groupCounting', op: 'equals', of: ARR, is: 1 })],
      'a Switch looks for 1': [['casesOf', x, [1], [TO_B(7)], TO_B(5)]],
    })) yield { rule: `${name}: ${use}`, program: [...FILL, ...program], card: true };
  },
  *L(o) { for (const [rule, program] of Object.entries(listRules(o))) yield { rule, program: [...FILL, ...program], card: !rule.includes('random') }; },
};
/** WASM against JS, for rules whose answer is not written down. */
async function alike(M, program, o) {
  const got = await run(M, program, o), js = got[0][1], wasm = got.find(([engine]) => engine === 'WASM')?.[1];
  return typeof js === 'string' ? js : wasm && differs(wasm, js);
}
/** Every case of a section, not yet drawn. */
const casesIn = section => [...cases()].flatMap(o => [...RULES_OF[section](o)].map(c => ({ o, ...c, label: `${section} ${c.rule} [${nameOf(o)}]` })));

const hashOf = all => createHash('sha1').update(all.map(c => c.label).join('\n')).digest('hex').slice(0, 12);
const programOf = c => (typeof c.program === 'function' ? c.program() : c.program);
async function judge(M, c) {
  const wrong = c.alike ? await alike(M, programOf(c), c.o) : await check(M, programOf(c), c.o, c.meaning);
  return c.noGpu ? wrong.replace(/( \| )?WebGPU: not supported$/, '') : wrong;
}
/** What someone wrote down, under the two roots that most rules have, is always run. */
const always = c => !c.made && ['step', 'behaviourStep'].includes(c.o.root) && !c.o.d3 && c.o.cells === undefined;
/** The cases of a section that are run: all of them, if they are not those that `--pick` saw. */
function chosen(section, picked = PICKED_CASES) {
  const all = casesIn(section), known = picked[section];
  if (FULL || WRITE || ONLY || SECTION) return all;
  if (known?.all !== hashOf(all)) { console.log(`section ${section} has other cases than when they were picked, so all are run: node scripts/verify-meeting-paths.mjs --pick`); return all; }
  const cases = new Set(known.cases);
  return all.filter(c => cases.has(c.label) || always(c));
}

/** `taken`: which cases of a section are run. */
async function sections(M, report, only, taken = chosen) {
  const wants = x => !only || only.includes(x);
  for (const section in RULES_OF) if (wants(section)) for (const c of taken(section)) {
    report(c.label, await judge(M, c));
    if (WRITE && c.card) keep({ ...c, program: programOf(c) });
  }
  if (wants('C')) for (const o of cases()) for (const [rule, program] of Object.entries(CHANCE)) {
    const name = nameOf(o), drawn = await run(M, byHand(program), o), met = await run(M, program, o);
    report(`C ${rule} [${name}]`, met.map(([engine, got], i) => { const d = typeof drawn[i][1] === 'string' ? drawn[i][1] : differs(got, drawn[i][1]); return d && `${engine}: ${d} (by hand)`; }).filter(Boolean).join(' | '));
    if (rule.includes('in a loop') && program[1][0] === 'loop') for (const [engine, got] of met) {
      if (typeof got !== 'string' && rule !== 'a number drawn in a loop, nothing set on the way') report(`C ${rule}: a new number each time [${name}] ${engine}`, (ROOTS[o.root].entity ? [...got.b].every((x, i) => x === got.c[i]) : got.ind[1] === got.ind[2]) ? 'every pass gave the same number' : '');
    }
  }
  if (wants('H')) await picks(M, report);
  if (wants('D')) await unchanged(M, report);
  if (wants('E')) await room(M, report);
  if (wants('F')) await others(M, report);
}

/** H, the other nodes that draw: a pick among the two bonded agents, stored in a branch and after it. */
async function picks(M, report) {
  for (const o of [{ root: 'behaviourStep', sync: true, d3: false }, { root: 'behaviourStep', sync: false, d3: true }]) for (const type of ['pickRandomAgent', 'pickNRandomAgents', 'groupOperator']) {
    const model = modelOf([['if', ['>', A_, 1], [['set', 'b', 0]], []], ['set', 'c', 0]], o), nodes = model.agentGraphNodes, edges = model.agentGraphEdges;
    const node = (nodeType, config = {}) => { const id = `x${nodes.length}`; nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } }); return id; };
    const wire = (a, out, b, into) => edges.push({ id: `w${edges.length}`, source: a, target: b, sourceHandle: `output_value_${out}`, targetHandle: `input_value_${into}` });
    const bonded = node('getBondedAgents'), pick = node(type, { operation: 'random', _port_n: '1' });
    let from = [pick, type.startsWith('pick') ? 'value' : 'result'];
    if (type.startsWith('pick')) wire(bonded, 'agents', pick, 'agents');
    else { const values = node('getAgentsAttribute', { attributeId: 'a' }); wire(bonded, 'agents', values, 'agents'); wire(values, 'values', pick, 'values'); }
    if (type === 'pickNRandomAgents') { const first = node('arrayElement', { _port_position: '0' }); wire(pick, 'value', first, 'array'); from = [first, 'value']; }
    for (const n of nodes) if (n.data.nodeType === 'setAttribute') wire(...from, n.id, 'value');
    const got = await runAgents(M, model, o);
    for (const [engine, values] of got) if (values !== 'not supported') {
      const label = `H one ${type}, in a branch and after it [${nameOf(o)}] ${engine}`;
      if (typeof values === 'string') { report(label, values); continue; }
      const partners = i => [(i + 1) % N_AGENTS, (i + N_AGENTS - 1) % N_AGENTS].map(j => (type.startsWith('pick') ? j : START.a(j)));
      const wrong = [...values.c].slice(0, N_AGENTS).findIndex((c, i) => !partners(i).includes(c) || values.b[i] !== (START.a(i) > 1 ? c : 0));
      report(label, wrong >= 0 ? `agent ${wrong}: b = ${values.b[wrong]}, c = ${values.c[wrong]}` : engine === 'WASM' ? differs(values, got[0][1]) : '');
    }
  }
}

/** F. An agent changes another one, and asks the same Filter Agents before and after it. */
async function others(M, report) {
  for (const o of [{ root: 'behaviourStep', sync: false, d3: false, cells: true }, { root: 'divisionEvent', sync: true, d3: false }, { root: 'agentInputMapping', sync: false, d3: true }]) {
    const model = modelOf([], o), nodes = model.agentGraphNodes, edges = model.agentGraphEdges;
    const node = (nodeType, config = {}) => { const id = `x${nodes.length}`; nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } }); return id; };
    const wire = (cat, a, out, b, into) => edges.push({ id: `w${edges.length}`, source: a, target: b, sourceHandle: `output_${cat}_${out}`, targetHandle: `input_${cat}_${into}` });
    const bonded = node('getBondedAgents');
    const fives = () => { const id = node('filterAgents', { attributeId: 'c', operation: 'equals', _port_compare: '5' }); wire('value', bonded, 'agents', id, 'agents'); return id; };
    const first = node('arrayElement', { _port_position: '0' }), before = node('setAttribute', { attributeId: 'b' }), change = node('setAttribute', { attributeId: 'c', _port_value: '5' }), after = node('setAttribute', { attributeId: 'a' });
    wire('value', bonded, 'agents', first, 'array'); wire('value', first, 'value', change, 'agentId');
    wire('value', fives(), 'count', before, 'value'); wire('value', fives(), 'count', after, 'value');
    wire('flow', nodes.find(n => n.data.nodeType === o.root).id, 'do', before, 'do'); wire('flow', before, 'next', change, 'do'); wire('flow', change, 'next', after, 'do');
    // Bonds as the test makes them: 0-1, 1-2, .. and last the one back to 0.
    const N = N_AGENTS, partners = Array.from({ length: N }, (_, i) => (i === 0 ? [1, N - 1] : i === N - 1 ? [N - 2, 0] : [i - 1, i + 1]));
    const want = { a: Array(N).fill(0), b: Array(N).fill(0), c: Array(N).fill(0), ind: [0, 0, 0] }, count = i => partners[i].filter(j => want.c[j] === 5).length;
    for (let i = 0; i < N; i++) { want.b[i] = count(i); want.c[partners[i][0]] = 5; want.a[i] = count(i); }
    for (const [engine, got] of await runAgents(M, model, o)) if (engine !== 'WebGPU') report(`F Filter Agents before and after a write to another agent [${nameOf(o)}] ${engine}`, differs(got, want)); // refused there: side by side, agents have no order
  }
}

/** E. The room WebAssembly has for lists: it holds what a rule may need, and its end is an end. */
async function room(M, report) {
  const agent = { root: 'behaviourStep', sync: true, d3: false };
  const wasm = async (M, model, o) => (await (o.root === 'step' ? runCells : runAgents)(M, model, o)).find(([engine]) => engine === 'WASM')[1];
  for (const [o, lists] of [[agent, BOTH], [{ root: 'step', sync: true, d3: false }, MANY], [{ root: 'step', sync: false, d3: true }, MANY]]) {
    const long = [['arr', 0, 1], ['arr', 3, plus(A_, 2)], ['each', lists, [['var', 'w', plus(W_, 1)]]], ['set', 'b', plus({ at: 0 }, { at: 3 })], ['set', 'c', plus({ at: 1 }, W_)]];
    const model = modelOf(long, o);
    [...model.variables, ...model.agentVariables].find(v => v.kind === 'array').length = 5000;
    report(`E an array variable of 5000 numbers [${nameOf(o)}]`, differs(await wasm(M, model, o), expected(long, o, countOf(o))));
  }
  // Many short lists. Each filter asks for the same number in another way, or they would be one.
  const cell = { root: 'step', sync: true, d3: false }, many = f => Array.from({ length: 300 }, (_, k) => f(k)), near1 = one('l', { around: 1 });
  for (const [what, e] of [['filtered', many(k => ({ len: { around: plus(k, 1 - k) } })).reduce((x, y) => plus(x, y))], ['joined', { len: many(() => near1).reduce((x, y) => ({ join: [x, y] })) }]]) {
    const crowd = [['set', 'b', e]];
    report(`E 300 ${what} lists at the same time`, differs(await wasm(M, modelOf(crowd, cell), cell), expected(crowd, cell, countOf(cell))));
  }
  // More lists that are full, all at the same time, than there is room for by default: the
  // rule gets more, and is not stopped.
  for (const [what, o] of [['', agent], [', asynchronous', { ...agent, sync: false }], [', asynchronous, 3D', { ...agent, sync: false, d3: true }]]) {
    const near = one('l', { nearby: 2 }), crowd = [['set', 'b', [...Array(120)].map(() => ({ len: { join: [near, near] } })).reduce(plus)]];
    const model = modelOf(crowd, o);
    model.centerBased.maxAgents = N_AGENTS;
    report(`E 120 full lists of agents at the same time${what}`, differs(await wasm(M, model, o), expected(crowd, o, N_AGENTS)));
  }
  // Were the count wrong: stopped, with a reason, and nothing written behind the room.
  const small = await load([...M.edits, { file: 'agentWasm/compile.ts', from: 'maxAgents * 8 * 16', to: 'maxAgents * 8 / 100' }, { file: 'agentWasm/compile.ts', from: 'if (needed <= result.layout.scratchBytes) return result;', to: 'if (needed) return result;' }]);
  const got = await wasm(small, modelOf([['set', 'b', { len: { join: [CLOSE, { join: [CLOSE, CLOSE] }] } }]], agent), agent);
  report('E a rule that fills more lists than there is room for is stopped', /more lists of agents at the same time/.test(got) ? '' : typeof got === 'string' ? got : 'not stopped');
}

/** D. What must stay as it was. */
async function unchanged(M, report) {
  const cell = { root: 'step', sync: true, d3: false }, agent = { root: 'behaviourStep', sync: false, d3: false };
  const copies = (program, o, trace) => {
    const m = modelOf(program, o);
    const r = o === cell ? M.compileGraph(m.graphNodes, m.graphEdges, m, trace ? { trace: true } : undefined) : M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0, trace ? { trace: true } : undefined);
    const code = o === cell ? r.stepCode : r.behaviourCode;
    return { code, copied: /_(path|use)\d+/.test(code), origin: r.trace?.origin, model: m, error: r.error };
  };
  const meet = ['meet', ['>', A_, 1], [['var', 'v', 1]], [['var', 'v', 2]]];
  for (const o of [cell, agent]) {
    const none = (what, program) => report(`D ${what} [${nameOf(o)}]`, copies(program, o).copied ? 'copied' : '');
    none('a variable that is set before the paths split', RULES['set before the branches, never on the way']);
    none('two paths that change nothing', [['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]]], ['set', 'b', plus(V, 1)]]);
    none('one read used twice, nothing set between', [['var', 'v', 1], ['set', 'b', V1], ['if', ['>', V1, 1], [['set', 'c', V1]], []]]);
    none('one read used before and in a loop that sets something else', [['set', 'b', V1], ['loop', 3, [['var', 'w', V1]]]]);
    report(`D and one that needs it is copied [${nameOf(o)}]`, copies([meet, ['set', 'b', V]], o).copied ? '' : 'not copied');
    // That each path computes for itself is also seen in the shader.
    const m = modelOf([['twice', [['var', 'w', 1]], [['var', 'w', 2]]], ['set', 'b', plus(W_, 3)]], o), shader = JSON.stringify(o === cell ? M.compileGraphWebGPU(m.graphNodes, m.graphEdges, m) : M.compileAgentGraphWebGPUForModel(m));
    const sums = shader.match(/_var_?w\b[^;]*\+/g)?.length ?? 0;
    report(`D and on WebGPU each path computes its own [${nameOf(o)}]`, sums === 2 ? '' : `computed ${sums} times`);
    const sum = one('sum', plus(V, 1)), t = copies([meet, ['loop', 2, [['var', 'w', plus(W_, V)]]], ['macro', [['set', 'b', W_]]], ['set', 'c', sum], ['var', 'v', 5], ['set', 'c', sum]], o, true);
    const ids = [...new Set(t.code.match(/"[^"]*_(path|use)\d+"/g) ?? [])].map(x => JSON.parse(x));
    const known = new Set([...t.model.graphNodes, ...t.model.agentGraphNodes, ...t.model.macroDefs.flatMap(d => d.nodes)].map(n => n.id));
    const behind = id => { let at = t.origin[id]; while (at && t.origin[at.nodeId]) at = t.origin[at.nodeId]; return at?.nodeId; };
    const dark = ids.filter(id => !known.has(behind(id)));
    report(`D Rule Trace knows the node behind every copy [${nameOf(o)}]`, ids.length < 4 || !ids.some(id => /_use\d+$/.test(id)) ? `only ${ids.length} copies in the trace` : dark.length ? `unknown: ${dark}` : '');
  }
  // One node that reads an ATTRIBUTE and is wired to several places reads once.
  const C1 = one('c', { a: 'c' });
  report('D one read of an attribute after a meeting point AND after the If', copies([['meet', ['>', A_, 1], [['set', 'c', 1]], [['set', 'c', 2]], [['var', 'v', C1]]], ['var', 'w', C1]], agent).copied ? 'copied' : '');
  report('D one read of an attribute that can be reached around the meeting point', copies([['meet', ['>', A_, 1], [['meet', ['>', A_, 2], [['set', 'c', 1]], [['set', 'c', 2]]], ['var', 'v', C1]], []], ['var', 'w', C1]], agent).copied ? 'copied' : '');
  // The list walked is the list asked, although the agent leaves on the first pass.
  const L = one('l', { nearby: plus({ i: 1 }, 2) }), walk = (body, list = L) => [['loop', 1, [['each', list, [['var', 'w', plus(W_, 1)], ...body, ['if', ['>', W_, 0], [['set', 'c', { len: L }]], []]]]]], ['set', 'b', W_]], leaves = walk([['move', 15]]);
  for (const [engine, got] of await run(M, leaves, agent)) if (engine !== 'WebGPU') report(`D a list that is walked is not filled again on ${engine}`, typeof got === 'string' ? got : got.b[0] > 1 && got.b[0] === got.c[0] ? '' : `walked ${got.b[0]}, asked ${got.c[0]}`);
  // Agents cannot be moved there, so on WebGPU the searches in the shader are counted.
  for (const [how, list] of [['', L], [' behind a Value Switch', { choose: [A_, L, ARR] }]]) {
    const searches = M.compileAgentGraphWebGPUForModel(modelOf(walk([], list), agent)).shaderCode.match(/hashBins\[u32\(_naB\d+\)\]/g).length;
    report(`D a list that is walked${how} is not filled again on WebGPU`, searches === 1 ? '' : `${searches} searches`);
  }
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
const IN = 'unshareFlow.ts', WHEN = 'readWhenUsed.ts';
const CONTROLS = [
  breaks('a - b - c is a - (b - c)', 'M', 'expression/logicParser.ts', 'left = { kind: \'bin\', op, left, right: this.parseTerm() };', 'left = { kind: \'bin\', op, left, right: this.parseSum() };'),
  breaks('a sum is worked out before a product', 'M', 'expression/logicParser.ts', "while (isOp(this.peek(), '*', '/', '%')) {", "while (isOp(this.peek(), '*', '/', '%', '+')) {"),
  { what: 'Compare gives true: JS', hits: 'M', edits: [{ file: 'nodes/StatementNode.ts', from: '${y}) ? 1 : 0;', to: '${y});' }] },
  { what: 'Compare in a range gives true: JS', hits: 'M', edits: [{ file: 'nodes/StatementNode.ts', from: "${op === 'notBetween' ? '0 : 1' : '1 : 0'}", to: "${op !== 'notBetween'} : ${op === 'notBetween'}" }] },
  { what: 'Group Assert gives true: JS', hits: 'M', edits: [{ file: 'nodes/GroupStatementNode.ts', from: '${expr} ? 1 : 0;', to: '${expr};' }] },
  breaks('Group Assert of the neighbours gives true: JS', 'M', 'compile.ts', "case 'hasA':\n      return `${head} let ${result} = 0; for (let ${i} = 0; ${i} < ${sz}; ${i}++) if (${elem} === ${xVar}) { ${result} = 1;", "case 'hasA':\n      return `${head} let ${result} = 0; for (let ${i} = 0; ${i} < ${sz}; ${i}++) if (${elem} === ${xVar}) { ${result} = true;"),
  breaks('a power as WGSL has it', 'M', 'expression/emitWgsl.ts', "`power(${a[0]}, ${a[1]})`", "`pow(${a[0]}, ${a[1]})`"),
  ...['webgpu', 'agentWebgpu'].map(engine => breaks(`a power as WGSL has it, of a Math node: ${engine}`, 'M', `${engine}/compile.ts`, 'expr = `power(', 'expr = `pow(')),
  breaks('minus before an input is lost', 'M', 'expression/logicParser.ts', "{ kind: 'neg', operand };", 'operand;'),
  breaks('a formula calculates without its inputs: WASM cells', 'M', 'wasm/compile.ts', '      () => inputs,\n', '      () => ({}),\n'),
  breaks('a formula calculates without its inputs: WebGPU cells', 'M', 'webgpu/compile.ts', '      () => inputs,\n', '      () => ({}),\n'),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`a formula calculates without its last input: ${engine}`, 'M', `${engine}/compile.ts`, 'VISIBLE_PORT_IDS.slice(0, visibleCount)', 'VISIBLE_PORT_IDS.slice(0, visibleCount - 1)')),
  breaks('the median sorts the list itself: WebGPU cells', 'I', 'webgpu/compile.ts', "if (op !== 'median') return ar;", "if (op !== 'median' || ar.elemType === 'i32') return ar;"),
  breaks('a whole number picked at random is stored as a decimal: WebGPU cells', 'J', 'webgpu/compile.ts', "castTo({ expr: arrLoad(inArr, idxName), type: inArr.elemType }, 'f32')", 'arrLoad(inArr, idxName)'),
  breaks('a wire from one macro to another is lost', 'A', 'macroExpand.ts', '? sourcesOf(e.source, portOf(e.sourceHandle), on)', '? []'),
  breaks('a wire straight through a macro is lost', 'A', 'macroExpand.ts', "typeOf(e.source) === 'macroInput' ? feedersOf(instance, portOf(e.sourceHandle), seen)", "typeOf(e.source) === 'macroInput' ? []"),
  ...['Init Event', 'Output Mapping'].map((root, k) => breaks(`JS declares no variable under an ${root}`, 'A', 'compile.ts',
    ["      ...subAttrSyncCopyLines,\n      ...variableBlocks.inLoopReset,\n", "      ...decodeCoordLines(is3d, '    '),\n      ...variableBlocks.inLoopReset,\n"][k], ['      ...subAttrSyncCopyLines,\n', "      ...decodeCoordLines(is3d, '    '),\n"][k])),
  breaks('JS declares no list under an Input Mapping', 'A', 'compile.ts', '      ...scratchNodes.map(s => buildScratchDecl(s, model)),\n      ...variableBlocks.preLoop,\n', '      ...variableBlocks.preLoop,\n'),
  breaks('two reads are one although a write is between them', 'A', 'accessorCSE.ts', 'if (!model || !writesAreSeen(type, model)) continue;', 'if (true) continue;'),
  breaks('only the update mode of the cells is asked', 'A', 'asyncWriteHazard.ts', "case 'behaviourStep': return model?.centerBased?.agentUpdateMode !== 'sync';", "case 'behaviourStep': return model?.properties?.updateMode === 'asynchronous';"),
  breaks('a loop over bonds writes nothing', 'A', 'asyncWriteHazard.ts', "type === 'forEachInArray' || type === 'forEachBond') {\n      // A write", "type === 'forEachInArray') {\n      // A write"),
  breaks('Filter Agents reads no attribute', 'F', 'asyncWriteHazard.ts', "  'getAgentsAttribute',\n  'filterAgents',\n", "  'getAgentsAttribute',\n"),
  breaks('an indicator is read before it is set', 'G', 'asyncWriteHazard.ts', "if (n.data.nodeType === 'getIndicator') return [indicatorKey(n)];", ''),
  breaks('Update Indicator writes nothing', 'G', 'asyncWriteHazard.ts', "n.data.nodeType === 'setIndicator' || n.data.nodeType === 'updateIndicator'", "n.data.nodeType === 'setIndicator'"),
  breaks('WebGPU cells read an indicator before it is set', 'G', 'webgpu/compile.ts', "computeVolatileValueClosure(base.nodeMap, base.inputToSource, base.inputToSources, computeAsyncReadWriteHazards({", "computeVolatileValueClosure(base.nodeMap, base.inputToSource, base.inputToSources, true ? [] : computeAsyncReadWriteHazards({"),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`one Get Indicator reads twice: ${engine}`, 'G', `${engine}/compile.ts`, " && n.data.nodeType !== 'getIndicator')", ')')),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`a random number is drawn at each use: ${engine}`, 'H', `${engine}/compile.ts`, 'for (const id of ctx.drawsBefore.get(nodeId) ?? [])', 'for (const id of [])')),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`it is drawn again behind a branch: ${engine}`, 'H', `${engine}/compile.ts`, ' && !ctx.drawn.has(nid)', '')),
  breaks('a value draws before the value that is computed from it asks', 'H', 'volatileHoist.ts', '      for (const s of sourcesInOrder(id, nodeMap, inputToSource, inputToSources)) visit(s);\n', ''),
  breaks('a number used in a loop and after it is copied', 'H', IN, 'at.after.has(loop) && [...usedBy.get(id) ?? []].every(u => body.has(u))', 'at.after.has(loop) && [...usedBy.get(id) ?? []].some(u => body.has(u))'),
  breaks('an array variable is no list for WebGPU agents', 'I', 'agentWebgpu/compile.ts', 'nodeMap, arrayVariables });\n  return ({ nodeId', 'nodeMap, arrayVariables: new Set() });\n  return ({ nodeId'),
  breaks('Group Reduce knows no AND on WebGPU agents', 'I', 'agentWebgpu/compile.ts', "        else if (op === 'and') ctx.lines.push(`      if (${ev} == 0.0) { ${best} = 0.0; }`);\n", ''),
  breaks('a Value Switch gives no list', 'I', 'arrayRelay.ts', "if (node.data.nodeType !== 'valueSwitch') return false;", 'return false;'),
  breaks('it chooses the other one: WASM agents', 'I', 'agentWasm/compile.ts', 'em.localGet(ifA.offsetLocal); em.localGet(elA.offsetLocal);', 'em.localGet(elA.offsetLocal); em.localGet(ifA.offsetLocal);'),
  breaks('it chooses the other one: WebGPU agents', 'I', 'agentWebgpu/compile.ts', '`select(${from(arr.no)}, ${from(arr.yes)}, ${arr.when})`', '`select(${from(arr.yes)}, ${from(arr.no)}, ${arr.when})`'),
  ...['if (ifA.isF64 && !elA.isF64) elA = copyOfArray(ctx, elA, true);', 'if (elA.isF64 && !ifA.isF64) ifA = copyOfArray(ctx, ifA, true);'].map((line, k) => breaks(`whole numbers next to values are not made values: ${['If', 'Else'][1 - k]}`, 'I', 'agentWasm/compile.ts', line, '')),
  breaks('a For Each over a Value Switch does not know which lists it walks', 'D', 'arrayRelay.ts', 'return source ? listsBehind(source.nodeId, deps) : [];', 'return [];'),
  breaks('a For Each over a Value Switch does not keep the array', 'I', 'agentWebgpu/compile.ts', 'yes: copyOfArray(ctx, arr.yes), no: copyOfArray(ctx, arr.no)', ''),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`Group Assert's positions forget "none is": ${engine}`, 'I', `${engine}/compile.ts`, ...(engine === 'agentWasm' ? ["op === 'noneIs' ? OP_F64_NE : ", ''] : ["op === 'noneIs' ? `${v} != ${x}` : ", '']))),
  { what: 'Group Assert\'s positions forget "none is": cells', hits: 'I', edits: [{ file: 'nodes/GroupStatementNode.ts', from: "asked === 'noneIs' ? 'notEquals' : ", to: '' }] },
  breaks('Positions give no list: agentWasm', 'I', 'agentWasm/compile.ts', "'groupCounting', 'groupStatement', // their Positions", ''),
  breaks('Positions give no list: agentWebgpu', 'I', 'agentWebgpu/compile.ts', "'senseHemifield', 'groupCounting', 'groupStatement',", "'senseHemifield',"),
  breaks('a list has only room for as many as there are agents', 'I', 'agentWebgpu/compile.ts', '(sum, variable) => sum + variable.len', 'sum => sum'),
  ...[['agentWasm', "lowOp === '>' ? OP_F64_GT : OP_F64_GE);", 'OP_F64_GE);'], ['agentWasm', "highOp === '<' ? OP_F64_LT : OP_F64_LE);", 'OP_F64_LE);'], ['agentWebgpu', "${lowOp === '>' ? '>' : '>='}", '>='], ['agentWebgpu', "${highOp === '<' ? '<' : '<='}", '<=']]
    .map(([engine, from, to], k) => breaks(`Count Matching counts the ${k % 2 ? 'high' : 'low'} end although it should not: ${engine}`, 'I', `${engine}/compile.ts`, from, to)),
  breaks('only the last of several wires says whether a value is the same everywhere', 'I', 'loopInvariant.ts', '...sources.map(s => s.nodeId)', 'sources.at(-1)!.nodeId'),
  ...[['compareWith', "onStack === I32 && (x.valtype === I32 ||", "onStack === I32 && (true ||", 'a list'], ['truthy', 'if (onStack === F64) { em.op(OP_F64_ABS); em.f64Const(0); em.op(OP_F64_GT); }', 'if (onStack === F64) { em.f64ToI32(); em.i32Const(0); em.op(OP_I32_NE_OP); }', 'Yes and No']]
    .map(([, from, to, where]) => breaks(`the fraction of a number is lost, ${where}: WASM cells`, 'J', 'wasm/compile.ts', from, to)),
  ...[
    ['JS', 'compile.ts', '${elem} >= ${compareVar}', '${elem} > ${compareVar}'],
    ['WASM cells', 'wasm/compile.ts', "test('>=', compare)", "test('>', compare)"], ['WebGPU cells', 'webgpu/compile.ts', '(${elemExpr} <= ${cmpExpr})', '(${elemExpr} < ${cmpExpr})'],
    ['WebGPU cells, Positions', 'webgpu/compile.ts', '(${elemFExpr} >= ${cmpF})', '(${elemFExpr} > ${cmpF})'],
  ].map(([where, file, from, to]) => breaks(`at least and at most leave the number itself out: ${where}`, 'J', file, from, to)),
  { what: 'at least and at most leave the number itself out: JS, from any list', hits: 'J', edits: [{ file: 'nodes/GroupCountingNode.ts', from: '${elem} <= ${compareVar}', to: '${elem} < ${compareVar}' }] },
  breaks('Positions among those that have the attribute count the others too: WASM cells', 'J', 'wasm/compile.ts', 'const place = subGC ? em.allocLocal(I32) : n;', 'const place = n;'),
  breaks('the same: WebGPU cells', 'J', 'webgpu/compile.ts', 'emitMatch(place, elemF);', 'emitMatch(n, elemF);'),
  breaks('a list of single numbers loses its first one: WASM cells', 'J', 'wasm/compile.ts', 'em.f64Store(i * 8, 3);', 'em.f64Store((i || 1) * 8, 3);'),
  breaks('a list is as long as there are agents, however many numbers are wired in: WebGPU agents', 'I', 'agentWebgpu/compile.ts', 'return Math.max(cap, ...[...ctx.adj.inputToSources.values()].map(numbers => numbers.length));', 'return cap;'),
  breaks('the median is not of the sorted list: WebGPU agents', 'J', 'agentWebgpu/compile.ts', '${s}Gap > 0;', '${s}Gap > 99;'),
  breaks('a random pick leaves its position: WebGPU agents', 'J', 'agentWebgpu/compile.ts', '${resName} = f32(${arrLoad(arr, idxName)});', '${resName} = f32(${arrLoad(arr, `0`)});'),
  breaks('a pick from an empty list has a position: WASM cells', 'J', 'wasm/compile.ts', 'em.localGet(arr.lenLocal); em.op(OP_I32_EQZ); em.op(OP_I32_SUB);', ''),
  breaks('the same where no neighbour has the attribute: WASM cells', 'J', 'wasm/compile.ts', 'em.localGet(filledLocal); em.op(OP_I32_EQZ); em.op(OP_I32_SUB);', ''),
  breaks('0.5 is No in a Conditional: WASM cells', 'K', 'wasm/compile.ts', 'if (ref.valtype === F64) truthy(em, F64);', 'if (ref.valtype === F64) em.f64ToI32();'),
  breaks('the same in a Switch: WASM agents', 'K', 'agentWasm/compile.ts', 'if (v.valtype === F64) { em.op(OP_F64_ABS); em.f64Const(0); em.op(OP_F64_GT); }', 'if (v.valtype === F64) em.op(OP_I32_TRUNC_SAT_F64_S);'),
  breaks('a Switch compares whole numbers: WebGPU', 'K', 'webgpu/compile.ts', "const type = value.type === 'f32' || caseValue.type === 'f32' ? 'f32' : 'i32';", "const type = 'i32';"),
  breaks('1 - 0.5 is 1: WASM cells', 'K', 'wasm/compile.ts', 'const decimal = isInline(x) ? !Number.isInteger(x.value) : x.valtype === F64;', 'const decimal = false;'),
  breaks('a sum too large stops at the largest number: WASM cells', 'K', 'wasm/compile.ts', 'if (decimal) em.op(OP_I32_WRAP_F64);', 'if (decimal) em.op(new Uint8Array([0xfc, 2]));'),
  breaks('1 - 0.5 is 1: WebGPU cells', 'K', 'webgpu/compile.ts', "newExpr = !isF && v.type === 'f32' && !Number.isInteger(Number(v.expr)) ?", 'newExpr = false ?'),
  breaks('a whole number is rounded: WebGPU agents, Update', 'K', 'agentWebgpu/compile.ts', '`trunc(${expr})`', '`round(${expr})`'),
  breaks('a whole number is rounded: WebGPU agents, Set', 'K', 'agentWebgpu/compile.ts', "          if (t !== 'float') v = `trunc(${v})`;\n          ctx.lines.push(`  ${attrAt(ctx, attr, 'idx'", "          if (t !== 'float') v = `round(${v})`;\n          ctx.lines.push(`  ${attrAt(ctx, attr, 'idx'"),
  // Lists and numbers in one input: each engine leaves something out.
  breaks('a list among numbers is one element: JS', 'L', 'compile.ts', "(sourceYieldsArray(s.nodeId, s.portId) ? '...' : '')", "''"),
  breaks('it is left out: WASM cells', 'L', 'wasm/compile.ts', "for (const l of lists) { em.localGet(l.lenLocal); em.op(OP_I32_ADD); }", ''),
  breaks('it is left out: WASM agents', 'L', 'agentWasm/compile.ts', "sources.some(ctx.givesList) ? joinWires(ctx, sources) : materialiseScalars(ctx, sources)", "materialiseScalars(ctx, sources.filter(s => !ctx.givesList(s)))"),
  breaks('only the first wire counts: WebGPU cells', 'L', 'webgpu/compile.ts', 'sources.length > 1 && sources.some(s => givesList(ctx, s))', 'false'),
  breaks('only the first wire counts: WebGPU agents', 'L', 'agentWebgpu/compile.ts', 'if (sources.length > 1 && sources.some(ctx.givesList)) return', 'if (false) return'),
  { what: 'the smallest of nothing is no number: JS', hits: 'L', edits: [{ file: 'nodes/GroupOperatorNode.ts', from: '_index < 0 ? 0 : ', to: '_index < 0 ? NaN : ' }] },
  breaks('the largest of nothing is minus infinity: WASM cells', 'L', 'wasm/compile.ts', 'zeroOfNothing(em, accLocal, bestIdxLocal)', ''),
  breaks('the same: WebGPU cells', 'L', 'webgpu/compile.ts', '{ ${acc.name} = 0.0; }', '{}'),
  breaks('the smallest of several numbers has no Position: WASM cells', 'L', 'wasm/compile.ts', "if (place >= 0) setCachedPort(ctx, node.id, 'index', { localIdx: place, valtype: I32 });", ''),
  { what: 'a decimal place is no place: JS', hits: 'L', edits: [{ file: 'nodes/SetArrayElementNode.ts', from: ' | 0;', to: ';' }] },
  breaks('a union is cut off at twice the largest neighbourhood', 'I', 'webgpu/compile.ts', 'const size = Math.max(1, cap);', 'const size = Math.max(1, Math.min(cap, 10));'),
  breaks('no path gets its own copy', 'A', IN, 'if (![...into.values()].some(n => n > 1))', 'if (true)'),
  ...[['compile.ts', 'unshareFlow(graphNodes, graphEdges, model)', '{ nodes: graphNodes, edges: graphEdges, origin: undefined }', 'JS cells'],
    ['compile.ts', 'unshareFlow(agentNodes, agentEdges, model)', '{ nodes: agentNodes, edges: agentEdges, origin: undefined }', 'JS agents'],
    ['wasm/compile.ts', 'unshareFlow(graphNodes, graphEdges, model)', '{ nodes: graphNodes, edges: graphEdges }', 'WASM cells'],
    ['agentWasm/compile.ts', 'unshareFlow(n, e, model)', '{ nodes: n, edges: e }', 'WASM agents'],
    ['webgpu/compile.ts', 'unshareFlow(injected.nodes, injected.edges, model)', '{ ...injected, origin: undefined }', 'WebGPU cells'],
    ['agentWebgpu/compile.ts', 'unshareFlow(n, e, model)', '{ nodes: n, edges: e }', 'WebGPU agents']]
    .map(([file, from, to, engine, hits = 'A']) => breaks(`one compiler does not do it: ${engine}`, hits, file, from, to)),
  breaks('an array element is not something a path can change', 'A', IN, "t === 'setVariable' || t === 'setArrayElement'", "t === 'setVariable'"),
  breaks('nor is an attribute', 'A', IN, ': keysRead(n, attributes, ownersOf);', ': [];'),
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
  breaks('a plain value is declared inside the first branch', 'A', 'compile.ts', 'for (const s of shared) compileValueNode(s.nodeId);', ''),
  breaks('a wire left over from a removed output counts', 'D', IN, 'if (isFlow(e) && !isFollowed(e, byId.get(e.source))) continue;', ''),
  breaks('everything is copied, needed or not', 'D', IN, 'const written = new Set<string>();\n    for (const x of following(split.get(id)!))', 'const written = new Set<string>();\n    for (const x of order)'),
  breaks('an attribute read elsewhere too is copied', 'D', IN, "(change === 'variable' || [...users!].every(u => at.after.has(u)))", 'true'),
  // Not on WebGPU: there, counting and emitting ask one table, and a rule counted too high
  // only shares its lists (listSlots.ts), which changes no result.
  breaks('every copy takes a list of its own: WASM', 'D', 'agentWasm/compile.ts', 'ctx.nearbySlots.take(listOwner(naNode))', 'ctx.nearbySlots.take(naNode.id)'),
  breaks('Rule Trace is not told about the copies', 'D', IN, 'origin.set(copy, { nodeId: id });', ''),
  breaks('nor about those of a variable that is set again', 'D', WHEN, 'origin.set(copy, { nodeId: id });', ''),
  breaks('one read gives one value to all its uses', 'A', WHEN, 'if (!graph.nodes.some(variableRead)', 'if (true || !graph.nodes.some(variableRead)'),
  breaks('what is computed from a variable stays shared', 'A', WHEN, 'const all = new Set((valueIn.get(id) ?? []).flatMap(e => variables(e.source)));', 'const all = new Set<string>();'),
  breaks('branches that set it differently leave the same moment', 'A', WHEN, 'ends.every(m => m === ends[0])', 'true'),
  breaks('a loop that sets it is not a new moment', 'A', WHEN, "if (!writes(bodyOf(id)).has(variable)) return", 'if (true) return'),
  breaks('everything is copied, set or not', 'D', WHEN, 'const version = known.get(moment);', 'const version = known.get(moment + user);'),
  breaks('a walked list and the list its body asks share their room', 'A', WHEN, 'withListOwner(n, `${originalId(n)}~${k}`)', 'n'),
  ...[['compile.ts', 'if (walksCopy(node)) {', 'if (false) {', 'JS'], ['wasm/compile.ts', 'walksCopy(node) ? ctx', 'false ? ctx', 'WASM cells'],
    ['agentWasm/compile.ts', 'walksCopy(node) ? em', 'false ? em', 'WASM agents'], ['webgpu/compile.ts', "walksCopy(node) && source?.", 'false && source?.', 'WebGPU cells'],
    ['agentWebgpu/compile.ts', 'walksCopy(node) ? copyOfArray', 'false ? copyOfArray', 'WebGPU agents']]
    .map(([file, from, to, engine]) => breaks(`an array changes while it is walked: ${engine}`, 'A', file, from, to)),
  breaks('a copy of an array that a card takes for the array itself', 'I', 'webgpu/compile.ts', '`  var ${name}: array<${elemType}, ${size}>;\\n  ${name} = ${from};`', '`  var ${name} = ${from};`'),
  ...[['wasm/compile.ts', 'const byName = !firstMatchOnly &&', 'const byName = false &&', 'WASM cells'], ['agentWasm/compile.ts', "if (!firstMatchOnly && ctx.adj.nodeMap.get(condSrc.nodeId)", 'if (false && ctx.adj.nodeMap.get(condSrc.nodeId)', 'WASM agents'],
    ['webgpu/compile.ts', "? emitLet(ctx, ref.type, ref.expr, 'kept') : ref", '? ref : ref', 'WebGPU cells'], ['agentWebgpu/compile.ts', "? emitLet(ctx, ref.type, ref.expr, 'kept') : ref", '? ref : ref', 'WebGPU agents']]
    .map(([file, from, to, engine]) => breaks(`a branch changes the inputs of its own node: ${engine}`, 'A', file, from, to)),
  ...['agentWasm', 'agentWebgpu'].map(engine => breaks(`a list is filled again while it is walked: ${engine}`, 'D', `${engine}/compile.ts`, ' && !ctx.walked.includes(nid)', '')),
  ...['wasm', 'webgpu'].map(engine => breaks(`the length of an array variable is known in one branch only: ${engine}`, 'A', `${engine}/compile.ts`, "if (node.data.nodeType !== 'getVariable') ctx.arrayRefs", 'ctx.arrayRefs')),
  breaks('what is computed from an element is never declared', 'A', 'webgpu/compile.ts', "preEmitValueNodes(ctx, node.id, 'body', new Set());", ''),
  breaks('a loop whose bound is a variable is taken for a value', 'A', 'volatileHoist.ts', "|| getNodeDef(nodeMap.get(c)?.data.nodeType ?? '')?.ports.some(p => p.category === 'flow')", ''),
  breaks('a scalar variable is taken for an array', 'A', 'arrayRelay.ts', "return arrayVariables.has(String(node.data.config.variableId));", 'return true;'),
  breaks('the count of a list is taken for the list', 'A', 'arrayRelay.ts', 'return !port || !!port.isArray;', 'return true;'),
  breaks('the room of a pass of a loop is not free again, WASM cells', 'A', 'wasm/compile.ts', 'if (ctx.room > room) {', 'if (false) {'),
  breaks('the room of the block around is given back too, WASM cells', 'A', 'wasm/compile.ts', 'em.insertAt(start, () => { em.localGet(ctx.scratchTopLocal); em.localSet(top); });', 'em.insertAt(start, () => { em.i32Const(ctx.layout.scratchOffset); em.localSet(top); });'),
  breaks('the room is not made bigger, WASM cells', 'E', 'wasm/compile.ts', 'if (room > layout.scratchBytes) {', 'if (false) {'),
  breaks('an array variable is not counted, WASM cells', 'E', 'wasm/compile.ts', 'takeRoom(ctx, slot.length * slot.elemBytes);', ''),
  breaks('a filtered list is not counted, WASM cells', 'E', 'wasm/compile.ts', 'takeRoom(ctx, inArr.most * 4);', ''),
  breaks('a joined list is not counted, WASM cells', 'E', 'wasm/compile.ts', 'takeRoom(ctx, (a.most + b.most) * 4);', ''),
  breaks('the room of a pass of a loop is not free again, WASM agents', 'A', 'agentWasm/compile.ts', 'if (ctx.arraysMade === snap.arraysBefore) return;', 'return;'),
  breaks('the room of the block around is given back too, WASM agents', 'A', 'agentWasm/compile.ts', 'em.insertAt(snap.start, () => { em.localGet(ctx.scratchTopLocal); em.localSet(top); });', 'em.insertAt(snap.start, () => { em.i32Const(ctx.layout.scratchOffset); em.localSet(top); });'),
  breaks('the room is not made bigger, WASM agents', 'E', 'agentWasm/compile.ts', 'if (needed <= result.layout.scratchBytes) return result;', 'if (needed) return result;'),
  breaks('a joined list is not counted, WASM agents', 'E', 'agentWasm/compile.ts', '(a?.most ?? 0) + (b?.most ?? 0)', '0'),
  breaks('the end of the room is not checked, WASM agents', 'E', 'agentWasm/compile.ts', 'em.ifThen(() => em.op(OP_UNREACHABLE));', 'em.ifThen(() => {});'),
  breaks('an array variable is not counted, WASM agents', 'E', 'agentWasm/compile.ts', 'allocScratch(ctx, lenLocal, len, elemBytes', 'allocScratch(ctx, lenLocal, 0, elemBytes'),
  breaks('the default of a Switch runs after a case that matched', 'A', 'agentWebgpu/compile.ts', '`  if (!${matched}) {`', "'  if (true) {'"),
];

/** The first check that fails over the broken source, or ''. */
async function noticed(c, taken) {
  const M = await load(c.edits), stop = {};
  let hit = '';
  try { await sections(M, (label, problem) => { if (problem) { hit = `${label}: ${problem}`; throw stop; } }, c.hits, taken); } catch (e) { if (e !== stop) throw e; }
  return hit;
}

/** Runs everything, and writes down which cases a usual run needs. */
async function pick() {
  const M = await load(), have = new Set(), gathered = gatherer(), failed = [], count = {}, picked = {};
  for (const section in RULES_OF) {
    const all = casesIn(section);
    picked[section] = { all: hashOf(all), cases: [] };
    count[section] = all.length;
    for (const c of all) {
      emitted = [];
      const wrong = await judge(M, c), kind = ROOTS[c.o.root].kind, features = new Set([nameOf(c.o)]);
      if (wrong) failed.push(`${c.label}: ${wrong}`);
      for (const [engine, code] of emitted) (engine === 'WASM' ? wasmFeatures : textFeatures)(`${engine} ${kind}`, code, ...(engine === 'WASM' ? [features] : [[...NAMES, 'd', 'v', 'w', 'arr', 'two', 'k', 'map', ...Object.keys(HOODS)], features]));
      if (always(c)) for (const f of features) have.add(f); else gathered.add({ features, section, label: c.label });
    }
  }
  emitted = null;
  if (failed.length) throw new Error(`${failed.length} cases fail, the first: ${failed[0]}`);
  for (const { section, label } of cover(gathered.items, have)) picked[section].cases.push(label);
  for (const c of CONTROLS) if (!await noticed(c, x => chosen(x, picked))) {
    const hit = await noticed(c, casesIn), section = hit[0], label = casesIn(section).find(x => hit.startsWith(`${x.label}: `))?.label;
    if (!label) throw new Error(`${c.what}: nothing notices it`);
    console.log(`for the control "${c.what}": ${label}`);
    picked[section].cases.push(label);
  }
  writeFileSync(PICKED_FILE, `${JSON.stringify(picked, null, 1)}\n`);
  for (const section in picked) console.log(`${section}: ${chosen(section, picked).length} of ${count[section]}, ${picked[section].cases.length} of them picked`);
}

async function part(kind, from, to) {
  if (kind === 'Z') {
    let missed = 0;
    for (const c of CONTROLS.slice(from, to)) if (!CONTROL || CONTROL.test(c.what)) {
      const hit = await noticed(c);
      if (!hit) missed++;
      console.log(`${hit ? '✓' : '✗'} control: ${c.what}${hit ? ` → ${hit.slice(0, 110)}` : ' — NOT CAUGHT'}`);
    }
    return missed;
  }
  let passed = 0;
  const failed = [];
  await sections(await load(), (label, problem) => { if (problem) failed.push(`${label}: ${problem}`); else passed++; }, SECTION);
  for (const f of failed.slice(0, 40)) console.log(`✗ ${f}`);
  console.log(`${passed} passed, ${failed.length} failed`);
  if (WRITE) {
    mkdirSync(WRITE, { recursive: true });
    for (let i = 0; i * 200 < written.length; i++) writeFileSync(join(WRITE, `meeting-paths-${i}.json`), JSON.stringify(written.slice(i * 200, (i + 1) * 200)));
    console.log(`${written.length} models written`);
  }
  return failed.length;
}

let bad = 0;
const mine = process.argv.find(a => a.startsWith('--part='))?.slice(7).split(':');
try {
  if (process.argv.includes('--pick')) await pick();
  else if (mine) bad = await part(mine[0], +mine[1], +mine[2]);
  else if (WRITE || ONLY || SECTION || CONTROL) bad = await part(CONTROL ? 'Z' : 'S', 0);
  else {
    // The rules in one process, the controls in another.
    const half = Math.round(CONTROLS.length * 0.6), queue = [`Z:0:${half}`, 'S', `Z:${half}:${CONTROLS.length}`];
    const lane = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--part=${next}`, ...(FULL ? ['--full'] : [])], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
        if (await new Promise(done => child.on('close', done)) !== 0) bad++;
      }
    };
    await Promise.all([lane(), lane()]);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (!mine) console.log(bad === 0 ? `MEETING PATHS ✓${WRITE || ONLY || SECTION || CONTROL ? '' : ` — ${CONTROLS.length} controls discriminate`}` : 'FAILED');
process.exitCode = bad === 0 ? 0 : 1;
