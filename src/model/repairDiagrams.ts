import type { ArrowCheck, Attribute, CAModel, DiagramArrow, DiagramGroup, DiagramInput, DiagramState, DiagramTest, MacroDef, MacroOwner, StateDiagram } from './types';
import { exitPort } from './diagramEdits';
import { COMMENT_SIZE, freeSpot, GROUP_MIN } from './diagramGeometry';
import { groupPath, newId, optionsIn, withoutLost } from './stateMachine';

/**
 * A FILE WHOSE STATE DIAGRAMS DO NOT HOLD TOGETHER: edited by hand, cut off, or saved by
 * a version of the app that does not know diagrams and changed the options of a tag. The
 * rest of the app relies on what this makes sure of. It repairs the shape only. What the
 * user can see and repair in the editor stays as it is and is reported there: an unknown
 * attribute in a formula, a check whose graph is missing.
 */

type Loose = Record<string, unknown>;
const isObject = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const listOf = (x: unknown): Loose[] => (Array.isArray(x) ? x.filter(isObject) : []);
const text = (x: unknown, otherwise = ''): string => (typeof x === 'string' ? x : typeof x === 'number' || typeof x === 'boolean' ? String(x) : otherwise);
const at = (x: unknown, otherwise: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : otherwise);

const OPS: readonly string[] = ['==', '!=', '>', '<', '>=', '<='];
const ROLES: readonly string[] = ['check', 'action', 'enter', 'while', 'leave', 'divided'] satisfies ReadonlyArray<MacroOwner['role']>;

function repairedInput(x: Loose): DiagramInput[] {
  const name = text(x.name, 'input'), attributeId = text(x.attributeId);
  const test = isObject(x.test) ? { op: (OPS.includes(text(x.test.op)) ? x.test.op : '==') as DiagramTest['op'], value: text(x.test.value) } : undefined;
  switch (x.kind) {
    case 'attribute': case 'modelAttribute': return [{ name, kind: x.kind, attributeId, ...(test ? { test } : {}) }];
    case 'indicator': return [{ name, kind: x.kind, indicatorId: text(x.indicatorId), ...(x.category === undefined ? {} : { category: text(x.category) }) }];
    case 'generation': return [{ name, kind: x.kind }];
    case 'random': return [{ name, kind: x.kind, min: text(x.min), max: text(x.max) }];
    case 'neighborCount': return [{ name, kind: x.kind, neighborhoodId: text(x.neighborhoodId), attributeId, test: test ?? { op: '==', value: '' } }];
    case 'agentCount': return [{
      name, kind: x.kind, among: x.among === 'bonded' ? 'bonded' : 'nearby',
      ...(x.radius === undefined ? {} : { radius: text(x.radius) }), ...(x.attributeId === undefined ? {} : { attributeId }), ...(test ? { test } : {}),
    }];
    case 'state': return [{ name, kind: x.kind, attributeId, stateId: text(x.stateId) }];
    default: return [];
  }
}

function repairedCheck(x: unknown): ArrowCheck {
  if (isObject(x) && (x.kind === 'always' || x.kind === 'graph')) return { kind: x.kind };
  const formula = isObject(x) && x.kind === 'formula' ? x : {};
  return { kind: 'formula', expression: text(formula.expression), inputs: listOf(formula.inputs).flatMap(repairedInput) };
}

const colorIn = (x: unknown): { color?: string } => (/^#[0-9a-f]{6}$/i.test(text(x)) ? { color: text(x) } : {});

/** `raw` as a diagram over `count` options, one state for each. */
function repairedDiagram(raw: Loose, count: number): StateDiagram {
  const taken = new Set<string>();
  const own = (id: unknown, prefix: string): string => {
    const free = typeof id === 'string' && id !== '' && !taken.has(id) ? id : newId(prefix);
    taken.add(free);
    return free;
  };
  // Spread first: a key of a later version of the app is kept.
  const states: DiagramState[] = listOf(raw.states).slice(0, count).map(({ color, ...s }, i) => ({
    ...s, id: own(s.id, 'state'), x: at(s.x, 40), y: at(s.y, 40 + 60 * i), ...colorIn(color),
  }));
  const groups: DiagramGroup[] = listOf(raw.groups).map(g => ({
    ...g, id: own(g.id, 'group'), name: text(g.name, 'Group'), x: at(g.x, 40), y: at(g.y, 40), w: at(g.w, GROUP_MIN.w), h: at(g.h, GROUP_MIN.h),
  }));
  const isGroup = (id: unknown): boolean => groups.some(g => g.id === id);
  for (const s of states) if (!isGroup(s.groupId)) delete s.groupId;
  for (const g of groups) if (!isGroup(g.parentId)) delete g.parentId;
  const d: StateDiagram = { states, groups, arrows: [] };
  // Groups inside each other in a ring: the first one met is let out.
  for (const g of groups) if (g.parentId && groupPath(d, g.parentId).includes(g)) delete g.parentId;
  while (states.length < count) states.push({ id: own(undefined, 'state'), ...freeSpot(d, { x: 40, y: 40 }) });
  for (const g of groups) if (g.initialStateId && !optionsIn(d, g.id)!.some(i => states[i]!.id === g.initialStateId)) delete g.initialStateId;
  d.arrows = listOf(raw.arrows).map((a): DiagramArrow => ({
    ...a, id: own(a.id, 'arrow'), from: text(a.from), check: repairedCheck(a.check), exits: listOf(a.exits).map(x => ({ ...x, id: own(x.id, 'exit'), to: text(x.to) })),
  })).filter(a => a.exits.length > 0);
  if (Array.isArray(raw.comments)) d.comments = listOf(raw.comments).map(({ color, ...c }) => ({
    ...c, id: own(c.id, 'comment'), text: text(c.text), x: at(c.x, 40), y: at(c.y, 40), w: at(c.w, COMMENT_SIZE.w), h: at(c.h, COMMENT_SIZE.h),
    ...colorIn(color),
  }));
  if (text(raw.colorsOf)) d.colorsOf = text(raw.colorsOf);
  return withoutLost(d);
}

/** The outputs of a check are the exits of its arrow. */
function withExits(def: MacroDef, exits: readonly string[]): MacroDef {
  const ports = def.exposedOutputs ?? [];
  if (ports.map(p => p.portId).join('\n') === exits.join('\n')) return def;
  const ends = new Set(def.nodes.filter(n => n.data?.nodeType === 'macroOutput').map(n => n.id));
  const lost = ports.filter(p => !exits.includes(p.portId)).map(p => p.portId);
  return {
    ...def,
    exposedOutputs: exits.map(id => ports.find(p => p.portId === id) ?? exitPort(id, [...ends][0] ?? '')),
    edges: def.edges.filter(e => !(ends.has(e.target) && lost.some(x => e.targetHandle.endsWith(`_${x}`)))),
  };
}

/** The same JSON, whatever the order of the keys and with absent keys left out. */
const same = (a: unknown, b: unknown): boolean => {
  if (!isObject(a) && !Array.isArray(a)) return a === b;
  if (typeof b !== 'object' || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Loose, b as Loose];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => same(x[k], y[k]));
};

/** `found`: what was repaired, in words. A model that holds together comes back as it is. */
export function repairDiagrams(model: CAModel): { model: CAModel; found: string[] } {
  const found: string[] = [];
  const lists = [model.attributes, model.agentAttributes ?? []];
  const all = lists.flat();
  if (!all.some(a => a.diagram !== undefined || a.parentGroups !== undefined) && !(model.macroDefs ?? []).some(d => d.owner !== undefined)) return { model, found };

  const attribute = (a: Attribute): Attribute => {
    if (a.diagram === undefined) return a;
    if (a.type !== 'tag' || !isObject(a.diagram)) {
      found.push(`“${a.name}” has a state diagram that cannot be used`);
      return { ...a, diagram: undefined };
    }
    const options = a.tagOptions ?? [], drawn = listOf(a.diagram.states).length;
    const diagram = repairedDiagram(a.diagram, options.length);
    if (a.tagOptions && same(diagram, a.diagram)) return a;
    found.push(drawn === options.length ? `the state diagram of “${a.name}” names things it does not have`
      : `the state diagram of “${a.name}” has ${drawn} states for ${options.length} options. Check which state is which`);
    return { ...a, tagOptions: options, diagram };
  };
  /** Groups of a diagram an attribute belongs to. */
  const child = (list: Attribute[]) => (a: Attribute): Attribute => {
    if (a.parentGroups === undefined) return a;
    const groups = list.find(p => p.id === a.parentAttributeId)?.diagram?.groups;
    const kept = Array.isArray(a.parentGroups) ? a.parentGroups.filter(g => groups?.some(x => x.id === g)) : [];
    if (groups && same(kept, a.parentGroups)) return a;
    found.push(`“${a.name}” belongs to a group that is not there`);
    return { ...a, parentGroups: groups ? kept : undefined, parentValues: a.parentValues ?? [] };
  };
  const [attributes, agentAttributes] = lists.map(list => {
    const fixed = list.map(attribute);
    return fixed.map(child(fixed));
  }) as [Attribute[], Attribute[]];

  const places = new Set<string>();
  const diagrams = new Map([...attributes, ...agentAttributes].map(a => [a.id, a.diagram]));
  const macroDefs = (model.macroDefs ?? []).map((def): MacroDef => {
    if (def.owner === undefined) return def;
    const o: Loose = isObject(def.owner) ? def.owner : {};
    const { role } = o, elementId = text(o.elementId), d = diagrams.get(text(o.attributeId));
    const arrow = d?.arrows.find(a => a.id === elementId);
    const there = role === 'check' ? !!arrow : role === 'action' ? !!d?.arrows.some(a => a.exits.some(x => x.id === elementId))
      : !!d && [...d.states, ...d.groups].some(x => x.id === elementId);
    const place = [o.attributeId, role, elementId].join('\n');
    if (!ROLES.includes(text(role)) || !there || places.has(place)) {
      // Not thrown away: somebody drew it. Without a place it is an ordinary macro.
      found.push(`the graph “${def.name}” belongs to a state diagram that has no place for it`);
      const { owner: _none, ...macro } = def;
      return macro;
    }
    places.add(place);
    if (role !== 'check') return def;
    const next = withExits(def, arrow!.exits.map(x => x.id));
    if (next !== def) found.push(`the check “${def.name}” has other outputs than its arrow has exits`);
    return next;
  });
  if (found.length === 0) return { model, found };
  return { model: { ...model, attributes, ...(model.agentAttributes ? { agentAttributes } : {}), macroDefs }, found };
}
