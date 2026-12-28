#!/usr/bin/env node
/**
 * Generates public/models/Organism.gcaproj — the sample for STATE MACHINES: a small body
 * whose cells all come from a few stem cells, each kind with its own attributes and rules.
 *
 * Three machines run on every cell, one after the other:
 *   Life        Alive { Young → Mature → Old } → Dying. "Age" is an ordinary attribute.
 *   Type        Stem → Red cell | Skin | Neuron { Quiet → Firing → Recovering }
 *               | Sperm line { Germ cell { Spermatogonium → Spermatocyte } → Sperm }. Belongs to Alive.
 *   Metabolism  Resting → Growing → Dividing. Belongs to Alive; "Energy" belongs to Growing.
 *
 * WHY IT STAYS ALIVE AND NEVER OVERFLOWS. A dividing stem cell always leaves one stem cell
 * and one new cell, and stem cells do not age, so their number never changes. All others
 * have a limited life. The body is therefore as large as (births per generation) × (life).
 *
 * `diagramLib.mjs` turns the descriptions into diagrams.
 * Re-run: node scripts/gen-organism.mjs
 * (The thumbnail and a saved start in the present file are kept.)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagramOf, graph, tidy } from './diagramLib.mjs';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models/Organism.gcaproj');
const WORLD = 150, STEM_CELLS = 14, VIEW = 'cellsView';
const [TYPE, LIFE, METABOLISM] = ['cellType', 'life', 'metabolism'];

// ---------------------------------------------------------------------------
// Words for the graphs below
// ---------------------------------------------------------------------------
const set = (g, from, attributeId, value) => (Array.isArray(value)
  ? g.then(from, 'setAttribute', { attributeId }, { value })
  : g.then(from, 'setAttribute', { attributeId, _port_value: String(value) }));
const add = (g, from, attributeId, value = 1) => (Array.isArray(value)
  ? g.then(from, 'updateAttribute', { attributeId, operation: 'increment' }, { value })
  : g.then(from, 'updateAttribute', { attributeId, operation: 'increment', _port_value: String(value) }));
const own = (g, attributeId) => g.get('getCellAttribute', 'value', { attributeId });
const number = (g, value) => g.get('getConstant', 'value', { constType: 'float', constValue: String(value) });
/** A Math Expression over named values: `{ x: port }`. */
const math = (g, expression, inputs) => {
  const names = Object.keys(inputs), letters = 'abcdefgh';
  return g.get('expression', 'result', { expression, visibleCount: names.length, ...Object.fromEntries(names.map((n, i) => [`_varName_${letters[i]}`, n])) },
    Object.fromEntries(names.map((n, i) => [letters[i], inputs[n]])));
};
/** Paint the cell in a colour between several, by the value of an attribute. */
const paintScale = (g, from, attributeId, stops) => {
  const scale = g.node('colorScale', { method: 'linear', stopCount: stops.length, ...Object.fromEntries(stops.flatMap(([at, r, gr, b], i) => [[`stop_${i}_position`, String(at)], [`stop_${i}_r`, String(r)], [`stop_${i}_g`, String(gr)], [`stop_${i}_b`, String(b)]])) });
  g.value(own(g, attributeId), scale, 't');
  return g.then(from, 'setCellLooks', { mappingId: VIEW, useGlyph: false, setBackground: true, fallbackToGlyphColor: false }, { r: [scale, 'r'], g: [scale, 'g'], b: [scale, 'b'] });
};
/** The cell grows or shrinks towards it by itself. Said in EVERY generation ("while here"), not
 *  once on entering: made when WebGPU kept a target size only for the generation that set it. */
const size = (g, from, radius) => g.then(from, 'setTargetRadius', { _port_value: String(radius) });

// ---------------------------------------------------------------------------
// Two macros that several states use
// ---------------------------------------------------------------------------
const PLACE = 'macro_take_place';
function takePlace() {
  const g = graph(PLACE);
  const start = g.node('macroInput', { macroDefId: PLACE }), end = g.node('macroOutput', { macroDefId: PLACE });
  const centre = g.node('getGridDimensions', { withCenter: true }), me = g.node('getSelfPosition');
  const dx = math(g, 'x - center', { x: [me, 'x'], center: [centre, 'centerX'] }), dy = math(g, 'y - center', { y: [me, 'y'], center: [centre, 'centerY'] });
  const distance = math(g, 'sqrt(dx*dx + dy*dy) + 0.01', { dx, dy });
  const pull = math(g, '3 * tanh((place * body - distance) / 4)', { place: [start, 'place'], body: g.get('getModelAttribute', 'value', { attributeId: 'bodyRadius' }), distance });
  const sideways = [start, 'sideways'];
  const push = g.then([start, 'do'], 'applyForce', {}, {
    fx: math(g, '(dx*pull - dy*sideways) / distance', { dx, dy, pull, sideways, distance }),
    fy: math(g, '(dy*pull + dx*sideways) / distance', { dx, dy, pull, sideways, distance }),
  });
  g.flow(push, end, 'next');
  const port = (portId, label, category, dataType, node) => ({ portId, label, dataType, category, internalNodeId: node, internalPortId: portId });
  return {
    id: PLACE, name: 'Take Place in the Body', nodes: g.nodes, edges: g.edges,
    exposedInputs: [port('do', 'DO', 'flow', 'any', start), port('place', 'Place (0 centre, 1 skin)', 'value', 'float', start), port('sideways', 'Sideways', 'value', 'float', start)],
    exposedOutputs: [port('next', 'NEXT', 'flow', 'any', end)],
  };
}
/** Pull the cell to a circle around the centre: 0 is the centre, 1 the skin. */
const place = (g, from, where, sideways) => g.then(from, 'macro', { macroDefId: PLACE }, { place: Array.isArray(where) ? where : number(g, where), ...(sideways ? { sideways } : {}) }, { label: 'Take Place in the Body' });

/**
 * The net of neurons: they push each other away, so that it covers the whole ring, and pull on
 * their connections. The engine's own bond springs are not used: WebGPU did not have them when this was made.
 */
const NET = 'macro_hold_net';
function holdNet() {
  const g = graph(NET);
  const start = g.node('macroInput', { macroDefId: NET }), end = g.node('macroOutput', { macroDefId: NET });
  /** A force along the line to another agent. `strength` is per unit of length, > 0 pulls. */
  const force = (from, other, strength) => {
    const offset = g.node('getAgentOffset');
    g.value(other, offset, 'agentId');
    const along = axis => math(g, strength, { d: [offset, axis], distance: [offset, 'distance'] });
    g.then(from, 'applyForce', {}, { fx: along('dx'), fy: along('dy') });
  };
  // Only neurons have a Charge, so the filter leaves out all other cells.
  const near = g.get('filterAgents', 'result', { attributeId: 'charge', operation: 'greater', _port_compare: '-1' }, { agents: g.get('getNearbyAgents', 'agents', { _port_radius: '11' }) });
  const each = g.node('forEachInArray', {}, 'Push the others away');
  g.flow([start, 'do'], each, 'do');
  g.value(near, each, 'array');
  force([each, 'body'], [each, 'element'], '-4 * d / (distance*distance + 1)');
  const bond = g.node('forEachBond', {}, 'Pull on the connections');
  g.flow([each, 'next'], bond, 'do');
  force([bond, 'body'], [bond, 'partnerId'], '0.4 * d * max(0, distance - 9) / (distance + 0.01)');
  g.flow([bond, 'next'], end, 'next');
  const port = node => ({ dataType: 'any', category: 'flow', internalNodeId: node });
  return { id: NET, name: 'Hold the Net', nodes: g.nodes, edges: g.edges, exposedInputs: [{ portId: 'do', label: 'DO', ...port(start), internalPortId: 'do' }], exposedOutputs: [{ portId: 'next', label: 'NEXT', ...port(end), internalPortId: 'next' }] };
}

// ---------------------------------------------------------------------------
// Inputs of formulas
// ---------------------------------------------------------------------------
const attribute = attributeId => ({ kind: 'attribute', attributeId });
const wanted = attributeId => ({ kind: 'modelAttribute', attributeId });
const isIn = (attributeId, stateId) => ({ kind: 'state', attributeId, stateId });
/** `dice < 1` is true once in `sides` generations, on average. */
const dice = sides => ({ kind: 'random', min: '0', max: String(sides) });

// ---------------------------------------------------------------------------
// Life
// ---------------------------------------------------------------------------
const life = diagramOf(LIFE, 'Life', {
  colorsOf: 'lifeView',
  states: {
    Young: { at: [60, 80], in: 'Alive' },
    Mature: { at: [300, 80], in: 'Alive' },
    Old: { at: [540, 80], in: 'Alive' },
    Dying: {
      at: [300, 280],
      // It shrinks away.
      while: (g, from) => {
        const gone = g.get('statement', 'result', { operation: '<', _port_y: '0.2' }, { x: g.get('getRadius', 'value') });
        g.then(g.then(size(g, from, 0), 'conditional', {}, { condition: gone }, { into: 'check', out: 'then' }), 'killAgent');
      },
    },
  },
  groups: {
    Alive: {
      box: [20, 20, 710, 140], start: 'Young',
      while: (g, from) => add(g, from, 'age'),
      divided: (g, from) => set(g, set(g, from, LIFE, 0), 'age', 0),
    },
  },
  arrows: [
    { from: 'Young', to: 'Mature', when: { formula: 'age > 60', inputs: { age: attribute('age') } } },
    { from: 'Mature', to: 'Old', when: { formula: 'age > lifespan AND NOT stem', inputs: { age: attribute('age'), lifespan: attribute('lifespan'), stem: isIn(TYPE, `${TYPE}_s_stem`) } } },
    { from: 'Old', to: 'Dying', when: { formula: 'dice < 1', inputs: { dice: dice(200) } } },
    { from: 'Alive', to: 'Dying', when: { formula: 'crowd > 9 AND dice < 1 AND NOT stem', inputs: { crowd: { kind: 'agentCount', among: 'nearby', radius: '5' }, dice: dice(300), stem: isIn(TYPE, `${TYPE}_s_stem`) } } },
  ],
});

// ---------------------------------------------------------------------------
// Type
// ---------------------------------------------------------------------------
const lives = generations => (g, from) => set(g, from, 'lifespan', generations);
const integer = (g, min, max, label) => g.get('getRandom', 'value', { randomType: 'integer', _port_min: String(min), _port_max: String(max) }, {}, label);
const [RED, QUIET] = [1, 6];
/** Other cells within `radius` whose Type is `option`: a Filter Agents node. */
const others = (g, radius, option) => {
  const filter = g.node('filterAgents', { attributeId: TYPE, operation: 'equals' });
  g.value(g.get('getNearbyAgents', 'agents', { _port_radius: String(radius) }), filter, 'agents');
  g.value(g.get('getConstant', 'value', { constType: 'tag', constValue: String(option), tagAttributeId: TYPE }), filter, 'compare');
  return filter;
};

const type = diagramOf(TYPE, 'Type', {
  colorsOf: VIEW,
  states: {
    Stem: {
      at: [420, 30],
      while: (g, from) => place(g, size(g, from, 2.1), 0),
      // Daughter 1 will leave by one of the arrows; daughter 0 stays a stem cell.
      divided: (g, from, daughter) => {
        const [node] = set(g, from, 'committed', g.get('statement', 'result', { operation: '==', _port_y: '1' }, { x: daughter }));
        g.comment('One daughter stays a stem cell. The other is committed: next generation it leaves by one of the arrows.', node);
      },
    },
    'Red cell': {
      at: [120, 160],
      enter: lives(1500),
      while: (g, from) => {
        // Full of oxygen in the upper part of the body, used up on the way through the lower part.
        const oxygen = math(g, 'max(oxygen * 0.985, min(1, (center - y) / 8))', {
          oxygen: own(g, 'oxygen'), center: [g.node('getGridDimensions', { withCenter: true }), 'centerY'], y: [g.node('getSelfPosition'), 'y'],
        });
        const [node] = place(g, set(g, size(g, from, 1.1), 'oxygen', oxygen), 0.36, g.get('getModelAttribute', 'value', { attributeId: 'bloodFlow' }));
        g.comment('The upper part of the body is the lung: there the cell fills up with oxygen. On the way through the lower part it loses it.', node);
      },
    },
    Skin: {
      at: [720, 160],
      enter: lives(2600),
      // It hardens with time and is pushed outwards by the younger skin below it.
      while: (g, from) => place(g, add(g, size(g, from, 1.9), 'keratin', 0.0004), math(g, '1 + 0.12 * keratin', { keratin: own(g, 'keratin') })),
    },
    Spermatogonium: { at: [60, 396], in: 'Germ cell', enter: lives(2500) },
    Spermatocyte: { at: [60, 476], in: 'Germ cell' },
    Sperm: {
      at: [60, 566], in: 'Sperm line', enter: lives(500),
      // They leave the body and swim around it.
      while: (g, from) => place(g, size(g, from, 0.65), math(g, '1.32 + 0.08 * sin(age / 6)', { age: own(g, 'age') }), number(g, -1.6)),
    },
    Quiet: {
      at: [560, 390], in: 'Neuron',
      while: (g, from) => {
        const lonely = g.get('statement', 'result', { operation: '<', _port_y: '3' }, { x: g.get('getBondDegree', 'value') });
        const branch = g.then(from, 'conditional', {}, { condition: lonely }, { into: 'check', out: 'then' });
        const [node] = g.then(branch, 'formBond', {}, { targetAgent: g.get('pickRandomAgent', 'value', {}, { agents: [others(g, 13, QUIET), 'result'] }) });
        g.comment('A neuron with fewer than three connections grows one to another quiet neuron near it.', node);
      },
    },
    Firing: { at: [800, 390], in: 'Neuron', enter: (g, from) => set(g, from, 'charge', 1) },
    Recovering: { at: [680, 510], in: 'Neuron' },
  },
  groups: {
    'Sperm line': {
      box: [16, 310, 238, 318], start: 'Spermatogonium',
      // Two divisions without copying the DNA in between: 4 → 2 → 1.
      divided: (g, from) => set(g, from, 'dna', math(g, 'dna / 2', { dna: own(g, 'dna') })),
    },
    // The two that still divide, inside the body.
    'Germ cell': { box: [38, 346, 194, 192], in: 'Sperm line', start: 'Spermatogonium', while: (g, from) => place(g, size(g, from, 1.8), 0.8) },
    Neuron: {
      box: [520, 330, 470, 250], start: 'Quiet',
      // Not all at once: the net is renewed neuron by neuron.
      enter: (g, from) => set(g, from, 'lifespan', integer(g, 3000, 9000)),
      while: (g, from) => {
        const held = g.then(set(g, size(g, from, 1.6), 'charge', math(g, 'charge * 0.95', { charge: own(g, 'charge') })), 'macro', { macroDefId: NET }, {}, { label: 'Hold the Net' });
        place(g, held, 0.62);
      },
    },
  },
  arrows: [
    // What the body lacks comes first: the stem cell counts the neurons and the red cells around it.
    { from: 'Stem', to: 'Neuron', when: { formula: 'committed AND neurons < wanted', inputs: { committed: attribute('committed'), neurons: { kind: 'agentCount', among: 'nearby', radius: '40', attributeId: 'charge', test: { op: '>', value: '-1' } }, wanted: wanted('neuronsWanted') } } },
    { from: 'Stem', to: 'Red cell', when: { formula: 'committed AND blood < wanted', inputs: { committed: attribute('committed'), blood: { kind: 'agentCount', among: 'nearby', radius: '40', attributeId: TYPE, test: { op: '==', value: String(RED) } }, wanted: wanted('redCellsWanted') } } },
    {
      from: 'Stem', exits: [{ to: 'Skin' }, { to: 'Sperm line' }],
      when: (g, from, exit) => {
        const leaves = g.then(from, 'conditional', {}, { condition: own(g, 'committed') }, { into: 'check', out: 'then' });
        const kind = g.then(leaves, 'conditional', {}, { condition: g.get('getRandom', 'value', { randomType: 'bool', _port_probability: '0.85' }) }, { into: 'check', out: 'then' });
        exit(kind, 'Skin');
        exit([kind[0], 'else'], 'Sperm line');
        g.comment('The arrows to Neuron and Red cell are tested first. Whoever comes this far finds enough of both.', kind[0]);
      },
    },
    { from: 'Spermatogonium', to: 'Spermatocyte', when: { formula: 'dna == 2', inputs: { dna: attribute('dna') } } },
    { from: 'Spermatocyte', to: 'Sperm', when: { formula: 'dna == 1', inputs: { dna: attribute('dna') } } },
    { from: 'Quiet', to: 'Firing', when: { formula: '(firing > 0 AND dice < 1) OR spark < 1', inputs: { firing: { kind: 'agentCount', among: 'bonded', attributeId: TYPE, test: { op: '==', value: String(QUIET + 1) } }, dice: dice(4), spark: dice(3000) } } },
    { from: 'Firing', to: 'Recovering', when: { formula: 'charge < 0.5', inputs: { charge: attribute('charge') } } },
    { from: 'Recovering', to: 'Quiet', when: { formula: 'charge < 0.02', inputs: { charge: attribute('charge') } } },
  ],
});

// ---------------------------------------------------------------------------
// Metabolism
// ---------------------------------------------------------------------------
const metabolism = diagramOf(METABOLISM, 'Metabolism', {
  colorsOf: 'metabolismView',
  states: {
    Resting: { at: [40, 40] },
    Growing: {
      at: [340, 40],
      // Red cells passing by bring energy.
      // It grows to twice its area, so that each daughter is as large as the mother was.
      while: (g, from) => add(g, size(g, from, 2.9), 'energy', math(g, '1 + blood', { blood: [others(g, 8, RED), 'count'] })),
    },
    Dividing: {
      at: [340, 200],
      enter: (g, from) => g.then(from, 'divideAgent', { axisSource: 'tension', partition: 'tension', daughterBond: 'auto', conserve: 'area' }),
    },
  },
  arrows: [
    {
      from: 'Resting', to: 'Growing',
      when: {
        formula: 'mature AND crowd < 9 AND (stem OR germ)',
        inputs: {
          mature: isIn(LIFE, life.elementId('Mature')), crowd: { kind: 'agentCount', among: 'nearby', radius: '5' },
          stem: isIn(TYPE, type.elementId('Stem')), germ: isIn(TYPE, type.elementId('Germ cell')),
        },
      },
    },
    { from: 'Growing', to: 'Dividing', when: { formula: 'energy >= 60', inputs: { energy: attribute('energy') } } },
    { from: 'Dividing', to: 'Resting', when: 'always' },
  ],
});

// ---------------------------------------------------------------------------
// The canvas
// ---------------------------------------------------------------------------
const g = graph('organism');
const run = (from, attributeId) => g.then(from, 'runStateMachine', { attributeId });
// Metabolism comes last: while a cell is Growing, its size there replaces the one of its Type.
const [lastRun] = run(run(run([g.node('behaviourStep'), 'do'], LIFE), TYPE), METABOLISM);
g.comment('Every cell runs three state machines. The rules are in their diagrams: Attributes > Life, Type, Metabolism. Dying cells have no Type and no Metabolism, so those two do nothing for them.', lastRun);
// The charts. Not in "while here" of the states: that does not run in a generation in which the
// cell takes an arrow, so the curves would jump whenever neurons fire.
let counted = [lastRun, 'next'];
for (const [indicatorId, state] of [['redCells', 'Red cell'], ['neurons', 'Neuron'], ['skinCells', 'Skin'], ['spermLine', 'Sperm line']]) {
  const branch = g.then(counted, 'conditional', {}, { condition: g.get('isInState', 'result', { attributeId: TYPE, stateId: type.elementId(state) }) }, { into: 'check', out: 'then' });
  const [added] = g.then(branch, 'updateIndicator', { indicatorId, operation: 'increment', _port_value: '1' });
  if (indicatorId === 'redCells') g.comment('For the charts: every cell adds 1 to the indicator of its kind, and all four start at 0 in every generation. Linked indicators would not do, they count cells of a grid.', added);
  counted = [branch[0], 'next'];
}
const [lastDivided] = run(run([g.node('divisionEvent'), 'do'], LIFE), TYPE);
g.comment('Here the machines run their "when divided" actions, once for each daughter.', lastDivided);
const init = g.node('agentInit');
const loop = g.node('loop', { mode: 'count', _port_count: String(STEM_CELLS) });
g.flow([init, 'do'], loop, 'do');
const near = (out) => g.get('getRandom', 'value', { randomType: 'float', _port_min: String(WORLD / 2 - 5), _port_max: String(WORLD / 2 + 5) }, {}, `Start ${out}`);
const create = g.node('createAgent', { _port_radius: '2.1' });
g.flow([loop, 'body'], create, 'do');
g.value(near('X'), create, 'x');
g.value(near('Y'), create, 'y');
const aged = g.then([create, 'next'], 'setAttribute', { attributeId: 'age' }, { agentId: [create, 'handle'], value: integer(g, 0, 60, 'Start Age') });
const [added] = g.then(aged, 'addAgentToWorld', {}, { handle: [create, 'handle'] });
g.comment('The body begins with these stem cells. Their number never changes.', added);

// The view "Cells" paints every Type in its colour (a list in the view itself). These
// branches go over it: three kinds by what they carry, and the dying, which have no Type.
let seen = [g.node('agentOutputMapping', { mappingId: VIEW }), 'do'];
for (const [attributeId, stateId, paint] of [
  [TYPE, type.elementId('Red cell'), (from) => paintScale(g, from, 'oxygen', [[0, 96, 14, 34], [1, 255, 66, 56]])],
  [TYPE, type.elementId('Skin'), (from) => paintScale(g, from, 'keratin', [[0, 244, 168, 150], [1, 134, 92, 70]])],
  [TYPE, type.elementId('Neuron'), (from) => paintScale(g, from, 'charge', [[0, 62, 66, 168], [0.5, 190, 120, 255], [1, 255, 246, 170]])],
  [LIFE, life.elementId('Dying'), (from) => g.then(from, 'setCellLooks', { mappingId: VIEW, useGlyph: false, setBackground: true, fallbackToGlyphColor: false, _port_r: '74', _port_g: '62', _port_b: '88' })],
]) {
  const branch = g.then(seen, 'conditional', {}, { condition: g.get('isInState', 'result', { attributeId, stateId }) }, { into: 'check', out: 'then' });
  const [painted] = paint(branch);
  if (attributeId === LIFE) g.comment('The view "Cells" gives every Type its colour. These four go over it: blood by Oxygen, skin by Keratin, neurons by Charge, and the dying, which have no Type.', painted);
  seen = [branch[0], 'next'];
}

const attributeOf = (id, name, dataType, defaultValue, description, extra = {}) => ({ id, name, type: dataType, description, isModelAttribute: false, defaultValue, ...extra });
const belongsTo = (parentAttributeId, { states = [], groups = [], none = '0' }) => ({ parentAttributeId, parentValues: states.map(String), ...(groups.length > 0 ? { parentGroups: groups } : {}), undefinedValue: none });
const slider = (id, name, dataType, defaultValue, min, max, description) => ({ id, name, type: dataType, description, isModelAttribute: true, defaultValue: String(defaultValue), hasRange: true, min, max });
const tag = (id, name, m, description, extra) => attributeOf(id, name, 'tag', '0', description, { tagOptions: m.tagOptions, diagram: m.diagram, ...extra });
const view = (id, name, linkedAttributeId, description, colors) => ({ id, name, description, isAttributeToColor: true, linked: true, linkedAttributeId, linkedColors: { tag: colors.map(([r, gr, b]) => ({ r, g: gr, b })) } });
const alive = [life.elementId('Alive')];
const chart = (id, name) => ({ id, name, kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', watched: true });

const model = {
  schemaVersion: 1,
  properties: {
    createdDate: '2026-12-27',
    name: 'Organism',
    description: 'A small body that builds and renews itself from fourteen stem cells: blood that carries oxygen, a net of neurons that fires, a skin that hardens and wears off, and sperm cells that leave it. Three state machines run in every cell (Life, Type and Metabolism), and each kind of cell has its own attributes and rules. Wipe a part away with the brush and watch it grow back.',
    ruleDescription: 'LIFE: a cell is Young, Mature, then Old, and dies; "Age" is an ordinary attribute that Alive counts up. TYPE (only while alive): a stem cell divides into one stem cell and one new cell, which becomes a neuron or a red cell if the body has too few of them, else skin or a spermatogonium. The sperm line halves its DNA with each of its two divisions. A neuron fires when a connected one does, or now and then by itself, and then has to recover. METABOLISM (only while alive): a mature cell of a kind that divides grows, faster with red cells near, and divides when it has enough energy.',
    author: '', modelAuthor: '', tags: ['agents', 'state machines', 'stem cells', 'differentiation', 'neurons', 'tissue', 'self-organisation'],
    dimension: '2d', gridWidth: WORLD, gridHeight: WORLD, gridDepth: 1,
    topology: '2d-grid', boundaryTreatment: 'constant', updateMode: 'synchronous', engine: 'auto', useWasm: true, useWebGPU: false,
  },
  topologyMode: { gridCells: false, agents: true },
  centerBased: {
    enabled: true, agentTarget: 'auto', agentUpdateMode: 'sync', maxAgents: 2000, maxBonds: 3, worldWidth: WORLD, worldHeight: WORLD,
    seedCount: 0, seedPattern: 'none', defaultRadius: 2.1, growthRate: 0.03,
    repulsionStiffness: 2, adhesionStiffness: 0, interactionRange: 1.2, drag: 1, timeStep: 0.2, momentum: 0, maxSpeed: 0, neighbourQueryRadius: 40,
    useBondingPhysics: false, autoBond: false, bondRestLength: 9, positionalIterations: 4,
    agentCapabilities: {
      motion: 'force', body: true, collision: 'positional', bonds: 'data', charge: 'off', autoBond: false, growth: true, division: true, lifespan: false,
      populationBirth: true, populationDeath: true, sensing: true, sensingHeadingSource: 'velocity', orientation: false, fieldCoupling: false, appearance: true,
    },
  },
  attributes: [
    slider('bodyRadius', 'Body Radius', 'float', 48, 25, 60, 'Distance of the skin from the centre. All other places are parts of it.'),
    slider('bloodFlow', 'Blood Flow', 'float', 2.2, -4, 4, 'How fast the red cells go around. Below 0 they turn the other way.'),
    slider('redCellsWanted', 'Red Cells Wanted', 'integer', 70, 0, 150, 'New cells become red cells until there are about this many.'),
    slider('neuronsWanted', 'Neurons Wanted', 'integer', 28, 0, 60, 'New cells become neurons until there are about this many.'),
  ],
  agentAttributes: [
    tag(LIFE, 'Life', life, 'How far the cell is in its life.', {}),
    tag(TYPE, 'Type', type, 'What kind of cell it is. A dying cell has none.', belongsTo(LIFE, { groups: alive })),
    tag(METABOLISM, 'Metabolism', metabolism, 'Whether it rests, grows or divides. A dying cell has none.', belongsTo(LIFE, { groups: alive })),
    attributeOf('age', 'Age', 'integer', '0', 'Generations since the cell was born (or began to die). An ordinary attribute: Alive adds 1 in every generation.'),
    attributeOf('lifespan', 'Lifespan', 'integer', '1000', 'The Age at which the cell becomes Old. Each Type sets its own.'),
    attributeOf('committed', 'Committed', 'bool', 'false', 'This daughter will not stay a stem cell.', belongsTo(TYPE, { states: [0], none: 'false' })),
    attributeOf('oxygen', 'Oxygen', 'float', '0', 'How much oxygen the red cell carries, 0 to 1.', belongsTo(TYPE, { states: [RED] })),
    attributeOf('keratin', 'Keratin', 'float', '0', 'How hard the skin cell is, 0 to 1.', belongsTo(TYPE, { states: [2] })),
    attributeOf('dna', 'DNA', 'integer', '4', 'Copies of the DNA: 4 before the two divisions, 1 in a sperm cell.', belongsTo(TYPE, { groups: [type.elementId('Sperm line')] })),
    attributeOf('charge', 'Charge', 'float', '0', 'How excited the neuron is: 1 when it fires, then less and less.', belongsTo(TYPE, { groups: [type.elementId('Neuron')] })),
    attributeOf('energy', 'Energy', 'float', '0', 'Collected while Growing. The cell divides at 60.', belongsTo(METABOLISM, { states: [1] })),
  ],
  bondAttributes: [], modelAttributes: [], neighborhoods: [], mappings: [], variables: [], agentVariables: [],
  agentMappings: [
    view(VIEW, 'Cells', TYPE, 'Each Type in its own colour; red cells by Oxygen, neurons by Charge, skin by Keratin.',
      [[120, 236, 214], [255, 66, 56], [244, 168, 150], [232, 140, 40], [250, 196, 84], [240, 244, 255], [62, 66, 168], [255, 246, 170], [140, 96, 220]]),
    view('lifeView', 'Life', LIFE, 'Young, Mature, Old and Dying cells.', [[126, 226, 120], [70, 140, 210], [214, 160, 70], [90, 60, 80]]),
    view('metabolismView', 'Metabolism', METABOLISM, 'Resting, Growing and Dividing cells.', [[62, 70, 92], [250, 190, 70], [255, 90, 90]]),
  ],
  indicators: [chart('redCells', 'Red Cells'), chart('neurons', 'Neurons'), chart('skinCells', 'Skin Cells'), chart('spermLine', 'Sperm Line')],
  graphNodes: [{ id: 'cells_step', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'step', config: {} } }], graphEdges: [], agentGraphNodes: g.nodes, agentGraphEdges: g.edges,
  macroDefs: [takePlace(), holdNet(), ...life.macroDefs, ...type.macroDefs, ...metabolism.macroDefs],
  overseerGraphNodes: [], overseerGraphEdges: [],
};

await tidy(model);
if (existsSync(OUT)) {
  const before = JSON.parse(readFileSync(OUT, 'utf8'));
  if (before.properties?.thumbnail) model.properties.thumbnail = before.properties.thumbnail;
  if (before.simulationState) model.simulationState = before.simulationState;
}
const target = process.argv[2] ?? OUT;
writeFileSync(target, JSON.stringify(model, null, 2));
console.log(`wrote ${target}: ${g.nodes.length} nodes on the canvas, ${model.macroDefs.length} graphs in the diagrams with ${model.macroDefs.reduce((n, d) => n + d.nodes.filter(x => x.data.nodeType !== 'macroInput' && x.data.nodeType !== 'macroOutput').length, 0)} nodes`);
