import { writeCategoricalPalette } from '../modeler/vpl/nodes/CategoricalColorNode';
import { getEffectivePorts } from '../modeler/vpl/effectivePorts';
import { getActiveGraphKind, setActiveGraphKind } from '../modeler/vpl/graphState';
import { getNodeDef } from '../modeler/vpl/nodes/registry';
import { handleId } from '../modeler/vpl/types';
import type { Attribute, CAModel, ColorStop, GraphEdge, GraphNode, LinkedColorSet, MacroDef, MacroPort, Mapping, Neighborhood } from './types';

/** THE RULES OF THE CARDS in File › New. World and physics are in `archetypes.ts`, which is the
 *  only one that calls this file, with a fresh model that each function completes.
 *
 *  A graph is written as in the editor: `g.add` takes the type, the place, the settings that
 *  differ from the defaults, and what goes into the ports. What does not exist throws, with
 *  what there is instead, and `test-archetypes.mjs` builds and runs every card. The ids are
 *  fixed, so a card is the same model each time. */

type Wire = readonly [node: string, port: string];
type Values = Record<string, Wire | string | number>;
type Config = GraphNode['data']['config'];
type At = readonly [x: number, y: number];
type Side = 'input' | 'output';

function graph(prefix: 'n' | 'a' | 'h', model: CAModel) {
  const nodes: GraphNode[] = [], edges: GraphEdge[] = [];
  /** The end of a wire. A port of a macro is in its definition, all others belong to the type. */
  const end = ([id, port]: Wire, side: Side, category: 'value' | 'flow'): string => {
    const { nodeType, config } = nodes.find(n => n.id === id)!.data;
    const def = nodeType.startsWith('macro') ? model.macroDefs.find(d => d.id === config.macroDefId) : undefined;
    // The node at the start of a macro gives out what goes into the macro.
    const from = def && ((side === 'input') === (nodeType === 'macro') ? def.exposedInputs : def.exposedOutputs);
    const there = from
      ? from.map(p => ({ id: p.portId, kind: side, category: p.category }))
      : getEffectivePorts(nodeType, config, model)[side === 'input' ? 'inputs' : 'outputs'];
    const found = there.find(p => p.id === port && p.category === category);
    if (!found) throw new Error(`${nodeType} has no ${category} ${side} "${port}", but ${there.map(p => p.id).join(', ')}`);
    return handleId(found);
  };
  const wire = (category: 'value' | 'flow', from: Wire, to: Wire): void => {
    edges.push({ id: `${prefix}w${edges.length + 1}`, source: from[0], target: to[0], sourceHandle: end(from, 'output', category), targetHandle: end(to, 'input', category) });
  };
  const add = (nodeType: string, [x, y]: At, config: Config = {}, values: Values = {}, label?: string): string => {
    const def = getNodeDef(nodeType);
    if (!def) throw new Error(`there is no node "${nodeType}"`);
    const id = `${prefix}${nodes.length + 1}`, set: Config = { ...def.defaultConfig, ...config };
    nodes.push({ id, type: 'caNode', position: { x, y }, data: { nodeType, config: set, ...(label ? { label } : {}) } });
    for (const [port, value] of Object.entries(values)) {
      if (typeof value === 'object') { wire('value', value, [id, port]); continue; }
      if (!getEffectivePorts(nodeType, set, model).inputs.find(p => p.id === port)?.inlineWidget) throw new Error(`${nodeType} has no field "${port}"`);
      set[`_port_${port}`] = String(value);
    }
    return id;
  };
  return {
    nodes, edges, add,
    value: (from: Wire, to: Wire) => wire('value', from, to),
    flow: (from: Wire, to: Wire) => wire('flow', from, to),
    /** Expression, or Logical Expression, with its variables by name. */
    formula(nodeType: 'expression' | 'logicalExpression', at: At, expression: string, variables: Record<string, Wire>, label?: string, more: Config = {}): Wire {
      const letters = ['a', 'b', 'c', 'd'], names = Object.keys(variables);
      return [add(nodeType, at, { expression, visibleCount: names.length, ...Object.fromEntries(names.map((name, i) => [`_varName_${letters[i]}`, name])), ...more },
        Object.fromEntries(Object.values(variables).map((from, i) => [letters[i]!, from])), label), 'result'];
    },
    comment(text: string, [x, y]: At = [0, -100]) {
      nodes.push({ id: `${prefix}note`, type: 'commentNode', position: { x, y }, data: { text, width: 480, height: 60 } as unknown as GraphNode['data'] });
    },
  };
}
type Graph = ReturnType<typeof graph>;

const attribute = (id: string, name: string, type: Attribute['type'], defaultValue: string, more: Partial<Attribute> = {}): Attribute =>
  ({ id, name, type, description: '', isModelAttribute: false, defaultValue, ...more });
const slider = (id: string, name: string, value: number, max: number, description: string): Attribute =>
  attribute(id, name, 'float', String(value), { isModelAttribute: true, description, hasBounds: true, min: 0, max });
const mapping = (id: string, name: string, more: Partial<Mapping> = {}): Mapping =>
  ({ id, name, description: '', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '', ...more });
/** A mapping that colors by an attribute, without nodes. */
const colored = (name: string, linkedAttributeId: string, gradient: ColorStop[], more: Partial<Mapping> = {}): Mapping =>
  mapping('look', name, { linked: true, linkedAttributeId, linkedColors: { gradient } satisfies LinkedColorSet, ...more });
const color = (position: number, r: number, g: number, b: number, a?: number): ColorStop => ({ position, r, g, b, ...(a === undefined ? {} : { a }) });
const neighborhood = (id: string, name: string, coords: Neighborhood['coords'], more: Partial<Neighborhood> = {}): Neighborhood =>
  ({ id, name, description: '', coords, margin: 1, includeCentralCell: false, ...more });

const cells = (m: CAModel, draw: (g: Graph) => void): void => {
  const g = graph('n', m);
  draw(g);
  m.graphNodes = g.nodes; m.graphEdges = g.edges;
};
/** Some ports are there on one kind of graph only. */
const agents = (m: CAModel, draw: (g: Graph) => void, prefix: 'a' | 'h' = 'a'): Graph => {
  const g = graph(prefix, m), before = getActiveGraphKind();
  setActiveGraphKind('agents');
  try { draw(g); } finally { setActiveGraphKind(before); }
  if (prefix === 'a') { m.agentGraphNodes = g.nodes; m.agentGraphEdges = g.edges; }
  return g;
};

/** The Game of Life. */
export function classicCA(m: CAModel): void {
  m.attributes = [attribute('alive', 'Alive', 'bool', 'false')];
  m.neighborhoods = [neighborhood('around', 'Around (8)', [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]])];
  m.mappings = [colored('Alive', 'alive', [color(0, 16, 20, 30), color(1, 90, 225, 140)])];
  cells(m, g => {
    const step = g.add('step', [0, 0]);
    const seen = g.add('getNeighborsAttribute', [0, 110], { neighborhoodId: 'around', attributeId: 'alive' });
    const n = g.add('aggregate', [220, 110], { operation: 'sum' }, { values: [seen, 'values'] }, 'Living neighbors');
    const alive = g.add('getCellAttribute', [220, 230], { attributeId: 'alive' });
    const next = g.formula('logicalExpression', [420, 90], 'n == 3 OR (alive AND n == 2)', { n: [n, 'result'], alive: [alive, 'value'] }, 'Born, or stays alive');
    const set = g.add('setAttribute', [630, 0], { attributeId: 'alive' }, { value: next });
    g.flow([step, 'do'], [set, 'do']);
    const start = g.add('initEvent', [0, 370]);
    const chance = g.add('getRandom', [240, 450], { randomType: 'bool' }, { probability: 0.3 }, 'Alive at the start?');
    const first = g.add('setAttribute', [440, 370], { attributeId: 'alive' }, { value: [chance, 'value'] });
    g.flow([start, 'do'], [first, 'do']);
    g.comment('Game of Life. A cell with 3 living neighbors is born, one with 2 stays as it is, any other dies. Try: 3 → 2 in the formula.');
  });
}

/** A crystal that grows from one cell, where exactly one neighbor has grown (Ulam and Warburton). */
export function crystal(m: CAModel): void {
  const faces: [number, number, number][] = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
  m.attributes = [attribute('born', 'Born at', 'integer', '0')];
  m.neighborhoods = [neighborhood('near', 'Faces (6)', faces.map(([row, column]) => [row, column]), { coords3d: faces })];
  // A cell that is empty is not drawn. The growth is over at generation 249.
  m.mappings = [colored('Age', 'born', [color(0, 40, 20, 90, 0), color(0.005, 255, 240, 170, 255), color(0.35, 255, 150, 60, 255), color(0.7, 220, 60, 110, 255), color(1, 90, 50, 170, 255)], { linkedMin: 0, linkedMax: 250 })];
  cells(m, g => {
    const step = g.add('step', [0, 0]);
    const seen = g.add('getNeighborsAttribute', [0, 130], { neighborhoodId: 'near', attributeId: 'born' });
    // What the node compares with has no field, and is 0 without a wire. So its name says it.
    const n = g.add('groupCounting', [240, 130], { operation: 'greater' }, { values: [seen, 'values'] }, 'Grown neighbors: above 0');
    const born = g.add('getCellAttribute', [240, 270], { attributeId: 'born' }), time = g.add('getGeneration', [240, 380]);
    const now = g.formula('logicalExpression', [470, 170], 'born == 0 AND n == 1 AND mod(time, 4) == 1', { born: [born, 'value'], n: [n, 'count'], time: [time, 'value'] }, 'Grows now?', { _exprW: 330 });
    const grows = g.add('conditional', [820, 0], {}, { condition: now });
    const set = g.add('setAttribute', [1040, 240], { attributeId: 'born' }, { value: [time, 'value'] });
    g.flow([step, 'do'], [grows, 'check']);
    g.flow([grows, 'then'], [set, 'do']);
    const start = g.add('gridInit', [0, 460]);
    const middle = (side: string, axis: string, y: number): Wire => g.formula('expression', [240, y], 'floor(size / 2)', { size: [start, side] }, `Middle: ${axis}`);
    const first = g.add('setCellAtPosition', [560, 460], { attributeId: 'born' }, { x: middle('width', 'X', 530), y: middle('height', 'Y', 680), z: middle('depth', 'Z', 830), value: 1 });
    g.flow([start, 'do'], [first, 'do']);
    g.comment('A crystal. An empty cell grows when exactly 1 of the 6 cells at its faces has grown, every 4th generation. Try: n > 0 instead of n == 1.');
  });
}

/** Attraction holds them together, heat drives them apart. */
export function particles(m: CAModel): void {
  m.attributes = [slider('heat', 'Heat', 2, 6, 'How hard each particle is pushed around at random.')];
  agents(m, g => {
    const step = g.add('behaviourStep', [0, 0]);
    const heat = g.add('getModelAttribute', [200, 130], { attributeId: 'heat' });
    const push = g.add('getRandom', [440, 100], { randomType: 'vector' }, { norm: [heat, 'value'] }, 'A push to any side');
    const force = g.add('applyForce', [660, 0], { vectorInput: true }, { force: [push, 'vector'] });
    g.flow([step, 'do'], [force, 'do']);
    g.comment('Attraction holds the particles together, Heat shakes them apart. Try: Heat 0, then 6, while it plays.');
  });
}

/** A swallow from above, 48 x 48, white and gray: it takes the color of the agent. */
const BIRD = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwBAMAAAClLOS0AAAAMFBMVEVMaXHZ2dnl5eXExMTExMTExMTExMTv7+/////////////////////d3d3////ExMRp1fbIAAAADnRSTlMALhJ20lOo+1fKm7h50HEiY08AAAAJcEhZcwAACxMAAAsTAQCanBgAAAFUSURBVHjavZRPSgMxFMaTqZX+EclCt21A11IU3VYF11a0awUPUE9QegLpAaR4guIJxK0bjyDUzWjVD6TVbUwmkzTTeeKugZn38v0mecnLyzC22Fbq/QGGY1pfAR5IsAW8kOAaeKVDAHSQe+A9r67vnAyAN22y+plSqgvE2hyF+rIWFHQz9iIAnRBMpdeXVAjUfnbADPw4vaAciK3XSEHddrsefKXgeB5MrV5U80C1gjVlgF3XeR58z0Jctk+fgc/d9p4Pwo2zrZ0aMNJmw3wo0jw1whMspPnSsQ+SKVeBq8RZs9HrLgVl4M6lyGyx6TJQAW5djiYGT1y9Aa7immYSfzAcEP7gGIt8koMRrCMZP3Sdqg/O2KZgRUFVIm+xiK5E+W/B6VVgPIQkb0G/St6DciyjQZ8AtZF9cu1J7670QYAb83rM6zzZdUXk73Ky0qi3yB/ILzofHi7gUhqlAAAAAElFTkSuQmCC';

export function flocking(m: CAModel): void {
  m.attributes = [slider('cohesion', 'Cohesion', 0.015, 0.1, 'How strongly a bird is drawn to the birds near it.'), slider('alignment', 'Alignment', 0.6, 1, 'How strongly a bird flies as the birds near it do.')];
  m.sprites = [{ id: 'bird', name: 'Bird', dataUrl: BIRD, mimeType: 'image/png', scale: 1.8, loop: true, defaultDirection: 0, orientToVelocity: true, colorize: true }];
  m.agentMappings = [mapping('birds', 'Birds')];
  agents(m, g => {
    const step = g.add('behaviourStep', [0, 0]);
    const near = g.add('getNearbyAgents', [60, 210], {}, { radius: 6 }, 'Who is near');
    const each = g.add('forEachInArray', [230, 0], {}, { array: [near, 'agents'] });
    g.flow([step, 'do'], [each, 'do']);
    const to = g.add('getAgentOffset', [430, 110], {}, { agentId: [each, 'element'] }, 'Where it is');
    const v = g.add('getVelocity', [430, 230], {}, { agentId: [each, 'element'] }, 'Where it flies');
    const how = g.add('getModelAttribute', [430, 330], { attributeId: 'cohesion', extraCount: 1, attr_2: 'alignment' });
    const pull = (axis: 'x' | 'y', y: number, label: string): Wire => g.formula('expression', [650, y], 'to * cohesion + v * alignment',
      { to: [to, `d${axis}`], v: [v, `v${axis}`], cohesion: [how, 'value'], alignment: [how, 'value_2'] }, label);
    const force = g.add('applyForce', [930, 0], {}, { fx: pull('x', 90, 'Left and right'), fy: pull('y', 250, 'Up and down') });
    g.flow([each, 'body'], [force, 'do']);
    const look = g.add('agentOutputMapping', [0, 480], { mappingId: 'birds' }), sprite = g.add('setAgentSprite', [330, 480], { spriteId: 'bird' });
    g.flow([look, 'do'], [sprite, 'do']);
    g.comment('Each bird turns to the birds near it and flies as they do. Its picture is in Mappings › Sprites. Try: Cohesion and Alignment while it plays.');
  });
}

/** The color for 0 to 8 neighbors: yellow with room to divide, up to 3, then blue, and darker the fuller. */
const ROOM = [[255, 245, 170], [255, 235, 125], [255, 220, 85], [250, 200, 50], [110, 220, 210], [70, 190, 225], [60, 145, 235], [90, 100, 225], [130, 70, 200]].map(([r, g, b]) => ({ r: r!, g: g!, b: b! }));

export function growingTissue(m: CAModel): void {
  m.agentMappings = [mapping('room', 'Room', { description: 'Yellow: fewer than 4 neighbors, so there is room to divide. Blue: full.' })];
  agents(m, g => {
    const step = g.add('behaviourStep', [0, 0]), grow = g.add('setTargetRadius', [240, 0], {}, { value: 2.2 });
    const ripe = g.formula('logicalExpression', [240, 140], 'radius > 2.1 AND bonds < 4', { radius: [step, 'myRadius'], bonds: [step, 'myBondDegree'] }, 'Grown, with room around it');
    const divides = g.add('conditional', [480, 0], {}, { condition: ripe }), divide = g.add('divideAgent', [680, 0]);
    g.flow([step, 'do'], [grow, 'do']);
    g.flow([grow, 'next'], [divides, 'check']);
    g.flow([divides, 'then'], [divide, 'do']);
    const look = g.add('agentOutputMapping', [0, 330], { mappingId: 'room' }), bonds = g.add('getBondDegree', [0, 440]);
    const shade = g.add('categoricalColor', [240, 440], writeCategoricalPalette({}, ROOM, ROOM[8]!), { index: [bonds, 'value'] }, 'Yellow: has room');
    // One sees through them a little, or cells of the same color would be one area.
    const paint = g.add('setCellLooks', [560, 330], { mappingId: 'room' }, { r: [shade, 'r'], g: [shade, 'g'], b: [shade, 'b'], a: 170 });
    g.flow([look, 'do'], [paint, 'do']);
    g.comment('A cell grows, and divides when it is large and has fewer than 4 neighbors. Try: 4 → 3 grows arms.');
  });
}

export function growingGraph(m: CAModel): void {
  agents(m, g => {
    const step = g.add('behaviourStep', [0, 0]);
    const luck = g.add('getRandom', [60, 310], { randomType: 'bool' }, { probability: 0.05 }, 'Now?');
    const near = g.add('neighbourDensity', [60, 210], {}, { radius: 30 }, 'How crowded it is');
    const room = g.formula('logicalExpression', [290, 110], 'bonds < 3 AND near < 10 AND luck', { bonds: [step, 'myBondDegree'], near: [near, 'value'], luck: [luck, 'value'] }, 'Room for a branch');
    const grows = g.add('conditional', [490, 0], {}, { condition: room });
    // Exactly on its mother, a new node would never be pushed away from her.
    const beside = (mine: string, y: number, axis: string): Wire => {
      const off = g.add('getRandom', [60, y + 40], { randomType: 'float' }, { min: -1, max: 1 });
      return [g.add('arithmeticOperator', [290, y], { operation: 'add' }, { x: [step, mine], y: [off, 'value'] }, `Beside me: ${axis}`), 'result'];
    };
    const make = g.add('createAgent', [690, 0], {}, { x: beside('myX', 370, 'X'), y: beside('myY', 490, 'Y'), radius: 1.5 });
    const put = g.add('addAgentToWorld', [890, 130], {}, { handle: [make, 'handle'] });
    const bond = g.add('formBond', [1120, 0], {}, { targetAgent: [make, 'handle'], restLength: 8 });
    g.flow([step, 'do'], [grows, 'check']);
    g.flow([grows, 'then'], [make, 'do']);
    g.flow([make, 'next'], [put, 'do']);
    g.flow([put, 'next'], [bond, 'do']);
    g.comment('A node with fewer than 3 bonds grows a new one now and then, where it is not crowded. Try: 3 → 2 makes a thread.');
  });
}

/** Agents of radius 1 that touch 6 others each, also across the edges, in a world of any size.
 *  The rows are 1.732 (√3) apart, and then all is stretched a little so that it fits. */
function hexagonalLattice(m: CAModel): MacroDef {
  const port = (portId: string, label: string, dataType: string, internalNodeId: string): MacroPort =>
    ({ portId, label, dataType, category: dataType === 'any' ? 'flow' : 'value', internalNodeId, internalPortId: portId });
  const def: MacroDef = {
    id: 'hexLattice', name: 'Hexagonal lattice', nodes: [], edges: [],
    exposedInputs: [port('do', 'DO', 'any', 'h1'), port('width', 'Width', 'float', 'h1'), port('height', 'Height', 'float', 'h1')],
    exposedOutputs: [port('next', 'NEXT', 'any', 'h2'), port('middle', 'Middle', 'integer', 'h2')],
  };
  m.macroDefs = [def];
  const { nodes, edges } = agents(m, h => {
    const into = h.add('macroInput', [0, 200], { macroDefId: def.id }), out = h.add('macroOutput', [1260, 210], { macroDefId: def.id });
    const width: Wire = [into, 'width'], height: Wire = [into, 'height'];
    const columns = h.formula('expression', [510, 20], 'round(width / 2)', { width }, 'Columns');
    const rows = h.formula('expression', [310, 300], '2 * round(height / 3.4641)', { height }, 'Rows, an even number');
    const eachRow = h.add('loop', [510, 220], {}, { count: rows }), eachColumn = h.add('loop', [740, 0], {}, { count: columns });
    const row: Wire = [eachRow, 'index'], column: Wire = [eachColumn, 'index'];
    const x = h.formula('expression', [960, 50], '(column + mod(row, 2) / 2 + 0.25) * width / columns', { column, row, width, columns }, 'X: every other row half a step to the right');
    const y = h.formula('expression', [940, 410], '(row + 0.5) * height / rows', { row, height, rows }, 'Y');
    const make = h.add('createAgent', [1300, 20], {}, { x, y, radius: 1 }), put = h.add('addAgentToWorld', [1500, 20], {}, { handle: [make, 'handle'] });
    const middle = h.formula('expression', [860, 240], 'floor(rows / 2) * columns + floor(columns / 2)', { rows, columns }, 'Middle: agents are numbered row by row');
    h.flow([into, 'do'], [eachRow, 'do']);
    h.flow([eachRow, 'body'], [eachColumn, 'do']);
    h.flow([eachColumn, 'body'], [make, 'do']);
    h.flow([make, 'next'], [put, 'do']);
    h.flow([eachRow, 'next'], [out, 'next']);
    h.value(middle, [out, 'middle']);
    h.comment('Every other row is moved by half a step. So each agent touches 6 others, also across the edges of the world.', [0, 20]);
  }, 'h');
  return Object.assign(def, { nodes, edges });
}

/** Packard's snowflake: an agent freezes when exactly one of its 6 neighbors is frozen. */
export function snowflake(m: CAModel): void {
  m.agentAttributes = [attribute('frozen', 'Frozen', 'bool', 'false')];
  m.agentMappings = [colored('Frozen', 'frozen', [color(0, 34, 58, 104), color(1, 226, 243, 255)])];
  const lattice = hexagonalLattice(m);
  agents(m, g => {
    const step = g.add('periodicStep', [0, 0], { period: 5 });
    // The next neighbors but one are 3.46 away.
    const n = g.add('neighbourCensus', [60, 130], { attributeId: 'frozen', source: 'nearby' }, { radius: 2.7 }, 'Frozen neighbors');
    const frozen = g.add('getCellAttribute', [60, 290], { attributeId: 'frozen' });
    const next = g.formula('logicalExpression', [350, 160], 'frozen OR n == 1', { frozen: [frozen, 'value'], n: [n, 'count_1'] }, 'Stays frozen, or freezes');
    const set = g.add('setAttribute', [590, 0], { attributeId: 'frozen' }, { value: next });
    g.flow([step, 'do'], [set, 'do']);
    const start = g.add('agentInit', [0, 430]);
    const place = g.add('macro', [290, 430], { macroDefId: lattice.id }, { width: [start, 'worldWidth'], height: [start, 'worldHeight'] }, lattice.name);
    const first = g.add('setAttribute', [590, 270], { attributeId: 'frozen' }, { agentId: [place, 'middle'], value: 'true' }, 'The first crystal');
    g.flow([start, 'do'], [place, 'do']);
    g.flow([place, 'next'], [first, 'do']);
    g.comment('A snowflake. Each agent has 6 neighbors and freezes when exactly 1 of them is frozen. Try: n == 1 OR n == 3 in the formula.');
  });
}
