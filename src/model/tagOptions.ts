import type {
  Attribute, CAModel, Indicator, IndicatorChartSettings, IndicatorEndCondition, Preset,
} from './types';

/**
 * THE meaning of an edit to a tag attribute's option list — one pure decision,
 * shared by the three reducer cases that apply it (UPDATE_ATTRIBUTE,
 * UPDATE_AGENT_ATTRIBUTE, UPDATE_BOND_ATTRIBUTE) and by SimulatorView, which
 * holds option NAMES of its own.
 *
 * WHY THIS EXISTS. A tag value is stored by option INDEX in some places (node
 * settings, variables, `parentValues`, linked colours, `skipIsolatedEmpty`) and
 * by option NAME in others (lookup-table rows, face patterns, indicator
 * categories). An edit arrives as "the old list, the new list", and matching the
 * two by name alone reads a RENAME as "one option deleted, another added" — the
 * released bug this replaced: every use of the renamed option silently became
 * option 0, on every keystroke.
 *
 * So a list of the SAME length with exactly ONE changed position is a rename,
 * whatever the new spelling is. Only then does name matching take over.
 */
export interface TagOptionsEdit {
  /** The list to STORE. Equal to the requested one except that an option this
   *  edit names (a rename or an addition) is never blank and never a duplicate:
   *  a blank rename keeps the previous name, a taken name gets a ` (2)` suffix
   *  (the custom-axis-label convention). Names are KEYS elsewhere in the model,
   *  so two options sharing one would share — and then merge — their data.
   *  Options the edit does not touch are never rewritten, duplicates included. */
  options: string[];
  /** old index → new index, `-1` when the option was deleted. */
  toNew: number[];
  /** new index → old index, `-1` when the option was added. */
  fromOld: number[];
  /** True when every surviving index stays put (rename / append / no change):
   *  nothing stored by INDEX may be rewritten. */
  indexStable: boolean;
  /** old name → new name, for the names that left the list through a rename. */
  renames: ReadonlyMap<string, string>;
}

const isBlank = (s: string): boolean => s.trim() === '';

export function planTagOptionsEdit(oldOpts: readonly string[], requested: readonly string[]): TagOptionsEdit {
  const toNew = new Array<number>(oldOpts.length).fill(-1);
  const changedAt = oldOpts.length === requested.length
    ? oldOpts.flatMap((o, i) => (o === requested[i] ? [] : [i]))
    : null;
  if (changedAt && changedAt.length <= 1) {
    for (let i = 0; i < toNew.length; i++) toNew[i] = i;
  } else {
    // Match by name, the k-th occurrence of a name to its k-th occurrence, so a
    // file that already holds duplicate names keeps them apart. When fewer are
    // left, the surplus share the last one: the name still exists.
    const positions = new Map<string, number[]>();
    requested.forEach((o, ni) => {
      const at = positions.get(o);
      if (at) at.push(ni); else positions.set(o, [ni]);
    });
    const seen = new Map<string, number>();
    oldOpts.forEach((o, oi) => {
      const at = positions.get(o);
      const k = seen.get(o) ?? 0;
      seen.set(o, k + 1);
      if (at) toNew[oi] = at[Math.min(k, at.length - 1)]!;
    });
    // Several renames in one edit: an old name that is gone, paired with a new
    // name at the same position.
    oldOpts.forEach((_o, oi) => {
      if (toNew[oi]! < 0 && oi < requested.length && !oldOpts.includes(requested[oi]!)) toNew[oi] = oi;
    });
  }

  const fromOld = new Array<number>(requested.length).fill(-1);
  toNew.forEach((ni, oi) => { if (ni >= 0 && fromOld[ni]! < 0) fromOld[ni] = oi; });

  // Normalise only the names this edit introduces.
  const options = [...requested];
  requested.forEach((name, ni) => {
    const oi = fromOld[ni]!;
    const prev = oi >= 0 ? oldOpts[oi]! : null;
    if (prev === name) return;
    if (isBlank(name)) {
      if (prev !== null) { options[ni] = prev; return; }
      name = `tag_${ni}`;
    }
    const taken = new Set(options.filter((_, j) => j !== ni));
    let unique = name;
    for (let n = 2; taken.has(unique); n++) unique = `${name} (${n})`;
    options[ni] = unique;
  });

  const kept = new Set(options);
  const renames = new Map<string, string>();
  toNew.forEach((ni, oi) => {
    const from = oldOpts[oi]!;
    if (ni < 0 || options[ni] === from || kept.has(from) || renames.has(from)) return;
    renames.set(from, options[ni]!);
  });
  return { options, toNew, fromOld, indexStable: toNew.every((ni, oi) => ni === oi), renames };
}

/** Re-derive one stored tag index. A deleted option's uses fall back to option 0
 *  (long-standing behaviour). */
export function remapTagIndex(edit: TagOptionsEdit, val: string | number | boolean | undefined): string {
  if (edit.indexStable && val !== undefined) return String(val);
  return String(Math.max(0, edit.toNew[Number(val) || 0] ?? 0));
}

/** Re-key a record whose keys are option NAMES: each option takes its data along,
 *  a deleted option's entry is dropped, a key that names no option is kept. */
export function rekeyByTagOption<T>(
  rec: Record<string, T>, oldOpts: readonly string[], edit: TagOptionsEdit,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) if (!oldOpts.includes(k)) out[k] = v;
  edit.options.forEach((name, ni) => {
    const oi = edit.fromOld[ni]!;
    if (oi >= 0 && Object.prototype.hasOwnProperty.call(rec, oldOpts[oi]!)) out[name] = rec[oldOpts[oi]!]!;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Rename-only carriers — data that names an option but is not touched by a
// delete or a reorder (a category that no longer exists simply reads nothing).
// ---------------------------------------------------------------------------

type Renames = TagOptionsEdit['renames'];

function renameKeys<T>(rec: Record<string, T>, renames: Renames): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [renames.get(k) ?? k, v]));
}

export function renameSeriesColors(cs: IndicatorChartSettings, renames: Renames): IndicatorChartSettings {
  return cs.seriesColors ? { ...cs, seriesColors: renameKeys(cs.seriesColors, renames) } : cs;
}

/** Rename the row / column keys of a rows × columns table's values, along the
 *  axes keyed by tag attribute `attrId`. (A multi-axis table is positional.) */
export function renameTableValues(
  table: Pick<Attribute, 'rowKeySource' | 'colKeySource'>,
  values: Record<string, Record<string, number>>,
  attrId: string,
  renames: Renames,
): Record<string, Record<string, number>> {
  const keyed = (s: Attribute['rowKeySource']): boolean => s?.kind === 'tagAttribute' && s.attributeId === attrId;
  let next = values;
  if (keyed(table.colKeySource)) {
    next = Object.fromEntries(Object.entries(next).map(([rk, row]) => [rk, renameKeys(row, renames)]));
  }
  return keyed(table.rowKeySource) ? renameKeys(next, renames) : next;
}

/** Is this an indicator whose categories are the option names of `attrId`? */
export function countsTagOptionsOf(ind: Indicator, attrId: string): boolean {
  return ind.kind === 'linked' && ind.linkedAttributeId === attrId;
}

/**
 * Carry a rename into every store OUTSIDE the graphs that holds an option NAME:
 * indicator categories and series colours, end-condition categories, and the
 * table values / chart colours saved inside presets. The Overseer nodes that
 * name a category live in graphs, so the reducer patches those itself.
 */
export function applyTagRenames(model: CAModel, attrId: string, renames: Renames): CAModel {
  if (renames.size === 0) return model;
  const mine = new Set((model.indicators ?? []).filter(i => countsTagOptionsOf(i, attrId)).map(i => i.id));
  const nameOf = (n: string): string => renames.get(n) ?? n;

  const indicators = mine.size === 0 ? model.indicators : model.indicators.map((i): Indicator => (mine.has(i.id) ? {
    ...i,
    ...(i.trackedValues ? { trackedValues: i.trackedValues.map(nameOf) } : {}),
    ...(i.chartSettings ? { chartSettings: renameSeriesColors(i.chartSettings, renames) } : {}),
  } : i));

  const ec = model.properties.endConditions;
  const properties = ec?.indicatorConditions?.some(c => mine.has(c.indicatorId) && c.category)
    ? {
      ...model.properties,
      endConditions: {
        ...ec,
        indicatorConditions: ec.indicatorConditions.map((c): IndicatorEndCondition =>
          (mine.has(c.indicatorId) && c.category ? { ...c, category: nameOf(c.category) } : c)),
      },
    }
    : model.properties;

  const tables = new Map(model.attributes.filter(a => a.type === 'lookupTable').map(a => [a.id, a]));
  const presets = model.presets?.map((p): Preset => {
    const { interactionTables, indicatorChartOverrides } = p.state;
    if (!interactionTables && !indicatorChartOverrides) return p;
    return {
      ...p,
      state: {
        ...p.state,
        ...(interactionTables ? {
          interactionTables: Object.fromEntries(Object.entries(interactionTables).map(([id, v]) => {
            const t = tables.get(id);
            return [id, t ? renameTableValues(t, v, attrId, renames) : v];
          })),
        } : {}),
        ...(indicatorChartOverrides ? {
          indicatorChartOverrides: Object.fromEntries(Object.entries(indicatorChartOverrides).map(([id, cs]) =>
            [id, mine.has(id) ? renameSeriesColors(cs, renames) : cs])),
        } : {}),
      },
    };
  });

  return { ...model, indicators, properties, ...(presets ? { presets } : {}) };
}
