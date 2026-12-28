// DOES A MODEL WITH STATE DIAGRAMS HOLD TOGETHER? Shared by the harnesses that change such
// models (verify-diagram-edits.mjs) or carry them about (verify-machine-operations.mjs).
export const eq = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** An absent key and an undefined one are the same thing in a model file. */
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => [k, sorted(v[k])])) : v);

export const listOf = m => [...m.attributes, ...m.agentAttributes];
export const find = (m, id) => listOf(m).find(a => a.id === id);

/** What does not hold together. Written from the documentation, not from the code. */
export function faults(m) {
  const out = [];
  const ids = [];
  for (const a of listOf(m)) {
    const parent = find(m, a.parentAttributeId);
    if (a.parentAttributeId && !parent) out.push(`${a.name} belongs to nothing`);
    for (const g of a.parentGroups ?? []) if (!parent?.diagram?.groups.some(x => x.id === g)) out.push(`${a.name} belongs to a group that is gone`);
    if (parent?.type === 'tag') for (const v of a.parentValues ?? []) if (!parent.tagOptions?.[Number(v)]) out.push(`${a.name} belongs to a state that is gone`);
    if (new Set(a.parentValues ?? []).size !== (a.parentValues ?? []).length) out.push(`${a.name} names a state twice`);
    const d = a.diagram;
    if (!d) continue;
    if (d.states.length !== a.tagOptions.length) out.push(`${a.name}: ${d.states.length} states, ${a.tagOptions.length} options`);
    if (a.tagOptions.length > 0 && !(Number(a.defaultValue) < a.tagOptions.length)) out.push(`${a.name}: no start`);
    const names = [...a.tagOptions, ...d.groups.map(g => g.name)];
    if (new Set(names).size !== names.length) out.push(`${a.name}: a name twice (${names})`);
    const places = new Map([...d.states, ...d.groups].map(x => [x.id, x]));
    const around = x => { const path = []; for (let g = x.groupId ?? x.parentId; g; g = places.get(g)?.parentId) { if (path.includes(g)) return null; path.push(g); } return path; };
    for (const c of d.comments ?? []) if (typeof c.text !== 'string' || ![c.x, c.y, c.w, c.h].every(Number.isFinite)) out.push(`the comment ${c.id} is nowhere`);
    ids.push(...(d.comments ?? []).map(c => c.id), ...places.keys(), ...d.arrows.flatMap(x => [x.id, ...x.exits.map(e => e.id)]));
    for (const x of places.values()) {
      const path = around(x);
      if (!path || path.includes(x.id)) { out.push(`${x.id} is inside itself`); continue; }
      if (![x.x, x.y].every(Number.isFinite)) out.push(`${x.id} is nowhere`);
      const g = places.get(path[0]);
      if (path[0] && !g) out.push(`${x.id}: its group is gone`);
      else if (g && !(x.x >= g.x && x.y >= g.y && x.x + (x.w ?? 150) <= g.x + g.w && x.y + (x.h ?? 40) <= g.y + g.h)) out.push(`${x.id} sticks out of its group`);
    }
    for (const g of d.groups) if (g.initialStateId && !d.states.some(s => s.id === g.initialStateId && around(s).includes(g.id))) out.push(`${g.name}: its start is not in it`);
    for (const x of d.arrows) {
      if (!places.has(x.from) || x.exits.length === 0 || x.exits.some(e => !places.has(e.to))) out.push(`arrow ${x.id} hangs loose`);
      const check = m.macroDefs.filter(z => z.owner?.role === 'check' && z.owner.elementId === x.id);
      if (check.length !== (x.check.kind === 'graph' ? 1 : 0)) out.push(`arrow ${x.id}: ${check.length} check graphs for a ${x.check.kind}`);
      if (check[0] && check[0].exposedOutputs.map(p => p.portId).join() !== x.exits.map(e => e.id).join()) out.push(`arrow ${x.id}: exits and outputs differ`);
      if (x.check.kind !== 'graph' && x.exits.length > 1) out.push(`arrow ${x.id}: several exits without a graph`);
      if (x.check.kind === 'formula') for (const i of x.check.inputs) if (i.kind === 'state' && i.stateId && !listOf(m).some(z => z.diagram && [...z.diagram.states, ...z.diagram.groups].some(s => s.id === i.stateId))) out.push(`arrow ${x.id} asks for a state that is gone`);
    }
  }
  const owners = m.macroDefs.filter(d => d.owner).map(d => `${d.owner.attributeId} ${d.owner.role} ${d.owner.elementId}`);
  if (new Set(owners).size !== owners.length) out.push('two graphs for the same thing');
  for (const def of m.macroDefs) {
    ids.push(def.id);
    if (!def.owner) continue;
    const d = find(m, def.owner.attributeId)?.diagram;
    const list = { check: d?.arrows, action: d?.arrows.flatMap(a => a.exits) }[def.owner.role] ?? [...(d?.states ?? []), ...(d?.groups ?? [])];
    if (!list?.some(x => x.id === def.owner.elementId)) out.push(`the graph ${def.id} (${def.owner.role}) belongs to nothing`);
    const inside = new Set(def.nodes.map(n => n.id));
    for (const e of def.edges) {
      if (!inside.has(e.source) || !inside.has(e.target)) out.push(`${def.id}: a wire to nowhere`);
      if (def.nodes.find(n => n.id === e.target)?.data.nodeType === 'macroOutput' && !def.exposedOutputs.some(p => e.targetHandle.endsWith(`_${p.portId}`))) out.push(`${def.id}: a wire to an exit that is gone`);
    }
  }
  if (new Set(ids).size !== ids.length) out.push('an id twice');
  return out;
}
