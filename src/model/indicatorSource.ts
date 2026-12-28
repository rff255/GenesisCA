import type { Attribute, CAModel, Indicator } from './types';

/**
 * WHAT A LINKED INDICATOR COUNTS: the cells of the grid, or the living agents. Its attribute
 * says which. The ONE place that decides it, for the panel, the rules and the worker.
 */

/** Ids are unique in a model made in the app. Should a file hold one twice, the cells have it. */
export function linkedSource<A extends { id: string; isModelAttribute?: boolean }>(
  attributeId: string | undefined, attributes: readonly A[], agentAttributes: readonly A[] | undefined,
): { attr: A; agents: boolean } | undefined {
  const cell = attributes.find(a => a.id === attributeId && !a.isModelAttribute);
  if (cell) return { attr: cell, agents: false };
  const agent = agentAttributes?.find(a => a.id === attributeId);
  return agent && { attr: agent, agents: true };
}

export type WithAttributes = Pick<CAModel, 'attributes' | 'agentAttributes'>;

/** The attribute that a linked indicator counts. Undefined for the other kinds. */
export function linkedAttributeOf(ind: Indicator | undefined, model: WithAttributes): Attribute | undefined {
  return ind?.kind === 'linked' ? linkedSource(ind.linkedAttributeId, model.attributes, model.agentAttributes)?.attr : undefined;
}

const COUNTABLE: ReadonlySet<string> = new Set(['bool', 'integer', 'float', 'tag']);
export const isCountable = (attr: Attribute): boolean => COUNTABLE.has(attr.type);

/** The attributes that an indicator can be linked to, of the layers that the model has. */
export function linkableAttributes(model: WithAttributes & Pick<CAModel, 'topologyMode'>): { cells: Attribute[]; agents: Attribute[] } {
  const offered = (list: readonly Attribute[] | undefined): Attribute[] =>
    (list ?? []).filter(a => isCountable(a) && linkedSource(a.id, model.attributes, model.agentAttributes)?.attr === a);
  return {
    cells: model.topologyMode?.gridCells !== false ? offered(model.attributes) : [],
    agents: model.topologyMode?.agents ? offered(model.agentAttributes) : [],
  };
}
