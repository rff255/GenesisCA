// WHAT HAPPENS IN ONE GENERATION (src/model/generationPipeline.ts), against the engine and the rules.
//
//   cases    -- one model for each thing the list once said wrong, or can: state and reason, by hand
//   order    -- the order of the list is the order in the source of the worker, and only what is in the
//               loop of the rounds stands in the group of the rounds
//   events   -- each event of the node menu has a phase, and each phase of the user an event
//   diagrams -- which diagrams an event runs, and where the user finds the event
//   models   -- each included model can be described: a phase that is not on says why
//   names    -- a node is called as on its own canvas, that of the cells or that of the agents
//   steps    -- where the Pipeline tab puts each phase (pipelineSteps.ts): once, in the same order; and that a
//               step that does nothing says what to do about it
//   Z        -- NEGATIVE CONTROLS, always run.
//
// Whether a step that is on does something, and an idle one nothing: verify-agent-effects.mjs.
//
// Run from the repo root:  node scripts/test-generation-pipeline.mjs
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { attribute, graph, macro, machine, modelOf, ofModel, RUN, STEP } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), dir = mkdtempSync(join(tmpdir(), 'pipeline-'));
const ENTRY = `export { describeGenerationPipeline, describePipelineGroups, PHASE_OF_EVENT } from './src/model/generationPipeline.ts';
export { ruleEvents } from './src/model/ruleScan.ts';
export { nodeName, partName, whatToAdd, whyText } from './src/model/ruleNames.ts';
export { ABOUT, EXPECTED, pipelineParts, stepOfSetting, wayOut } from './src/model/pipelineSteps.ts';
export { displayNodeLabel, setActiveGraphKind } from './src/modeler/vpl/graphState.ts';
export { getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
export { migrateForHarness } from './src/dev/compileHarness.ts';`;
let bundles = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`);
  let applied = 0;
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: [{ name: 'mutate', setup(b) {
      b.onLoad({ filter: /src[\\/].*\.ts$/ }, ({ path }) => {
        const mine = edits.filter(e => path.replace(/\\/g, '/').endsWith(e.file));
        if (mine.length === 0) return undefined;
        let src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
        for (const e of mine) { if (!src.includes(e.from)) throw new Error(`mutation anchor is gone: ${e.from}`); src = src.split(e.from).join(e.to); applied++; }
        return { contents: src, loader: 'ts' };
      });
    } }],
  });
  if (applied !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// --- models --------------------------------------------------------------------------
/** Agents only, with these nodes one after the other below the step. */
const agents = (nodes, choices = {}, cfg = {}, more = {}) => modelOf(g => {
  let at = [g.node(STEP), 'do'];
  for (const [type, config] of nodes) { const id = g.node(type, config); g.wire('flow', at, id, 'do'); at = [id, 'next']; }
}, { centerBased: { enabled: true, maxAgents: 50, maxBonds: 6, seedCount: 5, ...cfg, choices }, ...more });
/** Cells only. */
function cells(draw, more = {}, props = {}) {
  const g = graph('c');
  draw(g);
  const m = modelOf(() => {}, { topologyMode: { gridCells: true, agents: false }, attributes: [attribute('a', 'integer')], graphNodes: g.nodes, graphEdges: g.edges, ...more });
  return { ...m, properties: { ...m.properties, ...props } };
}
const life = g => g.wire('flow', [g.node('step'), 'do'], g.node('setAttribute', { attributeId: 'a', _port_value: '1' }), 'do');
const linked = { id: 'v', name: 'By a', isAttributeToColor: true, linked: true, linkedAttributeId: 'a' };
const painted = g => { life(g); g.wire('flow', [g.node('outputMapping', { mappingId: 'v' }), 'do'], g.node('setCellLooks', { mappingId: 'v' }), 'do'); };
const count = more => ({ id: 'i', name: 'Alive', kind: 'linked', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', linkedAttributeId: 'a', linkedAggregation: 'total', watched: true, ...more });
/** A rule that counts the cells with one value. */
const reader = config => g => g.wire('flow', [g.node('step'), 'do'], g.node('setAttribute', { attributeId: 'a' }, { value: [g.node('getIndicator', { indicatorId: 'i', ...config }), 'value'] }), 'do');
const skip = { skipIsolatedEmpty: { enabled: true, emptyAttributeId: 'a', emptyValue: '0', rangeKind: 'radius', radius: 1, radiusMetric: 'chebyshev' } };
const PUSH = ['applyForce', { _port_fx: '1' }], BOND = ['formBond', { _port_targetAgent: '1' }], ALL = { collision: 'soft', attraction: true, charge: true, springs: true };

/** [what, model, { phase: 'state' or 'state: reason' }, { phase: a part of what it says }] */
const CASES = [
  ['attraction without collision', agents([], { attraction: true }, { adhesionStiffness: 1 }), { 'agent.attraction': 'on', 'agent.softCollision': 'off: Collision is off', 'agent.integrate': 'on' }],
  ['static by hand, with all physics', agents([PUSH], { ...ALL, motion: 'static' }, { adhesionStiffness: 1, layoutIterations: 3 }), {
    'agent.charge': 'idle: Motion is set by hand to Static', 'agent.softCollision': 'idle: Motion is set by hand to Static', 'agent.attraction': 'idle: Motion is set by hand to Static',
    'agent.springs': 'idle: Motion is set by hand to Static', 'agent.yours': 'idle: Motion is set by hand to Static', 'agent.integrate': 'idle: Motion is set by hand to Static' }],
  ['velocity by hand', agents([PUSH, ['setVelocity']], { charge: true, motion: 'velocity' }), { 'agent.charge': 'idle: Motion is set by hand to Velocity', 'agent.yours': 'on', 'agent.integrate': 'on' }],
  ['static by hand, and nothing would move', agents([], { motion: 'static' }), { 'agent.integrate': 'off: Motion is set by hand to Static' }],
  ['nothing moves', agents([]), { 'agent.integrate': 'off: No rule uses Apply Force or Set Velocity', 'agent.spatialHash': 'off: No rule and no physics looks for other agents' }],
  ['strengths of 0', agents([], ALL, { repulsionStiffness: 0, adhesionStiffness: 0, chargeStrength: 0, bondStiffness: 0 }), {
    'agent.softCollision': 'idle: A Repulsion of 0 pushes nothing apart', 'agent.attraction': 'idle: A Strength of 0 holds nothing together',
    'agent.charge': 'idle: A Strength of 0 pushes and pulls nothing', 'agent.springs': 'idle: With a stiffness of 0 the bonds pull nothing' }],
  ['hard collision', agents([], { collision: 'positional' }), { 'agent.softCollision': 'off: Collision is Hard', 'agent.positional': 'on' }],
  ['bonds by hand off', agents([BOND], { springs: true, bonds: false }, { autoBond: true }), {
    'structural.drain': 'idle: Bonds are set by hand to None', 'agent.springs': 'idle: Bonds are set by hand to None', 'structural.autoBond': 'idle: Bonds are set by hand to None', 'structural.sweep': 'off: Bonds are set by hand to None' }],
  ['no room for bonds', agents([BOND], { bonds: true }, { maxBonds: 0 }), { 'structural.drain': 'idle: Max bonds / agent is 0' }],
  ['growth', agents([['setTargetRadius'], ['killAgent']], {}, { layoutIterations: 2 }), { 'agent.growth': 'on', 'structural.death': 'on', 'structural.divide': 'off: No rule uses Divide Self' }],
  ['growth by hand off', agents([['setTargetRadius']], { growth: false }), { 'agent.growth': 'idle: Growth is set by hand to Off' }],
  ['a growth rate of 0', agents([['setTargetRadius']], {}, { growthRate: 0 }), { 'agent.growth': 'idle: With a Growth rate of 0 agents keep their size' }],
  ['a loose node', { ...agents([]), agentGraphNodes: [...agents([]).agentGraphNodes, { id: 'loose', data: { nodeType: 'killAgent', config: {} } }] }, { 'structural.death': 'off: No rule uses Kill Agent', 'agent.behaviour': 'idle: Nothing is connected to it' }],
  ['a density with a radius and one without', modelOf(g => { const near = r => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node('neighbourDensity', r ? { _port_radius: '4' } : {}), 'value'] }), 'do'); near(true); near(false); }), { 'agent.count': 'on' }],
  ['only a density with a radius', modelOf(g => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node('neighbourDensity', {}, { radius: '4' }), 'value'] }), 'do')), { 'agent.count': 'off: No rule uses Neighbor Density without a radius', 'agent.spatialHash': 'on' }],
  ['no first agents', agents([], {}, { seedPattern: 'none' }), { 'start.agents': 'off: Seed pattern is None' }],
  ['0 first agents', agents([], {}, { seedCount: 0 }), { 'start.agents': 'idle: Seed count is 0' }],
  ['0 first agents, and a rule that makes them', modelOf(g => g.wire('flow', [g.node('agentInit'), 'do'], g.node('createAgent'), 'do'), { centerBased: { enabled: true, seedCount: 0, choices: {} } }), { 'start.agents': 'off: Seed count is 0', 'init.agent': 'on' }],
  ['a rule now and then', modelOf(g => g.wire('flow', [g.node('periodicStep', { period: 4 }), 'do'], g.node('killAgent'), 'do')), { 'agent.behaviour': 'on' }, { 'agent.behaviour': 'every 4 generations' }],
  ['a division event without a division', { ...agents([]), agentGraphNodes: (g => { g.wire('flow', [g.node('divisionEvent'), 'do'], g.node('killAgent'), 'do'); return g; })(graph()).nodes, agentGraphEdges: (g => { g.wire('flow', [g.node('divisionEvent'), 'do'], g.node('killAgent'), 'do'); return g; })(graph()).edges }, { 'agent.divisionEvent': 'idle: No rule uses Divide Self', 'agent.behaviour': 'off: There is no Behavior Step or Agent Periodic Step' }],
  ['a sprite without a picture', agents([['setAgentSprite']]), { 'agent.sprites': 'idle: There is no picture in the Sprite Library' }],
  ['a view of an attribute and an event for it', cells(painted, { mappings: [linked] }), { 'color.cells': 'on', 'color.cellsRule': 'on', 'paint.cells': 'off: There is no Input Mapping' }, { 'color.cells': 'By a', 'color.cellsRule': 'By a' }],
  ['a view that only an event paints', cells(painted, { mappings: [{ ...linked, linked: false }] }), { 'color.cells': 'off: No mapping is made from an attribute', 'color.cellsRule': 'on' }],
  ['indicators', cells(life, { indicators: [count()] }), { indicators: 'on', 'indicators.rules': 'off: No rule reads a linked or graph indicator' }, { indicators: 'Alive' }],
  ['an indicator that adds up', cells(life, { indicators: [count({ accumulationMode: 'accumulated' })] }), { indicators: 'on' }, { indicators: 'in every generation' }],
  ['a rule that reads an indicator', cells(reader({}), { indicators: [count()] }), { 'indicators.rules': 'on' }, { 'indicators.rules': 'Alive · cost: one more pass over the cells' }],
  ['a rule that reads one value of an indicator', cells(reader({ category: 'true' }), { attributes: [attribute('a', 'integer'), attribute('b', 'bool')], indicators: [count({ linkedAttributeId: 'b', linkedAggregation: 'frequency' })] }), { 'indicators.rules': 'on' }, { 'indicators.rules': 'Alive · cost' }],
  ['cells one after the other', cells(life, {}, { updateMode: 'asynchronous', ...skip }), { 'cell.asyncOrder': 'on', 'cell.swap': 'off: The cells are updated asynchronously', 'cell.sparse': 'idle: Skip Isolated Empty Cells needs synchronous cells, no agents and no glyphs' }],
  ['skipping on WebAssembly', cells(life, {}, { ...skip, useWasm: true, gridEngine: 'wasm' }), { 'cell.sparse': 'on', 'cell.asyncOrder': 'off: The cells are updated synchronously' }],
  ['skipping on WebGPU', cells(life, {}, { ...skip, useWebGPU: true, gridEngine: 'webgpu' }), { 'cell.sparse': 'idle: The cells run on WebGPU, which skips none' }],
];
const said = (M, model, p) => p.state + (p.state === 'on' ? '' : `: ${p.why.map(w => M.whyText(model, w)).join(', ')}`);
const byId = list => new Map(list.map(p => [p.id, p]));
function cases(M) {
  const bad = [];
  for (const [what, model, want, details = {}] of CASES) {
    const list = byId(M.describeGenerationPipeline(model));
    for (const [id, state] of Object.entries(want)) { const got = said(M, model, list.get(id)); if (got !== state) bad.push(`${what}: ${id} is ${got}, not ${state}`); }
    for (const [id, part] of Object.entries(details)) if (!list.get(id).detail?.includes(part)) bad.push(`${what}: ${id} says ${list.get(id).detail}`);
  }
  for (const [choices, want] of [[{ motion: 'force' }, '3 rounds in each generation'], [{ motion: 'velocity' }, '3 rounds in each generation'], [{ motion: 'static' }, '1 round']]) {
    const got = M.describePipelineGroups(agents([], choices, { layoutIterations: 3 })).forces.detail;
    if (got !== want) bad.push(`${JSON.stringify(choices)}: ${got}, not ${want}`);
  }
  return bad;
}

// --- the order -------------------------------------------------------------------------
const ROUNDS = 'for (let _lit = 0; _lit < layoutIters; _lit++) {';
/** [where the function begins, [phase, what the worker does for it]...]. The phases in the order of the worker. */
const WORKER = [
  ["case 'reset': {", ['start.cells', 'resetGrid();'], ['start.room', 'initAgents();'], ['start.agents', 'initAgents();'], ['init.cell', '\n      runInit();'], ['init.grid', '\n      runGridInit();'], ['init.agent', 'runAgentInit();']],
  ['function runAgentStep(): void {', ['agent.forceReset', 's.forceX.fill(0, 0, hw)'], ['agent.spatialHash', 'buildSpatialHash(s,'], ['agent.primeAttrs', 'primeAgentAttrWrite(s);'], ['agent.behaviour', 'agentBehaviourWasmFn(s.highWater'],
    ['agent.commitAttrs', 'swapAgentAttrs(s);'], ['agent.integrate', ROUNDS], ['agent.age', 's.age[i]! - extra'], ['agent.positional', 'resolvePositionalCollisions(s,'], ['structural.drain', 'runAgentStructuralPhase();'], ['agent.sprites', 'advanceAgentSprites(s)']],
  ['function runAgentStructuralPhase(): void {', ['structural.drain', 'drainAgentBondRequests(s, lambda)'], ['structural.death', 's.killRequest[i]'], ['structural.divide', 'divideAgent(s, i,'], ['agent.divisionEvent', 'runDivisionEvent(divideEvents)'], ['structural.autoBond', 'cfg?.autoBond'], ['structural.sweep', 'sweepStaleBonds']],
  ['const runOneGeneration = ', ['periodic.grid', 'runPeriodicEvents();'], ['agent.behaviour', 'runAgentStep();'], ['cell.step', 'runStep(']],
];
/** What each round does again, in both dimensions. Growth is there too, but only a part of it, and age is taken back. */
const IN_ROUNDS = { 'agent.count': 'dens++', 'agent.yours': 's.forceX[i]!', 'agent.charge': 'chargeK * (1 / (1 + d2) - chargeMinC)', 'agent.softCollision': '? muRep : muAdh', 'agent.attraction': 'muRep : muAdh', 'agent.springs': 'springs && bc > 0', 'agent.integrate': 'xN[i] = nx' };
const BOTH = modelOf(g => g.node(STEP), { topologyMode: { gridCells: true, agents: true } });
function order(M, worker) {
  const bad = [], list = M.describeGenerationPipeline(BOTH), at = new Map(list.map((p, i) => [p.id, i]));
  for (const [begins, ...parts] of WORKER) {
    const start = worker.indexOf(begins);
    if (start < 0) { bad.push(`the worker has no "${begins}"`); continue; }
    let source = start, place = -1;
    for (const [id, does] of parts) {
      source = worker.indexOf(does, source);
      if (source < 0) { bad.push(`"${does}" (${id}) does not come after the one before it`); break; }
      if (at.get(id) <= place) bad.push(`${id} stands too early`);
      place = at.get(id);
    }
  }
  const loop = worker.indexOf(ROUNDS), rounds = worker.slice(loop, worker.indexOf('s.age[i]! - extra', loop));
  for (const [id, does] of Object.entries(IN_ROUNDS)) if (!rounds.includes(does)) bad.push(`"${does}" (${id}) is not in the loop of the rounds`);
  const group = list.filter(p => p.group === 'forces').map(p => p.id).join();
  if (group !== Object.keys(IN_ROUNDS).join()) bad.push(`the group of the rounds holds ${group}`);
  if (list.findIndex(p => p.tempo === 'frame') < at.get('cell.swap') || list.at(-1).tempo !== 'paint') bad.push('pictures and painting do not come last');
  return bad;
}

// --- events ------------------------------------------------------------------------------
function events(M) {
  const bad = [], list = byId(M.describeGenerationPipeline(BOTH));
  const starts = M.getAllNodeDefs().filter(d => d.category === 'event' && !d.ports.some(p => p.kind === 'input' && p.category === 'flow') && d.type !== 'experiment').map(d => d.type);
  for (const type of starts) if (list.get(M.PHASE_OF_EVENT[type])?.owner !== 'graph') bad.push(`${type} has no phase`);
  for (const p of list.values()) if (p.owner === 'graph' && p.id !== 'agent.yours' && !starts.some(t => M.PHASE_OF_EVENT[t] === p.id)) bad.push(`${p.id} has no event`);
  for (const p of list.values()) if (!list.has(p.step)) bad.push(`${p.id} belongs to ${p.step}, which is not there`);
  return bad;
}
/** Two states; what stands in the graph of each hook. */
function diagram(id, name, more, hooks) {
  const at = { check: 'arrow', action: 'exit', while: 'a', enter: 'b', divided: 'a', lost: 'gone' };
  const defs = Object.entries(hooks).map(([role, runs]) => {
    const g = graph(`${id}${role}`), start = g.node('macroInput', {});
    if (runs) g.wire('flow', [start, 'do'], g.node('runStateMachine', { attributeId: runs }), 'do');
    return { id: `${id}_${role}`, name: '', nodes: g.nodes, edges: g.edges, exposedInputs: [], exposedOutputs: [], owner: { attributeId: id, role: role === 'lost' ? 'while' : role, elementId: at[role] } };
  });
  const arrow = { id: 'arrow', from: 'a', check: { kind: 'graph' }, exits: [{ id: 'exit', to: 'b' }] };
  return { defs, attr: attribute(id, 'tag', '0', { name, tagOptions: ['a', 'b'], diagram: { states: ['a', 'b'].map(s => ({ id: s, x: 0, y: 0 })), groups: [], arrows: [arrow] }, ...more }) };
}
function diagrams(M) {
  const bad = [], run = (g, id, attributeId) => g.wire('flow', [id, 'do'], g.node('runStateMachine', { attributeId }), 'do');
  // Mood runs Hunger, which runs Mood again: an error, and no reason to go on forever. Birth is only run when an agent has divided.
  const mood = diagram('mood', 'Mood', {}, { while: 'hunger', divided: 'birth', lost: 'nobody' }), hunger = diagram('hunger', 'Hunger', {}, { action: 'mood' });
  const birth = diagram('birth', 'Birth', {}, { divided: '' }), nobody = diagram('nobody', 'Nobody', {}, {}), day = diagram('day', 'Day', { isModelAttribute: true }, {});
  const inner = macro('inner', (g, start) => { const id = g.node('runStateMachine', { attributeId: 'mood' }); g.wire('flow', [start, 'do'], id, 'do'); return id; });
  const outer = macro('outer', (g, start) => { const id = g.node('macro', { macroDefId: 'inner' }); g.wire('flow', [start, 'do'], id, 'do'); return id; });
  const a = graph('a'), c = graph('c');
  a.wire('flow', [a.node(STEP), 'do'], a.node('macro', { macroDefId: 'outer' }), 'do');
  run(a, a.node('divisionEvent'), 'mood'); run(a, a.node('agentPeriodic', { period: 10, phase: 3 }), 'day');
  run(c, c.node('gridPeriodic'), 'day'); c.node('step');
  const model = modelOf(() => {}, { topologyMode: { gridCells: true, agents: true }, agentGraphNodes: a.nodes, agentGraphEdges: a.edges, graphNodes: c.nodes, graphEdges: c.edges, attributes: [day.attr],
    agentAttributes: [mood.attr, hunger.attr, birth.attr, nobody.attr], macroDefs: [inner, outer, ...mood.defs, ...hunger.defs, ...birth.defs] });
  const found = ['cells', 'agents'].flatMap(rules => M.ruleEvents(model, rules)).map(e => `${e.rules} ${e.type}${e.empty ? ' (empty)' : ''}: ${e.diagrams.join(' ')}`.trim());
  const want = ['cells gridPeriodic: day', 'cells step (empty):', 'agents behaviourStep: mood hunger', 'agents divisionEvent: mood birth', 'agents agentPeriodic: day'];
  if (found.join('\n') !== want.join('\n')) bad.push(`found\n      ${found.join('\n      ')}`);
  const text = byId(M.describeGenerationPipeline(model)).get('periodic.agent').detail;
  if (text !== 'once for all agents together, every 10 generations, from generation 3 on · runs the diagram “Day”') bad.push(text);
  // An arrow that is not finished takes nothing away.
  const broken = modelOf(RUN(STEP), machine({ broken: true, inputs: [] }));
  if (M.ruleEvents(broken, 'agents')[0].diagrams.join() !== 'state') bad.push('a diagram with an unfinished arrow is gone');
  // An event inside a macro is found, with the way to it.
  const g = graph('m'), e = g.node(STEP); g.wire('flow', [e, 'do'], g.node('killAgent'), 'do');
  const [event] = M.ruleEvents(modelOf(h => h.node('macro', { macroDefId: 'x' }), { macroDefs: [{ id: 'x', name: 'X', nodes: g.nodes, edges: g.edges, exposedInputs: [], exposedOutputs: [] }] }), 'agents');
  if (event?.place.graphs.join() !== 'x' || event.place.node !== e) bad.push(`the event in a macro is at ${JSON.stringify(event?.place)}`);
  return bad;
}
function names(M) {
  const bad = [], both = M.getAllNodeDefs().filter(d => d.agentLabel);
  for (const def of both) for (const rules of ['cells', 'agents']) {
    M.setActiveGraphKind(rules);
    const seen = M.displayNodeLabel(def).replace(/ \([ACM]→[ACM]\)$/, ''), got = M.nodeName(def.type, rules);
    if (got !== seen) bad.push(`${def.type} is "${got}", and "${seen}" on the canvas of the ${rules}`);
  }
  if (both.length < 10) bad.push(`only ${both.length} nodes with two names`);
  // Set Cell Looks is Set Agent Looks for the agents: in an event of the cells, also in a macro, it has the name of the cells.
  const cell = cells(g => g.node('macro', { macroDefId: 'x' }), { macroDefs: [macro('x', (g, _start) => g.node('step'))] });
  const [event] = M.ruleEvents(cell, 'cells'), said = event && M.partName(cell, { node: 'setCellLooks', place: event.place });
  if (said !== M.nodeName('setCellLooks', 'cells')) bad.push(`a node in a macro of the cells is "${said}"`);
  return bad;
}
const flat = p => [...p.start, ...p.before, ...(p.agents ? [...p.agents.first, ...p.agents.rounds.first, ...p.agents.rounds.added, ...p.agents.rounds.then, ...p.agents.then] : []), ...p.cells ?? [], ...p.picture, ...p.paint];
function steps(M) {
  const bad = [];
  for (const [what, model] of [...CASES.map(([what, model]) => [what, model]), ['cells and agents', BOTH], ...included(M)]) {
    const phases = M.describeGenerationPipeline(model), parts = M.pipelineParts(phases), there = flat(parts), at = id => phases.findIndex(p => p.id === id);
    const say = text => bad.push(`${what}: ${text}`);
    if (there.some((s, i) => i > 0 && at(s.phase.id) <= at(there[i - 1].phase.id))) say(`another order: ${there.map(s => s.phase.id).join(' ')}`);
    const found = [...there, ...parts.unused].flatMap(s => [s.phase.id, ...s.also.map(p => p.id)]);
    for (const p of phases) {
      const times = found.filter(id => id === p.id).length, own = p.step === p.id;
      if (times !== (own || p.state === 'on' ? 1 : 0)) say(`${p.id} is there ${times} times`);
      if (!own && p.state === 'idle' && phases[at(p.step)].state === 'on') say(`${p.id} does nothing, and ${p.step} does not say so`);
      if (own && !M.ABOUT[p.id]) say(`nothing says what ${p.id} does`);
      if (own && p.state === 'on' && !p.short && !p.reasons.length && !p.detail) say(`${p.id} says nothing`);
      for (const w of p.why) {
        const way = M.wayOut(model, w);
        if (w.fact === 'empty' ? !p.events.length : !way) say(`${p.id}: "${M.whyText(model, w)}", and no way out of it`);
        if (way?.setting && !M.stepOfSetting(model, way.setting)) say(`no step has ${way.setting}`);
      }
      // The step that is open stays, also when it is switched off.
      if (own && p.state === 'off' && !flat(M.pipelineParts(phases, p.id)).some(s => s.phase === p)) say(`${p.id} goes while it is open`);
    }
    for (const s of parts.unused) if (s.phase.state !== 'off' || M.EXPECTED.has(s.phase.id)) say(`${s.phase.id} is not used`);
  }
  return bad;
}
/** The models of the library, as the app has them after loading. */
let library;
const included = M => (library ??= readdirSync(join(ROOT, 'public', 'models')).filter(x => x.endsWith('.gcaproj')).map(f => [f, JSON.parse(readFileSync(join(ROOT, 'public', 'models', f), 'utf8'))])
  .map(([f, raw]) => [f, M.migrateForHarness(raw.model ?? raw)]));
function models(M) {
  const bad = [];
  for (const [f, model] of included(M)) {
    const agentsToo = !!model.topologyMode?.agents;
    for (const p of M.describeGenerationPipeline(model)) {
      const text = [p.title, p.detail ?? '', ...p.why.map(w => M.whyText(model, w))].join(' ');
      if ((p.state === 'on') !== (p.why.length === 0) || /undefined|NaN|“”/.test(text)) bad.push(`${f}: ${p.id} ${text}`);
      if (!agentsToo && /agent|structural/.test(p.id) || model.topologyMode?.gridCells === false && /cell|grid/.test(p.id)) bad.push(`${f}: ${p.id} belongs to a part the model does not have`);
    }
  }
  return bad;
}

// --- run -----------------------------------------------------------------------------------
const CHECKS = { cases, order, events, diagrams, names, steps, models };
const STEPS = 'src/model/pipelineSteps.ts', PIPE = 'src/model/generationPipeline.ts', SCAN = 'src/model/ruleScan.ts';
const CONTROLS = [
  ['cases', ['src/model/agentEffects.ts', "motion.byHand && motion.value !== 'force' ? { byHand: 'motion' } : undefined", 'undefined'], /static by hand, with all physics: agent.charge is on/],
  ['cases', [PIPE, "rounds = agentMotionMode(settingsOf(model)) === 'static' ? 1 : ", 'rounds = '], /"static"}: 3 rounds/],
  ['cases', [PIPE, "resolveEngines(model).grid.resolved === 'webgpu'", 'false'], /skipping on WebGPU: cell.sparse is on/],
  ['cases', [PIPE, 'planRuleMeasures(engineIndicators(model)', 'planRuleMeasures(model.indicators ?? []'], /one value of an indicator: indicators.rules is off/],
  ['order', [PIPE, "phase('agent.growth', 'Grow',", "phase('agent.growth', 'Grow', false, [], { group: 'forces' }); if (!out) phase('x', '',"], /group of the rounds holds .*agent.growth/],
  ['order', [PIPE, '  if (agents) describeAgents();\n  if (cells) describeCells();', '  if (cells) describeCells();\n  if (agents) describeAgents();'], /cell.step stands too early/],
  ['events', [PIPE, "periodicStep: 'agent.behaviour'", "periodicStep: 'nowhere'"], /periodicStep has no phase/],
  ['diagrams', [SCAN, "graphsOf(model, id, d, type === 'divisionEvent')", 'graphsOf(model, id, d, false)'], /divisionEvent: mood hunger/],
  ['diagrams', [SCAN, 'def.owner?.attributeId === attributeId && owns(def.owner)', 'def.owner?.attributeId === attributeId'], /behaviourStep: mood hunger .*nobody|nobody/],
  ['names', ['src/model/ruleNames.ts', "(rules === 'agents' && def?.agentLabel)", 'def?.agentLabel'], /setCellLooks is .* on the canvas of the cells/],
  ['names', [SCAN, "...(rules === 'cells' && { rules }), ", ''], /in a macro of the cells/],
  ['steps', [STEPS, "case 'noViews': return MAPPINGS;", "case 'noViews': return undefined;"], /color.cells: .*no way out/],
  ['steps', [STEPS, "|| EXPECTED.has(p.id) || p.id === keep", '|| EXPECTED.has(p.id)'], /goes while it is open/],
  ['steps', [STEPS, "p.group !== 'forces' && at.get(p.id)! > loop", "p.group === 'structural'"], /agent.growth is there 0 times/],
];
const worker = readFileSync(join(ROOT, 'src/simulator/engine/sim.worker.ts'), 'utf8').replace(/\r\n/g, '\n');
let problems = 0;
const M = await load();
for (const [name, check] of Object.entries(CHECKS)) {
  const bad = check(M, worker);
  problems += bad.length;
  console.log(`${bad.length ? '✗' : '✓'} ${name}${bad.map(b => `\n    ${b}`).join('')}`);
}
for (const [name, [file, from, to], want] of CONTROLS) {
  const text = CHECKS[name](await load([{ file, from, to }]), worker).join('\n'), ok = want.test(text);
  if (!ok) problems++;
  console.log(`${ok ? '  ok ' : 'FAIL '} control: ${name} with "${to.trim().slice(0, 60)}"${ok ? '' : ` says "${text.slice(0, 300)}"`}`);
}
// A change in the worker is noticed too.
if (!order(M, worker.replaceAll('s.killRequest[i]', '')).some(b => /killRequest/.test(b))) { problems++; console.log('FAIL  control: a worker without deaths'); }
rmSync(dir, { recursive: true, force: true });
console.log(problems === 0 ? '\nTHE LIST SAYS WHAT HAPPENS ✓' : `\n${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
