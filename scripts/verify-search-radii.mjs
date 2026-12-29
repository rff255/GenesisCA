// WHAT THE APP KNOWS ABOUT HOW FAR A MODEL'S RULES LOOK FOR AGENTS.
//
// WHY THIS EXISTS: the size of the bins, the row "Neighbor search" in Properties and the drawn
// vision all come from one scan of the rules (src/model/ruleScan.ts, read by searchRadii.ts). A search that it misses
// costs speed without a word and makes the row lie. What size does to a run, and when a run takes
// a new one, is held by verify-neighbor-search.mjs (`sizes`).
//
//   radii   -- where a radius can come from: typed, nothing typed, a constant, a model attribute (also
//              one of several slots), a reroute, a calculation; every node that looks for agents
//   places  -- each event, with "in every generation" or not; two events; a macro per use, a macro in a
//              macro; what no event runs
//   diagram -- a formula, each graph of a state diagram, under a step and under a division; also while
//              the diagram has an error, when the compilers see nothing of it
//   file    -- the mark of a new model, an old file, and the number for apps from before the mark
//   thirds  -- three bins on the shortest side, for every side
//   Z       -- NEGATIVE CONTROLS, always run.
//
// Run from the repo root:  node scripts/verify-search-radii.mjs
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { attribute, graph, LOOKS, machine, macro, modelOf, NEAR, ofModel, one, RUN, STEP, TWELVE, typed, use } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), dir = mkdtempSync(join(tmpdir(), 'search-radii-'));
const ENTRY = `export * from './src/model/searchRadii.ts';
export { modelReducer } from './src/model/ModelContext.tsx';
export { serializeModel } from './src/model/fileOperations.ts';
export { buildArchetypeModel } from './src/model/archetypes.ts';
export { stateMachineView } from './src/modeler/vpl/compiler/stateMachines.ts';
export { searchBinEdge } from './src/simulator/engine/agentEngine.ts';`;
let bundles = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${bundles++}.mjs`), applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT, jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' }, define: { 'import.meta.env': '{}' },
    // React and its relatives stay outside one bundle after the other.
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

/** "12.5 from far, 7 sometimes": what is known of every search. */
const told = (M, m) => M.agentSearches(m).map(s => `${s.radius ?? '?'}${s.attributeId ? ` from ${s.attributeId}` : ''}${s.often ? '' : ' sometimes'}`).sort().join(', ');

// --- the checks ---------------------------------------------------------------------
const sections = {
  radii(M, is) {
    const calc = g => [g.node('arithmeticOperator', { operation: '+' }, { x: 4, y: 5 }), 'result'];
    is('typed', told(M, one(() => 7)), '7');
    is('nothing typed', told(M, one(() => undefined)), '5');
    is('a negative one is as far', told(M, one(() => -7)), '7');
    is('a decimal constant', told(M, one(g => [g.node('getConstant', { constType: 'float', constValue: '3.5' }), 'value'])), '3.5');
    is('an integer constant', told(M, one(g => [g.node('getConstant', { constType: 'integer', constValue: '3.5' }), 'value'])), '3');
    is('a model attribute', told(M, one(g => [g.node('getModelAttribute', { attributeId: 'far' }), 'value'], { attributes: TWELVE })), '12.5 from far');
    is('the second slot of a node', told(M, one(g => [g.node('getModelAttribute', { attributeId: 'other', extraCount: 1, attr_2: 'far' }), 'value_2'], { attributes: [ofModel('other', 'float', '1'), ...TWELVE] })), '12.5 from far');
    is('through a reroute', told(M, one(g => { const r = g.node('reroute'); g.nodes.at(-1).type = 'rerouteNode'; g.edges.push({ id: 'r', source: g.node('getModelAttribute', { attributeId: 'far' }), sourceHandle: 'output_value_value', target: r, targetHandle: 'input_value_in' }); return [r, 'out']; }, { attributes: TWELVE })), '12.5 from far');
    is('calculated', told(M, one(calc)), '?');
    is('an attribute of the agent', told(M, one(g => [g.node('getCellAttribute', { attributeId: 'n' }), 'value'])), '?');
    // What it is for.
    const both = modelOf(g => { let at = [g.node(STEP), 'do']; for (const r of [1, 3, calc(g), 2]) at = [g.use(at, g.near(r)), 'next']; });
    is('the largest that is known', [M.searchReach(both), M.searchReach(one(calc)), M.searchReach(modelOf(g => g.node(STEP))), M.searchReach(one(() => 0))], [3, 5, 0, 0]);
    // Every node that looks for agents.
    const value = (type, config, out) => modelOf(g => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node(type, config, { radius: 9 }), out] }), 'do'));
    is('every search', [['getAgentsInView', {}, 'agents'], ['senseHemifield', {}, 'leftAgents'], ['neighbourDensity', {}, 'value'], ['neighbourCensus', { attributeId: 'n', source: 'nearby' }, 'total']].map(x => told(M, value(...x))), ['9', '9', '9', '9']);
    is('what looks no farther than bonds, or not at all', [told(M, value('neighbourCensus', { attributeId: 'n', source: 'bonded' }, 'total')), told(M, modelOf(g => g.wire('flow', [g.node(STEP), 'do'], g.node('setAttribute', { attributeId: 'n' }, { value: [g.node('neighbourDensity'), 'value'] }), 'do')))], ['', '']);
    is('a model without agents', M.agentSearches({ ...one(() => 7), topologyMode: { gridCells: true, agents: false } }).length, 0);
  },

  places(M, is) {
    const under = root => told(M, modelOf(g => g.use([g.node(root, { mappingId: 'c', period: 2 }), 'do'], g.near(6))));
    is('in every generation', ['behaviourStep', 'agentOutputMapping'].map(under), ['6', '6']);
    is('now and then', ['agentInit', 'agentPeriodic', 'agentInputMapping', 'divisionEvent'].map(under), Array(4).fill('6 sometimes'));
    const shared = modelOf(g => { const list = g.near(6); g.use([g.node('agentInit'), 'do'], list); g.use([g.node(STEP), 'do'], list); });
    is('under two events it is one, the more frequent', told(M, shared), '6');
    is('what no event runs', told(M, modelOf(g => { g.node(STEP); g.use([g.node('sequence'), 'first'], g.near(6)); })), '');
    const twice = modelOf(g => { const at = use(g, [g.node(STEP), 'do'], 'looks', typed(g, 4)); use(g, [at, 'next'], 'looks', [g.node('getModelAttribute', { attributeId: 'far' }), 'value']); }, { macroDefs: [LOOKS], attributes: TWELVE });
    is('a macro has the radius of each use', told(M, twice), '12.5 from far, 4');
    is('and is found where the user drew it', M.agentSearches(twice).map(s => [s.place.graphs, s.place.node]), Array(2).fill([['looks'], LOOKS.nodes.find(n => n.data.nodeType === 'getNearbyAgents').id]));
    const outer = macro('outer', (g, start) => use(g, [start, 'do'], 'looks', [start, 'radius']));
    const deep = modelOf(g => use(g, [g.node(STEP), 'do'], 'outer', typed(g, 8)), { macroDefs: [LOOKS, outer] });
    is('a macro in a macro', [told(M, deep), M.agentSearches(deep)[0]?.place.graphs], ['8', ['outer', 'looks']]);
    is('a macro that nobody uses', told(M, modelOf(g => g.node(STEP), { macroDefs: [LOOKS] })), '');
  },

  diagram(M, is) {
    const formula = more => modelOf(RUN(STEP), machine({ inputs: [NEAR('11')], ...more }));
    is('a formula', [told(M, formula()), M.agentSearches(formula())[0].place], ['11', { diagram: 'state', arrow: 'arrow', graphs: [] }]);
    const graphs = { check: 1, action: 2, enter: 3, while: 4, leave: 6, divided: 7 };
    const all = root => modelOf(RUN(root), machine({ defs: graphs }));
    is('its graphs under a step', told(M, all(STEP)), '1, 2, 3, 4, 6');
    is('its graph under a division', told(M, all('divisionEvent')), '7 sometimes');
    is('and is found there', M.agentSearches(all(STEP)).find(s => s.radius === 4)?.place, { diagram: 'state', graphs: ['d_while'], node: 'while1' });
    is('a formula under a division does not run', told(M, modelOf(RUN('divisionEvent'), machine({ inputs: [NEAR('11')] }))), '');
    is('a diagram that nobody runs', told(M, modelOf(g => g.node(STEP), machine({ inputs: [NEAR('11')], defs: graphs }))), '');
    // With an error the diagram becomes no nodes at all; the size must not jump while somebody types.
    const lowered = m => { const v = M.stateMachineView(m); return [...v.agentGraphNodes, ...(v.macroDefs ?? []).filter(d => !d.owner).flatMap(d => d.nodes)].filter(n => n.data.nodeType === 'getNearbyAgents').length; };
    is('the test itself: the compilers see it, until there is an error', [lowered(formula()) > 0, lowered(formula({ broken: true }))], [true, 0]);
    is('while the diagram has an error', [M.searchReach(formula({ broken: true })), M.searchReach(modelOf(RUN(STEP), machine({ broken: true, defs: { while: 4 } })))], [11, 4]);
    is('a radius that is being typed', told(M, modelOf(RUN(STEP), machine({ inputs: [NEAR(''), { ...NEAR('8'), name: 'z' }] }))), '8');
  },

  file(M, is) {
    const loaded = file => M.modelReducer({ modelVersion: 0 }, { type: 'LOAD_MODEL', model: file }).model, saved = m => JSON.parse(M.serializeModel(m));
    const far = one(() => 40), cfg = far.centerBased;
    const with_ = more => ({ ...far, centerBased: { ...cfg, ...more } }), of = m => [m.centerBased.searchBins, m.centerBased.neighbourQueryRadius];
    is('a new model has the mark', [M.buildArchetypeModel('flocking').centerBased.searchBins, M.modelReducer({ modelVersion: 0, model: { ...far, topologyMode: { gridCells: true, agents: false }, centerBased: undefined } }, { type: 'UPDATE_TOPOLOGY_MODE', changes: { agents: true } }).model.centerBased.searchBins], ['auto', 'auto']);
    is('an old file keeps its number, also without any settings', [of(loaded(with_({ neighbourQueryRadius: 14 }))), of(loaded(with_({}))), of(loaded({ ...far, centerBased: undefined }))], [[undefined, 14], [undefined, undefined], [undefined, undefined]]);
    is('and is saved as it was', of(saved(loaded(with_({ neighbourQueryRadius: 14 })))), [undefined, 14]);
    const auto = with_({ searchBins: 'auto' });
    is('a new file has the number for older apps', [of(saved(auto)), of(saved({ ...one(() => undefined), centerBased: { ...cfg, searchBins: 'auto' } })), of(saved({ ...modelOf(g => g.node(STEP)), centerBased: { ...cfg, searchBins: 'auto' } }))], [['auto', 40], ['auto', 5], ['auto', 5]]);
    is('the open model does not get it', of(auto), ['auto', undefined]);
    is('it is not what a loaded model goes by', [M.binReach(loaded(with_({ searchBins: 'auto', neighbourQueryRadius: 3 }))), M.binReach(loaded(with_({ neighbourQueryRadius: 3 })))], [40, 3]);
    const models = readdirSync(join(ROOT, 'public/models')).filter(f => f.endsWith('.gcaproj')).map(f => JSON.parse(readFileSync(join(ROOT, 'public/models', f), 'utf8'))).filter(m => m.topologyMode?.agents);
    is('no included model has the mark', [models.length > 10, models.filter(m => m.centerBased?.searchBins).length], [true, 0]);
  },

  thirds(M, is) {
    const bad = [];
    for (let side = 1; side <= 5000; side++) { const e = M.searchBinEdge(1e9, side, 6000, 1); if (Math.floor(side / e) !== 3 || Math.abs(e - side / 3) > 1e-9 * side) bad.push(side); }
    is('for every side up to 5000', bad.slice(0, 5), []);
    is('the shortest one, a layer in 2D does not count', [M.searchBinEdge(50, 90, 60, 1), M.searchBinEdge(50, 90, 60, 30), M.searchBinEdge(7, 90, 60, 30)], [20, 10, 7]);
  },
};

const SCAN = 'model/ruleScan.ts', RADII = 'model/searchRadii.ts';
const breaks = (section, hits, what, file, from, to) => ({ section, hits, what, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('radii', 'the second slot', 'only the first attribute of a node', RADII, 'slot === undefined ? source.attributeId', 'slot !== null ? source.attributeId'),
  breaks('radii', 'through a reroute', 'reroutes stay', SCAN, 'collapseReroutes(open.nodes, open.edges)', 'open'),
  breaks('radii', 'every search', 'no census', RADII, "config.source === 'nearby'", 'false'),
  breaks('radii', 'the largest', 'the first radius instead of the largest', RADII, "s.radius > (far?.radius ?? -1)", '!far'),
  breaks('places', 'now and then', 'every event counts as every generation', SCAN, 'OFTEN.has(type) ?', 'OTHER_EVENTS.has(type) ?'),
  breaks('places', 'under two events', 'the first event wins', SCAN, "['often', 'sometimes', 'divided']", "['sometimes', 'often', 'divided']"),
  breaks('places', 'what no event runs', 'loose nodes count', SCAN, 'all: nodesRunBy(nodes.filter(r => starts(r.data?.nodeType) === when), nodes, edges)', 'all: nodes'),
  breaks('places', 'a macro has the radius', 'macros stay closed', SCAN, 'expandMacros(given, wires, model)', '{ nodes: given, edges: wires, origin: undefined }'),
  breaks('diagram', 'while the diagram has an error', 'diagrams as the compilers see them', SCAN, "  graph(model.agentGraphNodes ?? [],", "  if (model.agentAttributes?.some(a => a.diagram && a.diagram.arrows.some(x => x.id === 'lost'))) return found;\n  graph(model.agentGraphNodes ?? [],"),
  breaks('diagram', 'under a division', 'all graphs under every event', SCAN, "(role === 'divided') === divided", 'true'),
  breaks('file', 'an old file keeps', 'the mark for a file without settings', 'model/ModelContext.tsx', 'm.centerBased = centerBasedOfOldFile()', 'm.centerBased = defaultCenterBasedConfig()'),
  breaks('file', 'the number for older apps', 'no number', 'model/fileOperations.ts', 'centerBasedForFile(model)', 'model.centerBased'),
  breaks('thirds', 'for every side', 'a third rounded up', 'engine/agentEngine.ts', 'D > 1 ? D : Infinity) / 3)', 'D > 1 ? D : Infinity) / 3 * (1 + 2 ** -51))'),
];

let problems = 0;
const M = await load();
for (const [name, section] of Object.entries(sections)) section(M, (what, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  if (!good) problems++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}: ${what}${good ? '' : ` — ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
});
for (const c of CONTROLS) {
  const hits = [];
  sections[c.section](await load(c.edits), (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) hits.push(what); });
  const good = hits.some(h => h.includes(c.hits));
  if (!good) problems++;
  console.log(`${good ? '  ok ' : 'FAIL '} control: ${c.what} ⇒ ${good ? hits.join('; ') : `nothing notices (${hits})`}`);
}
rmSync(dir, { recursive: true, force: true });
console.log(problems === 0 ? 'SEARCH RADII ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
