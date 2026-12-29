// MACRO EXPANSION — the shared flattening every compile target runs.
//
// WHY THIS EXISTS: `expandMacros` is the ONE place a macro instance becomes flat
// nodes + edges, so a wire it drops disappears from JS, WASM *and* WebGPU at
// once — with no error anywhere. `check-compile-identity.mjs` proves the shipped
// models are unchanged and proves NOTHING about a shape none of them has. This
// harness builds those shapes in memory and drives the SHIPPED module.
//
//   Tier A — A MULTI-FEEDER input port. A macro FLOW input is multi-occupancy,
//     so two outer flow sources legitimately converge on one port. Both must
//     reach every internal consumer of that port. (The historical code kept ONE
//     feeder per targetHandle in a Map and `break`ed on the first match, so a
//     whole flow path vanished at compile time.)
//   Tier B — THE SINGLE-FEEDER PATH IS UNCHANGED, ids included: the shape every
//     macro that shipped before multi-feeder ports existed still takes.
//   Tier C — THE OUTPUT DIRECTION, which was already per-consumer, now also
//     handles SEVERAL internal sources bridging into one port (the flow
//     convergence Create Macro can now emit) with unique edge ids.
//   Tier D — the product rule end to end (F feeders x B bridges), nesting, and
//     an instance whose port is fed by nothing.
//   Tier D3.. — STRAIGHT WIRES: from one macro to another, and through a macro from its
//     input to its output, for flow and values, in chains, nested and mixed. Both ends
//     used to be a macro, so no node was left to wire and the wire was lost. The expected
//     wires come from walking the user's own graph (`reach`), not from the expansion.
//   Tier E — A DEFINITION NOTHING USES IS INVISIBLE. Create Macro keeps the ids of the
//     nodes, and Undo leaves the definition behind, so a leftover holds OLD copies of
//     nodes that are still in the graph. Editing or deleting one of those must give the
//     same output with and without the leftover, on every engine and both graphs of
//     every shipped model; and a leftover holding every node type changes neither an
//     output nor the engine. Always runs its own negative control, in memory.
//
// NEGATIVE CONTROL: `node scripts/test-macro-expand.mjs --mutate` patches the
// SHIPPED source back to first-match-wins, re-runs and asserts it FAILS, then
// restores byte-exactly.
//
// Run from the repo root:  node scripts/test-macro-expand.mjs
import { build } from 'esbuild';
import { writeFileSync, readFileSync, readdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MUTATE = process.argv.includes('--mutate');

const ENTRY = `
export { expandMacros } from '../src/modeler/vpl/compiler/macroExpand.ts';
`;

async function loadBundle() {
  const dir = mkdtempSync(join(tmpdir(), 'gca-macroexpand-'));
  const entryPath = join(ROOT, 'scripts', '__macroexpand_entry.ts');
  writeFileSync(entryPath, ENTRY);
  const outPath = join(dir, `bundle-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  await build({ entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: outPath, logLevel: 'error', absWorkingDir: process.cwd() });
  const mod = await import(pathToFileURL(outPath).href);
  rmSync(entryPath, { force: true });
  return { mod, dir };
}

let pass = 0;
const failures = [];
function ok(cond, msg) { if (cond) pass++; else failures.push(msg); }
function eq(a, b, msg) { ok(a === b, `${msg} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

const vIn = p => `input_value_${p}`;
const vOut = p => `output_value_${p}`;
const fIn = p => `input_flow_${p}`;
const fOut = p => `output_flow_${p}`;

const node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
const edge = (id, source, sourceHandle, target, targetHandle) => ({ id, source, sourceHandle, target, targetHandle });
const port = (portId, boundaryId, category = 'value') => ({
  portId, label: portId, dataType: 'any', category, internalNodeId: boundaryId, internalPortId: portId,
});

/** Does the flattened graph carry this exact wire? */
const has = (edges, s, sh, t, th) =>
  edges.some(e => e.source === s && e.sourceHandle === sh && e.target === t && e.targetHandle === th);

async function run(M) {
  pass = 0; failures.length = 0;
  const { expandMacros } = M;

  // The instance is `INST`, so every internal node comes back as `mINST_<id>`.
  const P = id => `mINST_${id}`;

  // =========================================================================
  // Tier A — a MULTI-FEEDER input port
  // =========================================================================
  {
    // def:  mi.in_0 (flow) ──▶ A.do
    // outer: FA.next ─┐
    //        FB.next ─┴──▶ INST.in_0
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'setAttribute'), node('mo', 'macroOutput')],
      edges: [edge('b0', 'mi', fOut('in_0'), 'A', fIn('do'))],
      exposedInputs: [port('in_0', 'mi', 'flow')],
      exposedOutputs: [],
    };
    const nodes = [node('FA', 'conditional'), node('FB', 'conditional'), node('INST', 'macro', { macroDefId: 'D' })];
    const edges = [
      edge('pa', 'FA', fOut('next'), 'INST', fIn('in_0')),
      edge('pb', 'FB', fOut('next'), 'INST', fIn('in_0')),
    ];
    const r = expandMacros(nodes, edges, { macroDefs: [def] });
    ok(!r.error, 'A1 expansion succeeds');
    ok(!r.nodes.some(n => ['macro', 'macroInput', 'macroOutput'].includes(n.data.nodeType)), 'A1 no boundary/instance node survives');
    ok(has(r.edges, 'FA', fOut('next'), P('A'), fIn('do')), 'A1 feeder FA reaches the internal consumer');
    ok(has(r.edges, 'FB', fOut('next'), P('A'), fIn('do')), 'A1 feeder FB reaches it TOO — the dropped-feeder bug');
    eq(r.edges.length, 2, 'A1 exactly the two wires, nothing invented');
    eq(new Set(r.edges.map(e => e.id)).size, r.edges.length, 'A1 the expanded edge ids are unique');
  }

  // A2 — a multi-feeder port that ALSO fans out inside: the full F x B product.
  {
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'setAttribute'), node('B', 'setAttribute'), node('mo', 'macroOutput')],
      edges: [
        edge('b0', 'mi', fOut('in_0'), 'A', fIn('do')),
        edge('b1', 'mi', fOut('in_0'), 'B', fIn('do')),
      ],
      exposedInputs: [port('in_0', 'mi', 'flow')],
      exposedOutputs: [],
    };
    const nodes = [node('FA', 'conditional'), node('FB', 'conditional'), node('INST', 'macro', { macroDefId: 'D' })];
    const edges = [
      edge('pa', 'FA', fOut('next'), 'INST', fIn('in_0')),
      edge('pb', 'FB', fOut('next'), 'INST', fIn('in_0')),
    ];
    const r = expandMacros(nodes, edges, { macroDefs: [def] });
    eq(r.edges.length, 4, 'A2 2 feeders x 2 bridges = 4 expanded wires');
    for (const f of ['FA', 'FB']) for (const t of ['A', 'B']) {
      ok(has(r.edges, f, fOut('next'), P(t), fIn('do')), `A2 ${f} reaches ${t}`);
    }
    eq(new Set(r.edges.map(e => e.id)).size, 4, 'A2 all four ids are distinct');
  }

  // =========================================================================
  // Tier B — the SINGLE-feeder path is unchanged, ids included
  // =========================================================================
  {
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'arithmeticOperator'), node('mo', 'macroOutput')],
      edges: [
        edge('b0', 'mi', vOut('in_0'), 'A', vIn('x')),
        edge('b1', 'A', vOut('value'), 'mo', vIn('out_0')),
      ],
      exposedInputs: [port('in_0', 'mi')],
      exposedOutputs: [port('out_0', 'mo')],
    };
    const nodes = [node('SRC', 'getConstant'), node('INST', 'macro', { macroDefId: 'D' }), node('DST', 'setAttribute')];
    const edges = [
      edge('pin', 'SRC', vOut('value'), 'INST', vIn('in_0')),
      edge('pout', 'INST', vOut('out_0'), 'DST', vIn('value')),
    ];
    const r = expandMacros(nodes, edges, { macroDefs: [def] });
    eq(r.edges.length, 2, 'B1 a plain value macro expands to exactly two wires');
    ok(has(r.edges, 'SRC', vOut('value'), P('A'), vIn('x')), 'B1 the outer source feeds the internal node');
    ok(has(r.edges, P('A'), vOut('value'), 'DST', vIn('value')), 'B1 the internal node feeds the outer consumer');
    // The historical ids: an input bridge keeps `m<inst>_<defEdgeId>`, and an
    // output one keeps the OUTER edge's own id.
    eq(r.edges.find(e => e.target === P('A'))?.id, 'mINST_b0', 'B1 the input wire keeps its historical id');
    eq(r.edges.find(e => e.source === P('A'))?.id, 'pout', 'B1 the output wire keeps the outer edge id');
    eq(r.nodes.length, 3, 'B1 SRC + DST + the one internal node');
  }

  // =========================================================================
  // Tier C — the OUTPUT direction
  // =========================================================================
  // C1 — one internal source, TWO outer consumers (the fan-out that already worked).
  {
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'arithmeticOperator'), node('mo', 'macroOutput')],
      edges: [edge('b1', 'A', vOut('value'), 'mo', vIn('out_0'))],
      exposedInputs: [],
      exposedOutputs: [port('out_0', 'mo')],
    };
    const nodes = [node('INST', 'macro', { macroDefId: 'D' }), node('D1', 'setAttribute'), node('D2', 'setAttribute')];
    const edges = [
      edge('o1', 'INST', vOut('out_0'), 'D1', vIn('value')),
      edge('o2', 'INST', vOut('out_0'), 'D2', vIn('value')),
    ];
    const r = expandMacros(nodes, edges, { macroDefs: [def] });
    eq(r.edges.length, 2, 'C1 both consumers keep their wire');
    ok(has(r.edges, P('A'), vOut('value'), 'D1', vIn('value')), 'C1 consumer 1');
    ok(has(r.edges, P('A'), vOut('value'), 'D2', vIn('value')), 'C1 consumer 2');
  }

  // C2 — TWO internal sources bridging into ONE output port (the flow
  // convergence Create Macro now emits), one outer consumer.
  {
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'setAttribute'), node('B', 'setAttribute'), node('mo', 'macroOutput')],
      edges: [
        edge('b1', 'A', fOut('next'), 'mo', fIn('out_0')),
        edge('b2', 'B', fOut('next'), 'mo', fIn('out_0')),
      ],
      exposedInputs: [],
      exposedOutputs: [port('out_0', 'mo', 'flow')],
    };
    const nodes = [node('INST', 'macro', { macroDefId: 'D' }), node('OUT', 'conditional')];
    const edges = [edge('o1', 'INST', fOut('out_0'), 'OUT', fIn('do'))];
    const r = expandMacros(nodes, edges, { macroDefs: [def] });
    eq(r.edges.length, 2, 'C2 both internal sources reach the outer consumer');
    ok(has(r.edges, P('A'), fOut('next'), 'OUT', fIn('do')), 'C2 internal source A');
    ok(has(r.edges, P('B'), fOut('next'), 'OUT', fIn('do')), 'C2 internal source B');
    eq(new Set(r.edges.map(e => e.id)).size, 2, 'C2 the two expanded wires have DISTINCT ids');
  }

  // =========================================================================
  // Tier D — nesting, and a port nothing feeds
  // =========================================================================
  // D1 — a multi-feeder port INSIDE a nested macro still expands both feeders.
  {
    const inner = {
      id: 'IN', name: 'inner',
      nodes: [node('imi', 'macroInput'), node('Z', 'setAttribute'), node('imo', 'macroOutput')],
      edges: [edge('ib', 'imi', fOut('in_0'), 'Z', fIn('do'))],
      exposedInputs: [port('in_0', 'imi', 'flow')],
      exposedOutputs: [],
    };
    // The outer def holds the inner INSTANCE, fed by two of its own flow inputs.
    const outer = {
      id: 'D', name: 'outer',
      nodes: [node('mi', 'macroInput'), node('NEST', 'macro', { macroDefId: 'IN' }), node('mo', 'macroOutput')],
      edges: [
        edge('b0', 'mi', fOut('in_0'), 'NEST', fIn('in_0')),
        edge('b1', 'mi', fOut('in_1'), 'NEST', fIn('in_0')),
      ],
      exposedInputs: [port('in_0', 'mi', 'flow'), port('in_1', 'mi', 'flow')],
      exposedOutputs: [],
    };
    const nodes = [node('FA', 'conditional'), node('FB', 'conditional'), node('INST', 'macro', { macroDefId: 'D' })];
    const edges = [
      edge('pa', 'FA', fOut('next'), 'INST', fIn('in_0')),
      edge('pb', 'FB', fOut('next'), 'INST', fIn('in_1')),
    ];
    const r = expandMacros(nodes, edges, { macroDefs: [outer, inner] });
    ok(!r.error, 'D1 the nested expansion succeeds');
    ok(!r.nodes.some(n => ['macro', 'macroInput', 'macroOutput'].includes(n.data.nodeType)), 'D1 fully flat');
    eq(r.edges.length, 2, 'D1 both outer feeders survive two levels of expansion');
    const zid = r.nodes.find(n => n.data.nodeType === 'setAttribute')?.id;
    ok(has(r.edges, 'FA', fOut('next'), zid, fIn('do')), 'D1 FA reaches the doubly-nested consumer');
    ok(has(r.edges, 'FB', fOut('next'), zid, fIn('do')), 'D1 FB does too');
  }

  // D2 — a bridge whose port has NO outer feeder emits nothing (and does not throw).
  {
    const def = {
      id: 'D', name: 'M',
      nodes: [node('mi', 'macroInput'), node('A', 'setAttribute'), node('mo', 'macroOutput')],
      edges: [edge('b0', 'mi', fOut('in_0'), 'A', fIn('do'))],
      exposedInputs: [port('in_0', 'mi', 'flow')],
      exposedOutputs: [],
    };
    const r = expandMacros([node('INST', 'macro', { macroDefId: 'D' })], [], { macroDefs: [def] });
    eq(r.edges.length, 0, 'D2 an unfed input port contributes no wire');
    eq(r.nodes.length, 1, 'D2 …but the internal node is still expanded');
  }

  // =========================================================================
  // Straight wires between macros, and through them
  // =========================================================================
  /** Every wire between two REAL nodes that a graph means, found by walking it from each
   *  real output: into a macro at its input port, out of it at its output port. */
  const reach = (nodes, edges, defs) => {
    const out = [];
    const real = n => !['macro', 'macroInput', 'macroOutput'].includes(n.data.nodeType);
    const port = h => /^(?:input|output)_(?:value|flow)_(.+)$/.exec(h)[1];
    /** `up`: the instances around this level, as { nodes, edges, id, prefix, up }. */
    const go = (level, id, handle, from, seen) => {
      for (const e of level.edges.filter(x => x.source === id && port(x.sourceHandle) === port(handle))) {
        const to = level.nodes.find(n => n.id === e.target), key = `${level.prefix}${e.id}`;
        if (!to || seen.has(key)) continue;
        const on = new Set(seen).add(key);
        if (real(to)) out.push(`${from} > ${level.prefix}${to.id} ${e.targetHandle}`);
        else if (to.data.nodeType === 'macro') {
          const def = defs.find(d => d.id === to.data.config.macroDefId);
          const inside = { nodes: def.nodes, edges: def.edges, id: to.id, prefix: `${level.prefix}m${to.id}_`, up: level };
          for (const mi of def.nodes.filter(n => n.data.nodeType === 'macroInput')) go(inside, mi.id, e.targetHandle, from, on);
        } else if (to.data.nodeType === 'macroOutput') go(level.up, level.id, e.targetHandle, from, on);
      }
    };
    const start = level => {
      for (const n of level.nodes) {
        if (n.data.nodeType === 'macro') {
          const def = defs.find(d => d.id === n.data.config.macroDefId);
          start({ nodes: def.nodes, edges: def.edges, id: n.id, prefix: `${level.prefix}m${n.id}_`, up: level });
        } else if (real(n)) for (const h of new Set(level.edges.filter(e => e.source === n.id).map(e => e.sourceHandle))) go(level, n.id, h, `${level.prefix}${n.id} ${h}`, new Set());
      }
    };
    start({ nodes, edges, prefix: '' });
    return out;
  };
  /** The expansion's ids nest as `mINNER` inside `mOUTER_…`, in another order than `reach`
   *  writes them: compare without the instance prefixes being glued differently. */
  const flat = id => { const parts = []; let m; while ((m = /^m((?:m[^_]*_)*[^_]+)_(.+)$/.exec(id))) { parts.push(...m[1].split('_').map(x => x.replace(/^m+/, ''))); id = m[2]; } return [...parts, id].join('/'); };
  const same = (label, nodes, edges, defs) => {
    const r = expandMacros(nodes, edges, { macroDefs: defs });
    const got = r.edges.map(e => `${flat(e.source)} ${e.sourceHandle} > ${flat(e.target)} ${e.targetHandle}`).sort();
    const want = reach(nodes, edges, defs).map(w => { const [a, b] = w.split(' > '), [s, sh] = a.split(' '), [t, th] = b.split(' '); return `${flat(s)} ${sh} > ${flat(t)} ${th}`; }).sort();
    eq(got.join('\n'), want.join('\n'), label);
    const ids = new Set(r.nodes.map(n => n.id));
    eq(r.edges.filter(e => !ids.has(e.source) || !ids.has(e.target)).length, 0, `${label}: every wire has two ends`);
    eq(new Set(r.edges.map(e => e.id)).size, r.edges.length, `${label}: the ids are unique`);
  };
  for (const [kind, I, O, inPort, outPort] of [['flow', fIn, fOut, 'do', 'next'], ['value', vIn, vOut, 'x', 'result']]) {
    // A holds one node; T is empty: a wire from its input to its output; H has both.
    const step = kind === 'flow' ? 'setAttribute' : 'arithmeticOperator';
    const ports = { exposedInputs: [port('p', 'mi', kind)], exposedOutputs: [port('q', 'mo', kind)] };
    const A = { id: 'A', name: 'A', nodes: [node('mi', 'macroInput'), node('N', step), node('mo', 'macroOutput')], edges: [edge('i', 'mi', O('p'), 'N', I(inPort)), edge('o', 'N', O(outPort), 'mo', I('q'))], ...ports };
    const T = { id: 'T', name: 'T', nodes: [node('mi', 'macroInput'), node('mo', 'macroOutput')], edges: [edge('t', 'mi', O('p'), 'mo', I('q'))], ...ports };
    const H = { id: 'H', name: 'H', nodes: [...A.nodes, node('N2', step)], edges: [...A.edges, edge('t', 'mi', O('p'), 'mo', I('q')), edge('o2', 'N2', O(outPort), 'mo', I('q'))], ...ports };
    // W wraps: its input goes into an A, that into a T, that into another A.
    const W = { id: 'W', name: 'W', nodes: [node('mi', 'macroInput'), node('a', 'macro', { macroDefId: 'A' }), node('t', 'macro', { macroDefId: 'T' }), node('b', 'macro', { macroDefId: 'A' }), node('mo', 'macroOutput')],
      edges: [edge('1', 'mi', O('p'), 'a', I('p')), edge('2', 'a', O('q'), 't', I('p')), edge('3', 't', O('q'), 'b', I('p')), edge('4', 'b', O('q'), 'mo', I('q'))], ...ports };
    const defs = [A, T, H, W];
    const chain = list => {
      const nodes = [node('S', step), ...list.map((d, i) => node(`I${i}`, 'macro', { macroDefId: d })), node('E', step), node('F', step)];
      const ids = ['S', ...list.map((_, i) => `I${i}`)];
      const edges = ids.slice(1).map((id, i) => edge(`c${i}`, ids[i], O(i === 0 ? outPort : 'q'), id, I('p')));
      const last = ids.at(-1), port = last === 'S' ? outPort : 'q';
      return [nodes, [...edges, edge('e', last, O(port), 'E', I(inPort)), edge('f', last, O(port), 'F', I(inPort))]];
    };
    for (const list of [['A', 'A'], ['T'], ['T', 'T'], ['A', 'T', 'A'], ['H'], ['H', 'H'], ['H', 'T', 'A'], ['W'], ['W', 'W'], ['T', 'W', 'H']]) same(`D3 ${kind} ${list.join(' > ')}`, ...chain(list), defs);
    // Two feeders into the first, and one of them also straight into the second.
    const [nodes, edges] = chain(['H', 'A']);
    same(`D4 ${kind} several ways in`, [...nodes, node('S2', step)], [...edges, edge('s2', 'S2', O(outPort), 'I0', I('p')), edge('s3', 'S2', O(outPort), 'I1', I('p'))], defs);
    // A circle through empty macros feeds nothing and must end.
    const ring = expandMacros([node('t1', 'macro', { macroDefId: 'T' }), node('t2', 'macro', { macroDefId: 'T' }), node('E', step)],
      [edge('1', 't1', O('q'), 't2', I('p')), edge('2', 't2', O('q'), 't1', I('p')), edge('3', 't2', O('q'), 'E', I(inPort))], { macroDefs: defs });
    eq(ring.edges.length, 0, `D5 ${kind} a circle of empty macros`);
  }

  return { pass, failures: [...failures] };
}

const SRC_PATH = join(ROOT, 'src', 'modeler', 'vpl', 'compiler', 'macroExpand.ts');

async function once(label) {
  const { mod, dir } = await loadBundle();
  const res = await run(mod);
  rmSync(dir, { recursive: true, force: true });
  if (label) console.log(`  ${label}: ${res.pass} passed, ${res.failures.length} failed`);
  return res;
}

const base = await once(null);
console.log(`macro expand: ${base.pass} checks passed, ${base.failures.length} failed`);
for (const f of base.failures) console.log(`  FAIL ${f}`);

if (MUTATE) {
  // NEGATIVE CONTROL — put the historical first-match-wins logic back and prove
  // the suite notices. Snapshot as a BUFFER, never a /tmp copy: MSYS translates
  // CRLF→LF there, so a text round-trip would not restore the original bytes.
  const original = readFileSync(SRC_PATH);
  const MUTATIONS = [
    ['first-match-wins: only ONE outer feeder per input port reaches inside',
      'const feeders = feedersOf(m.id, portOf(e.sourceHandle));',
      'const feeders = feedersOf(m.id, portOf(e.sourceHandle)).slice(0, 1);'],
    ['the output arm stops looping its internal bridges',
      'const seen = outBridgeSeen.get(port) ?? 0;',
      'const seen = outBridgeSeen.get(port) ?? 0; if (seen > 0) continue;'],
    ['a wire from one macro to another is lost',
      '? sourcesOf(e.source, portOf(e.sourceHandle), on)', '? []'],
    ['a wire between macros is wired from both sides',
      '.filter(e => !removedNodeIds.has(e.target));', ';'],
    ['a wire straight through a macro is lost',
      "const sources: Source[] = srcInner?.data.nodeType === 'macroInput'\n          ? feedersOf(m.id, portOf(e.sourceHandle)) :", "const sources: Source[] = srcInner?.data.nodeType === 'macroInput'\n          ? [] :"],
  ];
  let caught = 0;
  for (const [label, from, to] of MUTATIONS) {
    const txt = original.toString('utf8').replace(/\r\n/g, '\n');
    if (!txt.includes(from)) { console.log(`  MUTATION ANCHOR MISSING: ${label}`); continue; }
    writeFileSync(SRC_PATH, Buffer.from(txt.replace(from, to), 'utf8'));
    try {
      const res = await once(`mutation "${label}"`);
      if (res.failures.length > 0) caught++;
      else console.log(`  NOT CAUGHT: ${label}`);
    } finally {
      writeFileSync(SRC_PATH, original);
    }
  }
  console.log(`negative control: ${caught}/${MUTATIONS.length} mutations caught`);
  if (caught !== MUTATIONS.length) process.exitCode = 1;
}

// --- Tier E ------------------------------------------------------------------

/** `mutate`: [source file, the fixed text, the text that brings the fault back]. */
async function loadCompilers(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'gca-leftover-'));
  const out = join(dir, 'bundle.mjs');
  let patched = !mutate;
  await build({
    stdin: { contents: `
      export { compileAll, migrateForHarness } from './src/dev/compileHarness.ts';
      export { getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
      export { resolveEngines } from './src/model/engineResolution.ts';`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error', absWorkingDir: ROOT,
    plugins: mutate ? [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, args => {
        if (!args.path.replaceAll('\\', '/').endsWith(`/${mutate[0]}`)) return undefined;
        const src = readFileSync(args.path, 'utf8');
        const contents = src.replace(mutate[1], () => mutate[2]);
        patched = contents !== src;
        return { contents, loader: 'ts' };
      });
    } }] : [],
  });
  if (!patched) throw new Error(`the leftover mutation no longer matches ${mutate[0]}`);
  const mod = await import(pathToFileURL(out).href);
  rmSync(dir, { recursive: true, force: true });
  return mod;
}

const flatten = (o, path = '', out = {}) => {
  for (const [k, v] of Object.entries(o ?? {})) {
    if (ArrayBuffer.isView(v)) out[path + k] = Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
    else if (v && typeof v === 'object') flatten(v, `${path}${k}.`, out);
    else out[path + k] = v;
  }
  return out;
};
const differing = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
const definition = (nodes, edges) => ({ id: 'leftover', name: 'leftover', nodes, edges, exposedInputs: [], exposedOutputs: [] });

function leftoverChecks({ compileAll, migrateForHarness, getAllNodeDefs, resolveEngines }, onlyUnused = false) {
  let passed = 0, edits = 0;
  const failed = [], felt = { graph: 0, agentGraph: 0 };
  const outputs = model => {
    const { js, wasm, webgpu, agent, overseer } = compileAll(model);
    return flatten({ js, wasm, webgpu, agent, overseer });
  };
  const withDefinition = (model, def) => ({ ...structuredClone(model), macroDefs: [...structuredClone(model.macroDefs ?? []), structuredClone(def)] });
  const every = definition(getAllNodeDefs().filter(d => !d.type.startsWith('macro')).map((d, i) => (
    { id: `unused_${i}`, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: d.type, config: { ...d.defaultConfig, ...(d.type === 'setCellLooks' ? { useGlyph: true } : d.type === 'divideAgent' ? { partition: 'alternate' } : {}) } } })), []);
  const dir = join(ROOT, 'public', 'models');
  for (const file of readdirSync(dir).filter(f => f.endsWith('.gcaproj')).sort()) {
    const model = migrateForHarness(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    const original = outputs(structuredClone(model));
    const crowded = withDefinition(model, every);
    const blocked = differing(original, outputs(crowded));
    if (blocked.length || JSON.stringify(resolveEngines(crowded)) !== JSON.stringify(resolveEngines(model))) failed.push(`${file}: an unused macro changes ${blocked.join(', ') || 'the engine'}`);
    else passed++;
    for (const graph of onlyUnused ? [] : ['graph', 'agentGraph']) {
      const nodes = model[`${graph}Nodes`] ?? [], edges = model[`${graph}Edges`] ?? [];
      const leftover = definition(nodes, edges);
      const possible = nodes.flatMap(n => {
        const c = n.data?.config ?? {};
        const key = Object.keys(c).find(k => /^(_port_|value|constValue)/.test(k) && c[k] !== '' && Number.isFinite(Number(c[k])));
        const change = !key ? [] : [[`${n.data.nodeType}.${key}`, m => { m[`${graph}Nodes`].find(x => x.id === n.id).data.config[key] = String(Number(c[key]) + 1); }]];
        return [...change, [`delete ${n.data?.nodeType}`, m => {
          m[`${graph}Nodes`] = m[`${graph}Nodes`].filter(x => x.id !== n.id);
          m[`${graph}Edges`] = m[`${graph}Edges`].filter(e => e.source !== n.id && e.target !== n.id);
        }]];
      });
      const every12th = Math.max(1, Math.ceil(possible.length / 12));
      for (const [what, edit] of possible.filter((_, i) => i % every12th === 0)) {
        const edited = structuredClone(model);
        edit(edited);
        const plain = outputs(structuredClone(edited));
        const wrong = differing(plain, outputs(withDefinition(edited, leftover)));
        edits++;
        if (differing(original, plain).length > 0) felt[graph]++;
        if (wrong.length > 0) failed.push(`${file}, ${graph}, ${what}: a leftover macro changes ${wrong.join(', ')}`);
        else passed++;
      }
    }
  }
  if (!onlyUnused && (felt.graph < 50 || felt.agentGraph < 50)) failed.push(`too few edits change anything to prove a point: ${JSON.stringify(felt)}`);
  return { passed, failed, edits, felt };
}

const leftover = leftoverChecks(await loadCompilers(null));
console.log(`leftover macros: ${leftover.passed} checks passed, ${leftover.failed.length} failed (${leftover.edits} edits; changing the output: ${leftover.felt.graph} cells, ${leftover.felt.agentGraph} agents)`);
for (const f of leftover.failed.slice(0, 20)) console.log(`  FAIL ${f}`);
const EVERY = 'model.macroDefs ?? []';
const LEFTOVER_CONTROLS = [
  ['WebGPU cells look up nodes of any definition', /, graph, .*webgpu\.shaderCode/, 'webgpu/compile.ts', 'const adj = buildAdjacency(nodes, edges);',
    'const adj = buildAdjacency(nodes, edges); for (const m of model.macroDefs || []) for (const n of m.nodes) adj.nodeMap.set(n.id, n);'],
  ['the generation is counted in any definition', /stepCode/, 'generationUse.ts', 'placedMacroDefs(nodes, model.macroDefs)', `(${EVERY})`],
  ['glyphs are counted in any definition', /wasm\.bytesLen/, 'glyphsUsage.ts', 'placedMacroDefs(model.graphNodes, model.macroDefs)', EVERY],
  ['the rules are read in any definition', /agent\./, 'model/ruleScan.ts', '  return found;\n}',
    "  for (const d of model.macroDefs ?? []) for (const n of d.nodes) found.push({ type: n.data.nodeType, config: n.data.config ?? {}, when: 'often', place: { graphs: [d.id] }, from: () => undefined, feeds: () => true });\n  return found;\n}"],
  ['partitions are counted in any definition', /divisionCode|behaviourCode/, 'dividePartition.ts', 'placedMacroDefs(model.agentGraphNodes, model.macroDefs)', EVERY],
  ['division events are counted in any definition', /divisionCode/, 'divisionUse.ts', 'placedMacroDefs(model.agentGraphNodes, model.macroDefs)', `(${EVERY})`],
];
let missed = 0;
for (const [what, hits, ...mutation] of LEFTOVER_CONTROLS) {
  const failed = leftoverChecks(await loadCompilers(mutation), hits !== LEFTOVER_CONTROLS[0][1]).failed.filter(f => hits.test(f));
  if (failed.length === 0) missed++;
  console.log(`  control ${failed.length > 0 ? 'caught' : 'NOT CAUGHT'} (${failed.length}): ${what}`);
}

if (base.failures.length > 0 || leftover.failed.length > 0 || missed > 0) process.exitCode = 1;
