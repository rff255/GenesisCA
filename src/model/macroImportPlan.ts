import type {
  Attribute, CAModel, FaceLabelPalette, FacePattern, GraphEdge, GraphNode, Indicator,
  LookupKeySource, MacroDef, MacroFile, MacroOrigin, MacroReferenceBundle, Mapping,
  Neighborhood, SpriteAsset, Variable,
} from './types';
import type {
  BundleSpace, CollectedReference, ElementSpace, ReferenceElement, ReferenceKeySpace,
} from './macroReferences';
import { REFERENCE_KEYS, collectMacroReferences, defsWithDiagramsOf, resolveElement } from './macroReferences';
import { cloneMacroWithFreshIds } from './macroImport';
import { remapNestedMacroRefs } from '../modeler/vpl/graphClipboard';
import { resolveMaxBonds } from './centerBased';
import { freshElementIds, ownedByCopy, renamedDiagram, type ElementIds, type Renaming } from './machineCopy';
import { repairDiagrams } from './repairDiagrams';
import { newId, optionsIn } from './stateMachine';
import { applyTagOptionsEdit } from './tagOptionCascade';

/**
 * Macro IMPORT resolution (M2) — the other half of `macroReferences.ts`.
 *
 * A `.gcamacro` carries the model elements its nodes reference (M1). Importing
 * it into ANOTHER model asks, per unresolved element: **Import as new · Remap to
 * existing · Discard** — and then rewrites the macro's subgraph so every id in
 * it names something in the TARGET model.
 *
 * Everything here is PURE (no DOM, no reducer, no React), so the Node harness
 * drives the shipped code rather than a copy of it. The rewrite returns new defs
 * PLUS the final-id elements, so the caller dispatches ONE atomic action with
 * both halves in the same tick and never reads state back.
 *
 * THE THREE PASSES (D7). Two of the three reference carriers are not config
 * VALUES, and a rewrite that walks `Object.entries(config)` and stops there
 * looks perfectly healthy while silently dropping a bond's initial value — no
 * badge, no compile error, no console line:
 *   1. config VALUES  — `attributeId: 'attr_3'`
 *   2. config KEYS    — `_port_bondAttr_<attrId>`
 *   3. edge HANDLES   — `input_value_bondAttr_<attrId>`
 *
 * THE FOURTH STEP (D8) is not about ids at all: a macro also stores values that
 * are only meaningful RELATIVE to an element — above all the POSITION of a tag option.
 * A remap changes which element an id names, so those are re-derived **by NAME**; where a
 * source name has no counterpart in the target the stored value is LEFT ALONE and
 * REPORTED. Never clamped to 0, never dropped — a wrong-but-plausible tag value
 * is the worst possible outcome. It is the edit "the options of this tag are now those of
 * the target", made on the file (`applyTagOptionsEdit`), so what holds a position is listed
 * in one place for the whole app. It comes BEFORE the ids are rewritten: two tags of the
 * file may be remapped to the same tag.
 *
 * STATE MACHINES. A tag that comes in as new brings its diagram and the graphs that belong
 * to it, all with new ids. A tag that is already here, or is remapped, keeps the diagram it
 * has HERE: the graphs in the file stay out, and what named a state or group of the file's
 * diagram names the one of the same name.
 */

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export type ImportAction = 'new' | 'remap' | 'discard';

export interface RemapCandidate {
  id: string;
  name: string;
  /** One-line "why this is a plausible target" (type / kind), for the dropdown. */
  detail: string;
}

export interface ImportRow {
  /** The element id exactly as it appears in the macro's configs. */
  id: string;
  space: ElementSpace;
  name: string;
  /** The carried element, VERBATIM. Absent ⇒ the file does not carry it, so the
   *  only possible outcome is Discard (today's dangling behaviour). */
  element?: ReferenceElement;
  carried: boolean;
  action: ImportAction;
  /** The chosen remap target's id, when `action === 'remap'`. */
  remapTargetId?: string;
  /** Same-space, type-COMPATIBLE elements of the target model. Empty ⇒ Remap is
   *  offered disabled with its reason (an enabled control must do something). */
  candidates: RemapCandidate[];
  /** An exact name + compatible type match, when one exists — the DEFAULT, and
   *  always rendered as a suggestion, never applied silently. */
  suggestionId?: string;
  directFrom: string[];
  directCount: number;
  requiredBy: string[];
  requiredVia: string[];
  bytes: number;
  /** The model has another element with the same id. */
  clash: boolean;
  /** Capability / topology mismatch — the element imports anyway and is inert
   *  until the layer is enabled (D12: warn, never block). */
  inertWarning?: string;
  /** Why only Discard is possible, when `carried` is false. */
  blockedReason?: string;
}

export interface ResolvedReference {
  id: string;
  name: string;
  space: ElementSpace;
  /** The element as the file has it. The model's own may have been edited since. */
  element?: ReferenceElement;
}

export interface ImportPlan {
  macroName: string;
  /** The top-level def FIRST, then every nested def, already cloned with fresh
   *  ids (which also runs the node migrations) and cross-remapped so a nested
   *  macro instance names its freshly-imported def. */
  defs: MacroDef[];
  /** The file as a model: the elements it carries, under their own ids. */
  source: CAModel;
  rows: ImportRow[];
  /** References the target model ALREADY has — summarised, never asked about.
   *  Zero rows ⇒ no dialog, and the import is exactly today's. */
  resolved: ResolvedReference[];
  origin?: MacroOrigin;
}

export interface AppliedImport {
  /** The rewritten defs — values, keys, edge handles and tag indices. */
  defs: MacroDef[];
  /** ONLY the "import as new" elements, already carrying their final ids. */
  elements: MacroReferenceBundle;
  /** Everything a remap could not carry over by name, plus the parameter-key
   *  mismatches — reported after the import, never guessed at. */
  notices: string[];
  counts: { imported: number; remapped: number; discarded: number };
}

// ---------------------------------------------------------------------------
// Spaces
// ---------------------------------------------------------------------------

/** Where a reference collected under a key space lives when the file does NOT
 *  carry it (so there is no bundle list to read the space off). Display only —
 *  such a row is locked to Discard. */
const DEFAULT_SPACE: Record<ReferenceKeySpace, ElementSpace> = {
  attribute: 'attributes',
  neighborhood: 'neighborhoods',
  mapping: 'mappings',
  indicator: 'indicators',
  variable: 'variables',
  sprite: 'sprites',
  facePalette: 'facePalettes',
  facePattern: 'facePatterns',
  preset: 'presets',
};

/** The target model's list for a space. `facePalettes` / `facePatterns` live
 *  inside `variegatedCells`, which is why the import MERGES that object rather
 *  than appending to a top-level list (F6 — palettes have no ADD_* action). */
export function modelListFor(model: CAModel, space: ElementSpace): ReferenceElement[] {
  switch (space) {
    case 'attributes': return model.attributes ?? [];
    case 'agentAttributes': return model.agentAttributes ?? [];
    case 'bondAttributes': return model.bondAttributes ?? [];
    case 'neighborhoods': return model.neighborhoods ?? [];
    case 'mappings': return model.mappings ?? [];
    case 'agentMappings': return model.agentMappings ?? [];
    case 'variables': return model.variables ?? [];
    case 'agentVariables': return model.agentVariables ?? [];
    case 'indicators': return model.indicators ?? [];
    case 'sprites': return model.sprites ?? [];
    case 'facePalettes': return model.variegatedCells?.facePalettes ?? [];
    case 'facePatterns': return model.variegatedCells?.facePatterns ?? [];
    case 'presets': return model.presets ?? [];
  }
}

/** A CAModel-shaped VIEW of a reference bundle, so the one collection engine can
 *  resolve the macro's ids against the FILE exactly as it resolves them against
 *  a model — including the transitive closure between carried elements. */
function bundleAsModel(bundle: MacroReferenceBundle): CAModel {
  return {
    properties: {}, graphNodes: [], graphEdges: [],
    attributes: bundle.attributes ?? [],
    agentAttributes: bundle.agentAttributes ?? [],
    bondAttributes: bundle.bondAttributes ?? [],
    neighborhoods: bundle.neighborhoods ?? [],
    mappings: bundle.mappings ?? [],
    agentMappings: bundle.agentMappings ?? [],
    variables: bundle.variables ?? [],
    agentVariables: bundle.agentVariables ?? [],
    indicators: bundle.indicators ?? [],
    sprites: bundle.sprites ?? [],
    variegatedCells: {
      enabled: false, sourceAttributeId: '',
      facePalettes: bundle.facePalettes ?? [],
      facePatterns: bundle.facePatterns ?? [],
    },
    presets: [],
  } as unknown as CAModel;
}

// ---------------------------------------------------------------------------
// Type compatibility (D10) — "compatible" is per space, and it is what decides
// both the suggestion and which candidates the Remap dropdown may offer.
// ---------------------------------------------------------------------------

export function compatible(space: ElementSpace, a: ReferenceElement, b: ReferenceElement): boolean {
  switch (space) {
    case 'attributes':
    case 'agentAttributes':
    case 'bondAttributes': {
      const x = a as Attribute, y = b as Attribute;
      // `isModelAttribute` is a real semantic split inside ONE list (a model
      // attribute is a global parameter, a cell attribute is per-cell state).
      // What a macro runs or asks must have a state diagram.
      return x.type === y.type && !!x.isModelAttribute === !!y.isModelAttribute && (!x.diagram || !!y.diagram);
    }
    case 'mappings':
    case 'agentMappings':
      return !!(a as Mapping).isAttributeToColor === !!(b as Mapping).isAttributeToColor;
    case 'variables':
    case 'agentVariables': {
      const x = a as Variable, y = b as Variable;
      return x.kind === y.kind && x.dataType === y.dataType;
    }
    case 'indicators':
      return (a as Indicator).kind === (b as Indicator).kind;
    // Neighborhoods, sprites, palettes and patterns carry no type discriminator.
    default:
      return true;
  }
}

/** The dropdown's one-line "what is this" — read off the object itself, so
 *  there is nothing to drift when a schema field is added. */
export function candidateDetail(space: ElementSpace, el: ReferenceElement): string {
  switch (space) {
    case 'attributes':
    case 'agentAttributes':
    case 'bondAttributes': {
      const a = el as Attribute;
      return a.type === 'tag' ? `tag (${a.tagOptions?.length ?? 0})${a.diagram ? ', state diagram' : ''}` : a.type;
    }
    case 'mappings':
    case 'agentMappings':
      return (el as Mapping).isAttributeToColor ? 'A→C' : 'C→A';
    case 'variables':
    case 'agentVariables': {
      const v = el as Variable;
      return `${v.kind} · ${v.dataType}`;
    }
    case 'indicators': return (el as Indicator).kind;
    case 'neighborhoods': {
      const n = el as Neighborhood;
      return `${(n.coords3d?.length ?? n.coords?.length ?? 0)} cells`;
    }
    case 'facePalettes': return `${(el as FaceLabelPalette).labels?.length ?? 0} labels`;
    case 'sprites': return (el as SpriteAsset).mimeType ?? 'sprite';
    default: return '';
  }
}

/** Capability / topology gating (D12) — the element imports ANYWAY; this is the
 *  sentence the dialog shows so the inertness is not a surprise. */
function inertWarningFor(model: CAModel, space: ElementSpace): string | undefined {
  switch (space) {
    case 'bondAttributes':
      return resolveMaxBonds(model.centerBased) > 0
        ? undefined
        : 'inert until the Bonds capability is on (Properties › Agents › Capability profile)';
    case 'agentAttributes':
    case 'agentMappings':
    case 'agentVariables':
      return model.topologyMode?.agents
        ? undefined
        : 'inert until the Bond-Graph Agents layer is on (Properties › Setup › Layers)';
    case 'facePalettes':
    case 'facePatterns':
      return model.variegatedCells?.enabled
        ? undefined
        : 'inert until Variegated Cells is on (Properties › Setup › Extensions)';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// planImport
// ---------------------------------------------------------------------------

function firstResolve(model: CAModel, id: string, keySpaces: ReferenceKeySpace[]) {
  for (const ks of keySpaces) {
    const hit = resolveElement(model, id, ks);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Work out, per referenced element, whether the TARGET model already has it and
 * — when it does not — what the user's options are.
 *
 * The defs are cloned here (fresh ids + the node migrations) so the plan carries
 * exactly the defs the rewrite will operate on. Cancelling costs nothing: the
 * clone is dropped and nothing was dispatched.
 */
export function planImport(file: MacroFile, model: CAModel): ImportPlan {
  // --- 1. Clone every def, then retarget the nested macro instances -------
  const { owner: _placed, ...macro } = file.macroDef; // on a canvas it is a macro, whatever it was
  const rawDefs: MacroDef[] = [macro, ...(file.macroDefs ?? [])];
  const defIdMap = new Map<string, string>();
  const cloned = rawDefs.map(d => {
    const c = cloneMacroWithFreshIds(d);
    defIdMap.set(d.id, c.id);
    return c;
  });
  // F1 — a `macro` instance inside a def still names the OLD def id; the clone
  // only retargets `macroInput`/`macroOutput` boundary nodes at their own def.
  const source = repairDiagrams({ ...bundleAsModel(file.references ?? {}), macroDefs: cloned.map(d => remapNestedMacroRefs(d, defIdMap)) }).model;
  const defs = source.macroDefs;

  // --- 2. Collect the references against the FILE's own bundle -------------
  // Resolving against a bundle-shaped model gives, in one pass: which ids the
  // file carries, which it does not, the space each carried element belongs to,
  // and the closure metadata the dialog shows ("pulled in by X → Y").
  const collected = collectMacroReferences(defs, source);

  const rows: ImportRow[] = [];
  const resolved: ResolvedReference[] = [];
  const seen = new Set<string>();

  const addRow = (
    id: string, space: ElementSpace, element: ReferenceElement | undefined,
    meta: Pick<CollectedReference, 'directFrom' | 'directCount' | 'requiredBy' | 'requiredVia' | 'bytes'>,
    clash: boolean,
    blockedReason?: string,
  ) => {
    const name = (element as { name?: string } | undefined)?.name || id;
    const candidates: RemapCandidate[] = element
      ? modelListFor(model, space)
        .filter(t => compatible(space, element, t))
        .map(t => ({ id: t.id, name: (t as { name?: string }).name || t.id, detail: candidateDetail(space, t) }))
      : [];
    const lower = name.trim().toLowerCase();
    const suggestion = candidates.find(c => c.name === name) ?? candidates.find(c => c.name.trim().toLowerCase() === lower);
    rows.push({
      id, space, name, element, carried: !!element,
      // A diagram that lacks some of the states is offered, but not chosen for the user.
      action: element ? (suggestion && lostPlaces(element, modelListFor(model, space).find(t => t.id === suggestion.id)!).length === 0 ? 'remap' : 'new') : 'discard',
      remapTargetId: suggestion?.id,
      candidates,
      suggestionId: suggestion?.id,
      directFrom: meta.directFrom, directCount: meta.directCount,
      requiredBy: meta.requiredBy, requiredVia: meta.requiredVia, bytes: meta.bytes, clash,
      inertWarning: element ? inertWarningFor(model, space) : undefined,
      blockedReason,
    });
  };

  for (const ref of collected.refs) {
    seen.add(ref.id);
    // Already in the target ⇒ resolved. Not a row (D10) — which is what makes a
    // re-import into the source model a provable no-op.
    const inTarget = firstResolve(model, ref.id, ref.keySpaces);
    if (inTarget && (!ref.element || isSameElement(ref.space!, ref.element, inTarget.space, inTarget.element))) {
      resolved.push({ id: ref.id, name: (inTarget.element as { name?: string }).name || ref.id, space: inTarget.space, element: ref.element });
      continue;
    }
    const space = ref.space ?? DEFAULT_SPACE[ref.keySpaces[0] ?? 'attribute'];
    const blocked = ref.element
      ? undefined
      : ref.keySpaces.includes('preset')
        ? 'presets export separately as .gcapreset — this reference will dangle'
        : 'not carried by this file — this reference will dangle';
    addRow(ref.id, space, ref.element, ref, !!inTarget, blocked);
  }

  // A hand-edited file may carry an element nothing in the subgraph names. It is
  // still an element the user may want, so it gets a row rather than vanishing.
  for (const space of Object.keys(file.references ?? {}) as BundleSpace[]) {
    for (const el of modelListFor(source, space)) {
      if (seen.has(el.id)) continue;
      seen.add(el.id);
      const here = modelListFor(model, space).find(t => t.id === el.id);
      if (here && isSameElement(space, el, space, here)) {
        resolved.push({ id: el.id, name: (el as { name?: string }).name || el.id, space, element: el });
        continue;
      }
      addRow(el.id, space, el, { directFrom: [], directCount: 0, requiredBy: [], requiredVia: [], bytes: 0 }, !!here);
    }
  }

  // What only elements that are here already need is not a question.
  const needed = neededRows(rows.map(r => ({ ...r, action: r.element ? 'new' as const : r.action })));
  return { macroName: file.macroDef.name || file.name, defs, source, rows: rows.filter(r => needed.has(r.id)), resolved, origin: file.origin };
}

/** Is the element of the model the one the file means, edited since perhaps, or just another
 *  with the same id? (Ids of models written by a script are plain words.) */
function isSameElement(space: ElementSpace, el: ReferenceElement, itsSpace: ElementSpace, its: ReferenceElement): boolean {
  if (space !== itsSpace || !compatible(space, el, its)) return false;
  const a = (el as Attribute).tagOptions ?? [], b = (its as Attribute).tagOptions ?? [];
  return a.length === 0 || b.length === 0 || optionsOnto(el as Attribute, its as Attribute).toNew.some(i => i >= 0);
}

/** The rows that something needs which does come in: a formula of a diagram that stays out
 *  needs no neighborhood. */
export function neededRows(rows: readonly ImportRow[]): Set<string> {
  const needed = new Set<string>(rows.filter(r => r.directCount > 0 || r.requiredBy.length === 0).map(r => r.id));
  // The set grows while it is walked.
  for (const id of needed) {
    if (rows.find(r => r.id === id)?.action !== 'new') continue;
    for (const r of rows) if (r.requiredBy.includes(id)) needed.add(r.id);
  }
  return needed;
}

// ---------------------------------------------------------------------------
// Remap warnings the DIALOG shows live (they depend on the chosen target)
// ---------------------------------------------------------------------------

/** Where the options of a carried tag are in the tag that takes its place: the same state if
 *  both have it, else the same name. -1 = nowhere. */
function optionsOnto(source: Attribute, target: Attribute): { toNew: number[]; unmatched: string[] } {
  const toNew = (source.tagOptions ?? []).map((name, i) => {
    const state = source.diagram?.states[i]?.id;
    const same = state === undefined ? -1 : target.diagram?.states.findIndex(s => s.id === state) ?? -1;
    return same >= 0 ? same : (target.tagOptions ?? []).indexOf(name);
  });
  return { toNew, unmatched: (source.tagOptions ?? []).filter((_, i) => toNew[i]! < 0) };
}

/** The same for all states and groups of its diagram. One without a counterpart becomes '',
 *  which every place that names it reports. */
function elementsOnto(source: Attribute, target: Attribute): ElementIds {
  const { toNew } = optionsOnto(source, target), d = target.diagram;
  return new Map([
    ...(source.diagram?.states ?? []).map((s, i) => [s.id, d?.states[toNew[i]!]?.id ?? ''] as const),
    ...(source.diagram?.groups ?? []).map(g => [g.id, (d?.groups.find(x => x.id === g.id) ?? d?.groups.find(x => x.name === g.name))?.id ?? ''] as const),
  ]);
}

/** Tag options that exist in the source element but NOT in the remap target —
 *  every stored index naming one of them is left as-is and reported (D8). */
export function unmatchedTagOptions(source: ReferenceElement, target: ReferenceElement): string[] {
  const a = source as Attribute, b = target as Attribute;
  return a.tagOptions && b.tagOptions ? optionsOnto(a, b).unmatched : [];
}

/** The states and groups of a carried diagram that the target's does not have. */
function lostPlaces(source: ReferenceElement, target: ReferenceElement): string[] {
  const a = source as Attribute;
  if (!a.diagram) return [];
  const onto = elementsOnto(a, target as Attribute);
  return [...unmatchedTagOptions(source, target), ...a.diagram.groups.filter(g => !onto.get(g.id)).map(g => g.name)];
}

/**
 * Everything a remap onto THIS target cannot carry over. Shown per row while the
 * user picks, and repeated in the post-import notices. Never blocks (D7/D8/D12).
 */
export function remapWarnings(space: ElementSpace, source: ReferenceElement, target: ReferenceElement): string[] {
  const out: string[] = [];
  switch (space) {
    case 'attributes':
    case 'agentAttributes':
    case 'bondAttributes': {
      const a = source as Attribute, b = target as Attribute;
      if (a.type === 'tag') {
        const missing = unmatchedTagOptions(a, b);
        const reordered = (a.tagOptions ?? []).some((o, i) => b.tagOptions?.[i] !== o);
        if (a.diagram) {
          out.push('the state diagram that is already in this model is used, not the one in the file');
          const groups = lostPlaces(a, b).filter(x => !missing.includes(x));
          if (groups.length > 0) out.push(`its diagram has no group ${groups.map(g => `“${g}”`).join(', ')}, so what names it has to be chosen again`);
        }
        if (missing.length > 0) {
          out.push(`tag options remapped by NAME — ${missing.map(m => `“${m}”`).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no counterpart and ${missing.length === 1 ? 'is' : 'are'} left as-is`);
        } else if (reordered) {
          out.push('the target’s tag options are in a different order — indices are remapped by NAME');
        }
      }
      if (a.type === 'lookupTable') {
        const dims = (x: Attribute) => (x.axes?.length ?? (x.rowKeySource || x.colKeySource ? 2 : 0));
        if (dims(a) !== dims(b)) out.push(`the target lookup table has ${dims(b)} axes, this one has ${dims(a)}`);
      }
      return out;
    }
    case 'mappings':
    case 'agentMappings': {
      // D7's mirror case: an input mapping's value outputs are keyed by PARAMETER
      // KEY, so a target declaring a different set leaves those edges stale. The
      // standing rule is DROP stale edges, never repoint them — so this warns and
      // the compile gate names what broke.
      const a = source as Mapping, b = target as Mapping;
      if (a.isAttributeToColor) return out;
      const ak = (a.parameters ?? []).map(p => p.key).sort().join('|');
      const bk = (b.parameters ?? []).map(p => p.key).sort().join('|');
      if (ak !== bk) out.push('the target declares different input-mapping parameters — wires into the removed channels will be reported by the compile gate');
      return out;
    }
    case 'neighborhoods': {
      const a = source as Neighborhood, b = target as Neighborhood;
      const have = new Set(Object.values(b.tags ?? {}));
      const missing = [...new Set(Object.values(a.tags ?? {}))].filter(t => t && !have.has(t));
      if (missing.length > 0) out.push(`the target has no tag named ${missing.map(m => `“${m}”`).join(', ')} — Get Neighbor By Tag will badge`);
      return out;
    }
    case 'facePalettes': {
      const a = source as FaceLabelPalette, b = target as FaceLabelPalette;
      const have = new Set(b.labels ?? []);
      const missing = (a.labels ?? []).filter(l => !have.has(l));
      if (missing.length > 0) out.push(`the target palette has no label ${missing.map(m => `“${m}”`).join(', ')} — stored face labels are left as-is`);
      return out;
    }
    case 'indicators': {
      const a = source as Indicator, b = target as Indicator;
      if (a.trackedValues && b.trackedValues) {
        const have = new Set(b.trackedValues);
        const missing = a.trackedValues.filter(c => !have.has(c));
        if (missing.length > 0) out.push(`the target tracks different categories — ${missing.map(m => `“${m}”`).join(', ')} not among them`);
      }
      return out;
    }
    default:
      return out;
  }
}

// ---------------------------------------------------------------------------
// applyImportPlan — the rewrite
// ---------------------------------------------------------------------------

/** `attr_0`, `attr_1`, … — the multi-attribute slots and `moveSelfToNeighbor`'s
 *  payload slots, matched exactly as the collection engine matches them. */
const SLOT_ATTR_KEY = /^attr_(\d+)$/;
const PORT_BOND_ATTR_KEY = /^_port_bondAttr_(.+)$/;
const EDGE_BOND_ATTR_HANDLE = /^(input_value_bondAttr_)(.+)$/;

function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  const first = `${base} (imported)`;
  if (!taken.has(first)) return first;
  for (let i = 2; ; i++) {
    const candidate = `${base} (imported ${i})`;
    if (!taken.has(candidate)) return candidate;
  }
}

function remapKeySource(src: LookupKeySource | undefined, idMap: Map<string, string>): LookupKeySource | undefined {
  if (!src) return src;
  if (src.kind === 'tagAttribute') {
    const next = idMap.get(src.attributeId);
    return next ? { ...src, attributeId: next } : src;
  }
  if (src.kind === 'facePalette') {
    const next = idMap.get(src.paletteId);
    return next ? { ...src, paletteId: next } : src;
  }
  return src;
}

/**
 * Rewrite an IMPORTED element's own element→element references through the id
 * map, so a sub-attribute imported alongside its parent points at the NEW parent
 * — the mirror of the closure that collected it (D5).
 */
function rewriteElementRefs(el: ReferenceElement, space: ElementSpace, idMap: Map<string, string>, to: Renaming, own: ElementIds | undefined): ReferenceElement {
  const map = (id: string | undefined) => (id ? idMap.get(id) ?? id : id);
  switch (space) {
    case 'attributes':
    case 'agentAttributes':
    case 'bondAttributes': {
      const a = { ...(el as Attribute) };
      if (a.diagram && own) a.diagram = renamedDiagram(a.diagram, own, to);
      if (a.parentGroups) a.parentGroups = a.parentGroups.map(g => to.element(a.parentAttributeId ?? '', g));
      a.parentAttributeId = map(a.parentAttributeId);
      a.neighborhoodHintId = map(a.neighborhoodHintId);
      a.valueTagAttributeId = map(a.valueTagAttributeId);
      a.rowKeySource = remapKeySource(a.rowKeySource, idMap);
      a.colKeySource = remapKeySource(a.colKeySource, idMap);
      if (a.axes) a.axes = a.axes.map(ax => ({ ...ax, source: remapKeySource(ax.source, idMap)! }));
      if (a.facePatternAssignments) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(a.facePatternAssignments)) next[k] = map(v) ?? v;
        a.facePatternAssignments = next;
      }
      return a;
    }
    case 'mappings':
    case 'agentMappings': {
      const m = { ...(el as Mapping) };
      m.linkedAttributeId = map(m.linkedAttributeId);
      if (m.parameters) m.parameters = m.parameters.map(p => ({ ...p, tagAttributeId: map(p.tagAttributeId) }));
      return m;
    }
    case 'indicators': {
      const i = { ...(el as Indicator) };
      i.linkedAttributeId = map(i.linkedAttributeId);
      return i;
    }
    case 'variables':
    case 'agentVariables': {
      const v = { ...(el as Variable) };
      v.attributeId = map(v.attributeId);
      return v;
    }
    case 'facePatterns': {
      const p = { ...(el as FacePattern) };
      p.paletteId = map(p.paletteId) ?? p.paletteId;
      return p;
    }
    default:
      return { ...(el as object) } as ReferenceElement;
  }
}

/** A carried tag whose place is taken by one of the model. */
interface TagOnto { name: string; source: Attribute; target: Attribute }

/** The file with the options of these tags as the model has them, and everything in it that
 *  holds the position of one moved along. */
function withOptionsOf(source: CAModel, tags: readonly TagOnto[]): CAModel {
  let m = source;
  for (const { source: tag, target } of tags) {
    const { toNew } = optionsOnto(tag, target), old = tag.tagOptions ?? [], options = target.tagOptions ?? [];
    // The options alone: its diagram does not come along, so nothing follows from it.
    const tagAs = (tagOptions: string[]) => (a: Attribute): Attribute => (a.id === tag.id ? { ...a, tagOptions, diagram: undefined } : a);
    const asIs = (given: CAModel, tagOptions: string[]): CAModel => ({
      ...given, attributes: given.attributes.map(tagAs(tagOptions)), agentAttributes: given.agentAttributes?.map(tagAs(tagOptions)), bondAttributes: given.bondAttributes?.map(tagAs(tagOptions)),
    });
    // What belongs to a group that is not here belongs to the states of that group.
    const onto = elementsOnto(tag, target);
    const child = (a: Attribute): Attribute => {
      const lost = a.parentAttributeId === tag.id ? (a.parentGroups ?? []).filter(g => !onto.get(g)) : [];
      if (lost.length === 0) return a;
      const states = lost.flatMap(g => optionsIn(tag.diagram!, g) ?? []).map(String);
      return { ...a, parentGroups: a.parentGroups!.filter(g => !lost.includes(g)), parentValues: [...new Set([...(a.parentValues ?? []), ...states])] };
    };
    m = asIs({ ...m, attributes: m.attributes.map(child), agentAttributes: m.agentAttributes?.map(child) }, old);
    if (old.join('\n') === options.join('\n')) continue;
    m = applyTagOptionsEdit(m, asIs(m, options), tag.id, old, {
      options, indexStable: toNew.every((ni, oi) => ni === oi || ni < 0),
      toNew: toNew.map((ni, oi) => (ni < 0 ? oi : ni)),
      fromOld: options.map((_, ni) => toNew.indexOf(ni)),
      renames: new Map(old.flatMap((name, oi) => (toNew[oi]! >= 0 && options[toNew[oi]!] !== name ? [[name, options[toNew[oi]!]!] as const] : []))),
    });
  }
  return m;
}

/**
 * Apply the user's choices: mint ids, clone the elements, and rewrite the defs
 * so every reference in them names something in the TARGET model.
 *
 * Returns both halves, so the caller dispatches ONE action carrying the final
 * ids — no read-back from state, no half-imported model.
 */
export function applyImportPlan(plan: ImportPlan, model: CAModel): AppliedImport {
  const idMap = new Map<string, string>();
  const notices: string[] = [];
  const counts = { imported: 0, remapped: 0, discarded: 0 };
  const elements: MacroReferenceBundle = {};
  const tags: TagOnto[] = [];
  /** The states, groups, arrows and exits of the file's diagrams, by the id of their tag. */
  const places = new Map<string, ElementIds>();
  const takesPlace = (name: string, source: ReferenceElement, target: ReferenceElement): void => {
    const a = source as Attribute, b = target as Attribute;
    if (a.type !== 'tag' || b.type !== 'tag') return;
    tags.push({ name, source: a, target: b });
    places.set(a.id, elementsOnto(a, b));
    const { unmatched } = optionsOnto(a, b);
    if (unmatched.length > 0) notices.push(`${name} → ${b.name || b.id}: ${unmatched.map(o => `“${o}”`).join(', ')} left as stored (no counterpart in the target’s options)`);
  };
  for (const r of plan.resolved) {
    const target = r.element && modelListFor(model, r.space).find(t => t.id === r.id);
    if (target) takesPlace(r.name, r.element!, target);
  }
  /** Names already taken in each target space, so an import-as-new never
   *  silently shadows an element the user declined to remap onto. */
  const takenNames = new Map<ElementSpace, Set<string>>();
  const namesFor = (space: ElementSpace) => {
    let s = takenNames.get(space);
    if (!s) {
      s = new Set(modelListFor(model, space).map(e => (e as { name?: string }).name ?? ''));
      takenNames.set(space, s);
    }
    return s;
  };

  // --- Pass 0: decide every final id BEFORE anything is rewritten ---------
  const needed = neededRows(plan.rows);
  const staged: { row: ImportRow; id: string; name: string }[] = [];
  for (const row of plan.rows) {
    if (!needed.has(row.id)) continue;
    if (row.action === 'new' && row.element) {
      const names = namesFor(row.space);
      const name = uniqueName((row.element as { name?: string }).name ?? row.id, names);
      names.add(name);
      const id = newId(row.space.replace(/s$/, '').toLowerCase()); // many in one go: they must not meet
      idMap.set(row.id, id);
      const { diagram } = row.element as Attribute;
      if (diagram) places.set(row.id, freshElementIds(diagram));
      staged.push({ row, id, name });
      counts.imported++;
    } else if (row.action === 'remap' && row.remapTargetId && row.element) {
      idMap.set(row.id, row.remapTargetId);
      counts.remapped++;
      const target = modelListFor(model, row.space).find(t => t.id === row.remapTargetId);
      if (target) {
        for (const w of remapWarnings(row.space, row.element, target)) {
          notices.push(`${row.name} → ${(target as { name?: string }).name ?? row.remapTargetId}: ${w}`);
        }
        takesPlace(row.name, row.element, target);
      }
    } else {
      // Discard — the id is deliberately absent from `idMap`, so it survives the
      // rewrite untouched and dangles exactly as it does today. Unless the model has
      // something else under that id, which the macro must not take for it.
      if (row.clash) idMap.set(row.id, `${row.id}_discarded`);
      counts.discarded++;
    }
  }
  const to: Renaming = { id: id => idMap.get(id) ?? id, element: (attributeId, id) => places.get(attributeId)?.get(id) ?? id };

  // --- Pass 0a: positions in the options of a tag, while the ids are still the file's ---
  const file = withOptionsOf({ ...plan.source, macroDefs: plan.defs }, tags);

  // --- Pass 0b: the imported elements' OWN references ---------------------
  for (const { row, id, name } of staged) {
    const space = row.space as BundleSpace;
    // DEEP clone — the element came out of a parsed file, and must share nothing with it.
    const el = JSON.parse(JSON.stringify(modelListFor(file, space).find(e => e.id === row.id))) as ReferenceElement;
    const list = (elements[space] ??= []) as ReferenceElement[];
    list.push(rewriteElementRefs({ ...(el as object), id, name } as ReferenceElement, space, idMap, to, places.get(row.id)));
  }

  // --- Pass 1/2: config VALUES and config KEYS ---------------------------
  const rewriteNode = (n: GraphNode): GraphNode => {
    const cfg = n.data?.config as Record<string, unknown> | undefined;
    if (!cfg) return n;
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(cfg)) {
      // Pass 2 — the id lives in the KEY. Rename it, preserve the value.
      const bond = PORT_BOND_ATTR_KEY.exec(key);
      if (bond) {
        const mapped = idMap.get(bond[1] ?? '');
        if (mapped) { next[`_port_bondAttr_${mapped}`] = value; changed = true; continue; }
        next[key] = value;
        continue;
      }
      // Pass 1 — a plain id-valued key.
      if (typeof value === 'string' && (REFERENCE_KEYS[key] || SLOT_ATTR_KEY.test(key))) {
        const mapped = idMap.get(value);
        if (mapped) { next[key] = mapped; changed = true; continue; }
      }
      next[key] = value;
    }
    if (n.data.nodeType === 'isInState') {
      const state = to.element(String(cfg.attributeId), String(cfg.stateId));
      if (state !== cfg.stateId) { next.stateId = state; changed = true; }
    }
    return changed ? { ...n, data: { ...n.data, config: next as GraphNode['data']['config'] } } : n;
  };

  // --- Pass 3: EDGE HANDLES ---------------------------------------------
  const rewriteEdge = (e: GraphEdge): GraphEdge => {
    const m = EDGE_BOND_ATTR_HANDLE.exec(e.targetHandle ?? '');
    if (!m) return e;
    const mapped = idMap.get(m[2] ?? '');
    return mapped ? { ...e, targetHandle: `${m[1]}${mapped}` } : e;
  };

  const travels = new Set(staged.map(x => x.row.id));
  const defs = defsWithDiagramsOf(file.macroDefs, id => travels.has(id)).map(d => {
    const def = { ...d, nodes: d.nodes.map(rewriteNode), edges: d.edges.map(rewriteEdge) };
    return d.owner ? ownedByCopy(def, to.id(d.owner.attributeId), places.get(d.owner.attributeId)!) : def;
  });

  return { defs, elements, notices, counts };
}

/**
 * True when the plan needs the USER — i.e. at least one row where more than one
 * outcome is possible (D10).
 *
 * A row for a reference the file does NOT carry offers only Discard, so a file
 * made entirely of those (every pre-M1 `.gcamacro`, the four shipped ones
 * included) opens no dialog and imports on exactly the path it always did,
 * dangling ids and amber badges and all. Such rows are still SHOWN once the
 * dialog is open for something else, so the user learns why a node arrived
 * unwired — they just never open it on their own.
 */
export function planNeedsDialog(plan: ImportPlan): boolean {
  return plan.rows.some(r => r.carried);
}
