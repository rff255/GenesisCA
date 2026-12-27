import type { Attribute, CAModel, Mapping } from './types';
import { resolveAxes, remapTableDataAxis } from '../modeler/vpl/compiler/variegation';
import { clearDeletedId, clearDeletedSlotIds } from './modelPatch';
import { forgetInInputs, forgetTestValues, removeDiagram } from './stateMachine';

/**
 * What follows when an attribute of a cell, a model or an agent is DELETED or changes
 * its TYPE. One function for all three lists: an id is in one of them only, and two
 * parallel cascades is how the agents' one forgot the attributes that belong to a tag.
 */

/** Belongs to nothing any more: every cell or agent has it. */
export function withoutOwner(a: Attribute): Attribute {
  return { ...a, parentAttributeId: undefined, parentValues: undefined, parentGroups: undefined, undefinedValue: undefined };
}

/** Lookup-Table cascade for a REMOVED tag attribute (cell or agent): detaches
 *  dangling 2-axis row/col sources + `valueTagAttributeId`, and collapses any
 *  N-D axis keyed by the removed attribute to `single` (dim 1, keeping the
 *  slice at old index 0) with the dense tableData structurally remapped.
 *  `preModel` = the PRE-removal model (the removed attribute must still
 *  resolve there for the old dims). */
function detachLookupTableFromRemovedTag(a: Attribute, removedId: string, preModel: CAModel): Attribute {
  if (a.type !== 'lookupTable') return a;
  let next = a;
  const rowDangling = next.rowKeySource?.kind === 'tagAttribute' && next.rowKeySource.attributeId === removedId;
  const colDangling = next.colKeySource?.kind === 'tagAttribute' && next.colKeySource.attributeId === removedId;
  if (rowDangling || colDangling) {
    next = {
      ...next,
      rowKeySource: rowDangling ? undefined : next.rowKeySource,
      colKeySource: colDangling ? undefined : next.colKeySource,
    };
  }
  // Tag-valued table sourcing its value labels from the removed tag
  // attribute: detach → fall back to manual valueTagOptions.
  if (next.valueTagAttributeId === removedId) {
    next = { ...next, valueTagAttributeId: undefined };
  }
  // MULTI-AXIS: any axis keyed by the removed tag attribute collapses to
  // `single` and the dense tableData is remapped to match.
  if (next.axes && next.axes.length > 0) {
    const dangling = next.axes
      .map((ax, i) => (ax.source?.kind === 'tagAttribute' && ax.source.attributeId === removedId ? i : -1))
      .filter(i => i >= 0);
    if (dangling.length > 0) {
      const rOld = resolveAxes(next, preModel);
      let data = next.tableData ? [...next.tableData] : undefined;
      const dims = rOld.dims.slice();
      for (const axIdx of dangling) {
        if (data) data = remapTableDataAxis(data, dims, axIdx, [0]);
        dims[axIdx] = 1;
      }
      next = {
        ...next,
        axes: next.axes.map((ax, i) => (dangling.includes(i) ? { ...ax, source: { kind: 'single' as const } } : ax)),
        tableData: data,
      };
    }
  }
  return next;
}

const mapLists = (m: CAModel, fn: (a: Attribute) => Attribute): Pick<CAModel, 'attributes' | 'agentAttributes'> => ({
  attributes: m.attributes.map(fn),
  ...(m.agentAttributes ? { agentAttributes: m.agentAttributes.map(fn) } : {}),
});

/** A tag variable whose tag is gone keeps its number. */
const plainNumbers = (m: CAModel, id: string): Pick<CAModel, 'variables' | 'agentVariables'> => {
  const plain = (list: CAModel['variables']): CAModel['variables'] =>
    (list ?? []).map(v => (v.attributeId === id ? { ...v, attributeId: undefined, dataType: 'integer' as const } : v));
  return { variables: plain(m.variables), agentVariables: plain(m.agentVariables) };
};

export function removeAttribute(given: CAModel, id: string): CAModel {
  // The diagram first: it takes its graphs and what names its states along.
  const model = removeDiagram(given, id);
  const isIt = (a: Attribute): boolean => a.id === id;
  if (!model.attributes.some(isIt) && !model.agentAttributes?.some(isIt)) return model;
  const lists = mapLists(model, a => detachLookupTableFromRemovedTag(a.parentAttributeId === id ? withoutOwner(a) : a, id, model));
  const unlink = (m: Mapping): Mapping => (m.linkedAttributeId === id
    ? { ...m, linked: false, linkedAttributeId: undefined, linkedColors: undefined, linkedMin: undefined, linkedMax: undefined } : m);
  const { variegatedCells, properties } = model;
  const sie = properties.skipIsolatedEmpty;
  let m: CAModel = {
    ...model,
    attributes: lists.attributes.filter(a => !isIt(a)),
    ...(lists.agentAttributes ? { agentAttributes: lists.agentAttributes.filter(a => !isIt(a)) } : {}),
    ...plainNumbers(model, id),
    mappings: model.mappings.map(unlink),
    ...(model.agentMappings ? { agentMappings: model.agentMappings.map(unlink) } : {}),
    // The source is cleared, variegation stays on: the user may only be about to pick
    // another one, and the face patterns are work.
    ...(variegatedCells?.sourceAttributeId === id ? { variegatedCells: { ...variegatedCells, sourceAttributeId: '' } } : {}),
    ...(sie?.emptyAttributeId === id ? { properties: { ...properties, skipIsolatedEmpty: { ...sie, emptyAttributeId: '' } } } : {}),
  };
  m = { ...m, ...clearDeletedId(m, 'attributeId', id) };
  m = { ...m, ...clearDeletedId(m, 'tagAttributeId', id) };
  m = forgetInInputs(m, 'attributeId', id);
  return { ...m, ...clearDeletedSlotIds(m, id) };
}

/** With everything that belongs to it, however far down. */
export function removeWithOwned(model: CAModel, id: string): CAModel {
  let m = model;
  for (const a of ownedBy(model, id)) m = removeAttribute(m, a.id);
  return removeAttribute(m, id);
}
/** All that belongs to an attribute, and to what belongs to it. */
export function ownedBy(model: CAModel, id: string): Attribute[] {
  const list = [...model.attributes, ...(model.agentAttributes ?? [])];
  const ids = new Set([id]); // grows while it is walked
  for (const x of ids) for (const a of list) if (a.parentAttributeId === x) ids.add(a.id);
  return list.filter(a => a.id !== id && ids.has(a.id));
}

/** `model` already holds the new type; `was` is the attribute before. */
export function followTypeChange(model: CAModel, was: Attribute, newType: Attribute['type']): CAModel {
  if (was.type === newType) return model;
  const { id } = was;
  let m = newType === 'tag' ? model : removeDiagram(model, id);
  const isNumber = (t: Attribute['type']): boolean => t === 'integer' || t === 'float';
  if (!isNumber(was.type) || !isNumber(newType)) m = forgetTestValues(m, id);
  const canOwn = newType === 'tag' || newType === 'bool';
  // The values are coded differently, so the user picks them again.
  const child = (a: Attribute): Attribute => (a.parentAttributeId !== id ? a
    : canOwn ? { ...a, parentValues: [], parentGroups: undefined } : withoutOwner(a));
  // The palette or range of a linked view does not fit the new type: defaults again.
  const linked = (x: Mapping): Mapping => (x.linkedAttributeId === id
    ? { ...x, linkedColors: undefined, linkedMin: undefined, linkedMax: undefined } : x);
  return {
    ...m,
    ...mapLists(m, child),
    ...(newType !== 'tag' ? plainNumbers(m, id) : {}),
    mappings: m.mappings.map(linked),
    ...(m.agentMappings ? { agentMappings: m.agentMappings.map(linked) } : {}),
  };
}
