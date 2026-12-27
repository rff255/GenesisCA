// WHICH MODELS A REAL GRAPHICS CARD HAS TO RUN. The harnesses check every value of every
// model in Node, through a translation of the shader. A card can only add what Node cannot
// show: that its driver takes each construct and gives the same, and the way of the data to
// the card and back. One model per construct is enough for that.
//
// How they are chosen: a shader becomes a set of features (code-features.mjs: every
// three words in a row, types in place of names, and its bindings), and so does the kind of run (cells or agents,
// synchronous or not, 2D or 3D, in a batch, with births, with bonds); a model is taken only if
// it has a feature that no chosen model has.
//
//   1. node scripts/verify-meeting-paths.mjs --write <dir>, verify-state-machines.mjs --write
//      <dir>, or any other harness that writes models; one folder may hold those of several
//   2. node scripts/pick-gpu-models.mjs <dir>
//      writes <dir>/card-<harness>.json, for the page that harness names
//
//   --machines   instead, from what verify-state-machines.mjs wrote: which random machines its
//                usual run needs (state-machines-random.json), by the code of all three engines
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { cover, gatherer, shaderFeatures, textFeatures, wasmFeatures } from './code-features.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MACHINES = process.argv.includes('--machines'), from = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!from) throw new Error('which folder? node scripts/pick-gpu-models.mjs <dir>');
const dir = mkdtempSync(join(tmpdir(), 'gca-pick-'));
await build({
  stdin: { contents: `
export { compileGraph, compileAgentGraph } from './src/modeler/vpl/compiler/compile.ts';
export { compileGraphWasm } from './src/modeler/vpl/compiler/wasm/compile.ts';
export { computeLayoutFromModel, buildViewerIds } from './src/modeler/vpl/compiler/wasm/layout.ts';
export { compileAgentGraphWasmForModel } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { compileGraphWebGPU } from './src/modeler/vpl/compiler/webgpu/compile.ts';
export { compileAgentGraphWebGPUForModel, isAgentGraphWebGPUSupported } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';
export { emitAgentForcePassWGSL } from './src/modeler/vpl/compiler/agentWebgpu/forcePass.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'bundle.mjs'), logLevel: 'error', absWorkingDir: ROOT,
});
const M = await import(pathToFileURL(join(dir, 'bundle.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const NAMED = ['attributes', 'agentAttributes', 'bondAttributes', 'variables', 'agentVariables', 'indicators', 'mappings', 'agentMappings', 'neighborhoods'];
/** What is new about this model; nothing if a card would run none of it. */
function featuresOf({ model, spec }) {
  const m = M.migrateForHarness(structuredClone(model)), p = m.properties, out = new Set(), runs = [];
  const names = NAMED.flatMap(k => (m[k] ?? []).map(x => x.id)), cells = m.topologyMode?.gridCells !== false, agents = !!m.topologyMode?.agents;
  if (cells && p.updateMode !== 'asynchronous') {
    const { error, shaderCode } = M.compileGraphWebGPU(m.graphNodes, m.graphEdges, m);
    if (!error) { runs.push('cells'); shaderFeatures('cells', shaderCode, names, out); }
  }
  if (agents && !spec?.cpuOnly && M.isAgentGraphWebGPUSupported(m)) {
    const { error, shaderCode, layout, usesForceScatter } = M.compileAgentGraphWebGPUForModel(m);
    if (!error) {
      runs.push(`agents, ${m.centerBased.agentUpdateMode}`);
      shaderFeatures('agents', shaderCode, names, out);
      shaderFeatures('forces', M.emitAgentForcePassWGSL(layout, usesForceScatter), names, out);
    }
  }
  if (MACHINES) {
    if (cells) {
      runs.push(`cells, ${p.updateMode}`);
      textFeatures('cells, JS', M.compileGraph(m.graphNodes, m.graphEdges, m).stepCode, names, out);
      wasmFeatures('cells, WASM', M.compileGraphWasm(m.graphNodes, m.graphEdges, m, M.computeLayoutFromModel(m), M.buildViewerIds(m)).bytes, out);
    }
    if (agents) {
      const js = M.compileAgentGraph(m.agentGraphNodes, m.agentGraphEdges, m, 0);
      runs.push(`agents, ${m.centerBased.agentUpdateMode}`);
      textFeatures('agents, JS', `${js.behaviourCode}\n${js.divisionCode ?? ''}`, names, out);
      wasmFeatures('agents, WASM', M.compileAgentGraphWasmForModel(m).bytes, out);
    }
  }
  // As the page decides it: a batch only where the answer cannot depend on how agents moved.
  const drawn = JSON.stringify(model), batch = spec && !/"near"|"divide"/.test(JSON.stringify(spec));
  for (const run of runs) for (const [what, there] of [['', true], [', in a batch', batch], [', with births', drawn.includes('"divideAgent"')], [', with bonds', agents && /"\w*Bond\w*"/.test(drawn)]]) if (there) out.add(`${run}, ${p.gridDepth > 1 ? '3D' : '2D'}${what}`);
  return out;
}

const read = file => JSON.parse(readFileSync(join(from, file), 'utf8'));
const groups = new Map(), counts = new Map();
for (const file of readdirSync(from).filter(f => /^(meeting-paths|state-machines|model-machines).*\.json$/.test(f) && (!MACHINES || f.startsWith('state-machines'))).sort()) {
  const group = /^[a-z]+-[a-z]+/.exec(file)[0];
  if (!groups.has(group)) groups.set(group, gatherer());
  for (const entry of read(file)) {
    const features = featuresOf(entry), count = counts.get(group) ?? { run: 0, not: 0 };
    counts.set(group, count);
    if (features.size === 0) { count.not++; continue; }
    count.run++;
    groups.get(group).add({ features, file, label: entry.label });
  }
}
// What one harness has shown, the next need not show again.
const have = new Set();
if (MACHINES) {
  const { items } = groups.get('state-machines'), isRandom = x => x.label.startsWith('B ');
  for (const x of items) if (!isRandom(x)) for (const f of x.features) have.add(f);
  const picked = cover(items.filter(isRandom), have).map(x => x.label.slice('B random machine '.length));
  writeFileSync(join(ROOT, 'scripts/state-machines-random.json'), `${JSON.stringify(picked.sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1)), null, 1)}\n`);
  console.log(`${picked.length} random machines`);
} else for (const [group, { items }] of [...groups].sort()) {
  const chosen = cover(items, have), models = [];
  for (const file of new Set(chosen.map(x => x.file))) { const labels = new Set(chosen.filter(x => x.file === file).map(x => x.label)); models.push(...read(file).filter(e => labels.has(e.label))); }
  writeFileSync(join(from, `card-${group}.json`), JSON.stringify(models));
  const { run, not } = counts.get(group);
  console.log(`${group}: ${models.length} of ${run} models${not ? `; ${not} more that no card runs` : ''}`);
}
