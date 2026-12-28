import type {
  Attribute, CAModel, DiagramArrow, DiagramGroup, DiagramInput, DiagramState, GraphNode, MacroDef, MacroOwner, StateDiagram,
} from './types';
import { freeSpot } from './diagramGeometry';
import { remapTagIndex, type TagOptionsEdit } from './tagOptions';

/**
 * Reading a state diagram, and keeping it right when the options of its tag change.
 * No compiling here: `modeler/vpl/compiler/stateMachines.ts` turns it into nodes.
 */

/** The groups around `groupId`, itself included, OUTERMOST FIRST. */
export function groupPath(d: StateDiagram, groupId: string | undefined): DiagramGroup[] {
  const path: DiagramGroup[] = [];
  for (let id = groupId; id;) {
    const g = d.groups.find(x => x.id === id);
    if (!g || path.includes(g)) break;
    path.unshift(g);
    id = g.parentId;
  }
  return path;
}

/** The options (positions) inside a state or group; undefined when there is no such element. */
export function optionsIn(d: StateDiagram, elementId: string): number[] | undefined {
  const at = d.states.findIndex(s => s.id === elementId);
  if (at >= 0) return [at];
  if (!d.groups.some(g => g.id === elementId)) return undefined;
  return d.states.flatMap((s, i) => (groupPath(d, s.groupId).some(g => g.id === elementId) ? [i] : []));
}

/** Where an arrow to `elementId` arrives: the state, or the initial state of the group. */
export function arrivalOption(d: StateDiagram, elementId: string): number | undefined {
  const inside = optionsIn(d, elementId);
  const initial = d.groups.find(g => g.id === elementId)?.initialStateId;
  return inside?.find(i => d.states[i]!.id === initial) ?? inside?.[0];
}

/** The name the user gave a state or group. */
export function elementName(attr: Attribute, elementId: string): string {
  const d = attr.diagram;
  const at = d?.states.findIndex(s => s.id === elementId) ?? -1;
  return (at >= 0 ? attr.tagOptions?.[at] : d?.groups.find(g => g.id === elementId)?.name) ?? '(deleted)';
}

/** The states and groups as an indented list: what is in a group follows it. */
export function outline(d: StateDiagram): Array<{ id: string; depth: number; group: boolean }> {
  const lines: Array<{ id: string; depth: number; group: boolean }> = [];
  const visit = (groupId: string | undefined, depth: number): void => {
    for (const s of d.states) if (s.groupId === groupId) lines.push({ id: s.id, depth, group: false });
    for (const g of d.groups) {
      // The length also ends a ring of groups in a damaged file.
      if (g.parentId !== groupId || groupPath(d, g.id).length !== depth + 1) continue;
      lines.push({ id: g.id, depth, group: true });
      visit(g.id, depth + 1);
    }
  };
  visit(undefined, 0);
  return lines;
}

/** An arrow has no name of its own: say where it goes. */
export function arrowName(attr: Attribute, arrow: DiagramArrow): string {
  return `"${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ') || '(nowhere)'}"`;
}

export function ownedDef(
  model: Pick<CAModel, 'macroDefs'>, attributeId: string, role: MacroOwner['role'], elementId: string,
): MacroDef | undefined {
  return model.macroDefs?.find(m => m.owner?.attributeId === attributeId && m.owner.role === role && m.owner.elementId === elementId);
}

/** What an owned graph is called wherever the user sees it: "Red cell: while here". */
export function ownedGraphName(attr: Attribute, owner: MacroOwner): string {
  const arrows = attr.diagram?.arrows ?? [];
  const { role, elementId } = owner;
  if (role === 'check' || role === 'action') {
    const arrow = arrows.find(a => (role === 'check' ? a.id === elementId : a.exits.some(x => x.id === elementId)));
    if (!arrow) return '(deleted)';
    const to = role === 'check' ? arrow.exits : arrow.exits.filter(x => x.id === elementId);
    return `${elementName(attr, arrow.from)} → ${to.map(x => elementName(attr, x.to)).join(' / ')}: ${role}`;
  }
  return `${elementName(attr, elementId)}: ${HOOK_NAMES[role]}`;
}

export const HOOKS = ['enter', 'while', 'leave', 'divided'] as const;
export const HOOK_NAMES: Readonly<Record<typeof HOOKS[number], string>> = {
  enter: 'enter', while: 'while here', leave: 'leave', divided: 'when divided',
};

// ---------------------------------------------------------------------------
// Following an edit of the tag's options, and what is deleted from a diagram
// ---------------------------------------------------------------------------

export const newId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** One state per option, in option order: a rename changes nothing, a reorder moves
 *  the states along, an added option gets a state, a deleted one takes its state and
 *  the arrows that touch it away. Never re-aims an arrow. */
function followStates(d: StateDiagram, edit: TagOptionsEdit): StateDiagram {
  const states: DiagramState[] = [];
  edit.fromOld.forEach(oi => states.push(d.states[oi]
    ?? { id: newId('state'), ...freeSpot({ states: [...d.states, ...states], groups: d.groups, comments: d.comments }, { x: 40, y: 40 }) }));
  if (states.length === d.states.length && states.every((s, i) => s === d.states[i])) return d;
  return withoutLost({ ...d, states });
}

/** The arrows, exits and starts that name a state or group which is not there any more go. */
export function withoutLost(d: StateDiagram): StateDiagram {
  const kept = new Set([...d.states, ...d.groups].map(x => x.id));
  return {
    ...d,
    groups: d.groups.map(g => (g.initialStateId && !kept.has(g.initialStateId) ? { ...g, initialStateId: undefined } : g)),
    arrows: d.arrows.filter(a => kept.has(a.from)).flatMap(a => {
      const exits = a.exits.filter(x => kept.has(x.to));
      return exits.length === a.exits.length ? [a] : exits.length > 0 ? [{ ...a, exits }] : [];
    }),
  };
}

/** Rewrite the inputs of every formula of a diagram. */
function mapInputs(d: StateDiagram, input: (x: DiagramInput) => DiagramInput): StateDiagram {
  let changed = false;
  const arrows = d.arrows.map(a => {
    if (a.check.kind !== 'formula') return a;
    const { check } = a;
    const inputs = check.inputs.map(input);
    if (inputs.every((x, i) => x === check.inputs[i])) return a;
    changed = true;
    return { ...a, check: { ...check, inputs } };
  });
  return changed ? { ...d, arrows } : d;
}

/** A formula compares with POSITIONS of any tag's options. */
const followTests = (d: StateDiagram, attrId: string, edit: TagOptionsEdit): StateDiagram => mapInputs(d, x => {
  if (!('test' in x) || !x.test || x.attributeId !== attrId) return x;
  const value = remapTagIndex(edit, x.test.value);
  return value === x.test.value ? x : { ...x, test: { ...x.test, value } };
});

/** What a deleted attribute, neighborhood or indicator leaves in the formulas: an input that
 *  names nothing, which the diagram reports until the user picks something else. */
export function forgetInInputs(model: CAModel, field: 'attributeId' | 'neighborhoodId' | 'indicatorId', id: string): CAModel {
  return mapDiagrams(model, (_a, d) => mapInputs(d, x =>
    ((x as Partial<Record<typeof field, string>>)[field] === id ? { ...x, [field]: '' } : x)));
}

/** The attribute got another type, so its values are written differently: what a formula
 *  compares it with has to be chosen again. */
export const forgetTestValues = (model: CAModel, attrId: string): CAModel => mapDiagrams(model, (_a, d) => mapInputs(d, x =>
  ('test' in x && x.test && x.attributeId === attrId ? { ...x, test: { ...x.test, value: '' } } : x)));

export const idsOf = (d: StateDiagram | undefined): string[] =>
  (d ? [...d.states, ...d.groups, ...d.arrows, ...d.arrows.flatMap(a => a.exits), ...(d.comments ?? [])].map(x => x.id) : []);

const mapDiagrams = (model: CAModel, change: (a: Attribute, d: StateDiagram) => StateDiagram): CAModel => {
  const attribute = (a: Attribute): Attribute => {
    const diagram = a.diagram && change(a, a.diagram);
    return diagram === a.diagram ? a : { ...a, diagram };
  };
  return {
    ...model,
    attributes: model.attributes.map(attribute),
    ...(model.agentAttributes ? { agentAttributes: model.agentAttributes.map(attribute) } : {}),
  };
};

/**
 * `gone`: ids that left the diagram of `attrId` (states, groups, arrows, exits). Their
 * graphs go too, and whatever names one of them from outside names nothing from now on.
 */
export function forgetElements(model: CAModel, attrId: string, gone: ReadonlySet<string>): CAModel {
  if (gone.size === 0) return model;
  const m = mapDiagrams(model, (_a, d) => mapInputs(d, x =>
    (x.kind === 'state' && x.attributeId === attrId && gone.has(x.stateId) ? { ...x, stateId: '' } : x)));
  const owned = (a: Attribute): Attribute => (a.parentAttributeId === attrId && a.parentGroups?.some(g => gone.has(g))
    ? { ...a, parentGroups: a.parentGroups.filter(g => !gone.has(g)) } : a);
  m.attributes = m.attributes.map(owned);
  if (m.agentAttributes) m.agentAttributes = m.agentAttributes.map(owned);

  // An Is In State that named a deleted state names none: it warns until the user picks one.
  const nodes = <T extends GraphNode[] | undefined>(list: T): T => {
    const lost = (n: GraphNode): boolean =>
      n.data.nodeType === 'isInState' && n.data.config.attributeId === attrId && gone.has(String(n.data.config.stateId));
    return (list?.some(lost)
      ? list.map(n => (lost(n) ? { ...n, data: { ...n.data, config: { ...n.data.config, stateId: '' } } } : n)) : list) as T;
  };
  m.graphNodes = nodes(m.graphNodes);
  m.agentGraphNodes = nodes(m.agentGraphNodes);

  // The graphs of what is gone, and the outputs of a check that led there.
  m.macroDefs = (model.macroDefs ?? []).map(def => {
    const kept = nodes(def.nodes);
    return kept === def.nodes ? def : { ...def, nodes: kept };
  }).flatMap(def => {
    if (def.owner?.attributeId !== attrId) return [def];
    if (gone.has(def.owner.elementId)) return [];
    const exits = def.exposedOutputs.filter(p => gone.has(p.portId)).map(p => p.portId);
    if (exits.length === 0) return [def];
    const ends = new Set(def.nodes.filter(n => n.data.nodeType === 'macroOutput').map(n => n.id));
    return [{
      ...def,
      exposedOutputs: def.exposedOutputs.filter(p => !exits.includes(p.portId)),
      edges: def.edges.filter(e => !(ends.has(e.target) && exits.some(x => e.targetHandle.endsWith(`_${x}`)))),
    }];
  });
  return m;
}

/** Take the diagram off its tag. The tag and its options stay, and so does what belongs to
 *  them: an attribute of a group belongs to the states of that group from now on. */
export function removeDiagram(model: CAModel, attrId: string): CAModel {
  const d = [...model.attributes, ...(model.agentAttributes ?? [])].find(a => a.id === attrId)?.diagram;
  if (!d) return model;
  const attribute = (a: Attribute): Attribute => {
    if (a.id === attrId) return { ...a, diagram: undefined };
    if (a.parentAttributeId !== attrId || !a.parentGroups) return a;
    const states = a.parentGroups.flatMap(g => optionsIn(d, g) ?? []).map(String);
    return { ...a, parentGroups: undefined, parentValues: [...new Set([...(a.parentValues ?? []), ...states])] };
  };
  return forgetElements({
    ...model,
    attributes: model.attributes.map(attribute),
    ...(model.agentAttributes ? { agentAttributes: model.agentAttributes.map(attribute) } : {}),
  }, attrId, new Set(idsOf(d)));
}

/**
 * Carry an edit of the options of tag `attrId` to every state diagram and to the graphs
 * that belong to it. `was` is the attribute before the edit: a diagram the same edit sets
 * itself is left alone. Called by `applyTagOptionsEdit` only.
 */
export function followTagOptionsInDiagrams(
  model: CAModel, attrId: string, was: Attribute | undefined, edit: TagOptionsEdit,
): CAModel {
  const all = [...model.attributes, ...(model.agentAttributes ?? [])];
  if (!all.some(a => a.diagram)) return model;
  const own = all.find(a => a.id === attrId)?.diagram;
  const next = own && own === was?.diagram ? followStates(own, edit) : own;
  const left = new Set(idsOf(next));
  const gone = new Set(idsOf(was?.diagram).filter(id => !left.has(id)));
  return forgetElements(mapDiagrams(model, (a, d) => followTests(a.id === attrId ? next! : d, attrId, edit)), attrId, gone);
}
