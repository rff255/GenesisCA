// THE SETTINGS OF THE AGENTS THAT FOLLOW FROM THE RULES: Motion, bonds, growth and age.
//
// WHY THIS EXISTS: nobody declares any more what agents can do (src/model/agentSettings.ts). A use
// of something that is missed there gives a rule that silently does nothing, and a file whose
// value is taken for automatic by mistake runs differently from the day before.
//
//   rules   -- each node, output, physics choice that switches something on, and what does not
//   diagram -- the same uses in a formula and in the graphs of a state diagram, also with an error in it
//   hand    -- what is fixed by hand, also against the rules, and the room for bonds
//   file    -- loading: what becomes automatic and what stays by hand; saving, loading and saving again
//   old     -- what an app from before gets out of a saved file: the same settings
//   models  -- the included agent models, against a table written by hand
//   memory  -- fields that the agents do not have, and nodes that no event runs, on all three engines
//   causes  -- each edit that needs the world built again, in words; and what goes on without it
//   engines -- which engines can run the rules is found out once per model, and always for that model
//   Z       -- NEGATIVE CONTROLS, always run.
//
// Run from the repo root:  node scripts/verify-agent-settings.mjs
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { attribute, graph, machine, modelOf, RUN, STEP, use } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), dir = mkdtempSync(join(tmpdir(), 'agent-settings-'));
const ENTRY = `export * from './src/model/agentSettings.ts';
export { completeProfile } from './src/model/agentCapabilities.ts';
export { resolveAgentFieldGates } from './src/model/agentFieldGating.ts';
export { bondAttrsOf } from './src/model/attributeScope.ts';
export { resolveMaxBonds } from './src/model/centerBased.ts';
export { modelReducer } from './src/model/ModelContext.tsx';
export { serializeModel } from './src/model/fileOperations.ts';
export { buildArchetypeModel } from './src/model/archetypes.ts';
export { compileAll } from './src/dev/compileHarness.ts';
export { bondReqSlotsForModel } from './src/modeler/vpl/compiler/bondRequestQueue.ts';
export { rebuildCauses } from './src/simulator/rebuildCauses.ts';
export { agentGates, resolveEngines } from './src/model/engineResolution.ts';
export { diagnoseTargets } from './src/model/targetDiagnosis.ts';
export { ruleErrorOf, withPipelineModel } from './src/simulator/runningModel.ts';
export { setGpuAvailable } from './src/model/gpuAvailability.ts';
export { isAgentGraphWasmSupported } from './src/modeler/vpl/compiler/agentWasm/compile.ts';
export { isAgentGraphWebGPUSupported } from './src/modeler/vpl/compiler/agentWebgpu/compile.ts';`;
/** Always there: how often the two were asked, by whomever. */
const COUNTED = [['agentWasm', 'isAgentGraphWasmSupported'], ['agentWebgpu', 'isAgentGraphWebGPUSupported']].map(([dir, name]) => {
  const from = `export function ${name}(model: CAModel | undefined | null): boolean {`;
  return { file: `compiler/${dir}/compile.ts`, from, to: `${from} (globalThis as any).__asked = ((globalThis as any).__asked ?? 0) + 1;` };
});
let bundles = 0;
async function load(changes = []) {
  const edits = [...COUNTED, ...changes];
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT, jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' }, define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire as __cr } from 'module'; const require = __cr(${JSON.stringify(import.meta.url)});` },
    plugins: [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /src[\\/].*\.tsx?$/ }, ({ path }) => {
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
    } }],
  });
  if (applied.size !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

/** A model whose settings follow from the rules, with these choices. */
const auto = (draw, choices = {}, cfg = {}, more = {}) => modelOf(draw, { centerBased: { enabled: true, maxAgents: 50, maxBonds: 4, choices, ...cfg }, ...more });
/** One node under an event. */
const under = (type, config = {}, root = STEP) => g => g.wire('flow', [g.node(root), 'do'], g.node(type, config), 'do');
/** One value that goes into an attribute. */
const read = (type, out, config = {}) => g => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node(type, config), out] }), 'do');
const stepOutput = out => g => { const s = g.node(STEP); g.wire('flow', [s, 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [s, out] }), 'do'); };
const nothing = g => g.node(STEP);
/** "force data growth": what is on. */
const on = (M, m) => { const s = M.agentSettings(m); return [s.motion.value, s.bonds.value !== 'off' && s.bonds.value, s.growth.value && 'growth', s.age.value && 'age'].filter(Boolean).join(' '); };
const hand = (M, m) => { const s = M.agentSettings(m); return ['motion', 'bonds', 'growth'].filter(k => s[k].byHand); };
const loaded = (M, file) => M.modelReducer({ modelVersion: 0 }, { type: 'LOAD_MODEL', model: JSON.parse(JSON.stringify(file)) }).model;
const saved = (M, m) => JSON.parse(M.serializeModel(m));

const PROFILE = { motion: 'static', body: true, collision: 'off', bonds: 'off', charge: 'off', autoBond: false, growth: false, division: false, lifespan: false, populationBirth: false, populationDeath: false, sensing: false, sensingHeadingSource: 'velocity', orientation: false, fieldCoupling: false, appearance: true };
/** A file from before the settings followed from the rules. */
const file = (draw, profile, cfg = {}, more = {}) => modelOf(draw, { centerBased: { enabled: true, maxAgents: 50, maxBonds: 4, useBondingPhysics: false, agentCapabilities: { ...PROFILE, ...profile }, ...cfg }, ...more });

/** Motion, bonds, growth, age of the included models, and what is by hand. */
const MODELS = {
  'Ant Necrophoresis': 'static', 'Boids - Flocking': 'force', 'Boids - Hemifield Vision': 'force', 'Chemotaxis - Aggregation': 'force physics',
  'Game of Life on Agents': 'static', 'Graph Metrics - Growth Sweep': 'force physics, by hand: growth', 'Growing Graphs': 'force physics age', 'Life on Bonds': 'force physics',
  'Morphogenesis - 3D Tissue': 'force physics growth', 'Morphogenesis - Differential Tissue': 'force physics growth', 'Morphogenesis - Growing Tissue': 'force physics growth',
  Organism: 'force data growth', 'Particle Life': 'force', 'Particle Life 3D': 'force', 'SDCA - Couplers and Decouplers': 'force physics',
};

// --- the checks ---------------------------------------------------------------------
const sections = {
  rules(M, is) {
    const of = (draw, choices, cfg) => on(M, auto(draw, choices, cfg));
    is('no rule, no physics', of(nothing), 'static');
    is('forces', ['applyForce', 'applyForceToAgent', 'applyForceToAgents'].map(t => of(under(t))), Array(3).fill('force'));
    is('a velocity', of(under('setVelocity')), 'velocity');
    is('a velocity and a force', of(g => { under('setVelocity')(g); g.wire('flow', [g.nodes[1].id, 'next'], g.node('applyForce'), 'do'); }), 'force');
    is('a place needs no motion', of(under('setAgentPosition')), 'static');
    is('physics with forces', [{ collision: 'soft' }, { attraction: true }, { charge: true }].map(c => of(nothing, c)), Array(3).fill('force'));
    is('springs bring bonds too', of(nothing, { springs: true }), 'force physics');
    is('agents that are moved apart, and bonding without springs', [of(nothing, { collision: 'positional' }), of(nothing, {}, { autoBond: true })], ['static', 'static']);
    is('each node with bonds', ['formBond', 'breakBond', 'rewireBond', 'transferBond', 'forEachBond', 'setBondAttribute'].map(t => of(under(t))), Array(6).fill('static data'));
    is('each value from bonds', [['getBondedAgents', 'agents'], ['getBondDegree', 'degree'], ['getCurvature', 'curvature'], ['getBondAttribute', 'value'], ['neighbourCensus', 'total', { attributeId: 'n' }], ['neighbourCensus', 'total', { attributeId: 'n', source: 'bonded' }]].map(x => of(read(...x))), Array(6).fill('static data'));
    is('a census of who is near', of(read('neighbourCensus', 'total', { attributeId: 'n', source: 'nearby' })), 'static');
    is('the outputs of the step, only where they are used', [of(stepOutput('myBondDegree')), of(stepOutput('myAge')), of(stepOutput('myX')), of(g => { const s = g.node(STEP); g.node('setAttribute', { attributeId: 'n' }, { value: [s, 'myAge'] }); })], ['static data', 'static age', 'static', 'static']);
    is('a division: growth, and bonds if it always makes one', [of(under('divideAgent')), of(under('divideAgent', { daughterBond: 'always' })), of(under('setTargetRadius'))], ['static growth', 'static data growth', 'static growth']);
    is('age', of(read('getAge', 'age')), 'static age');
    is('under any event', ['agentInit', 'agentPeriodic', 'agentInputMapping', 'divisionEvent', 'agentOutputMapping'].map(r => of(under('formBond', {}, r))), Array(5).fill('static data'));
    is('what no event runs', of(g => { nothing(g); ['applyForce', 'formBond', 'divideAgent'].forEach(t => g.node(t)); }), 'static');
    const g = graph('push'), start = g.node('macroInput'), push = g.node('applyForce'), def = { id: 'push', name: 'push', nodes: g.nodes, edges: g.edges, exposedInputs: [{ portId: 'do', label: 'do', kind: 'flow', category: 'flow', dataType: 'any', internalNodeId: start, internalPortId: 'do' }], exposedOutputs: [] };
    g.wire('flow', [start, 'do'], push, 'do');
    const inMacro = auto(x => use(x, [x.node(STEP), 'do'], 'push'), {}, {}, { macroDefs: [def] });
    is('in a macro, with where it is', M.agentSettings(inMacro).motion.reasons, [{ node: 'applyForce', place: { graphs: ['push'], node: push } }]);
    is('a macro that nobody uses', on(M, auto(nothing, {}, {}, { macroDefs: [def] })), 'static');
    is('physics is a reason', M.agentSettings(auto(nothing, { collision: 'soft', springs: true })).motion.reasons, [{ physics: 'collision' }, { physics: 'springs' }]);
  },

  diagram(M, is) {
    const drawn = m => auto(RUN(STEP), {}, {}, m);
    const bonded = more => machine({ inputs: [{ name: 'x', kind: 'agentCount', among: 'bonded' }], ...more });
    is('bonded agents in a formula', M.agentSettings(drawn(bonded())).bonds, { value: 'data', automatic: 'data', byHand: false, reasons: [{ node: 'getBondedAgents', place: { diagram: 'state', arrow: 'arrow', graphs: [] } }] });
    const acts = broken => {
      const d = machine({ broken, defs: { while: 4 } }), def = d.macroDefs[0], g = graph('acts'), start = g.node('macroInput');
      let at = [start, 'do'];
      for (const t of ['applyForce', 'formBond', 'divideAgent']) { const n = g.node(t); g.wire('flow', at, n, 'do'); at = [n, 'next']; }
      return drawn({ ...d, macroDefs: [{ ...def, nodes: g.nodes, edges: g.edges }] });
    };
    is('nodes in a state', on(M, acts(false)), 'force data growth');
    is('the same with an error in the diagram', [on(M, acts(true)), on(M, drawn(bonded({ broken: true })))], ['force data growth', 'static data']);
    const memory = m => [M.resolveAgentFieldGates(m), M.bondReqSlotsForModel(m), M.resolveMaxBonds(M.settingsOf(m))];
    is('and the same memory', memory(acts(true)), memory(acts(false)));
    is('of which there is some', [memory(acts(true))[0].targetRadius, memory(acts(true))[1] > 1, memory(acts(true))[2]], [true, true, 4]);
  },

  hand(M, is) {
    const settled = (draw, choices, cfg) => { const c = M.settingsOf(auto(draw, choices, cfg)); return [c.agentCapabilities.motion, c.agentCapabilities.bonds, c.agentCapabilities.growth, M.resolveMaxBonds(c)]; };
    is('against the rules', settled(g => { under('applyForce')(g); g.wire('flow', [g.nodes[1].id, 'next'], g.node('formBond'), 'do'); }, { motion: 'static', bonds: false, growth: true }), ['static', 'off', true, 0]);
    is('and what the rules give is still known', M.agentSettings(auto(under('applyForce'), { motion: 'static' })).motion.automatic, 'force');
    is('no bonds takes the springs away, and their force', settled(nothing, { springs: true, bonds: false }), ['static', 'off', false, 0]);
    is('bonds without any rule', [settled(nothing, { bonds: true }), settled(nothing, { bonds: true, springs: true })], [['static', 'data', false, 4], ['force', 'physics', false, 4]]);
    is('room for bonds that the rules bring', [settled(under('formBond'), {}, { maxBonds: 0 })[3], settled(under('formBond'), {}, { maxBonds: 3 })[3], settled(nothing, {}, { maxBonds: 3 })[3]], [8, 3, 0]);
    is('but none by hand stays none', settled(under('formBond'), { bonds: true }, { maxBonds: 0 }), ['static', 'data', false, 0]);
    const m = auto(under('formBond')), done = M.withAgentSettings(m);
    is('settling twice changes nothing', [M.withAgentSettings(done) === done, M.withAgentSettings(m) === done], [true, true]);
    is('an edit that decides nothing keeps the object', M.settingsOf({ ...m, agentGraphNodes: m.agentGraphNodes.map(n => ({ ...n, position: { x: 9, y: 9 } })) }) === done.centerBased, true);
    is('an edit that does, does not', M.settingsOf({ ...m, agentGraphNodes: m.agentGraphNodes.slice(0, 1), agentGraphEdges: [] }).agentCapabilities.bonds, 'off');
    const offered = c => { const p = M.offeredProfile(auto(nothing, c)); return [p.motion, p.bonds, p.growth, p.orientation]; };
    is('the editor offers all but what is off by hand', [offered({}), offered({ motion: 'static', bonds: false, growth: false })], [['force', 'physics', true, true], ['static', 'off', false, true]]);
    const weight = { bondAttributes: [{ id: 'w', name: 'w', type: 'float', defaultValue: '0', description: '' }] };
    is('attributes of bonds: to choose before there are bonds, in memory with them', [auto(nothing, {}, {}, weight), auto(under('formBond'), {}, {}, weight), auto(nothing, { bonds: false }, {}, weight)].map(x => [M.offeredBondAttrs(x).length, M.bondAttrsOf(x).length]), [[1, 0], [1, 1], [0, 0]]);
    is('numbers of bonds: to ask about before there are bonds', [auto(nothing), auto(nothing, {}, { maxBonds: 0 }), auto(nothing, { bonds: false }), auto(nothing, { bonds: true }, { maxBonds: 0 })].map(M.offeredMaxBonds), [4, 8, 0, 0]);
  },

  file(M, is) {
    const choices = (...a) => loaded(M, file(...a)).centerBased.choices;
    is('what the rules give becomes automatic', choices(under('applyForce'), { motion: 'force' }), {});
    is('what they do not give stays, by hand', [choices(nothing, { motion: 'force' }), choices(under('formBond'), { bonds: 'off' }), choices(nothing, { bonds: 'data' }), choices(under('divideAgent'), { division: true }), choices(nothing, { growth: true })],
      [{ motion: 'force' }, { bonds: false }, { bonds: true }, { growth: false }, { growth: true }]);
    is('against the rules', choices(under('applyForce'), { motion: 'static' }), { motion: 'static' });
    is('what only opened the menu goes', choices(nothing, { lifespan: true, sensing: true, orientation: true, fieldCoupling: true, populationDeath: true }), {});
    is('physics', [choices(nothing, { motion: 'force', collision: 'soft', charge: 'on' }), choices(nothing, { collision: 'positional' }), choices(nothing, { motion: 'force', bonds: 'physics' }), choices(nothing, { motion: 'force' }, { useBondingPhysics: true })],
      [{ collision: 'soft', charge: true }, { collision: 'positional' }, { springs: true }, { attraction: true }]);
    is('attraction that nothing applies', choices(under('setVelocity'), { motion: 'velocity' }, { useBondingPhysics: true }), { attraction: true, motion: 'velocity' });
    const none = loaded(M, file(under('formBond'), { bonds: 'data' }, { maxBonds: 0 }));
    is('bonds with room for none stay none', [none.centerBased.choices, M.resolveMaxBonds(M.settingsOf(none))], [{ bonds: true }, 0]);
    const net = loaded(M, file(under('formBond'), {}, { useBondingPhysics: true, autoBond: true }));
    is('bonds that were off, but had room', [net.centerBased.choices, net.centerBased.autoBond, M.resolveMaxBonds(M.settingsOf(net))], [{ attraction: true, motion: 'static' }, false, 4]);
    // Old files say less.
    const bare = cfg => loaded(M, modelOf(under('formBond'), { centerBased: { enabled: true, maxAgents: 50, maxBonds: 4, ...cfg } }));
    is('without a profile: the old physics', [on(M, bare({ growthRate: 0.1 })), bare({ growthRate: 0.1 }).centerBased.choices], ['force physics growth', { collision: 'soft', attraction: true, springs: true, growth: true }]);
    is('without a profile, only the rules', [on(M, bare({ customForcesOnly: true })), bare({ customForcesOnly: true }).centerBased.choices], ['static data', {}]);
    is('nothing old stays in the open model', Object.keys(bare({ customForcesOnly: true, useBondingPhysics: false })
      .centerBased).sort(), ['choices', 'enabled', 'maxAgents', 'maxBonds']);
    is('a model of the app keeps its choices', loaded(M, auto(nothing, { motion: 'velocity' })).centerBased.choices, { motion: 'velocity' });
    // Saved and loaded, with rules that bring nothing, that bring everything, and with an error in them.
    const broken = machine({ broken: true, defs: { while: 4 }, inputs: [{ name: 'x', kind: 'agentCount', among: 'bonded' }] }), bad = [];
    const rules = [[nothing, {}], [g => { under('applyForce')(g); let at = g.nodes[1].id; for (const t of ['formBond', 'divideAgent']) { const n = g.node(t); g.wire('flow', [at, 'next'], n, 'do'); at = n; } }, {}], [RUN(STEP), broken]];
    const made = [
      [{}], [{ motion: 'static' }], [{ motion: 'velocity' }], [{ motion: 'force' }], [{ bonds: false }], [{ bonds: true }], [{ growth: false }], [{ growth: true }],
      [{ collision: 'positional', charge: true }], // one with a force and one without
      [{ collision: 'soft', motion: 'static' }], // an old app would make it Force
      [{ springs: true }, { autoBond: true }], [{ springs: true, bonds: false }, { autoBond: true }], // springs that wait
      [{ attraction: true }, { autoBond: true }], [{ attraction: true, bonds: false, motion: 'velocity' }, { autoBond: true }], // the old exception
      [{ bonds: true }, { maxBonds: 0 }], [{}, { maxBonds: 0 }],
    ];
    for (const [r, [draw, more]] of rules.entries()) for (const [choice, cfg = {}] of made) {
      const m = auto(draw, choice, cfg, more), first = M.serializeModel(m), back = loaded(M, JSON.parse(first));
      if (JSON.stringify(M.settingsOf(back).agentCapabilities) !== JSON.stringify(M.settingsOf(m).agentCapabilities)) bad.push(['other settings', r, choice, cfg]);
      if (JSON.stringify(hand(M, back)) !== JSON.stringify(hand(M, m)) || Object.keys(back.centerBased.choices).length !== Object.keys(choice).length) bad.push(['other choices', r, choice, cfg, back.centerBased.choices]);
      if (JSON.stringify(JSON.parse(M.serializeModel(back)).centerBased) !== JSON.stringify(JSON.parse(first).centerBased)) bad.push(['another file', r, choice, cfg]);
    }
    is('saved and loaded, everything is as before, and the file too', bad.slice(0, 3), []);
    const chosen = agentTarget => { const f = saved(M, auto(nothing, {}, { agentTarget })).centerBased; return [f.agentTarget, f.automaticEngine ?? '', loaded(M, { ...auto(nothing), centerBased: f }).centerBased.agentTarget]; };
    is('the engine: Automatic stays Automatic, with the one it chose for older apps', ['auto', 'webgpu', 'js'].map(chosen), [['wasm', 'wasm', 'auto'], ['webgpu', '', 'webgpu'], ['js', '', 'js']]);
  },

  old(M, is) {
    // An app from before completes the profile of a file and knows nothing of `byHand`.
    const before = m => { const f = saved(M, m), p = M.completeProfile(f, f.centerBased); return [p.motion, p.collision, p.charge, p.bonds, p.autoBond, p.growth, f.centerBased.useBondingPhysics, f.centerBased.maxBonds]; };
    const now = m => { const c = M.settingsOf(m), p = c.agentCapabilities; return [p.motion, p.collision, p.charge, p.bonds, p.autoBond, p.growth, c.useBondingPhysics, c.maxBonds]; };
    const all = [auto(nothing), auto(under('applyForce')), auto(under('formBond'), {}, { maxBonds: 0 }), auto(under('divideAgent'), { collision: 'soft', springs: true }, { autoBond: true }), auto(under('applyForce'), { motion: 'static', bonds: false, growth: false }), auto(under('createAgent')), auto(nothing, { collision: 'positional', bonds: true })];
    is('gets the same settings', all.map(before), all.map(now));
    is('springs, before there is a rule', on(M, { ...M.buildArchetypeModel('tissue'), agentGraphNodes: [], agentGraphEdges: [] }), 'force physics');
    is('each card, and what is by hand on it', ['particles', 'flocking', 'tissue', 'gra', 'caOnAgents'].map(id => { const m = M.buildArchetypeModel(id); return [on(M, m), hand(M, m).length]; }), [['force', 0], ['force', 0], ['force physics growth', 0], ['force physics', 0], ['static', 0]]);
  },

  models(M, is) {
    const files = readdirSync(join(ROOT, 'public/models')).filter(f => f.endsWith('.gcaproj')).map(f => [f.replace('.gcaproj', ''), JSON.parse(readFileSync(join(ROOT, 'public/models', f), 'utf8'))]).filter(([, m]) => m.topologyMode?.agents);
    const told = Object.fromEntries(files.map(([name, m]) => { const x = loaded(M, m), h = hand(M, x); return [name, on(M, x) + (h.length > 0 ? `, by hand: ${h}` : '')]; }));
    is('each of them', told, Object.fromEntries(Object.keys(told).map(k => [k, MODELS[k] ?? 'not in the table'])));
    is('and all of the table', Object.keys(MODELS).filter(k => !(k in told)), []);
    const twice = files.filter(([, m]) => { const a = M.serializeModel(loaded(M, m)); return a !== M.serializeModel(loaded(M, JSON.parse(a))); });
    is('saved twice, the same text', twice.map(([name]) => name), []);
  },

  memory(M, is) {
    const gates = (draw, choices) => Object.entries(M.resolveAgentFieldGates(auto(draw, choices))).filter(([, v]) => v).map(([k]) => k);
    is('fields only for what is used', [gates(nothing), gates(read('getAge', 'age')), gates(under('setTargetRadius')), gates(under('setAgentRadius')), gates(under('setAgentSprite')), gates(read('neighbourDensity', 'density')), gates(nothing, { collision: 'soft' })], [[], ['age'], ['targetRadius'], ['targetRadius'], ['sprites'], ['density'], ['density']]);
    is('growth off by hand: the radius to grow to is still written', gates(under('setTargetRadius'), { growth: false }), ['targetRadius']);
    // Nodes that no event runs have no memory, and must not be missed by any engine.
    const loose = auto(g => { under('setVelocity')(g); for (const [t, out] of [['getAge', 'age'], ['neighbourDensity', 'density'], ['getBondDegree', 'degree']]) g.node('setAttribute', { attributeId: 'n' }, { value: [g.node(t), out] }); ['setTargetRadius', 'formBond', 'divideAgent', 'setAgentSprite', 'applyForce'].forEach(t => g.node(t)); });
    const errors = m => ['js', 'wasm', 'webgpu'].map(agentTarget => JSON.stringify(M.compileAll({ ...m, centerBased: { ...m.centerBased, agentTarget } }), (k, v) => (v instanceof Uint8Array ? v.length : v)).match(/"error":"[^"]+"/g) ?? []).flat().filter(e => !/No nodes in graph|no Generation Step node/.test(e));
    is('loose nodes compile on every engine', errors(loose), []);
  },

  causes(M, is) {
    /** The sentences; `*` for one that follows from an edit of something else. */
    const why = (a, b) => M.rebuildCauses(M.withAgentSettings(a), M.withAgentSettings(b)).map(x => x.text + (x.follows ? ' *' : ''));
    const base = { attributes: [attribute('heat', 'float')], mappings: [{ id: 'v', name: 'Look', isAttributeToColor: true }], neighborhoods: [{ id: 'h', name: 'Moore', coords: [[0, 1]] }], indicators: [{ id: 'i', name: 'Hot', kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation' }], topologyMode: { gridCells: true, agents: true } };
    const plain = auto(nothing, {}, {}, base), then = (draw, choices, cfg) => auto(draw, choices, cfg, base), of = change => ({ ...plain, ...change }), prop = change => of({ properties: { ...plain.properties, ...change } });
    const both = (...types) => g => { let at = [g.node(STEP), 'do']; for (const t of types) { const n = g.node(t); g.wire('flow', at, n, 'do'); at = [n, 'next']; } };
    const pushed = then(under('applyForce')), steered = then(under('setVelocity'));
    is('motion', [why(plain, pushed), why(pushed, steered), why(steered, plain), why(plain, steered)], [['Motion becomes Force, because of Apply Force. *'], ['Motion becomes Velocity, as nothing pushes or pulls the agents any more. *'], ['Motion becomes Static, as no rule moves the agents any more. *'], ['Motion becomes Velocity, because of Set Velocity. *']]);
    is('motion from the menu, and back', [why(pushed, then(under('applyForce'), { motion: 'static' })), why(then(under('applyForce'), { motion: 'static' }), pushed), why(then(nothing, { motion: 'force' }), plain)], [['Motion becomes Static, set by hand.'], ['Motion becomes Force, because of Apply Force.'], ['Motion becomes Static, as no rule moves the agents.']]);
    is('fixed at what it is', why(pushed, then(under('applyForce'), { motion: 'force' })), []);
    is('several reasons', why(plain, then(both('applyForce', 'applyForceToAgent'), { charge: true })), ['Motion becomes Force, because of Apply Force and 2 more. *', 'The agents near each agent are counted now for the physics.']);
    is('a velocity that Momentum erases', why(steered, then(both('setVelocity', 'applyForce'), {}, { momentum: 0 })), ['Motion becomes Force, because of Apply Force. Momentum is 0, so Set Velocity does nothing: raise Momentum to keep the velocity. *']);
    const tied = then(under('formBond'));
    is('bonds, with the queue for them', [why(plain, tied), why(tied, plain), why(tied, then(under('formBond'), { bonds: false })), why(plain, then(nothing, { springs: true }))], [['Agents can have bonds now, up to 4, because of Form Bond. *'], ['Agents have no bonds any more, as no rule needs them. *', ], ['Agents have no bonds any more, set by hand.'], ['Motion becomes Force, because of Springs. *', 'Agents can have bonds now, up to 4, because of Springs. *']]);
    is('the queue alone, and its numbers', [why(then(under('forEachBond')), then(both('forEachBond', 'breakBond'))), why(tied, then(under('formBond'), {}, { maxBonds: 6 })), why(tied, then(under('formBond'), {}, { bondRequestDepth: 3 }))], [['Rules make or break bonds now, because of Break Bond. *'], ['Max bonds / agent becomes 6.'], ['Bond requests / agent / step becomes 3.']]);
    is('growth and what is kept for each agent', [why(plain, then(under('setTargetRadius'))), why(plain, then(under('setAgentRadius'))), why(plain, then(read('getAge', 'age'))), why(plain, then(under('setAgentSprite'))), why(plain, then(read('neighbourDensity', 'value')))],
      [['Agents grow now, because of Set Target Radius. *'], ['The size of agents changes now, because of Set Radius (by ID). *'], ['Agents count their age now, because of Get Age. *'], ['Agents can have sprites now, because of Set Sprite. *'], ['The agents near each agent are counted now, because of Neighbor Density. *']]);
    const acts = machine({ defs: { while: 4 } }), g = graph('acts');
    g.wire('flow', [g.node('macroInput'), 'do'], g.node('applyForce'), 'do');
    is('from an action of a diagram', why(auto(RUN(STEP), {}, {}, machine({ defs: { while: 4 } })), auto(RUN(STEP), {}, {}, { ...acts, macroDefs: [{ ...acts.macroDefs[0], nodes: g.nodes, edges: g.edges }] })), ['Motion becomes Force, because of Apply Force. *']);
    is('from a formula', why(auto(RUN(STEP), {}, {}, machine({ inputs: [{ name: 'x', kind: 'attribute' }] })), auto(RUN(STEP), {}, {}, machine({ inputs: [{ name: 'x', kind: 'agentCount', among: 'bonded' }] }))), ['Agents can have bonds now, up to 4, because of the arrow "a → b". *']);
    is('the layers and the sizes', [of({ topologyMode: { gridCells: false, agents: true } }), of({ topologyMode: { gridCells: true, agents: false } }), of({ centerBased: { ...plain.centerBased, maxAgents: 70 } }), of({ centerBased: { ...plain.centerBased, agentUpdateMode: 'sync' } }), prop({ gridWidth: 9 }), prop({ dimension: '3d', gridDepth: 5 })].map(b => why(plain, b)),
      [['The cell grid is switched off.'], ['Agents are switched off.'], ['Max agents becomes 70.'], ['The agents are updated synchronously now.'], ['The size becomes 9 × 45.'], ['The size becomes 60 × 45 × 5.']]);
    is('how cells run', [prop({ boundaryTreatment: 'constant' }), prop({ updateMode: 'asynchronous' }), prop({ asyncScheme: 'cyclic' }), prop({ skipIsolatedEmpty: { enabled: true } }), of({ variegatedCells: { enabled: true, sourceAttributeId: 'heat' } })].map(b => why(plain, b)),
      [['The boundary becomes Constant.'], ['The cells are updated asynchronously now.'], ['The update scheme becomes Cyclic.'], ['The settings of Skip Isolated Empty Cells changed.'], ['The setup of the variegated cells changed.']]);
    const more = [attribute('a', 'float'), attribute('b', 'float'), attribute('c', 'float')];
    is('the lists', [of({ attributes: [...plain.attributes, ...more] }), of({ attributes: [] }), of({ attributes: [{ ...plain.attributes[0], type: 'integer' }] }), of({ agentAttributes: [...plain.agentAttributes, more[0]] }), of({ bondAttributes: [more[0]] }), of({ neighborhoods: [{ ...plain.neighborhoods[0], coords: [[1, 1]] }] }), of({ mappings: [] }), of({ indicators: [] })].map(b => why(plain, b)),
      [['New attributes: “a”, “b” and 1 more.'], ['Removed attribute: “heat”.'], ['Changed attribute: “heat”.'], ['New agent attribute: “a”.'], ['New bond attribute: “a”.'], ['Changed neighborhood: “Moore”.'], ['Removed mapping: “Look”.'], ['Removed indicator: “Hot”.']]);
    is('another order', why(of({ attributes: more }), of({ attributes: [more[1], more[0], more[2]] })), ['The order of the attributes changed.']);
    const looks = useGlyph => ({ graphNodes: [{ id: 's', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'setCellLooks', config: { mappingId: 'v', useGlyph } } }] });
    is('glyphs', [why(of(looks(false)), of(looks(true))), why(of(looks(true)), plain)], [['Cells show glyphs now, because of Set Cell Looks. *'], ['No rule shows glyphs in the cells any more. *']]);
    is('another engine: chosen, and not', [M.rebuildCauses(M.withAgentSettings(plain), M.withAgentSettings(prop({ engine: 'wasm', useWasm: true }))), M.rebuildCauses(M.withAgentSettings(plain), M.withAgentSettings(plain), 'webgpu js')].map(l => l.map(x => x.text + (x.follows ? ' *' : ''))),
      [['The cells run on WebAssembly now, no longer on Debug / Reference (JS).'], ['The cells run on Debug / Reference (JS) now, no longer on WebGPU. *']]);
    is('what a run goes on with', [of({ attributes: [{ ...plain.attributes[0], name: 'warmth', description: 'x', max: 3 }] }), of({ centerBased: { ...plain.centerBased, momentum: 0.2, drag: 3 } }), of({ indicators: [{ ...plain.indicators[0], name: 'x' }] }), then(under('killAgent')), { ...plain }].map(b => why(plain, b)), [[], [], [], [], []]);
  },
  engines(M, is) {
    const asked = go => { globalThis.__asked = 0; go(); return globalThis.__asked; };
    const answer = g => [g.wasm, g.webgpu].join(), raw = m => [M.isAgentGraphWasmSupported(m), M.isAgentGraphWebGPUSupported(m)].join();
    const included = name => loaded(M, JSON.parse(readFileSync(join(ROOT, 'public', 'models', `${name}.gcaproj`), 'utf8')));
    const engine = (m, e) => ({ ...m, properties: { ...m.properties, engine: e }, centerBased: { ...m.centerBased, agentTarget: e } });
    // Everybody who asks after an edit: the panels, the simulator, the error of the rules, the worker.
    const everybody = m => {
      const settled = M.withAgentSettings(m), runs = M.withPipelineModel(m);
      M.resolveEngines(m); M.diagnoseTargets(m); M.diagnoseTargets(settled); M.ruleErrorOf(m); M.resolveEngines(runs); M.agentGates(runs);
    };
    // Lists that only compiling can count; a graph; 3D. Auto writes the engine into the model for the worker.
    const models = ['Organism', 'Growing Graphs', 'Morphogenesis - 3D Tissue'].map(included);
    is('once after each edit, whoever asks', models.flatMap(m => ['auto', 'wasm'].map(e => { const edited = engine(m, e); return asked(() => everybody(edited)); })), Array(6).fill(2));
    is('the same answer as the compilers get', models.flatMap(m => ['auto', 'js', 'wasm', 'webgpu'].map(e => { const edited = engine(m, e), runs = M.withPipelineModel(edited); return [edited, M.withAgentSettings(edited), runs].every(x => answer(M.agentGates(x)) === raw(runs)); })), Array(12).fill(true));
    is('without a graphics card', models.map(m => { const edited = engine(m, 'webgpu'); try { M.setGpuAvailable(false); return answer(M.agentGates(M.withPipelineModel(edited))) === raw(edited); } finally { M.setGpuAvailable(true); } }), Array(3).fill(true));
    // An edit that takes the rules off both engines, in each place where rules are; back; loaded again.
    const lists = (g, from, port, n) => { let at = [from, port]; for (let k = 0; k < n; k++) { const each = g.node('forEachInArray', {}, { array: [g.node('getNearbyAgents', { _port_radius: `${3 + k}` }), 'agents'] }); g.wire('flow', at, each, 'do'); at = [each, 'next']; } };
    const inMacro = n => { const g = graph('m'), start = g.node('macroInput'); lists(g, start, 'do', n); return [{ id: 'm', name: 'm', nodes: g.nodes, edges: g.edges, exposedInputs: [{ portId: 'do', label: 'do', kind: 'flow', category: 'flow', dataType: 'any', internalNodeId: start, internalPortId: 'do' }], exposedOutputs: [] }]; };
    const inDiagram = n => { const d = machine({ inputs: [{ name: 'x', kind: 'attribute', attributeId: 'n' }], defs: { while: 4 } }), g = graph('d'); lists(g, g.node('macroInput'), 'do', n); return { ...d, macroDefs: [{ ...d.macroDefs[0], nodes: g.nodes, edges: g.edges }] }; };
    const rules = n => auto(g => lists(g, g.node(STEP), 'do', n));
    const macro = auto(g => use(g, [g.node(STEP), 'do'], 'm'), {}, {}, { macroDefs: inMacro(1) }), diagram = auto(RUN(STEP), {}, {}, inDiagram(1));
    is('the rules of these have no error', [macro, diagram].map(m => M.ruleErrorOf(m)), ['', '']);
    const places = { rules: [rules(1), m => ({ ...m, agentGraphNodes: rules(8).agentGraphNodes, agentGraphEdges: rules(8).agentGraphEdges })], macro: [macro, m => ({ ...m, macroDefs: inMacro(8) })], diagram: [diagram, m => ({ ...m, macroDefs: inDiagram(8).macroDefs })] };
    is('after an edit, an undo and a load', Object.entries(places).map(([place, [before, edit]]) => {
      const after = edit(before), said = m => { everybody(m); return answer(M.agentGates(M.withPipelineModel(m))); };
      return `${place} ${[before, after, before, loaded(M, after), after].map(said).join(' ')}`;
    }), Object.keys(places).map(p => `${p} true,true false,false true,true false,false false,false`));
  },
};

const SETTINGS = 'model/agentSettings.ts';
const breaks = (section, hits, what, file, from, to) => ({ section, hits, what, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('file', 'the engine: Automatic', 'a file does not say that the engine is Automatic', SETTINGS, "{ agentTarget: 'auto' as const }", '{}'),
  breaks('rules', 'forces', 'a force to others is no force', SETTINGS, "'applyForceToAgent', 'applyForceToAgents'", "'x'"),
  breaks('rules', 'physics with forces', 'charge needs no force', SETTINGS, 'charge: choices.charge, springs', 'springs'),
  breaks('rules', 'the outputs of the step', 'an output counts without a use', SETTINGS, "feeds('output_value_myAge')", 'true'),
  breaks('rules', 'a census', 'every census is of bonds', SETTINGS, "&& config.source !== 'nearby'", ''),
  breaks('rules', 'a division', 'a division does not grow', SETTINGS, "type === 'setTargetRadius' || type === 'divideAgent'", "type === 'setTargetRadius'"),
  breaks('diagram', 'the same with an error', 'diagrams as the compilers see them', 'model/ruleScan.ts', '    if (!d) return;', "    if (!d || d.arrows.some(a => a.id === 'lost')) return;"),
  breaks('diagram', 'and the same memory', 'the queue of what compiles', 'compiler/bondRequestQueue.ts', 'runningNodes(model)', "(model.agentAttributes?.some(a => a.diagram?.arrows.some(x => x.id === 'lost')) ? [] : runningNodes(model))"),
  breaks('hand', 'against the rules', 'by hand only adds', SETTINGS, 'hand ?? automatic', 'automatic || hand'),
  breaks('hand', 'room for bonds', 'no room', SETTINGS, '? CENTER_BASED_DEFAULTS.maxBonds : cfg.maxBonds', '? 0 : cfg.maxBonds'),
  breaks('hand', 'but none by hand', 'room also by hand', SETTINGS, 'roomForBonds(cfg, bonds.byHand)', 'roomForBonds(cfg, false)'),
  breaks('hand', 'numbers of bonds', 'only the bonds that there are', SETTINGS, 'if (!cfg || cfg.choices?.bonds !== undefined)', 'if (cfg)'),
  breaks('hand', 'keeps the object', 'a new object each time', SETTINGS, 'if (before && ', 'if (!before && '),
  breaks('file', 'what they do not give', 'everything becomes automatic', SETTINGS, 'else if (stored.motion !== settle(model, choices).motion.automatic) choices.motion = stored.motion;', ''),
  breaks('file', 'bonds with room for none', 'the room is not looked at', SETTINGS, '(on && room)', 'on'),
  breaks('file', 'bonds that were off, but had room', 'without the old exception', SETTINGS, " || (attractionInFile(file) && !!autoBond), room", ', room'),
  breaks('file', 'saved and loaded', 'what is by hand is not written', SETTINGS, '...(byHand.length > 0 ? { byHand } : {}),', ''),
  breaks('file', 'saved and loaded', 'springs without bonds are lost', SETTINGS, "{ springs: true } : {}),\n  };", '{} : {}),\n  };'),
  breaks('file', 'saved and loaded', 'by hand after making it fit', SETTINGS, 'raw.motion ?? stored.motion', 'stored.motion'),
  breaks('old', 'gets the same settings', 'only the choices are written', SETTINGS, '    ...cfg,\n    ...(cfg.searchBins', '    enabled: true,\n    ...(cfg.searchBins'),
  breaks('models', 'each of them', 'the springs of a file are lost', SETTINGS, "springs = stored.bonds === 'physics' || !!kept", 'springs = !!kept'),
  breaks('causes', 'motion', 'Motion is not looked at', 'simulator/rebuildCauses.ts', 'motionModeCode(a.centerBased) !== motionModeCode(b.centerBased) ||', ''),
  breaks('causes', 'from the menu', 'a choice counts as following', 'simulator/rebuildCauses.ts', 'follows: !chosen });', 'follows: true });'),
  breaks('causes', 'the lists', 'attributes of bonds are missing', 'simulator/rebuildCauses.ts', '!attrsStructurallyEqual(a.bondAttributes ?? [], b.bondAttributes ?? [])', 'false'),
  breaks('causes', 'another engine', 'engines are missing', 'simulator/rebuildCauses.ts', 'let needed = startedEngines !== enginesKey(model);', 'let needed = false;'),
  breaks('causes', 'what a run goes on with', 'any edit counts', 'simulator/rebuildCauses.ts', 'if (a.type !== b.type) return false;', 'if (a.type !== b.type || a.name !== b.name) return false;'),
  breaks('engines', 'once after', 'the model for the worker is asked again', 'model/engineResolution.ts', 'if (r.agents) gates.set(out, agentGates(model));', ''),
  breaks('engines', 'once after', 'Diagnostics asks about a copy', 'model/targetDiagnosis.ts', 'agentGates(saved)', 'agentGates(model)'),
  breaks('engines', 'after an edit', 'the answer belongs to the graph, not to the model', 'model/engineResolution.ts', 'const settled = withAgentSettings(model);\n  let known = gates.get(settled);', 'const settled = withAgentSettings(model);\n  const key = settled.agentGraphNodes as unknown as CAModel;\n  let known = gates.get(key);\n  if (!known) gates.set(key, known = { wasm: isAgentGraphWasmSupported(settled), webgpu: isAgentGraphWebGPUSupported(settled) });'),
  breaks('memory', 'fields only', 'fields for loose nodes', 'model/ruleScan.ts', 'all: nodesRunBy(nodes.filter(r => starts(r.data?.nodeType) === when), nodes, edges)', "all: when === 'often' ? [...nodes, { id: 'z', data: { nodeType: 'getAge' } }] : []"),
];

let problems = 0;
const M = await load();
for (const [name, section] of Object.entries(sections)) section(M, (what, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  if (!good) problems++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}: ${what}${good ? '' : ` — ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
});
for (const c of process.argv.includes('--no-controls') ? [] : CONTROLS) {
  const hits = [];
  try {
    sections[c.section](await load(c.edits), (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) hits.push(what); });
  } catch (e) { hits.push(`stopped: ${e.message}`); }
  const good = hits.some(h => h.includes(c.hits));
  if (!good) problems++;
  console.log(`${good ? '  ok ' : 'FAIL '} control: ${c.what} ⇒ ${good ? hits.join('; ') : `nothing notices (${hits})`}`);
}
rmSync(dir, { recursive: true, force: true });
console.log(problems === 0 ? 'AGENT SETTINGS ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
