// A WHOLE MODEL IN NODE: compiled as the app does it, and run by the REAL simulation worker, on JS, WASM
// or WebGPU (with a card in memory, gpu-on-cpu.mjs). For verify-agent-limit.mjs and test-archetypes.mjs.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installGpu } from './gpu-on-cpu.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VPL = './src/modeler/vpl/compiler/';
const ENTRY = `import './src/simulator/engine/sim.worker.ts';
export { compileGraph, compileAgentGraph } from '${VPL}compile.ts';
export { compileGraphWasm } from '${VPL}wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from '${VPL}wasm/layout.ts';
export { compileGraphWebGPU } from '${VPL}webgpu/compile.ts';
export { compileAgentGraphWasmForModel, buildAgentLayoutExtras } from '${VPL}agentWasm/compile.ts';
export { compileAgentGraphWebGPUForModel } from '${VPL}agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from '${VPL}agentWebgpu/forcePass.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { agentUsesDivisionSibling, agentUsesDivisionRequests } from '${VPL}divisionUse.ts';
export { resolveAgentFieldGates } from './src/model/agentFieldGating.ts';
export { engineIndicators, ruleUse, agentGraphUsesField } from '${VPL}graphScans.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';
export { searchReach } from './src/model/searchRadii.ts';
`;
const dir = mkdtempSync(join(tmpdir(), 'gca-run-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let bundles = 0;

/** The app's code, with these places `{ file, from, to }` changed in memory; `more`: other exports. Each has a worker of its own. */
export async function load(edits = [], more = '') {
  installGpu();
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY + more, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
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

const pause = ms => new Promise(done => setTimeout(done, ms));
/** What the app compiles and sends for `model`, with cells and agents on this engine. */
function compiled(M, model, engine) {
  const p = model.properties, { gridCells, agents } = model.topologyMode;
  const js = M.compileGraph(model.graphNodes, model.graphEdges, model);
  const wasm = gridCells && engine === 'wasm' && M.compileGraphWasm(model.graphNodes, model.graphEdges, model, M.computeLayoutFromModel(model), M.buildViewerIds(model));
  const card = gridCells && engine === 'webgpu' && M.compileGraphWebGPU(model.graphNodes, model.graphEdges, model);
  const a = agents && M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, js.stopMessages.length);
  const aWasm = agents && engine === 'wasm' && M.compileAgentGraphWasmForModel(model), aCard = agents && engine === 'webgpu' && M.compileAgentGraphWebGPUForModel(model);
  const wrong = (gridCells && js.error) || [wasm, card, a, aWasm, aCard].map(x => x && x.error).find(Boolean);
  if (wrong) throw new Error(wrong);
  const seen = mappings => mappings?.find(m => m.isAttributeToColor)?.id ?? '';
  return {
    type: 'init', width: p.gridWidth, height: p.gridHeight, depth: p.dimension === '3d' ? p.gridDepth : 1, boundaryTreatment: p.boundaryTreatment, updateMode: p.updateMode, asyncScheme: p.asyncScheme,
    attributes: model.attributes, agentAttributes: model.agentAttributes ?? [], bondAttributes: model.bondAttributes ?? [], neighborhoods: model.neighborhoods, agents, gridCells, centerBased: model.centerBased,
    stepCode: js.stepCode, initCode: js.initCode, gridInitCode: js.gridInitCode, gridPeriodicCodes: js.gridPeriodicCodes, inputColorCodes: js.inputColorCodes, outputMappingCodes: js.outputMappingCodes, stopMessages: [...js.stopMessages, ...((a && a.stopMessages) || [])],
    activeViewer: seen(model.mappings), interactionTables: [], indicators: M.engineIndicators(model), ruleUse: M.ruleUse(model), viewerIds: M.buildViewerIds(model), hasGlyphs: false,
    useWasm: !!wasm, wasmStepBytes: wasm.bytes, wasmMinPages: wasm.minMemoryPages, wasmExports: wasm.exports,
    useWebGPU: !!card, webgpuStopCheckInterval: 1, ...(card && { webgpuShaderCode: card.shaderCode, webgpuEntryPoints: card.entryPoints, webgpuLayout: card.layout }),
    ...(agents && {
      agentTarget: engine, agentSearchReach: M.searchReach(model), agentBehaviourCode: a.behaviourCode, agentInitCode: a.initCode, agentPeriodicCodes: a.periodicCodes, agentDivisionCode: a.divisionCode,
      agentOutputMappingCodes: a.outputMappingCodes ?? [], agentInputMappingCodes: a.inputMappingCodes ?? [], agentColorViewer: seen(model.agentMappings),
      agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: a.dividePartitions, agentUsesDivisionSibling: M.agentUsesDivisionSibling(model), agentUsesDivisionRequests: M.agentUsesDivisionRequests(model),
      agentUsesField: M.agentGraphUsesField(model), agentUsesDensity: false, agentResidencyClean: !!aCard && !aCard.usesStructural && !aCard.usesRadiusWrite,
    }),
    ...(aWasm && {
      agentWasmBytes: aWasm.bytes, agentWasmViewerGuardIds: aWasm.viewerGuardIds, agentLayoutExtras: { ...M.buildAgentLayoutExtras(model), scratchBytes: aWasm.layout.scratchBytes, syncAttrs: model.centerBased.agentUpdateMode === 'sync' },
      agentWasmLayoutSig: { maxHashBins: aWasm.layout.maxHashBins, totalBytes: aWasm.layout.totalBytes, scratchBytes: aWasm.layout.scratchBytes },
    }),
    ...(aCard && {
      agentWebgpuBehaviourShader: aCard.shaderCode, agentWebgpuForceShader: M.emitAgentForcePassWGSL(aCard.layout, aCard.usesForceScatter), agentWebgpuMaxAgents: aCard.layout.maxAgents, agentWebgpuMaxHashBins: aCard.layout.maxHashBins,
      agentWebgpuLayout: aCard.layout, agentWebgpuUsesI32Write: aCard.usesI32Write, agentWebgpuUsage: aCard, agentWebgpuOmShaders: aCard.omShaders ?? [],
    }),
  };
}

const VALUES = { integer: Int32Array, tag: Int32Array, float: Float64Array, bool: Uint8Array };
let requests = 0;
/** `model` right after New, on `engine`. `reset(seed)`, `step(n)`, `state()`; `notes()`: the messages, and forgets them. */
export async function start(M, model, engine, seed = 7) {
  const { said, worker } = M;
  model = M.migrateForHarness(structuredClone(model));
  const { gridCells, agents } = model.topologyMode;
  const tell = data => worker.onmessage({ data }), last = (type, reqId) => said.findLast(m => m.type === type && (reqId === undefined || m.reqId === reqId));
  const until = async (is, what) => { for (let t = 0; !is(); t++) { if (t > 20000) throw new Error(`${what}: ${said.map(m => m.message ?? m.type).slice(-4)}`); await pause(2); } };
  const ready = async () => {
    await until(() => {
      tell({ type: 'getDiagnostics' });
      const { engine: on } = last('diagnostics');
      return (!gridCells || on.grid === engine || (engine === 'wasm' && last('useWasmStatus'))) && (!agents || (on.agentEngineActive ?? on.agents) === engine) && (!gridCells || engine !== 'webgpu' || last('useWebGPUStatus'));
    }, `not on ${engine}`);
    if (gridCells && engine === 'wasm') await until(() => last('useWasmStatus')?.ready || void tell({ type: 'setUseWasm', enabled: true }), 'no WASM');
  };
  const ask = async message => {
    const reqId = ++requests;
    tell({ ...message, reqId, activeViewer: view });
    await until(() => last('stepped', reqId), `no answer to "${message.type}"`);
    const bad = said.find(m => m.type === 'error');
    if (bad) throw new Error(bad.message);
    said.splice(0, Infinity, ...said.filter(m => !['stepped', 'state', 'colors', 'diagnostics'].includes(m.type)));
  };
  await pause(20); // what the model before had on its way
  tell({ type: 'clearTrace' }); // the app gives each model a worker of its own; here a trace of the one before would go on
  said.length = 0;
  const init = compiled(M, model, engine), view = init.activeViewer;
  tell({ type: 'setRngSeed', seed });
  tell(init);
  await ready();
  return {
    model, tell,
    reset: async (again = seed) => { tell({ type: 'setRngSeed', seed: again }); await ask({ type: 'reset' }); await ready(); },
    step: count => ask({ type: 'step', count }),
    /** The agents or, without them, the cells: lists of numbers by name. */
    state: async () => {
      tell({ type: 'getState' });
      await until(() => last('state'), 'no state');
      const s = last('state'), a = s.agents, out = { generation: s.generation };
      said.splice(0, Infinity, ...said.filter(m => m.type !== 'state'));
      if (!agents) return { ...out, ...Object.fromEntries(Object.entries(s.attributes).map(([id, v]) => [id, new VALUES[v.type](v.buffer)])) };
      const n = a.highWater, floats = b => new Float64Array(b).slice(0, n);
      return { ...out, alive: new Uint8Array(a.alive).slice(0, n), x: floats(a.x), y: floats(a.y), vx: floats(a.vx), vy: floats(a.vy), radius: floats(a.radius), bondCount: new Int32Array(a.bondCount).slice(0, n), bondPartner: new Int32Array(a.bondPartner), maxBonds: a.maxBonds, colors: new Uint8Array(a.colors),
        ...Object.fromEntries((model.agentAttributes ?? []).map(({ id, type }) => [id, new VALUES[type](a.attrs[id].buffer).slice(0, n)])) };
    },
    notes: () => { const all = said.filter(m => m.type === 'agentOverflow'); said.splice(0, Infinity, ...said.filter(m => m.type !== 'agentOverflow')); return all; },
  };
}
