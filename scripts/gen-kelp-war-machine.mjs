#!/usr/bin/env node
/**
 * Generates public/models/Kelp War - State Machine.gcaproj: Kelp War again, with its rule as
 * a state diagram on the State attribute.
 *
 * The original counts neighbours into three variables, switches on the state and calls one
 * macro per state (141 nodes). Here the rule on the canvas is two nodes, Generation Step →
 * Run State Machine, and each of those macros has become the arrows out of its state.
 *
 * THE TWO ARE EQUAL, cell by cell: verify-kelp-war-machine.mjs compares the two files over
 * thousands of generations. So this one also shows what a state machine costs in speed.
 *
 * RANDOM NUMBERS. For that, a cell must draw as often, and for the same questions, as in the
 * original, or the shared row of random numbers shifts for every cell after it. The inputs of
 * a formula are all read whenever the arrow is tested, so a formula with a random input always
 * draws. Where the original asks for luck only in some cases, the check is drawn as a graph.
 * So are the two that add numbers: a formula compares, it does not calculate.
 *
 * Only the saved start is read from the original, which is never written.
 * Re-run: node scripts/gen-kelp-war-machine.mjs [<file>]    (the thumbnail in the file is kept)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagramOf, graph, tidy } from './diagramLib.mjs';

const MODELS = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models');
const OUT = resolve(MODELS, 'Kelp War - State Machine.gcaproj');
const STATE = 'state', MOORE = 'moore', VIEW = 'states', SIZE = 300;
const [EMPTY, WASTE, RED, BLUE] = [0, 1, 2, 3];

// ---------------------------------------------------------------------------
// Words for the checks below
// ---------------------------------------------------------------------------
/** How many of the eight neighbours are in a state: an input of a formula … */
const around = option => ({ kind: 'neighborCount', neighborhoodId: MOORE, attributeId: STATE, test: { op: '==', value: String(option) } });
const factor = attributeId => ({ kind: 'modelAttribute', attributeId });
/** … and the same as nodes. */
const count = (g, option, label) => g.get('groupCounting', 'count', { operation: 'equals' }, {
  values: g.get('getNeighborsAttribute', 'values', { neighborhoodId: MOORE, attributeId: STATE }),
  compare: g.get('getConstant', 'value', { constType: 'tag', constValue: String(option), tagAttributeId: STATE }),
}, label);
const redAround = g => count(g, RED, 'Red around'), blueAround = g => count(g, BLUE, 'Blue around'), wasteAround = g => count(g, WASTE, 'Waste around');
const compare = (g, x, operation, y, label) => g.get('statement', 'result', { operation, ...(Array.isArray(y) ? {} : { _port_y: String(y) }) }, { x, ...(Array.isArray(y) ? { y } : {}) }, label);
const logic = (g, a, operation, b, label) => g.get('logicOperator', 'result', { operation }, { a, b }, label);
const plus = (g, x, y, label) => g.get('arithmeticOperator', 'result', { operation: '+' }, { x, y }, label);
const integer = (g, min, max, label) => g.get('getRandom', 'value', { randomType: 'integer', _port_min: String(min), _port_max: String(max) }, {}, label);
const chance = (g, p, label) => g.get('getRandom', 'value', { randomType: 'bool', _port_probability: String(p) }, {}, label);
/** Two ways to go on: [yes, no]. */
const when = (g, from, condition) => { const [id] = g.then(from, 'conditional', {}, { condition }, { into: 'check' }); return [[id, 'then'], [id, 'else']]; };
/** One of several with equal chance; a port to go on from for each. */
const oneOf = (g, from, n, label) => {
  const cases = Array.from({ length: n }, (_, i) => [[`case_${i}_op`, '=='], [`case_${i}_value`, String(i)], [`_port_case_${i}_val`, String(i)]]).flat();
  const [id] = g.then(from, 'switch', { mode: 'value', firstMatchOnly: true, valueType: 'integer', caseCount: n, ...Object.fromEntries(cases) }, { value: integer(g, 0, n - 1, label) }, { into: 'check' });
  return Array.from({ length: n }, (_, i) => [id, `case_${i}`]);
};

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------
const NOTE = { red: '#5a2430', blue: '#22406e', yellow: '#5c5420' };
const rule = diagramOf(STATE, 'State', {
  states: { Empty: { at: [440, 420] }, Waste: { at: [440, 600] }, Red: { at: [40, 240] }, Blue: { at: [840, 240] }, Disputed: { at: [440, 60] } },
  comments: [
    { text: 'Empty water is taken by the kelp that is alone there and has exactly as many neighbours as its Factor says. Where both are near, they fight for it.', box: [130, 450, 250, 100] },
    { text: 'Red, if there is more red than blue + 1 to 3 (luck). Blue, if there is less. A tie is open: Red, Blue or Empty.', box: [390, -60, 260, 85], color: NOTE.yellow },
    { text: 'Red suffers from its own crowd: with 7 red neighbours or more, half of them die in each generation (with 6, every fourth). Blue overgrows it where it outnumbers red and waste together.', box: [-60, 80, 270, 125], color: NOTE.red },
    { text: 'Blue is hardier: half of them die only when all 8 neighbours are blue (with 7, every fourth). But where most neighbours are blue and none is red, one in a hundred turns to Waste.', box: [820, 80, 270, 125], color: NOTE.blue },
    { text: 'Only red can clean Waste: it becomes Empty between many red, sooner or later (every second time).', box: [130, 590, 260, 85] },
  ],
  arrows: [
    { from: 'Empty', to: 'Red', when: { formula: 'blue == 0 AND red == needed', inputs: { red: around(RED), blue: around(BLUE), needed: factor('redFactor') } } },
    { from: 'Empty', to: 'Blue', when: { formula: 'red == 0 AND blue > 0 AND blue == needed', inputs: { red: around(RED), blue: around(BLUE), needed: factor('blueFactor') } } },
    { from: 'Empty', to: 'Disputed', when: { formula: 'red > 0 AND blue > 0', inputs: { red: around(RED), blue: around(BLUE) } } },
    { from: 'Waste', to: 'Empty', when: (g, from, exit) => {
      const red = redAround(g), blue = blueAround(g);
      const manyRed = logic(g, compare(g, red, '>', 4), 'AND', compare(g, red, '>', blue), 'Mostly red');
      const onlyRed = logic(g, compare(g, red, '>', 3), 'AND', compare(g, blue, '==', 0), 'Red alone');
      const [fertile] = when(g, from, logic(g, manyRed, 'OR', onlyRed, 'Fertile'));
      exit(oneOf(g, fertile, 2, 'Stay or go')[1], 'Empty');
    } },
    { from: 'Red', to: 'Empty', when: (g, from, exit) => {
      const [crowded] = when(g, from, compare(g, plus(g, redAround(g), integer(g, 0, 1, 'Bad luck')), '>', 6, 'Crowded'));
      exit(when(g, crowded, chance(g, 0.5, 'Survives'))[1], 'Empty');
    } },
    // Six red neighbours leave no room for more blue than red: a red cell that survived the check above never gets here.
    { from: 'Red', to: 'Blue', when: (g, from, exit) => {
      const others = plus(g, redAround(g), wasteAround(g), 'Red and Waste');
      exit(when(g, from, compare(g, blueAround(g), '>', others, 'Outnumbered'))[0], 'Blue');
    } },
    { from: 'Blue', exits: [{ to: 'Empty' }, { to: 'Waste' }], when: (g, from, exit) => {
      const red = redAround(g), blue = blueAround(g);
      const [crowded, not] = when(g, from, compare(g, plus(g, blue, integer(g, 0, 1, 'Bad luck')), '>', 7, 'Crowded'));
      exit(oneOf(g, crowded, 2, 'Stay or go')[1], 'Empty');
      const [safe] = when(g, not, compare(g, red, '==', 0, 'No red near'));
      exit(when(g, safe, logic(g, compare(g, blue, '>', 4), 'AND', chance(g, 0.01, '1 in 100'), 'Rots'))[0], 'Waste');
    } },
    // It needs red, and a crowded blue cell has too few others around it: both checks above cannot have been true.
    { from: 'Blue', to: 'Red', when: (g, from, exit) => {
      const red = redAround(g), others = plus(g, red, wasteAround(g), 'Red and Waste');
      exit(when(g, from, logic(g, compare(g, red, '>', 0, 'Red is near'), 'AND', compare(g, others, '>', blueAround(g), 'Outnumbered')))[0], 'Red');
    } },
    { from: 'Disputed', exits: [{ to: 'Red' }, { to: 'Blue' }, { to: 'Empty' }], when: (g, from, exit) => {
      const red = redAround(g);
      const defence = plus(g, plus(g, blueAround(g), integer(g, 0, 1, 'Luck')), integer(g, 1, 2, 'Home ground'), 'Defence of Blue');
      const [redWins, not] = when(g, from, compare(g, red, '>', defence, 'Red wins'));
      const [blueWins, tie] = when(g, not, compare(g, red, '<', defence, 'Blue wins'));
      const open = oneOf(g, tie, 3, 'Anyone');
      exit(redWins, 'Red');
      exit(blueWins, 'Blue');
      ['Red', 'Blue', 'Empty'].forEach((to, i) => exit(open[i], to));
    } },
  ],
});

// ---------------------------------------------------------------------------
// The canvas: the rule is one node; brushes, and a mark on the disputed cells
// ---------------------------------------------------------------------------
const g = graph('kelp');
const [run] = g.then([g.node('step'), 'do'], 'runStateMachine', { attributeId: STATE });
g.comment('The whole rule is in the diagram of State: double-click Run State Machine. This is the model "Kelp War" again, and it does the same in every cell.', run);
const [marked] = g.then(when(g, [g.node('outputMapping', { mappingId: VIEW }), 'do'], g.get('isInState', 'result', { attributeId: STATE, stateId: rule.elementId('Disputed') }))[0],
  'setCellGlyph', { mappingId: VIEW, _port_glyph: '9760', _port_r: '0', _port_g: '238', _port_b: '255' });
g.comment('A sign on every cell that both kelps fight for. The colours come from the view itself.', marked);
const BRUSHES = [['red', 'Red', RED], ['blue', 'Blue', BLUE], ['empty', 'Empty', EMPTY], ['waste', 'Waste', WASTE]];
for (const [mappingId, , option] of BRUSHES) g.then([g.node('inputColor', { mappingId }), 'do'], 'setAttribute', { attributeId: STATE, _port_value: String(option) });
g.then([g.node('inputColor', { mappingId: 'random' }), 'do'], 'setAttribute', { attributeId: STATE }, { value: integer(g, 0, 4) });

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------
const setting = (id, name, defaultValue, description) => ({ id, name, type: 'integer', description, isModelAttribute: true, defaultValue: String(defaultValue), hasBounds: true, min: 0, max: 10 });
const mapping = (id, name, extra = {}) => ({ id, name, description: '', isAttributeToColor: false, redDescription: '', greenDescription: '', blueDescription: '', ...extra });
const colour = (r, g_, b) => ({ r, g: g_, b });
const model = {
  schemaVersion: 2,
  properties: {
    createdDate: '2026-12-28', name: 'Kelp War — State Machine', author: 'Rodrigo F. Figueiredo', modelAuthor: 'Rodrigo F. Figueiredo',
    description: 'Kelp War with its rule drawn as a state diagram: two kelps that compete for the same water forever, without one of them ever winning. It does the same as "Kelp War" in every cell, so open both to compare the two ways of building a rule.',
    ruleDescription: 'Every cell is Empty, Waste, Red, Blue or Disputed, and all that happens is one state becoming another. That is why the rule is a state diagram on the attribute State: each arrow says when a cell goes from one state to the next, and the comments beside them say why. The population regulates itself: red dies of its own crowd, blue rots where no red is near, and only red can clean the waste that blue leaves.',
    tags: ['5-state', 'outer-totalistic', 'non-deterministic', 'predator-prey-like', 'state machines'],
    dimension: '2d', gridWidth: SIZE, gridHeight: SIZE, gridDepth: 1, topology: '2d-grid', boundaryTreatment: 'torus',
    updateMode: 'synchronous', asyncScheme: 'random-order', maxIterations: 1000, useWasm: false, useWebGPU: true,
  },
  topologyMode: { gridCells: true, agents: false },
  attributes: [
    { id: STATE, name: 'State', type: 'tag', description: '', isModelAttribute: false, defaultValue: '0', tagOptions: rule.tagOptions, diagram: rule.diagram },
    setting('redFactor', 'Red Factor', 2, 'Red grows into empty water with exactly this many red neighbours.'),
    setting('blueFactor', 'Blue Factor', 3, 'Blue grows into empty water with exactly this many blue neighbours.'),
  ],
  neighborhoods: [{ id: MOORE, name: 'Moore', description: '', coords: [[-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1]], margin: 2, includeCentralCell: false }],
  mappings: [
    mapping(VIEW, 'States', { isAttributeToColor: true, linked: true, linkedAttributeId: STATE, linkedColors: { tag: [colour(189, 189, 189), colour(0, 0, 0), colour(217, 58, 58), colour(70, 124, 206), colour(225, 212, 76)] } }),
    ...BRUSHES.map(([id, name]) => mapping(id, name)), mapping('random', 'Random'),
  ],
  indicators: [{ id: 'cellTypes', name: 'Cell Types', kind: 'linked', dataType: 'tag', defaultValue: '0', accumulationMode: 'per-generation', watched: true, linkedAttributeId: STATE, linkedAggregation: 'frequency', trackedValues: ['Waste', 'Red', 'Blue', 'Disputed'] }],
  variables: [], graphNodes: g.nodes, graphEdges: g.edges, macroDefs: rule.macroDefs,
};
await tidy(model);

const original = JSON.parse(readFileSync(resolve(MODELS, 'Kelp War.gcaproj'), 'utf8')), start = original.simulationState;
const board = start.attributes[original.attributes.find(a => a.name === 'State').id];
model.simulationState = { ...start, attributes: { [STATE]: board }, modelAttrs: { redFactor: 2, blueFactor: 3 }, activeViewer: VIEW, brushMapping: 'blue', targetFps: 60 };

if (existsSync(OUT)) {
  const { thumbnail } = JSON.parse(readFileSync(OUT, 'utf8')).properties;
  if (thumbnail) model.properties.thumbnail = thumbnail;
}
const target = process.argv[2] ?? OUT;
writeFileSync(target, JSON.stringify(model, null, 2));
console.log(`wrote ${target}: ${g.nodes.length} nodes on the canvas, ${model.macroDefs.length} graphs in the diagram with ${model.macroDefs.reduce((n, d) => n + d.nodes.length - 2, 0)} nodes`);
