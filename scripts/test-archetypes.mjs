// THE CARDS OF File > New (src/model/archetypes.ts, starterRules.ts).
//
//   cards   -- the list, and what each card is: layers, size, contract, physics
//   sound   -- no badge in the editor, nothing set by hand or to 0, the same after saving and loading, a new
//              object each time; the Pipeline tab has no warning, and a way to each thing that is not used
//   the rest -- one part for each card. Its rule runs on JS, WASM and WebGPU (run-model.mjs) and does what
//              the card says: where nothing is left to chance, each cell or agent equals a calculation of
//              our own; else a number that tells the right rule from a wrong one
//   Z       -- NEGATIVE CONTROLS, always run: a card with one thing changed must fail.
//
// What only the app can show (the dialog, the picture of a bird, undo): verify-app-new-model.mjs.
//
// Run from the repo root:  node scripts/test-archetypes.mjs [part,part...]
import { load, start } from './run-model.mjs';

const M = await load([], `
export { EMPTY_STARTS, MODEL_ARCHETYPES, buildArchetypeModel } from './src/model/archetypes.ts';
export { EMPTY_MODEL } from './src/model/defaultModel.ts';
export { modelReducer } from './src/model/ModelContext.tsx';
export { serializeModel, parseModelJSON } from './src/model/fileOperations.ts';
export { agentSettings, settingsOf } from './src/model/agentSettings.ts';
export { effectiveAgentDt } from './src/model/centerBased.ts';
export { hiddenStiffness, lowNumbers, withoutEffect } from './src/model/agentEffects.ts';
export { resolveEngines } from './src/model/engineResolution.ts';
export { reproducibilityOf } from './src/model/reproducibility.ts';
export { describeGenerationPipeline } from './src/model/generationPipeline.ts';
export { ABOUT, wayOut } from './src/model/pipelineSteps.ts';
export { whyText } from './src/model/ruleNames.ts';
export { setActiveGraphKind } from './src/modeler/vpl/graphState.ts';
export { detectCapabilityRequirements, detectEdgeHazard, detectMisplacedNode, detectMissingConfig, detectWebGPUIncompatibilities } from './src/modeler/vpl/nodes/nodeValidation.ts';`);
const ENGINES = ['js', 'wasm', 'webgpu'], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nodesOf = m => [m, ...m.macroDefs].flatMap(g => [...(g.graphNodes ?? []), ...(g.agentGraphNodes ?? []), ...(g.nodes ?? [])]);
const node = (m, type, has = () => true) => { const n = nodesOf(m).find(n => n.data.nodeType === type && has(n.data)); if (!n) throw new Error(`no ${type}`); return n.data; };
/** A card, with something changed for a control. */
const card = (id, change) => { const m = structuredClone(M.buildArchetypeModel(id)); change?.(m); return m; };
const formula = (from, to) => m => { const d = node(m, 'logicalExpression', d => d.config.expression.includes(from)); d.config.expression = d.config.expression.replace(from, to); };
const sized = (gridWidth, gridHeight, gridDepth = 1) => m => Object.assign(m.properties, { gridWidth, gridHeight, gridDepth });
const both = (...changes) => m => changes.forEach(c => c?.(m));

// --- the list ------------------------------------------------------------------------------
/** [layers, size, contract, what is on by choice, what follows from the rules and the choices] */
const CARDS = {
  ca2d: ['cells', '100x100x1', 'exact'],
  ca3d: ['cells', '65x65x65', 'exact'],
  particles: ['agents', '120x120x1', 'statistical', { collision: 'soft', attraction: true }, 'motion'],
  flocking: ['agents', '120x120x1', 'statistical', { collision: 'soft' }, 'motion'],
  tissue: ['agents', '100x100x1', 'exact', { collision: 'soft', springs: true }, 'motion bonds growth'],
  gra: ['agents', '200x200x1', 'exact', { collision: 'soft', charge: true, springs: true }, 'motion bonds'],
  caOnAgents: ['agents', '104x104x1', 'exact', {}, ''],
  empty: ['cells', '100x100x1', 'exact'],
};
const RULED = Object.keys(CARDS).filter(id => id !== 'empty');
const has = (m, k) => { const v = M.settingsOf(m).agentCapabilities[k]; return v !== 'off' && v !== 'static' && v !== false; };
const facts = m => {
  const { gridWidth: w, gridHeight: h, gridDepth: d } = m.properties, { gridCells, agents } = m.topologyMode, base = [[gridCells && 'cells', agents && 'agents'].filter(Boolean).join(), `${w}x${h}x${d}`, M.reproducibilityOf(m)];
  return m.centerBased ? [...base, m.centerBased.choices, ['motion', 'bonds', 'growth'].filter(k => has(m, k)).join(' ')] : base;
};
function cards() {
  const bad = [], before = JSON.stringify(M.EMPTY_MODEL);
  if (!same(M.MODEL_ARCHETYPES.map(a => a.id), Object.keys(CARDS))) bad.push(`the cards are ${M.MODEL_ARCHETYPES.map(a => a.id)}`);
  for (const a of M.MODEL_ARCHETYPES) {
    const got = facts(M.buildArchetypeModel(a.id));
    if (!same(got, CARDS[a.id])) bad.push(`${a.id} is ${JSON.stringify(got)}`);
    if (!a.label || !a.description || (a.id !== 'empty' && a.tags.length === 0)) bad.push(`${a.id} has no text`);
  }
  // Empty with agents is what the switches in Properties make of the empty model.
  for (const { id, layers } of M.EMPTY_STARTS.slice(1)) {
    const made = M.buildArchetypeModel('empty', id), others = objects(M.EMPTY_MODEL), of = `Empty with ${id}`;
    if (!same(made, M.modelReducer({ model: M.EMPTY_MODEL }, { type: 'UPDATE_TOPOLOGY_MODE', changes: layers }).model)) bad.push(`${of} is not what the switches give`);
    if (!same(facts(made), [{ agents: 'agents', both: 'cells,agents' }[id], '100x100x1', 'exact', {}, ''])) bad.push(`${of} is ${JSON.stringify(facts(made))}`);
    if ([...objects(made)].some(x => others.has(x))) bad.push(`${of} shares a part with the empty model`);
  }
  if (M.buildArchetypeModel('empty') !== M.EMPTY_MODEL || JSON.stringify(M.EMPTY_MODEL) !== before) bad.push('Empty is not the empty model');
  return bad;
}

// --- a card is a sound model -----------------------------------------------------------------
const objects = (x, all = new Set()) => { if (x && typeof x === 'object' && !all.has(x)) { all.add(x); Object.values(x).forEach(v => objects(v, all)); } return all; };
const portOf = handle => handle.split('_').slice(2).join('_');
function unsound(m) {
  const bad = [];
  for (const [kind, nodes, edges] of [['cells', m.graphNodes, m.graphEdges], ['agents', m.agentGraphNodes, m.agentGraphEdges], ...m.macroDefs.map(d => ['agents', d.nodes, d.edges])]) {
    M.setActiveGraphKind(kind);
    const type = new Map(nodes.map(n => [n.id, n.data.nodeType]));
    for (const n of nodes) {
      if (n.type === 'commentNode') continue;
      const { nodeType: t, config } = n.data, wired = new Set(edges.filter(e => e.target === n.id).map(e => e.targetHandle));
      bad.push(...[...M.detectMissingConfig(t, config, m, wired), ...M.detectCapabilityRequirements(t, m), ...M.detectWebGPUIncompatibilities(t, config, m), ...(nodes === m.graphNodes || nodes === m.agentGraphNodes ? M.detectMisplacedNode(n.id, m) : [])].map(text => `a badge on ${t}: ${text}`));
    }
    for (const e of edges) { const text = M.detectEdgeHazard(type.get(e.source), portOf(e.sourceHandle), type.get(e.target), portOf(e.targetHandle)); if (text) bad.push(`a wire: ${text}`); }
  }
  M.setActiveGraphKind('cells');
  if (!nodesOf(m).some(n => n.type === 'commentNode' && /Try: /.test(n.data.text))) bad.push('no comment says what to try');
  if (m.properties.engine !== 'auto' || (m.centerBased && m.centerBased.agentTarget !== 'auto')) bad.push('the engine is not Automatic');
  const engines = M.resolveEngines(m);
  if (engines.grid.contractViolation || engines.agents?.contractViolation) bad.push('its engine breaks the contract');
  if (m.centerBased) {
    for (const [k, v] of Object.entries(M.agentSettings(m))) if (v?.byHand) bad.push(`${k} is by hand`);
    const low = Object.keys(M.lowNumbers(m)), idle = Object.entries(M.withoutEffect(m)).filter(([, v]) => v.length), hidden = M.hiddenStiffness(m), cfg = M.settingsOf(m);
    if (low.length || idle.length || hidden.length) bad.push(`numbers without effect: ${[...low, ...idle.map(([k]) => k), ...hidden.map(h => h.number)]}`);
    if (Math.abs(M.effectiveAgentDt(cfg) - cfg.timeStep) > 1e-12) bad.push('the engine takes a smaller time step than the card says');
    if (cfg.worldWidth !== m.properties.gridWidth || cfg.worldHeight !== m.properties.gridHeight) bad.push('the world of the agents has another size');
  }
  for (const p of M.describeGenerationPipeline(m)) {
    if (p.state === 'idle') bad.push(`Pipeline: ${p.id} does nothing: ${p.why.map(w => M.whyText(m, w))}`);
    if (!M.ABOUT[p.id] && p.step === p.id) bad.push(`Pipeline: nothing says what ${p.id} does`);
    for (const w of p.why) if (w.fact === 'empty' ? !p.events.length : !M.wayOut(m, w)) bad.push(`Pipeline: no way out of "${M.whyText(m, w)}" (${p.id})`);
  }
  // As a file, and opened again.
  const again = x => M.modelReducer({ modelVersion: 0 }, { type: 'LOAD_MODEL', model: M.parseModelJSON(M.serializeModel(x)) }).model, back = again(m);
  // The engine that Automatic takes, and the numbers that follow from the rules, are in a file for older apps.
  const said = (x, k) => k === 'properties' ? { ...x[k], useWasm: 0, useWebGPU: 0 } : k === 'centerBased' && x[k] ? [x[k].choices, x[k].agentTarget, x[k].searchBins, Object.entries({ ...M.settingsOf(x), neighbourQueryRadius: 0 }).sort(([a], [b]) => a < b ? -1 : 1)] : x[k];
  const lost = Object.keys(m).filter(k => !same(said(m, k), said(back, k)));
  if (lost.length || M.serializeModel(back) !== M.serializeModel(again(back))) bad.push(`other after saving and loading: ${lost.map(k => `${k} ${JSON.stringify(said(m, k))} -> ${JSON.stringify(said(back, k))}`)}`);
  return bad;
}
function sound() {
  const bad = [];
  for (const id of RULED) {
    const a = M.buildArchetypeModel(id), b = M.buildArchetypeModel(id), others = new Set([...objects(M.EMPTY_MODEL), ...objects(b)]);
    if (!same(a, b)) bad.push(`${id} is not the same each time`);
    if ([...objects(a)].some(x => others.has(x))) bad.push(`${id} shares a part with another model`);
    bad.push(...unsound(a).map(text => `${id}: ${text}`));
  }
  return bad;
}

// --- the cells -------------------------------------------------------------------------------
const differ = (a, b) => a.reduce((n, v, i) => n + (v !== b[i]), 0);
/** `next(before, generation)` against the engine, cell by cell. */
async function compare(it, id, first, generations, next, every = 1) {
  let now = first, wrong = 0;
  for (let g = 0; g <= generations; g++) {
    if (g % every === 0 || g === generations) wrong += differ(now, Array.from((await it.state())[id]));
    if (wrong || g === generations) break;
    now = next(now, g);
    await it.step(1);
  }
  return { wrong, now };
}
async function ca2d(engine, change) {
  const m = card('ca2d', change), it = await start(M, m, engine), W = 100, bad = [];
  await it.reset();
  const first = Array.from((await it.state()).alive), share = first.reduce((a, b) => a + b, 0) / first.length;
  if (share < 0.25 || share > 0.35) bad.push(`${share} alive at the start`);
  const { wrong } = await compare(it, 'alive', first, 20, a => a.map((v, i) => {
    let n = 0;
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (dx || dy) n += a[(i % W + dx + W) % W + W * ((Math.floor(i / W) + dy + W) % W)];
    return +(n === 3 || (v && n === 2));
  }));
  return wrong ? [...bad, `${wrong} cells are not as in the Game of Life`] : bad;
}
/** A world that is no cube, so that no axis can stand for another. */
async function ca3d(engine, change) {
  const [W, H, D] = [40, 21, 12], total = W * H * D, it = await start(M, card('ca3d', both(sized(W, H, D), change)), engine), at = (x, y, z) => (x + W) % W + W * ((y + H) % H + H * ((z + D) % D));
  await it.reset();
  const first = Array(total).fill(0);
  first[at(W >> 1, H >> 1, D >> 1)] = 1;
  const near = first.map((_, i) => { const x = i % W, y = Math.floor(i / W) % H, z = Math.floor(i / W / H); return [at(x + 1, y, z), at(x - 1, y, z), at(x, y + 1, z), at(x, y - 1, z), at(x, y, z + 1), at(x, y, z - 1)]; });
  const { wrong, now } = await compare(it, 'born', first, 90, (a, g) => g % 4 !== 1 ? a : a.map((v, i) => v || (near[i].filter(j => a[j]).length === 1 ? g : 0)));
  const grown = now.filter(Boolean).length / total;
  return wrong ? [`${wrong} cells of the crystal are others`] : grown < 0.05 || grown > 0.5 ? [`${grown} of the world has grown`] : [];
}

// --- the agents ------------------------------------------------------------------------------
const round = (d, size) => d - size * Math.round(d / size);
/** For each agent the others within `r`, over the edges too. */
const around = (s, W, H, r) => Array.from(s.x, (x, i) => { const near = []; for (let j = 0; j < s.x.length; j++) if (j !== i && s.alive[j] && s.alive[i] && Math.hypot(round(s.x[j] - x, W), round(s.y[j] - s.y[i], H)) < r) near.push(j); return near; });
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
async function after(id, engine, change, generations) {
  const it = await start(M, card(id, change), engine);
  await it.reset();
  await it.step(generations);
  const s = await it.state(), m = it.model.properties, notes = it.notes().map(n => n.message);
  return { s, notes, near: r => around(s, m.gridWidth, m.gridHeight, r) };
}
const heat = value => m => { m.attributes.find(a => a.id === 'heat').defaultValue = String(value); };
/** Drops, and with more heat none. */
async function particles(engine, change) {
  const bad = [], at = async h => mean((await after('particles', engine, both(heat(h), change), 300)).near(4).map(n => n.length)), drops = await at(2);
  if (drops < 6) bad.push(`no drops: ${drops.toFixed(1)} neighbors at Heat 2`);
  else if (!change) { const gas = await at(6); if (gas > 3) bad.push(`${gas.toFixed(1)} neighbors at Heat 6`); }
  return bad;
}
/** The birds near each other fly the same way: 1 is exactly the same, 0 any way. */
async function flocking(engine, change) {
  const { s, near } = await after('flocking', engine, change, 300), speed = Array.from(s.vx, (v, i) => Math.hypot(v, s.vy[i])), bad = [];
  const way = mean(near(6).flatMap((list, i) => list.map(j => (s.vx[i] * s.vx[j] + s.vy[i] * s.vy[j]) / (speed[i] * speed[j] || 1))));
  if (way < 0.8) bad.push(`birds near each other fly ${way.toFixed(2)} the same way`);
  if (mean(speed) < 0.3) bad.push(`they fly ${mean(speed).toFixed(2)} in a generation`);
  return bad;
}
async function tissue(engine, change) {
  const it = await start(M, card('tissue', change), engine), bad = [];
  await it.reset(); await it.step(200);
  // While it grows: yellow where a cell can still divide, blue where it is full, and one sees through.
  const young = await it.state(), yellow = Array.from(young.bondCount, (_, i) => young.colors[4 * i] > young.colors[4 * i + 2]), roomy = Array.from(young.bondCount, b => b < 4);
  if (!same(yellow, roomy) || new Set(roomy).size !== 2 || young.colors[3] !== 170) bad.push(`${differ(yellow, roomy)} of ${roomy.length} cells have the wrong color`);
  await it.step(1300);
  const s = await it.state(), notes = it.notes().map(m => m.message), n = s.x.length;
  if (n < 300 || n >= 1500) bad.push(`${n} cells`);
  if (notes.length) bad.push(...notes);
  if (mean(Array.from(s.bondCount)) < 2) bad.push('the cells do not stick together');
  return bad;
}
/** One tree, that ends where it is crowded. */
async function gra(engine, change) {
  const { s } = await after('gra', engine, change, change ? 600 : 2500), n = s.x.length, bonds = s.bondCount.reduce((a, b) => a + b, 0) / 2, most = Math.max(...s.bondCount), bad = [];
  if (n < 100 || n > 350) bad.push(`${n} nodes`);
  if (bonds !== n - 1) bad.push(`${bonds} bonds of ${n} nodes`);
  if (most !== 3) bad.push(`a node has ${most} bonds`);
  return bad;
}
async function caOnAgents(engine, change) {
  const bad = [];
  for (const [W, H, generations] of [[104, 104, 160], [33, 200, 0]]) {
    const it = await start(M, card('caOnAgents', both(sized(W, H), change)), engine);
    await it.reset();
    const s = await it.state(), near = around(s, W, H, 2.7), first = Array.from(s.frozen), rows = 2 * Math.round(H / 3.4641), columns = Math.round(W / 2);
    const degree = [...new Set(near.map(n => n.length))];
    if (!same(degree, [6]) || s.x.length !== rows * columns) bad.push(`${W}x${H}: ${s.x.length} agents with ${degree} neighbors`);
    if (!same(first.flatMap((v, i) => v ? [i] : []), [(rows / 2) * columns + (columns >> 1)])) bad.push(`${W}x${H}: another beginning`);
    if (bad.length || !generations) continue;
    const { wrong, now } = await compare(it, 'frozen', first, generations, (a, g) => g % 5 ? a : a.map((v, i) => +(v || near[i].filter(j => a[j]).length === 1)), 5);
    const frozen = now.reduce((a, b) => a + b, 0);
    if (wrong) bad.push(`${wrong} agents of the snowflake are others`); else if (frozen !== 1779) bad.push(`${frozen} are frozen at the end`);
  }
  return bad;
}

// --- all ---------------------------------------------------------------------------------------
const RUNS = { ca2d, ca3d, particles, flocking, tissue, gra, caOnAgents };
const cut = type => m => { const id = m.agentGraphNodes.find(n => n.data.nodeType === type).id; m.agentGraphEdges = m.agentGraphEdges.filter(e => e.target !== id); };
/** [part, what is changed, the change, what it must say] */
const CONTROLS = [
  ['sound', 'a number of 0', () => unsound(card('particles', m => { m.centerBased.adhesionStiffness = 0; })), /without effect/],
  ['sound', 'attraction without collision', () => unsound(card('particles', m => { m.centerBased.choices = { attraction: true, motion: 'static' }; })), /by hand.*Pipeline/s],
  ['sound', 'a node without its attribute', () => unsound(card('ca2d', m => { m.attributes = []; })), /a badge/],
  ['sound', 'an old field that loading changes', () => unsound(card('tissue', m => { m.properties.goal = 'x'; })), /other after saving/],
  ['ca2d', 'born with 2', formula('n == 3', 'n == 2'), /Game of Life/],
  ['ca3d', 'a generation later', formula('== 1 AND mod(time, 4) == 1', '== 1 AND mod(time, 4) == 2'), /crystal/],
  ['ca3d', 'Y and Z exchanged', m => { const id = m.graphNodes.find(n => n.data.nodeType === 'setCellAtPosition').id, [y, z] = ['y', 'z'].map(p => m.graphEdges.find(e => e.target === id && e.targetHandle.endsWith(`_${p}`))); [y.source, z.source] = [z.source, y.source]; }, /crystal/],
  ['particles', 'no attraction', m => { m.centerBased.choices = { collision: 'soft' }; }, /no drops/],
  ['flocking', 'no alignment', m => { m.attributes.find(a => a.id === 'alignment').defaultValue = '0'; }, /the same way/],
  ['tissue', 'colored by age', m => { const at = m.agentGraphNodes.find(n => n.data.nodeType === 'getBondDegree'); at.data.nodeType = 'getAge'; for (const e of m.agentGraphEdges) if (e.source === at.id) e.sourceHandle = 'output_value_age'; }, /wrong color/],
  ['tissue', 'all divide', formula(' AND bonds < 4', ''), /cells|places/],
  ['gra', 'no bonds', cut('formBond'), /bonds/],
  ['gra', 'also where it is crowded', formula('near < 10', 'near < 1000'), /nodes/],
  ['caOnAgents', 'sees further', m => { node(m, 'neighbourCensus').config._port_radius = '3.6'; }, /snowflake/],
  ['caOnAgents', 'an odd number of rows', m => { node(m, 'expression', d => d.config.expression.includes('3.4641')).config.expression = '2 * round(height / 3.4641) + 1'; }, /neighbors/],
];
const asked = process.argv[2]?.split(','), wanted = part => !asked || asked.includes(part), bad = [];
let checks = 0;
const say = (what, list, t0) => { checks++; bad.push(...list.map(text => `${what}: ${text}`)); console.log(`${list.length ? '✗' : '✓'} ${what} (${((Date.now() - t0) / 1000).toFixed(1)} s)${list.slice(0, 6).map(text => `\n    ${text}`).join('')}`); };
for (const [what, check] of [['cards', cards], ['sound', sound]]) if (wanted(what)) say(what, check(), Date.now());
for (const [id, run] of Object.entries(RUNS)) if (wanted(id)) for (const engine of ENGINES) { const t0 = Date.now(); say(`${id} on ${engine}`, await run(engine), t0); }
for (const [part, what, change, says] of CONTROLS) if (wanted(part)) {
  const t0 = Date.now(), found = part === 'sound' ? change() : await RUNS[part]('wasm', change), told = found.join('\n');
  say(`Z ${part}, ${what}`, says.test(told) ? [] : [`not seen: ${told || 'nothing'}`], t0);
}
console.log(bad.length ? `\nFAILED: ${bad.length}` : `\nOK: ${checks} checks of the cards`);
process.exit(bad.length ? 1 : 0);
