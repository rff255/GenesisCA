import type {
  Attribute, CAModel, DiagramArrow, DiagramGroup, DiagramInput, GraphNode, MacroDef, MacroOwner, StateDiagram,
} from './types';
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

/** An arrow has no name of its own: say where it goes. */
export function arrowName(attr: Attribute, arrow: DiagramArrow): string {
  return `"${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ') || '(nowhere)'}"`;
}

export function ownedDef(
  model: Pick<CAModel, 'macroDefs'>, attributeId: string, role: MacroOwner['role'], elementId: string,
): MacroDef | undefined {
  return model.macroDefs?.find(m => m.owner?.attributeId === attributeId && m.owner.role === role && m.owner.elementId === elementId);
}

// ---------------------------------------------------------------------------
// Following an edit of the tag's options
// ---------------------------------------------------------------------------

const newStateId = (): string => `state_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** One state per option, in option order: a rename changes nothing, a reorder moves
 *  the states along, an added option gets a state, a deleted one takes its state and
 *  the arrows that touch it away. Never re-aims an arrow. */
function followStates(d: StateDiagram, edit: TagOptionsEdit): StateDiagram {
  const states = edit.fromOld.map((oi, ni) => d.states[oi] ?? { id: newStateId(), x: 40 + 180 * (ni % 6), y: 40 + 120 * Math.floor(ni / 6) });
  if (states.length === d.states.length && states.every((s, i) => s === d.states[i])) return d;
  const kept = new Set([...states, ...d.groups].map(x => x.id));
  return {
    ...d,
    states,
    groups: d.groups.map(g => (g.initialStateId && !kept.has(g.initialStateId) ? { ...g, initialStateId: undefined } : g)),
    arrows: d.arrows.filter(a => kept.has(a.from)).flatMap(a => {
      const exits = a.exits.filter(x => kept.has(x.to));
      return exits.length === a.exits.length ? [a] : exits.length > 0 ? [{ ...a, exits }] : [];
    }),
  };
}

/** The formulas of a diagram store positions of ANY tag's options, and may name a
 *  state of any diagram. */
function followInputs(d: StateDiagram, attrId: string, edit: TagOptionsEdit, gone: ReadonlySet<string>): StateDiagram {
  const input = (x: DiagramInput): DiagramInput => {
    if (x.kind === 'state') return x.attributeId === attrId && gone.has(x.stateId) ? { ...x, stateId: '' } : x;
    if (!('test' in x) || !x.test || x.attributeId !== attrId) return x;
    const value = remapTagIndex(edit, x.test.value);
    return value === x.test.value ? x : { ...x, test: { ...x.test, value } };
  };
  let changed = false;
  const arrows = d.arrows.map(a => {
    if (a.check.kind !== 'formula') return a;
    const inputs = a.check.inputs.map(input);
    if (inputs.every((x, i) => x === (a.check as { inputs: DiagramInput[] }).inputs[i])) return a;
    changed = true;
    return { ...a, check: { ...a.check, inputs } };
  });
  return changed ? { ...d, arrows } : d;
}

/**
 * Carry an edit of the options of tag `attrId` to every state diagram and to the graphs
 * that belong to it. `was` is the attribute before the edit: a diagram the same edit sets
 * itself is left alone. Called by `applyTagOptionsEdit` only.
 */
export function followTagOptionsInDiagrams(
  model: CAModel, attrId: string, was: Attribute | undefined, edit: TagOptionsEdit,
): CAModel {
  const lists = [model.attributes, model.agentAttributes ?? []];
  if (!lists.some(l => l.some(a => a.diagram))) return model;
  const own = lists.flat().find(a => a.id === attrId)?.diagram;
  const next = own && own === was?.diagram ? followStates(own, edit) : own;
  const idsOf = (d: StateDiagram | undefined): string[] =>
    (d ? [...d.states, ...d.arrows, ...d.arrows.flatMap(a => a.exits)].map(x => x.id) : []);
  const left = new Set(idsOf(next));
  const gone = new Set(idsOf(was?.diagram).filter(id => !left.has(id)));

  const attribute = (a: Attribute): Attribute => {
    if (!a.diagram) return a;
    const diagram = followInputs(a.id === attrId ? next! : a.diagram, attrId, edit, gone);
    return diagram === a.diagram ? a : { ...a, diagram };
  };
  const m: CAModel = {
    ...model,
    attributes: model.attributes.map(attribute),
    ...(model.agentAttributes ? { agentAttributes: model.agentAttributes.map(attribute) } : {}),
  };
  if (gone.size === 0) return m;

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
