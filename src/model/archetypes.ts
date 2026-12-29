import { EMPTY_MODEL } from './defaultModel';
import { defaultCenterBasedConfig, withLayers } from './centerBased';
import { classicCA, crystal, flocking, growingGraph, growingTissue, particles, snowflake } from './starterRules';
import type { CAModel, CenterBasedConfig, TopologyMode } from './types';

/** ---------------------------------------------------------------------------
 *  THE CARDS OF `File ▾ → New` — "navigable by intent".
 *
 *  Each card but the last opens with a small rule that works: world, physics and
 *  engine are here, the rule is in `starterRules.ts`. All of it is an ordinary
 *  model that the user edits afterwards; there is no schema for cards.
 *
 *  Pure data and one builder (no React, no side effects), so that
 *  `scripts/test-archetypes.mjs` can build every card and run it.
 *
 *  THE INVARIANT: Empty with cells is `EMPTY_MODEL` itself. Every other model is a NEW
 *  object each time, with nothing in it that another model has too.
 *  ------------------------------------------------------------------------- */

export type ArchetypeId =
  | 'ca2d' | 'ca3d' | 'particles' | 'flocking' | 'tissue' | 'gra' | 'caOnAgents' | 'empty';

export interface ModelArchetype {
  id: ArchetypeId;
  label: string;
  /** What one will see. One or two sentences, shown on the card. */
  description: string;
  /** Which layer the card uses, then what it is about. */
  tags: string[];
}

export const MODEL_ARCHETYPES: ModelArchetype[] = [
  {
    id: 'ca2d', label: 'Classic CA (2D)',
    description: 'The Game of Life. Cells are born and die by how many of their 8 neighbors live.',
    tags: ['cells', '2D'],
  },
  {
    id: 'ca3d', label: '3D CA',
    description: 'A crystal grows from one cell in space. The color shows when each part grew.',
    tags: ['cells', '3D'],
  },
  {
    id: 'particles', label: 'Particle system',
    description: 'Particles that attract each other form drops. More heat, and they fly apart.',
    tags: ['agents', 'forces'],
  },
  {
    id: 'flocking', label: 'Flocking',
    description: 'Each bird turns to the birds near it. Flocks form by themselves.',
    tags: ['agents', 'forces', 'sprites'],
  },
  {
    id: 'tissue', label: 'Growing tissue',
    description: 'Cells grow, divide and stick together. The yellow ones still have room, the blue ones are full.',
    tags: ['agents', 'bonds'],
  },
  {
    id: 'gra', label: 'Growing graph',
    description: 'Nodes grow new nodes and bond to them, where there is room. The graph lays itself out.',
    tags: ['agents', 'bonds'],
  },
  {
    id: 'caOnAgents', label: 'CA on agents',
    description: 'Agents that stand still, close together like a honeycomb. A snowflake grows from the middle.',
    tags: ['agents', 'hexagonal', 'macro'],
  },
  {
    id: 'empty', label: 'Empty',
    description: 'Nothing on it yet, for a rule of your own.',
    tags: [],
  },
];

/** What Empty can start with: the switches Properties › Setup › Layers. */
export const EMPTY_STARTS = [
  { id: 'cells', label: 'Cells', title: 'A grid of cells, each with the same rule.', layers: { gridCells: true, agents: false } },
  { id: 'agents', label: 'Agents', title: 'Agents that can move, bond and divide, in a world without cells.', layers: { gridCells: false, agents: true } },
  { id: 'both', label: 'Both', title: 'Cells, and agents over them that can read and change the cells.', layers: { gridCells: true, agents: true } },
] as const satisfies readonly { id: string; label: string; title: string; layers: TopologyMode }[];
export type EmptyStart = typeof EMPTY_STARTS[number]['id'];

interface Card {
  name: string;
  /** Width and height, and depth in 3D. For agents it is their world too. */
  size: [number, number] | [number, number, number];
  rule: (model: CAModel) => void;
  /** A model of agents: what differs from the defaults of the engine. `choices` is the physics that
   *  is on; motion, bonds and growth follow from the rule. */
  agents?: Partial<CenterBasedConfig>;
  /** Its many agents need not do exactly the same each time, so Automatic may take the graphics
   *  card for them (their random numbers there cannot be repeated). */
  statistical?: true;
}

// With a time step of 0.1 the engine would take a smaller one by itself for these forces.
const timeStep = 0.05;

const CARDS: Record<Exclude<ArchetypeId, 'empty'>, Card> = {
  ca2d: { name: 'Untitled CA', size: [100, 100], rule: classicCA },
  ca3d: { name: 'Untitled 3D CA', size: [65, 65, 65], rule: crystal },
  particles: {
    name: 'Untitled Particle System', size: [120, 120], rule: particles, statistical: true,
    agents: { choices: { collision: 'soft', attraction: true }, maxAgents: 1000, seedCount: 400, seedPattern: 'scatter', defaultRadius: 1, timeStep, momentum: 0.9, adhesionStiffness: 0.5, interactionRange: 2 },
  },
  flocking: {
    name: 'Untitled Flocking Model', size: [120, 120], rule: flocking, statistical: true,
    agents: { choices: { collision: 'soft' }, maxAgents: 600, seedCount: 260, seedPattern: 'scatter', defaultRadius: 1, timeStep, momentum: 0.9, maxSpeed: 1 },
  },
  tissue: {
    name: 'Untitled Tissue', size: [100, 100], rule: growingTissue,
    agents: { choices: { collision: 'soft', springs: true }, maxAgents: 1500, seedCount: 12, seedPattern: 'compact', defaultRadius: 1.6, autoBond: true, timeStep, growthRate: 0.035 },
  },
  gra: {
    // Springs and charge lay the graph out, or it would be a pile. The rule makes the bonds: by
    // distance, nodes that only come near each other would be joined too.
    name: 'Untitled Graph Automaton', size: [200, 200], rule: growingGraph,
    agents: { choices: { collision: 'soft', charge: true, springs: true }, maxAgents: 2000, seedCount: 1, seedPattern: 'compact', defaultRadius: 1.5, autoBond: false, timeStep, chargeStrength: -10, chargeMaxDist: 40 },
  },
  caOnAgents: {
    // The Agent Init Event makes all agents, 3120 at this size.
    name: 'Untitled CA on Agents', size: [104, 104], rule: snowflake,
    agents: { choices: {}, maxAgents: 4000, seedPattern: 'none', defaultRadius: 1, agentUpdateMode: 'sync' },
  },
};

/** The model of a card. `start` is for Empty only. */
export function buildArchetypeModel(id: ArchetypeId, start: EmptyStart = 'cells'): CAModel {
  if (id === 'empty') return start === 'cells' ? EMPTY_MODEL : withLayers(structuredClone(EMPTY_MODEL), EMPTY_STARTS.find(s => s.id === start)!.layers);
  const { name, size: [width, height, depth], rule, agents, statistical } = CARDS[id];
  const model = structuredClone(EMPTY_MODEL);
  Object.assign(model.properties, { name, gridWidth: width, gridHeight: height, reproducibility: statistical ? 'statistical' : 'exact' });
  if (depth !== undefined) Object.assign(model.properties, { dimension: '3d', gridDepth: depth });
  if (agents) {
    model.topologyMode = { gridCells: false, agents: true };
    model.centerBased = structuredClone({ ...defaultCenterBasedConfig(), worldWidth: width, worldHeight: height, ...agents });
  }
  rule(model);
  return model;
}
