import type { AgentReason } from './agentSettings';
import { because, FIELD_NODES } from './agentSettings';
import { numbersInUse, ownerOf, type AgentNumber, type Why } from './agentEffects';
import type { PipelinePhase } from './generationPipeline';
import type { CAModel } from './types';

/**
 * THE LIST OF generationPipeline.ts AS THE PIPELINE TAB SHOWS IT: which part a step stands in, what
 * the model does not use, what a step does in a sentence, and where one goes to switch it on or to
 * change it. The order is that of the list. The screen is in modeler/pipeline/.
 */

export interface PipelineStep {
  phase: PipelinePhase;
  /** Phases that only keep the books for it, if they happen. */
  also: PipelinePhase[];
}
/** What is done again in each round: before the forces, the forces, which add up, and after them. */
export interface Rounds { first: PipelineStep[]; added: PipelineStep[]; then: PipelineStep[] }
export interface PipelineParts {
  start: PipelineStep[];
  /** Every generation: before agents and cells, the agents before, in and after the rounds, the cells. */
  before: PipelineStep[];
  agents?: { first: PipelineStep[]; rounds: Rounds; then: PipelineStep[] };
  cells?: PipelineStep[];
  picture: PipelineStep[];
  paint: PipelineStep[];
  unused: PipelineStep[];
}

/** Forces and velocities add up: the order between them does not matter. */
export const ADDED_UP: ReadonlySet<string> = new Set(['agent.yours', 'agent.charge', 'agent.softCollision', 'agent.attraction', 'agent.springs']);
/** Where a model does what it is for. They have their place also while there is none. */
export const EXPECTED: ReadonlySet<string> = new Set(['agent.behaviour', 'cell.step']);

/** `keep`: the open step stays where it is, also when it was just switched off. */
export function pipelineParts(phases: readonly PipelinePhase[], keep?: string | null): PipelineParts {
  const steps = phases.filter(p => p.step === p.id).map((phase): PipelineStep => ({ phase, also: phases.filter(p => p.step === phase.id && p.id !== phase.id && p.state === 'on') }));
  const there = steps.filter(({ phase: p }) => p.state !== 'off' || EXPECTED.has(p.id) || p.id === keep);
  const of = (test: (p: PipelinePhase) => boolean): PipelineStep[] => there.filter(s => test(s.phase));
  const turn = (p: PipelinePhase): boolean => p.tempo === 'generation' || p.tempo === 'event';
  const isAgent = (p: PipelinePhase): boolean => turn(p) && /^(agent|structural)\./.test(p.id), isCell = (p: PipelinePhase): boolean => turn(p) && p.id.startsWith('cell.');
  const loop = phases.findIndex(p => p.group === 'forces'), at = new Map(phases.map((p, i) => [p.id, i])), added = phases.findIndex(p => ADDED_UP.has(p.id));
  return {
    start: of(p => p.tempo === 'reset'),
    before: of(p => turn(p) && !isAgent(p) && !isCell(p)),
    agents: loop < 0 ? undefined : {
      first: of(p => isAgent(p) && p.group !== 'forces' && at.get(p.id)! < loop),
      rounds: {
        first: of(p => p.group === 'forces' && !ADDED_UP.has(p.id) && at.get(p.id)! < added),
        added: of(p => ADDED_UP.has(p.id)),
        then: of(p => p.group === 'forces' && !ADDED_UP.has(p.id) && at.get(p.id)! > added),
      },
      then: of(p => isAgent(p) && p.group !== 'forces' && at.get(p.id)! > loop),
    },
    cells: phases.some(isCell) ? of(isCell) : undefined,
    picture: of(p => p.tempo === 'frame'),
    paint: of(p => p.tempo === 'paint'),
    unused: steps.filter(s => !there.includes(s)),
  };
}

/** The nodes with which the agents' rules read or change cells, while the model has cells. */
export const cellsTouched = (model: CAModel): AgentReason[] =>
  (model.topologyMode?.gridCells === false ? [] : because(model, n => FIELD_NODES.has(n.type)));

/** What a step does, in general. */
export const ABOUT: Readonly<Record<string, string>> = {
  'start.cells': 'Every cell gets the default value of each attribute. If the model has a saved board, that is loaded instead.',
  'start.room': 'The memory for the agents and their bonds. It does not grow while the simulation runs, so a new number starts it again.',
  'start.agents': 'The first agents, before any rule runs. If the model has a saved board, its agents are there instead.',
  'init.cell': 'Your rule for the start of each cell.',
  'init.grid': 'Your rule for the start of the whole grid, for example to draw a shape.',
  'init.agent': 'Your rule for the start, for example to make agents at places that you choose.',
  'indicators.rules': 'Linked and graph indicators whose value a rule reads. They are measured before the rules run, so the rules see how things were after the last generation.',
  'periodic.grid': 'Your rule for the whole grid. It runs once, not for each cell, in every generation or now and then.',
  'periodic.agent': 'Your rule for all agents together. It runs once, not for each agent, in every generation or now and then.',
  'agent.spatialHash': 'The agents are sorted by where they are, so that nobody has to look at all the others.',
  'agent.behaviour': 'Your rule for each agent. It decides what an agent does; the steps below then do it.',
  'agent.count': 'How many others are around each agent, for Neighbor Density without a radius.',
  'agent.yours': 'What your rules gave with Apply Force and Set Velocity takes effect here, together with the physics beside it.',
  'agent.charge': 'All agents push or pull each other over a distance, for example to spread out a graph.',
  'agent.softCollision': 'Agents that overlap push each other apart.',
  'agent.attraction': 'Agents that touch stick together. Agents with a bond are not affected.',
  'agent.springs': 'Bonded agents hold each other at a distance.',
  'agent.integrate': 'Everything that pushes or pulls is added up and changes the velocity, which moves the agent.',
  'agent.growth': 'The radius of an agent grows or shrinks a bit until it is the target radius.',
  'agent.age': 'How many generations each agent has lived.',
  'agent.positional': 'Agents that still overlap after moving are moved apart directly, without a force.',
  'structural.drain': 'The rules only ask for bonds. They are made, broken and moved here, when nobody looks at them any more.',
  'structural.death': 'Agents that a rule killed are taken out, and their bonds with them.',
  'structural.divide': 'An agent becomes two. Each daughter gets a part of the bonds.',
  'agent.divisionEvent': 'Your rule for a new agent, right after a division.',
  'structural.autoBond': 'Agents that come close enough get a bond, and it breaks when they are too far apart. No rule is needed for that.',
  'agent.sprites': 'Animated sprites go on by one picture.',
  'cell.asyncOrder': 'Which cell comes first, and which next.',
  'cell.step': 'Your rule for each cell.',
  'cell.sparse': 'Empty cells with only empty cells around them are left out. It saves time and changes no result.',
  indicators: 'What the indicators and their charts show.',
  'color.cells': 'Mappings that are made from an attribute, without a rule.',
  'color.cellsRule': 'Your rule for the color of each cell.',
  'color.agents': 'Mappings that are made from an attribute, without a rule.',
  'color.agentsRule': 'Your rule for the color of each agent.',
  'draw.agents': 'The agents are drawn with their size, color and sprite, and the bonds between them.',
  'paint.cells': 'Your rule for a cell that you paint on.',
  'paint.agents': 'Your rule for an agent that you paint on, or that the brush adds.',
};

/** Somewhere to go: the rules, a setting of the agents, or a panel with one of its rows. */
export type Way =
  | { rules: 'cells' | 'agents' }
  | { setting: string }
  | { panel: 'properties'; tab: 'setup' | 'execution'; section: string; name: string; row?: string }
  | { panel: 'mappings' | 'indicators' | 'attributes'; name: string };

const EXEC = (section: string, name: string): Way => ({ panel: 'properties', tab: 'execution', section, name });
const UPDATE = EXEC('exec.grid', 'Update mode'), AGENT_UPDATE = EXEC('exec.agents', 'Agent update mode'), SKIP = EXEC('exec.perf', 'Skip Isolated Empty Cells');
const MAPPINGS: Way = { panel: 'mappings', name: 'Mappings' }, INDICATORS: Way = { panel: 'indicators', name: 'Indicators' };

/** Where one changes what is no setting of the agents. */
export const WHERE: Readonly<Record<string, readonly Way[]>> = {
  'start.cells': [{ panel: 'properties', tab: 'setup', section: 'setup.space', name: 'Size', row: 'Width' }, { panel: 'attributes', name: 'Attributes' }],
  'agent.behaviour': [AGENT_UPDATE], 'cell.step': [UPDATE], 'cell.asyncOrder': [UPDATE], 'cell.sparse': [SKIP],
  'indicators.rules': [INDICATORS], indicators: [INDICATORS],
  'color.cells': [MAPPINGS], 'color.cellsRule': [MAPPINGS], 'color.agents': [MAPPINGS], 'color.agentsRule': [MAPPINGS],
  'paint.cells': [MAPPINGS], 'paint.agents': [MAPPINGS], 'agent.sprites': [{ panel: 'mappings', name: 'Sprite Library' }],
};

/** What to do about a reason why a step does nothing. An event that is empty has its own link. */
export function wayOut(model: CAModel, why: Why): Way | undefined {
  if ('byHand' in why) return { setting: why.byHand };
  if ('off' in why) return { setting: why.off === 'autoBond' ? 'springs' : why.off };
  if ('collision' in why) return { setting: 'collision' };
  if ('low' in why) return { setting: NUMBER_OF[why.low] ?? why.low };
  if ('nodes' in why) return { rules: why.rules ?? 'agents' };
  switch (why.fact) {
    case 'empty': return undefined;
    case 'sync': case 'async': return UPDATE;
    case 'agentsAsync': return AGENT_UPDATE;
    case 'skipOff': case 'skipUnfit': return SKIP;
    case 'skipOnGpu': return EXEC('exec.grid', 'Engine');
    case 'noSeeds': return { setting: 'seedPattern' };
    case 'noIndicators': return INDICATORS;
    case 'noViews': return MAPPINGS;
    case 'noSprites': return { panel: 'mappings', name: 'Sprite Library' };
    case 'notRead': return { rules: model.topologyMode?.gridCells === false ? 'agents' : 'cells' };
    case 'noCount': case 'noLooking': return { rules: 'agents' };
  }
}
const NUMBER_OF: Readonly<Record<string, string>> = { attractionRange: 'interactionRange', someBondStiffness: 'bondStiffness', weightOfBonds: 'bondStiffness' };

/** The step that has what is different between two settings of the agents: after an undo it is opened. */
export function stepOfChange(before: CAModel, after: CAModel): string | undefined {
  const [a, b] = [before.centerBased, after.centerBased] as [Record<string, unknown> | undefined, Record<string, unknown> | undefined];
  const changed = (x: Record<string, unknown> | undefined, y: Record<string, unknown> | undefined): string[] =>
    [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])].filter(k => JSON.stringify(x?.[k]) !== JSON.stringify(y?.[k]));
  const keys = [...changed(before.centerBased?.choices as Record<string, unknown>, after.centerBased?.choices as Record<string, unknown>), ...changed(a, b)];
  for (const k of keys) {
    // Where it is on, or read, now or before.
    const own = k === 'collision' ? stepOfSetting(after.centerBased?.choices?.collision ? after : before, k) : stepOfSetting(after, k) ?? stepOfSetting(before, k);
    if (own) return own;
  }
  return undefined;
}

/** Soft and hard collision are one setting in two steps: the open one goes along with the choice. */
export function followed(phases: PipelinePhase[], step: string | null): string | null {
  const other = step === 'agent.softCollision' ? 'agent.positional' : step === 'agent.positional' ? 'agent.softCollision' : undefined;
  const has = (id: string): boolean => phases.some(p => p.id === id && p.state !== 'off');
  return other && !has(step!) && has(other) ? other : step;
}

/** The step that has a setting of the agents (its `data-setting`). */
export function stepOfSetting(model: CAModel, row: string): string | undefined {
  if (row === 'collision') return model.centerBased?.choices?.collision === 'positional' ? 'agent.positional' : 'agent.softCollision';
  return STEP_OF[row] ?? (numbersInUse(model).has(row as AgentNumber) ? ownerOf(row as AgentNumber, model) : undefined);
}
const STEP_OF: Readonly<Record<string, string>> = {
  motion: 'agent.integrate', bonds: 'start.room', growth: 'agent.growth', seedPattern: 'start.agents', seedCount: 'start.agents',
  attraction: 'agent.attraction', charge: 'agent.charge', chargeRange: 'agent.charge', springs: 'agent.springs', autoBond: 'structural.autoBond',
};
