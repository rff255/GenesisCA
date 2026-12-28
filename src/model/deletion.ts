import type { ArrowCheck, Attribute, CAModel, GraphNode, MacroDef } from './types';
import { attributeOf, attributesOnlyOf, deleteElements, isUntouched, siblingsOf, subjectOf } from './diagramEdits';
import { elementName, HOOK_NAMES, idsOf, ownedGraphName, removeDiagram } from './stateMachine';
import { markUsesOfOptions } from './tagOptionCascade';
import { deepEqualPlain } from './graphEquality';
import { followTypeChange, ownedBy, removeAttribute } from './attributeCascade';

/**
 * WHAT GOES ALONG WITH A DELETION, in words, for the dialog that asks first. Nothing here
 * decides anything: the deletion itself is made on the side, and the two models compared.
 */
export interface Deletion {
  /** Each a line: "the arrow Stem → Neuron", "its “enter” rule". */
  also: string[];
  /** Attributes that would belong to nothing: the user says what happens to them. */
  owned: Attribute[];
  /** What belongs to those in turn, and goes when they go. */
  within: Attribute[];
  /** What names the states from elsewhere. It will name another state, or none. */
  uses: string[];
}

export const isHarmless = (d: Deletion): boolean => d.also.length + d.owned.length + d.uses.length === 0;

const within = (model: CAModel, owned: readonly Attribute[]): Attribute[] =>
  owned.flatMap(a => ownedBy(model, a.id)).filter(a => !owned.includes(a));

const allNodes = (m: CAModel): GraphNode[] =>
  [...m.graphNodes, ...(m.agentGraphNodes ?? []), ...(m.overseerGraphNodes ?? []), ...m.macroDefs.flatMap(d => d.nodes)];
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The arrows, exits and graphs of a diagram that `after` does not have. `asked`: the ids
 *  the user is deleting, which need no line of their own. */
function goneFrom(model: CAModel, after: CAModel, attr: Attribute, asked: ReadonlySet<string>): string[] {
  const now = attributeOf(after, attr.id)?.diagram;
  const left = new Set(idsOf(now));
  const lines: string[] = [];
  for (const a of attr.diagram?.arrows ?? []) {
    if (asked.has(a.id)) continue;
    const from = elementName(attr, a.from);
    if (!left.has(a.id)) lines.push(`the arrow ${from} → ${a.exits.map(x => elementName(attr, x.to)).join(' / ')}`);
    else for (const x of a.exits) if (!left.has(x.id) && !asked.has(x.id)) lines.push(`one exit of the arrow from ${from}, to ${elementName(attr, x.to)}`);
  }
  const lost = model.macroDefs.filter(d => d.owner?.attributeId === attr.id && !isUntouched(d) && !after.macroDefs.some(x => x.id === d.id));
  const hooks = new Map<string, string[]>();
  for (const { owner } of lost) {
    if (owner!.role === 'check' || owner!.role === 'action') continue;
    hooks.set(owner!.elementId, [...(hooks.get(owner!.elementId) ?? []), `“${HOOK_NAMES[owner!.role]}”`]);
  }
  for (const [id, names] of hooks) lines.push(`the ${names.join(' and ')} rule${names.length > 1 ? 's' : ''} of ${elementName(attr, id)}`);
  // The graphs of an arrow that has a line above go without saying.
  const ofAsked = (d: MacroDef): boolean => asked.has(d.owner!.elementId)
    || attr.diagram!.arrows.some(a => asked.has(a.id) && a.exits.some(x => x.id === d.owner!.elementId));
  for (const d of lost) if ((d.owner!.role === 'check' || d.owner!.role === 'action') && ofAsked(d)) lines.push(`the graph “${ownedGraphName(attr, d.owner!)}”`);
  return lines;
}

/** What names these options from somewhere that stays. `labelOf`: a node type's name. */
function usesOf(model: CAModel, after: CAModel, attr: Attribute, options: readonly number[], labelOf: (nodeType: string) => string): string[] {
  const marked = markUsesOfOptions(model, attr.id, options);
  const was = new Map(allNodes(model).map(n => [n.id, n])), stays = new Map(allNodes(after).map(n => [n.id, n]));
  const names = new Map<string, number>();
  const count = (n: GraphNode): void => { const l = labelOf(n.data.nodeType); names.set(l, (names.get(l) ?? 0) + 1); };
  for (const n of allNodes(marked)) {
    const old = was.get(n.id)!, then = stays.get(n.id);
    if (then && (n !== old || (old.data.nodeType === 'isInState' && old.data.config.stateId !== then.data.config.stateId))) count(n);
  }
  const lines = [...names].map(([l, n]) => (n === 1 ? `a ${l} node` : `${n} ${l} nodes`));
  const changed = <T extends { id: string; name?: string }>(what: string, before: readonly T[] | undefined, now: readonly T[] | undefined): void => {
    (now ?? []).forEach((x, i) => { if (!deepEqualPlain(x, before![i])) lines.push(`${what} “${x.name ?? x.id}”`); });
  };
  changed('the variable', [...(model.variables ?? []), ...(model.agentVariables ?? [])], [...(marked.variables ?? []), ...(marked.agentVariables ?? [])]);
  changed('the view or input', [...model.mappings, ...(model.agentMappings ?? [])], [...marked.mappings, ...(marked.agentMappings ?? [])]);
  changed('the indicator', model.indicators, marked.indicators);
  changed('the table', model.attributes.filter(a => a.type === 'lookupTable'), marked.attributes.filter(a => a.type === 'lookupTable'));
  if (!deepEqualPlain(model.properties.endConditions, marked.properties.endConditions)) lines.push('an end condition');
  if (!deepEqualPlain(model.properties.skipIsolatedEmpty, marked.properties.skipIsolatedEmpty)) lines.push('“Skip Isolated Empty Cells”');
  // Formulas of other diagrams, and of arrows that stay.
  const checks = (m: CAModel): Array<[string, ArrowCheck]> => [...m.attributes, ...(m.agentAttributes ?? [])]
    .flatMap(a => (a.diagram?.arrows ?? []).map((x): [string, ArrowCheck] => [x.id, x.check]));
  const then = new Map(checks(after)), old = new Map(checks(model));
  const lostState = (c: ArrowCheck | undefined): boolean => c?.kind === 'formula' && c.inputs.some(x => x.kind === 'state' && x.stateId === '');
  const formulas = checks(marked).filter(([id, c]) => then.has(id)
    && (!deepEqualPlain(c, old.get(id)) || (lostState(then.get(id)) && !lostState(old.get(id))))).length;
  if (formulas > 0) lines.push(plural(formulas, 'formula'));
  return lines;
}

/** States, groups, arrows and exits of a diagram. */
export function deletionOf(model: CAModel, attrId: string, ids: readonly string[], labelOf: (nodeType: string) => string): Deletion {
  const attr = attributeOf(model, attrId)!, asked = new Set(ids);
  const after = deleteElements(model, attrId, ids);
  const options = attr.diagram!.states.flatMap((s, i) => (asked.has(s.id) ? [i] : []));
  const also = goneFrom(model, after, attr, asked);
  if (options.includes(Number(attr.defaultValue) || 0)) {
    const next = attributeOf(after, attrId)!;
    also.push(next.tagOptions?.length ? `the start: ${subjectOf(model, attrId) === 'model' ? 'the model' : 'new ones'} will start in ${next.tagOptions[Number(next.defaultValue) || 0]}` : 'the start');
  }
  const owned = attributesOnlyOf(model, attrId, asked);
  return { also, owned, within: within(model, owned), uses: usesOf(model, after, attr, options, labelOf) };
}

/** The diagram, with or without its attribute. `newType`: it goes because the attribute gets
 *  another type, and what belongs to the attribute is let go as well. */
export function deletionOfDiagram(model: CAModel, attrId: string, withAttribute: boolean, labelOf: (nodeType: string) => string, newType?: Attribute['type']): Deletion {
  const attr = attributeOf(model, attrId)!, d = attr.diagram;
  const after = withAttribute ? removeAttribute(model, attrId) : removeDiagram(model, attrId);
  const also: string[] = [];
  if (d) {
    const groups = d.groups.length, arrows = d.arrows.length;
    if (groups) also.push(plural(groups, 'group'));
    if (arrows) also.push(plural(arrows, 'arrow'));
    if (d.comments?.length) also.push(plural(d.comments.length, 'comment'));
    const graphs = model.macroDefs.filter(x => x.owner?.attributeId === attrId && !isUntouched(x)).length;
    if (graphs) also.push(plural(graphs, 'graph of a rule or check', 'graphs of rules and checks'));
  }
  if (newType) for (const a of siblingsOf(followTypeChange(model, attr, newType), attrId)) {
    const was = attributeOf(model, a.id)!;
    if (was.parentAttributeId !== attrId) continue;
    if (!a.parentAttributeId) also.push(`${a.name}: it will belong to every ${subjectOf(model, attrId)}`);
    else if ((was.parentValues?.length ?? 0) + (was.parentGroups?.length ?? 0) > 0) also.push(`what ${a.name} belongs to: it has to be chosen again`);
  }
  const stays = new Set(allNodes(after).map(n => n.id));
  const nodes = allNodes(model).filter(n => stays.has(n.id) && n.data.config?.attributeId === attrId
    && (n.data.nodeType === 'runStateMachine' || n.data.nodeType === 'isInState'));
  const uses = [...new Set(nodes.map(n => n.data.nodeType))].map(t => {
    const n = nodes.filter(x => x.data.nodeType === t).length;
    return n === 1 ? `a ${labelOf(t)} node, which will do nothing` : `${n} ${labelOf(t)} nodes, which will do nothing`;
  });
  const owned = withAttribute ? siblingsOf(model, attrId).filter(a => a.parentAttributeId === attrId) : [];
  return { also, owned, within: within(model, owned), uses };
}
