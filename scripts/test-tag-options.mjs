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
//   H — EVERY HOLDER of an option position, one row each (`HOLDERS`): delete the
//       first / a middle / the last option, two in a row, reorder — the holder must
//       still name the option it named, or option 0 when that one is gone. A new
//       node setting that stores a tag index gets a row here.
//   D — a file that already holds duplicate names.
//   E — `adoptModelConfigs` / `adoptModelEdges`: the canvas follows what the
//       reducer rewrote, so its next write-back (or an undo) cannot restore the
//       old indices.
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
export { adoptModelConfigs, adoptModelEdges } from './src/modeler/vpl/adoptModelConfigs.ts';
export { pushSnapshot, travel, replayInHistory, clearHistory } from './src/modeler/vpl/graphHistory.ts';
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
      // the diagram of a Model Attribute, whose arrow asks how many cells are "Re" / "Red"
      attr('watcher', 'tag', { isModelAttribute: true, tagOptions: ['A', 'B'], diagram: {
        states: [{ id: 'wA', x: 0, y: 0 }, { id: 'wB', x: 1, y: 0 }], groups: [],
        arrows: [{ id: 'wArrow', from: 'wA', exits: [{ id: 'wx', to: 'wB' }], check: { kind: 'formula', expression: 'a > b + c', inputs: [
          { name: 'a', kind: 'indicator', indicatorId: 'ind', category: 'Re' }, { name: 'b', kind: 'indicator', indicatorId: 'ind', category: 'Red' },
          { name: 'c', kind: 'indicator', indicatorId: 'other', category: 'Re' }] } }],
      } }),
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
      macro('mReads', [node('g_read', 'getIndicator', { indicatorId: 'ind', category: 'Re' }), node('g_other', 'getIndicator', { indicatorId: 'other', category: 'Re' })]),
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

// ---------------------------------------------------------------------------
// H — the holders. `build(m, i)` makes the model hold option i, `read(m)` returns
// what it holds afterwards; the default expectation is "the same option's new
// position, or 0 when that option is gone".
// ---------------------------------------------------------------------------
const allNodes = m => [...m.graphNodes, ...m.agentGraphNodes, ...m.overseerGraphNodes, ...m.macroDefs.flatMap(d => d.nodes)];
const NEW_MACRO = 'mHolder';
/** One node setting, placed on the graph AND inside a macro — both must move. */
const setting = (graph, nodeType, key, config, prep) => ({
  build: (m, i) => {
    prep?.(m);
    const cfg = { ...config, [key]: String(i) };
    m[graph].push(node('h_top', nodeType, cfg));
    m.macroDefs.push(macro(NEW_MACRO, [node('h_in', nodeType, { ...cfg })]));
  },
  read: m => {
    const [a, b] = ['h_top', 'h_in'].map(id => allNodes(m).find(n => n.id === id).data.config[key]);
    return a === b ? a : `${a} on the graph, ${b} in the macro`;
  },
});
/** The same setting left at its default (absent ⇒ option 0). */
const unset = (graph, nodeType, key, config) => ({
  fixed: true,
  build: m => { m[graph].push(node('h_top', nodeType, { ...config })); },
  read: m => String(allNodes(m).find(n => n.id === 'h_top').data.config[key] ?? 0),
  want: final => String(Math.max(0, final.indexOf(OPTS[0]))),
});
const own = (list, id, key) => ({
  build: (m, i) => { m[list].find(a => a.id === id)[key] = String(i); },
  read: m => m[list].find(a => a.id === id)[key],
});
/** BLANK in the same place. It means option 0 and must keep naming it… */
const blank = (h, means = 0) => ({
  fixed: true,
  build: m => { h.build(m, ''); },
  read: m => { const v = h.read(m); return v === '' ? String(means) : v; },
  want: final => String(Math.max(0, final.indexOf(OPTS[means]))),
});
/** …unless every reader takes blank (or absent) for "use the default": then it stays. */
const stays = (h, value) => ({
  fixed: true,
  build: m => { if (value !== undefined) h.build(m, value); },
  read: m => [h.read(m)],
  want: () => [value],
});
const slotCfg = a => ({ attributeId: 'sub', _port_value: '4', extraCount: 2, attr_2: 'otherTag', _port_value_2: '1', attr_3: a });
const param = (list, tagSource) => ({
  build: (m, i) => { m[list].push({ id: 'hIn', name: 'in', isAttributeToColor: false, parameters: [{ key: 'k', name: 'k', type: 'tag', defaultValue: String(i), ...tagSource }] }); },
  read: m => m[list].find(x => x.id === 'hIn').parameters[0].defaultValue,
});
const colours = (list, a) => ({
  fixed: true,
  build: m => { m[list] = [{ id: 'hCol', name: 'v', isAttributeToColor: true, linked: true, linkedAttributeId: a, linkedColors: { tag: COLORS } }]; },
  read: m => m[list][0].linkedColors.tag.map(c => COLORS.findIndex(k => eq(k, c))),
  // an option added since has a colour of its own (-1 here)
  want: final => final.map(o => OPTS.indexOf(o)),
});
/** Update Attribute's Next / Previous wraps at a CACHED option count. */
const wrapCount = (graph, a) => ({
  fixed: true,
  build: m => { m[graph].push(node('h_top', 'updateAttribute', { attributeId: a, operation: 'next', _tagLen: N })); },
  read: m => allNodes(m).find(n => n.id === 'h_top').data.config._tagLen,
  want: final => final.length,
});
const lookupPrep = (id, extra) => m => { m.attributes.push(attr(id, 'lookupTable', { isModelAttribute: true, ...extra })); };
const isModelTag = m => { m.attributes[0].isModelAttribute = true; };

const cellSettings = {
  'Set Attribute, extra slot': setting('graphNodes', 'setAttribute', '_port_value_3', slotCfg('cTag')),
  'Set Attribute, value left unset': unset('graphNodes', 'setAttribute', '_port_value', { attributeId: 'cTag' }),
  'Set Attribute, extra slot left unset': unset('graphNodes', 'setAttribute', '_port_value_3', slotCfg('cTag')),
  'Set Cell At Position': setting('graphNodes', 'setCellAtPosition', '_port_value', { attributeId: 'cTag' }),
  'Switch, its own inline value': setting('graphNodes', 'switch', '_port_value', { mode: 'value', valueType: 'tag', tagAttributeId: 'cTag', caseCount: 0 }),
  'Filter Neighbors': setting('graphNodes', 'filterNeighbors', '_port_compare', { attributeId: 'cTag', operation: 'equals' }),
  'Set Variable (tag variable)': setting('graphNodes', 'setVariable', '_port_value', { variableId: 'v1' }),
  'Set Array Element (tag array)': setting('graphNodes', 'setArrayElement', '_port_value', { variableId: 'vArr' },
    m => m.variables.push({ id: 'vArr', name: 'vArr', kind: 'array', size: 3, dataType: 'tag', initialValue: '0', attributeId: 'cTag' })),
  'Table Lookup, typed row': setting('graphNodes', 'lookupInteraction', '_port_labelA', { tableId: 'tCell' }),
  'Table Lookup, typed column': setting('graphNodes', 'lookupInteraction', '_port_labelB', { tableId: 'tCell' }),
  'Table Lookup, typed index on a multi-axis table': setting('graphNodes', 'lookupInteraction', '_port_axis_0', { tableId: 'tAxes' }),
  'Affect Cells Under (set)': setting('agentGraphNodes', 'affectCellsUnder', '_port_value', { attributeId: 'cTag', op: 'set' }),
  'Overseer Set Model Attribute': setting('overseerGraphNodes', 'ovSetModelAttribute', '_port_value', { attributeId: 'cTag' }, isModelTag),
};
/** `count_<i>` output handles of a Neighbour Census: a WIRE holds the position.
 *  A deleted option's wire is DROPPED (never re-aimed), the others follow. */
const censusWires = graph => ({
  fixed: true,
  build: m => {
    const g = { nodes: [node('h_cns', 'neighbourCensus', { attributeId: 'aTag', source: 'bonded' }), node('h_sink', 'mathExpression', {})],
      edges: [...OPTS.map((_, i) => ({ id: `e${i}`, source: 'h_cns', sourceHandle: `output_value_count_${i}`, target: 'h_sink', targetHandle: `input_value_x${i}` })),
        { id: 'eT', source: 'h_cns', sourceHandle: 'output_value_total', target: 'h_sink', targetHandle: 'input_value_t' },
        { id: 'eO', source: 'h_other', sourceHandle: 'output_value_count_3', target: 'h_sink', targetHandle: 'input_value_o' }] };
    if (graph === 'macro') m.macroDefs.push({ ...macro(NEW_MACRO, g.nodes), edges: g.edges });
    else { m.agentGraphNodes.push(...g.nodes); m.agentGraphEdges = g.edges; }
  },
  read: m => (graph === 'macro' ? m.macroDefs.find(d => d.id === NEW_MACRO).edges : m.agentGraphEdges).map(e => `${e.id}:${e.sourceHandle.replace('output_value_', '')}`),
  want: final => [...OPTS.map((o, i) => [o, i]).filter(([o]) => final.includes(o)).map(([o, i]) => `e${i}:count_${final.indexOf(o)}`), 'eT:total', 'eO:count_3'],
});
/** State diagrams. `states[i]` is option i; everything else names a state by its id, so
 *  a deleted option takes its state, the arrows that touch it and their graphs away, and
 *  nothing is ever re-aimed. */
const stateDiagram = (list, a) => {
  const arrow = (id, from, check, ...to) => ({ id, from, check: { kind: check }, exits: to.map(t => ({ id: `${id}>${t}`, to: t })) });
  const owned = (role, elementId, ports = []) => ({
    ...macro(`own_${role}_${elementId}`, [node('in', 'macroInput', {}), node('out', 'macroOutput', {})]),
    owner: { attributeId: a, elementId, role },
    exposedOutputs: ports.map(portId => ({ portId, label: portId, dataType: 'any', category: 'flow', internalNodeId: 'out', internalPortId: portId })),
    edges: ports.map(p => ({ id: `w_${p}`, source: 'in', sourceHandle: 'output_flow_do', target: 'out', targetHandle: `input_flow_${p}` })),
  });
  return {
    build: m => {
      m[list].find(x => x.id === a).diagram = {
        states: OPTS.map((_, i) => ({ id: `s${i}`, x: i, y: 0, ...(i < 2 ? { groupId: 'g' } : {}) })),
        groups: [{ id: 'g', name: 'G', initialStateId: 's1', x: 0, y: 0, w: 9, h: 9 }],
        arrows: [arrow('p', 's0', 'graph', 's1', 's3'), arrow('q', 's2', 'always', 's4'), arrow('r', 'g', 'always', 's2')],
      };
      m.macroDefs.push(owned('check', 'p', ['p>s1', 'p>s3']), owned('action', 'p>s3'), owned('while', 's1'), owned('enter', 'g'));
    },
    read: m => {
      const d = m[list].find(x => x.id === a).diagram;
      return [
        d.states.map(x => (/^s\d$/.test(x.id) ? x.id : 'new')).join(' '), d.groups[0].initialStateId ?? '-',
        ...d.arrows.map(x => `${x.id}: ${x.exits.map(e => e.id).join(' ')}`),
        ...m.macroDefs.filter(x => x.owner?.attributeId === a).map(x => `${x.owner.role} ${x.owner.elementId} [${x.exposedOutputs.map(o => o.portId)}] [${x.edges.map(e => e.id)}]`),
      ];
    },
    want: final => {
      const has = i => final.includes(OPTS[i]);
      const exits = has(0) ? ['p>s1', 'p>s3'].filter(x => has(Number(x.at(-1)))) : [];
      return [
        final.map(o => (OPTS.includes(o) ? `s${OPTS.indexOf(o)}` : 'new')).join(' '), has(1) ? 's1' : '-',
        ...(exits.length ? [`p: ${exits.join(' ')}`] : []), ...(has(2) && has(4) ? ['q: q>s4'] : []), ...(has(2) ? ['r: r>s2'] : []),
        ...(exits.length ? [`check p [${exits}] [${exits.map(x => `w_${x}`)}]`] : []),
        ...(exits.includes('p>s3') ? ['action p>s3 [] []'] : []), ...(has(1) ? ['while s1 [] []'] : []), 'enter g [] []',
      ];
    },
    fixed: true,
  };
};
const formulaIn = (list, a, input) => m => {
  m[list].push(attr('hSM', 'tag', { tagOptions: ['A', 'B'], diagram: {
    states: [{ id: 'hA', x: 0, y: 0 }, { id: 'hB', x: 1, y: 0 }], groups: [],
    arrows: [{ id: 'hArrow', from: 'hA', check: { kind: 'formula', expression: 'v', inputs: [{ name: 'v', attributeId: a, ...input }] }, exits: [{ id: 'hx', to: 'hB' }] }],
  } }));
};
const formulaOf = (m, list) => m[list].find(x => x.id === 'hSM').diagram.arrows[0].check.inputs[0];
/** A state named by id: by a node (on the graph and in a macro), and by another diagram's formula. */
const namedState = (list, graph, a) => ({
  build: (m, i) => {
    stateDiagram(list, a).build(m);
    setting(graph, 'isInState', 'stateId', { attributeId: a }).build(m, `s${i}`);
    formulaIn(list, a, { kind: 'state', stateId: `s${i}` })(m);
  },
  read: m => [setting(graph, 'isInState', 'stateId').read(m), formulaOf(m, list).stateId],
  want: (final, start) => Array(2).fill(final.includes(OPTS[start]) ? `s${start}` : ''),
});
const diagramHolders = (list, graph, a) => ({
  'a state diagram and its graphs': stateDiagram(list, a),
  'a state named by id': namedState(list, graph, a),
  'a value tested by an arrow': {
    build: (m, i) => formulaIn(list, a, { kind: 'attribute', test: { op: '==', value: String(i) } })(m),
    read: m => formulaOf(m, list).test.value,
  },
});
const HOLDERS = {
  cell: {
    ...diagramHolders('attributes', 'graphNodes', 'cTag'),
    ...cellSettings,
    'the default value': own('attributes', 'cTag', 'defaultValue'),
    'the default value left blank': blank(own('attributes', 'cTag', 'defaultValue')),
    'the value outside the parent left blank': blank(own('attributes', 'cTag', 'undefinedValue')),
    'a blank boundary value (= the default)': stays(own('attributes', 'cTag', 'boundaryValue'), ''),
    'an absent boundary value': stays(own('attributes', 'cTag', 'boundaryValue')),
    'an absent value outside the parent': stays(own('attributes', 'cTag', 'undefinedValue')),
    'input parameter default left blank': blank(param('mappings', { tagAttributeId: 'cTag' })),
    'variable initial value left blank': blank({
      build: (m, v) => { m.variables[0].initialValue = v; }, read: m => m.variables[0].initialValue,
    }),
    'skip-empty value left blank': blank({
      build: (m, v) => { m.properties.skipIsolatedEmpty.emptyValue = v; }, read: m => m.properties.skipIsolatedEmpty.emptyValue,
    }),
    'Set Attribute, value blank': blank(setting('graphNodes', 'setAttribute', '_port_value', { attributeId: 'cTag' })),
    // Its port default is 1, so a blank value is option 1, not option 0.
    'Affect Cells Under (set), value blank':
      blank(setting('agentGraphNodes', 'affectCellsUnder', '_port_value', { attributeId: 'cTag', op: 'set' }), 1),
    'the boundary value': own('attributes', 'cTag', 'boundaryValue'),
    'its value outside the parent (sub-attribute)': own('attributes', 'cTag', 'undefinedValue'),
    'input parameter default': param('mappings', { tagAttributeId: 'cTag' }),
    'agent input parameter default': param('agentMappings', { tagAttributeId: 'cTag' }),
    'linked colours': colours('mappings', 'cTag'),
    'Update Attribute wrap count': wrapCount('graphNodes', 'cTag'),
    'preset: the parameter value': {
      build: (m, i) => { isModelTag(m); m.presets[0].state.modelAttrs = { cTag: i, sub: 3 }; },
      read: m => String(m.presets[0].state.modelAttrs.cTag),
    },
    'preset: the value a run starts from': {
      build: (m, i) => { isModelTag(m); m.presets[0].state.startModelAttrs = { cTag: i }; },
      read: m => String(m.presets[0].state.startModelAttrs.cTag),
    },
    'preset: a tag-valued table': {
      build: (m, i) => { m.presets[0].state.interactionTables.tValued = { value: { value: i } }; },
      read: m => String(m.presets[0].state.interactionTables.tValued.value.value),
    },
    'preset: a multi-axis table': {
      fixed: true,
      build: m => { m.presets[0].state.lookupTableData = { tAxes: OPTS.flatMap((_, i) => [100 + i, 200 + i]) }; },
      read: m => m.presets[0].state.lookupTableData.tAxes,
      want: final => final.flatMap(o => { const i = OPTS.indexOf(o); return i < 0 ? [0, 0] : [100 + i, 200 + i]; }),
    },
    'preset: a rows x columns table': {
      fixed: true,
      read: m => Object.keys(m.presets[0].state.interactionTables.tCell).sort(),
      want: final => final.filter(o => OPTS.includes(o)).sort(),
    },
  },
  agent: {
    ...diagramHolders('agentAttributes', 'agentGraphNodes', 'aTag'),
    'Set Attribute, extra slot': setting('agentGraphNodes', 'setAttribute', '_port_value_3', slotCfg('aTag')),
    'Set Attribute, value left unset': unset('agentGraphNodes', 'setAttribute', '_port_value', { attributeId: 'aTag' }),
    'Switch, its own inline value': setting('agentGraphNodes', 'switch', '_port_value', { mode: 'value', valueType: 'tag', tagAttributeId: 'aTag', caseCount: 0 }),
    'Filter Agents': setting('agentGraphNodes', 'filterAgents', '_port_compare', { attributeId: 'aTag', operation: 'equals' }),
    'Set Variable (tag variable)': setting('agentGraphNodes', 'setVariable', '_port_value', { variableId: 'av1' }),
    'Table Lookup, typed row': setting('agentGraphNodes', 'lookupInteraction', '_port_labelA', { tableId: 'tAgent' }),
    'the default value': own('agentAttributes', 'aTag', 'defaultValue'),
    'the default value left blank': blank(own('agentAttributes', 'aTag', 'defaultValue')),
    'input parameter default': param('agentMappings', { tagAttributeId: 'aTag' }),
    'linked colours': colours('agentMappings', 'aTag'),
    'Update Attribute wrap count': wrapCount('agentGraphNodes', 'aTag'),
    'Neighbour Census wires': censusWires('graph'),
    'Neighbour Census wires inside a macro': censusWires('macro'),
  },
  bond: {
    'the default value': own('bondAttributes', 'bTag', 'defaultValue'),
    'the default value left blank': blank(own('bondAttributes', 'bTag', 'defaultValue')),
    'Rewire Bond, blank (= the default)': stays(setting('agentGraphNodes', 'rewireBond', '_port_bondAttr_bTag', {}), ''),
    'Set Bond Attribute, value left unset': unset('agentGraphNodes', 'setBondAttribute', '_port_value', { attributeId: 'bTag' }),
    'Rewire Bond, the new bond\'s value': setting('agentGraphNodes', 'rewireBond', '_port_bondAttr_bTag', {}),
  },
  // Option lists that do not belong to an attribute — the same edit, the same rule.
  'other lists': {
    'input parameter with its own list': {
      ...param('mappings', { tagOptions: OPTS }),
      act: (m, l) => ({ type: 'UPDATE_MAPPING', id: 'hIn', changes: { parameters: m.mappings.find(x => x.id === 'hIn').parameters.map(p => ({ ...p, tagOptions: l })) } }),
    },
    'agent input parameter with its own list': {
      ...param('agentMappings', { tagOptions: OPTS }),
      act: (m, l) => ({ type: 'UPDATE_AGENT_MAPPING', id: 'hIn', changes: { parameters: m.agentMappings.find(x => x.id === 'hIn').parameters.map(p => ({ ...p, tagOptions: l })) } }),
    },
    ...Object.fromEntries(Object.entries({
      'indicator default left blank': blank(own('indicators', 'hInd', 'defaultValue')),
      'indicator default': { build: (m, i, ind) => { ind.defaultValue = String(i); }, read: m => m.indicators.find(x => x.id === 'hInd').defaultValue },
      'Set Indicator': setting('graphNodes', 'setIndicator', '_port_value', { indicatorId: 'hInd' }),
      'end condition on the indicator': {
        build: (m, i) => { m.properties.endConditions.indicatorConditions.push({ id: 'ecH', indicatorId: 'hInd', op: '==', value: String(i) }); },
        read: m => m.properties.endConditions.indicatorConditions.find(c => c.id === 'ecH').value,
      },
      'Update Indicator wrap count': {
        fixed: true, build: m => { m.graphNodes.push(node('h_top', 'updateIndicator', { indicatorId: 'hInd', operation: 'next', _tagLen: N })); },
        read: m => allNodes(m).find(n => n.id === 'h_top').data.config._tagLen, want: final => final.length,
      },
    }).map(([k, h]) => [k, {
      ...h,
      build: (m, i) => {
        const ind = { id: 'hInd', name: 'h', kind: 'standalone', dataType: 'tag', defaultValue: '0', tagOptions: OPTS, accumulationMode: 'persistent' };
        m.indicators.push(ind); h.build(m, i, ind);
      },
      act: (_m, l) => ({ type: 'UPDATE_INDICATOR', id: 'hInd', changes: { tagOptions: l } }),
    }])),
    'table with its own value list': {
      build: (m, i) => {
        lookupPrep('hTab', { valueType: 'tag', valueTagOptions: OPTS, rowKeySource: { kind: 'single' }, colKeySource: { kind: 'single' }, tableValues: { value: { value: i } } })(m);
        m.presets[0].state.interactionTables.hTab = { value: { value: i } };
      },
      act: (_m, l) => ({ type: 'UPDATE_ATTRIBUTE', id: 'hTab', changes: { valueTagOptions: l } }),
      read: m => {
        const [a, b] = [m.attributes.find(x => x.id === 'hTab').tableValues, m.presets[0].state.interactionTables.hTab].map(t => String(t.value.value));
        return a === b ? a : `${a} in the table, ${b} in the preset`;
      },
    },
  },
};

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
    check(`${where}: Get Indicator follows`, cfgOf(m, 'g_read').category === c[2] && cfgOf(m, 'g_other').category === 'Re', cfgOf(m, 'g_read').category);
    const asked = m.attributes.find(x => x.id === 'watcher').diagram.arrows[0].check.inputs.map(x => x.category);
    check(`${where}: the formula of a diagram follows`, eq(asked, [c[2], c[3], 'Re']), asked.join());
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

  // -------------------------------------------------------------------- H
  // EVERY HOLDER of an option position, one row each: an option is DELETED
  // (first / middle / last / two in a row) or the list REORDERED, and the holder
  // must still name the option it named. The expectation is recomputed here from
  // the two lists, never read from the plan under test.
  const EDITS = {
    'delete the FIRST': [OPTS.slice(1)],
    'delete a MIDDLE one': [OPTS.filter((_, i) => i !== 1)],
    'delete the LAST': [OPTS.slice(0, -1)],
    'delete TWO in a row': [OPTS.filter((_, i) => i !== 1), OPTS.filter((_, i) => i !== 1 && i !== 2)],
    'reorder': [['Blue', 'Empty', 'Re', 'Waste', 'Red']],
    'reorder, then delete': [['Blue', 'Empty', 'Re', 'Waste', 'Red'], ['Blue', 'Re', 'Waste', 'Red']],
    'add, then delete': [[...OPTS, 'New'], ['Empty', 'Waste', 'Red', 'Blue', 'New']],
  };
  for (const [scope, holders] of Object.entries(HOLDERS)) {
    for (const [label, lists] of Object.entries(EDITS)) {
      for (const [holder, h] of Object.entries(holders)) {
        // Both a fixture per STARTING option, so no holder passes by luck.
        const starts = h.fixed ? [null] : OPTS.map((_, i) => i);
        for (const start of starts) {
          let m = fixture();
          if (h.build) h.build(m, start);
          for (const l of lists) {
            const r = M.modelReducer({ model: m, isDirty: false, modelVersion: 1 }, h.act ? h.act(m, l)
              : { type: SCOPES[scope].type, id: SCOPES[scope].id, changes: { tagOptions: l } });
            m = r.model;
          }
          const final = lists.at(-1);
          const got = h.read(m);
          const want = h.want ? h.want(final, start) : String(Math.max(0, final.indexOf(OPTS[start])));
          check(`H ${scope} | ${holder} | ${label}${start === null ? '' : `, holding "${OPTS[start]}"`}`, eq(got, want),
            `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
        }
      }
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
  {
    // Wires: a census wired option by option, 'Waste' (1) deleted.
    const m = fixture();
    HOLDERS.agent['Neighbour Census wires'].build(m);
    const base = m.agentGraphEdges, next = reduce(m, 'agent', OPTS.filter((_, i) => i !== 1)).agentGraphEdges;
    const adopt = M.adoptModelEdges;
    const canvas = base.map(e => ({ ...e, style: { strokeWidth: 2 }, selected: true }));
    const wires = es => es.map(e => `${e.id}:${e.sourceHandle.replace('output_value_', '')}`);
    const out = adopt(canvas, base, next);
    check('E9 the canvas takes the moved and the dropped wires', eq(wires(out), wires(next)) && !out.some(e => e.id === 'e1') && out.every(e => e.selected));
    const mine = { id: 'mine', source: 'h_cns', sourceHandle: 'output_value_count_0', target: 'h_sink', targetHandle: 'input_value_y' };
    const redrawn = canvas.map(e => (e.id === 'e2' ? { ...e, targetHandle: 'input_value_z' } : e));
    const e2 = adopt([...redrawn, mine], base, next);
    check('E10 a wire edited or drawn meanwhile is the editor\'s', e2.find(e => e.id === 'e2').sourceHandle === 'output_value_count_2' && e2.at(-1) === mine);
    check('E11 no wire is brought back', eq(wires(adopt(canvas.filter(e => e.id !== 'e3'), base, next)), wires(next.filter(e => e.id !== 'e3'))));
    check('E12 nothing to adopt => the same array', adopt(canvas, base, base) === canvas && adopt(canvas, base, JSON.parse(JSON.stringify(base))) === canvas);
    M.clearHistory();
    M.pushSnapshot({ graph: 'agents', scope: ['root'] }, m.agentGraphNodes, base);
    const drop = model => reduce(model, 'agent', OPTS.filter((_, i) => i !== 1));
    M.replayInHistory(m, drop);
    check('E13 an undo restores the moved wires, not the old ones', eq(wires(M.travel('undo', { ...drop(m), agentGraphEdges: [] }).model.agentGraphEdges), wires(next)));
    M.clearHistory();
  }

  // -------------------------------------------------------------------- F
  // What must NOT move.
  {
    const cut = OPTS.filter((_, i) => i !== 1);
    const put = (nt, cfg, graph = 'graphNodes') => {
      const m = fixture(); m[graph].push(node('x', nt, cfg));
      return cfgOf(reduce(m, graph === 'graphNodes' ? 'cell' : 'agent', cut), 'x');
    };
    check('F1 another attribute\'s slots', (c => c._port_value === '4' && c._port_value_2 === '1' && c.attr_3 === 'cTag')(put('setAttribute', slotCfg('cTag'))));
    check('F2 an amount added to a tag field', put('affectCellsUnder', { attributeId: 'cTag', op: 'add', _port_value: '3' })._port_value === '3');
    check('F3 a typed number that is no option', put('filterNeighbors', { attributeId: 'cTag', _port_compare: '99' })._port_compare === '99');
    check('F4 a node in number mode', put('switch', { mode: 'value', valueType: 'integer', tagAttributeId: 'cTag', caseCount: 1, case_0_value: '3' }).case_0_value === '3');
    const m = fixture();
    m.attributes[0].defaultValue = '3';
    const set = M.modelReducer({ model: m, isDirty: false, modelVersion: 1 },
      { type: 'UPDATE_ATTRIBUTE', id: 'cTag', changes: { tagOptions: cut, defaultValue: '1' } }).model.attributes[0];
    check('F5 a default the same edit sets itself', set.defaultValue === '1' && set.boundaryValue === undefined);
    const renamed = reduce(fixture(), 'cell', ['Empty', 'Waste', 'Re', 'Red', 'Azure']);
    check('F6 a rename touches no graph', renamed.graphNodes.every((n, i) => eq(n, fixture().graphNodes[i])));
    const src = fixture();
    const same = M.modelReducer({ model: src, isDirty: false, modelVersion: 1 }, { type: 'UPDATE_BOND_ATTRIBUTE', id: 'bTag', changes: { tagOptions: OPTS.slice(0, 4) } }).model;
    check('F7 an untouched graph keeps its arrays (the canvas re-reads one that changed)', same.graphNodes === src.graphNodes && same.graphEdges === src.graphEdges);
  }
  return { failures, passed };
}

// ---------------------------------------------------------------------------
const result = run(await load(), console.log);
console.log(`${result.passed} checks passed, ${result.failures} failed`);

const PLAN = 'src/model/tagOptions.ts', CTX = 'src/model/ModelContext.tsx', CASCADE = 'src/model/tagOptionCascade.ts', DIAGRAM = 'src/model/stateMachine.ts';
/** The cascade no longer reaches ONE holder ⇒ that holder's own rows must fail. */
const forgets = (holder, from, to, file = CASCADE) => ({ what: `forgotten: ${holder}`, hits: `| ${holder} |`, edits: [{ file, from, to }] });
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
  { what: 'the categories that nodes name not renamed', edits: [
    { file: CASCADE, from: "(nt === 'getIndicator' || nt === 'ovReadIndicator' || nt === 'ovCollectSpatial')", to: 'false' }] },
  { what: 'the category in a formula not renamed', edits: [
    { file: CASCADE, from: '? { ...x, category: edit.renames.get(x.category) ?? x.category } : x', to: '? x : x' }] },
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
  forgets('Set Attribute, extra slot', "return slot && cfg[k] === h.attrId ?", 'return false ?'),
  forgets('Set Attribute, value left unset', "isUnset(cfg[key]) ? unsetValue(nt) : cfg[key]!;", "cfg[key]; if (held === undefined) continue;"),
  forgets('Set Cell At Position', "    case 'setCellAtPosition':\n", ''),
  forgets('Switch, its own inline value', "? ['_port_value', ...Array.from(", '? [...Array.from('),
  forgets('Filter Neighbors', "    case 'filterNeighbors':\n", ''),
  forgets('Filter Agents', "    case 'filterAgents':\n", ''),
  forgets('Set Variable (tag variable)', "    case 'setVariable':\n", ''),
  forgets('Set Array Element (tag array)', "    case 'setArrayElement':\n", ''),
  forgets('Table Lookup, typed row', "['_port_labelA']", '[]'),
  forgets('Table Lookup, typed column', "['_port_labelB']", '[]'),
  forgets('Table Lookup, typed index on a multi-axis table', '[`_port_axis_${i}`]', '[]'),
  forgets('Affect Cells Under (set)', "op !== 'add' && op !== 'subtract' ?", 'false ?'),
  forgets('Overseer Set Model Attribute', "    case 'ovSetModelAttribute':\n", ''),
  forgets("Rewire Bond, the new bond's value", "    case 'rewireBond': {", "    case 'none': {"),
  forgets('the default value', "['defaultValue', 'boundaryValue'", "['boundaryValue'"),
  forgets('the default value left blank', "if (v === undefined || v !== was[key] || (v === '' && key === 'boundaryValue')) continue;", "if (v === undefined || v !== was[key] || v === '') continue;"),
  forgets('the value outside the parent left blank', "(v === '' && key === 'boundaryValue')", "(v === '' && key !== 'defaultValue')"),
  forgets('a blank boundary value (= the default)', " || (v === '' && key === 'boundaryValue')", ''),
  forgets('an absent boundary value', 'if (v === undefined || v !== was[key]', 'if (v !== was[key]'),
  forgets('Affect Cells Under (set), value blank', "v === undefined || v === '';", 'v === undefined;'),
  forgets('Rewire Bond, blank (= the default)', "v === undefined || v === '';", 'v === undefined;'),
  forgets('the boundary value', "'boundaryValue', 'undefinedValue'] as", "'undefinedValue'] as"),
  forgets('its value outside the parent (sub-attribute)', "'boundaryValue', 'undefinedValue'] as", "'boundaryValue'] as"),
  forgets('input parameter default', "mappings: after.mappings.map(x => remapMapping(x, attrId, edit)),", ''),
  forgets('agent input parameter default', 'agentMappings: after.agentMappings.map(x => remapMapping(x, attrId, edit))', ''),
  { ...forgets('linked colours', 'agentMappings: after.agentMappings.map(x => remapMapping(x, attrId, edit))', ''), hits: 'H agent | linked colours |' },
  forgets('Update Attribute wrap count', "if (nt === 'updateAttribute' &&", 'if (false &&'),
  forgets('Neighbour Census wires', 'mapEdges(agentNodes, model.agentGraphEdges ?? [])', 'model.agentGraphEdges'),
  forgets('Neighbour Census wires inside a macro', 'edges = mapEdges(d.nodes, d.edges)', 'edges = d.edges'),
  forgets('preset: the parameter value', "['modelAttrs', 'startModelAttrs'] as const", "['startModelAttrs'] as const"),
  forgets('preset: the value a run starts from', "['modelAttrs', 'startModelAttrs'] as const", "['modelAttrs'] as const"),
  forgets('preset: a multi-axis table', "tableValues: undefined, tableData: v }).tableData", "tableValues: undefined, tableData: v }) && v"),
  forgets('preset: a tag-valued table', "tableValues: v, tableData: undefined }).tableValues", "tableValues: v, tableData: undefined }) && v"),
  forgets('preset: a rows x columns table', "tableValues: v, tableData: undefined }).tableValues", "tableValues: v, tableData: undefined }) && v"),
  forgets('input parameter with its own list', 'mappings = state.model.mappings.map(m =>\n        m.id === action.id ? followParamOptions(m, { ...m, ...action.changes })', 'mappings = state.model.mappings.map(m =>\n        m.id === action.id ? ({ ...m, ...action.changes })', CTX),
  forgets('agent input parameter with its own list', '(state.model.agentMappings ?? []).map(m =>\n        m.id === action.id ? followParamOptions(m, { ...m, ...action.changes })', '(state.model.agentMappings ?? []).map(m =>\n        m.id === action.id ? ({ ...m, ...action.changes })', CTX),
  forgets('indicator default', 'defaultValue: move(i.defaultValue)', ''),
  forgets('Set Indicator', "n.data.nodeType === 'setIndicator'", 'false'),
  forgets('end condition on the indicator', 'value: move(c.value)', ''),
  forgets('Update Indicator wrap count', "n.data.nodeType === 'updateIndicator'", 'false'),
  forgets('table with its own value list', 'updatedModel = applyTableValueListEdit(oldAttr, updatedModel);', '', CTX),
  forgets('a state diagram and its graphs', 'edit.fromOld.forEach(oi => states.push(d.states[oi]', 'edit.fromOld.forEach((_oi, ni) => states.push(d.states[ni]', DIAGRAM),
  forgets('a state diagram and its graphs', "if (gone.has(def.owner.elementId)) return [];", '', DIAGRAM),
  forgets('a state diagram and its graphs', 'const exits = a.exits.filter(x => kept.has(x.to));', 'const exits = a.exits;', DIAGRAM),
  forgets('a state named by id', "n.data.nodeType === 'isInState'", 'false', DIAGRAM),
  forgets('a state named by id', "{ ...x, stateId: '' } : x", 'x : x', DIAGRAM),
  forgets('a value tested by an arrow', 'const value = remapTagIndex(edit, x.test.value);', 'const value = x.test.value;', DIAGRAM),
  { what: 'the canvas does not adopt moved wires', hits: ' E9 ', edits: [{ file: 'src/modeler/vpl/adoptModelConfigs.ts', from: 'if (changed.size === 0) return edges;', to: 'return edges;' }] },
];
let controlFailures = 0;
const mutated = await Promise.allSettled(CONTROLS.map(c => load(c.edits)));
CONTROLS.forEach((c, i) => {
  const m = mutated[i];
  if (m.status === 'rejected') { controlFailures++; console.log(`FAIL  control ${i + 1} (${c.what}) — ${m.reason.message}`); return; }
  let r;
  // A throw is not a discriminating check: it would hide what the suite measures.
  const failed = [];
  try { r = run(m.value, l => failed.push(l)); } catch (e) { controlFailures++; console.log(`FAIL  control ${i + 1} (${c.what}) — the suite threw: ${e.message}`); return; }
  if (c.hits && !failed.some(l => l.includes(c.hits))) { controlFailures++; console.log(`FAIL  control ${i + 1} — ${c.what} ⇒ its own rows still PASSED`); }
  else if (r.failures > 0) console.log(`  ok  control ${i + 1} — ${c.what} ⇒ ${r.failures} checks FAIL`);
  else { controlFailures++; console.log(`FAIL  control ${i + 1} — ${c.what} ⇒ the suite still PASSED`); }
});
rmSync(dir, { recursive: true, force: true });
const bad = result.failures + controlFailures;
console.log(bad === 0 ? `TAG OPTIONS ✓ — ${result.passed} checks, ${CONTROLS.length}/${CONTROLS.length} controls discriminate` : `${bad} FAILURE(S)`);
process.exit(bad === 0 ? 0 : 1);
