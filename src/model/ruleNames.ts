import { attributeOf, rulesOf } from './diagramEdits';
import { arrowName, ownedGraphName } from './stateMachine';
import type { Fact, LowNumber, Why } from './agentEffects';
import { agentSettings, type AgentReason } from './agentSettings';
import type { RulePlace } from './ruleScan';
import type { CAModel, MotionMode } from './types';
import { OTHER_EVENTS, WHOLE_MODEL_ROOTS } from '../modeler/vpl/compiler/modelAttrWrites';
import { getNodeDef } from '../modeler/vpl/nodes/registry';

/** WHAT A PART OF THE RULES IS CALLED in a sentence: a node, an arrow, physics that is on. */
export interface RulePart { node: string; place: RulePlace }

/** A formula has no node: its arrow. */
export function partName(model: CAModel, { place, node }: RulePart): string {
  const attr = place.arrow ? attributeOf(model, place.diagram!) : undefined, arrow = attr?.diagram?.arrows.find(a => a.id === place.arrow);
  return arrow ? `the arrow ${arrowName(attr!, arrow)}` : nodeName(node, place.diagram ? rulesOf(model, place.diagram) : place.rules ?? 'agents');
}
/** As on the canvas of the cells or of the agents: some nodes have a name for each. */
export function nodeName(type: string, rules: 'cells' | 'agents'): string {
  const def = getNodeDef(type);
  return ((rules === 'agents' && def?.agentLabel) || def?.label || type).replace(/ \([AC]→[AC]\)$/, '');
}
/** "Get Nearby Agents, in Type › Red cell: while here › My macro". `more` goes behind the name. */
export function partText(model: CAModel, part: RulePart, more = ''): string {
  const { diagram, graphs } = part.place, attr = diagram ? attributeOf(model, diagram) : undefined;
  const path = [attr?.name, ...graphs.map(id => {
    const def = model.macroDefs?.find(d => d.id === id);
    return def?.owner && attr ? ownedGraphName(attr, def.owner) : def?.name;
  })].filter(Boolean);
  return `${partName(model, part)}${more}${path.length > 0 ? `, in ${path.join(' › ')}` : ''}`;
}

export const PHYSICS_NAME = { collision: 'Collision', attraction: 'Attraction', charge: 'Charge', springs: 'Springs' };
export const MOTION_NAME: Record<MotionMode, string> = { force: 'Force', velocity: 'Velocity', static: 'Static' };
export const reasonName = (model: CAModel, reason: AgentReason): string =>
  ('physics' in reason ? PHYSICS_NAME[reason.physics] : partName(model, reason));

/** "Apply Force", "Apply Force and Collision", "Apply Force and 2 more". */
export function reasonNames(model: CAModel, reasons: readonly AgentReason[]): string {
  const names = [...new Set(reasons.map(r => reasonName(model, r)))];
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ');
}

// --- why something does nothing ---------------------------------------------------

const LOW: Record<LowNumber, string> = {
  repulsionStiffness: 'A Repulsion of 0 pushes nothing apart',
  adhesionStiffness: 'A Strength of 0 holds nothing together',
  chargeStrength: 'A Strength of 0 pushes and pulls nothing',
  bondStiffness: 'With a stiffness of 0 the bonds pull nothing',
  someBondStiffness: 'With a stiffness of 0 only bonds that have their own pull',
  weightOfBonds: 'With a stiffness of 0 stretched bonds do not count for the direction of a division',
  growthRate: 'With a Growth rate of 0 agents keep their size',
  interactionRange: 'An Interaction range of 0 reaches nobody',
  attractionRange: 'Attraction begins where two agents touch, so an Interaction range of 1 or less reaches nobody',
  momentum: 'A Momentum of 0 stops the agents in each step',
  maxBonds: 'Max bonds / agent is 0',
  seedCount: 'Seed count is 0',
};
const FACT: Record<Fact, string> = {
  empty: 'Nothing is connected to it',
  sync: 'The cells are updated synchronously',
  async: 'The cells are updated asynchronously',
  agentsAsync: 'The agents are updated asynchronously',
  skipOff: 'Skip Isolated Empty Cells is off',
  skipUnfit: 'Skip Isolated Empty Cells needs synchronous cells, no agents and no glyphs',
  skipOnGpu: 'The cells run on WebGPU, which skips none',
  noSeeds: 'Seed pattern is None',
  noIndicators: 'There is no linked or graph indicator',
  notRead: 'No rule reads a linked or graph indicator',
  noViews: 'No mapping is made from an attribute',
  noSprites: 'There is no picture in the Sprite Library',
  noCount: 'No rule uses Neighbor Density without a radius',
  noLooking: 'No rule and no physics looks for other agents',
};
const PHYSICS_IS_OFF = { collision: 'Collision is off', attraction: 'Attraction is off', charge: 'Charge is off', springs: 'Springs are off', autoBond: 'Bond by distance is off' };

export const lowText = (what: LowNumber): string => LOW[what];

/** What to add to a rule, where the reason does not name the node. */
export function whatToAdd(why: Why): string | undefined {
  if (!('fact' in why)) return undefined;
  if (why.fact === 'notRead') return `Add ${nodeName('getIndicator', 'cells')} to a rule`;
  return why.fact === 'noLooking' ? `Add ${nodeName('getNearbyAgents', 'agents')} to a rule, or physics like Collision` : undefined;
}

/** One sentence without its dot. */
export function whyText(model: CAModel, why: Why): string {
  if ('low' in why) return LOW[why.low];
  if ('fact' in why) return FACT[why.fact];
  if ('off' in why) return PHYSICS_IS_OFF[why.off];
  if ('collision' in why) return `Collision is ${why.collision === 'soft' ? 'Soft' : 'Hard'}`;
  if ('nodes' in why) {
    const names = why.nodes.map(n => nodeName(n, why.rules ?? 'agents')), all = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
    return why.nodes.every(n => OTHER_EVENTS.has(n) || WHOLE_MODEL_ROOTS.has(n)) ? `There is no ${all}` : `No rule uses ${all}`;
  }
  const { motion } = agentSettings(model);
  return why.byHand === 'motion' ? `Motion is set by hand to ${MOTION_NAME[motion.value]}` : why.byHand === 'bonds' ? 'Bonds are set by hand to None' : 'Growth is set by hand to Off';
}
