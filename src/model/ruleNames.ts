import { attributeOf } from './diagramEdits';
import { arrowName, ownedGraphName } from './stateMachine';
import type { AgentReason } from './agentSettings';
import type { RulePlace } from './ruleScan';
import type { CAModel } from './types';
import { getNodeDef } from '../modeler/vpl/nodes/registry';

/** WHAT A PART OF THE RULES IS CALLED in a sentence: a node, an arrow, physics that is on. */
export interface RulePart { node: string; place: RulePlace }

/** A formula has no node: its arrow. */
export function partName(model: CAModel, { place, node }: RulePart): string {
  const attr = place.arrow ? attributeOf(model, place.diagram!) : undefined, arrow = attr?.diagram?.arrows.find(a => a.id === place.arrow);
  const def = getNodeDef(node);
  return arrow ? `the arrow ${arrowName(attr!, arrow)}` : def?.agentLabel ?? def?.label ?? node; // as on the canvas of the agents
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
export const reasonName = (model: CAModel, reason: AgentReason): string =>
  ('physics' in reason ? PHYSICS_NAME[reason.physics] : partName(model, reason));

/** "Apply Force", "Apply Force and Collision", "Apply Force and 2 more". */
export function reasonNames(model: CAModel, reasons: readonly AgentReason[]): string {
  const names = [...new Set(reasons.map(r => reasonName(model, r)))];
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ');
}
