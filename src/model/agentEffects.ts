import { agentSettings, because, FIELD_NODES, settingsOf, type AgentReason } from './agentSettings';
import { cbNum, chargeRangeOf, effectiveAgentDt, resolveMaxBonds, usesBondingPhysics, usesCharge, usesSoftCollision } from './centerBased';
import { runningNodes } from './ruleScan';
import type { CAModel, CenterBasedConfig } from './types';
import { agentGraphUsesBondRequests } from '../modeler/vpl/compiler/bondRequestQueue';
import { DENSITY_RADIUS_HANDLE, densityRadiusInlineActive } from '../modeler/vpl/compiler/densityExpand';

/**
 * WHAT DOES SOMETHING, AND WHAT DOES NOT, among the settings of the agents: what else the rules
 * use, what a value that was fixed by hand leaves without effect, and which numbers the engine
 * reads. Properties › Agents shows exactly that. `verify-agent-effects.mjs` compares the list
 * of the numbers with runs of the engine: one that changes a run is in it.
 */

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

/** Does a rule count the agents within the interaction range? */
export const countsInRange = (model: CAModel): boolean => runningNodes(model).some(({ type, config, from }) =>
  type === 'neighbourDensity' && !from(DENSITY_RADIUS_HANDLE) && !densityRadiusInlineActive(config));

/** The stiffness that lowers the time step although no force uses it, and what the rows of the
 *  panel say about that. With a Motion other than Force there is no time step. */
export function hiddenStiffness(model: CAModel): { number: 'repulsionStiffness' | 'bondStiffness'; although: string }[] {
  const cfg = settingsOf(model), used = numbersInUse(model), choices = model.centerBased?.choices;
  if (!used.has('timeStep') || !effectiveAgentDt(cfg).clamped) return [];
  const idle = [
    { number: 'repulsionStiffness', although: choices?.collision === 'positional' ? 'Hard collision does not use it' : 'Collision is off' },
    { number: 'bondStiffness', although: !choices?.springs ? 'Springs are off' : agentSettings(model).bonds.value === 'off' ? 'Bonds are set by hand to None' : 'Max bonds / agent is 0' },
  ] as const;
  return idle.filter(({ number }) => !used.has(number) && cbNum(cfg, number) > 0);
}
