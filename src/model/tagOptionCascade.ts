import type { Attribute, CAModel, GraphEdge, GraphNode, Indicator, Mapping, Preset, RGB } from './types';
import {
  applyTagRenames, countsTagOptionsOf, planTagOptionsEdit, rekeyByTagOption, remapTagIndex, type TagOptionsEdit,
} from './tagOptions';
import { isMultiAxisTable, remapTableDataAxis, resolveAxes } from '../modeler/vpl/compiler/variegation';
import { defaultTagColor } from '../modeler/vpl/compiler/linkedOutputMappings';
import { slotInlineKey } from '../modeler/vpl/compiler/multiAttrExpand';
import { CENSUS_COUNT_HANDLE, censusCountPortId } from '../modeler/vpl/compiler/censusExpand';
import { bondAttrPortId } from '../modeler/vpl/bondAttrPorts';
import { followTagOptionsInDiagrams } from './stateMachine';

/**
 * EVERY PLACE THAT STORES THE POSITION OF A TAG OPTION, in one walk.
 *
 * `planTagOptionsEdit` decides what an edit of an option list MEANS; this module
 * carries that decision to everything holding an index into the list. The three
 * attribute reducer cases call `applyTagOptionsEdit` and hold no inventory of
 * their own — three parallel lists is how the extra slots, the agent palettes
 * and the defaults were each forgotten somewhere.
 *
 * A NEW NODE SETTING THAT HOLDS A TAG INDEX BELONGS IN `positionKeys`, and gets a
 * row in the `HOLDERS` table of scripts/test-tag-options.mjs. State diagrams store
 * positions too, and are followed by `followTagOptionsInDiagrams` (stateMachine.ts).
 *
 * NOT covered, on purpose: raw cell / agent values in saved boards
 * (`simulationState`, a preset's `attributes` / `agents`), and numbers typed into
 * a node that names no attribute (nothing says they are options).
 */

type Config = GraphNode['data']['config'];

interface Holders {
  attrId: string;
  edit: TagOptionsEdit;
  /** Variables (cell or agent) whose value is an option of the attribute. */
  variableIds: ReadonlySet<string>;
  /** Table id → the Table Lookup inputs that index an axis keyed by it. */
  tableInputs: ReadonlyMap<string, string[]>;
  /** Indicators whose categories are the attribute's option names. */
  indicatorIds: ReadonlySet<string>;
}

const keyedBy = (s: Attribute['rowKeySource'], attrId: string): boolean =>
  s?.kind === 'tagAttribute' && s.attributeId === attrId;

/** The settings of one node that hold a position in the attribute's option list. */
function positionKeys(nodeType: string, cfg: Config, h: Holders): string[] {
  const names = cfg.attributeId === h.attrId;
  const inTagMode = cfg.tagAttributeId === h.attrId;
  switch (nodeType) {
    case 'getConstant':
      return inTagMode && cfg.constType === 'tag' ? ['constValue'] : [];
    case 'switch':
      return inTagMode && cfg.valueType === 'tag'
        ? ['_port_value', ...Array.from({ length: Number(cfg.caseCount) || 0 }, (_, i) => `case_${i}_value`)]
        : [];
    case 'statement':
      return inTagMode && cfg.compareType === 'tag' ? ['_port_x', '_port_y', '_port_y2'] : [];
    case 'setAttribute':
      return [
        ...(names ? ['_port_value'] : []),
        ...Object.keys(cfg).flatMap(k => {
          const slot = /^attr_(\d+)$/.exec(k);
          return slot && cfg[k] === h.attrId ? [slotInlineKey(Number(slot[1]))] : [];
        }),
      ];
    case 'setNeighborhoodAttribute':
    case 'setNeighborAttributeByIndex':
    case 'setCellAtPosition':
    case 'setBondAttribute':
    case 'ovSetModelAttribute':
      return names ? ['_port_value'] : [];
    case 'affectCellsUnder': {
      // Add / Subtract take an AMOUNT; the others take a value of the attribute.
      const op = cfg.op || 'add';
      return names && op !== 'add' && op !== 'subtract' ? ['_port_value'] : [];
    }
    case 'filterNeighbors':
    case 'filterAgents':
      return names ? ['_port_compare'] : [];
    case 'setVariable':
    case 'setArrayElement':
      return h.variableIds.has(String(cfg.variableId)) ? ['_port_value'] : [];
    case 'lookupInteraction':
      return h.tableInputs.get(String(cfg.tableId)) ?? [];
    case 'formBond':
    case 'rewireBond': {
      // Unset or blank means "the attribute's default", which follows on its own.
      const key = `_port_${bondAttrPortId(h.attrId)}`;
      return isUnset(cfg[key]) ? [] : [key];
    }
    default:
      return [];
  }
}

const isUnset = (v: unknown): boolean => v === undefined || v === '';

/** What an unset (or blank) inline value means: the port's own default. */
const unsetValue = (nodeType: string): string => (nodeType === 'affectCellsUnder' ? '1' : '0');

function remapNode(n: GraphNode, h: Holders): GraphNode {
  const cfg = n.data.config;
  if (!cfg) return n;
  const nt = n.data.nodeType;
  const { edit } = h;
  const next: Config = { ...cfg };
  let changed = false;
  const set = (key: string, value: string | number) => { next[key] = value; changed = true; };

  if (!edit.indexStable) {
    for (const key of positionKeys(nt, cfg, h)) {
      const held = isUnset(cfg[key]) ? unsetValue(nt) : cfg[key]!;
      const moved = remapTagIndex(edit, held);
      if (moved !== String(held)) set(key, moved);
    }
    // Divide Agent's per-option daughter table is keyed BY POSITION: permute it.
    if (nt === 'divideAgent' && cfg.partitionAttributeId === h.attrId) {
      const on = Object.keys(cfg).filter(k => k.startsWith('partTag_'));
      for (const k of on) delete next[k];
      for (const k of on) {
        const oi = Number(k.slice('partTag_'.length));
        if (cfg[k] && edit.toNew[oi] !== undefined) next[`partTag_${remapTagIndex(edit, oi)}`] = true;
      }
      if (on.length > 0) changed = true;
    }
  }
  // Next / Previous wrap at a cached option COUNT, which an append changes too.
  if (nt === 'updateAttribute' && cfg.attributeId === h.attrId
      && cfg._tagLen !== undefined && cfg._tagLen !== edit.options.length) {
    set('_tagLen', edit.options.length);
  }
  // The nodes that read one category of an indicator hold an option NAME.
  if ((nt === 'getIndicator' || nt === 'ovReadIndicator' || nt === 'ovCollectSpatial') && cfg.category
      && h.indicatorIds.has(String(cfg.indicatorId)) && edit.renames.has(String(cfg.category))) {
    set('category', edit.renames.get(String(cfg.category))!);
  }
  return changed ? { ...n, data: { ...n.data, config: next } } : n;
}

/** A Neighbour Census has one output PER OPTION, so its wires hold positions too.
 *  The wire of a deleted option is dropped, never re-aimed: another option's
 *  count would be a silently wrong number (the reducer's own edge rule). Edge ids
 *  are kept — the canvas matches wires by id. */
function remapEdges(nodes: readonly GraphNode[], edges: GraphEdge[], h: Holders): GraphEdge[] {
  if (h.edit.indexStable) return edges;
  const census = new Set(nodes
    .filter(n => n.data.nodeType === 'neighbourCensus' && n.data.config?.attributeId === h.attrId).map(n => n.id));
  if (census.size === 0) return edges;
  return edges.flatMap(e => {
    const oi = census.has(e.source) ? CENSUS_COUNT_HANDLE.exec(e.sourceHandle)?.[1] : undefined;
    const ni = oi === undefined ? undefined : h.edit.toNew[Number(oi)];
    if (ni === undefined) return [e];
    return ni < 0 ? [] : [{ ...e, sourceHandle: `output_value_${censusCountPortId(ni)}` }];
  });
}

/** Rewrite the nodes (and optionally the wires) of every graph the model holds. */
function mapGraphs(
  model: CAModel,
  mapNode: (n: GraphNode) => GraphNode,
  mapEdges: (nodes: readonly GraphNode[], edges: GraphEdge[]) => GraphEdge[] = (_n, e) => e,
): CAModel {
  // Untouched arrays keep their identity: the canvas re-reads one that changed.
  const nodesOf = (nodes: GraphNode[]): GraphNode[] => {
    const out = nodes.map(mapNode);
    return out.some((n, i) => n !== nodes[i]) ? out : nodes;
  };
  const agentNodes = model.agentGraphNodes ?? [];
  const overseerNodes = model.overseerGraphNodes ?? [];
  return {
    ...model,
    graphNodes: nodesOf(model.graphNodes),
    graphEdges: mapEdges(model.graphNodes, model.graphEdges),
    agentGraphNodes: nodesOf(agentNodes),
    agentGraphEdges: mapEdges(agentNodes, model.agentGraphEdges ?? []),
    overseerGraphNodes: nodesOf(overseerNodes),
    macroDefs: (model.macroDefs ?? []).map(d => {
      const nodes = nodesOf(d.nodes), edges = mapEdges(d.nodes, d.edges);
      return nodes === d.nodes && edges === d.edges ? d : { ...d, nodes, edges };
    }),
  };
}

/** The stored cells of a tag-VALUED table are positions in its value list. */
function remapTableCells(table: Attribute, edit: TagOptionsEdit): Attribute {
  const cell = (v: number): number => Number(remapTagIndex(edit, v));
  return {
    ...table,
    ...(table.tableValues ? {
      tableValues: Object.fromEntries(Object.entries(table.tableValues).map(([rk, row]) =>
        [rk, Object.fromEntries(Object.entries(row).map(([ck, v]) => [ck, cell(v)]))])),
    } : {}),
    ...(table.tableData ? { tableData: table.tableData.map(cell) } : {}),
  };
}

/**
 * Carry the edit through one Lookup Table's stored values: rows / columns keyed by
 * the option NAMES, the axes of a multi-axis table (positional), and the cells of a
 * table whose VALUES are options. Tables live in `model.attributes`, but an axis may
 * be keyed by a cell or an agent tag. `before` is the model BEFORE the edit (the old
 * axis sizes resolve there). Also used on a preset's copy of the values and on the
 * simulator's Reset-to-Default snapshot, by passing the table with those values.
 */
export function remapTableForTagEdit(
  table: Attribute, attrId: string, oldOpts: readonly string[], edit: TagOptionsEdit, before: CAModel,
): Attribute {
  if (table.type !== 'lookupTable') return table;
  let next = table;
  if (next.tableValues) {
    let values = next.tableValues;
    if (keyedBy(table.colKeySource, attrId)) {
      values = Object.fromEntries(Object.entries(values).map(([rk, row]) => [rk, rekeyByTagOption(row, oldOpts, edit)]));
    }
    if (keyedBy(table.rowKeySource, attrId)) values = rekeyByTagOption(values, oldOpts, edit);
    if (values !== next.tableValues) next = { ...next, tableValues: values };
  }
  if (next.tableData && isMultiAxisTable(table)) {
    const dims = resolveAxes(table, before).dims.slice();
    let data = next.tableData;
    table.axes!.forEach((ax, i) => {
      if (!keyedBy(ax.source, attrId) || i >= dims.length) return;
      data = remapTableDataAxis(data, dims, i, edit.fromOld);
      dims[i] = edit.fromOld.length;
    });
    if (data !== next.tableData) next = { ...next, tableData: data };
  }
  return !edit.indexStable && table.valueType === 'tag' && table.valueTagAttributeId === attrId
    ? remapTableCells(next, edit) : next;
}

/** A diagram's formulas name a category of an indicator as Get Indicator does. */
function renameCategoriesInDiagram(a: Attribute, { indicatorIds, edit }: Holders): Attribute {
  if (!a.diagram || edit.renames.size === 0) return a;
  return {
    ...a,
    diagram: {
      ...a.diagram,
      arrows: a.diagram.arrows.map(arrow => (arrow.check.kind !== 'formula' ? arrow : {
        ...arrow,
        check: {
          ...arrow.check,
          inputs: arrow.check.inputs.map(x => (x.kind === 'indicator' && x.category && indicatorIds.has(x.indicatorId)
            ? { ...x, category: edit.renames.get(x.category) ?? x.category } : x)),
        },
      })),
    },
  };
}

/** Apply a table rewrite to the copies of table values that presets carry. */
function mapPresetTables(presets: Preset[] | undefined, model: CAModel, fn: (t: Attribute) => Attribute): Preset[] | undefined {
  const tables = new Map(model.attributes.filter(a => a.type === 'lookupTable').map(a => [a.id, a]));
  return presets?.map(p => {
    const { interactionTables, lookupTableData } = p.state;
    if (!interactionTables && !lookupTableData) return p;
    const mapped = <T>(rec: Record<string, T>, run: (t: Attribute, v: T) => T | undefined): Record<string, T> =>
      Object.fromEntries(Object.entries(rec).map(([id, v]) => {
        const t = tables.get(id);
        return [id, (t && run(t, v)) ?? v];
      }));
    return {
      ...p,
      state: {
        ...p.state,
        ...(interactionTables ? {
          interactionTables: mapped(interactionTables, (t, v) => fn({ ...t, tableValues: v, tableData: undefined }).tableValues),
        } : {}),
        ...(lookupTableData ? {
          lookupTableData: mapped(lookupTableData, (t, v) => fn({ ...t, tableValues: undefined, tableData: v }).tableData),
        } : {}),
      },
    };
  });
}

/** The attribute's OWN stored values. One the same edit sets itself is left alone,
 *  and an absent one stays absent (it means "use the default"). BLANK means option 0,
 *  so it moves like a stored '0' — except as the boundary value, where every reader
 *  takes blank for "use the default", which follows on its own. */
function remapOwnValues(a: Attribute, was: Attribute | undefined, edit: TagOptionsEdit): Attribute {
  if (edit.indexStable || a.type !== 'tag' || was?.type !== 'tag') return a;
  const next = { ...a };
  for (const key of ['defaultValue', 'boundaryValue', 'undefinedValue'] as const) {
    const v = a[key];
    if (v === undefined || v !== was[key] || (v === '' && key === 'boundaryValue')) continue;
    const moved = remapTagIndex(edit, v);
    if (v !== '' || moved !== '0') next[key] = moved;
  }
  return next;
}

function remapMapping(m: Mapping, attrId: string, edit: TagOptionsEdit): Mapping {
  let next = m;
  if (m.linkedAttributeId === attrId && m.linkedColors?.tag) {
    // Each option takes its colour along; an added one gets the default.
    const old = m.linkedColors.tag;
    const tag: RGB[] = edit.fromOld.map((oi, ni) => old[oi] ?? defaultTagColor(ni, edit.fromOld.length));
    next = { ...next, linkedColors: { ...m.linkedColors, tag } };
  }
  if (!edit.indexStable && m.parameters?.some(p => p.type === 'tag' && p.tagAttributeId === attrId)) {
    next = {
      ...next,
      parameters: m.parameters.map(p => (p.type === 'tag' && p.tagAttributeId === attrId
        ? { ...p, defaultValue: remapTagIndex(edit, p.defaultValue) } : p)),
    };
  }
  return next;
}

/**
 * Carry an edit of a tag attribute's options — cell, model, agent or bond — to
 * everything in the model that refers to an option of it. `after` already holds the
 * new option list, `before` is the model it was made on.
 */
export function applyTagOptionsEdit(
  before: CAModel, after: CAModel, attrId: string, oldOpts: readonly string[], edit: TagOptionsEdit,
): CAModel {
  const was = [...before.attributes, ...(before.agentAttributes ?? []), ...(before.bondAttributes ?? [])]
    .find(a => a.id === attrId);
  const table = (t: Attribute): Attribute => remapTableForTagEdit(t, attrId, oldOpts, edit, before);
  const attribute = (a: Attribute): Attribute => {
    let next = table(a);
    if (a.id === attrId) {
      next = remapOwnValues(next, was, edit);
      // Face patterns are keyed by option NAME.
      if (a.facePatternAssignments) {
        next = { ...next, facePatternAssignments: rekeyByTagOption(a.facePatternAssignments, oldOpts, edit) };
      }
    }
    if (!edit.indexStable && a.parentAttributeId === attrId && a.parentValues) {
      // Entries naming a deleted option are dropped, not re-pointed.
      next = {
        ...next,
        parentValues: [...new Set(a.parentValues.filter(v => edit.toNew[parseInt(v, 10)] !== -1).map(v => remapTagIndex(edit, v)))],
      };
    }
    return next;
  };
  const isTagVariable = (v: { attributeId?: string; dataType: string }): boolean => v.attributeId === attrId && v.dataType === 'tag';
  const variables = [...(after.variables ?? []), ...(after.agentVariables ?? [])].filter(isTagVariable);
  const holders: Holders = {
    attrId, edit,
    variableIds: new Set(variables.map(v => v.id)),
    tableInputs: new Map(after.attributes.filter(a => a.type === 'lookupTable').map(a => [a.id, isMultiAxisTable(a)
      ? a.axes!.flatMap((ax, i) => (keyedBy(ax.source, attrId) ? [`_port_axis_${i}`] : []))
      : [...(keyedBy(a.rowKeySource, attrId) ? ['_port_labelA'] : []), ...(keyedBy(a.colKeySource, attrId) ? ['_port_labelB'] : [])]])),
    indicatorIds: new Set((after.indicators ?? []).filter(i => countsTagOptionsOf(i, attrId)).map(i => i.id)),
  };

  let m = mapGraphs(after, n => remapNode(n, holders), (nodes, edges) => remapEdges(nodes, edges, holders));
  m = {
    ...m,
    attributes: after.attributes.map(a => renameCategoriesInDiagram(attribute(a), holders)),
    ...(after.agentAttributes ? { agentAttributes: after.agentAttributes.map(a => renameCategoriesInDiagram(attribute(a), holders)) } : {}),
    ...(after.bondAttributes ? { bondAttributes: after.bondAttributes.map(attribute) } : {}),
    mappings: after.mappings.map(x => remapMapping(x, attrId, edit)),
    ...(after.agentMappings ? { agentMappings: after.agentMappings.map(x => remapMapping(x, attrId, edit)) } : {}),
  };
  if (after.presets) {
    m.presets = mapPresetTables(after.presets, after, table)!.map(p => {
      if (edit.indexStable) return p;
      const state = { ...p.state };
      for (const key of ['modelAttrs', 'startModelAttrs'] as const) {
        const held = state[key]?.[attrId];
        if (held !== undefined) state[key] = { ...state[key], [attrId]: Number(remapTagIndex(edit, held)) };
      }
      return { ...p, state };
    });
  }
  if (!edit.indexStable) {
    const variable = <T extends { attributeId?: string; dataType: string; initialValue: string }>(v: T): T =>
      (isTagVariable(v) ? { ...v, initialValue: remapTagIndex(edit, v.initialValue) } : v);
    if (after.variables) m.variables = after.variables.map(variable);
    if (after.agentVariables) m.agentVariables = after.agentVariables.map(variable);
    const sie = after.properties.skipIsolatedEmpty;
    if (sie?.emptyAttributeId === attrId) {
      m.properties = { ...after.properties, skipIsolatedEmpty: { ...sie, emptyValue: remapTagIndex(edit, sie.emptyValue) } };
    }
  }
  return applyTagRenames(followTagOptionsInDiagrams(m, attrId, was, edit), attrId, edit.renames);
}

/**
 * The model with every use of these options made different from what it was, and nothing
 * else: compare the two to find what names them. It is the edit above with new positions
 * no list has, so there is no second list of the places that hold one.
 */
export function markUsesOfOptions(model: CAModel, attrId: string, positions: readonly number[]): CAModel {
  const attr = [...model.attributes, ...(model.agentAttributes ?? [])].find(a => a.id === attrId);
  const options = attr?.tagOptions ?? [];
  const gone = (i: number): boolean => positions.includes(i);
  return applyTagOptionsEdit(model, model, attrId, options, {
    options, indexStable: false,
    toNew: options.map((_, i) => (gone(i) ? 100000 + i : i)),
    fromOld: options.map((_, i) => (gone(i) ? -1 : i)),
    renames: new Map(options.flatMap((o, i) => (gone(i) ? [[o, `\0${o}`] as const] : []))),
  });
}

// ---------------------------------------------------------------------------
// Option lists that belong to something else than an attribute
// ---------------------------------------------------------------------------

/** A STANDALONE tag indicator owns its list: its default, the Set / Update
 *  Indicator nodes and an end condition on its value hold positions in it. */
export function applyIndicatorOptionsEdit(before: Indicator, after: CAModel): CAModel {
  const now = after.indicators.find(i => i.id === before.id);
  if (!now?.tagOptions || !before.tagOptions || now.tagOptions === before.tagOptions) return after;
  if (now.kind !== 'standalone' || now.dataType !== 'tag' || before.dataType !== 'tag') return after;
  const count = now.tagOptions.length;
  const edit = planTagOptionsEdit(before.tagOptions, now.tagOptions);
  const move = (v: string | number | boolean | undefined): string => remapTagIndex(edit, v);
  const m = mapGraphs(after, n => {
    const cfg = n.data.config;
    if (cfg?.indicatorId !== now.id) return n;
    const next: Config = { ...cfg };
    if (n.data.nodeType === 'setIndicator' && !edit.indexStable) next._port_value = move(cfg._port_value);
    else if (n.data.nodeType === 'updateIndicator' && cfg._tagLen !== undefined) next._tagLen = count;
    else return n;
    return { ...n, data: { ...n.data, config: next } };
  });
  if (edit.indexStable) return m;
  const ec = after.properties.endConditions;
  return {
    ...m,
    indicators: after.indicators.map(i => (i === now && now.defaultValue === before.defaultValue
      ? { ...i, defaultValue: move(i.defaultValue) } : i)),
    ...(ec?.indicatorConditions ? {
      properties: {
        ...after.properties,
        endConditions: {
          ...ec,
          indicatorConditions: ec.indicatorConditions.map(c => (c.indicatorId === now.id ? { ...c, value: move(c.value) } : c)),
        },
      },
    } : {}),
  };
}

/** A tag-valued table may carry its OWN value list: its cells, and the copies of
 *  them in presets, hold positions in it. */
export function applyTableValueListEdit(before: Attribute, after: CAModel): CAModel {
  const now = after.attributes.find(a => a.id === before.id);
  if (!now?.valueTagOptions || !before.valueTagOptions || now.valueTagOptions === before.valueTagOptions) return after;
  if (now.valueType !== 'tag' || now.valueTagAttributeId || before.valueType !== 'tag' || before.valueTagAttributeId) return after;
  const edit = planTagOptionsEdit(before.valueTagOptions, now.valueTagOptions);
  if (edit.indexStable) return after;
  const presets = mapPresetTables(after.presets, after, t => (t.id === now.id ? remapTableCells(t, edit) : t));
  return {
    ...after,
    attributes: after.attributes.map(a => (a === now ? remapTableCells(a, edit) : a)),
    ...(presets ? { presets } : {}),
  };
}

/** An input-mapping parameter may carry its OWN option list, which its default
 *  value indexes. Parameters are matched by `key`. */
export function followParamOptions(before: Mapping | undefined, after: Mapping): Mapping {
  if (!before?.parameters || !after.parameters || before.parameters === after.parameters) return after;
  return {
    ...after,
    parameters: after.parameters.map(p => {
      const was = before.parameters!.find(b => b.key === p.key);
      if (p.type !== 'tag' || was?.type !== 'tag' || p.tagAttributeId || was.tagAttributeId) return p;
      if (!p.tagOptions || !was.tagOptions || p.defaultValue !== was.defaultValue) return p;
      const edit = planTagOptionsEdit(was.tagOptions, p.tagOptions);
      return edit.indexStable ? p : { ...p, defaultValue: remapTagIndex(edit, p.defaultValue) };
    }),
  };
}
