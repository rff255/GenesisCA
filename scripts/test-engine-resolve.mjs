// C4 (P1) — ENGINE RESOLUTION gate.
//
// The one thing this must prove: **the engine enum changes nothing for an
// existing model.** Every `.gcaproj` in public/models is migrated, resolved and
// re-baked, and the resulting engine must be EXACTLY the one its legacy
// useWasm/useWebGPU flags already asked for — model by model, both layers. That
// is the byte-identity argument in miniature (check-compile-identity proves the
// emitted bytes; this proves the INPUT to those compilers is unchanged).
//
// Then: the new-model Auto expectations, the save→load round-trip of `engine` +
// its legacy mirror, an OLD-shape file (no `engine`) loading identically, and
// negative controls proving the checks can fail.
//
//   node scripts/test-engine-resolve.mjs
import { build } from 'esbuild';
import { writeFileSync, readFileSync, readdirSync, mkdtempSync, unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = `
export { migrateForHarness } from '../src/dev/compileHarness.ts';
export { migrateEngineField, engineFromLegacyFlags } from '../src/model/engineFieldMigration.ts';
export { migrateReproducibilityField } from '../src/model/reproducibilityMigration.ts';
export { reproducibilityOf, inferContract, engineHonoursContract, contractViolationFor, describeSweepMethodology } from '../src/model/reproducibility.ts';
export { resolveEngines, withResolvedEngine, engineFlags, selectedGridEngine, selectedAgentEngine, gridWebgpuOk, enginesKey } from '../src/model/engineResolution.ts';
export { setGpuAvailable, setGridFitsGpu } from '../src/model/gpuAvailability.ts';
export { diagnoseTargets } from '../src/model/targetDiagnosis.ts';
export { agentTargetOf } from '../src/model/centerBased.ts';
export { defaultCenterBasedConfig } from '../src/model/centerBased.ts';
export { EMPTY_MODEL } from '../src/model/defaultModel.ts';
export { serializeModel } from '../src/model/fileOperations.ts';
export { isAgentGraphWasmSupported } from '../src/modeler/vpl/compiler/agentWasm/compile.ts';
export { isAgentGraphWebGPUSupported } from '../src/modeler/vpl/compiler/agentWebgpu/compile.ts';
`;
const dir = mkdtempSync(join(tmpdir(), 'gca-engine-'));
const entryPath = join(ROOT, 'scripts', '__engine_entry.ts');
writeFileSync(entryPath, ENTRY);
const outPath = join(dir, 'bundle.mjs');
await build({ entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: outPath, logLevel: 'error', absWorkingDir: process.cwd() });
const M = await import(pathToFileURL(outPath).href);
try { unlinkSync(entryPath); } catch { /* best effort */ }

const {
  migrateForHarness, migrateEngineField, engineFromLegacyFlags,
  migrateReproducibilityField, reproducibilityOf, inferContract, engineHonoursContract,
  contractViolationFor, describeSweepMethodology,
  resolveEngines, withResolvedEngine, engineFlags, selectedGridEngine, selectedAgentEngine, gridWebgpuOk,
  enginesKey, setGpuAvailable, setGridFitsGpu, diagnoseTargets,
  agentTargetOf, defaultCenterBasedConfig, EMPTY_MODEL, serializeModel,
  isAgentGraphWasmSupported, isAgentGraphWebGPUSupported,
} = M;

let pass = 0;
const failures = [];
// A swappable sink so a NEGATIVE CONTROL can run the same assertions and have
// its (expected) failures counted separately instead of failing the run.
let sink = failures;
function ok(cond, msg) {
  if (cond) { if (sink === failures) pass++; return true; }
  sink.push(msg); return false;
}
function eq(a, b, msg) { return ok(a === b, `${msg} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

const clone = (m) => JSON.parse(JSON.stringify(m));
const load = (f) => JSON.parse(readFileSync(join(ROOT, 'public', 'models', f), 'utf8'));
/** A named sample this suite pins may legitimately not be shipping right now (a
 *  library edit can add or drop one). SKIP it loudly instead of crashing the whole
 *  gate — a missing sample must never be able to hide a real resolution failure in
 *  the cases that CAN run. Every skip is printed and counted. */
const skipped = [];
const loadOptional = (f) => {
  try { return load(f); } catch { skipped.push(f); return null; }
};
const files = readdirSync(join(ROOT, 'public', 'models')).filter(f => f.endsWith('.gcaproj')).sort();

// ---------------------------------------------------------------------------
// 1 — every shipped model: the migration reproduces the legacy resolution
// ---------------------------------------------------------------------------
console.log(`\n=== 1. Legacy fidelity over ${files.length} shipped models ===`);
const perModel = [];
for (const f of files) {
  const raw = load(f);

  // A model that DECLARES `properties.engine` is not a legacy file, so the
  // legacy-fidelity assertions below (which derive the expected engine from the
  // useWasm/useWebGPU mirror) do not apply to it — they are about what the C4
  // MIGRATION does to a file that predates the field. Such a model gets the
  // assertions that DO apply: the migration must leave its declaration alone,
  // and — when it declares `auto` — the resolution must actually be an auto one
  // that honours its reproducibility contract.
  if (raw.properties.engine !== undefined) {
    const migrated = migrateForHarness(clone(raw));
    eq(migrated.properties.engine, raw.properties.engine, `${f}: migration leaves an explicit engine untouched`);
    eq(migrated.centerBased?.agentTarget, raw.centerBased?.agentTarget, `${f}: migration leaves an explicit agentTarget untouched`);
    const res = resolveEngines(migrated);
    eq(res.grid.selected, raw.properties.engine, `${f}: the resolution reports the declared selection`);
    eq(res.grid.auto, raw.properties.engine === 'auto', `${f}: grid auto flag matches the declaration`);
    if (migrated.topologyMode?.agents) {
      eq(res.agents?.auto, raw.centerBased?.agentTarget === 'auto', `${f}: agents auto flag matches the declaration`);
      ok(res.agents?.resolved === 'js' || res.agents?.resolved === 'wasm' || res.agents?.resolved === 'webgpu',
        `${f}: the agent layer resolves to a real engine`);
      // Auto consults the contract, so an AUTO model can never violate it.
      if (res.agents?.auto) ok(!res.agents?.contractViolation, `${f}: an auto agent layer never violates its own contract`);
      // Exact means the agents must land on a CPU engine (the GPU agent RNG
      // cannot be seeded) — the C5 asymmetry, asserted on a real shipped file.
      if (res.agents?.auto && reproducibilityOf(migrated) === 'exact') {
        ok(res.agents?.resolved !== 'webgpu', `${f}: an Exact contract keeps auto agents off the GPU`);
      }
    }
    // The contract is a DECLARATION here, not an inference, so it must survive
    // the migration verbatim.
    eq(reproducibilityOf(migrated), raw.properties.reproducibility ?? reproducibilityOf(migrated),
      `${f}: migration leaves an explicit reproducibility contract untouched`);
    perModel.push({ f, grid: raw.properties.engine, agents: raw.centerBased?.agentTarget ?? null, contract: reproducibilityOf(migrated) });
    continue;
  }

  // What the file asks for TODAY, straight from the flags (the pre-C4 rule,
  // written out here so a change to `engineFromLegacyFlags` cannot mask a
  // regression — this is the independent reference, not a call into the code).
  const legacyGrid = raw.properties.useWebGPU ? 'webgpu' : raw.properties.useWasm ? 'wasm' : 'js';
  const legacyAgentSel = raw.centerBased?.agentTarget;

  const migrated = migrateForHarness(clone(raw));
  eq(migrated.properties.engine, legacyGrid, `${f}: migrated engine`);
  eq(selectedGridEngine(migrated), legacyGrid, `${f}: selectedGridEngine`);
  ok(migrated.properties.engine !== 'auto', `${f}: a legacy file must NOT become 'auto'`);

  const res = resolveEngines(migrated);
  eq(res.grid.requested, legacyGrid, `${f}: resolved grid requested`);
  eq(res.grid.auto, false, `${f}: grid not auto`);

  // Re-baking must restore the file's OWN flags (normalised to booleans).
  const baked = withResolvedEngine(migrated);
  eq(!!baked.properties.useWasm, !!raw.properties.useWasm, `${f}: baked useWasm`);
  eq(!!baked.properties.useWebGPU, !!raw.properties.useWebGPU, `${f}: baked useWebGPU`);
  ok(baked === migrated || legacyGrid !== engineFromLegacyFlags(raw.properties),
    `${f}: baking an already-consistent model must return the SAME reference`);

  // Agents: the migration leaves `agentTarget` alone, and the resolution equals
  // the pre-change answer (`agentTargetOf` with the two gates).
  eq(migrated.centerBased?.agentTarget, legacyAgentSel, `${f}: agentTarget untouched by migration`);
  if (migrated.topologyMode?.agents) {
    const before = agentTargetOf(migrated.centerBased, isAgentGraphWasmSupported(migrated), isAgentGraphWebGPUSupported(migrated));
    eq(res.agents?.resolved, before, `${f}: resolved agent engine === agentTargetOf`);
    eq(res.agents?.auto, false, `${f}: agents not auto`);
    // Baking must not touch an explicit agent target.
    eq(baked.centerBased?.agentTarget, legacyAgentSel, `${f}: baked agentTarget`);
  } else {
    ok(!res.agents, `${f}: no agent layer for a grid-only model`);
  }

  // --- C5 (P10) — THE MIGRATION-COHERENCE REQUIREMENT ----------------------
  // "After migration, every existing library model must resolve to EXACTLY the
  // same engines as before this phase." Two independent angles:
  //
  //  (a) the RESOLVED grid engine still equals the pre-phase answer, computed
  //      here from the file's own flags + the real gate (not from the code
  //      under test), so a policy change that leaked into the explicit branch
  //      would fail;
  //  (b) the contract migration itself is INERT: stripping the field it wrote
  //      and re-resolving must give the same engines on both layers.
  const legacyGridResolved = (legacyGrid === 'webgpu' && !gridWebgpuOk(migrated)) ? 'js' : legacyGrid;
  eq(res.grid.resolved, legacyGridResolved, `${f}: COHERENCE — resolved grid engine unchanged by the contract`);

  const noContract = clone(migrated);
  delete noContract.properties.reproducibility;
  const pre = resolveEngines(noContract);
  eq(res.grid.resolved, pre.grid.resolved, `${f}: COHERENCE — the contract migration did not move the grid engine`);
  eq(res.agents?.resolved ?? null, pre.agents?.resolved ?? null, `${f}: COHERENCE — the contract migration did not move the agent engine`);

  // The INFERENCE: statistical iff the resolved agent engine is WebGPU.
  const contract = reproducibilityOf(migrated);
  ok(contract === 'exact' || contract === 'statistical', `${f}: migration seeds a contract`);
  eq(contract, inferContract(res.agents?.resolved ?? null), `${f}: inferred contract matches the resolved agent engine`);
  // …and it is idempotent (re-running must not change it).
  eq(reproducibilityOf(migrateReproducibilityField(migrated)), contract, `${f}: contract migration is idempotent`);
  // A violation can never be present on a SHIPPED model: every one either runs
  // its agents on the CPU (exact) or declares statistical.
  ok(!res.agents?.contractViolation, `${f}: no contract violation on a shipped model`);

  perModel.push({ f, grid: legacyGrid, agents: legacyAgentSel ?? null, contract });
}
console.log(`  ${files.length} models · grid: ` +
  ['webgpu', 'wasm', 'js'].map(e => `${e} ${perModel.filter(m => m.grid === e).length}`).join(' · '));
{
  const stat = perModel.filter(m => m.contract === 'statistical');
  console.log(`  contract inferred: statistical ${stat.length} · exact ${perModel.length - stat.length}`);
  console.log(`    statistical: ${stat.map(m => m.f.replace('.gcaproj', '')).join(', ')}`);
  // The set is EXACTLY the models whose agents resolve to WebGPU — asserted per
  // model above; here we pin the population so a library change is noticed.
  ok(stat.length > 0 && stat.length < perModel.length,
    'the inference partitions the library (some statistical, some exact) — a constant would be meaningless');
}

// ---------------------------------------------------------------------------
// 2 — new-model Auto expectations
// ---------------------------------------------------------------------------
console.log('\n=== 2. Auto policy ===');
eq(EMPTY_MODEL.properties.engine, 'auto', 'EMPTY_MODEL declares Auto');
eq(defaultCenterBasedConfig().agentTarget, 'auto', 'a freshly-enabled Agents topology declares Auto');

// A NEW model: empty synchronous grid, no Overseer ⇒ every WebGPU gate passes.
{
  const m = migrateForHarness(clone(EMPTY_MODEL));
  const r = resolveEngines(m);
  eq(r.grid.selected, 'auto', 'new model: selected');
  eq(r.grid.resolved, 'webgpu', 'new model: Auto → WebGPU (empty sync grid passes every gate)');
  ok(r.grid.reason.length > 0, 'new model: Auto states a reason');
}
// …the same model in ASYNC mode ⇒ the GPU cannot express it ⇒ WASM.
{
  const m = migrateForHarness(clone(EMPTY_MODEL));
  m.properties.updateMode = 'asynchronous';
  const r = resolveEngines(m);
  eq(r.grid.resolved, 'wasm', 'async model: Auto → WASM');
  ok(/synchronous/i.test(r.grid.reason), `async model: the reason names the blocker — got "${r.grid.reason}"`);
}
// C5 — the GRID policy is CONTRACT-INDEPENDENT, and the Overseer special case
// is gone: the GPU grid seeds a per-cell RNG that `setRngSeed` re-derives, so it
// honours Exact. (This is why the shipped grid Overseer sample runs on WebGPU.)
{
  const m = migrateForHarness(clone(EMPTY_MODEL));
  m.overseerConfig = { enabled: true };
  const r = resolveEngines(m);
  eq(r.grid.resolved, 'webgpu', 'Overseer grid model: Auto → WebGPU (the grid honours Exact)');
  ok(!/Overseer/i.test(r.grid.reason), `the resolution no longer mentions the Overseer — got "${r.grid.reason}"`);
  ok(/Exact/i.test(r.grid.reason), `the reason states the contract asymmetry — got "${r.grid.reason}"`);
}
// A real library model flipped to Auto keeps landing where the library policy put it.
const AUTO_GRID_CASES = [
  ['Game Of Life.gcaproj', 'webgpu', 'a sync grid model'],
  ['Amphiphile.gcaproj', 'wasm', 'an async grid model'],
  ['GoL Replicate Statistics.gcaproj', 'webgpu', 'a SYNC Overseer model — it SHIPS on WebGPU, and a grid sweep reproduces there'],
];
for (const [f, expect, why] of AUTO_GRID_CASES) {
  const m = migrateForHarness(load(f));
  m.properties.engine = 'auto';
  eq(resolveEngines(m).grid.resolved, expect, `Auto on ${f} (${why})`);
}

// Agents under Auto — now decided by the DECLARED CONTRACT.
const AUTO_AGENT_CASES = [
  ['Boids - Flocking.gcaproj', 'statistical', 'webgpu', 'declares Statistical and the GPU runs this graph'],
  ['Boids - Flocking.gcaproj', 'exact', 'wasm', 'declares Exact — the GPU agent RNG cannot be seeded'],
  ['Ant Necrophoresis.gcaproj', 'statistical', 'wasm', 'the GPU rejects it (cross-agent write to a wired id)'],
  ['Ant Necrophoresis.gcaproj', 'exact', 'wasm', 'Exact keeps it on the CPU too'],
  ['SDCA - Couplers and Decouplers.gcaproj', 'exact', 'wasm', 'declares Exact — a CPU engine is the only one that pins a run'],
  ['SDCA - Couplers and Decouplers.gcaproj', 'statistical', 'webgpu', 'declaring Statistical releases the GPU (the old Overseer special case forced WASM)'],
];
for (const [f, contract, expect, why] of AUTO_AGENT_CASES) {
  const rawCase = loadOptional(f); if (!rawCase) continue;
  const m = migrateForHarness(rawCase);
  m.centerBased.agentTarget = 'auto';
  m.properties.reproducibility = contract;
  const r = resolveEngines(m);
  eq(r.agents?.resolved, expect, `Auto agents on ${f} under ${contract} (${why})`);
  ok((r.agents?.reason ?? '').length > 0, `Auto agents on ${f} under ${contract}: states a reason`);
  ok(!r.agents?.contractViolation, `Auto never violates the contract (${f}, ${contract})`);
}
// The JS fallback arm: a behaviour graph BOTH compiled agent engines reject.
// Since Set Agent Sprite gained a WASM emit, no NODE TYPE is refused by both —
// so the case is built on the CAPACITY gate they both genuinely have: the
// per-agent array-producer budget (WASM `AGENT_NEARBY_SCRATCH_SLOTS` = 4,
// WebGPU `AGENT_WEBGPU_NEARBY_SLOTS` = 6). Eight reachable Get Nearby Agents
// producers blow through both.
{
  const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
  const bs = m.agentGraphNodes.find(n => n.data?.nodeType === 'behaviourStep');
  ok(!!bs, 'capacity case: the sample has a Behavior Step root');
  // Chain N forEach flow nodes off the root, each fed by its OWN nearby query,
  // so every producer is behaviour-REACHABLE (the gates walk that cone).
  let prev = bs, prevPort = 'output_flow_do';
  for (let k = 0; k < 8; k++) {
    const near = { id: `__capNear${k}`, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'getNearbyAgents', config: { _port_radius: '3' } } };
    const fe = { id: `__capFe${k}`, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'forEachInArray', config: {} } };
    m.agentGraphNodes.push(near, fe);
    m.agentGraphEdges.push({ id: `__capFlow${k}`, source: prev.id, sourceHandle: prevPort, target: fe.id, targetHandle: 'input_flow_do' });
    m.agentGraphEdges.push({ id: `__capArr${k}`, source: near.id, sourceHandle: 'output_value_agents', target: fe.id, targetHandle: 'input_value_array' });
    prev = fe; prevPort = 'output_flow_next';
  }
  ok(!isAgentGraphWasmSupported(m) && !isAgentGraphWebGPUSupported(m),
    'capacity case: both agent gates reject the graph (precondition)');
  m.centerBased.agentTarget = 'auto';
  eq(resolveEngines(m).agents?.resolved, 'js', 'Auto agents: falls back to JS when neither compiled engine can run the graph');
}

// Set Agent Sprite now runs on EVERY agent target (the last node gap closed), so a
// sprite-driving BEHAVIOUR graph must not clamp anything: both gates accept it and
// Auto follows the CONTRACT (Statistical ⇒ WebGPU, Exact ⇒ WASM), exactly like a
// sprite-free graph.
{
  const mk = () => {
    const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
    const bs = m.agentGraphNodes.find(n => n.data?.nodeType === 'behaviourStep');
    m.sprites = [{ id: 'sp1', name: 'probe', dataUrl: '', mimeType: 'image/png' }];
    m.agentGraphNodes.push({
      id: '__spriteProbe', type: 'caNode', position: { x: 0, y: 0 },
      data: { nodeType: 'setAgentSprite', config: { spriteId: 'sp1', _spriteSlot: 1, setSprite: true } },
    });
    m.agentGraphEdges.push({
      id: '__spriteProbeEdge', source: bs.id, sourceHandle: 'output_flow_do',
      target: '__spriteProbe', targetHandle: 'input_flow_do',
    });
    m.centerBased.agentTarget = 'auto';
    return m;
  };
  const m = mk();
  ok(isAgentGraphWasmSupported(m), 'sprite case: the WASM agent gate ACCEPTS Set Agent Sprite');
  ok(isAgentGraphWebGPUSupported(m), 'sprite case: the WebGPU agent gate ACCEPTS it too');
  m.properties.reproducibility = 'statistical';
  eq(resolveEngines(m).agents?.resolved, 'webgpu',
    'Auto agents: a sprite-driving behaviour under Statistical resolves to WebGPU');
  const mx = mk();
  mx.properties.reproducibility = 'exact';
  eq(resolveEngines(mx).agents?.resolved, 'wasm',
    'Auto agents: the same graph under Exact resolves to WASM (the contract, not the node)');
}

// An EXPLICIT choice is never silently replaced by Auto's pick — it keeps its
// request (so the compile error + the loud fallback still happen) and only the
// RESOLVED value reports the demotion.
{
  const m = migrateForHarness(load('Amphiphile.gcaproj'));
  m.properties.engine = 'webgpu';
  const r = resolveEngines(m);
  eq(r.grid.requested, 'webgpu', 'explicit WebGPU on an async model: requested stays WebGPU');
  eq(r.grid.resolved, 'js', 'explicit WebGPU on an async model: resolves to the JS fallback');
  eq(withResolvedEngine(m).properties.useWebGPU, true,
    'the REQUESTED engine is baked, so the WebGPU compile still runs and its error still surfaces');
}

// ---------------------------------------------------------------------------
// 3 — save → load round-trip, and an OLD-shape file
// ---------------------------------------------------------------------------
console.log('\n=== 3. Round-trip + old-shape files ===');
for (const f of ['Game Of Life.gcaproj', 'Amphiphile.gcaproj', 'Boids - Flocking.gcaproj', 'SDCA - Couplers and Decouplers.gcaproj']) {
  const rawRt = loadOptional(f); if (!rawRt) continue;
  const migrated = migrateForHarness(rawRt);
  const reloaded = migrateForHarness(JSON.parse(serializeModel(migrated)));
  eq(reloaded.properties.engine, migrated.properties.engine, `${f}: engine survives save→load`);
  eq(!!reloaded.properties.useWasm, !!migrated.properties.useWasm, `${f}: useWasm mirror survives`);
  eq(!!reloaded.properties.useWebGPU, !!migrated.properties.useWebGPU, `${f}: useWebGPU mirror survives`);
  eq(reloaded.centerBased?.agentTarget, migrated.centerBased?.agentTarget, `${f}: agentTarget survives`);

  // An OLD build reads only the flags. Dropping `engine` (what an old file looks
  // like) must reload to exactly the same engine.
  const oldShape = JSON.parse(serializeModel(migrated));
  delete oldShape.properties.engine;
  eq(migrateForHarness(oldShape).properties.engine, migrated.properties.engine,
    `${f}: an old-shape file (no engine field) loads identically`);
}
// An AUTO model saves with its mirror RESOLVED, so an older build runs the same
// engine — this is the whole point of keeping the mirror for a release cycle.
{
  const m = migrateForHarness(clone(EMPTY_MODEL));
  const saved = JSON.parse(serializeModel(m));
  eq(saved.properties.engine, 'auto', 'auto model: engine is written');
  eq(!!saved.properties.useWebGPU, true, 'auto model: the mirror carries the RESOLVED engine (WebGPU)');
  eq(!!saved.properties.useWasm, false, 'auto model: the mirror is mutually exclusive');
  // …and an old build that ignores `engine` reads that same engine.
  delete saved.properties.engine;
  eq(migrateForHarness(saved).properties.engine, 'webgpu', 'auto model: an old build sees WebGPU');
}
// An auto AGENT model bakes a concrete target for the same reason.
{
  const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
  m.centerBased.agentTarget = 'auto';
  const saved = JSON.parse(serializeModel(m));
  eq(saved.centerBased.agentTarget, 'webgpu', 'auto agents: the saved target is concrete');
  // ... and the file says that nobody chose it: opened, it is Automatic again, with everything that follows.
  const back = migrateForHarness(clone(saved)), engines = (model, gpu) => { const { selected, resolved, reason } = resolveEngines(model, gpu).agents; return { selected, resolved, reason }; };
  eq(back.centerBased.agentTarget, 'auto', 'auto agents: opened again, the choice is still Automatic');
  eq('automaticEngine' in back.centerBased, false, 'auto agents: the open model has the choice once');
  eq(JSON.stringify([engines(back, 'all'), engines(back, 'none')]), JSON.stringify([engines(m, 'all'), engines(m, 'none')]), 'auto agents: the same engines and reasons, with and without a card');
  eq(engines(back, 'none').resolved, 'wasm', 'auto agents: without a card they run on WebAssembly');
  eq(serializeModel(back), serializeModel(m), 'auto agents: saved again, the same file');
  // An older app does not know the field: it runs the engine that is written.
  const older = clone(saved);
  delete older.centerBased.automaticEngine;
  eq(resolveEngines(migrateForHarness(older), 'all').agents.selected, 'webgpu', 'auto agents: an older app reads the engine');
  // It keeps what it does not know, also when another engine is chosen in it.
  eq(migrateForHarness({ ...clone(saved), centerBased: { ...saved.centerBased, agentTarget: 'js' } }).centerBased.agentTarget, 'js', 'auto agents: chosen by hand in an older app, it stays by hand');
  for (const byHand of ['js', 'wasm', 'webgpu']) {
    const file = JSON.parse(serializeModel({ ...m, centerBased: { ...m.centerBased, agentTarget: byHand } }));
    eq(JSON.stringify([file.centerBased.agentTarget, 'automaticEngine' in file.centerBased, migrateForHarness(clone(file)).centerBased.agentTarget]), JSON.stringify([byHand, false, byHand]), `${byHand} by hand: the file is as before, and stays by hand`);
  }
}

// ---------------------------------------------------------------------------
// 3a — a computer without WebGPU (`gpuAvailability.ts`)
// ---------------------------------------------------------------------------
console.log('\n=== 3a. No graphics card ===');
{
  const boids = migrateForHarness(load('Boids - Flocking.gcaproj'));
  /** Boids with cells too, so that both layers are asked. `asks`: cells, agents. */
  const both = (engine, agentTarget, more = {}) => ({
    ...boids, topologyMode: { gridCells: true, agents: true },
    properties: { ...boids.properties, updateMode: 'synchronous', ...engineFlags('js'), engine, reproducibility: 'statistical', ...more },
    centerBased: { ...boids.centerBased, agentTarget },
  });
  // [what the model asks for, runs on: cells, agents, compiled for: cells, agents]
  const MATRIX = [
    ['Auto', both('auto', 'auto'), 'wasm', 'wasm', 'wasm', 'wasm'],
    ['WebGPU by hand', both('webgpu', 'webgpu'), 'wasm', 'wasm', 'wasm', 'wasm'],
    ['WebAssembly', both('wasm', 'wasm'), 'wasm', 'wasm', 'wasm', 'wasm'],
    ['JavaScript', both('js', 'js'), 'js', 'js', 'js', 'js'],
    // The rule is what WebGPU cannot do: said as ever, so it is compiled for WebGPU.
    ['WebGPU, asynchronous cells', both('webgpu', 'webgpu', { updateMode: 'asynchronous' }), 'js', 'wasm', 'webgpu', 'wasm'],
  ];
  const noCard = (label) => {
    for (const [name, m, cells, agents, cCells, cAgents] of MATRIX) {
      const r = resolveEngines(m);
      eq(r.grid.resolved, cells, `${label} ${name}: cells`);
      eq(r.agents.resolved, agents, `${label} ${name}: agents`);
      eq(r.grid.compiled, cCells, `${label} ${name}: cells are compiled for`);
      eq(r.agents.compiled, cAgents, `${label} ${name}: agents are compiled for`);
      const baked = withResolvedEngine(m);
      eq(!!baked.properties.useWebGPU, cCells === 'webgpu', `${label} ${name}: the worker is told so (cells)`);
      eq(baked.centerBased.agentTarget, cAgents, `${label} ${name}: the worker is told so (agents)`);
      for (const layer of diagnoseTargets(m).layers) {
        const on = layer.verdicts.find(v => v.engine === 'webgpu');
        ok(!on.ok && on.blockers.length > 0, `${label} ${name}: Diagnostics says why not WebGPU (${layer.layer})`);
        eq(!!layer.demotionReason, layer.requested !== layer.resolved, `${label} ${name}: another engine than asked for has its reason (${layer.layer})`);
      }
      eq(serializeModel(m), saved.get(m), `${label} ${name}: the file does not depend on the computer`);
    }
  };
  const saved = new Map(MATRIX.map(([, m]) => [m, serializeModel(m)]));
  const [, auto] = MATRIX[0], withCard = enginesKey(auto);
  setGpuAvailable(false);
  noCard('without a card,');
  ok(enginesKey(auto) !== withCard, 'the worker has to start anew when the card goes');
  ok(/WebGPU is not available/.test(resolveEngines(auto).grid.reason), 'Auto says why it did not take WebGPU');
  // Both answers at once: no card stays no card, whatever the grid.
  setGridFitsGpu(false);
  noCard('without a card and with a large grid,');
  setGpuAvailable(true);
  // The card is there and the grid does not fit: only the cells change their engine.
  for (const [name, m, cells, , cCells] of MATRIX) {
    const r = resolveEngines(m), ofAgents = name === 'Auto' || name === 'WebGPU by hand' || name.includes('asynchronous') ? 'webgpu' : r.agents.selected;
    eq([r.grid.resolved, r.grid.compiled, r.agents.resolved].join(), [cells, cCells, ofAgents].join(), `grid too large, ${name}: cells, compiled for, agents`);
    ok(diagnoseTargets(m).layers.some(l => l.verdicts.some(v => v.engine === 'webgpu' && v.blockers.some(b => /too large for WebGPU|synchronous/.test(b.message ?? b.text ?? JSON.stringify(b))))), `grid too large, ${name}: Diagnostics says so`);
    eq(serializeModel(m), saved.get(m), `grid too large, ${name}: the file does not depend on it`);
  }
  ok(/too large for WebGPU/.test(resolveEngines(auto).grid.reason), 'Auto says that the grid is too large');
  ok(enginesKey(auto) !== withCard, 'the worker has to start anew when the grid does not fit');
  setGridFitsGpu(true);
  eq(resolveEngines(auto).grid.resolved, 'webgpu', 'the card is back: WebGPU again, for the same model object');
  eq(enginesKey(auto), withCard, 'and the same engines as before');
  // CONTROL: with a card the same questions must not pass.
  sink = [];
  noCard('');
  const found = sink.length;
  sink = failures;
  ok(found >= 10, `CONTROL: with a card ${found} of these fail, expected 10 or more`);
}

// ---------------------------------------------------------------------------
// 3b — C5 (P10): the declared reproducibility contract
// ---------------------------------------------------------------------------
console.log('\n=== 3b. Reproducibility contract (C5) ===');

// The default + the shape of the field.
eq(reproducibilityOf({ properties: {} }), 'exact', 'absent contract ⇒ exact');
eq(reproducibilityOf({ properties: { reproducibility: 'statistical' } }), 'statistical', 'declared statistical');
eq(reproducibilityOf({ properties: { reproducibility: 'nonsense' } }), 'exact', 'a junk value falls back to exact');
eq(inferContract('webgpu'), 'statistical', 'inference: GPU agents ⇒ statistical');
eq(inferContract('wasm'), 'exact', 'inference: WASM agents ⇒ exact');
eq(inferContract('js'), 'exact', 'inference: JS agents ⇒ exact');
eq(inferContract(null), 'exact', 'inference: no agent layer ⇒ exact');

// THE POLICY MATRIX — which engine each layer HONOURS under each contract.
// `'statistical'` is a TOLERANCE, so everything satisfies it; only Exact bites,
// and only on the WebGPU AGENT engine (it adds up and gives out places in no fixed order).
const HONOUR = [
  ['grid', 'wasm', 'exact', true], ['grid', 'js', 'exact', true],
  ['grid', 'webgpu', 'exact', true, 'the GPU grid re-derives its per-cell RNG from Set Random Seed'],
  ['agents', 'wasm', 'exact', true], ['agents', 'js', 'exact', true],
  ['agents', 'webgpu', 'exact', false, 'the card works on the agents in no fixed order'],
  ['grid', 'webgpu', 'statistical', true], ['agents', 'webgpu', 'statistical', true],
];
for (const [layer, engine, contract, expect, why] of HONOUR) {
  eq(engineHonoursContract(layer, engine, contract), expect,
    `${layer}/${engine} under ${contract}${why ? ` — ${why}` : ''}`);
  eq(contractViolationFor(layer, engine, contract) === null, expect,
    `${layer}/${engine} under ${contract}: violation text ⇔ !honours`);
}

// Auto NEVER violates the contract, on any shipped model, under either contract.
for (const f of files) {
  for (const contract of ['exact', 'statistical']) {
    const m = migrateForHarness(load(f));
    m.properties.engine = 'auto';
    m.properties.reproducibility = contract;
    if (m.centerBased) m.centerBased.agentTarget = 'auto';
    const r = resolveEngines(m);
    ok(!r.grid.contractViolation && !r.agents?.contractViolation,
      `${f} under ${contract}: Auto satisfies its own contract`);
    // …and under Exact, Auto never lands agents on the GPU.
    if (contract === 'exact') {
      ok(r.agents?.resolved !== 'webgpu', `${f}: Auto under Exact keeps agents off the GPU`);
    }
  }
}

// An EXPLICIT WebGPU agent engine under Exact IS a violation — the one case.
{
  const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
  m.properties.reproducibility = 'exact';
  m.centerBased.agentTarget = 'webgpu';
  const r = resolveEngines(m);
  eq(r.agents?.resolved, 'webgpu', 'an explicit choice is never overridden by the contract');
  ok(!!r.agents?.contractViolation, 'explicit WebGPU agents + Exact ⇒ a contract violation');
  ok(/Exact/.test(r.agents.contractViolation) && /Statistical/.test(r.agents.contractViolation),
    'the violation names both ways out (change the engine, or declare Statistical)');
  // Declaring Statistical clears it without touching the engine.
  m.properties.reproducibility = 'statistical';
  const r2 = resolveEngines({ ...m, properties: { ...m.properties } });
  eq(r2.agents?.resolved, 'webgpu', 'declaring Statistical keeps the same engine');
  ok(!r2.agents?.contractViolation, 'declaring Statistical clears the violation');
}
// An explicit WebGPU GRID under Exact is NOT a violation (the asymmetry).
{
  const m = migrateForHarness(load('Game Of Life.gcaproj'));
  m.properties.reproducibility = 'exact';
  m.properties.engine = 'webgpu';
  const r = resolveEngines(m);
  eq(r.grid.resolved, 'webgpu', 'explicit WebGPU grid runs');
  ok(!r.grid.contractViolation, 'a WebGPU GRID honours Exact — the measured asymmetry');
}

// The Overseer sweep methodology line.
{
  const cpu = describeSweepMethodology('exact', { grid: 'wasm', agents: 'wasm' }, null);
  eq(cpu.tone, 'exact', 'methodology: exact + all-CPU tone');
  ok(/bit-exactly/.test(cpu.text), 'methodology: exact + all-CPU promises bit-exact repeats');
  const gpu = describeSweepMethodology('exact', { grid: 'webgpu', agents: null }, null);
  eq(gpu.tone, 'exact', 'methodology: exact + GPU grid tone');
  ok(/device-specific/.test(gpu.text), 'methodology: exact + GPU warns the numbers are device-specific');
  const stat = describeSweepMethodology('statistical', { grid: 'js', agents: 'webgpu' }, null);
  eq(stat.tone, 'statistical', 'methodology: statistical tone');
  ok(/repeats \+ aggregates/.test(stat.text), 'methodology: statistical asks for repeats + aggregates');
  const bad = describeSweepMethodology('exact', { grid: 'js', agents: 'webgpu' }, 'BOOM');
  eq(bad.tone, 'warn', 'methodology: a live violation takes over the line');
  eq(bad.text, 'BOOM', 'methodology: the violation text is shown verbatim');
}

// Serialization: the contract round-trips, and an old-shape file falls back to
// the INFERENCE.
//
// NB the DECLARED contract and the inference are not always equal, and that is
// legitimate rather than a defect: the inference records what a file already
// DOES (statistical iff the resolved agent engine is WebGPU), while an author
// may pin an EXPLICIT engine and still declare the weaker guarantee — the
// shipped `Boids - Flocking` declares Statistical while pinning its agents to
// WASM. C5 makes such a combination a NOTE, never an error (a CPU engine
// honours Statistical trivially), so the strip case is asserted against the
// inference and the DECLARED value is what the round-trip above must preserve.
for (const f of ['Boids - Flocking.gcaproj', 'SDCA - Couplers and Decouplers.gcaproj', 'Game Of Life.gcaproj']) {
  const rawC = loadOptional(f); if (!rawC) continue;
  const m = migrateForHarness(rawC);
  const saved = JSON.parse(serializeModel(m));
  eq(saved.properties.reproducibility, reproducibilityOf(m), `${f}: the contract is written on save`);
  eq(reproducibilityOf(migrateForHarness(saved)), reproducibilityOf(m), `${f}: it survives save→load`);
  const oldShape = JSON.parse(serializeModel(m));
  delete oldShape.properties.reproducibility;
  const inferred = inferContract(resolveEngines(m).agents?.resolved ?? 'js');
  eq(reproducibilityOf(migrateForHarness(oldShape)), inferred,
    `${f}: an old-shape file falls back to the inference`);
}
// A user's explicit choice is never re-inferred away.
{
  const m = migrateForHarness(load('Particle Life.gcaproj'));   // infers statistical
  m.properties.reproducibility = 'exact';
  eq(reproducibilityOf(migrateReproducibilityField(m)), 'exact',
    'a declared contract is preserved, never re-inferred');
}

// ---------------------------------------------------------------------------
// 4 — negative controls (a gate that cannot fail proves nothing)
// ---------------------------------------------------------------------------
console.log('\n=== 4. Negative controls ===');
let caught = 0, missed = 0;
function control(name, fn) {
  const bucket = [];
  sink = bucket;
  try { fn(); } finally { sink = failures; }
  if (bucket.length) { caught++; console.log(`  caught: ${name}`); }
  else { missed++; console.log(`  MISSED: ${name}`); }
}
// (a) A migration that maps useWasm → 'webgpu' must be caught by check 1.
control('a wrong legacy mapping (wasm → webgpu)', () => {
  const raw = load('Amphiphile.gcaproj');
  const wrong = 'webgpu';
  eq(wrong, raw.properties.useWebGPU ? 'webgpu' : raw.properties.useWasm ? 'wasm' : 'js',
     'control: mis-mapped engine');
});
// (b) Auto must not pick WebGPU for an async model.
control('Auto picking WebGPU for an async model', () => {
  const m = migrateForHarness(load('Amphiphile.gcaproj'));
  m.properties.engine = 'auto';
  eq(resolveEngines(m).grid.resolved, 'webgpu', 'control: async → webgpu');
});
// (c) C5 — Exact must keep agents off the GPU.
control('Auto putting agents on the GPU under an Exact contract', () => {
  const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
  m.centerBased.agentTarget = 'auto';
  m.properties.reproducibility = 'exact';
  eq(resolveEngines(m).agents?.resolved, 'webgpu', 'control: exact agents → webgpu');
});
// (d) C5 — Statistical must RELEASE the GPU (proving the contract is read at
//     all, not just that Exact is a blanket CPU rule).
control('the Statistical contract being ignored (still forced to the CPU)', () => {
  const m = migrateForHarness(load('Boids - Flocking.gcaproj'));
  m.centerBased.agentTarget = 'auto';
  m.properties.reproducibility = 'statistical';
  eq(resolveEngines(m).agents?.resolved, 'wasm', 'control: statistical agents → wasm');
});
// (e) C5 — the inference must not be a constant.
control('a constant contract inference', () => {
  eq(inferContract('webgpu'), inferContract('wasm'), 'control: inference is constant');
});
// (f) C5 — COHERENCE: a contract that leaked into the EXPLICIT branch would move
//     a shipped model's engine. This is the check that guards the whole phase.
//     THE SAMPLE MUST ACTUALLY PIN WEBGPU AGENTS, or the wrong expectation holds
//     by accident and the control silently stops controlling (which is exactly
//     what happened when `Boids - Flocking` was re-pinned to WASM).
eq(migrateForHarness(load('Particle Life.gcaproj')).centerBased?.agentTarget, 'webgpu',
  'control (f) premise: the sample pins WebGPU agents');
control('the contract leaking into an explicit engine choice', () => {
  const m = migrateForHarness(load('Particle Life.gcaproj'));   // explicit webgpu agents
  m.properties.reproducibility = 'exact';
  eq(resolveEngines(m).agents?.resolved, 'wasm', 'control: explicit webgpu demoted by the contract');
});

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(58));
if (failures.length) {
  console.log('FAILURES:');
  for (const f of failures) console.log('  ✗ ' + f);
}
if (skipped.length) {
  const uniq = [...new Set(skipped)];
  console.log(`SKIPPED ${uniq.length} pinned sample(s) that are not in public/models: ${uniq.join(', ')}`);
  console.log('  (their cases did not run — restore the file or retire the case)');
}
console.log(`ENGINE RESOLUTION: ${pass} passed, ${failures.length} failed · negative controls ${caught} caught, ${missed} missed`);
process.exit(failures.length === 0 && missed === 0 ? 0 : 1);
