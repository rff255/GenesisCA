// WHAT EACH AGENT NODE NEEDS, and what an agent takes in memory (src/model/agentCapabilities.ts):
// a profile made to fit, the table of requirements, every node of the included models inside what
// the model has, and the estimate for Diagnostics. Pure, no GPU or worker.
// How the settings follow from the rules is in verify-agent-settings.mjs.
//
// Run:  node scripts/test-agent-capabilities.mjs
import { build } from 'esbuild';
import { writeFileSync, rmSync, mkdtempSync, readFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = `
export * from '../src/model/agentCapabilities.ts';
export { migrateForHarness } from '../src/dev/compileHarness.ts';
export { getAllNodeDefs } from '../src/modeler/vpl/nodes/registry.ts';
`;
const dir = mkdtempSync(join(tmpdir(), 'gca-caps-'));
const entryPath = join(ROOT, 'scripts', '__caps_entry.ts');
writeFileSync(entryPath, ENTRY);
const outPath = join(dir, 'bundle.mjs');
await build({ entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: outPath, logLevel: 'error', absWorkingDir: process.cwd() });
const m = await import(pathToFileURL(outPath).href);
const {
  computeCapabilityClosure, nodeSatisfiesCapabilities, agentNodeRequirement, AGENT_NODE_REQUIREMENT,
  estimateAgentFootprint, migrateForHarness, getAllNodeDefs,
} = m;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('  ✗ ' + msg); } };
const NOTHING = { motion: 'static', body: false, collision: 'off', bonds: 'off', charge: 'off', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: false, populationDeath: false, sensing: false, sensingHeadingSource: 'velocity', orientation: false, fieldCoupling: false, appearance: true };
const TISSUE = { ...NOTHING, motion: 'force', body: true, collision: 'soft', bonds: 'physics', autoBond: true, growth: true, division: true, lifespan: true, populationBirth: true, populationDeath: true, sensing: true, fieldCoupling: true };
const GRAPH = { ...NOTHING, bonds: 'data' };

// --- 1. A profile that is made to fit. ---
const fit = (p) => { const f = computeCapabilityClosure({ ...NOTHING, ...p }); return `${f.motion} ${f.bonds}${f.body ? ' body' : ''}`; };
for (const [p, want] of [[{}, 'static off'], [{ autoBond: true }, 'force physics'], [{ bonds: 'data' }, 'static data'], [{ collision: 'soft' }, 'force off body'], [{ collision: 'positional' }, 'static off body'], [{ charge: 'on' }, 'force off'], [{ division: true }, 'static off body'], [{ populationBirth: true }, 'velocity off']]) {
  ok(fit(p) === want, `${JSON.stringify(p)} becomes ${fit(p)}, want ${want}`);
}

// --- 2. What a node needs. ---
for (const t of ['getRadius', 'applyForce', 'divideAgent', 'getNearbyAgents', 'secreteToField']) ok(!nodeSatisfiesCapabilities(t, GRAPH) && nodeSatisfiesCapabilities(t, TISSUE), `${t} needs more than bonds`);
for (const t of ['getBondedAgents', 'forEachBond', 'behaviourStep', 'getAgentAttribute']) ok(nodeSatisfiesCapabilities(t, GRAPH), `${t} is there with plain bonds`);

// --- 3. Footprint ordering (Social Graph << Morphogenesis) + core floor. ---
{
  const dummyModel = { properties: { dimension: '2d', gridDepth: 1 }, topologyMode: { agents: true }, agentAttributes: [] };
  const estimate = (p) => estimateAgentFootprint({ ...dummyModel, centerBased: { maxBonds: 8, agentCapabilities: p } });
  const fpSocial = estimate(GRAPH).bytesPerAgent, fpMorph = estimate(TISSUE).bytesPerAgent;
  ok(fpSocial < fpMorph, `footprint social (${fpSocial}) < morphogenesis (${fpMorph})`);
  ok(estimate(GRAPH).groups.some(g => g.core), 'footprint has a core group');
}

// --- 4. The profile of every included model has what its nodes need. ---
const knownNodeTypes = new Set(getAllNodeDefs().map(d => d.type));
const modelsDir = join(ROOT, 'public', 'models');
const files = readdirSync(modelsDir).filter(f => f.endsWith('.gcaproj'));
let agentSamples = 0;
for (const f of files) {
  let raw; try { raw = JSON.parse(readFileSync(join(modelsDir, f), 'utf8')); } catch { continue; }
  const model = migrateForHarness(raw);
  if (!model?.topologyMode?.agents) continue;
  agentSamples++;
  ok(!!model.centerBased?.agentCapabilities, `${f}: the settings are complete`);
  const prof = model.centerBased.agentCapabilities;
  const scan = (nodes) => {
    for (const n of nodes ?? []) {
      const t = n?.data?.nodeType;
      if (typeof t !== 'string') continue;
      if (agentNodeRequirement(t) && !nodeSatisfiesCapabilities(t, prof)) {
        ok(false, `${f}: '${t}' is used, but what it needs is off`);
      }
    }
  };
  scan(model.agentGraphNodes);
  for (const def of model.macroDefs ?? []) scan(def.nodes);
}
ok(agentSamples >= 5, `scanned ${agentSamples} agent samples (>=5)`);

// --- 5. AGENT_NODE_REQUIREMENT references only real (or reserved net-new) types. ---
const RESERVED = new Set(['spawnAgent', 'spawnEvent', 'getAgentsInView', 'senseHemifield', 'getAge']);
for (const t of Object.keys(AGENT_NODE_REQUIREMENT)) {
  ok(knownNodeTypes.has(t) || RESERVED.has(t), `requirement key '${t}' is a real or reserved node type`);
}

console.log(`\n${fail === 0 ? 'ALL CAPABILITY TESTS PASS ✓' : 'SOME FAILED ✗'}  (${pass} passed, ${fail} failed)`);
rmSync(entryPath, { force: true });
rmSync(dir, { recursive: true, force: true });
process.exit(fail === 0 ? 0 : 1);
