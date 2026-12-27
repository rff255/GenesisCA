// KELP WAR WITH A STATE MACHINE: the rule of the shipped model, written as a diagram on
// its State attribute. A test fixture: verify-kelp-war-machine.mjs compares the two cell by
// cell. The shipped file is only read. To look at it in the app:
//
//   node scripts/kelp-war-machine.mjs <file.gcaproj>
//
// The original counts neighbours into three variables, switches on the state and calls one
// macro per state. Here the canvas holds two nodes (Generation Step → Run State Machine) and
// each macro has become the arrows out of its state.
//
// RANDOM NUMBERS. A cell must draw as often, and for the same questions, as in the original,
// or the shared row of random numbers shifts for every cell after it. The inputs of a formula
// are all read whenever the arrow is tested, so a formula with a random input always draws.
// Where the original asks for luck only in some cases, the check is drawn as a graph.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { diagramOf, graph, tidy } from './diagramLib.mjs';

export const SHIPPED = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models/Kelp War.gcaproj');
const EMPTY = 0, WASTE = 1, RED = 2, BLUE = 3;

export async function kelpWarMachine(shipped = JSON.parse(readFileSync(SHIPPED, 'utf8'))) {
  const model = structuredClone(shipped);
  const byName = (list, name) => list.find(x => x.name === name).id;
  const state = byName(model.attributes, 'State'), moore = byName(model.neighborhoods, 'Moore');
  const factor = colour => ({ kind: 'modelAttribute', attributeId: byName(model.attributes, `${colour} Factor`) });
  /** How many of the eight neighbours are in a state: an input of a formula … */
  const count = option => ({ kind: 'neighborCount', neighborhoodId: moore, attributeId: state, test: { op: '==', value: String(option) } });
  /** … and the same as nodes. */
  const counted = (g, option, label) => g.get('groupCounting', 'count', { operation: 'equals' }, {
    values: g.get('getNeighborsAttribute', 'values', { neighborhoodId: moore, attributeId: state }),
    compare: g.get('getConstant', 'value', { constType: 'tag', constValue: String(option), tagAttributeId: state }),
  }, label);
  const compare = (g, x, operation, y) => g.get('statement', 'result', { operation, ...(Array.isArray(y) ? {} : { _port_y: String(y) }) }, { x, ...(Array.isArray(y) ? { y } : {}) });
  const both = (g, a, b, operation = 'AND') => g.get('logicOperator', 'result', { operation }, { a, b });
  const plus = (g, x, y) => g.get('arithmeticOperator', 'result', { operation: '+' }, { x, y });
  const integer = (g, min, max) => g.get('getRandom', 'value', { randomType: 'integer', _port_min: String(min), _port_max: String(max) });
  const chance = (g, p) => g.get('getRandom', 'value', { randomType: 'bool', _port_probability: String(p) });
  const when = (g, from, condition, out = 'then') => g.then(from, 'conditional', {}, { condition }, { into: 'check', out });
  const firstOf = (g, from, conditions) => g.then(from, 'switch', { mode: 'conditions', firstMatchOnly: true, caseCount: conditions.length, valueType: 'integer' },
    Object.fromEntries(conditions.map((c, i) => [`case_${i}_cond`, c])), { into: 'check' })[0];
  /** One of several states with equal chance; each leads to its own exit, `null` stays. */
  const oneOf = (g, from, options, exit) => {
    const roll = integer(g, 0, options.length - 1);
    const pick = g.then(from, 'switch', { mode: 'value', firstMatchOnly: true, valueType: 'integer', caseCount: options.length, ...Object.fromEntries(options.flatMap((_, i) => [[`case_${i}_op`, '=='], [`case_${i}_value`, String(i)], [`_port_case_${i}_val`, String(i)]])) }, { value: roll }, { into: 'check' })[0];
    options.forEach((to, i) => { if (to) exit([pick, `case_${i}`], to); });
  };

  const made = diagramOf(state, 'State', {
    states: { Empty: { at: [400, 200] }, Waste: { at: [400, 420] }, Red: { at: [80, 40] }, Blue: { at: [720, 40] }, Disputed: { at: [400, 20] } },
    arrows: [
      { from: 'Empty', to: 'Red', when: { formula: 'blue == 0 AND red == needed', inputs: { red: count(RED), blue: count(BLUE), needed: factor('Red') } } },
      { from: 'Empty', to: 'Blue', when: { formula: 'red == 0 AND blue > 0 AND blue == needed', inputs: { red: count(RED), blue: count(BLUE), needed: factor('Blue') } } },
      { from: 'Empty', to: 'Disputed', when: { formula: 'red > 0 AND blue > 0', inputs: { red: count(RED), blue: count(BLUE) } } },
      { from: 'Waste', to: 'Empty', when: (g, from, exit) => {
        const red = counted(g, RED, 'Red around'), blue = counted(g, BLUE, 'Blue around');
        const fertile = both(g, both(g, compare(g, red, '>', 4), compare(g, red, '>', blue)), both(g, compare(g, red, '>', 3), compare(g, blue, '==', 0)), 'OR');
        oneOf(g, when(g, from, fertile), [null, 'Empty'], exit);
      } },
      { from: 'Red', to: 'Empty', when: (g, from, exit) => {
        const crowded = compare(g, plus(g, counted(g, RED, 'Red around'), integer(g, 0, 1)), '>', 6);
        exit(when(g, when(g, from, crowded), chance(g, 0.5), 'else'), 'Empty');
      } },
      // Six red neighbours leave no room for more blue than red: at most one of Red's arrows can fire.
      { from: 'Red', to: 'Blue', when: (g, from, exit) => {
        const red = counted(g, RED, 'Red around'), blue = counted(g, BLUE, 'Blue around'), waste = counted(g, WASTE, 'Waste around');
        exit(when(g, from, compare(g, blue, '>', plus(g, red, waste))), 'Blue');
      } },
      // One check with three ways out: a crowded blue that is lucky stays, and is not asked again.
      { from: 'Blue', exits: [{ to: 'Empty' }, { to: 'Waste' }, { to: 'Red' }], when: (g, from, exit) => {
        const red = counted(g, RED, 'Red around'), blue = counted(g, BLUE, 'Blue around'), waste = counted(g, WASTE, 'Waste around');
        const first = firstOf(g, from, [
          compare(g, plus(g, blue, integer(g, 0, 1)), '>', 7),
          compare(g, red, '==', 0),
          both(g, compare(g, plus(g, red, waste), '>', blue), compare(g, red, '>', 0)),
        ]);
        oneOf(g, [first, 'case_0'], [null, 'Empty'], exit);
        exit(when(g, [first, 'case_1'], both(g, compare(g, blue, '>', 4), chance(g, 0.01))), 'Waste');
        exit([first, 'case_2'], 'Red');
      } },
      { from: 'Disputed', exits: [{ to: 'Red' }, { to: 'Blue' }, { to: 'Empty' }], when: (g, from, exit) => {
        const red = counted(g, RED, 'Red around');
        const defence = plus(g, plus(g, counted(g, BLUE, 'Blue around'), integer(g, 0, 1)), integer(g, 1, 2));
        const first = firstOf(g, from, [compare(g, red, '>', defence), compare(g, red, '<', defence)]);
        exit([first, 'case_0'], 'Red');
        exit([first, 'case_1'], 'Blue');
        oneOf(g, [first, 'default'], ['Red', 'Blue', 'Empty'], exit);
      } },
    ],
  });
  if (made.tagOptions.join() !== model.attributes.find(a => a.id === state).tagOptions.join()) throw new Error('the states are not the options of State');
  model.attributes.find(a => a.id === state).diagram = made.diagram;

  // The rule on the canvas goes, the events around it (brushes, colours) stay.
  const flows = e => e.sourceHandle.startsWith('output_flow_'), step = model.graphNodes.find(n => n.data.nodeType === 'step');
  const rule = new Set([step.id]);
  for (const id of rule) for (const e of model.graphEdges) if ((flows(e) && e.source === id) || (rule.has(e.target) && !flows(e))) { rule.add(flows(e) ? e.target : e.source); }
  const kept = n => (!rule.has(n.id) || n === step) && n.type !== 'commentNode';
  model.graphNodes = model.graphNodes.filter(kept);
  const left = new Set(model.graphNodes.map(n => n.id));
  model.graphEdges = model.graphEdges.filter(e => left.has(e.source) && left.has(e.target));
  const g = graph('kelp');
  g.then([step.id, 'do'], 'runStateMachine', { attributeId: state });
  g.nodes[0].position = { x: step.position.x + 220, y: step.position.y };
  model.graphNodes.push(...g.nodes);
  model.graphEdges.push(...g.edges);
  model.variables = [];
  model.macroDefs = made.macroDefs;
  model.properties.name = 'Kelp War, state machine';
  await tidy({ ...model, graphNodes: [], graphEdges: [] });
  return model;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('usage: node scripts/kelp-war-machine.mjs <file.gcaproj>');
  writeFileSync(process.argv[2], JSON.stringify(await kelpWarMachine()));
  console.log(`wrote ${process.argv[2]}`);
}
