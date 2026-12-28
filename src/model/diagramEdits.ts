import type {
  ArrowCheck, Attribute, CAModel, DiagramArrow, DiagramComment, GraphEdge, GraphNode, MacroDef, MacroOwner, StateDiagram,
} from './types';
import { planTagOptionsEdit } from './tagOptions';
import { applyTagOptionsEdit } from './tagOptionCascade';
import { arrivalOption, elementName, forgetElements, idsOf, newId, optionsIn, ownedDef, withoutLost } from './stateMachine';
import { COMMENT_MIN, COMMENT_SIZE, commentsIn, fitGroups, freeSpot, GROUP_MIN, insideOf } from './diagramGeometry';
import { removeWithOwned, withoutOwner } from './attributeCascade';

/**
 * EVERY EDIT OF A STATE DIAGRAM, as a pure function from model to model. The editor hands
 * them to the reducer (`editModel`), which makes each one step of undo; to do two things in
 * one step, call one on the result of the other. An edit that changes nothing, or names
 * something that is not there, returns the model it was given.
 *
 * What must hold after any edit (`scripts/verify-diagram-edits.mjs` checks it): one state
 * per option of the tag, in its order; nothing names a state, group, arrow or exit that is
 * gone; a graph belongs to something that is there, and a check has one output per exit.
 */

/** A tag of the cells or of the agents, or any attribute that has a diagram. */
export function attributeOf(model: CAModel, attrId: string): Attribute | undefined {
  return model.attributes.find(a => a.id === attrId) ?? model.agentAttributes?.find(a => a.id === attrId);
}
/** The list `attrId` is in: attributes can only belong to one of the same list. */
export function siblingsOf(model: CAModel, attrId: string): Attribute[] {
  const subject = subjectOf(model, attrId);
  return subject === 'agent' ? model.agentAttributes! : model.attributes.filter(a => !!a.isModelAttribute === (subject === 'model'));
}
export const isAgentAttribute = (model: CAModel, attrId: string): boolean => !!model.agentAttributes?.some(a => a.id === attrId);

/** What has the attribute, and so what its diagram runs for: every cell, every agent, or
 *  the model as a whole. */
export type Subject = 'cell' | 'agent' | 'model';
export const subjectOf = (model: CAModel, attrId: string): Subject =>
  (isAgentAttribute(model, attrId) ? 'agent' : model.attributes.some(a => a.id === attrId && a.isModelAttribute) ? 'model' : 'cell');

/** The rules the graphs of a diagram are drawn with. Either can run a diagram of the model:
 *  the ones that do, or else the ones the model has. */
export function rulesOf(model: CAModel, attrId: string): 'cells' | 'agents' {
  const subject = subjectOf(model, attrId);
  if (subject !== 'model') return subject === 'agent' ? 'agents' : 'cells';
  const run = (nodes: readonly GraphNode[] | undefined): boolean =>
    !!nodes?.some(n => n.data.nodeType === 'runStateMachine' && n.data.config.attributeId === attrId);
  if (run(model.graphNodes)) return 'cells';
  return run(model.agentGraphNodes) || (model.topologyMode?.gridCells === false && !!model.topologyMode.agents) ? 'agents' : 'cells';
}

function mapAttributes(model: CAModel, fn: (a: Attribute) => Attribute): CAModel {
  const list = (l: Attribute[]): Attribute[] => {
    const out = l.map(fn);
    return out.some((a, i) => a !== l[i]) ? out : l;
  };
  const attributes = list(model.attributes), agentAttributes = model.agentAttributes && list(model.agentAttributes);
  return attributes === model.attributes && agentAttributes === model.agentAttributes ? model
    : { ...model, attributes, ...(agentAttributes ? { agentAttributes } : {}) };
}
const withAttribute = (model: CAModel, id: string, fn: (a: Attribute) => Attribute): CAModel =>
  mapAttributes(model, a => (a.id === id ? fn(a) : a));

/** Change the diagram and forget, everywhere, what left it. */
function edit(model: CAModel, attrId: string, fn: (d: StateDiagram, a: Attribute) => StateDiagram): CAModel {
  const attr = attributeOf(model, attrId), d = attr?.diagram;
  if (!d) return model;
  const next = fn(d, attr);
  if (next === d) return model;
  const left = new Set(idsOf(next));
  return forgetElements(withAttribute(model, attrId, a => ({ ...a, diagram: next })), attrId, new Set(idsOf(d).filter(id => !left.has(id))));
}

function setOptions(model: CAModel, attrId: string, requested: string[]): CAModel {
  const old = attributeOf(model, attrId)?.tagOptions ?? [];
  const plan = planTagOptionsEdit(old, requested);
  return applyTagOptionsEdit(model, withAttribute(model, attrId, a => ({ ...a, tagOptions: plan.options })), attrId, old, plan);
}

// ---------------------------------------------------------------------------
// The diagram itself
// ---------------------------------------------------------------------------

/** One state per option, in a row. */
export function addDiagram(model: CAModel, attrId: string): CAModel {
  return withAttribute(model, attrId, a => (a.type !== 'tag' || a.diagram ? a : {
    ...a,
    diagram: { states: (a.tagOptions ?? []).map((_, i) => ({ id: newId('state'), x: 40 + 220 * (i % 6), y: 40 + 130 * Math.floor(i / 6) })), groups: [], arrows: [] },
  }));
}

// ---------------------------------------------------------------------------
// States and groups
// ---------------------------------------------------------------------------

/** Why an element cannot be called that; undefined when it can. */
export function nameProblem(attr: Attribute, elementId: string | undefined, name: string): string | undefined {
  const text = name.trim();
  if (!text) return 'It needs a name.';
  const d = attr.diagram;
  const taken = [
    ...(attr.tagOptions ?? []).filter((_, i) => d?.states[i]?.id !== elementId),
    ...(d?.groups ?? []).filter(g => g.id !== elementId).map(g => g.name),
  ];
  return taken.includes(text) ? `There is already a "${text}".` : undefined;
}

function freeName(attr: Attribute, base: string): string {
  for (let n = 1; ; n++) if (!nameProblem(attr, undefined, `${base} ${n}`)) return `${base} ${n}`;
}

export function addState(
  model: CAModel, attrId: string, at: { x: number; y: number }, groupId?: string, id = newId('state'),
): CAModel {
  const attr = attributeOf(model, attrId);
  if (!attr?.diagram) return model;
  const added = setOptions(model, attrId, [...(attr.tagOptions ?? []), freeName(attr, 'State')]);
  return edit(added, attrId, d => fitGroups({
    ...d, states: d.states.map((s, i) => (i === d.states.length - 1 ? { id, ...at, ...(groupId ? { groupId } : {}) } : s)),
  }));
}

export function addGroup(
  model: CAModel, attrId: string, at: { x: number; y: number }, parentId?: string, id = newId('group'),
): CAModel {
  return edit(model, attrId, (d, a) => fitGroups({
    ...d, groups: [...d.groups, { id, name: freeName(a, 'Group'), ...(parentId ? { parentId } : {}), ...at, ...GROUP_MIN }],
  }));
}

/** Refuses a name that is taken or empty. */
export function renameElement(model: CAModel, attrId: string, elementId: string, name: string): CAModel {
  const attr = attributeOf(model, attrId);
  if (!attr?.diagram || nameProblem(attr, elementId, name) || elementName(attr, elementId) === name.trim()) return model;
  const at = attr.diagram.states.findIndex(s => s.id === elementId);
  if (at >= 0) return setOptions(model, attrId, (attr.tagOptions ?? []).map((o, i) => (i === at ? name.trim() : o)));
  return edit(model, attrId, d => ({ ...d, groups: d.groups.map(g => (g.id === elementId ? { ...g, name: name.trim() } : g)) }));
}

/** New positions; a group takes all that is inside it along, comments too. */
export function moved(d: StateDiagram, at: Readonly<Record<string, { x: number; y: number }>>): StateDiagram {
  const shift = new Map<string, { dx: number; dy: number }>();
  for (const g of d.groups) {
    const to = at[g.id];
    if (to) for (const id of [...insideOf(d, g.id), ...commentsIn(d, g.id)]) shift.set(id, { dx: to.x - g.x, dy: to.y - g.y });
  }
  const place = <T extends { id: string; x: number; y: number }>(e: T): T => {
    const by = shift.get(e.id), to = at[e.id] ?? (by && { x: e.x + by.dx, y: e.y + by.dy });
    return !to || (to.x === e.x && to.y === e.y) ? e : { ...e, x: to.x, y: to.y };
  };
  const states = d.states.map(place), groups = d.groups.map(place), comments = d.comments?.map(place);
  return states.some((s, i) => s !== d.states[i]) || groups.some((g, i) => g !== d.groups[i]) || comments?.some((c, i) => c !== d.comments![i])
    ? { ...d, states, groups, ...(comments ? { comments } : {}) } : d;
}

/** A start that is no longer in its group is none. */
const checkStarts = (d: StateDiagram): StateDiagram => ({
  ...d,
  groups: d.groups.map(g => (g.initialStateId && !insideOf(d, g.id).has(g.initialStateId) ? { ...g, initialStateId: undefined } : g)),
});

/** Put elements into a group (`undefined`: on the canvas). A group cannot go inside itself. */
function regrouped(d: StateDiagram, into: Readonly<Record<string, string | undefined>>): StateDiagram {
  let out = d;
  for (const [id, target] of Object.entries(into)) {
    if (target === id || (target && insideOf(out, id).has(target))) continue;
    out = {
      ...out,
      states: out.states.map(s => (s.id === id && s.groupId !== target ? { ...s, groupId: target } : s)),
      groups: out.groups.map(g => (g.id === id && g.parentId !== target ? { ...g, parentId: target } : g)),
    };
  }
  const same = out.states.every((s, i) => s === d.states[i]) && out.groups.every((g, i) => g === d.groups[i]);
  return same ? d : checkStarts(out);
}

/** The end of a drag: where everything is now, and which group it was dropped into. */
export function moveElements(
  model: CAModel, attrId: string, at: Readonly<Record<string, { x: number; y: number }>>, into: Readonly<Record<string, string | undefined>> = {},
): CAModel {
  return edit(model, attrId, d => fitGroups(regrouped(moved(d, at), into)));
}

export function resizeGroup(model: CAModel, attrId: string, groupId: string, size: { w: number; h: number }): CAModel {
  return edit(model, attrId, d => fitGroups({
    ...d, groups: d.groups.map(g => (g.id === groupId ? { ...g, w: Math.max(size.w, GROUP_MIN.w), h: Math.max(size.h, GROUP_MIN.h) } : g)),
  }));
}

/** Out of its group, into the one around it, beside the group it left. */
export function moveOutOfGroup(model: CAModel, attrId: string, elementId: string): CAModel {
  return edit(model, attrId, d => {
    const group = d.groups.find(g => g.id === (d.states.find(s => s.id === elementId)?.groupId ?? d.groups.find(x => x.id === elementId)?.parentId));
    if (!group) return d;
    const out = regrouped(d, { [elementId]: group.parentId });
    const self = out.groups.find(g => g.id === elementId);
    const others = { states: out.states.filter(s => s.id !== elementId), groups: out.groups.filter(g => g.id !== elementId && !insideOf(out, elementId).has(g.id)), comments: out.comments?.filter(c => !commentsIn(out, elementId).includes(c.id)) };
    return fitGroups(moved(out, { [elementId]: freeSpot(others, { x: group.x + group.w + 40, y: group.y }, self, group.parentId) }));
  });
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export function addComment(model: CAModel, attrId: string, at: { x: number; y: number }, id = newId('comment')): CAModel {
  return edit(model, attrId, d => ({ ...d, comments: [...(d.comments ?? []), { id, text: 'Comment', ...at, ...COMMENT_SIZE }] }));
}

/** `color`: '#rrggbb', or none. Only the states among `ids` have one. */
export function colorStates(model: CAModel, attrId: string, ids: readonly string[], color: string | undefined): CAModel {
  return edit(model, attrId, d => {
    if (!d.states.some(s => ids.includes(s.id) && s.color !== color)) return d;
    return { ...d, states: d.states.map(({ color: old, ...s }) => { const c = ids.includes(s.id) ? color : old; return c ? { ...s, color: c } : s; }) };
  });
}

/** Draw the states in the colours of a view, or in their own, which they keep meanwhile. */
export function colorAsView(model: CAModel, attrId: string, mappingId: string | undefined): CAModel {
  return edit(model, attrId, d => {
    if (d.colorsOf === mappingId) return d;
    const next = { ...d };
    if (mappingId) next.colorsOf = mappingId; else delete next.colorsOf;
    return next;
  });
}

export function changeComment(model: CAModel, attrId: string, id: string, changes: Partial<Omit<DiagramComment, 'id'>>): CAModel {
  return edit(model, attrId, d => {
    const old = d.comments?.find(c => c.id === id);
    if (!old) return d;
    const next = { ...old, ...changes };
    next.w = Math.max(next.w, COMMENT_MIN.w);
    next.h = Math.max(next.h, COMMENT_MIN.h);
    const keys = Object.keys(next) as Array<keyof DiagramComment>;
    return keys.every(k => next[k] === old[k]) ? d : { ...d, comments: d.comments!.map(c => (c === old ? next : c)) };
  });
}

/** New cells or agents start in this state: it is the tag's default value. */
export function startIn(model: CAModel, attrId: string, stateId: string): CAModel {
  return withAttribute(model, attrId, a => {
    const at = a.diagram?.states.findIndex(s => s.id === stateId) ?? -1;
    return at < 0 || a.defaultValue === String(at) ? a : { ...a, defaultValue: String(at) };
  });
}
/** An arrow to the group arrives in this state. */
export function startOfGroup(model: CAModel, attrId: string, groupId: string, stateId: string | undefined): CAModel {
  return edit(model, attrId, d => checkStarts({ ...d, groups: d.groups.map(g => (g.id === groupId ? { ...g, initialStateId: stateId } : g)) }));
}

// ---------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------

const mapArrow = (d: StateDiagram, arrowId: string, fn: (a: DiagramArrow) => DiagramArrow): StateDiagram =>
  ({ ...d, arrows: d.arrows.map(a => (a.id === arrowId ? fn(a) : a)) });
const isPlace = (d: StateDiagram, id: string): boolean => d.states.some(s => s.id === id) || d.groups.some(g => g.id === id);
export const arrowOf = (d: StateDiagram, arrowOrExitId: string): DiagramArrow | undefined =>
  d.arrows.find(a => a.id === arrowOrExitId || a.exits.some(x => x.id === arrowOrExitId));

/** A new arrow asks nothing yet: an empty formula is an error, so it can never fire. */
export function addArrow(model: CAModel, attrId: string, from: string, to: string, id = newId('arrow'), exitId = newId('exit')): CAModel {
  return edit(model, attrId, d => (isPlace(d, from) && isPlace(d, to)
    ? { ...d, arrows: [...d.arrows, { id, from, check: { kind: 'formula', expression: '', inputs: [] }, exits: [{ id: exitId, to }] }] } : d));
}

/** `end`: the arrow's id for where it starts, or an exit's id for where that leads. */
export function moveArrowEnd(model: CAModel, attrId: string, end: string, to: string): CAModel {
  return edit(model, attrId, d => {
    const arrow = arrowOf(d, end);
    if (!arrow || !isPlace(d, to)) return d;
    if (end === arrow.id) return arrow.from === to ? d : mapArrow(d, arrow.id, a => ({ ...a, from: to }));
    if (arrow.exits.some(x => x.id === end && x.to === to)) return d;
    return mapArrow(d, arrow.id, a => ({ ...a, exits: a.exits.map(x => (x.id === end ? { ...x, to } : x)) }));
  });
}

/** Test it before `beforeId`, or last. Only the order among arrows of the same place counts. */
export function reorderArrow(model: CAModel, attrId: string, arrowId: string, beforeId: string | undefined): CAModel {
  return edit(model, attrId, d => {
    const arrow = d.arrows.find(a => a.id === arrowId);
    if (!arrow || beforeId === arrowId) return d;
    const rest = d.arrows.filter(a => a !== arrow);
    const at = beforeId ? rest.findIndex(a => a.id === beforeId) : rest.length;
    if (at < 0) return d;
    const arrows = [...rest.slice(0, at), arrow, ...rest.slice(at)];
    return arrows.every((a, i) => a === d.arrows[i]) ? d : { ...d, arrows };
  });
}

/** Also replaces a check made as a graph, which is then gone. Several exits need a graph. */
export function setCheck(model: CAModel, attrId: string, arrowId: string, check: Exclude<ArrowCheck, { kind: 'graph' }>): CAModel {
  const arrow = attributeOf(model, attrId)?.diagram?.arrows.find(a => a.id === arrowId);
  if (!arrow || arrow.exits.length > 1) return model;
  const m = edit(model, attrId, d => mapArrow(d, arrowId, a => ({ ...a, check })));
  return arrow.check.kind !== 'graph' ? m
    : { ...m, macroDefs: m.macroDefs.filter(x => x !== ownedDef(m, attrId, 'check', arrowId)) };
}

/** The nodes of a check, whose answers arrive at the end node, one input per exit. */
export function openAsGraph(
  model: CAModel, attrId: string, arrowId: string, body: { nodes: GraphNode[]; edges: GraphEdge[]; answer?: { node: string; port: string } }, id = newId('graph'),
): CAModel {
  const arrow = attributeOf(model, attrId)?.diagram?.arrows.find(a => a.id === arrowId);
  if (!arrow || arrow.check.kind === 'graph') return model;
  const def = emptyGraph({ attributeId: attrId, elementId: arrowId, role: 'check' }, id, arrow.exits.map(x => x.id));
  const end = def.nodes.find(n => n.data.nodeType === 'macroOutput')!;
  const right = Math.max(0, ...body.nodes.map(n => n.position.x + 260));
  def.nodes = [...def.nodes.map(n => (n === end ? { ...n, position: { x: right, y: n.position.y } } : n)), ...body.nodes];
  def.edges = [...body.edges, ...(body.answer ? [{
    id: `${id}_answer`, source: body.answer.node, sourceHandle: `output_value_${body.answer.port}`,
    target: end.id, targetHandle: `input_value_${arrow.exits[0]!.id}`,
  }] : [])];
  const m = edit(model, attrId, d => mapArrow(d, arrowId, a => ({ ...a, check: { kind: 'graph' } })));
  return { ...m, macroDefs: [...m.macroDefs, def] };
}

/** Only a check made as a graph can choose between several. */
export function addExit(model: CAModel, attrId: string, arrowId: string, to: string, id = newId('exit')): CAModel {
  const m = edit(model, attrId, d => {
    const arrow = d.arrows.find(a => a.id === arrowId);
    return arrow?.check.kind === 'graph' && isPlace(d, to) ? mapArrow(d, arrowId, a => ({ ...a, exits: [...a.exits, { id, to }] })) : d;
  });
  return m === model ? m : {
    ...m,
    macroDefs: m.macroDefs.map(def => (def.owner?.attributeId === attrId && def.owner.role === 'check' && def.owner.elementId === arrowId
      ? { ...def, exposedOutputs: [...def.exposedOutputs, exitPort(id, endOf(def))] } : def)),
  };
}

// ---------------------------------------------------------------------------
// The graphs that belong to a diagram
// ---------------------------------------------------------------------------

export const exitPort = (exitId: string, end: string): MacroDef['exposedOutputs'][number] =>
  ({ portId: exitId, label: exitId, dataType: 'bool', category: 'value', internalNodeId: end, internalPortId: exitId });
const endOf = (def: MacroDef): string => def.nodes.find(n => n.data.nodeType === 'macroOutput')?.id ?? '';

/** A graph with only its start, and for a check its end. Its ports are never edited by
 *  hand: they follow from the role, and from the exits of the arrow. */
export function emptyGraph(owner: MacroOwner, id = newId('graph'), exits: readonly string[] = []): MacroDef {
  const start = `${id}_start`, end = `${id}_end`;
  const node = (nodeId: string, nodeType: string, x: number): GraphNode =>
    ({ id: nodeId, type: 'caNode', position: { x, y: 0 }, data: { nodeType, config: { macroDefId: id } } });
  return {
    id, name: owner.role, owner,
    nodes: [node(start, 'macroInput', 0), ...(owner.role === 'check' ? [node(end, 'macroOutput', 520)] : [])],
    edges: [],
    exposedInputs: [
      { portId: 'do', label: 'DO', dataType: 'any', category: 'flow', internalNodeId: start, internalPortId: 'do' },
      ...(owner.role === 'divided' ? [{ portId: 'daughterIndex', label: 'Daughter', dataType: 'integer' as const, category: 'value' as const, internalNodeId: start, internalPortId: 'daughterIndex' }] : []),
    ],
    exposedOutputs: exits.map(x => exitPort(x, end)),
  };
}

/** Make sure the graph is there, to open it. */
export function addGraph(model: CAModel, owner: MacroOwner, id?: string): CAModel {
  const d = attributeOf(model, owner.attributeId)?.diagram;
  if (!d || !idsOf(d).includes(owner.elementId) || ownedDef(model, owner.attributeId, owner.role, owner.elementId)) return model;
  const exits = owner.role === 'check' ? d.arrows.find(a => a.id === owner.elementId)!.exits.map(x => x.id) : [];
  return { ...model, macroDefs: [...(model.macroDefs ?? []), emptyGraph(owner, id, exits)] };
}

/** The user put nothing in it. */
export const isUntouched = (def: MacroDef): boolean => def.edges.length === 0 && def.nodes.every(n => n.data.nodeType === 'macroInput');

/** An action the user opened and left empty is not kept. */
export function dropUntouched(model: CAModel, defId: string): CAModel {
  const def = model.macroDefs?.find(x => x.id === defId);
  return def?.owner && def.owner.role !== 'check' && isUntouched(def) ? { ...model, macroDefs: model.macroDefs.filter(x => x !== def) } : model;
}

/** Run the diagram: a Run State Machine beside the main event of the rules (or beside the
 *  Division Event; for the whole model, a periodic event of every generation), wired when
 *  nothing hangs on that event yet. */
export function addRunNode(model: CAModel, attrId: string, event: 'step' | 'divided', id = newId('n')): CAModel {
  const agents = rulesOf(model, attrId) === 'agents', whole = subjectOf(model, attrId) === 'model';
  const nodes = (agents ? model.agentGraphNodes : model.graphNodes) ?? [], edges = (agents ? model.agentGraphEdges : model.graphEdges) ?? [];
  const type = event === 'divided' ? 'divisionEvent' : whole ? (agents ? 'agentPeriodic' : 'gridPeriodic') : agents ? 'behaviourStep' : 'step';
  const node = (nodeId: string, nodeType: string, position: { x: number; y: number }, config = {}): GraphNode => ({ id: nodeId, type: 'caNode', position, data: { nodeType, config } });
  // One that is already there may run every tenth generation: the diagram gets its own.
  const found = nodes.find(n => n.data.nodeType === type && (!whole || Number(n.data.config.period ?? 1) === 1));
  const below = Math.max(0, ...nodes.map(n => n.position.y + 240));
  const root = found ?? node(`${id}_event`, type, { x: 0, y: nodes.length > 0 ? below : 0 }, whole ? { period: 1, phase: 0 } : {});
  const free = (p: { x: number; y: number }): boolean => !nodes.some(n => Math.abs(n.position.x - p.x) < 230 && Math.abs(n.position.y - p.y) < 130);
  const at = { x: root.position.x + 280, y: root.position.y };
  while (!free(at)) at.y += 40;
  const wired = edges.some(e => e.source === root.id && e.sourceHandle === 'output_flow_do');
  const next = [...nodes, ...(found ? [] : [root]), node(id, 'runStateMachine', at, { attributeId: attrId })];
  const wires = wired ? edges : [...edges, { id: `${id}_e`, source: root.id, sourceHandle: 'output_flow_do', target: id, targetHandle: 'input_flow_do' }];
  return agents ? { ...model, agentGraphNodes: next, agentGraphEdges: wires } : { ...model, graphNodes: next, graphEdges: wires };
}

// ---------------------------------------------------------------------------
// Deleting
// ---------------------------------------------------------------------------

/** The attributes that no state would have any more once these are gone. */
export function attributesOnlyOf(model: CAModel, attrId: string, ids: ReadonlySet<string>): Attribute[] {
  const attr = attributeOf(model, attrId), d = attr?.diagram;
  if (!d) return [];
  const kept = (a: Attribute): boolean => {
    const groups = a.parentGroups ?? [];
    if (groups.some(g => !ids.has(g))) return true;
    // A group that is deleted hands its attributes to what is directly in it.
    const inside = groups.flatMap(g => [...insideOf(d, g)]).filter(id => !ids.has(id));
    return inside.length > 0 || (a.parentValues ?? []).some(v => !ids.has(d.states[Number(v)]?.id ?? ''));
  };
  return siblingsOf(model, attrId).filter(a => a.parentAttributeId === attrId
    && (a.parentValues ?? []).length + (a.parentGroups ?? []).length > 0 && !kept(a));
}

/** `ids`: states, groups, arrows, exits, comments. The content of a deleted group moves one level out.
 *  `owned`: what to do with attributes that would belong to nothing. */
export function deleteElements(model: CAModel, attrId: string, ids: readonly string[], owned: 'delete' | 'keep' = 'delete'): CAModel {
  const start = attributeOf(model, attrId)?.diagram;
  if (!start) return model;
  const gone = new Set(ids);
  const orphans = attributesOnlyOf(model, attrId, gone).map(a => a.id);
  let m = model;
  for (const g of start.groups.filter(x => gone.has(x.id))) {
    const d = attributeOf(m, attrId)!.diagram!;
    const { parentId } = d.groups.find(x => x.id === g.id)!;
    const groups = d.groups.filter(x => x.parentId === g.id).map(x => x.id);
    const values = d.states.flatMap((s, i) => (s.groupId === g.id ? [String(i)] : []));
    m = mapAttributes(m, a => (a.parentAttributeId === attrId && a.parentGroups?.includes(g.id) ? {
      ...a,
      parentGroups: [...new Set([...a.parentGroups.filter(x => x !== g.id), ...groups])],
      parentValues: [...new Set([...(a.parentValues ?? []), ...values])],
    } : a));
    m = edit(m, attrId, now => withoutLost({
      ...now,
      states: now.states.map(s => (s.groupId === g.id ? { ...s, groupId: parentId } : s)),
      groups: now.groups.filter(x => x.id !== g.id).map(x => (x.parentId === g.id ? { ...x, parentId } : x)),
    }));
  }
  m = edit(m, attrId, d => {
    const arrows = d.arrows.filter(a => !gone.has(a.id)).flatMap(a => {
      const exits = a.exits.filter(x => !gone.has(x.id));
      return exits.length === a.exits.length ? [a] : exits.length > 0 ? [{ ...a, exits }] : [];
    });
    return arrows.length === d.arrows.length && arrows.every((a, i) => a === d.arrows[i]) ? d : { ...d, arrows };
  });
  m = edit(m, attrId, d => {
    if (!d.comments?.some(c => gone.has(c.id))) return d;
    const { comments, ...rest } = d, left = comments.filter(c => !gone.has(c.id));
    return left.length > 0 ? { ...rest, comments: left } : rest;
  });
  for (const id of orphans) m = owned === 'delete' ? removeWithOwned(m, id) : withAttribute(m, id, withoutOwner);
  const now = attributeOf(m, attrId)!;
  const options = (now.tagOptions ?? []).filter((_, i) => !gone.has(now.diagram!.states[i]!.id));
  return options.length === (now.tagOptions ?? []).length ? m : setOptions(m, attrId, options);
}

// ---------------------------------------------------------------------------
// Attributes that belong to states
// ---------------------------------------------------------------------------

/** Tags and true / false attributes this one can belong to, and those it cannot because
 *  they belong, at some distance, to it. */
export function possibleOwners(list: readonly Attribute[], attr: Attribute): { owners: Attribute[]; loops: Array<{ attribute: Attribute; via: Attribute }> } {
  const owners: Attribute[] = [], loops: Array<{ attribute: Attribute; via: Attribute }> = [];
  for (const a of list) {
    if (a.id === attr.id || (a.type !== 'tag' && a.type !== 'bool')) continue;
    const seen = new Set<Attribute>();
    let at: Attribute | undefined = a;
    while (at?.parentAttributeId && !seen.has(at) && at.parentAttributeId !== attr.id) {
      seen.add(at);
      const up: string = at.parentAttributeId;
      at = list.find(x => x.id === up);
    }
    if (at?.parentAttributeId === attr.id) loops.push({ attribute: a, via: at });
    else owners.push(a);
  }
  return { owners, loops };
}

/** Belong to another attribute, or (undefined) to none: every cell or agent has it. */
export function setOwner(model: CAModel, id: string, parentId: string | undefined): CAModel {
  return withAttribute(model, id, a => {
    if (a.parentAttributeId === parentId) return a;
    return parentId ? { ...a, parentAttributeId: parentId, parentValues: [], parentGroups: undefined } : withoutOwner(a);
  });
}

/** `element`: a value of the owner ("2", "true"), or the id of one of its groups. */
export function setBelongs(model: CAModel, id: string, element: string, on: boolean): CAModel {
  return withAttribute(model, id, a => {
    const d = a.parentAttributeId ? attributeOf(model, a.parentAttributeId)?.diagram : undefined;
    const inside = d?.groups.some(g => g.id === element) ? insideOf(d, element) : undefined;
    const values = a.parentValues ?? [], groups = a.parentGroups ?? [];
    if (!inside) return { ...a, parentValues: on ? [...new Set([...values, element])] : values.filter(v => v !== element) };
    // What is inside a chosen group is in it already.
    const covered = (v: string): boolean => on && inside.has(d!.states[Number(v)]?.id ?? '');
    return {
      ...a,
      parentValues: values.filter(v => !covered(v)),
      parentGroups: on ? [...groups.filter(g => g !== element && !inside.has(g)), element] : groups.filter(g => g !== element),
    };
  });
}

/** A new attribute that only this state or group has. */
export function addOwnedAttribute(model: CAModel, tagId: string, elementId: string, id = newId('attribute')): CAModel {
  const tag = attributeOf(model, tagId);
  const option = tag?.diagram?.states.findIndex(s => s.id === elementId) ?? -1;
  if (!tag?.diagram || (option < 0 && !tag.diagram.groups.some(g => g.id === elementId))) return model;
  const taken = new Set(siblingsOf(model, tagId).map(a => a.name));
  let name = 'new_attribute';
  for (let n = 2; taken.has(name); n++) name = `new_attribute_${n}`;
  const agents = isAgentAttribute(model, tagId);
  const attr: Attribute = {
    id, name, type: agents ? 'float' : 'bool', defaultValue: agents ? '0' : 'false', description: '', isModelAttribute: false,
    parentAttributeId: tagId, parentValues: option >= 0 ? [String(option)] : [], ...(option < 0 ? { parentGroups: [elementId] } : {}),
  };
  return agents ? { ...model, agentAttributes: [...model.agentAttributes!, attr] } : { ...model, attributes: [...model.attributes, attr] };
}

/** "Type: Red cell", or "Type: Stem, Skin"; undefined for one that every cell or agent has. */
export function ownerLabel(list: readonly Attribute[], a: Attribute): string | undefined {
  const parent = a.parentAttributeId ? list.find(x => x.id === a.parentAttributeId) : undefined;
  if (!parent) return undefined;
  const names = [
    ...(a.parentGroups ?? []).map(g => elementName(parent, g)),
    ...[...(a.parentValues ?? [])].sort((x, y) => Number(x) - Number(y)).map(v => (parent.type === 'bool' ? v : parent.tagOptions?.[Number(v)] ?? '?')),
  ];
  return names.length === 0 ? undefined : `${parent.name}: ${names.join(', ')}`;
}

/** The options an attribute is there for, given its tag; undefined = for all of them. */
export function optionsWith(tag: Attribute, a: Attribute): number[] | undefined {
  if (a.parentAttributeId !== tag.id) return undefined;
  const values = [...(a.parentValues ?? []).map(Number), ...(a.parentGroups ?? []).flatMap(g => (tag.diagram && optionsIn(tag.diagram, g)) ?? [])];
  return values.length === 0 && !(a.parentGroups ?? []).length ? undefined : [...new Set(values)];
}

/** The options an attribute is there for, also through a tag it belongs to that belongs to
 *  `tag`; undefined = whatever the state, or it depends on another tag only. */
export function optionsHaving(list: readonly Attribute[], tag: Attribute, a: Attribute): number[] | undefined {
  const seen = new Set<Attribute>();
  for (let at: Attribute | undefined = a; at?.parentAttributeId && !seen.has(at);) {
    if (at.parentAttributeId === tag.id) return optionsWith(tag, at);
    seen.add(at);
    const up: string = at.parentAttributeId;
    at = list.find(x => x.id === up);
  }
  return undefined;
}

/** The states a graph of the diagram runs in. A check runs in the state the arrow leaves;
 *  an action has what that state has and what the next one has. */
export function statesOfGraph(d: StateDiagram, owner: MacroOwner): number[][] {
  if (owner.role !== 'check' && owner.role !== 'action') return [optionsIn(d, owner.elementId) ?? []];
  const arrow = arrowOf(d, owner.elementId);
  if (!arrow) return [];
  const exit = arrow.exits.find(x => x.id === owner.elementId);
  const to = exit && arrivalOption(d, exit.to);
  return [optionsIn(d, arrow.from) ?? [], ...(to === undefined ? [] : [[to]])];
}
/** Does everything the graph runs for have the attribute? */
export function isThere(list: readonly Attribute[], tag: Attribute, owner: MacroOwner, a: Attribute): boolean {
  const having = optionsHaving(list, tag, a);
  return !having || statesOfGraph(tag.diagram!, owner).some(states => states.every(i => having.includes(i)));
}
