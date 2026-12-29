import { agentSettings, because, FIELD_NODES, settingsOf, type AgentReason } from './agentSettings';
import { cbNum, chargeRangeOf, effectiveAgentDt, resolveMaxBonds, usesBondingPhysics, usesCharge, usesSoftCollision } from './centerBased';
import { runningNodes } from './ruleScan';
import type { AgentSettingName, CAModel, CenterBasedConfig } from './types';
import { agentGraphUsesBondRequests } from '../modeler/vpl/compiler/bondRequestQueue';
import { DENSITY_RADIUS_HANDLE, densityRadiusInlineActive } from '../modeler/vpl/compiler/densityExpand';

/**
 * WHAT DOES SOMETHING, AND WHAT DOES NOT, among the settings of the agents: what else the rules
 * use, what a value that was fixed by hand leaves without effect, and which numbers the engine
 * reads. Properties › Agents shows exactly that. `verify-agent-effects.mjs` compares the list
 * of the numbers with runs of the engine: one that changes a run is in it.
 */

/** Why something does nothing now. The words are in `whyText` (ruleNames.ts). */
export type Why =
  /** Motion, Bonds or Growth is fixed at a value that leaves it out. */
  | { byHand: AgentSettingName }
  | { off: Physics }
  /** Collision is of this kind, and it belongs to the other. */
  | { collision: 'soft' | 'positional' }
  /** A number is 0, or too small. */
  | { low: LowNumber }
  /** No rule has one of these nodes: the rules of the agents, if it does not say of the cells. */
  | { nodes: readonly string[]; rules?: 'cells' }
  | { fact: Fact };
export type Physics = 'collision' | 'attraction' | 'charge' | 'springs' | 'autoBond';
export type LowNumber =
  | 'repulsionStiffness' | 'adhesionStiffness' | 'chargeStrength' | 'bondStiffness' | 'growthRate' | 'momentum' | 'maxBonds' | 'seedCount'
  /** At 0; and with Attraction, which begins where two agents touch, at 1 too. */
  | 'interactionRange' | 'attractionRange'
  /** A bond stiffness of 0 that leaves something: bonds with their own, or bonds that pull nothing anyway. */
  | 'someBondStiffness' | 'weightOfBonds';
export type Fact = 'empty' | 'sync' | 'async' | 'agentsAsync' | 'skipOff' | 'skipUnfit' | 'skipOnGpu' | 'noSeeds' | 'noIndicators' | 'notRead' | 'noViews' | 'noSprites' | 'noLooking' | 'noCount';

/** What the rules use that is not a setting, as the panel names it. */
export function otherUses(model: CAModel): { name: string; reasons: AgentReason[] }[] {
  const by = (...types: string[]) => because(model, n => types.includes(n.type));
  return [
    { name: 'Age', reasons: agentSettings(model).age.reasons },
    { name: 'Division', reasons: by('divideAgent') },
    { name: 'Death', reasons: by('killAgent') },
    { name: 'New agents', reasons: by('createAgent') },
    ...(model.topologyMode?.gridCells === false ? [] : [{ name: 'Cell grid', reasons: because(model, n => FIELD_NODES.has(n.type)) }]),
    { name: 'Facing', reasons: because(model, n => n.config.headingSource === 'facing') },
    { name: 'Sprites', reasons: by('setAgentSprite') },
  ];
}

/** What does nothing because of a value: Motion, Bonds or Growth that somebody fixed, or a
 *  Momentum of 0, which erases every velocity a rule sets. */
export function withoutEffect(model: CAModel): Record<'motion' | 'bonds' | 'growth' | 'momentum', AgentReason[]> {
  const { motion, bonds, growth, forces, velocity } = agentSettings(model);
  return {
    motion: motion.value === 'force' ? [] : [...forces, ...(motion.value === 'static' ? velocity : [])],
    bonds: bonds.value === 'off' ? bonds.reasons : [],
    growth: growth.value ? [] : growth.reasons,
    momentum: motion.value === 'force' && cbNum(model.centerBased, 'momentum') <= 0 ? velocity : [],
  };
}

export type AgentNumber = Extract<keyof CenterBasedConfig,
  | 'maxAgents' | 'maxBonds' | 'bondRequestDepth' | 'layoutIterations' | 'seedCount' | 'defaultRadius'
  | 'momentum' | 'maxSpeed' | 'timeStep' | 'drag' | 'growthRate'
  | 'repulsionStiffness' | 'positionalIterations' | 'adhesionStiffness' | 'interactionRange'
  | 'chargeStrength' | 'chargeMaxDist' | 'chargeTheta' | 'bondStiffness' | 'formDistance' | 'breakDistance'>;

/**
 * The numbers that the engine reads while the model runs as it is now. Not here:
 * `bondRestLength`, which only gives the cutoff of the charge its default (a bond without a rest
 * length of its own rests where the two agents touch), and `neighbourQueryRadius`, which is
 * only about speed. The time step has a limit that also counts stiffness of what is off: see
 * `hiddenStiffness`.
 */
export function numbersInUse(model: CAModel): ReadonlySet<AgentNumber> {
  const cfg = settingsOf(model), used = new Set<AgentNumber>(['maxAgents', 'defaultRadius']);
  if (!cfg) return used;
  const add = (on: boolean, ...numbers: AgentNumber[]): void => { if (on) numbers.forEach(n => used.add(n)); };
  const { motion, collision, bonds, growth, autoBond } = cfg.agentCapabilities, force = motion === 'force';
  const room = resolveMaxBonds(cfg) > 0, springs = bonds === 'physics' && room;
  add(force, 'momentum', 'timeStep', 'drag');
  add(motion !== 'static', 'maxSpeed', 'layoutIterations'); // Velocity is added in each pass
  add((cfg.seedPattern ?? 'compact') !== 'none', 'seedCount');
  add(growth, 'growthRate');
  add(usesSoftCollision(cfg) && force, 'repulsionStiffness');
  add(collision === 'positional', 'positionalIterations');
  add(usesBondingPhysics(cfg) && force, 'adhesionStiffness', 'interactionRange');
  // Neighbor Density without a radius counts within the range. Below 1 it also cuts the collision.
  add(countsInRange(model), 'interactionRange');
  add(usesSoftCollision(cfg) && force && cbNum(cfg, 'interactionRange') < 1, 'interactionRange');
  add(usesCharge(cfg) && force, 'chargeStrength', 'chargeMaxDist');
  add(usesCharge(cfg) && force && chargeRangeOf(cfg) === 'global', 'chargeTheta');
  add(bonds !== 'off', 'maxBonds');
  // A dividing agent weighs its stretched bonds with their stiffness, also while they pull nothing.
  add((springs && force) || (room && runningNodes(model).some(n => n.type === 'divideAgent')), 'bondStiffness');
  add(springs && !!autoBond, 'formDistance', 'breakDistance');
  add(room && agentGraphUsesBondRequests(model), 'bondRequestDepth');
  return used;
}

/** The step of a generation that a number belongs to, by its id in generationPipeline.ts;
 *  `forces` is the group of the rounds. */
export type NumberOwner = 'start.room' | 'start.agents' | 'forces' | 'agent.count' | 'agent.charge' | 'agent.softCollision' | 'agent.attraction' | 'agent.springs'
  | 'agent.integrate' | 'agent.growth' | 'agent.positional' | 'structural.divide' | 'structural.autoBond';
const OWNER: Record<Exclude<AgentNumber, 'interactionRange' | 'bondStiffness'>, NumberOwner> = {
  maxAgents: 'start.room', maxBonds: 'start.room', bondRequestDepth: 'start.room', seedCount: 'start.agents', defaultRadius: 'start.agents', layoutIterations: 'forces',
  momentum: 'agent.integrate', maxSpeed: 'agent.integrate', timeStep: 'agent.integrate', drag: 'agent.integrate', growthRate: 'agent.growth',
  repulsionStiffness: 'agent.softCollision', positionalIterations: 'agent.positional', adhesionStiffness: 'agent.attraction',
  chargeStrength: 'agent.charge', chargeMaxDist: 'agent.charge', chargeTheta: 'agent.charge', formDistance: 'structural.autoBond', breakDistance: 'structural.autoBond',
};
/** Where a number in use is shown, once: below what reads it. Two of them have more than one reader,
 *  and never stand below physics that does nothing. */
export function ownerOf(number: AgentNumber, model: CAModel): NumberOwner {
  if (number !== 'interactionRange' && number !== 'bondStiffness') return OWNER[number];
  const cfg = settingsOf(model), force = cfg?.agentCapabilities.motion === 'force';
  if (number === 'bondStiffness') return force && cfg.agentCapabilities.bonds === 'physics' ? 'agent.springs' : 'structural.divide';
  return force && usesBondingPhysics(cfg) ? 'agent.attraction' : countsInRange(model) ? 'agent.count' : 'agent.softCollision';
}

/** What keeps physics that is on from working: every force, or everything about bonds. */
export function stoppedBy(model: CAModel): { forces?: Why; bonds?: Why } {
  const { motion, bonds } = agentSettings(model);
  return {
    forces: motion.byHand && motion.value !== 'force' ? { byHand: 'motion' } : undefined,
    bonds: bonds.value === 'off' ? (bonds.byHand ? { byHand: 'bonds' } : undefined) : resolveMaxBonds(settingsOf(model)) < 1 ? { low: 'maxBonds' } : undefined,
  };
}

/** What counts the agents within the interaction range: Neighbor Density without a radius. */
export const countedInRange = (model: CAModel): AgentReason[] => because(model, ({ type, config, from }) =>
  type === 'neighbourDensity' && !from(DENSITY_RADIUS_HANDLE) && !densityRadiusInlineActive(config));
export const countsInRange = (model: CAModel): boolean => countedInRange(model).length > 0;

/** The numbers in use that are so low that something does nothing, or less. Every row and every
 *  step says it from here. A Max speed of 0 is no limit, and the others cannot be 0. */
export function lowNumbers(model: CAModel): Partial<Record<AgentNumber, LowNumber>> {
  const cfg = settingsOf(model), used = numbersInUse(model), found: Partial<Record<AgentNumber, LowNumber>> = {};
  if (!cfg) return found;
  const low = (k: AgentNumber, what: LowNumber, most = 0): void => { if (used.has(k) && !found[k] && cbNum(cfg, k as 'maxAgents') <= most) found[k] = what; };
  if (withoutEffect(model).momentum.length > 0) found.momentum = 'momentum';
  low('repulsionStiffness', 'repulsionStiffness');
  low('adhesionStiffness', 'adhesionStiffness');
  if (used.has('chargeStrength') && cbNum(cfg, 'chargeStrength') === 0) found.chargeStrength = 'chargeStrength';
  low('growthRate', 'growthRate');
  if (used.has('maxBonds') && cbNum(cfg, 'maxBonds') < 1) found.maxBonds = 'maxBonds';
  low('seedCount', 'seedCount');
  low('interactionRange', 'interactionRange');
  if (used.has('adhesionStiffness')) low('interactionRange', 'attractionRange', 1);
  const pull = cfg.agentCapabilities.motion === 'force' && cfg.agentCapabilities.bonds === 'physics';
  const own = runningNodes(model).some(({ type, config, from }) => type === 'formBond' && (from('input_value_stiffness') || Number(config._port_stiffness ?? 0) !== 0));
  low('bondStiffness', !pull ? 'weightOfBonds' : own ? 'someBondStiffness' : 'bondStiffness');
  return found;
}

/** The stiffness that lowers the time step although no force uses it, and why none does. With a
 *  Motion other than Force there is no time step. */
export function hiddenStiffness(model: CAModel): { number: 'repulsionStiffness' | 'bondStiffness'; although: Why }[] {
  const cfg = settingsOf(model), used = numbersInUse(model), choices = model.centerBased?.choices;
  if (!used.has('timeStep') || !effectiveAgentDt(cfg).clamped) return [];
  const idle: ReturnType<typeof hiddenStiffness> = [
    { number: 'repulsionStiffness', although: choices?.collision === 'positional' ? { collision: 'positional' } : { off: 'collision' } },
    { number: 'bondStiffness', although: !choices?.springs ? { off: 'springs' } : agentSettings(model).bonds.value === 'off' ? { byHand: 'bonds' } : { low: 'maxBonds' } },
  ];
  return idle.filter(({ number }) => !used.has(number) && cbNum(cfg, number) > 0);
}
