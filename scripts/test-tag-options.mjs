// Editing a tag attribute's OPTION LIST — rename / add / delete / reorder.
//
// WHY THIS EXISTS: a tag value is stored by option INDEX in some places and by
// option NAME in others, and an edit reaches the reducer only as "old list, new
// list". Matching the two by name read every RENAME as "deleted + added", so each
// keystroke in the name field silently re-pointed the uses of that option at
// option 0 (released in v1.33.0). Nothing downstream can notice: the model still
// compiles, the canvas even kept showing the right tag.
//
// It drives the SHIPPED `modelReducer` and asserts VALUES, never "it ran":
//   A — the pure plan (`planTagOptionsEdit`): what each kind of edit means.
//   B — rename, one dispatch per keystroke, for a CELL, an AGENT and a BOND tag,
//       every step checked: straight, THROUGH another option's name, through an
//       EMPTY field. Every index-keyed store must not move at all; every
//       name-keyed one must still answer for the same option.
//   C — add / delete / reorder: the long-standing behaviour, pinned.
//   D — a file that already holds duplicate names.
//   E — `adoptModelConfigs`: the canvas follows what the reducer rewrote, so its
//       next write-back (or an undo) cannot restore the old indices.
//   Z — NEGATIVE CONTROLS, always run: the same suite over a source mutated in
//       memory (an esbuild load hook; nothing on disk is touched) must FAIL.
//
// Run from the repo root:  node scripts/test-tag-options.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-tagopts-'));
const ENTRY = `
export { modelReducer } from './src/model/ModelContext.tsx';
export { planTagOptionsEdit } from './src/model/tagOptions.ts';
export { adoptModelConfigs } from './src/modeler/vpl/adoptModelConfigs.ts';
export { resolveKeyLabels, normalizeLookupTable } from './src/modeler/vpl/compiler/variegation.ts';
`;

/** Bundle the shipped modules, optionally with in-memory source edits. */
let seq = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${seq++}.mjs`);
  const applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    plugins: edits.length === 0 ? [] : [{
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

// ---------------------------------------------------------------------------
// Fixture — one tag attribute per scope, and one use of every kind
// ---------------------------------------------------------------------------
const OPTS = ['Empty', 'Waste', 'Re', 'Red', 'Blue'];
const N = OPTS.length;
const attr = (id, type, extra = {}) => ({
  id, name: id, type, description: '', isModelAttribute: false, defaultValue: '0', ...extra,
});
const node = (id, nodeType, config) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });

/** The nodes that store an option index of tag attribute `a`, with ids prefixed `p`. */
const indexNodes = (p, a) => [
  node(`${p}switch`, 'switch', {
    mode: 'value', valueType: 'tag', tagAttributeId: a, caseCount: N,
    case_0_value: '1', case_1_value: '2', case_2_value: '3', case_3_value: '0', case_4_value: '4',
  }),
  node(`${p}const`, 'getConstant', { constType: 'tag', tagAttributeId: a, constValue: '2' }),
  node(`${p}cmp`, 'statement', { compareType: 'tag', tagAttributeId: a, _port_x: '2', _port_y: '3', _port_y2: '4' }),
];
const cellNodes = p => [
  ...indexNodes(p, 'cTag'),
  node(`${p}set`, 'setAttribute', { attributeId: 'cTag', _port_value: '2' }),
  node(`${p}setNbh`, 'setNeighborhoodAttribute', { attributeId: 'cTag', _port_value: '3' }),
  node(`${p}setNbr`, 'setNeighborAttributeByIndex', { attributeId: 'cTag', _port_value: '4' }),
];
const agentNodes = p => [
  ...indexNodes(p, 'aTag'),
  node(`${p}set`, 'setAttribute', { attributeId: 'aTag', _port_value: '2' }),
];
const bondNodes = p => [
  ...indexNodes(p, 'bTag'),
  node(`${p}setBond`, 'setBondAttribute', { attributeId: 'bTag', _port_value: '2' }),
  node(`${p}form`, 'formBond', { _port_bondAttr_bTag: '3' }),
  node(`${p}divide`, 'divideAgent', { partitionAttributeId: 'bTag', partTag_2: true, partTag_4: true }),
];

const NAMES = [...OPTS];
/** rows × columns values whose cell says which options it belongs to */
const grid = names => Object.fromEntries(names.map((r, i) => [r, Object.fromEntries(names.map((c, j) => [c, 10 * i + j + 1]))]));
const table = (id, tagId) => attr(id, 'lookupTable', {
  isModelAttribute: true,
  rowKeySource: { kind: 'tagAttribute', attributeId: tagId },
  colKeySource: { kind: 'tagAttribute', attributeId: tagId },
  tableValues: grid(NAMES),
});
const macro = (id, nodes) => ({ id, name: id, nodes, edges: [], exposedInputs: [], exposedOutputs: [] });
const COLORS = OPTS.map((_, i) => ({ r: 10 * i + 5, g: i, b: 0 }));

function fixture() {
  return JSON.parse(JSON.stringify({
    schemaVersion: 1,
    properties: {
      name: 'Tag option fixture', dimension: '2d', gridWidth: 8, gridHeight: 8,
      skipIsolatedEmpty: { enabled: true, emptyAttributeId: 'cTag', emptyValue: '2', rangeKind: 'radius', radius: 1 },
      endConditions: {
        enabled: true,
        indicatorConditions: [
          { id: 'ec1', indicatorId: 'ind', op: '>=', value: '5', category: 'Re' },
          { id: 'ec2', indicatorId: 'ind', op: '>=', value: '5', category: 'Red' },
          { id: 'ec3', indicatorId: 'other', op: '>=', value: '5', category: 'Re' },   // another attribute's option
        ],
      },
    },
    topologyMode: { gridCells: true, agents: true },
    attributes: [
      attr('cTag', 'tag', { tagOptions: OPTS, facePatternAssignments: { Re: 'fpA', Red: 'fpB' } }),
      attr('otherTag', 'tag', { tagOptions: ['Re', 'Red'] }),
      attr('sub', 'integer', { parentAttributeId: 'cTag', parentValues: ['2', '4'] }),
      table('tCell', 'cTag'), table('tAgent', 'aTag'),
      // N-D table: axis 0 keyed by the cell tag, positional values
      attr('tAxes', 'lookupTable', {
        isModelAttribute: true,
        axes: [{ name: 's', source: { kind: 'tagAttribute', attributeId: 'cTag' } }, { name: 'n', source: { kind: 'intRange', min: 0, max: 1 } }],
        tableData: Array.from({ length: 2 * N }, (_, i) => i + 1),
      }),
      // a table whose VALUES are options of the cell tag
      attr('tValued', 'lookupTable', {
        isModelAttribute: true, valueType: 'tag', valueTagAttributeId: 'cTag',
        rowKeySource: { kind: 'single' }, colKeySource: { kind: 'single' }, tableValues: { value: { value: 2 } },
      }),
    ],
    agentAttributes: [attr('aTag', 'tag', { tagOptions: OPTS })],
    bondAttributes: [attr('bTag', 'tag', { tagOptions: OPTS })],
    neighborhoods: [],
    mappings: [{ id: 'mv', name: 'v', isAttributeToColor: true, linked: true, linkedAttributeId: 'cTag', linkedColors: { tag: COLORS } }],
    agentMappings: [],
    variables: [{ id: 'v1', name: 'v1', kind: 'scalar', dataType: 'tag', initialValue: '2', attributeId: 'cTag' }],
    agentVariables: [{ id: 'av1', name: 'av1', kind: 'scalar', dataType: 'tag', initialValue: '3', attributeId: 'aTag' }],
    indicators: [
      { id: 'ind', name: 'ind', kind: 'linked', dataType: 'tag', linkedAttributeId: 'cTag', linkedAggregation: 'frequency', trackedValues: ['Re', 'Red'], chartSettings: { yMin: 0, seriesColors: { Re: '#111111', Red: '#222222' } } },
      { id: 'other', name: 'other', kind: 'linked', dataType: 'tag', linkedAttributeId: 'otherTag', linkedAggregation: 'frequency', trackedValues: ['Re'] },
    ],
    presets: [{
      id: 'p1', name: 'p1', createdAt: 0,
      state: {
        schemaVersion: 1,
        interactionTables: { tCell: grid(NAMES), tAgent: grid(NAMES) },
        indicatorChartOverrides: { ind: { seriesColors: { Re: '#333333' } }, other: { seriesColors: { Re: '#444444' } } },
      },
    }],
    graphNodes: cellNodes('c_'), graphEdges: [],
    agentGraphNodes: [...agentNodes('a_'), ...bondNodes('b_')], agentGraphEdges: [],
    overseerGraphNodes: [
      node('o_read', 'ovReadIndicator', { indicatorId: 'ind', category: 'Re' }),
      node('o_spatial', 'ovCollectSpatial', { indicatorId: 'ind', category: 'Red', series: 's' }),
      node('o_other', 'ovReadIndicator', { indicatorId: 'other', category: 'Re' }),
      node('o_unset', 'ovReadIndicator', { indicatorId: 'ind', category: '' }),
    ],
    overseerGraphEdges: [],
    macroDefs: [
      macro('mCell', cellNodes('mc_')), macro('mAgent', [...agentNodes('ma_'), ...bondNodes('mb_')]),
      macro('mOverseer', [node('mo_read', 'ovReadIndicator', { indicatorId: 'ind', category: 'Re' })]),
    ],
  }));
}

const SCOPES = {
  cell: { type: 'UPDATE_ATTRIBUTE', id: 'cTag', list: 'attributes' },
  agent: { type: 'UPDATE_AGENT_ATTRIBUTE', id: 'aTag', list: 'agentAttributes' },
  bond: { type: 'UPDATE_BOND_ATTRIBUTE', id: 'bTag', list: 'bondAttributes' },
};

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = o => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Every INDEX-keyed store in the model. */
function indexStores(m) {
  const cfg = {};
  for (const n of [...m.graphNodes, ...m.agentGraphNodes, ...m.macroDefs.flatMap(d => d.nodes)]) {
    if (!/^m?[cab]_/.test(n.id)) continue;
    cfg[n.id] = sorted(n.data.config);
  }
  const a = id => m.attributes.find(x => x.id === id);
  return {
    cfg,
    v: m.variables[0].initialValue, av: m.agentVariables[0].initialValue,
    parentValues: a('sub').parentValues, skip: m.properties.skipIsolatedEmpty.emptyValue,
    colors: m.mappings[0].linkedColors.tag, axes: a('tAxes').tableData, valued: a('tValued').tableValues.value.value,
  };
}

function run(M, log) {
  let failures = 0, passed = 0;
  const check = (name, cond, detail = '') => {
    if (cond) { passed++; return; }
    failures++;
    log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  };
  const reduce = (model, scope, tagOptions) => M.modelReducer(
    { model, isDirty: false, modelVersion: 1 },
    { type: SCOPES[scope].type, id: SCOPES[scope].id, changes: { tagOptions } },
  ).model;
  const optsOf = (m, scope) => m[SCOPES[scope].list].find(a => a.id === SCOPES[scope].id).tagOptions;
  const cfgOf = (m, id) => [...m.graphNodes, ...m.agentGraphNodes, ...m.overseerGraphNodes, ...m.macroDefs.flatMap(d => d.nodes)]
    .find(n => n.id === id).data.config;

  // -------------------------------------------------------------------- A
  const plan = M.planTagOptionsEdit;
  {
    const p = plan(['A', 'B', 'C'], ['A', 'Bx', 'C']);
    check('A1 rename keeps every index', eq(p.toNew, [0, 1, 2]) && eq(p.fromOld, [0, 1, 2]) && p.indexStable && eq([...p.renames], [['B', 'Bx']]));
    const d = plan(['A', 'B', 'C'], ['A', 'C']);
    check('A2 delete', eq(d.toNew, [0, -1, 1]) && eq(d.fromOld, [0, 2]) && !d.indexStable && d.renames.size === 0);
    const add = plan(['A', 'B'], ['A', 'B', 'C']);
    check('A3 add', eq(add.toNew, [0, 1]) && eq(add.fromOld, [0, 1, -1]) && add.indexStable);
    const r = plan(['A', 'B', 'C'], ['C', 'A', 'B']);
    check('A4 reorder', eq(r.toNew, [1, 2, 0]) && eq(r.fromOld, [2, 0, 1]) && !r.indexStable && r.renames.size === 0);
    const dup = plan(['Re', 'Red'], ['Red', 'Red']);
    check('A5 a taken name is made unique, on the RENAMED option', eq(dup.options, ['Red (2)', 'Red']) && eq(dup.toNew, [0, 1]));
    check('A6 … skipping suffixes that are taken too', eq(plan(['x', 'Red', 'Red (2)'], ['Red', 'Red', 'Red (2)']).options, ['Red (3)', 'Red', 'Red (2)']));
    check('A7 an empty rename keeps the previous name', eq(plan(['A', 'B'], ['A', '']).options, ['A', 'B']) && eq(plan(['A', 'B'], ['A', '  ']).options, ['A', 'B']));
    check('A8 an ADDED name is made unique too', eq(plan(['tag_0', 'tag_2'], ['tag_0', 'tag_2', 'tag_2']).options, ['tag_0', 'tag_2', 'tag_2 (2)']));
    const two = plan(['A', 'B', 'C'], ['Ax', 'B', 'Cx']);
    check('A9 two renames in one edit', eq(two.toNew, [0, 1, 2]) && eq([...two.renames], [['A', 'Ax'], ['C', 'Cx']]));
    check('A10 the last option deleted', eq(plan(['A'], []).toNew, [-1]) && eq(plan(['A'], []).options, []));
    check('A11 no change', plan(['A', 'B'], ['A', 'B']).indexStable && plan(['A', 'B'], ['A', 'B']).renames.size === 0);
  }

  // -------------------------------------------------------------------- B
  // The options under test sit next to each other: 'Re' (2) and 'Red' (3).
  const TYPING = {
    'one letter typed and deleted': [['Rex', 'Re']],
    'keystroke by keystroke': [['Ree', 'Reed', 'Reedy']],
    'THROUGH another option\'s name': [['Red', 'Redd', 'Reddi']],
    'through an EMPTY field': [['R', '', 'K', 'Ke', 'Kel', 'Kelp']],
    'erased, then another option\'s exact name, then on': [['', 'B', 'Bl', 'Blu', 'Blue', 'Blue2']],
    'ENDING on another option\'s name': [['Red']],
    'to a spaced name through a bare space': [['', ' ', 'a', 'a ', 'a b']],
  };
  const expectedFinal = {
    'one letter typed and deleted': 'Re', 'keystroke by keystroke': 'Reedy', 'THROUGH another option\'s name': 'Reddi',
    'through an EMPTY field': 'Kelp', 'erased, then another option\'s exact name, then on': 'Blue2',
    'ENDING on another option\'s name': 'Red (2)', 'to a spaced name through a bare space': 'a b',
  };
  /** Every NAME-keyed store must still answer for the option it was set on:
   *  `opts[i]` is the current name of the option that started at index i. */
  const checkNames = (where, m, scope) => {
    const base = fixture();
    const c = optsOf(m, 'cell'), a = optsOf(m, 'agent');
    // tables, read the way the compilers read them: label → row → column
    for (const [id, opts] of [['tCell', c], ['tAgent', a]]) {
      const t = m.attributes.find(x => x.id === id);
      const labels = M.resolveKeyLabels(t.rowKeySource, m);
      check(`${where}: ${id} labels are the options`, eq(labels, opts));
      const want = Array.from(M.normalizeLookupTable(grid(OPTS), OPTS, OPTS));
      check(`${where}: ${id} keeps every value`, eq(Array.from(M.normalizeLookupTable(t.tableValues, labels, labels)), want));
      check(`${where}: ${id} has no leftover rows`, eq(Object.keys(t.tableValues).sort(), [...opts].sort()));
      check(`${where}: the preset's ${id} keeps every value`,
        eq(Array.from(M.normalizeLookupTable(m.presets[0].state.interactionTables[id], labels, labels)), want));
    }
    check(`${where}: face patterns follow`, eq(m.attributes[0].facePatternAssignments, { [c[2]]: 'fpA', [c[3]]: 'fpB' }),
      JSON.stringify(m.attributes[0].facePatternAssignments));
    const ind = m.indicators[0];
    check(`${where}: tracked categories follow`, eq(ind.trackedValues, [c[2], c[3]]), JSON.stringify(ind.trackedValues));
    check(`${where}: series colours follow`, eq(ind.chartSettings, { yMin: 0, seriesColors: { [c[2]]: '#111111', [c[3]]: '#222222' } }));
    const ec = m.properties.endConditions.indicatorConditions;
    check(`${where}: end conditions follow`, ec[0].category === c[2] && ec[1].category === c[3], `${ec[0].category} / ${ec[1].category}`);
    check(`${where}: Overseer reads follow`, cfgOf(m, 'o_read').category === c[2] && cfgOf(m, 'o_spatial').category === c[3] && cfgOf(m, 'mo_read').category === c[2]);
    check(`${where}: an UNSET category stays unset`, cfgOf(m, 'o_unset').category === '');
    check(`${where}: preset chart colours follow`, eq(m.presets[0].state.indicatorChartOverrides.ind.seriesColors, { [c[2]]: '#333333' }));
    // … and another attribute's option of the same name is never touched
    check(`${where}: another attribute's option of the same name is untouched`,
      eq(m.attributes[1], base.attributes[1]) && eq(m.indicators[1], base.indicators[1])
      && ec[2].category === 'Re' && cfgOf(m, 'o_other').category === 'Re'
      && m.presets[0].state.indicatorChartOverrides.other.seriesColors.Re === '#444444');
    for (const s of Object.keys(SCOPES)) if (s !== scope) check(`${where}: the ${s} tag is untouched`, eq(optsOf(m, s), OPTS));
  };
  const before = indexStores(fixture());
  for (const scope of Object.keys(SCOPES)) {
    for (const [label, [steps]] of Object.entries(TYPING)) {
      let m = fixture();
      for (const typed of steps) {
        const opts = [...optsOf(m, scope)];
        opts[2] = typed;                              // exactly what the panel dispatches
        m = reduce(m, scope, opts);
        const where = `B ${scope}, ${label}, "${typed}"`;
        const got = optsOf(m, scope);
        check(`${where}: names stay unique, non-empty, in place`,
          new Set(got).size === N && got.every(o => o.trim()) && eq(got.filter((_, i) => i !== 2), OPTS.filter((_, i) => i !== 2)), JSON.stringify(got));
        check(`${where}: NO stored index moved`, eq(indexStores(m), before));
        checkNames(where, m, scope);
      }
      check(`B ${scope}, ${label}: final name`, optsOf(m, scope)[2] === expectedFinal[label], optsOf(m, scope)[2]);
    }
    // The dispatched list is the only thing the reducer sees, so an index that
    // points past the list (a hand-edited file) must survive a rename as well.
    const stale = fixture();
    const cfgId = { cell: 'c_const', agent: 'a_const', bond: 'b_const' }[scope];
    cfgOf(stale, cfgId).constValue = '9';
    check(`B ${scope}: an out-of-range index is not rewritten by a rename`,
      cfgOf(reduce(stale, scope, ['Empty', 'Waste', 'x', 'Red', 'Blue']), cfgId).constValue === '9');
  }

  // -------------------------------------------------------------------- C
  const P = { cell: ['c_', 'mc_'], agent: ['a_', 'ma_'], bond: ['b_', 'mb_'] };
  const caseValues = c => [0, 1, 2, 3, 4].map(i => c[`case_${i}_value`]).join('');
  for (const scope of Object.keys(SCOPES)) {
    // ADD — nothing stored moves; a colliding default name is made unique.
    let m = reduce(fixture(), scope, [...OPTS, 'Blue']);
    check(`C ${scope} add: stored list`, eq(optsOf(m, scope), [...OPTS, 'Blue (2)']));
    const added = indexStores(m);
    check(`C ${scope} add: no index moved`, eq({ ...added, colors: added.colors.slice(0, N), axes: added.axes.slice(0, 2 * N) }, before));
    if (scope === 'cell') {
      check('C cell add: the new option gets a colour and a zeroed table row', added.colors.length === N + 1 && !!added.colors[N]
        && eq(added.axes.slice(2 * N), [0, 0]));
    }
    // DELETE 'Waste' (1): 2,3,4 → 1,2,3 and the deleted option's uses → option 0.
    m = reduce(fixture(), scope, ['Empty', 'Re', 'Red', 'Blue']);
    for (const p of P[scope]) {
      const c = id => cfgOf(m, p + id);
      check(`C ${scope} delete ${p}: switch / constant / compare`,
        caseValues(c('switch')) === '01203' && c('const').constValue === '1'
        && eq([c('cmp')._port_x, c('cmp')._port_y, c('cmp')._port_y2], ['1', '2', '3']), caseValues(c('switch')));
      if (scope === 'cell') check(`C cell delete ${p}: the setters`, c('set')._port_value + c('setNbh')._port_value + c('setNbr')._port_value === '123');
      if (scope === 'agent') check(`C agent delete ${p}: the setter`, c('set')._port_value === '1');
      if (scope === 'bond') check(`C bond delete ${p}: setter, Form Bond, daughter table`,
        c('setBond')._port_value === '1' && c('form')._port_bondAttr_bTag === '2'
        && eq(Object.keys(c('divide')).filter(k => k.startsWith('partTag_')).sort(), ['partTag_1', 'partTag_3']));
    }
    // … and the other two scopes' nodes do not move.
    for (const s of Object.keys(SCOPES)) {
      if (s !== scope) check(`C ${scope} delete: ${s} nodes untouched`, P[s].every(p => caseValues(cfgOf(m, `${p}switch`)) === '12304'));
    }
    if (scope === 'cell') {
      const s = indexStores(m);
      check('C cell delete: variable, parentValues, empty value, tag-valued table',
        s.v === '1' && eq(s.parentValues, ['1', '3']) && s.skip === '1' && s.valued === 1);
      check('C cell delete: colours and N-D rows follow their option', eq(s.colors, COLORS.filter((_, i) => i !== 1)) && eq(s.axes, [1, 2, 5, 6, 7, 8, 9, 10]));
      check('C cell delete: table row and column dropped', eq(Object.keys(m.attributes.find(a => a.id === 'tCell').tableValues), ['Empty', 'Re', 'Red', 'Blue'])
        && m.attributes.find(a => a.id === 'tCell').tableValues.Red.Blue === 35);
      check('C cell delete: a PARENT value naming the deleted option is dropped, not re-pointed',
        eq(reduce(fixture(), 'cell', ['Empty', 'Waste', 'Red', 'Blue']).attributes.find(a => a.id === 'sub').parentValues, ['3']));
      check('C cell delete of option 0: colours do not shift',
        eq(reduce(fixture(), 'cell', OPTS.slice(1)).mappings[0].linkedColors.tag, COLORS.slice(1)));
    }
    if (scope === 'agent') check('C agent delete: variable', m.agentVariables[0].initialValue === '2');
    // REORDER [Empty, Waste, Re, Red, Blue] → [Blue, Empty, Re, Waste, Red]: 0→1 1→3 2→2 3→4 4→0
    m = reduce(fixture(), scope, ['Blue', 'Empty', 'Re', 'Waste', 'Red']);
    for (const p of P[scope]) {
      check(`C ${scope} reorder ${p}: switch`, caseValues(cfgOf(m, `${p}switch`)) === '32410', caseValues(cfgOf(m, `${p}switch`)));
    }
    if (scope === 'cell') {
      const s = indexStores(m);
      check('C cell reorder: colours, N-D rows, parentValues, skip value', eq(s.colors, [4, 0, 2, 1, 3].map(i => COLORS[i]))
        && eq(s.axes, [9, 10, 1, 2, 5, 6, 3, 4, 7, 8]) && eq(s.parentValues, ['2', '0']) && s.skip === '2');
      check('C cell reorder: name-keyed stores do not change', eq(m.indicators, fixture().indicators)
        && eq(m.properties.endConditions, fixture().properties.endConditions)
        && eq(m.attributes.find(a => a.id === 'tCell').tableValues.Red, { Blue: 35, Empty: 31, Re: 33, Waste: 32, Red: 34 }));
    }
    if (scope === 'bond') {
      check('C bond reorder: the daughter table is permuted', eq(Object.keys(cfgOf(m, 'b_divide')).filter(k => k.startsWith('partTag_')).sort(), ['partTag_0', 'partTag_2']));
    }
  }

  // -------------------------------------------------------------------- D
  {
    const p = plan(['A', 'B', 'B'], ['B', 'B']);
    check('D1 deleting beside duplicates keeps them apart, and as they are', eq(p.toNew, [-1, 0, 1]) && eq(p.options, ['B', 'B']));
    check('D2 deleting one of two: the name still exists', eq(plan(['A', 'B', 'B'], ['A', 'B']).toNew, [0, 1, 1]));
    const m = fixture();
    m.attributes[0].tagOptions = ['A', 'B', 'B'];
    m.attributes.find(a => a.id === 'tCell').tableValues = { A: { A: 1, B: 2 }, B: { A: 3, B: 4 } };
    const t = reduce(m, 'cell', ['A', 'C', 'B']).attributes.find(a => a.id === 'tCell').tableValues;
    check('D3 splitting a shared name gives BOTH options the shared values', eq(sorted(t.C), { A: 3, B: 4, C: 4 }) && eq(sorted(t.B), { A: 3, B: 4, C: 4 }), JSON.stringify(t));
  }

  // -------------------------------------------------------------------- E
  {
    const adopt = M.adoptModelConfigs;
    const g = fixture().graphNodes;
    const after = reduce(fixture(), 'cell', ['Empty', 'Re', 'Red', 'Blue']).graphNodes;
    const canvas = g.map(n => ({ ...n, position: { x: 7, y: 7 }, selected: true }));
    const out = adopt(canvas, g, after);
    check('E1 the canvas takes the rewritten settings', eq(out.map(n => sorted(n.data.config)), after.map(n => sorted(n.data.config))));
    check('E2 … and keeps its own position / selection', out.every(n => n.position.x === 7 && n.selected));
    // The write-back that used to restore the old indices is now a no-op on them.
    const wb = M.modelReducer({ model: { ...fixture(), graphNodes: after }, isDirty: false, modelVersion: 1 },
      { type: 'SET_GRAPH', nodes: out.map(({ selected: _s, ...n }) => n), edges: [] }).model;
    check('E3 a write-back keeps the new indices', caseValues(cfgOf(wb, 'c_switch')) === '01203');
    const edited = canvas.map(n => (n.id === 'c_const' ? { ...n, data: { ...n.data, config: { ...n.data.config, constValue: '4', note: 'x' } } } : n));
    const e2 = adopt(edited, g, after);
    const cc = e2.find(n => n.id === 'c_const').data.config;
    check('E4 an edit not written back yet wins', cc.constValue === '4' && cc.note === 'x' && caseValues(e2.find(n => n.id === 'c_switch').data.config) === '01203');
    check('E5 nothing to adopt ⇒ the same array', adopt(canvas, g, g) === canvas && adopt(canvas, g, JSON.parse(JSON.stringify(g))) === canvas);
    const one = after.map((n, i) => (i === 0 ? n : g[i]));
    const o1 = adopt(canvas, g, one);
    check('E6 an untouched node keeps its identity', o1[0] !== canvas[0] && o1.slice(1).every((n, i) => n === canvas[i + 1]));
    const bondG = fixture().agentGraphNodes;
    const bondAfter = reduce(fixture(), 'bond', ['Blue', 'Empty', 'Re', 'Waste', 'Red']).agentGraphNodes;
    const div = adopt(bondG, bondG, bondAfter).find(n => n.id === 'b_divide').data.config;
    check('E7 a REMOVED key is removed', eq(Object.keys(div).filter(k => k.startsWith('partTag_')).sort(), ['partTag_0', 'partTag_2']));
    check('E8 a node the model does not have is left alone', adopt([...canvas, { id: 'new', data: { config: { a: 1 } } }], g, after).at(-1).data.config.a === 1);
  }
  return { failures, passed };
}

// ---------------------------------------------------------------------------
const result = run(await load(), console.log);
console.log(`${result.passed} checks passed, ${result.failures} failed`);

const PLAN = 'src/model/tagOptions.ts', CTX = 'src/model/ModelContext.tsx';
const CONTROLS = [
  { what: 'THE BUG: options matched by name alone, an unmatched one becoming option 0', edits: [
    { file: PLAN, from: 'if (changedAt && changedAt.length <= 1) {', to: 'if (false) {' },
    { file: PLAN, from: 'if (toNew[oi]! < 0 && oi < requested.length', to: 'if (false && oi < requested.length' },
  ] },
  { what: 'a rename recognised only when its new name is not in the old list', edits: [
    { file: PLAN, from: 'if (changedAt && changedAt.length <= 1) {', to: 'if (false) {' },
  ] },
  { what: 'duplicate names stored as typed', edits: [
    { file: PLAN, from: 'for (let n = 2; taken.has(unique); n++)', to: 'for (let n = 2; false; n++)' }] },
  { what: 'an empty name stored as typed', edits: [
    { file: PLAN, from: 'if (isBlank(name)) {', to: 'if (false) {' }] },
  { what: 'the name-keyed stores outside the graphs not renamed', edits: [
    { file: PLAN, from: 'if (renames.size === 0) return model;', to: 'return model;' }] },
  { what: 'the Overseer categories not renamed', edits: [
    { file: CTX, from: "(nt === 'ovReadIndicator' || nt === 'ovCollectSpatial')", to: 'false' }] },
  { what: 'table rows not re-keyed', edits: [
    { file: PLAN, from: 'if (oi >= 0 && Object.prototype', to: 'if (oi === ni && name === oldOpts[oi] && Object.prototype' }] },
  { what: 'the canvas does not adopt what the reducer rewrote', edits: [
    { file: 'src/modeler/vpl/adoptModelConfigs.ts', from: 'if (changed.size === 0) return nodes;', to: 'return nodes;' }] },
  ...['ATTRIBUTE', 'AGENT_ATTRIBUTE', 'BOND_ATTRIBUTE'].map((s, i) => ({
    what: `UPDATE_${s} stores the list as requested`, edits: [{
      file: CTX,
      from: ['applyCustomAxisRemap({ ...a, ...changes })', "agentAttributes: (state.model.agentAttributes || []).map(a =>\n          a.id === action.id ? { ...a, ...changes }", "bondAttributes: (state.model.bondAttributes || []).map(a =>\n          a.id === action.id ? { ...a, ...changes }"][i],
      to: ['applyCustomAxisRemap({ ...a, ...action.changes })', "agentAttributes: (state.model.agentAttributes || []).map(a =>\n          a.id === action.id ? { ...a, ...action.changes }", "bondAttributes: (state.model.bondAttributes || []).map(a =>\n          a.id === action.id ? { ...a, ...action.changes }"][i],
    }],
  })),
];
let controlFailures = 0;
const mutated = await Promise.allSettled(CONTROLS.map(c => load(c.edits)));
CONTROLS.forEach((c, i) => {
  const m = mutated[i];
  if (m.status === 'rejected') { controlFailures++; console.log(`FAIL  control ${i + 1} (${c.what}) — ${m.reason.message}`); return; }
  let r;
  // A throw is not a discriminating check: it would hide what the suite measures.
  try { r = run(m.value, () => {}); } catch (e) { controlFailures++; console.log(`FAIL  control ${i + 1} (${c.what}) — the suite threw: ${e.message}`); return; }
  if (r.failures > 0) console.log(`  ok  control ${i + 1} — ${c.what} ⇒ ${r.failures} checks FAIL`);
  else { controlFailures++; console.log(`FAIL  control ${i + 1} — ${c.what} ⇒ the suite still PASSED`); }
});
rmSync(dir, { recursive: true, force: true });
const bad = result.failures + controlFailures;
console.log(bad === 0 ? `TAG OPTIONS ✓ — ${result.passed} checks, ${CONTROLS.length}/${CONTROLS.length} controls discriminate` : `${bad} FAILURE(S)`);
process.exit(bad === 0 ? 0 : 1);
