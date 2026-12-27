import { useSyncExternalStore } from 'react';
import type { Attribute, CAModel, MacroDef, MacroOwner } from '../../model/types';
import { arrowOf, attributeOf, isThere, rulesOf, siblingsOf } from '../../model/diagramEdits';
import { elementName, HOOK_NAMES } from '../../model/stateMachine';
import { NEEDS_THE_STEP } from './compiler/agentAbi';
import { AGENT_SELF_ONLY_TYPES, CELL_SELF_ONLY_TYPES } from './compiler/needsOne';
import { ALLOWED_IN_CHECK } from './compiler/stateMachines';
import { getNodeDef } from './nodes/registry';
import { getLiveShown } from '../../live/liveState';
import { openModelerPanel } from '../panels/propertiesWidgets';
import { diagramOfScope, diagramScopeId, getOpenMacroScope, openScope, subscribeOpenMacroScope } from './graphState';

/**
 * THE GRAPH OF A STATE DIAGRAM ON THE CANVAS: a check or an action, a `MacroDef` with an
 * `owner`. It is edited like the inside of a macro, except that its start and end follow
 * from the diagram, that some nodes cannot work in it, and that its state does not have
 * every attribute.
 */
export interface OwnedGraph { def: MacroDef; owner: MacroOwner; attr: Attribute }

export function ownedGraph(model: CAModel, defId: string | undefined): OwnedGraph | undefined {
  const def = defId ? model.macroDefs?.find(m => m.id === defId) : undefined;
  const attr = def?.owner && attributeOf(model, def.owner.attributeId);
  return attr?.diagram ? { def: def!, owner: def!.owner!, attr } : undefined;
}

/** The one on the canvas now; undefined for the rules, a macro, or a diagram. */
export const openOwnedGraph = (model: CAModel): OwnedGraph | undefined => ownedGraph(model, getOpenMacroScope().slice(-1)[0]);

/** For a component that shows something of the open graph: draw again when another one is opened. */
export const useOpenGraphId = (): string | undefined => useSyncExternalStore(subscribeOpenMacroScope, () => getOpenMacroScope().slice(-1)[0]);

/** Why a node cannot be added to the graph on the canvas; undefined when it can. Every way
 *  to add a node asks this and shows the answer on a grey entry. The compiler has the last
 *  word (`stateMachines.ts`, from the same lists): it also sees what was pasted. */
export function whyNotHere(nodeType: string, model: CAModel): string | undefined {
  if (diagramOfScope(getOpenMacroScope().slice(-1)[0])) return 'A diagram holds no nodes. Open one of its rules, or go back';
  const open = openOwnedGraph(model), role = open?.owner.role;
  if (!open || !role) return undefined;
  if (role === 'check' && !ALLOWED_IN_CHECK.has(nodeType)) return 'A check may only change local variables';
  // An event that is run by a flow (Stop Event) does something; the others start a rule.
  const def = getNodeDef(nodeType);
  if (def?.category === 'event' && !def.ports.some(p => p.kind === 'input' && p.category === 'flow')) return 'This graph starts at its own start node';
  if (open.attr.isModelAttribute && nodeType !== 'runStateMachine' && nodeType !== 'isInState') { // these two also work for the model
    const agents = rulesOf(model, open.attr.id) === 'agents';
    if ((agents ? AGENT_SELF_ONLY_TYPES : CELL_SELF_ONLY_TYPES).has(nodeType)) return `It needs one ${agents ? 'agent' : 'cell'}, and this diagram runs once for the whole model`;
  }
  if (role === 'divided' && NEEDS_THE_STEP.division.has(nodeType)) return 'It does not work right after a division';
  return undefined;
}

/** Show the diagram of a tag in place of the rules, from anywhere. */
export function openDiagram(model: CAModel, attrId: string): void {
  const open = (): void => openScope?.(rulesOf(model, attrId), ['root', diagramScopeId(attrId)]);
  if (!getLiveShown()) { open(); return; }
  // Half a window has no room for it beside the attribute panels. They close first: the view
  // it opens with is fitted to the room there is.
  openModelerPanel(null);
  setTimeout(open);
}

/** What the start node says. */
export const startName = (owner: MacroOwner): string =>
  (owner.role === 'check' ? 'Check' : owner.role === 'action' ? 'On the arrow' : HOOK_NAMES[owner.role].replace(/^./, c => c.toUpperCase()));

/** "Red cell has", "Mature and Old have": where the attributes of the nodes come from. A check
 *  runs in the state the arrow leaves; an action has what both states have (`isThere`). */
export function whoHas({ attr, owner }: OwnedGraph): string {
  const arrow = owner.role === 'check' || owner.role === 'action' ? arrowOf(attr.diagram!, owner.elementId) : undefined;
  if (!arrow) return `${elementName(attr, owner.elementId)} has`;
  const to = arrow.exits.find(x => x.id === owner.elementId)?.to;
  return to && to !== arrow.from ? `${elementName(attr, arrow.from)} and ${elementName(attr, to)} have` : `${elementName(attr, arrow.from)} has`;
}

/** An answer of a check is called after the state it leads to. */
export function exitName({ attr }: OwnedGraph, exitId: string): string {
  const exit = arrowOf(attr.diagram!, exitId)?.exits.find(x => x.id === exitId);
  return exit ? elementName(attr, exit.to) : '(deleted)';
}

/** Does a Run State Machine hang under the Division Event? Then it runs "when divided". */
export function isUnderDivision(model: CAModel, nodeId: string): boolean {
  const nodes = model.agentGraphNodes ?? [], edges = model.agentGraphEdges ?? [];
  const seen = new Set([nodeId]); // grows while it is walked
  for (const id of seen) for (const e of edges) if (e.target === id && e.targetHandle?.startsWith('input_flow_')) seen.add(e.source);
  return nodes.some(n => n.data.nodeType === 'divisionEvent' && seen.has(n.id));
}

/** Can the graph on the canvas count on an attribute of its own cell or agent? */
export function isThereNow(model: CAModel, a: Attribute): boolean {
  const g = openOwnedGraph(model);
  if (!g) return true;
  const list = siblingsOf(model, g.attr.id);
  return !list.some(x => x.id === a.id) || isThere(list, g.attr, g.owner, a);
}
