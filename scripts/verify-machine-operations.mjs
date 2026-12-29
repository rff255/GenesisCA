// OPERATIONS ON A MODEL WITH STATE MACHINES: whatever is done to such a model as a whole,
// it must hold together afterwards and RUN as before.
//
//   L — save and load: the same model, twice.
//   D — duplicate a tag with a diagram, let the copy take its place everywhere, throw the
//       original away: the copy must do what the original did.
//   X — export the rule as a macro, import it into a model that has nothing: it must do
//       what it did. A rule with a Division Event is two macros; the second import finds
//       the tags of the first.
//   P — … and import it again after all options were put in another order: it must take the
//       tags that are there, and do the same with the new positions.
//   I — the choices of the import dialog, and files that do not fit, by hand.
//   R — damaged files: random damage, fixed seed. What loads must hold together.
//   Z — NEGATIVE CONTROLS: the same over a source mutated in memory must FAIL.
//
// WHAT IT IS COMPARED WITH: the models, the starting values and the values after every
// generation come from verify-state-machines.mjs, where a separate interpreter worked them
// out from a plain description. Nothing of the app takes part in that. JS and WebAssembly
// run here; `--write <dir>` keeps the changed models for state-machine-gpu-page.mjs, which
// runs them on a graphics card.
//
// Run from the repo root:  node scripts/verify-machine-operations.mjs [--random=12] [--models=<dir>]
import { build } from 'esbuild';
import { spawn } from 'child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { eq, faults, find, listOf } from './diagram-faults.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-ops-'));
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const RANDOM = Number(arg('random') ?? 12);
const WRITE = process.argv.includes('--write') ? process.argv[process.argv.indexOf('--write') + 1] : null;
const ENTRY = `
export { modelReducer } from './src/model/ModelContext.tsx';
export { serializeModel, parseModelJSON, buildMacroFile, parseMacroFile } from './src/model/fileOperations.ts';
export { collectMacroExport, collectMacroReferences, buildReferenceBundle, defsWithDiagramsOf, macroOriginOf } from './src/model/macroReferences.ts';
export { planImport, applyImportPlan, neededRows, remapWarnings } from './src/model/macroImportPlan.ts';
export { repairDiagrams } from './src/model/repairDiagrams.ts';
export * from './src/model/diagramEdits.ts';
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { compileAgentGraphWasmForModel, instantiateAgentWasm, buildAgentLayoutExtras } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { buildAgentAbiArgs } from './src/modeler/vpl/compiler/agentAbi.ts';
export { createAgentStore, computeAgentMaxHashBins, buildSpatialHash, seedAgents, formBond, divideAgent } from './src/simulator/engine/agentEngine.ts';
export { settingsOf } from './src/model/agentSettings.ts';
export { expandVectorAttributes } from './src/modeler/vpl/compiler/vectorAttr.ts';
export { ownersMatch, subAttrInfo } from './src/modeler/vpl/compiler/subAttribute.ts';
`;

let seq = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${seq++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: [{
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

// ===========================================================================
// Running a model against the values it must have after every generation
// ===========================================================================
const TYPES = { bool: Uint8Array, integer: Int32Array, tag: Int32Array, float: Float64Array };
const RUNTIME = { hash: null, emptyI32: new Int32Array(0), viewer: '', stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(1), glyphColors: new Uint32Array(1), lookupTables: {}, torus: true, fieldArray: () => undefined };

/** What the entry expects, in the terms of the changed model. `idOf`: the attribute that
 *  took the place of one, undefined when it is not there. `valueOf(attr, v)`: its value. */
function expected(entry, idOf, valueOf = (_a, v) => v) {
  // A vector is stored as its parts: `dir_vx`.
  const kept = entry.attrs.flatMap(([id, type], k) => {
    const [, whole, part] = /^(\w+)(_v[xyz])$/.exec(id) ?? [null, id, ''], now = idOf(whole);
    return now ? [{ id: now + part, type, k }] : [];
  });
  const at = values => new Map(kept.map(a => [a.id, values[a.k].map(v => valueOf(a.id, v))]));
  return { start: at(entry.start), trail: entry.trail.map(at), names: kept.map(a => a.id) };
}

/** Undefined when the model does what is expected, or what it did instead. */
async function play(M, model, want, generations = 12) {
  const agents = model.topologyMode.agents, run = agents ? playAgents : playCells;
  const all = M.expandVectorAttributes((agents ? model.agentAttributes : model.attributes).filter(a => !a.isModelAttribute));
  const ids = { limit: model.attributes.find(a => a.isModelAttribute && a.name === 'limit')?.id, hood: model.neighborhoods.find(h => h.name === 'hood')?.id };
  try { return await run(M, model, all, ids, { ...want, trail: want.trail.slice(0, generations) }); } catch (e) { return `threw: ${e.stack?.split('\n').slice(0, 3).join(' ')}`; }
}
const difference = (label, g, want, got, n) => {
  for (const id of want.names) for (let i = 0; i < n; i++) if (got(id)[i] !== want.trail[g].get(id)[i]) return `${label}, generation ${g}, entity ${i}, ${id} = ${got(id)[i]}, want ${want.trail[g].get(id)[i]}`;
  return undefined;
};

async function playCells(M, model, all, ids, want) {
  const { gridWidth: W, gridHeight: H, gridDepth: D, updateMode } = model.properties, N = W * H * D, sync = updateMode === 'synchronous';
  const hood = model.neighborhoods.find(h => h.id === ids.hood), coords = hood ? hood.coords3d?.map(([r, c, l]) => [l, r, c]) ?? hood.coords.map(c => [0, ...c]) : [], K = coords.length;
  const nbr = new Int32Array(N * K);
  for (let i = 0; i < N; i++) {
    const l = Math.floor(i / (W * H)), r = Math.floor((i % (W * H)) / W), c = i % W;
    coords.forEach(([dl, dr, dc], k) => { nbr[i * K + k] = ((l + dl + D) % D) * W * H + ((r + dr + H) % H) * W + ((c + dc + W) % W); });
  }
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model), layout = M.computeLayoutFromModel(model);
  const wasm = M.compileGraphWasm(model.graphNodes, model.graphEdges, model, layout, M.buildViewerIds(model));
  const gpu = sync ? M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model) : {};
  for (const [label, r] of Object.entries({ JS: js, WASM: wasm, WebGPU: gpu })) if (r.error) return `${label}: ${r.error}`;
  const params = /\(\s*function\s*\(([^)]*)\)/.exec(js.stepCode)[1].split(',').map(s => s.trim()).filter(Boolean), fn = (0, eval)(js.stepCode);
  const mem = new WebAssembly.Memory({ initial: layout.pages });
  const env = { mem, pow: Math.pow, exp: Math.exp, log: Math.log, sin: Math.sin, cos: Math.cos, tan: Math.tan, tanh: Math.tanh, fmod: (a, b) => a % b };
  const { instance } = await WebAssembly.instantiate(wasm.bytes, { env });
  if (hood) new Int32Array(mem.buffer, layout.nbrIndexOffset[hood.id], N * K).set(nbr);
  if (layout.modelAttrOffset[ids.limit] !== undefined) new Float64Array(mem.buffer, layout.modelAttrOffset[ids.limit], 1)[0] = 5;
  for (const at of Object.values(layout.indicatorOffset)) new Float64Array(mem.buffer, at, 1)[0] = 3;
  new Int32Array(mem.buffer, layout.orderOffset, N).set(Int32Array.from({ length: N }, (_, i) => i));
  const wasmAt = (a, side) => new TYPES[a.type](mem.buffer, layout[side][a.id], N);
  let inJs = Object.fromEntries(all.map(a => [a.id, TYPES[a.type].from(want.start.get(a.id) ?? new Array(N).fill(0))]));
  for (const a of all) wasmAt(a, 'attrReadOffset').set(inJs[a.id]);
  /** The engine clears what a cell does not have before an asynchronous step. */
  const clear = values => {
    const gone = all.map(a => { const info = M.subAttrInfo(a, { attributes: all }); return info ? Array.from({ length: N }, (_, i) => i).filter(i => !M.ownersMatch(info.owners, id => values[id][i])) : []; });
    all.forEach((a, k) => gone[k].forEach(i => { values[a.id][i] = Number(a.defaultValue) || 0; }));
  };
  for (let g = 0; g < want.trail.length; g++) {
    if (!sync) { clear(inJs); clear(Object.fromEntries(all.map(a => [a.id, wasmAt(a, 'attrReadOffset')]))); }
    const next = sync ? structuredClone(inJs) : inJs;
    const bag = {
      total: N, W, H, D, WH: W * H, modelAttrs: { [ids.limit]: 5 }, colors: new Uint8ClampedArray(N * 4), activeViewer: '', _indicators: [3], _linkedResults: {},
      _rngState: new Uint32Array([g + 1]), _stopFlag: new Uint32Array(1), glyphCodes: new Uint32Array(0), glyphColors: new Uint32Array(0),
      order: Int32Array.from({ length: N }, (_, i) => i), _skipped: new Uint8Array(N), _generation: g,
    };
    for (const a of all) { bag[`r_${a.id}`] = inJs[a.id]; bag[`w_${a.id}`] = next[a.id]; }
    for (const p of params) if (!(p in bag)) bag[p] = p.startsWith('nSz') ? K : nbr; // named after an id, which may hold any letters
    fn(...params.map(p => bag[p]));
    inJs = next;
    new Uint32Array(mem.buffer, layout.rngStateOffset, 1)[0] = g + 1;
    instance.exports.step(N);
    for (const a of all) wasmAt(a, 'attrReadOffset').set(wasmAt(a, 'attrWriteOffset'));
    const byId = id => all.find(a => a.id === id);
    const bad = difference('JS', g, want, id => inJs[id], N) ?? difference('WASM', g, want, id => wasmAt(byId(id), 'attrReadOffset'), N);
    if (bad) return bad;
  }
  return undefined;
}

async function playAgents(M, model, all, ids, want) {
  const { gridWidth: W, gridHeight: H, gridDepth: D } = model.properties, cfg = M.settingsOf(model), sync = cfg.agentUpdateMode === 'sync', total = W * H * D;
  const wasm = M.compileAgentGraphWasmForModel(model), js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0);
  if (wasm.error || wasm.bytes.length === 0) return `WASM: ${wasm.error}`;
  if (js.error || !js.behaviourCode) return `JS: ${js.error}`;
  M.compileAgentGraphWebGPUForModel(model); // must not throw; some rules are too large for it
  const behaviour = (0, eval)(js.behaviourCode), born = js.divisionCode && (0, eval)(js.divisionCode);
  const specs = all.map(a => ({ id: a.id, type: a.type, defaultValue: Number(a.defaultValue) || 0 }));
  const extras = { ...M.buildAgentLayoutExtras(model), scratchBytes: wasm.layout.scratchBytes, fieldTotal: total, syncAttrs: sync };
  const common = { syncAttrs: sync, bondAttrSpecs: [], bondReqSlots: extras.bondReqSlots ?? 1, fieldGates: extras.fieldGates };
  const A = M.createAgentStore(cfg, specs, { wasmBacked: false, ...common });
  const B = M.createAgentStore(cfg, specs, { wasmBacked: true, maxHashBins: wasm.layout.maxHashBins, layoutExtras: extras, ...common });
  const n0 = 25, apart = cfg.maxAgents === 25 ? 0.2 : 1.1;
  for (const s of [A, B]) {
    s.worldWidth = W; s.worldHeight = H; s.worldDepth = D;
    M.seedAgents(s, Array.from({ length: n0 }, (_, i) => ({ x: 4 + (i % 5) * apart, y: 4 + Math.floor(i / 5) * apart, ...(D > 1 ? { z: D / 2 } : {}), radius: 0.5 })), 0.5);
    for (let i = 0; i < n0; i++) M.formBond(s, i, (i + 1) % n0, 1, 1);
    for (const a of all) for (let i = 0; i < n0; i++) s.attrRead[a.id][i] = s.attrWrite[a.id][i] = want.start.get(a.id)?.[i] ?? 0;
  }
  const inst = await M.instantiateAgentWasm(wasm.bytes, B.memory), L = B.layout, buf = B.memory.buffer;
  const bins = M.computeAgentMaxHashBins(W, H, D, 1.5, 0.5, 2);
  const shape = s => ({ is3d: D > 1, agentAttrs: s.attrSpecs, fieldAttrs: [], hasLookupTables: false, bondAttrs: s.bondAttrSpecs, usesGeneration: true, gates: s.fieldGates });
  for (let g = 0; g < want.trail.length; g++) {
    for (const s of [A, B]) {
      s.divideRequest.fill(0);
      if (sync) for (const a of all) if (s.attrRead[a.id] !== s.attrWrite[a.id]) s.attrWrite[a.id].set(s.attrRead[a.id]);
    }
    const hash = M.buildSpatialHash(A, 2, W, H, D, true, bins);
    const rt = { ...RUNTIME, modelAttrs: { [ids.limit]: 5 }, indicators: new Float64Array([3]), width: W, height: H, total, generation: g };
    behaviour(...M.buildAgentAbiArgs('loop', shape(A), A, { ...rt, hash, rngState: new Uint32Array([g + 1]) }));
    new Uint32Array(buf, L.rngStateOffset, 1)[0] = g + 1;
    new Float64Array(buf, L.generationOffset, 1)[0] = g;
    if (L.modelAttrOffset[ids.limit] !== undefined) new Float64Array(buf, L.modelAttrOffset[ids.limit], 1)[0] = 5;
    if (L.indicatorCount > 0) new Float64Array(buf, L.indicatorsOffset, L.indicatorCount)[0] = 3;
    const nb = hash.nBinsX * hash.nBinsY * hash.nBinsZ;
    new Int32Array(buf, L.hashBinStartOffset, nb + 1).set(hash.binStart.subarray(0, nb + 1));
    new Int32Array(buf, L.hashBinAgentsOffset, hash.binStart[nb]).set(hash.binAgents.subarray(0, hash.binStart[nb]));
    inst.behaviour(B.highWater, 1, hash.nBinsX, hash.nBinsY, hash.nBinsZ, hash.binSizeX, hash.binSizeY, hash.binSizeZ, W, H, D, 1, hash.originX, hash.originY, hash.originZ);
    for (const s of [A, B]) {
      if (sync) for (const a of all) s.attrRead[a.id].set(s.attrWrite[a.id]);
      const daughters = [];
      for (let i = 0, n = s.highWater; i < n; i++) {
        if (!(s.divideRequest[i] > 0) || s.highWater >= 500) continue;
        const j = M.divideAgent(s, i, 1, 0, 0, 0.5, 1, true, W, H, D);
        daughters.push([i, 0, j], [j, 1, i]);
      }
      if (born) for (const [idx, daughterIndex, siblingId] of daughters) born(...M.buildAgentAbiArgs('division', shape(s), s, { ...rt, rngState: new Uint32Array([7]), idx, daughterIndex, axisX: 1, axisY: 0, siblingId }));
    }
    const n = want.trail[g].get(want.names[0]).length;
    if (A.highWater !== n || B.highWater !== n) return `generation ${g}: ${A.highWater} / ${B.highWater} agents, want ${n}`;
    const bad = difference('JS', g, want, id => A.attrRead[id], n) ?? difference('WASM', g, want, id => B.attrRead[id], n);
    if (bad) return bad;
  }
  return undefined;
}

// ===========================================================================
// The operations
// ===========================================================================
const reduce = (M, model, ...actions) => actions.reduce((state, a) => M.modelReducer(state, a), { model, isDirty: false, modelVersion: 1, loadedFileName: null }).model;
const KEYS = { true: ['agentGraphNodes', 'agentGraphEdges', 'agentAttributes'], false: ['graphNodes', 'graphEdges', 'attributes'] };
const isRoot = n => ['step', 'behaviourStep', 'periodicStep', 'divisionEvent'].includes(n.data.nodeType);
/** The models of the other harness draw all groups in one place, and may name a state twice. */
const broken = m => faults(m).filter(f => !/sticks out|names a state twice/.test(f));

/** The rules as macros, one under each event node: [{ root, def }]. */
function asMacros(model) {
  const [nodesKey, edgesKey] = KEYS[!!model.topologyMode.agents], nodes = model[nodesKey], edges = model[edgesKey];
  return nodes.filter(isRoot).map((root, k) => {
    const inside = new Set([root.id]);
    for (let size = 0; size !== inside.size;) { size = inside.size; for (const e of edges) if (inside.has(e.source) || inside.has(e.target)) { inside.add(e.source); inside.add(e.target); } }
    if (nodes.some(n => inside.has(n.id) && n !== root && isRoot(n))) throw new Error('two events in one graph');
    const id = `whole${k}`, port = (portId, category, dataType) => ({ portId, label: portId, dataType, category, internalNodeId: root.id, internalPortId: portId });
    return { root, def: {
      id, name: id, nodes: nodes.filter(n => inside.has(n.id)).map(n => (n === root ? { ...n, data: { nodeType: 'macroInput', config: { macroDefId: id } } } : n)), edges: edges.filter(e => inside.has(e.source)),
      exposedInputs: [port('do', 'flow', 'any'), ...(root.data.nodeType === 'divisionEvent' ? [port('daughterIndex', 'value', 'integer')] : [])], exposedOutputs: [],
    } };
  });
}
/** What Export Macro writes, read back. */
function exported(M, model, def) {
  const { defs, model: from } = M.collectMacroExport(def, { ...model, macroDefs: [...model.macroDefs, def] });
  const collected = M.collectMacroReferences(defs, from);
  return M.parseMacroFile(JSON.stringify(M.buildMacroFile(def, { nested: defs.slice(1), references: M.buildReferenceBundle(collected), origin: M.macroOriginOf(model) })));
}
/** What Import Macro does with the choices the dialog opens with, and the macro under its event. */
function imported(M, model, file, root, choose = r => r) {
  const plan = M.planImport(file, model), applied = M.applyImportPlan({ ...plan, rows: plan.rows.map(choose) }, model);
  const [nodesKey, edgesKey] = KEYS[!!model.topologyMode.agents];
  const next = reduce(M, model, { type: 'IMPORT_MACRO_BUNDLE', macros: applied.defs, elements: applied.elements });
  if (!root) return { plan, applied, model: next };
  const at = `at_${applied.defs[0].id}`, wire = (kind, port) => ({ id: `${at}_${port}`, source: root.id, target: at, sourceHandle: `output_${kind}_${port}`, targetHandle: `input_${kind}_${port}` });
  return { plan, applied, model: {
    ...next, [nodesKey]: [...next[nodesKey], root, { id: at, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'macro', config: { macroDefId: applied.defs[0].id } } }],
    [edgesKey]: [...next[edgesKey], wire('flow', 'do'), ...(root.data.nodeType === 'divisionEvent' ? [wire('value', 'daughterIndex')] : [])],
  } };
}
const emptied = m => ({ ...m, attributes: [], agentAttributes: [], neighborhoods: [], indicators: [], variables: [], agentVariables: [], macroDefs: [], graphNodes: [], graphEdges: [], agentGraphNodes: [], agentGraphEdges: [] });
const named = (model, from) => id => listOf(model).find(a => a.name === find(from, id).name)?.id;
/** Every option list the other way round. */
const reversed = (M, m) => reduce(M, m, ...listOf(m).filter(a => a.type === 'tag').map(a => ({ type: m.topologyMode.agents ? 'UPDATE_AGENT_ATTRIBUTE' : 'UPDATE_ATTRIBUTE', id: a.id, changes: { tagOptions: [...a.tagOptions].reverse() } })));
const inReverse = model => (id, v) => { const a = find(model, id); return a?.type === 'tag' && v >= 0 && v < a.tagOptions.length ? a.tagOptions.length - 1 - v : v; };

/** The copy of a tag in the place of the original, everywhere, and the original gone. Every
 *  string that is one of its ids is replaced: that needs no knowledge of what holds one. The
 *  copy itself is left as it was made: if it still speaks of the original, that is lost now. */
function copyInPlace(M, model, id) {
  const agents = !!model.topologyMode.agents;
  const after = reduce(M, model, { type: agents ? 'DUPLICATE_AGENT_ATTRIBUTE' : 'DUPLICATE_ATTRIBUTE', sourceId: id });
  const copy = listOf(after).at(-1), old = find(model, id), ids = new Map([[id, copy.id]]);
  for (const key of ['states', 'groups']) old.diagram[key].forEach((x, i) => ids.set(x.id, copy.diagram[key][i].id));
  const walk = v => (typeof v === 'string' ? ids.get(v) ?? v : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  const own = d => d.owner?.attributeId === id, key = KEYS[agents][2];
  const rest = walk({ ...after, [key]: after[key].filter(a => a.id !== id && a !== copy), macroDefs: after.macroDefs.filter(d => !own(d) && d.owner?.attributeId !== copy.id) });
  return { copy, model: { ...rest, [key]: [...rest[key], copy], macroDefs: [...rest.macroDefs, ...after.macroDefs.filter(d => d.owner?.attributeId === copy.id)] } };
}

/** A comment and a colour on every diagram of every model, and a view for its colours. */
const NOTE = { text: 'Why it does that', color: '#804020', x: -300, y: -200, w: 180, h: 90 };

/** Without the number the compiler notes on a Divide Agent node. */
const plain = v => JSON.parse(JSON.stringify(v, (k, x) => (k === '_divideIdx' ? undefined : x)));
const written = new Map();
async function suite(M, entries, sections, log) {
  const failed = [], count = {};
  let passed = 0;
  const check = (label, ok, detail = '') => {
    if (ok) { passed++; return; }
    failed.push(label);
    log(`FAIL  ${label}${detail ? ` — ${String(detail).slice(0, 500)}` : ''}`);
  };
  const done = what => { count[what] = (count[what] ?? 0) + 1; };
  /** Hold together, run, and keep for the graphics card. */
  const same = async (section, entry, model, want) => {
    const label = `${section} ${entry.label}`;
    const f = broken(model);
    check(`${label}: holds together`, f.length === 0, f[0]);
    check(`${label}: keeps the comments`, listOf(model).every(a => !a.diagram || eq(a.diagram.comments?.map(c => ({ ...c, id: '' })), [{ ...NOTE, id: '' }])));
    check(`${label}: keeps the colours`, listOf(model).every(a => !a.diagram || eq(a.diagram.states.map(s => s.color).filter(Boolean), ['#336699'])));
    const bad = await play(M, model, want);
    check(`${label}: runs as before`, !bad, bad);
    // Where agents are, what they are bonded to and when they divide is another matter in the app.
    if (WRITE && !/"near"|"bonded"|"divide"/.test(JSON.stringify(entry.spec))) {
      const attrs = want.names.map(id => [id, find(model, id)?.type ?? 'float']);
      written.set(section, [...(written.get(section) ?? []), { label, opts: entry.opts, spec: { cpuOnly: entry.spec.cpuOnly }, model, attrs, start: attrs.map(([id]) => want.start.get(id)), want: attrs.map(([id]) => want.trail[0].get(id)) }]);
    }
    done(section);
  };
  const warned = [], warn = console.warn;
  console.warn = (...x) => warned.push(x.join(' '));
  try {
    for (const entry of entries) {
      const loaded = reduce(M, entry.model, { type: 'LOAD_MODEL', model: structuredClone(entry.model) });
      if (sections.includes('L')) {
        const again = reduce(M, loaded, { type: 'LOAD_MODEL', model: M.parseModelJSON(M.serializeModel(loaded)) });
        check(`L ${entry.label}: loads as it was`, eq(plain(listOf(loaded)), plain(listOf(entry.model))) && eq(plain(loaded.macroDefs), plain(entry.model.macroDefs)) && eq(plain(again), plain(loaded)));
        done('L');
      }
      if (sections.includes('D')) for (const tag of listOf(loaded).filter(a => a.diagram)) {
        const { copy, model } = copyInPlace(M, loaded, tag.id);
        check(`D ${entry.label}, ${tag.id}: the comments have ids of their own`, copy.diagram.comments?.[0].id !== tag.diagram.comments[0].id);
        check(`D ${entry.label}, ${tag.id}: the view of the original is not the copy's`, !copy.diagram.colorsOf && tag.diagram.colorsOf === 'view');
        await same('D', { ...entry, label: `${entry.label}, ${tag.id}` }, model, expected(entry, id => (id === tag.id ? copy.id : id)));
      }
      if (!sections.includes('X') && !sections.includes('P')) continue;
      const macros = asMacros(loaded), files = macros.map(({ def }) => exported(M, loaded, def));
      // A tag that one macro only reads and the other runs comes without its diagram first,
      // and is then no place for the diagram: two tags, as it should be, and no rule that works.
      const bare = files.map(f => new Set((f.references?.agentAttributes ?? []).filter(a => a.type === 'tag' && !a.diagram && find(loaded, a.id).diagram).map(a => a.id)));
      if (files.length > 1 && bare.some((ids, k) => files.some((f, j) => j !== k && f.references?.agentAttributes?.some(a => a.diagram && ids.has(a.id))))) { done('X left out'); continue; }
      const twice = [];
      let model = emptied(loaded);
      macros.forEach(({ root }, k) => { const r = imported(M, model, files[k], root); model = r.model; twice.push(r); });
      const want = expected(entry, named(model, loaded));
      if (sections.includes('X')) {
        await same('X', entry, model, want);
        check(`X ${entry.label}: a second macro makes no second tag`, twice.slice(1).every(r => (r.applied.elements.attributes ?? []).concat(r.applied.elements.agentAttributes ?? []).every(a => !a.name.includes('(imported)'))));
      }
      if (sections.includes('P')) {
        const turned = reversed(M, model), wantTurned = expected(entry, named(model, loaded), inReverse(turned));
        // A rule that reckons with positions as numbers gives something else now; so would the import.
        if (await play(M, turned, wantTurned)) { done('P left out'); continue; }
        const [nodesKey, edgesKey] = KEYS[!!model.topologyMode.agents];
        let next = { ...turned, [nodesKey]: [], [edgesKey]: [] };
        macros.forEach(({ root }, k) => {
          const r = imported(M, next, files[k], root);
          next = r.model;
          check(`P ${entry.label}: takes what is there`, Object.values(r.applied.elements).every(l => !l?.length), JSON.stringify(Object.entries(r.applied.elements).map(([s, l]) => [s, l.map(x => x.name)])));
        });
        await same('P', entry, next, wantTurned);
      }
    }
    if (sections.includes('L')) check('L nothing was repaired in a sound model', !warned.some(w => w.includes('repaired')), warned.find(w => w.includes('repaired')));
    if (sections.includes('I')) { byHand(M, check); wholeModel(M, check); }
    if (sections.includes('R')) damage(M, entries, check, done);
  } finally { console.warn = warn; }
  return { failed, passed, count };
}

// ===========================================================================
// I. By hand
// ===========================================================================
const node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
const attribute = (id, type, extra = {}) => ({ id, name: id, type, description: '', isModelAttribute: false, defaultValue: '0', ...extra });
const macro = (id, nodes) => ({ id, name: id, nodes, edges: [], exposedInputs: [], exposedOutputs: [] });

/** `type` (Stem, Nerve, Blood; the group Body around the last two) asks a formula about
 *  `age` in `hood` and about the machine `life`; its `enter` rule writes `iron`. `iron`
 *  belongs to Body. The macro runs `type`. */
function small(M, agents) {
  const list = [
    attribute('type', 'tag', { tagOptions: ['Stem', 'Nerve', 'Blood'] }), attribute('life', 'tag', { tagOptions: ['Young', 'Old'] }), attribute('age', 'integer'),
    attribute('iron', 'float'), attribute('spare', 'float'),
  ];
  let m = {
    schemaVersion: 2, properties: { name: 'small', gridWidth: 4, gridHeight: 4, topology: '2d-grid', boundaryTreatment: 'torus', updateMode: 'synchronous', tags: [] },
    topologyMode: { gridCells: !agents, agents }, attributes: agents ? [] : list, agentAttributes: agents ? list : [], bondAttributes: [],
    neighborhoods: [{ id: 'hood', name: 'hood', description: '', coords: [[0, 1], [1, 0]], margin: 1, tags: {} }],
    mappings: [], agentMappings: [], indicators: [], variables: [], agentVariables: [],
    graphNodes: [], graphEdges: [], agentGraphNodes: [], agentGraphEdges: [], overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
  m = M.addDiagram(M.addDiagram(m, 'type'), 'life');
  const [stem, nerve, blood] = find(m, 'type').diagram.states.map(s => s.id), old = find(m, 'life').diagram.states[1].id;
  m = M.renameElement(M.addGroup(m, 'type', { x: 300, y: 0 }, undefined, 'body'), 'type', 'body', 'Body');
  m = M.moveElements(m, 'type', { [nerve]: { x: 330, y: 40 }, [blood]: { x: 330, y: 100 } }, { [nerve]: 'body', [blood]: 'body' });
  m = M.addArrow(M.addArrow(m, 'type', stem, nerve, 'a1', 'x1'), 'life', find(m, 'life').diagram.states[0].id, old, 'l1', 'y1');
  m = M.setCheck(m, 'life', 'l1', { kind: 'always' });
  m = M.setCheck(m, 'type', 'a1', { kind: 'formula', expression: 'n > 1 AND old AND here', inputs: [
    { name: 'n', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: 'age', test: { op: '>', value: '3' } },
    { name: 'old', kind: 'state', attributeId: 'life', stateId: old }, { name: 'here', kind: 'attribute', attributeId: 'type', test: { op: '==', value: '2' } }] });
  m = M.setBelongs(M.setOwner(m, 'iron', 'type'), 'iron', 'body', true);
  m = M.addGraph(m, { attributeId: 'type', role: 'enter', elementId: blood }, 'enter');
  m = { ...m, macroDefs: [...m.macroDefs.map(d => (d.id === 'enter' ? { ...d, nodes: [...d.nodes, node('w', 'setAttribute', { attributeId: 'iron' }), node('mm', 'macro', { macroDefId: 'deep' })] } : d)),
    macro('deep', [node('d', 'isInState', { attributeId: 'type', stateId: 'body' })]), macro('M', [node('r', 'runStateMachine', { attributeId: 'type' })])] };
  return { m, blood };
}

function byHand(M, check) {
  const config = (defs, type) => defs.flatMap(d => d.nodes).filter(n => n.data.nodeType === type).map(n => n.data.config);
  const names = l => (l ?? []).map(a => a.name).sort().join();
  for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells', space = agents ? 'agentAttributes' : 'attributes';
    const { m, blood } = small(M, agents), file = exported(M, m, m.macroDefs.find(d => d.id === 'M'));
    const ownedIn = f => (f.macroDefs ?? []).filter(d => d.owner);
    {
      // The other layer on and off again, 3D and back: the machines are not touched, and run.
      const [nodesKey, edgesKey] = KEYS[agents], event = agents ? 'behaviourStep' : 'step', layer = agents ? 'agents' : 'gridCells', other = agents ? 'gridCells' : 'agents';
      // Agents have no neighbouring cells to count: their arrow is always free.
      const wired = { ...(agents ? M.setCheck(m, 'type', 'a1', { kind: 'always' }) : m), [nodesKey]: [node('e', event), node('r', 'runStateMachine', { attributeId: 'type' })], [edgesKey]: [{ id: 'er', source: 'e', target: 'r', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }] };
      const turn = (model, ...changes) => reduce(M, model, ...changes.map(c => ({ type: 'UPDATE_TOPOLOGY_MODE', changes: c })));
      const works = model => { const r = agents ? M.compileAgentGraph(model[nodesKey], model[edgesKey], model, 0) : M.compileGraph(model[nodesKey], model[edgesKey], model); return !r.error && broken(model).length === 0; };
      const kept = model => [...KEYS.false, ...KEYS.true, 'macroDefs'].every(k => eq(model[k], wired[k]));
      const both = turn(wired, { [other]: true }), without = turn(both, { [layer]: false }), back = turn(without, { [layer]: true }, { [other]: false });
      check(`I a layer switched off and on keeps the machines, ${on}`, works(wired) && works(both) && [both, without, back].every(kept));
      const to = dimension => ({ type: 'UPDATE_PROPERTIES', changes: { dimension, gridDepth: dimension === '3d' ? 3 : 1 } });
      const deep = reduce(M, wired, to('3d')), flat = reduce(M, deep, to('2d'));
      check(`I 3D and back keeps the machines, ${on}`, works(deep) && works(flat) && kept(deep) && kept(flat) && eq(flat.neighborhoods.map(h => h.coords), wired.neighborhoods.map(h => h.coords)));
    }
    check(`I the file has the tag and what its diagram uses, ${on}`, names(file.references[space]) === 'age,iron,life,type' && names(file.references.neighborhoods) === 'hood', JSON.stringify(Object.entries(file.references).map(([k, l]) => [k, names(l)])));
    check(`I … its graphs, and the macro in one, ${on}`, ownedIn(file).length === 1 && file.macroDefs.some(d => d.name === 'deep') && file.macroDefs.length === 2);
    {
      // A tag that is only read goes without its diagram.
      const reader = exported(M, m, macro('R', [node('g', 'getCellAttribute', { attributeId: 'type' })]));
      check(`I a macro that only reads the tag takes no diagram, ${on}`, names(reader.references[space]) === 'type' && !reader.references[space][0].diagram && !reader.macroDefs, JSON.stringify(reader.references));
      const child = exported(M, m, macro('R', [node('g', 'getCellAttribute', { attributeId: 'iron' })])).references[space].find(a => a.name === 'iron');
      check(`I … and what belongs to a group belongs to its states, ${on}`, !child.parentGroups?.length && eq(child.parentValues, ['1', '2']), JSON.stringify(child));
    }
    const nothing = emptied(m);
    {
      const { plan, applied, model } = imported(M, nothing, file);
      check(`I into an empty model: all new, ${on}`, plan.rows.length === 5 && plan.rows.every(r => r.action === 'new') && broken(model).length === 0, broken(model)[0] ?? plan.rows.map(r => r.action));
      const type = find(model, config(applied.defs, 'runStateMachine')[0].attributeId), life = listOf(model).find(a => a.name === 'life'), iron = listOf(model).find(a => a.name === 'iron');
      const [n, old, here] = type.diagram.arrows[0].check.inputs;
      check(`I … every name in the formula leads to what was imported, ${on}`, n.neighborhoodId === model.neighborhoods[0].id && n.attributeId === listOf(model).find(a => a.name === 'age').id && old.attributeId === life.id && old.stateId === life.diagram.states[1].id && here.attributeId === type.id && here.test.value === '2');
      check(`I … and in the rules, ${on}`, config(applied.defs, 'setAttribute')[0].attributeId === iron.id && iron.parentAttributeId === type.id && eq(iron.parentGroups, [type.diagram.groups[0].id]) && config(applied.defs, 'isInState')[0].stateId === type.diagram.groups[0].id);
      const once = M.planImport(file, model);
      check(`I a second time: what is there is proposed, ${on}`, once.rows.filter(r => r.directCount > 0).every(r => r.action === 'remap'), JSON.stringify(once.rows.map(r => [r.name, r.action])));
      const again = imported(M, model, file, undefined, r => ({ ...r, action: 'new' })), all = listOf(again.model).map(a => a.name);
      check(`I … or all of it once more, under other names, ${on}`, broken(again.model).length === 0 && new Set(all).size === all.length && all.length === 2 * listOf(model).length, broken(again.model)[0] ?? all);
    }
    {
      const here = imported(M, m, file);
      check(`I into the model it came from: nothing to ask, nothing twice, ${on}`, here.plan.rows.length === 0 && here.applied.defs.length === 1 && broken(here.model).length === 0 && names(listOf(here.model)) === names(listOf(m)), here.applied.defs.map(d => d.name));
      const edited = M.deleteElements(m, 'type', [blood]);
      const r = imported(M, edited, exported(M, m, macro('S', [node('s', 'isInState', { attributeId: 'type', stateId: blood })])));
      check(`I a state that has been deleted here since is said and named by nothing, ${on}`, config(r.applied.defs, 'isInState')[0].stateId === '' && r.applied.notices.some(x => x.includes('“Blood”')), JSON.stringify(r.applied.notices));
    }
    {
      // Another tag of the same name, with other states, no group, and in another order.
      let other = { ...nothing, [space]: [attribute('t2', 'tag', { name: 'type', tagOptions: ['Blood', 'Stem', 'Bone'] })] };
      check(`I a tag without a diagram is no place for one, ${on}`, M.planImport(file, other).rows.find(r => r.name === 'type').candidates.length === 0);
      other = M.addDiagram(other, 't2');
      const plan = M.planImport(file, other), row = plan.rows.find(r => r.name === 'type');
      check(`I a diagram that lacks states is offered, not chosen, ${on}`, row.action === 'new' && row.candidates.length === 1);
      const asks = exported(M, m, macro('S', [node('s', 'isInState', { attributeId: 'type', stateId: blood }), node('g', 'isInState', { attributeId: 'type', stateId: 'body' }), node('c', 'getConstant', { constType: 'tag', tagAttributeId: 'type', constValue: '2' }), node('i', 'setAttribute', { attributeId: 'iron' })]));
      const r = imported(M, other, asks, undefined, x => (x.name === 'type' ? { ...x, action: 'remap', remapTargetId: 't2' } : x)), d = find(other, 't2').diagram;
      const [state, group] = config(r.applied.defs, 'isInState'), iron = listOf(r.model).find(a => a.name === 'iron');
      check(`I onto it all the same: states by name, a group that is not there by none, ${on}`, state.attributeId === 't2' && state.stateId === d.states[0].id && group.stateId === '' && config(r.applied.defs, 'getConstant')[0].constValue === '0', JSON.stringify([state, group]));
      check(`I … what belongs to that group belongs to its states, ${on}`, iron.parentAttributeId === 't2' && !iron.parentGroups?.length && iron.parentValues.includes('0'), JSON.stringify(iron));
      check(`I … the graphs of the file stay out, and what only they need, ${on}`, !r.applied.defs.some(x => x.owner) && !listOf(r.model).some(a => a.name === 'age' || a.name === 'life') && broken(r.model).length === 0, broken(r.model)[0] ?? names(listOf(r.model)));
      check(`I … and the dialog says so, ${on}`, r.applied.notices.some(x => x.includes('already in this model')) && r.applied.notices.some(x => x.includes('“Body”')), JSON.stringify(r.applied.notices));
      check(`I a diagram that is here is never changed, ${on}`, find(r.model, 't2') === find(other, 't2'));
    }
    {
      // The same id for something else: models written by a script.
      const taken = { ...nothing, [space]: [attribute('type', 'integer', { name: 'speed' }), attribute('life', 'tag', { name: 'lamp', tagOptions: ['on', 'off'] })] };
      const plan = M.planImport(file, taken);
      check(`I an id that means something else here is asked about, ${on}`, plan.rows.some(r => r.name === 'type') && plan.rows.some(r => r.name === 'life'));
      const r = imported(M, taken, file, undefined, x => ({ ...x, action: 'discard' }));
      check(`I … and discarded, it names nothing, ${on}`, !find(taken, config(r.applied.defs, 'runStateMachine')[0].attributeId), JSON.stringify(config(r.applied.defs, 'runStateMachine')));
    }
    {
      const without = M.collectMacroExport(m.macroDefs.find(d => d.id === 'M'), m);
      check(`I the tag unchecked: its graphs stay behind, ${on}`, M.defsWithDiagramsOf(without.defs, () => false).length === 1);
      const plain = M.parseMacroFile(JSON.stringify(M.buildMacroFile(macro('old', [node('o', 'setAttribute', { attributeId: 'gone' })]))));
      check(`I an old macro comes in as ever, ${on}`, imported(M, m, plain).applied.defs[0].nodes[0].data.config.attributeId === 'gone');
      const strange = JSON.parse(JSON.stringify(file));
      Object.assign(strange.macroDef, { owner: 7 });
      strange.macroDefs[0].owner = { attributeId: 'nobody', role: 'enter', elementId: 'x' };
      strange.references[space].find(a => a.name === 'type').diagram.states.pop();
      const r = imported(M, nothing, M.parseMacroFile(JSON.stringify(strange)));
      check(`I a damaged macro file holds together all the same, ${on}`, broken(r.model).length === 0 && !r.applied.defs[0].owner, broken(r.model)[0]);
    }
  }
}

/** A machine of the whole model, whose formula asks for the generation and for how many cells
 *  have one value: saved, duplicated, carried by a macro. */
function wholeModel(M, check) {
  const { m: cells } = small(M, false);
  let m = M.addDiagram({ ...cells, attributes: [...cells.attributes, attribute('season', 'tag', { tagOptions: ['wet', 'dry'], isModelAttribute: true })],
    indicators: [{ id: 'many', name: 'many', dataType: 'integer', defaultValue: '0', kind: 'linked', linkedAttributeId: 'type', linkedAggregation: 'frequency', accumulationMode: 'per-generation', watched: false }] }, 'season');
  const [wet, dry] = find(m, 'season').diagram.states.map(s => s.id);
  m = M.setCheck(M.addArrow(m, 'season', wet, dry, 'go', 'out'), 'season', 'go', { kind: 'formula', expression: 'late > 5 AND bloody > 2 AND here', inputs: [
    { name: 'late', kind: 'generation' }, { name: 'bloody', kind: 'indicator', indicatorId: 'many', category: 'Blood' }, { name: 'here', kind: 'state', attributeId: 'season', stateId: wet }] });
  m = M.addGraph(m, { attributeId: 'season', role: 'enter', elementId: dry }, 'dries');
  m = { ...m, macroDefs: [...m.macroDefs.map(d => (d.id === 'dries' ? { ...d, nodes: [...d.nodes, node('w', 'setAttribute', { attributeId: 'season' })] } : d)), macro('Y', [node('y', 'runStateMachine', { attributeId: 'season' })])] };
  const inputsOf = (model, id) => find(model, id).diagram.arrows[0].check.inputs;
  const loaded = reduce(M, m, { type: 'LOAD_MODEL', model: M.parseModelJSON(M.serializeModel(m)) });
  check('I a machine of the model is loaded as it was saved', eq(find(loaded, 'season'), find(m, 'season')) && broken(loaded).length === 0, JSON.stringify(inputsOf(loaded, 'season')));
  const twice = reduce(M, loaded, { type: 'DUPLICATE_ATTRIBUTE', sourceId: 'season' }), copy = listOf(twice).at(-1), [late, bloody, here] = inputsOf(twice, copy.id);
  check('I … its copy is the model\'s too, and asks for its own state', copy.isModelAttribute && broken(twice).length === 0 && late.kind === 'generation' && bloody.category === 'Blood' && here.attributeId === copy.id && here.stateId === copy.diagram.states[0].id, JSON.stringify([late, bloody, here]));
  const file = exported(M, loaded, loaded.macroDefs.find(d => d.id === 'Y')), r = imported(M, emptied(m), file), season = listOf(r.model).find(a => a.name === 'season');
  const asks = season?.diagram && inputsOf(r.model, season.id);
  check('I … a macro takes it along, with the indicator and what that counts', season?.isModelAttribute && broken(r.model).length === 0 && asks[0].kind === 'generation' && asks[1].category === 'Blood'
    && r.model.indicators.find(i => i.id === asks[1].indicatorId)?.linkedAttributeId === listOf(r.model).find(a => a.name === 'type')?.id, JSON.stringify(asks));
  const ofCells = { ...emptied(m), attributes: [{ ...find(m, 'season'), id: 'other', isModelAttribute: false }] };
  check('I … and it is never put on a tag of the cells', M.planImport(file, ofCells).rows.find(x => x.name === 'season').candidates.length === 0);
}

// ===========================================================================
// R. Damaged files
// ===========================================================================
function damage(M, entries, check, done) {
  let seed = 5;
  const next = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const one = l => l[next(l.length)];
  const NONSENSE = [null, 7, 'nobody', '', [], {}, true, undefined, NaN];
  const withDiagram = entries.filter(e => listOf(e.model).some(a => a.diagram));
  let worst = '', threw = '', changed = '', noticed = 0;
  {
    const m = structuredClone(withDiagram[0].model), tag = m => listOf(m).find(a => a.diagram).diagram;
    Object.assign(tag(m).states[0], { color: 'url(x)' });
    Object.assign(tag(m), { colorsOf: { id: 'view' } });
    const fixed = tag(M.repairDiagrams(m).model);
    check('R a colour that is none goes', !('color' in fixed.states[0]) && !('colorsOf' in fixed));
  }
  for (let k = 0; k < 1500; k++) {
    const entry = one(withDiagram), m = structuredClone(entry.model), said = [];
    const tags = listOf(m).filter(a => a.diagram), graphs = m.macroDefs.filter(d => d.owner);
    /** Any value inside, at any depth. */
    const inside = root => { let at = root && typeof root === 'object' ? root : {}; for (;;) { const keys = Object.keys(at), key = one(keys); if (keys.length === 0) return undefined; const v = at[key]; if (v && typeof v === 'object' && Object.keys(v).length > 0 && next(4)) at = v; else return [at, key]; } };
    for (let hits = 1 + next(3); hits > 0; hits--) {
      const tag = one(tags), hit = [
        () => { const at = inside(tag.diagram); if (at) at[0][at[1]] = one(NONSENSE); },
        () => { const at = inside(tag.diagram); if (at) { if (Array.isArray(at[0])) at[0].splice(at[1], 1); else delete at[0][at[1]]; } },
        () => { tag.tagOptions = one([(tag.tagOptions ?? []).slice(1), [...tag.tagOptions ?? [], 'more'], [], undefined]); },
        () => { tag.type = one(['integer', 'bool']); },
        () => { tag.diagram = one(NONSENSE); },
        () => { const g = tag.diagram?.groups; if (g?.length) { for (const x of g) x.parentId = one(g).id; } },
        () => { const s = tag.diagram?.states; if (s?.length) one(s).id = one(s).id; },
        () => { if (graphs.length) one(graphs).owner = one([null, 7, {}, { attributeId: tag.id, elementId: 'nobody', role: 'enter' }, structuredClone(one(graphs).owner)]); },
        () => { const a = one(listOf(m)); a.parentAttributeId = tag.id; a.parentGroups = one([['nobody'], 7, null, 'x']); },
      ][next(9)];
      try { hit(); } catch { /* an earlier hit left nothing here to damage */ }
    }
    const text = JSON.stringify(m), warn = console.warn;
    console.warn = (...x) => said.push(x.join(' '));
    try {
      const loaded = reduce(M, entry.model, { type: 'LOAD_MODEL', model: M.parseModelJSON(text) });
      if (said.length) noticed++;
      // What the user can see and repair in the editor is reported there, not here.
      const f = broken(loaded).filter(x => !/check graphs for a|asks for a state that is gone|belongs to nothing$|belongs to a state that is gone|no start|a name twice|several exits without a graph/.test(x) || /^the graph/.test(x));
      if (f.length) worst ||= `${entry.label}, round ${k}: ${f[0]}`;
      if (!eq(M.repairDiagrams(loaded).found, [])) changed ||= `${entry.label}, round ${k}: ${M.repairDiagrams(loaded).found[0]}`;
      const [n, e] = KEYS[!!m.topologyMode.agents];
      if (m.topologyMode.agents) { M.compileAgentGraph(loaded[n], loaded[e], loaded, 0); M.compileAgentGraphWasmForModel(loaded); } else { M.compileGraph(loaded[n], loaded[e], loaded); M.compileGraphWasm(loaded[n], loaded[e], loaded, M.computeLayoutFromModel(loaded), M.buildViewerIds(loaded)); }
    } catch (x) { threw ||= `${entry.label}, round ${k}: ${x.stack?.split('\n').slice(0, 4).join(' ')}`; } finally { console.warn = warn; }
    done('R');
  }
  check('R what loads holds together', !worst, worst);
  check('R nothing throws, in loading or in compiling', !threw, threw);
  check('R one repair is enough', !changed, changed);
  check('R the damage was noticed', noticed > 500, noticed);
}

// ===========================================================================
// Z. Negative controls
// ===========================================================================
const COPY = 'src/model/machineCopy.ts', PLAN = 'src/model/macroImportPlan.ts', REFS = 'src/model/macroReferences.ts', FIX = 'src/model/repairDiagrams.ts', STORE = 'src/model/ModelContext.tsx';
const breaks = (what, hits, file, from, to) => ({ what, hits, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('the rules of a copy stay about the original', 'D', COPY, "KEY_SPACE[k] === 'attribute'", 'false'),
  breaks('the arrows of a copy lead into the original', 'D', COPY, 'to: its(x.to)', 'to: x.to'),
  breaks('the copy starts groups in the original', 'D', COPY, '{ initialStateId: its(g.initialStateId) }', '{ initialStateId: g.initialStateId }'),
  breaks('the exits of a check keep their names', 'D', COPY, '{ ...e, targetHandle: handle(e.targetHandle) }', 'e'),
  breaks('a formula asks the original', 'D', COPY, 'stateId: to.element(x.attributeId, x.stateId)', 'stateId: x.stateId'),
  breaks('the graphs of a diagram stay behind', 'X', REFS, 'if (d.owner?.attributeId === tag.id) defs.add(d);', ';'),
  breaks('a machine that only a formula asks stays behind', 'I', REFS, "if (x.kind === 'state') name(x.attributeId);", ';'),
  breaks('what a formula names stays behind', 'I', REFS, "if ('neighborhoodId' in x) out.push(", 'if (false) out.push('),
  breaks('what the graphs of a diagram name stays behind', 'I', REFS, 'if ((resolved.element as Attribute).diagram) links.push(...graphLinks(id));', ''),
  breaks('Is In State keeps the id of the file', 'X', PLAN, 'if (state !== cfg.stateId) { next.stateId = state; changed = true; }', ''),
  breaks('groups an attribute belongs to keep the id of the file', 'X', PLAN, "a.parentGroups = a.parentGroups.map(g => to.element(a.parentAttributeId ?? '', g));", ';'),
  breaks('positions stay as in the file', 'P', PLAN, 'withOptionsOf({ ...plan.source, macroDefs: plan.defs }, tags)', '{ ...plan.source, macroDefs: plan.defs }'),
  breaks('an imported diagram comes in with the old ids', 'I', PLAN, 'if (diagram) places.set(row.id, freshElementIds(diagram));', ''),
  breaks('any tag of the name will do', 'I', PLAN, '&& (!x.diagram || !!y.diagram)', ''),
  breaks('a taken id is taken for the same thing', 'I', PLAN, 'if (space !== itsSpace || !compatible(space, el, its)) return false;', 'return true;'),
  breaks('what nobody needs is imported', 'I', PLAN, 'if (!needed.has(row.id)) continue;', ''),
  breaks('a file is taken as it is', 'R', STORE, 'repairDiagrams(m);', '({ model: m, found: [] });'),
  breaks('a copy loses its comments', 'D', COPY, '...(d.comments ? {', '...(false ? {'),
  breaks('a comment of a copy keeps its id', 'D', COPY, "[x.id, newId('comment')]", '[x.id, x.id]'),
  breaks('loading loses the comments', 'L', FIX, 'if (Array.isArray(raw.comments)) d.comments =', 'const lost ='),
  breaks('loading loses the colours', 'L', FIX, '...colorIn(color),\n  }));', '}));'),
  breaks('loading loses the view of the colours', 'L', FIX, 'if (text(raw.colorsOf)) d.colorsOf', 'const lost'),
  breaks('any text is a colour', 'R', FIX, '/^#[0-9a-f]{6}$/i.test(text(x))', 'text(x)'),
  breaks('groups in a ring stay in a ring', 'R', FIX, 'if (g.parentId && groupPath(d, g.parentId).includes(g)) delete g.parentId;', ''),
  breaks('a state too few stays a state too few', 'R', FIX, 'while (states.length < count)', 'while (false)'),
  breaks('loading drops the generation from a formula', 'I', FIX, "case 'generation': return [{ name, kind: x.kind }];", ''),
  breaks('loading forgets which value is counted', 'I', FIX, '{ category: text(x.category) }', '{}'),
  breaks('two graphs for the same place', 'R', FIX, '|| places.has(place)', ''),
];

/** The models and what they must do: made by the other harness, or taken from `--models`. */
async function entriesFrom() {
  const from = arg('models') ?? join(dir, 'models');
  if (!arg('models')) {
    mkdirSync(from);
    const make = part => new Promise((done, fail) => {
      const child = spawn(process.execPath, [join(ROOT, 'scripts/verify-state-machines.mjs'), `--part=${part}`, '--write', from], { cwd: ROOT, stdio: 'inherit' });
      child.on('close', code => (code === 0 ? done() : fail(new Error(`the models of part ${part} were not made`))));
    });
    const half = Math.ceil(RANDOM / 2);
    await make('A');
    await Promise.all([make(`B:0:${half}`), make(`B:${half}:${RANDOM}`)]);
  }
  return readdirSync(from).filter(f => /^state-machines-(A|B-)/.test(f)).flatMap(f => JSON.parse(readFileSync(join(from, f), 'utf8')))
    // A comparison with a number that is written as an object cannot be kept in JSON.
    .map(e => {
      for (const a of listOf(e.model)) if (a.diagram) Object.assign(a.diagram, { comments: [{ id: `note_${a.id}`, ...NOTE }], colorsOf: 'view', states: a.diagram.states.map((s, i) => (i ? s : { ...s, color: '#336699' })) });
      return { ...e, trail: e.trail.slice(0, 12) };
    });
}

const all = await entriesFrom();
const entries = arg('only') ? all.filter(e => e.label.includes(arg('only'))) : all;
const result = await suite(await load(), entries, (arg('sections') ?? 'LDXPIR').split(''), console.log);
if (WRITE) { mkdirSync(WRITE, { recursive: true }); for (const [section, list] of written) writeFileSync(join(WRITE, `machine-operations-${section}.json`), JSON.stringify(list)); }
let bad = 0;
const flat = all.filter(e => !e.opts.d3), few = [...flat.filter(e => e.label.startsWith('A')).filter((_, i) => i % 3 === 0), ...flat.filter(e => e.label.startsWith('B')).slice(0, 24)];
if (result.failed.length === 0 && !WRITE && (!arg('sections') || arg('sections') === 'Z')) for (const c of CONTROLS) {
  let M, r;
  try { M = await load(c.edits); } catch (e) { bad++; console.log(`FAIL  control: ${c.what} ⇒ ${e.message}`); continue; }
  try { r = await suite(M, few, [c.hits], () => {}); } catch (e) { r = { failed: [`${c.hits} threw: ${e.message}`] }; }
  const hit = r.failed.filter(l => l.startsWith(c.hits)).length;
  if (hit === 0) { bad++; console.log(`FAIL  control: ${c.what} ⇒ nothing noticed it`); } else console.log(`  ok  control: ${c.what} ⇒ ${hit} checks FAIL: ${r.failed[0].slice(0, 90)}`);
}
rmSync(dir, { recursive: true, force: true });
const ok = result.failed.length === 0 && bad === 0;
console.log(`${all.length} models; ${Object.entries(result.count).map(([k, n]) => `${k}: ${n}`).join(', ')}`);
console.log(ok ? `MACHINE OPERATIONS ✓ — ${result.passed} checks, ${CONTROLS.length} controls` : `${result.failed.length} CHECKS FAILED, ${bad} CONTROLS FAILED`);
process.exit(ok ? 0 : 1);
