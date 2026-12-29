// WHAT PROPERTIES › AGENTS SHOWS DOES SOMETHING, AND WHAT IT HIDES DOES NOT (src/model/agentEffects.ts).
//
// WHY THIS EXISTS: the panel shows a number only while the engine reads it. A number that is hidden
// and still counts could not be changed any more, and one that is shown and does nothing misleads.
// Reading the engine is not enough to know which is which, so each number is changed in models that
// use physics and motion differently, and the runs of the worker are compared (JavaScript).
//
//   numbers -- each number, in each model: another value gives another run if, and only if, it is shown
//   step    -- the time step at its limit: the stiffness that counts although it is off is named
//   lost    -- what does nothing because of a value set by hand, against a list written by hand
//   uses    -- what else the rules use
//   steps   -- a step of the pipeline that is on changes the run when it is taken away, an idle one does not
//   owners  -- each number in use belongs to a step that reads it, and the panel shows each step's numbers once
//   rounds  -- growth and age are the same with one round and with three
//   Z       -- NEGATIVE CONTROLS, always run.
//
// Run from the repo root:  node scripts/verify-agent-effects.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { attribute, graph, modelOf, STEP } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), dir = mkdtempSync(join(tmpdir(), 'agent-effects-'));
const VPL = './src/modeler/vpl/compiler/';
const ENTRY = `import './src/simulator/engine/sim.worker.ts';
export { compileAgentGraph } from '${VPL}compile.ts';
export { bondReqSlotsForModel } from '${VPL}bondRequestQueue.ts';
export { agentGraphReadsEngineDensity } from '${VPL}densityExpand.ts';
export { resolveAgentFieldGates } from './src/model/agentFieldGating.ts';
export { numbersInUse, ownerOf, lowNumbers, hiddenStiffness, withoutEffect, otherUses } from './src/model/agentEffects.ts';
export { withAgentSettings } from './src/model/agentSettings.ts';
export { whyText } from './src/model/ruleNames.ts';
export { describeGenerationPipeline } from './src/model/generationPipeline.ts';
export { chargeMaxDistOf } from './src/model/centerBased.ts';`;
let bundles = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    banner: { js: 'const said = [], self = { postMessage: m => { said.push(m); } }; export { said, self as worker };' },
    plugins: [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /src[\\/].*\.ts$/ }, ({ path }) => {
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

// --- the models ------------------------------------------------------------------
/** Nodes one after the other under the step. */
function rules(...parts) {
  return g => {
    let at = [g.node(STEP), 'do'];
    const then = (type, config, inputs) => { const id = g.node(type, config, inputs); g.wire('flow', at, id, 'do'); at = [id, 'next']; return id; };
    const when = (x, op, y, inside) => { const id = then('conditional', {}, { condition: [g.node('statement', { operation: op, compareType: 'numerical' }, { x, y }), 'result'] }), after = [id, 'next']; at = [id, 'then']; inside(); at = after; };
    const calc = (expression, a) => [g.node('expression', { expression, visibleCount: 2 }, { a }), 'result'];
    parts.forEach(p => p({ g, then, when, calc, me: [g.node('getSelfHandle'), 'handle'], now: [g.node('getGeneration'), 'value'] }));
  };
}
const push = ({ then, calc, me }) => then('applyForce', {}, { fx: calc('sin(a)', me), fy: calc('cos(a * 2)', me) });
const steer = ({ then, calc, me }) => then('setVelocity', {}, { vx: calc('sin(a) / 3', me), vy: calc('cos(a) / 3', me) });
const count = ({ g, then }) => then('setAttribute', { attributeId: 'n' }, { value: [g.node('neighbourDensity'), 'value'] });
/** Two bonds in the same step, to the next agents. */
const tie = ({ then, when, calc, me, now }) => when(now, '<', 2, () => [1, 2].forEach(k => then('formBond', {}, { targetAgent: calc(`(a + ${k}) % 24`, me), restLength: 0.5 })));
const split = ({ then, when, calc, me, now }) => when(calc('a % 5', me), '==', 0, () => when(now, '==', 4, () => then('divideAgent', {}, { asymmetry: 0.5 })));
/** Agents that overlap: the first ones just touch. */
const crowd = ({ then, when, calc, me, now }) => when(now, '<', 2, () => then('setAgentRadius', {}, { agentId: me, radius: calc('1.2 + a / 60', me) }));
const swell = ({ then, calc, me }) => then('setTargetRadius', {}, { radius: calc('1 + a / 20', me) });

const CFG = { maxAgents: 60, maxBonds: 6, seedCount: 24, seedPattern: 'compact', defaultRadius: 0.8, timeStep: 0.02, momentum: 0.5, drag: 1, maxSpeed: 0.3, repulsionStiffness: 2, bondStiffness: 1.5, adhesionStiffness: 1, interactionRange: 1.6,
  chargeStrength: -3, chargeMaxDist: 6, growthRate: 0.03, formDistance: 1.2, breakDistance: 1.25, positionalIterations: 2, layoutIterations: 1, bondRequestDepth: 8, bondRestLength: 1 };
/** Another value for each. The largest number of agents is not here: it counts when it is reached. */
const OTHER = { maxBonds: 1, bondRequestDepth: 1, layoutIterations: 3, seedCount: 20, defaultRadius: 0.9, momentum: 0.1, maxSpeed: 0.0005, timeStep: 0.04, drag: 2, growthRate: 0.01, repulsionStiffness: 1, positionalIterations: 6, adhesionStiffness: 2.5,
  interactionRange: 3, chargeStrength: -8, chargeMaxDist: 2.5, chargeTheta: 1.5, bondStiffness: 0, formDistance: 1.6, breakDistance: 1.05, bondRestLength: 2 };
/** [name, rule, choices, settings]: each for another reason that a number counts or does not. */
const MODELS = [
  ['pushed', rules(push), {}],
  ['with a velocity', rules(steer), {}],
  ['nothing moves', rules(), {}],
  ['soft collision', rules(crowd), { collision: 'soft' }],
  ['soft, range below 1', rules(crowd), { collision: 'soft' }, { interactionRange: 0.8 }],
  ['hard collision, nothing moves', rules(crowd), { collision: 'positional' }],
  ['only attraction', rules(), { attraction: true }],
  ['neighbors counted, nothing moves', rules(count), {}],
  ['charge', rules(), { charge: true }],
  ['charge of all', rules(), { charge: true }, { chargeRange: 'global', chargeMaxDist: 9 }],
  ['springs by distance', rules(), { springs: true }, { autoBond: true }],
  ['springs by distance, static by hand', rules(({ then, calc, me }) => then('setAgentPosition', {}, { agentId: me, x: calc('30 + (a % 5) * 1.9 + sin(a) / 10', me), y: calc('20 + floor(a / 5) * 1.8', me) })), { springs: true, motion: 'static' }, { autoBond: true }],
  ['springs, no bonds by hand', rules(push), { springs: true, bonds: false }, { autoBond: true }],
  ['all physics, velocity by hand', rules(steer, tie), { collision: 'soft', attraction: true, charge: true, springs: true, motion: 'velocity' }],
  ['bonds of the rule', rules(tie, push), {}],
  ['bonds and division', rules(tie, push, split), {}],
  ['division without bonds', rules(push, split), {}],
  ['growth', rules(swell), {}],
  ['growth off by hand', rules(swell), { growth: false }],
  ['no seeds', g => { rules(push)(g); const made = g.node('createAgent', {}, { x: 9, y: 9 }); g.wire('flow', [g.node('agentInit'), 'do'], made, 'do'); g.wire('flow', [made, 'next'], g.node('addAgentToWorld', {}, { handle: [made, 'handle'] }), 'do'); }, {}, { seedPattern: 'none' }],
];

// --- a run -----------------------------------------------------------------------
const pause = ms => new Promise(done => setTimeout(done, ms));
let requests = 0;
/** Everything the agents are after `steps` generations. */
async function run(M, raw, steps = 10) {
  const model = M.withAgentSettings(raw), { said, worker } = M, tell = data => worker.onmessage({ data });
  const until = async is => { for (let t = 0; !is(); t++) { if (t > 2000) throw new Error(`no answer: ${said.map(m => m.message ?? m.type).slice(-3)}`); await pause(0); } };
  let s = 7;
  Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const js = M.compileAgentGraph(model.agentGraphNodes, model.agentGraphEdges, model, 0), p = model.properties;
  if (js.error) throw new Error(js.error);
  said.length = 0;
  tell({
    type: 'init', width: p.gridWidth, height: p.gridHeight, depth: 1, attributes: [], agentAttributes: model.agentAttributes, bondAttributes: [], neighborhoods: [], boundaryTreatment: 'torus', updateMode: 'synchronous', stepCode: '',
    inputColorCodes: [], outputMappingCodes: [], stopMessages: [], activeViewer: '', interactionTables: [], indicators: [], viewerIds: {}, useWasm: false, useWebGPU: false, hasGlyphs: false, agents: true, gridCells: false,
    centerBased: model.centerBased, agentBehaviourCode: js.behaviourCode, agentInitCode: js.initCode, agentPeriodicCodes: js.periodicCodes, agentDivisionCode: js.divisionCode, agentOutputMappingCodes: [], agentInputMappingCodes: [],
    agentBondReqSlots: M.bondReqSlotsForModel(model), agentFieldGates: M.resolveAgentFieldGates(model), agentDividePartitions: js.dividePartitions, agentUsesDensity: M.agentGraphReadsEngineDensity(model), agentTarget: 'js',
  });
  tell({ type: 'setRngSeed', seed: 5 });
  const answer = async m => { const reqId = ++requests; tell({ ...m, activeViewer: '', reqId }); await until(() => said.some(x => x.type === 'stepped' && x.reqId === reqId)); };
  await answer({ type: 'reset' });
  await answer({ type: 'step', count: steps });
  tell({ type: 'getState' });
  await until(() => said.some(x => x.type === 'state'));
  const error = said.find(m => m.type === 'error');
  if (error) throw new Error(error.message);
  const a = said.findLast(m => m.type === 'state').agents, n = a.highWater, list = (b, T = Float64Array) => [...new T(b)].slice(0, n), bonds = list(a.bondCount, Int32Array);
  return JSON.stringify([a.liveCount, list(a.x), list(a.y), list(a.radius), bonds, list(a.attrs.n.buffer, Int32Array)]);
}
const make = ([, rule, choices, cfg = {}], change = {}) => modelOf(rule, { centerBased: { enabled: true, ...CFG, ...cfg, ...change, choices } });

// --- the checks -------------------------------------------------------------------
async function numbers(M, only) {
  const bad = [];
  for (const m of MODELS) {
    if (only && !only.includes(m[0])) continue;
    const plain = make(m), shown = M.numbersInUse(plain), was = await run(M, plain);
    for (const [k, v] of Object.entries(OTHER)) {
      if (k === 'defaultRadius' && plain.centerBased.seedPattern === 'none') continue; // only the brush reads it
      const changes = (await run(M, make(m, { [k]: v }))) !== was;
      if (changes !== shown.has(k)) bad.push(`${m[0]}: ${k} ${changes ? 'counts, and is not shown' : 'is shown, and does nothing'}`);
    }
  }
  return bad;
}
async function step(M) {
  const REPELS = 'repulsionStiffness although ', BONDS = 'bondStiffness although ';
  const bad = [], at = (rule, choices, cfg = {}) => ['', rule, choices, { timeStep: 0.5, ...cfg }];
  for (const [name, m, want] of [
    ['nothing is on', at(rules(push), {}), [REPELS + 'Collision is off', BONDS + 'Springs are off']],
    ['soft collision is on', at(rules(push), { collision: 'soft' }), [BONDS + 'Springs are off']],
    ['hard collision', at(rules(push), { collision: 'positional' }), [REPELS + 'Collision is Hard', BONDS + 'Springs are off']],
    ['springs that wait for bonds', at(rules(push), { collision: 'soft', springs: true, bonds: false }), [BONDS + 'Bonds are set by hand to None']],
    ['springs without room for a bond', at(rules(push), { collision: 'soft', springs: true, bonds: true }, { maxBonds: 0 }), [BONDS + 'Max bonds / agent is 0']],
    ['all of it on', at(rules(push), { collision: 'soft', springs: true }), []],
    ['static by hand: no time step either', at(rules(push), { collision: 'positional', springs: true, motion: 'static' }), []],
    ['a step that is small enough', at(rules(push), {}, { timeStep: 0.05 }), []],
    ['without forces there is no time step', at(rules(steer), {}), []],
    ['division weighs the bonds, so it is shown', at(rules(tie, push, split), {}), [REPELS + 'Collision is off']],
  ]) {
    const idle = M.hiddenStiffness(make(m)), got = idle.map(x => `${x.number} although ${M.whyText(make(m), x.although)}`), was = await run(M, make(m));
    if (got.join() !== want.join()) bad.push(`${name}: names ${got.join() || 'nothing'}, not ${want.join() || 'nothing'}`);
    for (const { number: k } of idle) if ((await run(M, make(m, { [k]: 0 }))) === was) bad.push(`${name}: without ${k} the run is the same`);
  }
  const charge = make(['', rules(), { charge: true }, { chargeMaxDist: undefined, bondRestLength: 1.5 }]);
  if (M.chargeMaxDistOf(charge.centerBased) !== 12) bad.push('the cutoff that is shown does not follow the rest length');
  return bad;
}
/** Models for the steps: with a number of 0, or a value by hand that leaves physics out. */
const STEP_MODELS = [
  ['soft, repulsion 0', rules(crowd), { collision: 'soft' }, { repulsionStiffness: 0 }],
  ['only attraction, strength 0', rules(), { attraction: true }, { adhesionStiffness: 0 }],
  ['attraction with a range of 1', rules(crowd), { attraction: true }, { interactionRange: 1 }],
  ['charge 0', rules(), { charge: true }, { chargeStrength: 0 }],
  ['springs by distance, stiffness 0', rules(crowd), { springs: true, motion: 'force' }, { autoBond: true, bondStiffness: 0 }],
  ['springs 0, a bond with its own', rules(({ then, when, calc, me, now }) => when(now, '<', 2, () => then('formBond', {}, { targetAgent: calc('(a + 1) % 24', me), restLength: 0.5, stiffness: 1 }))), { springs: true }, { bondStiffness: 0 }],
  ['a velocity without momentum', rules(steer), { motion: 'force' }, { momentum: 0 }],
  ['growth rate 0', rules(swell), {}, { growthRate: 0 }],
  ['all physics, static by hand', rules(crowd, steer, push), { collision: 'soft', attraction: true, charge: true, springs: true, motion: 'static' }, { autoBond: true }],
];
const less = ({ [0]: name, [1]: rule, [2]: choices, [3]: cfg }, gone, more = {}) => [name, rule, Object.fromEntries(Object.entries(choices).filter(([k]) => k !== gone)), { ...cfg, ...more }];
/** The rule with nothing wired into the nodes that push or steer: forces and velocities of 0. */
const calm = rule => g => { rule(g); const quiet = new Set(g.nodes.filter(n => ['applyForce', 'setVelocity'].includes(n.data.nodeType)).map(n => n.id)); for (let i = g.edges.length; i--;) if (quiet.has(g.edges[i].target) && g.edges[i].targetHandle.startsWith('input_value')) g.edges.splice(i, 1); };
/** What a step does, taken away. */
const WITHOUT = {
  'agent.charge': m => less(m, 'charge'), 'agent.softCollision': m => less(m, 'collision'), 'agent.positional': m => less(m, 'collision'), 'agent.attraction': m => less(m, 'attraction'),
  'agent.springs': m => less(m, 'springs'), 'structural.autoBond': m => [m[0], m[1], m[2], { ...m[3], autoBond: false }],
  'agent.growth': m => [m[0], m[1], { ...m[2], growth: false }, m[3]], 'agent.yours': m => [m[0], calm(m[1]), m[2], m[3]],
};
async function steps(M, only) {
  const bad = [], seen = new Set();
  for (const m of [...MODELS, ...STEP_MODELS]) {
    if (only && !only.includes(m[0])) continue;
    const plain = make(m), was = await run(M, plain), { motion } = M.withAgentSettings(plain).centerBased.agentCapabilities;
    for (const p of M.describeGenerationPipeline(plain)) {
      if (!WITHOUT[p.id] || p.state === 'off') continue;
      seen.add(`${p.id} ${p.state}`);
      // Motion stays: agents start with a velocity. Springs also make the bonds by distance, so only the places count there.
      const [name, rule, choices, cfg] = WITHOUT[p.id](m), now = await run(M, make([name, rule, { ...choices, motion }, cfg]));
      const of = s => (p.id === 'agent.springs' ? JSON.stringify(JSON.parse(s).slice(1, 3)) : s), changes = of(now) !== of(was);
      if (changes !== (p.state === 'on')) bad.push(`${m[0]}: ${p.id} is ${p.state}, and the run is ${changes ? 'another' : 'the same'} without it`);
    }
  }
  const all = ['agent.charge', 'agent.softCollision', 'agent.attraction', 'agent.springs', 'agent.growth', 'agent.yours'].flatMap(id => [`${id} on`, `${id} idle`]);
  if (!only) bad.push(...[...all, 'agent.positional on', 'structural.autoBond on', 'structural.autoBond idle'].filter(x => !seen.has(x)).map(x => `no model has ${x}`));
  return bad;
}
function owners(M) {
  const bad = [], seen = new Set(), panel = ['AgentSettingRows', 'AgentRulesSection', 'PropertiesAgentsTab'].map(f => readFileSync(join(ROOT, 'src/modeler/panels', `${f}.tsx`), 'utf8')).join('');
  const shown = [...panel.matchAll(/<Numbers of="([^"]+)"/g)].map(m => m[1]);
  for (const m of [...MODELS, ...STEP_MODELS]) {
    const model = make(m), low = M.lowNumbers(model), list = new Map(M.describeGenerationPipeline(model).map(p => [p.id, p]));
    for (const k of M.numbersInUse(model)) {
      const id = M.ownerOf(k, model), p = list.get(id);
      seen.add(id);
      if (shown.filter(x => x === id).length !== 1) bad.push(`the panel shows the numbers of ${id} ${shown.filter(x => x === id).length} times`);
      if (id === 'forces' || (id === 'start.agents' && k === 'defaultRadius')) continue; // the group; the brush uses the radius too
      if (!p || p.state === 'off') bad.push(`${m[0]}: ${k} belongs to ${id}, which is not in the model`);
      // Below something idle there is only the number that makes it idle, and says so.
      else if (p.state === 'idle' && !p.why.every(w => 'low' in w && Object.values(low).includes(w.low))) bad.push(`${m[0]}: ${k} stands below ${id}, which does nothing: ${p.why.map(w => M.whyText(model, w))}`);
    }
  }
  for (const id of shown) if (!seen.has(id)) bad.push(`no model has numbers of ${id}`);
  // By hand: where the two numbers with more than one reader stand.
  const at = (k, ...m) => M.ownerOf(k, make(['', ...m])), want = (what, got, step) => { if (got !== step) bad.push(`${what}: ${got}`); };
  want('range with attraction', at('interactionRange', rules(count), { attraction: true }), 'agent.attraction');
  want('range with attraction that is stopped', at('interactionRange', rules(count), { attraction: true, motion: 'velocity' }), 'agent.count');
  want('range below 1', at('interactionRange', rules(crowd), { collision: 'soft' }, { interactionRange: 0.8 }), 'agent.softCollision');
  want('stiffness with springs', at('bondStiffness', rules(tie, split), { springs: true }), 'agent.springs');
  want('stiffness with springs that are stopped', at('bondStiffness', rules(tie, split), { springs: true, motion: 'velocity' }), 'structural.divide');
  return [...new Set(bad)];
}
async function rounds(M) {
  const old = ({ g, then }) => then('setAttribute', { attributeId: 'n' }, { value: [g.node('getAge'), 'value'] });
  const bad = [], after = async layoutIterations => JSON.parse(await run(M, make(['', rules(swell, old, push), {}, { layoutIterations }]), 4)); // before they have grown to the end
  const one = await after(1), three = await after(3), near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
  if (near(one[1], three[1])) bad.push('three rounds move the agents as far as one');
  if (!near(one[3], three[3])) bad.push('agents grow more with three rounds');
  if (one[5].join() !== three[5].join() || one[5][0] < 3) bad.push(`ages ${one[5][0]} and ${three[5][0]}`);
  return bad;
}
const names = reasons => reasons.map(r => r.physics ?? r.node).join(' ');
function lost(M) {
  const bad = [], all = { collision: 'soft', attraction: true, charge: true, springs: true };
  const check = (name, m, want) => {
    const got = Object.fromEntries(Object.entries(M.withoutEffect(make(m))).filter(([, r]) => r.length).map(([k, r]) => [k, names(r)]));
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}: ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };
  check('everything automatic', ['', rules(push, tie, swell, split), all], {});
  check('static, with all of it', ['', rules(push, steer), { ...all, motion: 'static' }], { motion: 'applyForce collision attraction charge springs setVelocity' });
  check('velocity', ['', rules(push, steer), { motion: 'velocity' }], { motion: 'applyForce' });
  check('force by hand, a velocity, and momentum', ['', rules(steer), { motion: 'force' }], {});
  check('force without momentum', ['', rules(push, steer), {}, { momentum: 0 }], { momentum: 'setVelocity' });
  check('hard collision needs no force', ['', rules(), { collision: 'positional', motion: 'static' }], {});
  check('no bonds', ['', rules(tie), { springs: true, bonds: false }], { bonds: 'formBond formBond springs' });
  check('no bonds: the springs pull nothing already', ['', rules(tie), { springs: true, bonds: false, motion: 'static' }], { bonds: 'formBond formBond springs' });
  check('no growth', ['', rules(swell, split), { growth: false }], { growth: 'setTargetRadius divideAgent' });
  return bad;
}
function uses(M) {
  const bad = [], under = (type, inputs = {}, config = {}) => rules(({ then }) => then(type, config, inputs));
  const check = (name, model, want) => { const got = M.otherUses(model).filter(u => u.reasons.length).map(u => u.name).join(); if (got !== want) bad.push(`${name}: ${got || 'nothing'}, want ${want || 'nothing'}`); };
  check('nothing', make(['', rules(push), {}]), '');
  check('age', modelOf(g => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node('getAge'), 'value'] }), 'do')), 'Age');
  check('division', make(['', rules(split), {}]), 'Division');
  check('death', make(['', under('killAgent'), {}]), 'Death');
  check('new agents', make(['', under('createAgent'), {}]), 'New agents');
  check('sprites', make(['', under('setAgentSprite'), {}]), 'Sprites');
  const cells = modelOf(under('secreteToField', {}, { attributeId: 'f' }), { attributes: [attribute('f', 'float')], topologyMode: { gridCells: true, agents: true } });
  check('the cell grid', cells, 'Cell grid');
  if (M.otherUses({ ...cells, topologyMode: { gridCells: false, agents: true } }).some(u => u.name === 'Cell grid')) bad.push('the cell grid is listed without cells');
  const g = graph(), seen = g.node('getAgentsInView', { headingSource: 'facing' }, { radius: 3 });
  g.use([g.node(STEP), 'do'], [seen, 'agents']);
  check('facing', { ...cells, agentGraphNodes: g.nodes, agentGraphEdges: g.edges }, 'Facing');
  return bad;
}

const EFFECTS = 'src/model/agentEffects.ts';
/** [check, only these models, what is broken, and what must be said then] */
const CONTROLS = [
  ['numbers', ['only attraction'], [EFFECTS, "force, 'adhesionStiffness', 'interactionRange'", "force, 'adhesionStiffness'"], /only attraction: interactionRange counts, and is not shown/],
  ['numbers', ['with a velocity'], [EFFECTS, "add(motion !== 'static', 'maxSpeed', 'layoutIterations')", "add(motion !== 'static', 'maxSpeed')"], /layoutIterations counts/],
  ['numbers', ['bonds and division'], [EFFECTS, "(room && runningNodes(model).some(n => n.type === 'divideAgent'))", 'false'], /bondStiffness counts/],
  ['numbers', ['soft collision'], [EFFECTS, "cbNum(cfg, 'interactionRange') < 1", 'true'], /soft collision: interactionRange is shown, and does nothing/],
  ['numbers', ['charge of all'], [EFFECTS, "'chargeStrength', 'chargeMaxDist'", "'chargeStrength'"], /chargeMaxDist counts/],
  ['numbers', ['springs by distance, static by hand'], [EFFECTS, 'add(springs && !!autoBond', 'add(springs && force && !!autoBond'], /formDistance counts/],
  ['step', null, [EFFECTS, '!used.has(number) && cbNum(cfg, number) > 0', "!used.has(number) && number !== 'bondStiffness'"], /soft collision is on: names nothing/],
  ['step', null, [EFFECTS, "choices?.collision === 'positional' ?", 'false ?'], /hard collision: names repulsionStiffness although Collision is off/],
  ['step', null, [EFFECTS, '!choices?.springs ?', 'true ?'], /springs that wait for bonds: names bondStiffness although Springs are off/],
  ['lost', null, [EFFECTS, "...(motion.value === 'static' ? velocity : [])", ''], /static, with all of it/],
  ['steps', ['all physics, velocity by hand'], [EFFECTS, "motion.byHand && motion.value !== 'force' ? { byHand: 'motion' } : undefined", 'undefined'], /agent.charge is on, and the run is the same/],
  ['steps', ['only attraction, strength 0'], [EFFECTS, "low('adhesionStiffness', 'adhesionStiffness');", ''], /agent.attraction is on, and the run is the same/],
  ['steps', ['springs 0, a bond with its own'], [EFFECTS, "own ? 'someBondStiffness'", "false ? 'someBondStiffness'"], /agent.springs is idle, and the run is another/],
  ['steps', ['attraction with a range of 1'], [EFFECTS, "low('interactionRange', 'attractionRange', 1)", "low('interactionRange', 'attractionRange')"], /agent.attraction is on/],
  ['owners', null, [EFFECTS, "return force && usesBondingPhysics(cfg) ? 'agent.attraction'", "return usesBondingPhysics(cfg) ? 'agent.attraction'"], /range with attraction that is stopped/],
  ['owners', null, [EFFECTS, "return force && cfg.agentCapabilities.bonds === 'physics' ?", 'return true ?'], /bondStiffness belongs to agent.springs, which is not in the model/],
  ['rounds', null, ['src/simulator/engine/sim.worker.ts', 'const growthIter = growthRate / layoutIters;', 'const growthIter = growthRate;'], /grow more/],
  ['uses', null, [EFFECTS, "by('killAgent')", "by('kill')"], /death: nothing/],
];
const CHECKS = { numbers, step, lost, uses, steps, owners, rounds };

let problems = 0;
const M = await load();
for (const [name, check] of Object.entries(CHECKS)) {
  const bad = await check(M);
  problems += bad.length;
  console.log(`${bad.length ? '✗' : '✓'} ${name}${bad.map(b => `\n    ${b}`).join('')}`);
}
for (const [name, only, [file, from, to], want] of CONTROLS) {
  const said = (await CHECKS[name](await load([{ file, from, to }]), only)).join('\n'), ok = want.test(said);
  if (!ok) problems++;
  console.log(`${ok ? '  ok ' : 'FAIL '} control: ${name} with "${to.slice(0, 60)}"${ok ? '' : ` says "${said.slice(0, 300)}"`}`);
}
rmSync(dir, { recursive: true, force: true });
console.log(problems === 0 ? '\nWHAT IS SHOWN DOES SOMETHING ✓' : `\n${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
