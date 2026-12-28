import type { Attribute, CAModel, DiagramInput, GraphNode, MacroDef, StateDiagram } from './types';
import { KEY_SPACE } from '../modeler/vpl/compiler/danglingRefs';
import { nestedMacroDefIds, remapNestedMacroRefs } from '../modeler/vpl/graphClipboard';
import { cloneMacroWithFreshIds } from './macroImport';
import { newId } from './stateMachine';

/**
 * COPYING A STATE DIAGRAM with the graphs it owns: a duplicated attribute, an imported
 * macro. Everything inside gets a new id, and whatever named the original from inside the
 * copy names the copy.
 */

/** Old id → new id of the states, groups, arrows, exits and comments of one diagram. */
export type ElementIds = ReadonlyMap<string, string>;

export const freshElementIds = (d: StateDiagram): ElementIds => new Map([
  ...d.states.map(x => [x.id, newId('state')] as const),
  ...d.groups.map(x => [x.id, newId('group')] as const),
  ...d.arrows.flatMap(a => [[a.id, newId('arrow')] as const, ...a.exits.map(x => [x.id, newId('exit')] as const)]),
  ...(d.comments ?? []).map(x => [x.id, newId('comment')] as const),
]);

/** How the things a copy names are called from now on. */
export interface Renaming {
  /** An attribute, a neighborhood, an indicator. */
  id: (id: string) => string;
  /** A state or group of a diagram, asked with the OLD id of its attribute: diagrams
   *  written by a script may use the same ids. */
  element: (attributeId: string, elementId: string) => string;
}

function renamedInput(x: DiagramInput, to: Renaming): DiagramInput {
  switch (x.kind) {
    case 'random': case 'generation': return x;
    case 'indicator': return { ...x, indicatorId: to.id(x.indicatorId) };
    case 'neighborCount': return { ...x, neighborhoodId: to.id(x.neighborhoodId), attributeId: to.id(x.attributeId) };
    case 'agentCount': return x.attributeId === undefined ? x : { ...x, attributeId: to.id(x.attributeId) };
    case 'state': return { ...x, attributeId: to.id(x.attributeId), stateId: to.element(x.attributeId, x.stateId) };
    default: return { ...x, attributeId: to.id(x.attributeId) };
  }
}

/** The diagram with the ids of `own`. Without `colorsOf`: that view paints the original. */
export function renamedDiagram(d: StateDiagram, own: ElementIds, to: Renaming): StateDiagram {
  const its = (id: string): string => own.get(id) ?? id;
  return {
    states: d.states.map(s => ({ ...s, id: its(s.id), ...(s.groupId ? { groupId: its(s.groupId) } : {}) })),
    groups: d.groups.map(g => ({
      ...g, id: its(g.id), ...(g.parentId ? { parentId: its(g.parentId) } : {}), ...(g.initialStateId ? { initialStateId: its(g.initialStateId) } : {}),
    })),
    arrows: d.arrows.map(a => ({
      ...a, id: its(a.id), from: its(a.from), exits: a.exits.map(x => ({ ...x, id: its(x.id), to: its(x.to) })),
      check: a.check.kind === 'formula' ? { ...a.check, inputs: a.check.inputs.map(x => renamedInput(x, to)) } : a.check,
    })),
    ...(d.comments ? { comments: d.comments.map(c => ({ ...c, id: its(c.id) })) } : {}),
  };
}

/** A graph that already has its own node ids, given to the copy of the diagram it belonged
 *  to. The outputs of a check are named after the exits of its arrow. */
export function ownedByCopy(def: MacroDef, attributeId: string, own: ElementIds): MacroDef {
  const owner = def.owner!, its = (id: string): string => own.get(id) ?? id;
  const ends = new Set(def.nodes.filter(n => n.data.nodeType === 'macroOutput').map(n => n.id));
  const handle = (h: string): string => h.replace(/^(input_(?:value|flow)_)(.+)$/, (_all, port: string, exit: string) => port + its(exit));
  return {
    ...def,
    owner: { ...owner, attributeId, elementId: its(owner.elementId) },
    exposedOutputs: def.exposedOutputs.map(p => ({ ...p, portId: its(p.portId), internalPortId: its(p.internalPortId) })),
    edges: def.edges.map(e => (ends.has(e.target) ? { ...e, targetHandle: handle(e.targetHandle) } : e)),
  };
}

// ---------------------------------------------------------------------------
// Duplicate an attribute
// ---------------------------------------------------------------------------

/** A node that names `from`, and maybe one of its states, naming the copy instead. */
function aboutCopy(n: GraphNode, from: string, to: string, own: ElementIds): GraphNode {
  const cfg = n.data.config;
  const names = Object.keys(cfg ?? {}).filter(k => cfg[k] === from && (KEY_SPACE[k] === 'attribute' || /^attr_\d+$/.test(k)));
  if (names.length === 0) return n;
  const config = { ...cfg, ...Object.fromEntries(names.map(k => [k, to])) };
  if (n.data.nodeType === 'isInState') config.stateId = own.get(String(cfg.stateId)) ?? cfg.stateId!;
  return { ...n, data: { ...n.data, config } };
}

/**
 * A copy of a cell, model or agent attribute, at the end of its list. It belongs to the
 * same states as the original. A diagram is copied with its graphs, and what they say about
 * the attribute itself they say about the copy; all else they name stays as it is. A macro
 * they use is shared with the original, unless something in it is about the attribute.
 */
export function duplicateAttribute(model: CAModel, id: string, copyId: string): CAModel {
  const key = model.agentAttributes?.some(a => a.id === id) ? 'agentAttributes' : 'attributes';
  const source = model[key]?.find(a => a.id === id);
  if (!source) return model;
  const copy: Attribute = { ...(JSON.parse(JSON.stringify(source)) as Attribute), id: copyId, name: `${source.name} (copy)` };
  const next: CAModel = { ...model, [key]: [...model[key]!, copy] };
  if (!source.diagram) return next;

  const own = freshElementIds(source.diagram);
  copy.diagram = renamedDiagram(source.diagram, own, {
    id: x => (x === id ? copyId : x), element: (a, x) => (a === id ? own.get(x) ?? x : x),
  });

  const defs = new Map((model.macroDefs ?? []).map(d => [d.id, d]));
  const inside = (d: MacroDef): MacroDef[] => [...nestedMacroDefIds([d])].flatMap(x => defs.get(x) ?? []);
  const graphs = [...defs.values()].filter(d => d.owner?.attributeId === id);
  const used = new Set(graphs); // grows while it is walked
  for (const d of used) for (const x of inside(d)) used.add(x);
  const about = new Set([...used].filter(d => d.nodes.some(n => aboutCopy(n, id, copyId, own) !== n)));
  for (let before = -1; before !== about.size;) {
    before = about.size;
    for (const d of used) if (inside(d).some(x => about.has(x))) about.add(d);
  }
  const made = [...used].filter(d => about.has(d) || graphs.includes(d)).map(old => ({ old, def: cloneMacroWithFreshIds(old) }));
  const macros = new Map(made.map(({ old, def }) => [old.id, def.id]));
  next.macroDefs = [...(model.macroDefs ?? []), ...made.map(({ old, def }) => {
    const said = remapNestedMacroRefs({ ...def, nodes: def.nodes.map(n => aboutCopy(n, id, copyId, own)) }, macros);
    return graphs.includes(old) ? ownedByCopy(said, copyId, own) : said;
  })];
  return next;
}
