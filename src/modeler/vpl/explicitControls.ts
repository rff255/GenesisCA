/**
 * EXPLICIT CONTROLS — the ONE definition of what a macro author may promote to a
 * named control on the closed instance, what widget it renders as, what options
 * it offers, and WHERE its value is written.
 *
 * The structural bet of the feature (D1): a control is a **REMOTE CONTROL, not a
 * copy**. It stores `{ nodeId, configKey }` and reads/writes
 * `def.nodes[k].data.config[key]` live, so there is exactly ONE storage location
 * — "change either side, the other shows it" is true by construction and **no
 * compiler learns the feature exists**.
 *
 * Two consequences this module exists to enforce:
 *
 *  1. **The widget kind is DERIVED, never stored** (D2). `setAttribute`'s value
 *     widget flips bool↔tag↔number with the picked attribute and `statement`'s
 *     operands flip with `compareType`; a stored kind would show the wrong
 *     editor and write a wrong-typed value with no error anywhere.
 *  2. **DUAL CONSUMPTION** — the `buildCensusPorts` / `buildBondAttrPorts` /
 *     `buildInputParamPorts` / `applyLookupAxisPorts` discipline. `CaNode`
 *     CALLS `inlineWidgetFor` for its own inline port widgets, so the widget an
 *     instance control renders and the widget the node renders cannot drift.
 *
 * Dependency direction: this module imports `effectivePorts`, the registry,
 * `graphState` and `attributeScope`. **NOTHING under `compiler/` imports it** —
 * a control is metadata beside `nodes`/`edges` and never reaches an emitter.
 */

import type { PortDef, NodeConfig } from './types';
import type { DragLimits } from './widgets/numberDrag';
import { handleId } from './types';
import type { CAModel, MacroDef, MacroControl, MacroInterfaceGroup, ControlTarget, GraphNode, Attribute } from '../../model/types';
import { getNodeDef } from './nodes/registry';
import { getEffectivePorts } from './effectivePorts';
import { getActiveGraphKind, displayNodeLabel } from './graphState';
import { cellFieldAttrsOf, cellAttrsOf } from '../../model/attributeScope';
import { offeredBondAttrs } from '../../model/agentSettings';
import { censusAttributes } from './compiler/censusExpand';
import { indicatorScalarBlocker } from '../../model/indicatorValue';
import { categoryChoice } from '../../model/indicatorCategory';
import { modelAttrWriteBlocker, WHOLE_MODEL_ROOTS } from './compiler/modelAttrWrites';
import { typeDisplayName } from '../../model/typeLabels';
import { CURRENT_VIEWER_SENTINEL } from './nodes/SetCellLooksNode';
import { readColorScaleStopsRaw, writeColorScaleStops, type ColorScaleStop } from './nodes/ColorScaleNode';
import {
  readCategoricalEntries, readCategoricalDefault, writeCategoricalPalette, type CategoricalEntry,
} from './nodes/CategoricalColorNode';
import { readColorConstant, writeColorConstant } from './nodes/GetColorConstantNode';
import { vectorPortDims } from './compiler/vectorAttr';
import { MULTI_ATTR_SET_TYPES, resolveSlotAttr } from './compiler/multiAttrExpand';
import { INTERPOLATION_METHODS } from './nodes/interpolationMethods';
import { FORMULA_NODE_TYPES } from './compiler/expression/parser';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ControlWidgetKind =
  | 'number' | 'bool' | 'tag' | 'glyph'                    // class A (inline port widgets)
  | 'select' | 'checkbox' | 'text' | 'textarea' | 'color'  // class B (scalar config keys)
  | 'element'                                              // class C (model-element pickers, P4)
  | 'facet';                                               // class D (multi-key editors, D11)

export type ControlClass = 'A' | 'B' | 'C' | 'D';

export interface ControlOption {
  value: string;
  label: string;
  /** rendered as an UNSELECTABLE row (`getIndicator`'s frequency-shaped and
   *  spatial indicators, which are listed with their reason rather than omitted
   *  — omitting them is what made that node look broken on agent/GRA models). */
  disabled?: boolean;
  /** the option's own tooltip — carries `disabled`'s reason. */
  title?: string;
}

/** ONE eligible parameter of ONE node — what pick mode offers. */
export interface ControlKeyDescriptor {
  /** `''` for a class-D FACET row, whose address is `facet` instead. */
  configKey: string;
  /** class D only — the multi-key editor this row binds (D11). */
  facet?: string;
  /** the parameter's own label — the default control name and the pick-mode row text */
  label: string;
  kind: ControlWidgetKind;
  klass: ControlClass;
  options?: ReadonlyArray<ControlOption>;
  /** class A only: the port is WIRED inside the macro (D2) — offered, but the
   *  control will render disabled with that reason. */
  wired?: boolean;
}

/** The fully-resolved WRITE ADDRESS of a control. ⚠ `defId` may be a NESTED def
 *  when the control is chained (D4) — the write does NOT necessarily land in the
 *  def that owns the control.
 *
 *  A FACET target sets `facet` and leaves `configKey` empty: it addresses a
 *  whole multi-key editor, whose keys are written by the node's OWN writer
 *  rather than one at a time (D11). */
export interface ResolvedTarget { defId: string; nodeId: string; configKey: string; facet?: string }

export type ControlBlock =
  | 'orphan-node'      // the target node was deleted inside the macro
  | 'orphan-key'       // the key no longer exists on that node
  | 'orphan-control'   // the nested macro's control this points at was removed
  | 'orphan-def'       // the nested macro def itself is gone
  | 'cycle'            // circular chain (or the depth cap)
  | 'wired'            // the bound port is wired inside the macro
  | 'scope-open';      // the owning def is the currently-open scope (R7)

/** What the instance renders. `null` is NEVER returned — an unresolvable control
 *  comes back with `block` set so it can be shown DISABLED WITH ITS REASON
 *  (D8: report, never drop). */
export interface ControlDescriptor {
  kind: ControlWidgetKind;
  value: string;
  label: string;
  options?: ReadonlyArray<ControlOption>;
  /** `number`: what dragging the field keeps to. */
  limits?: DragLimits;
  /** class D only, and only when NOT blocked: the multi-key editor's whole
   *  value, parsed by the node's OWN reader (D11). `value` stays `''` — a
   *  gradient has no one string. */
  facet?: FacetValue;
  resolved: ResolvedTarget | null;
  block?: ControlBlock;
  reason?: string;
}

/** The user-facing sentence for each block reason. ONE table so the resolver,
 *  the instance rendering and the harness cannot disagree. */
export const CONTROL_BLOCK_REASON: Readonly<Record<ControlBlock, string>> = {
  'orphan-node': 'its target node was deleted inside the macro',
  'orphan-key': 'the parameter it points at no longer exists',
  'orphan-control': "the macro's control this points at was removed",
  'orphan-def': 'the nested macro it points into no longer exists',
  'cycle': 'circular reference',
  'wired': 'wired inside the macro',
  'scope-open': 'the macro is open for editing — edit it there',
};

/**
 * The block reasons the closed instance ROLLS UP onto its amber badge.
 *
 * The BROKEN ones only. `wired` and `scope-open` are deliberate, legitimate,
 * self-explaining states (a wired parameter is driven by a wire, which is how
 * macros are normally built; `scope-open` lasts exactly as long as the macro is
 * open) — badging them would fire the "something is wrong" signal on a healthy
 * model, which is the noise the enabled-control doctrine exists to prevent.
 * Both still render DISABLED WITH THEIR REASON on the row itself, which is the
 * surfacing they need.
 *
 * ONE definition so the badge, the harness and any later consumer agree.
 */
export const CONTROL_BLOCK_NEEDS_ATTENTION: ReadonlySet<ControlBlock> = new Set<ControlBlock>([
  'orphan-node', 'orphan-key', 'orphan-control', 'orphan-def', 'cycle',
]);

/** Mirrors `expandMacros`' depth-20 guard and `MAX_MACRO_DEPTH`. */
export const CONTROL_MAX_CHAIN_DEPTH = 20;

// ---------------------------------------------------------------------------
// Groups — the ONE interface ordering (D5 / D5b / F8)
// ---------------------------------------------------------------------------

/**
 * ═══ THE ORDERING AUTHORITY (D5b) ═══
 *
 * A macro's interface is ONE FLAT ORDERED LIST of controls and group
 * SEPARATORS, and **membership is POSITIONAL**: a control belongs to whichever
 * separator it sits under, up to the next one. Controls above the first
 * separator are ungrouped.
 *
 * That list is not stored as a list. It is DERIVED, by `interfaceRows`, from
 * two orthogonal facts that between them cannot drift:
 *
 *   • **the `controls` array ORDER** — the order within each bucket;
 *   • **the `groups` array ORDER** — the order of the separators;
 *   • `MacroControl.groupId` — the BOUNDARY MARKER saying which bucket a
 *     control is in. It is not a second copy of the order (order and
 *     membership are different questions); it is the compact encoding of where
 *     the boundaries fall.
 *
 * The invariant that makes "position ⇔ membership" a bijection: **every edit
 * builder leaves `controls` in CANONICAL form** (ungrouped head first, then
 * each group's members contiguously, in `groups` order) — which is exactly
 * what `interfaceRows` emits, so a round trip through
 * `interfaceRows → reorderInterface` is the identity. The user never picks a
 * group from a dropdown; a drag writes the new position AND the `groupId` the
 * position implies, in one builder call.
 *
 * PORTS are deliberately NOT part of this list. A group's only visible form is
 * a box around CONTROL rows on the closed instance, and a handle cannot live
 * in a box — so `exposedInputs` / `exposedOutputs` get a plain drag reorder of
 * their own (which is what the handle order was always for) and carry no
 * `groupId` at all.
 */

/** One row of the flat interface list — a group SEPARATOR or a member. */
export type InterfaceRow<T> =
  | { rowId: string; kind: 'group'; group: MacroInterfaceGroup }
  | { rowId: string; kind: 'item'; item: T };

/** Row-id namespaces. Prefixed so a control id can never collide with a group
 *  id in the one flat `order` array a reorder hands back. */
export const ifaceGroupRowId = (groupId: string): string => `g:${groupId}`;
export const ifaceItemRowId = (itemId: string): string => `i:${itemId}`;

/**
 * THE flat interface list: **the ungrouped head first, then each group's
 * SEPARATOR followed by its members**, in `groups` order.
 *
 * ONE partition, consumed three ways — the boundary editor's drag list, the
 * closed instance's sections (`groupSections`) and the plain member order
 * (`orderByGroup`) are all built from this call, so they cannot disagree.
 *
 * **EVERY live group emits a separator row, including an EMPTY one** — that is
 * what gives a freshly-added group a position to be dragged to, and a place to
 * drop the first control into.
 *
 * A member whose `groupId` names no LIVE group counts as ungrouped, so a
 * deleted group degrades gracefully (and the next reorder clears the dead key
 * for good). It is a TOTAL partition — every member lands in exactly one
 * bucket — which is what guarantees the member SET is identical before and
 * after (the invariant tier H asserts).
 */
export function interfaceRows<T extends { groupId?: string }>(
  items: readonly T[],
  groups: readonly MacroInterfaceGroup[],
  idOf?: (item: T) => string,
): InterfaceRow<T>[] {
  const live = new Set(groups.map(g => g.id));
  const row = (item: T): InterfaceRow<T> =>
    ({ rowId: ifaceItemRowId(idOf ? idOf(item) : ''), kind: 'item', item });
  const out: InterfaceRow<T>[] = items.filter(i => !i.groupId || !live.has(i.groupId)).map(row);
  for (const g of groups) {
    out.push({ rowId: ifaceGroupRowId(g.id), kind: 'group', group: g });
    for (const i of items) if (i.groupId === g.id) out.push(row(i));
  }
  return out;
}

/**
 * The members of `interfaceRows`, separators dropped — i.e. THE canonical
 * member order. Derived from the one partition rather than re-deriving it, so
 * "what the editor drags" and "what the array holds" are the same sequence.
 */
export function orderByGroup<T extends { groupId?: string }>(
  items: readonly T[],
  groups: readonly MacroInterfaceGroup[],
): T[] {
  const out: T[] = [];
  for (const r of interfaceRows(items, groups)) if (r.kind === 'item') out.push(r.item);
  return out;
}

/**
 * Read a REORDERED flat list back into `{ items, groups }` — the inverse of
 * `interfaceRows`, and the whole of the positional model in eight lines.
 *
 * Scanning top to bottom, the "current group" is the last separator seen (`''`
 * before the first one), and every member is stamped with it. So:
 *
 *   • dragging a control under a separator JOINS that group;
 *   • dragging it above the first separator UN-groups it;
 *   • dragging a SEPARATOR moves the separator ALONE, and whatever now falls
 *     under it becomes its members. **That is deliberate**: it is the one rule
 *     the whole model rests on ("what sits under a separator belongs to it"),
 *     it makes "drag the header up over two controls to capture them" a
 *     natural gesture, and the alternative (a separator carries its members)
 *     would need a second rule AND would make capturing impossible.
 *
 * The output is CANONICAL by construction — each group's members come out
 * contiguously, in the order they appeared — so the array it produces round
 * trips through `interfaceRows` unchanged.
 *
 * A row id `order` does not name is APPENDED in its existing relative order
 * (defensive: an `order` computed against a stale render can only misplace,
 * never DROP — "report, never drop" applied to the author's own interface).
 */
export function reorderInterface<T extends { groupId?: string }>(
  items: readonly T[],
  groups: readonly MacroInterfaceGroup[],
  idOf: (item: T) => string,
  order: readonly string[],
): { items: T[]; groups: MacroInterfaceGroup[] } {
  const rows = interfaceRows(items, groups, idOf);
  const byId = new Map(rows.map(r => [r.rowId, r] as const));
  const seq: InterfaceRow<T>[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const r = byId.get(id);
    if (r && !seen.has(id)) { seq.push(r); seen.add(id); }
  }
  for (const r of rows) if (!seen.has(r.rowId)) seq.push(r);

  let cur = '';
  const nextItems: T[] = [];
  const nextGroups: MacroInterfaceGroup[] = [];
  for (const r of seq) {
    if (r.kind === 'group') { cur = r.group.id; nextGroups.push(r.group); }
    else nextItems.push(withGroup(r.item, cur));
  }
  return { items: nextItems, groups: nextGroups };
}

/** One rendered section of a macro's interface: an optional group header plus
 *  the members under it. The leading section (`group: undefined`) is the
 *  ungrouped head. */
export interface InterfaceSection<T> { group?: MacroInterfaceGroup; items: T[] }

/**
 * `interfaceRows`, sliced into the SECTIONS the closed instance draws — each
 * one a collapsible group box, the leading one the always-visible ungrouped
 * head.
 *
 * Deliberately built BY CALLING `interfaceRows` and cutting at its separator
 * rows, rather than by re-deriving the order: the instance's rendering and the
 * editor's drag list must be the SAME sequence, and the only way to guarantee
 * that is for both to come from the one call.
 *
 * **An EMPTY group emits NO section.** A box with a chevron that reveals
 * nothing is precisely the enabled control the doctrine forbids; the empty
 * group is still a real, draggable separator in the EDITOR, which is where it
 * means something.
 *
 * A member naming a DEAD group counts as ungrouped, for the same reason as in
 * `interfaceRows` — it was already placed in the head.
 */
export function groupSections<T extends { groupId?: string }>(
  items: readonly T[],
  groups: readonly MacroInterfaceGroup[],
): InterfaceSection<T>[] {
  const out: InterfaceSection<T>[] = [];
  // Held back until it has its FIRST member, which is what drops an empty group.
  let pending: InterfaceSection<T> = { items: [] };
  for (const r of interfaceRows(items, groups)) {
    if (r.kind === 'group') { pending = { group: r.group, items: [] }; continue; }
    if (pending.items.length === 0) out.push(pending);
    pending.items.push(r.item);
  }
  return out;
}

/**
 * Set (or, with `''`, CLEAR) a member's group.
 *
 * Clearing DELETES the key rather than storing `groupId: ''` — "ungrouped" is
 * the ABSENT state (invariant 8: absent ⇒ today's files, exactly), so a port
 * that never had a group and one that was un-grouped must serialize the same.
 * Returns the SAME reference when there is nothing to change (the migration
 * convention), so a no-op edit cannot churn React identities.
 */
export function withGroup<T extends { groupId?: string }>(item: T, groupId: string): T {
  if (groupId) return item.groupId === groupId ? item : { ...item, groupId };
  if (item.groupId === undefined) return item;
  const { groupId: _drop, ...rest } = item;
  return rest as T;
}

// ---------------------------------------------------------------------------
// The interface editor's SEMANTICS — pure, so the harness drives the SHIPPED
// code and not a copy of it (the `inlineWidgetFor` extraction precedent, P1.3)
// ---------------------------------------------------------------------------

/** ONE authoring edit. Ids are minted by the CALLER, so every builder here is
 *  deterministic and testable. */
export type InterfaceEdit =
  | { kind: 'control-add'; control: MacroControl }
  | { kind: 'control-rename'; controlId: string; name: string }
  | { kind: 'control-remove'; controlId: string }
  | { kind: 'control-rebind'; controlId: string; target: ControlTarget }
  /** The whole flat interface list, reordered — `order` is ROW ids
   *  (`ifaceGroupRowId` / `ifaceItemRowId`). Membership AND group order both
   *  fall out of the new positions (D5b). */
  | { kind: 'control-reorder'; order: string[] }
  /** One side's handle order — plain `portId`s, no groups involved. */
  | { kind: 'port-reorder'; side: 'in' | 'out'; order: string[] }
  | { kind: 'group-add'; group: MacroInterfaceGroup }
  | { kind: 'group-rename'; groupId: string; name: string }
  | { kind: 'group-remove'; groupId: string };

/**
 * THE authoring semantics: one edit → the `changes` object for exactly ONE
 * `updateMacro` (D6 — build the whole array first; never dispatch twice).
 *
 * Three rules the whole feature rests on, enforced HERE so the editor cannot
 * express anything else:
 *
 *  1. **RE-BINDING PRESERVES `id` / `name` / `groupId`.** Only `target` moves. A
 *     fresh id would strand every CHAINED target naming this control — the same
 *     reason `MacroPort.portId` is preserved across clones.
 *  2. **A REORDER writes position AND membership together** (D5b), leaving the
 *     `controls` array canonical, so the flat list the author sees is exactly
 *     the array that is stored. A PORT reorder moves the handles and **touches
 *     NO edge** — every consumer matches by `portId` (F8), so the portId SET is
 *     unchanged and `def.edges` comes back `===`.
 *  3. **Deleting a group MERGES its members into the PREVIOUS section; it
 *     deletes NOTHING.** Under positional membership that is exactly "the
 *     separator was removed, so what was under it now falls under the one
 *     above" — the members do not move a single row. Destroying the author's
 *     controls on a mis-click is what "report, never drop" forbids.
 *
 * An array that would end up EMPTY comes back as `undefined`, so removing the
 * last control (or group) restores the pristine record shape — `stringifyCompact`
 * drops an undefined property and `cloneMacroWithFreshIds`' conditional spread
 * then clones with no key at all (invariant 8).
 */
export function applyInterfaceEdit(def: MacroDef, edit: InterfaceEdit): Partial<MacroDef> {
  const controls = def.controls ?? [];
  const groups = def.groups ?? [];
  const packC = (next: MacroControl[]): Partial<MacroDef> => ({ controls: next.length ? next : undefined });

  switch (edit.kind) {
    case 'control-add':
      return packC([...controls, edit.control]);
    case 'control-rename':
      return packC(controls.map(c => (c.id === edit.controlId ? { ...c, name: edit.name } : c)));
    case 'control-remove':
      return packC(controls.filter(c => c.id !== edit.controlId));
    case 'control-rebind':
      // Rule 1 — `target` only.
      return packC(controls.map(c => (c.id === edit.controlId ? { ...c, target: edit.target } : c)));
    case 'control-reorder': {
      // Rule 2 — ONE builder writes the new order, the new membership and (if a
      // separator moved) the new section order, all read off the flat list.
      const next = reorderInterface(controls, groups, c => c.id, edit.order);
      const groupOrderMoved = next.groups.length !== groups.length
        || next.groups.some((g, i) => g.id !== groups[i]?.id);
      return {
        ...packC(next.items),
        ...(groupOrderMoved ? { groups: next.groups.length ? next.groups : undefined } : {}),
      };
    }
    case 'port-reorder': {
      // Rule 2, the handle half. Re-keyed by `portId`, so `def.edges` is never
      // read, let alone written (F8).
      const field = edit.side === 'in' ? 'exposedInputs' : 'exposedOutputs';
      const cur = def[field];
      const byId = new Map(cur.map(p => [p.portId, p] as const));
      const seen = new Set<string>();
      const next = edit.order.flatMap(pid => {
        const p = byId.get(pid);
        if (!p || seen.has(pid)) return [];
        seen.add(pid);
        return [p];
      });
      // A port `order` does not name keeps its place at the end — misplace,
      // never drop.
      for (const p of cur) if (!seen.has(p.portId)) next.push(p);
      return { [field]: next };
    }
    case 'group-add':
      // Appended ⇒ a new separator at the BOTTOM of the flat list, empty, ready
      // to be dragged up over the controls it should capture.
      return { groups: [...groups, edit.group] };
    case 'group-rename':
      return { groups: groups.map(g => (g.id === edit.groupId ? { ...g, name: edit.name } : g)) };
    case 'group-remove': {
      // Rule 3 — the separator goes; its members fall under the one ABOVE it
      // (or become ungrouped when it was the first). Canonical order is
      // preserved exactly, so not one control changes row.
      const idx = groups.findIndex(g => g.id === edit.groupId);
      if (idx < 0) return {};
      const into = idx > 0 ? groups[idx - 1]!.id : '';
      const nextGroups = groups.filter(g => g.id !== edit.groupId);
      const merged = controls.map(c => (c.groupId === edit.groupId ? withGroup(c, into) : c));
      return {
        groups: nextGroups.length ? nextGroups : undefined,
        ...(merged.length ? { controls: orderByGroup(merged, nextGroups) } : { controls: undefined }),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// The closed instance's per-INSTANCE collapse state
// ---------------------------------------------------------------------------

/**
 * Which group boxes this ONE instance has collapsed.
 *
 * On the instance NODE's config, not on the def — two linked instances share a
 * `macroDefId` but never a node config, so each collapses independently, which
 * is what "per instance" means.
 *
 * COMPILER-INVISIBLE by the documented convention (`_namesExpanded` / `_exprW`):
 * `_`-prefixed and neither `_port_*` nor `_varName_*`, so accessor-CSE's purity
 * filter drops it; `expandMacros` reads only `macroDefId`, so no emitter can
 * see it either. It is additionally in `DISPLAY_ONLY_KEYS`, so a control can
 * never bind it.
 *
 * Stored as a comma-joined id list because `NodeConfig` is scalars-only.
 */
export const CTL_COLLAPSED_KEY = '_ctlCollapsed';

export function collapsedGroupIds(config: NodeConfig): Set<string> {
  const raw = config[CTL_COLLAPSED_KEY];
  if (typeof raw !== 'string' || !raw) return new Set();
  return new Set(raw.split(',').filter(Boolean));
}

/** The next `_ctlCollapsed` value with `groupId` flipped. `''` when nothing is
 *  collapsed, so an all-expanded instance stores the pristine empty string
 *  rather than accumulating a key that means nothing. */
export function toggleCollapsedGroup(config: NodeConfig, groupId: string): string {
  const set = collapsedGroupIds(config);
  if (set.has(groupId)) set.delete(groupId);
  else set.add(groupId);
  return [...set].join(',');
}

// ---------------------------------------------------------------------------
// Attribute scopes — the ONE derivation, shared with CaNode (R5)
// ---------------------------------------------------------------------------

/**
 * The active graph's OWN attributes — agent attributes on the Agents graph, cell
 * attributes on Cells. Drives Get/Set/Update Attribute pickers AND the adaptive
 * `value` inline widget. Nodes remount on graph swap, so reading the kind at
 * render time is correct.
 */
export function ownAttrListFor(model: CAModel): Attribute[] {
  return getActiveGraphKind() === 'agents'
    ? (model.agentAttributes ?? [])
    : model.attributes.filter(a => !a.isModelAttribute);
}

/** What Set Attribute can write: the graph's own attributes, and the Model Attributes once
 *  the model has something that runs for the whole of it (only that may set them). */
export function settableAttrListFor(model: CAModel): Attribute[] {
  const whole = model.attributes.some(a => a.isModelAttribute && a.diagram)
    || [model.graphNodes, model.agentGraphNodes].some(g => g?.some(n => WHOLE_MODEL_ROOTS.has(n.data?.nodeType)));
  return [...ownAttrListFor(model), ...(whole ? model.attributes.filter(a => a.isModelAttribute && !modelAttrWriteBlocker(a)) : [])];
}

/** An attribute's name in a list that mixes both kinds. */
export const attrListLabel = (a: Attribute): string => (a.isModelAttribute ? `${a.name} (model)` : a.name);

/**
 * Tag-attribute pickers (Get Constant / Compare / Switch tag mode) reference a
 * tag attribute purely for its OPTION NAMES. Scope = every attribute whose
 * discrete value the active graph can meaningfully read/compare — see the long
 * rationale at the original site in CaNode.
 */
export function tagAttrScopeFor(model: CAModel): Attribute[] {
  return getActiveGraphKind() === 'agents'
    ? [...(model.agentAttributes ?? []), ...cellFieldAttrsOf(model), ...model.attributes.filter(a => a.isModelAttribute)]
    : model.attributes;
}

// ---------------------------------------------------------------------------
// Class A — the ADAPTIVE inline-widget swap (lifted out of CaNode, called back)
// ---------------------------------------------------------------------------

export interface InlineWidgetResolution {
  /** `null` ⇒ this port renders NO inline widget in this configuration. */
  kind: 'number' | 'bool' | 'tag' | 'glyph' | null;
  /** the option list a `tag` widget renders (already resolved for the slot / the
   *  Compare operand / the node's own attribute). */
  tagOptions?: string[];
  /** `number`: what dragging the field keeps to. */
  limits?: DragLimits;
}

const WHOLE: DragLimits = { step: 1 };
/** Number settings that are whole or have a limit, by key: the nodes that have one mean the
 *  same by it. The compilers clamp to the same limits. */
const LIMITS_OF_KEY: Record<string, DragLimits> = {
  period: { min: 1, step: 1 }, phase: { min: 0, step: 1 }, halfAngle: { min: 0, max: 180, step: 1 }, steps: { min: 1, step: 1 },
};
/** The same for a number setting on a node and for a macro's control of it. */
export const settingLimits = (key: string): DragLimits | undefined => LIMITS_OF_KEY[key];

/**
 * THE inline-widget resolution for one input port of one node — the widget kind
 * plus, for a tag widget, its options.
 *
 * Extracted VERBATIM from CaNode's port-render block so BOTH consume it (R4/R5).
 * Covers, in the same order CaNode applied them:
 *   1. the declared `port.inlineWidget`;
 *   2. the setAttribute-family `value` swap by the picked attribute's TYPE
 *      (setAttribute / updateAttribute / setNeighborhoodAttribute /
 *      setNeighborAttributeByIndex / setCellAtPosition);
 *   3. the VECTOR suppression — a `value` port carrying a vector attr/var takes
 *      a composite wire, never an inline scalar;
 *   4. the multi-attr extra slot (`value_<N>`) tag OPTIONS (the slot's widget is
 *      already carried on the constructed port);
 *   5. Compare's operand swap by `compareType`.
 */
export function inlineWidgetFor(
  nodeType: string,
  config: NodeConfig,
  port: PortDef,
  model: CAModel,
): InlineWidgetResolution {
  let kind = port.inlineWidget as InlineWidgetResolution['kind'] | undefined;
  const ownAttrList = ownAttrListFor(model);
  const setAttrId = config.attributeId as string;
  const setAttr = !setAttrId ? undefined : ownAttrList.find(a => a.id === setAttrId)
    ?? (nodeType === 'setAttribute' ? model.attributes.find(a => a.id === setAttrId && a.isModelAttribute) : undefined);

  if (kind && (nodeType === 'setAttribute' || nodeType === 'updateAttribute' || nodeType === 'setNeighborhoodAttribute' || nodeType === 'setNeighborAttributeByIndex' || nodeType === 'setCellAtPosition') && port.id === 'value') {
    const attr = setAttr;
    if (!attr) kind = undefined;
    else if (attr.type === 'bool') kind = 'bool';
    else if (attr.type === 'integer' || attr.type === 'float') kind = 'number';
    else if (attr.type === 'tag') kind = 'tag';
    else kind = undefined;
  }

  // Any set node whose `value` port carries a VECTOR attr/var: no inline scalar
  // widget (the value is a composite wired from Make Vector). vectorPortDims is
  // null for every non-vector case, so calling it generically is precise.
  if (port.id === 'value' && vectorPortDims(nodeType, config, model)) kind = undefined;

  const slotM = MULTI_ATTR_SET_TYPES.has(nodeType) ? /^value_(\d+)$/.exec(port.id) : null;
  const slotAttr = slotM ? resolveSlotAttr(nodeType, model, config[`attr_${slotM[1]}`]) : undefined;
  const slotTagOptions = slotM && kind === 'tag' ? slotAttr?.tagOptions || [] : undefined;

  let statementTagOptions: string[] | undefined;
  if (nodeType === 'statement' && (port.id === 'x' || port.id === 'y')) {
    const cmpType = (config.compareType as string) || 'numerical';
    if (cmpType === 'bool') kind = 'bool';
    else if (cmpType === 'tag') {
      kind = 'tag';
      statementTagOptions = tagAttrScopeFor(model).find(a => a.id === config.tagAttributeId)?.tagOptions || [];
    } else if (cmpType === 'neighborIndex') kind = undefined;
    else kind = 'number';
  }

  if (!kind) return { kind: null };
  const type = (port.id === 'value' ? setAttr : slotAttr)?.type ?? port.dataType;
  return {
    kind, tagOptions: statementTagOptions ?? slotTagOptions ?? (setAttr?.tagOptions || []),
    limits: kind === 'number' && type === 'integer' ? WHOLE : undefined,
  };
}

// ---------------------------------------------------------------------------
// D2b + D3 exclusions — ONE predicate, so a future key inherits the rule
// ---------------------------------------------------------------------------

/** Keys whose in-node widget is a COUNT STEPPER: they change which PORTS the
 *  node has, hence what `expandMacros` emits and which internal edges survive. */
const COUNT_STEPPER_KEYS = new Set([
  'extraCount', 'caseCount', 'visibleCount', 'payloadCount', 'axisCount',
  // `count` / `stopCount` are the two multi-key editors' own lengths — maintained
  // by the FACET's writer (D11), never bindable on their own.
  'count', 'stopCount',
]);

/** Display-only layout keys — never eligible, in any class. */
const DISPLAY_ONLY_KEYS = new Set(['_exprW', '_exprH', '_namesExpanded', '_exprExpanded', CTL_COLLAPSED_KEY]);

/**
 * TRUE for every key shape a control may NOT bind:
 *
 *  - `_port_bondAttr_*` / `partTag_*` (**D2b**) — the ONLY two key shapes any
 *    code path renames, deletes or permutes (`REMOVE_BOND_ATTRIBUTE`,
 *    `UPDATE_BOND_ATTRIBUTE`'s tagOptions permute, and `applyImportPlan` passes
 *    2 and 4). `_port_bondAttr_*` additionally EMBEDS a model-element id, which
 *    would make a bound control a fourth reference carrier
 *    `collectMacroReferences` does not scan.
 *  - the count steppers — **structural** (they change the port set).
 *  - `_varName_*` — multi-key AND structural (they relabel ports).
 *  - the multi-key families `stop_*` / `entry_*` / `default_*` — one control ↔
 *    one value does not hold. **They stay excluded even now that the editors
 *    they belong to ARE bindable**: a class-D FACET binds the WHOLE editor and
 *    writes through the node's own writer (D11), so the two mechanisms never
 *    overlap and no path can write one member of a coupled write.
 *  - the display-only layout keys.
 *
 * This is an ACTIVE FILTER for class A (whose key set is derived from
 * `getEffectivePorts`, which really does produce `_port_bondAttr_*`); for
 * classes B and C it is defence in depth, since those are allowlists.
 */
export function isExcludedControlKey(configKey: string): boolean {
  if (configKey.startsWith('_port_bondAttr_')) return true;
  if (configKey.startsWith('partTag_')) return true;
  if (configKey.startsWith('_varName_')) return true;
  if (/^stop_\d+_/.test(configKey)) return true;
  if (/^entry_\d+_/.test(configKey)) return true;
  if (/^default_(r|g|b|a)$/.test(configKey)) return true;
  if (COUNT_STEPPER_KEYS.has(configKey)) return true;
  if (DISPLAY_ONLY_KEYS.has(configKey)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Class B — the declarative (nodeType, key) → widget table
// ---------------------------------------------------------------------------

type OptionsResolver = ReadonlyArray<ControlOption> | ((config: NodeConfig, model: CAModel) => ReadonlyArray<ControlOption>);
type KindResolver = ControlWidgetKind | ((config: NodeConfig, model: CAModel) => ControlWidgetKind | null);

export interface ScalarKeySpec {
  label: string;
  /** a function ⇒ the kind is DERIVED (D2); `null` ⇒ not eligible in this config */
  kind: KindResolver;
  options?: OptionsResolver;
  /** what the instance shows when the key is absent from the config */
  defaultValue?: string;
}

const opt = (value: string, label: string): ControlOption => ({ value, label });

/** `==` / `!=` / `>` / `<` / `>=` / `<=` — the comparison ops, in the two spellings the two
 *  families of nodes store them in. */
const CMP_WORD_OPS: ControlOption[] = [
  opt('equals', '=='), opt('notEquals', '!='), opt('greater', '>'), opt('lesser', '<'),
  opt('greaterEqual', '>='), opt('lesserEqual', '<='),
];
const CMP_SYMBOL_OPS: ControlOption[] = [
  opt('==', '=='), opt('!=', '!='), opt('>', '>'), opt('<', '<'), opt('>=', '>='), opt('<=', '<='),
  opt('between', 'Between'), opt('notBetween', 'Not Between'),
];
const LOW_OPS: ControlOption[] = [opt('>=', '>='), opt('>', '>')];
const HIGH_OPS: ControlOption[] = [opt('<=', '<='), opt('<', '<')];
const HEADING_SOURCES: ControlOption[] = [
  opt('velocity', 'Velocity'), opt('wired', 'Wired (X/Y/Z)'), opt('facing', 'Facing (vector attr)'),
];
/** The `updateAttribute` / `updateIndicator` op set, keyed by the TARGET's data
 *  type — the reason those two `operation` keys resolve their options LIVE. */
const UPDATE_OPS_BY_TYPE: Record<string, ControlOption[]> = {
  bool: [opt('toggle', 'Toggle'), opt('or', 'OR'), opt('and', 'AND')],
  integer: [opt('increment', 'Increment (+)'), opt('decrement', 'Decrement (-)'), opt('max', 'Max'), opt('min', 'Min')],
  float: [opt('increment', 'Increment (+)'), opt('decrement', 'Decrement (-)'), opt('max', 'Max'), opt('min', 'Min')],
  tag: [opt('next', 'Next'), opt('previous', 'Previous')],
};

const num = (label: string, defaultValue = '0'): ScalarKeySpec => ({ label, kind: 'number', defaultValue });
const check = (label: string, defaultValue = 'false'): ScalarKeySpec => ({ label, kind: 'checkbox', defaultValue });
const sel = (label: string, options: OptionsResolver, defaultValue?: string): ScalarKeySpec => ({ label, kind: 'select', options, defaultValue });
const txt = (label: string): ScalarKeySpec => ({ label, kind: 'text', defaultValue: '' });

/**
 * The class-B allowlist: `(nodeType → configKey → spec)`.
 *
 * ⚠ **COUPLED-WRITE KEYS ARE DELIBERATELY ABSENT.** A control writes exactly ONE
 * key. A key whose in-node editor writes SEVERAL (`getConstant.constType` resets
 * `constValue`; `statement.compareType` resets the operands; every `*Id` picker
 * that re-seeds a dependent value) cannot be faithfully driven by a one-key
 * write — it would produce a state the in-node editor never produces, silently.
 * That is the same reasoning as D2b and D3's structural exclusion, applied to
 * the write shape instead of the key shape. Being an ALLOWLIST, the table
 * excludes them simply by not naming them.
 */
export const SCALAR_CONFIG_KEYS: ReadonlyMap<string, ReadonlyMap<string, ScalarKeySpec>> = new Map<string, Map<string, ScalarKeySpec>>([
  // --- enum selects -------------------------------------------------------
  ['filterAgents', new Map([['operation', sel('Operation', CMP_WORD_OPS, 'equals')]])],
  ['joinAgents', new Map([['operation', sel('Operation', [opt('union', 'Union'), opt('intersection', 'Intersection')], 'union')]])],
  ['filterNeighbors', new Map([['operation', sel('Operation', CMP_WORD_OPS, 'equals')]])],
  ['joinNeighbors', new Map([['operation', sel('Operation', [opt('intersection', 'Intersection (AND)'), opt('union', 'Union (OR)')], 'intersection')]])],
  ['getAgentPosition', new Map([['mode', sel('Mode', [opt('absolute', 'Absolute (position)'), opt('relative', 'Relative (from reference)')], 'absolute')]])],
  ['divideAgent', new Map<string, ScalarKeySpec>([
    ['partition', sel('Bond partition', [opt('tension', 'Bonds: by tension axis'), opt('alternate', 'Bonds: alternate A / B'), opt('byBondAttribute', 'Bonds: by bond attribute')], 'tension')],
    ['partitionThreshold', num('Partition threshold')],
    ['daughterBond', sel('Daughter bond', [opt('auto', 'A-B bond: when mother was bonded'), opt('always', 'A-B bond: always'), opt('never', 'A-B bond: never')], 'auto')],
    ['conserve', sel('Conserve', [opt('area', 'Conserve: area (πr²)'), opt('volume', 'Conserve: volume (4/3·πr³)')], 'area')],
  ])],
  ['neighbourCensus', new Map([['source', sel('Source', [opt('bonded', 'Bonded neighbors (1-ring)'), opt('nearby', 'Nearby agents (radius)')], 'bonded')]])],
  ['readCellsUnder', new Map([['reduce', sel('Reduce', [opt('mean', 'Mean'), opt('sum', 'Sum'), opt('max', 'Max'), opt('min', 'Min')], 'mean')]])],
  ['affectCellsUnder', new Map([['op', sel('Operation', [opt('set', 'Set'), opt('add', 'Add'), opt('subtract', 'Subtract'), opt('max', 'Max'), opt('min', 'Min')], 'set')]])],
  ['groupCounting', new Map<string, ScalarKeySpec>([
    ['operation', sel('Operation', [...CMP_WORD_OPS, opt('between', 'Between'), opt('notBetween', 'Not Between')], 'equals')],
    ['lowOp', sel('Low bound', LOW_OPS, '>=')],
    ['highOp', sel('High bound', HIGH_OPS, '<=')],
  ])],
  ['statement', new Map<string, ScalarKeySpec>([
    ['operation', sel('Operation', CMP_SYMBOL_OPS, '==')],
    ['lowOp', sel('Low bound', LOW_OPS, '>=')],
    ['highOp', sel('High bound', HIGH_OPS, '<=')],
  ])],
  ['logicOperator', new Map([['operation', sel('Operation', [opt('AND', 'AND'), opt('OR', 'OR'), opt('XOR', 'XOR'), opt('NOT', 'NOT')], 'AND')]])],
  ['groupStatement', new Map([['operation', sel('Operation', [
    opt('allIs', 'All Is'), opt('noneIs', 'None Is'), opt('hasA', 'Has A'), opt('allGreater', 'All Greater'),
    opt('allLesser', 'All Lesser'), opt('anyGreater', 'Any Greater'), opt('anyLesser', 'Any Lesser'),
  ], 'allIs')]])],
  ['groupOperator', new Map([['operation', sel('Operation', [
    opt('sum', 'Sum'), opt('mul', 'Multiply'), opt('max', 'Max'), opt('min', 'Min'), opt('mean', 'Mean'),
    opt('and', 'AND (all)'), opt('or', 'OR (any)'), opt('random', 'Pick Random'), opt('weightedRandom', 'Pick Weighted Random'),
  ], 'sum')]])],
  ['aggregate', new Map([['operation', sel('Operation', [
    opt('sum', 'Sum'), opt('product', 'Product'), opt('max', 'Max'), opt('min', 'Min'), opt('average', 'Average'),
    opt('median', 'Median'), opt('and', 'AND (all true)'), opt('or', 'OR (any true)'),
  ], 'sum')]])],
  ['arithmeticOperator', new Map([['operation', sel('Operation', [
    opt('+', '+ Add'), opt('-', '- Subtract'), opt('*', '* Multiply'), opt('/', '/ Divide'), opt('%', '% Modulo'),
    opt('sqrt', 'Sqrt'), opt('pow', 'Power'), opt('abs', 'Abs'), opt('negate', 'Negate (−x)'), opt('floor', 'Floor'),
    opt('ceil', 'Ceil'), opt('round', 'Round'), opt('max', 'Max'), opt('min', 'Min'), opt('mean', 'Mean'),
    opt('exp', 'Exp (eˣ)'), opt('log', 'Log (ln)'), opt('sin', 'Sin'), opt('cos', 'Cos'), opt('tan', 'Tan'), opt('tanh', 'Tanh'),
  ], '+')]])],
  ['vectorOp', new Map([['op', sel('Operation', [
    opt('add', 'Add (A + B)'), opt('subtract', 'Subtract (A − B)'), opt('scale', 'Scale (A × Scalar)'),
    opt('dot', 'Dot (A · B)'), opt('cross', 'Cross (A × B)'), opt('length', 'Length |A|'),
    opt('normalize', 'Normalize (Â)'), opt('distance', 'Distance |A − B|'), opt('negate', 'Negate (−A)'),
    opt('lerp', 'Lerp (A→B by T)'), opt('rotate2d', 'Rotate (A by Angle°, about Z)'), opt('rotateAxis', 'Rotate Around Axis (3D)'),
  ], 'add')]])],
  ['moveSelfToNeighbor', new Map<string, ScalarKeySpec>([
    ['operation', sel('Operation', [opt('copyTo', 'Copy To neighbor'), opt('copyFrom', 'Copy From neighbor'), opt('swap', 'Swap with neighbor')], 'copyTo')],
    ['nonReceiving', sel('Source cell', [opt('defaults', 'Source → defaults'), opt('untouched', 'Source untouched')], 'defaults')],
    ['includeOrientation', check('Include orientation')],
  ])],
  ['flipNeighborIndex', new Map([['mode', sel('Mode', [
    opt('horizontal', 'Flip horizontal (negate dCol)'), opt('vertical', 'Flip vertical (negate dRow)'), opt('both', 'Flip both (180° rotate)'),
  ], 'horizontal')]])],
  ['loop', new Map([['mode', sel('Mode', [opt('count', 'Count (Index 0..N-1)'), opt('range', 'Range (Index From..To)')], 'count')]])],
  ['getRandom', new Map<string, ScalarKeySpec>([
    ['randomType', sel('Type', [
      opt('bool', 'Binary'), opt('integer', 'Integer'), opt('float', 'Decimal'), opt('orientation', 'Orientation'),
      opt('options', 'Options'), opt('vector', 'Vector'), opt('color', 'Color'),
    ], 'float')],
    ['distribution', sel('Distribution', [opt('uniform', 'Uniform'), opt('normal', 'Normal (Gaussian)'), opt('exponential', 'Exponential')], 'uniform')],
    ['refSource', sel('Reference', [opt('angle', 'Around an angle'), opt('vector', 'Around a direction')], 'angle')],
  ])],
  ['setAgentSprite', new Map<string, ScalarKeySpec>([
    ['setSprite', { label: 'Change sprite', kind: 'checkbox', defaultValue: 'true' }],
    ['setFrame', check('Set frame')],
    ['setSpeed', check('Set speed')],
    ['setRotation', check('Set rotation')],
    ['setScale', check('Set scale')],
    ['setAlpha', check('Set alpha')],
    ['rotationMode', sel('Rotation mode', [opt('angle', 'by angle (°)'), opt('vector', 'by direction vector')], 'angle')],
  ])],
  ['switch', new Map([['firstMatchOnly', { label: 'First match only', kind: 'checkbox' as const, defaultValue: 'true' }]])],
  ['applyForce', new Map([['vectorInput', check('Vector input')]])],
  ['getGridDimensions', new Map([['withCenter', check('Output center')]])],
  ['getAllFacingLabels', new Map([['cardinalsOnly', check('Cardinals only')]])],
  ['periodicStep', new Map<string, ScalarKeySpec>([
    ['period', num('Period', '1')],
    ['phase', num('Phase')],
  ])],
  // The two GLOBAL periodic roots carry the same cadence pair.
  ['gridPeriodic', new Map<string, ScalarKeySpec>([
    ['period', num('Period', '1')],
    ['phase', num('Phase')],
  ])],
  ['agentPeriodic', new Map<string, ScalarKeySpec>([
    ['period', num('Period', '1')],
    ['phase', num('Phase')],
  ])],
  ['getAgentsInView', new Map<string, ScalarKeySpec>([
    ['halfAngle', num('Half-angle°', '60')],
    ['headingSource', sel('Heading', HEADING_SOURCES, 'velocity')],
    ['visionColor', { label: 'Cone color', kind: 'color', defaultValue: '' }],
  ])],
  ['senseHemifield', new Map<string, ScalarKeySpec>([
    ['halfAngle', num('Half-angle°', '90')],
    ['headingSource', sel('Heading', HEADING_SOURCES, 'velocity')],
    ['visionColor', { label: 'Cone color', kind: 'color', defaultValue: '' }],
  ])],
  ['stopEvent', new Map([['message', txt('Stop message')]])],
  ['ovLog', new Map([['text', txt('Message')]])],
  ['ovStopExperiment', new Map([['message', txt('Message')]])],
  ['ovScreenshot', new Map([['label', txt('Label')]])],
  ['ovCollectSample', new Map([['scope', sel('Scope', [opt('experiment', 'Scope: experiment'), opt('run', 'Scope: run (clears on Reset)')], 'experiment')]])],
  ['ovSeriesStat', new Map<string, ScalarKeySpec>([
    ['series', txt('Series')],
    ['op', sel('Statistic', [
      opt('mean', 'Mean'), opt('std', 'Std (sample)'), opt('min', 'Min'), opt('max', 'Max'),
      opt('median', 'Median'), opt('sum', 'Sum'), opt('count', 'Count'), opt('ci95', '95% CI half-width'),
    ], 'mean')],
  ])],
  ['ovCollectSpatial', new Map<string, ScalarKeySpec>([
    ['series', txt('Series')],
    ['chart', txt('Chart')],
  ])],
  ['ovSweepValues', new Map<string, ScalarKeySpec>([
    ['mode', sel('Mode', [opt('list', 'Explicit list'), opt('linspace', 'Evenly spaced (linspace)')], 'list')],
    ['list', txt('Values')],
    ['from', num('From')],
    ['to', num('To')],
    ['steps', num('Steps', '2')],
  ])],
  // --- adaptive: the options come from the TARGET's data type (D2) ---------
  ['updateAttribute', new Map([['operation', {
    label: 'Operation',
    kind: 'select' as const,
    options: (config: NodeConfig, model: CAModel) => {
      const dt = ownAttrListFor(model).find(a => a.id === config.attributeId)?.type || 'integer';
      return UPDATE_OPS_BY_TYPE[dt] ?? UPDATE_OPS_BY_TYPE.integer!;
    },
  }]])],
  ['updateIndicator', new Map([['operation', {
    label: 'Operation',
    kind: 'select' as const,
    options: (config: NodeConfig, model: CAModel) => {
      const dt = (model.indicators || []).find(i => i.id === config.indicatorId)?.dataType || 'integer';
      return UPDATE_OPS_BY_TYPE[dt] ?? UPDATE_OPS_BY_TYPE.integer!;
    },
  }]])],
  // `constValue`'s WIDGET follows `constType` — the class-B twin of the class-A
  // adaptive swap, and exactly why the kind may never be stored (D2 / R4).
  ['getConstant', new Map([['constValue', {
    label: 'Value',
    kind: (config: NodeConfig, model: CAModel): ControlWidgetKind | null => {
      const t = (config.constType as string) || 'integer';
      if (t === 'bool' || t === 'orientation' || t === 'faceLabel') return 'select';
      if (t === 'tag') {
        const opts = tagAttrScopeFor(model).find(a => a.id === config.tagAttributeId)?.tagOptions || [];
        return opts.length > 0 ? 'select' : null;   // CaNode renders nothing here
      }
      return 'number';
    },
    options: (config: NodeConfig, model: CAModel): ControlOption[] => {
      const t = (config.constType as string) || 'integer';
      if (t === 'bool') return [opt('true', 'true'), opt('false', 'false')];
      if (t === 'orientation') return [opt('0', 'N (0°)'), opt('1', 'E (90°)'), opt('2', 'S (180°)'), opt('3', 'W (270°)')];
      if (t === 'faceLabel') {
        const palettes = model.variegatedCells?.facePalettes ?? [];
        const pid = (config.facePaletteId as string) || palettes[0]?.id || '';
        const labels = palettes.find(p => p.id === pid)?.labels ?? [];
        return [opt('none', 'none (0)'), ...labels.map((lab, i) => opt(lab, `${lab} (${i + 1})`))];
      }
      if (t === 'tag') {
        const opts = tagAttrScopeFor(model).find(a => a.id === config.tagAttributeId)?.tagOptions || [];
        return opts.map((tag, i) => opt(String(i), tag));
      }
      return [];
    },
    defaultValue: '0',
  }]])],
]);

/** The interpolation-curve select, shared by Color Scale and Proportion Map. */
const INTERPOLATION_SPEC: ScalarKeySpec = {
  label: 'Curve',
  kind: 'select',
  options: INTERPOLATION_METHODS.map(m => opt(m.value, m.label)),
};

/** The free-text formula, shared by Expression and Logical Expression. */
const EXPRESSION_SPEC: ScalarKeySpec = { label: 'Formula', kind: 'textarea', defaultValue: '' };

/** Look a class-B key up, honouring the two SHARED specs whose node types are
 *  named by an exported set rather than by their own table row. */
function scalarSpecFor(nodeType: string, configKey: string): ScalarKeySpec | undefined {
  if (configKey === 'method' && (nodeType === 'colorScale' || nodeType === 'proportionMap')) return INTERPOLATION_SPEC;
  if (configKey === 'expression' && FORMULA_NODE_TYPES.has(nodeType)) return EXPRESSION_SPEC;
  return SCALAR_CONFIG_KEYS.get(nodeType)?.get(configKey);
}

/** Every class-B key a node type declares — the table row plus the two shared
 *  specs. Ordered so pick mode lists them the way the table is written. */
function scalarKeysFor(nodeType: string): string[] {
  const keys = [...(SCALAR_CONFIG_KEYS.get(nodeType)?.keys() ?? [])];
  if (nodeType === 'colorScale' || nodeType === 'proportionMap') keys.push('method');
  if (FORMULA_NODE_TYPES.has(nodeType)) keys.push('expression');
  return keys;
}

// ---------------------------------------------------------------------------
// Class C — model-element pickers (P4)
// ---------------------------------------------------------------------------

/**
 * The ~11 model-element id keys. P4 extracts the ~32 in-node list expressions
 * into `elementOptionsFor` and has CaNode CALL IT BACK, so the offered list can
 * never drift from the in-node picker's; until then class C is gated OFF by
 * default and `elementOptionsFor` returns `null`.
 */
export const CLASS_C_KEYS: ReadonlySet<string> = new Set([
  'attributeId', 'neighborhoodId', 'mappingId', 'indicatorId', 'variableId', 'spriteId',
  'tableId', 'tagAttributeId', 'facingAttributeId', 'partitionAttributeId', 'presetId',
]);

export interface ElementKeySpec {
  /** the parameter's own name — the pick-mode row text and the default control
   *  name. In-node these pickers carry no visible label (the placeholder option
   *  doubles as one), so this is where the human name for them lives. */
  label: string;
  /** THE list, INCLUDING the leading placeholder row (and, for `setCellLooks`,
   *  the `Current Simulator Selected` sentinel). Returning the whole list is
   *  what lets CaNode render `options.map(…)` with nothing inline left to drift. */
  options: (model: CAModel) => ControlOption[];
  /**
   * The in-node picker writes SIBLING keys too, so a one-key control cannot
   * drive it faithfully — it would produce a state the in-node editor never
   * produces, silently. (`updateAttribute.attributeId` re-seeds `operation` +
   * `_tagLen`; `getModelAttribute.attributeId` re-seeds `isColorAttr`; every
   * `tagAttributeId` resets the operand/value keys it indexes.)
   *
   * This is P1.2's COUPLED-WRITE rule, which class B expresses by simply not
   * naming the key. Class C cannot do that: the LIST is still shared with the
   * in-node picker (that sharing IS the extraction), so the key is present and
   * flagged UNBINDABLE instead — `eligibleControlKeys` skips it and `describeKey`
   * refuses it, so a hand-edited control naming one reports `orphan-key` rather
   * than writing half a state.
   */
  coupled?: boolean;
}

const ELEMENT_CONFIG_KEYS = new Map<string, Map<string, ElementKeySpec>>();

/** Register ONE spec against every node type that renders that same picker. */
function regElement(nodeTypes: readonly string[], configKey: string, spec: ElementKeySpec): void {
  for (const t of nodeTypes) {
    let m = ELEMENT_CONFIG_KEYS.get(t);
    if (!m) { m = new Map(); ELEMENT_CONFIG_KEYS.set(t, m); }
    m.set(configKey, spec);
  }
}

/** `[placeholder, …named records]` — the shape ~20 of the pickers share. */
const idOpts = (placeholder: string, items: ReadonlyArray<{ id: string; name: string }>): ControlOption[] =>
  [opt('', placeholder), ...items.map(i => opt(i.id, i.name))];

const cellAttrsNonModel = (model: CAModel) => model.attributes.filter(a => !a.isModelAttribute);
const lookupTables = (model: CAModel) => model.attributes.filter(a => a.isModelAttribute && a.type === 'lookupTable');
/** `tagAttrScopeFor` restricted to TAG attributes, with the `(model)` suffix the
 *  Compare / Switch pickers draw (Get Constant's does not — kept verbatim). */
const tagAttrOpts = (model: CAModel, suffix: boolean): ControlOption[] => [
  opt('', 'Tag attr...'),
  ...tagAttrScopeFor(model).filter(a => a.type === 'tag')
    .map(a => opt(a.id, `${a.name}${suffix && a.isModelAttribute ? ' (model)' : ''}`)),
];

// --- attributes -------------------------------------------------------------
// The active graph's OWN attribute set (D10 — `ownAttrListFor` reads
// `getActiveGraphKind()`, so the control's list is the in-node picker's list by
// construction, on either graph).
regElement(['getCellAttribute', 'setCellAtPosition'], 'attributeId',
  { label: 'Attribute', options: m => idOpts('Select...', ownAttrListFor(m)) });
regElement(['setAttribute'], 'attributeId',
  { label: 'Attribute', options: m => idOpts('Select...', settableAttrListFor(m).map(a => ({ id: a.id, name: attrListLabel(a) }))) });
regElement(['updateAttribute'], 'attributeId',
  { label: 'Attribute', options: m => idOpts('Select...', ownAttrListFor(m)), coupled: true });
/** Diagrams of the graph's own cells or agents, and of the whole model. */
export const diagramAttrListFor = (model: CAModel): Attribute[] =>
  [...ownAttrListFor(model), ...model.attributes.filter(a => a.isModelAttribute)].filter(a => a.diagram);
const diagramOpts = (model: CAModel): ControlOption[] => idOpts('Choose a diagram...', diagramAttrListFor(model).map(a => ({ id: a.id, name: attrListLabel(a) })));
regElement(['runStateMachine'], 'attributeId',
  { label: 'State diagram', options: diagramOpts });
regElement(['isInState'], 'attributeId',
  { label: 'State diagram', options: diagramOpts, coupled: true });
regElement(['getAgentsAttribute', 'filterAgents', 'getAgentAttribute'], 'attributeId',
  { label: 'Agent attribute', options: m => idOpts('Agent attribute...', m.agentAttributes ?? []) });
regElement(['getBondAttribute', 'setBondAttribute'], 'attributeId',
  { label: 'Bond attribute', options: m => idOpts('Bond attribute...', offeredBondAttrs(m)) });
regElement(['divideAgent'], 'partitionAttributeId',
  { label: 'Partition bond attribute', options: m => idOpts('Bond attribute...', offeredBondAttrs(m)) });
regElement(['neighbourCensus'], 'attributeId',
  { label: 'Census attribute', options: m => idOpts('Agent attribute (tag / binary)...', censusAttributes(m)) });
regElement(['sampleField', 'fieldGradient', 'readCellsUnder', 'affectCellsUnder', 'secreteToField'], 'attributeId',
  { label: 'Field attribute', options: m => idOpts('Field (cell) attribute...', cellAttrsOf(m)) });
regElement(['getNeighborsAttribute', 'setNeighborhoodAttribute', 'getNeighborAttributeByIndex',
  'getNeighborsAttrByIndexes', 'setNeighborAttributeByIndex', 'filterNeighbors', 'getNeighborAttributeByTag'], 'attributeId',
  { label: 'Attribute', options: m => idOpts('Attribute...', cellAttrsNonModel(m)) });
regElement(['getModelAttribute'], 'attributeId',
  { label: 'Model attribute', options: m => idOpts('Select...', m.attributes.filter(a => a.isModelAttribute)), coupled: true });
regElement(['ovSetModelAttribute'], 'attributeId', {
  label: 'Model attribute',
  options: m => idOpts('Select model attribute...', m.attributes.filter(a =>
    a.isModelAttribute && a.type !== 'color' && a.type !== 'lookupTable' && a.type !== 'vector')),
});
regElement(['getAgentsInView', 'senseHemifield'], 'facingAttributeId',
  { label: 'Facing attribute', options: m => idOpts('Vector attribute…', (m.agentAttributes ?? []).filter(a => a.type === 'vector')) });
// Every `tagAttributeId` picker re-seeds the operand / value key it indexes.
regElement(['getConstant'], 'tagAttributeId',
  { label: 'Tag attribute', options: m => tagAttrOpts(m, false), coupled: true });
regElement(['statement', 'switch'], 'tagAttributeId',
  { label: 'Tag attribute', options: m => tagAttrOpts(m, true), coupled: true });

// --- neighborhoods ----------------------------------------------------------
regElement(['getNeighborsAttribute', 'setNeighborhoodAttribute', 'getNeighborAttributeByTag',
  'getAllNeighborIndexes', 'neighborIndexFromTag'], 'neighborhoodId',
  { label: 'Neighborhood', options: m => idOpts('Neighborhood...', m.neighborhoods) });
// Get Neighbor Indexes By Tags re-seeds `tagCount` with the neighbourhood.
regElement(['getNeighborIndexesByTags'], 'neighborhoodId',
  { label: 'Neighborhood', options: m => idOpts('Neighborhood...', m.neighborhoods), coupled: true });

// --- mappings ---------------------------------------------------------------
regElement(['setCellLooks'], 'mappingId', {
  label: 'Mapping',
  // On the Agents graph this colours an AGENT for an agent viewer, so the agent
  // views are listed; the sentinel works on both.
  options: m => [
    opt('', 'Select Mapping...'),
    opt(CURRENT_VIEWER_SENTINEL, 'Current Simulator Selected'),
    ...(getActiveGraphKind() === 'agents' ? (m.agentMappings ?? []) : m.mappings)
      .filter(x => x.isAttributeToColor).map(x => opt(x.id, x.name)),
  ],
});
regElement(['inputColor'], 'mappingId',
  { label: 'Mapping', options: m => idOpts('Select Mapping...', m.mappings.filter(x => !x.isAttributeToColor)) });
regElement(['outputMapping', 'assertActiveViewer'], 'mappingId',
  { label: 'Mapping', options: m => idOpts('Select Mapping...', m.mappings.filter(x => x.isAttributeToColor)) });
regElement(['agentOutputMapping'], 'mappingId',
  { label: 'Agent view', options: m => idOpts('Select Agent View...', (m.agentMappings ?? []).filter(x => x.isAttributeToColor)) });
regElement(['agentInputMapping'], 'mappingId',
  { label: 'Agent input mapping', options: m => idOpts('Select Agent Input Mapping...', (m.agentMappings ?? []).filter(x => !x.isAttributeToColor)) });

// --- indicators -------------------------------------------------------------
regElement(['setIndicator'], 'indicatorId',
  { label: 'Indicator', options: m => idOpts('Select...', (m.indicators ?? []).filter(i => i.kind === 'standalone')) });
regElement(['updateIndicator'], 'indicatorId',
  { label: 'Indicator', options: m => idOpts('Select...', (m.indicators ?? []).filter(i => i.kind === 'standalone')), coupled: true });
regElement(['getIndicator'], 'indicatorId', {
  label: 'Indicator',
  // An indicator that counts each value apart is read one category at a time. Those that
  // hold no single number either way are listed DISABLED WITH THE REASON rather than
  // omitted — see model/indicatorValue.ts.
  options: m => [opt('', 'Select...'), ...(m.indicators ?? []).map(i => {
    const blocker = categoryChoice(i, m) ? null : indicatorScalarBlocker(i);
    const kindTag = i.kind === 'standalone' ? '' : i.kind === 'graph' ? ' (graph)' : ' (linked)';
    const o: ControlOption = { value: i.id, label: `${i.name}${kindTag}${blocker ? ' — ' + blocker : ''}` };
    if (blocker) { o.disabled = true; o.title = blocker; }
    return o;
  })],
});
regElement(['ovReadIndicator'], 'indicatorId', {
  label: 'Indicator',
  options: m => idOpts('Select indicator...', (m.indicators ?? []).filter(i =>
    !(i.kind === 'linked' && i.xAxis && i.xAxis !== 'generation'))),
});
regElement(['ovCollectSpatial'], 'indicatorId', {
  label: 'Spatial indicator',
  // The inverse filter of ovReadIndicator: SPATIAL indicators only.
  options: m => idOpts('Select spatial indicator...', (m.indicators ?? []).filter(i =>
    i.kind === 'linked' && !!i.xAxis && i.xAxis !== 'generation')),
});

// --- variables / sprites / tables / presets ---------------------------------
/** Set Variable wants scalars, Set Array Element wants arrays, Get Variable
 *  accepts either; the Agents graph lists the AGENT variable set. */
const varOpts = (want: 'array' | 'scalar' | null) => (m: CAModel): ControlOption[] => {
  const list = getActiveGraphKind() === 'agents' ? (m.agentVariables ?? []) : (m.variables ?? []);
  return [opt('', 'Select variable...'), ...list.filter(v => !want || v.kind === want).map(v => opt(
    v.id,
    `${v.name} (${v.kind === 'array' ? `${typeDisplayName(v.dataType)}[${v.length ?? '?'}]` : typeDisplayName(v.dataType)})`,
  ))];
};
regElement(['getVariable'], 'variableId', { label: 'Variable', options: varOpts(null) });
regElement(['setVariable'], 'variableId', { label: 'Variable', options: varOpts('scalar') });
regElement(['setArrayElement'], 'variableId', { label: 'Variable', options: varOpts('array') });
regElement(['setAgentSprite'], 'spriteId',
  { label: 'Sprite', options: m => idOpts('Select Sprite...', m.sprites ?? []) });
regElement(['ovRandomizeTable'], 'tableId',
  { label: 'Lookup table', options: m => idOpts('Select Lookup Table...', lookupTables(m)) });
regElement(['lookupInteraction', 'interactionTableMap'], 'tableId',
  { label: 'Lookup table', options: m => idOpts('Lookup Table...', lookupTables(m)) });
regElement(['ovLoadPreset'], 'presetId',
  { label: 'Preset', options: m => idOpts('Select preset...', m.presets ?? []) });

/** The spec for one (nodeType, configKey), or `undefined` when that node type
 *  renders no such picker. */
export function elementSpecFor(nodeType: string, configKey: string): ElementKeySpec | undefined {
  return ELEMENT_CONFIG_KEYS.get(nodeType)?.get(configKey);
}

/** Every model-element key a node type declares, in table order. */
function elementKeysFor(nodeType: string): string[] {
  return [...(ELEMENT_CONFIG_KEYS.get(nodeType)?.keys() ?? [])];
}

/**
 * THE model-element option list for one (nodeType, configKey) — `null` when
 * that node type renders no such picker.
 *
 * **DUAL CONSUMPTION (R5).** `CaNode` renders its ~32 in-node pickers from this
 * exact call, so a control bound to one of those keys cannot offer a list the
 * node itself would not. The COUPLED specs are included here for that reason —
 * their list is shared even though the key is not bindable.
 *
 * The graph-kind-dependent lists (`ownAttrListFor`, the variable set, the
 * `setCellLooks` mappings) read `getActiveGraphKind()` inside the resolver, so
 * D10 holds by construction rather than by convention. ⚠ **R6 stands and is
 * DOCUMENTED, not fixed**: a universal macro instanced on Cells *and* Agents
 * therefore offers two different lists for one shared value — pre-existing (it
 * is what already happens when you open the macro from each graph) and it
 * degrades loudly, since a dangling id badges through `detectMissingConfig` and
 * bubbles onto the instance.
 */
export function elementOptionsFor(
  nodeType: string,
  configKey: string,
  model: CAModel,
): ReadonlyArray<ControlOption> | null {
  const spec = elementSpecFor(nodeType, configKey);
  return spec ? spec.options(model) : null;
}

// ---------------------------------------------------------------------------
// Class D — MULTI-KEY EDITORS as FACETS (D11)
// ---------------------------------------------------------------------------

/**
 * ═══ WHY THE MULTI-KEY EXCLUSION DISSOLVED ═══
 *
 * v1 excluded gradients, palettes and RGB triples because *"one control ↔ one
 * value does not hold"* — a control writes ONE key, an in-node gradient editor
 * writes `stopCount` plus five keys per stop. That argument is about a control
 * binding ONE MEMBER of a coupled write (P1.2 / D3), and it stands: `stop_0_r`
 * is still refused, by `isExcludedControlKey`, forever.
 *
 * A FACET is the opposite shape. It binds the WHOLE editor and writes through
 * the NODE'S OWN writer — `writeColorScaleStops` / `writeCategoricalPalette` /
 * `writeColorConstant`, the very functions the in-node editors call — so the
 * config an instance edit produces is byte-identical to the same edit made
 * inside the macro, BY CONSTRUCTION rather than by care. Nothing can be half
 * written, because the write is not decomposed at all.
 *
 * Three properties follow, and each is what makes this safe:
 *
 *  1. **The Option-A alpha gate is honoured for free.** Those writers own it
 *     (an all-opaque palette writes NO `a` key), so an instance edit cannot
 *     invent an alpha channel and turn a byte-identical model red.
 *  2. **The member keys stay unbindable.** `isExcludedControlKey` still rejects
 *     `stop_N_*` / `entry_N_*` / `default_*`, so the two mechanisms cannot
 *     overlap: a facet is bound as a facet or not at all.
 *  3. **DUAL CONSUMPTION, again.** The instance renders the SAME widget
 *     component the node does (`GradientStopsEditor` /
 *     `CategoricalPaletteEditor` / `ColorField`), so behaviour cannot drift.
 *
 * `stopCount` / `count` are NOT facets and NOT bindable — they are the count
 * steppers the facet's own writer maintains.
 */

/** The whole value of one multi-key editor. Tagged by WIDGET so the instance can
 *  render it and `applyControlFacet` can refuse a mismatched write. */
export type FacetValue =
  | { widget: 'gradient'; stops: ColorScaleStop[] }
  | { widget: 'palette'; entries: CategoricalEntry[]; fallback: CategoricalEntry }
  | { widget: 'color'; color: { r: number; g: number; b: number; a: number } };

export type FacetWidget = FacetValue['widget'];

export interface FacetSpec {
  /** the parameter's own name — the pick-mode row text and the default control name */
  label: string;
  widget: FacetWidget;
  /** the NODE'S OWN reader */
  read: (config: NodeConfig) => FacetValue;
  /** the NODE'S OWN writer — the whole point (see the block comment above) */
  write: (config: NodeConfig, value: FacetValue) => NodeConfig;
}

type Cfg = Record<string, string | number | boolean>;

/**
 * `(nodeType → facet name → spec)`. An ALLOWLIST, exactly like class B: a
 * multi-key editor is a facet only when its node exports a read/write PAIR, so
 * a hand-rolled editor can never be promoted.
 */
export const FACET_SPECS: ReadonlyMap<string, ReadonlyMap<string, FacetSpec>> = new Map<string, Map<string, FacetSpec>>([
  ['colorScale', new Map([['colorScaleStops', {
    label: 'Gradient',
    widget: 'gradient' as const,
    // RAW (unsorted): the widget addresses stops by ARRAY INDEX, so a sorted
    // read would retarget a drag past a neighbour mid-gesture.
    read: (config: NodeConfig): FacetValue => ({ widget: 'gradient', stops: readColorScaleStopsRaw(config as Cfg) }),
    write: (config: NodeConfig, v: FacetValue): NodeConfig =>
      (v.widget === 'gradient' ? writeColorScaleStops(config as Cfg, v.stops) as NodeConfig : config),
  }]])],
  ['categoricalColor', new Map([['categoricalPalette', {
    label: 'Palette',
    widget: 'palette' as const,
    read: (config: NodeConfig): FacetValue => ({
      widget: 'palette',
      entries: readCategoricalEntries(config as Cfg),
      fallback: readCategoricalDefault(config as Cfg),
    }),
    write: (config: NodeConfig, v: FacetValue): NodeConfig =>
      (v.widget === 'palette' ? writeCategoricalPalette(config as Cfg, v.entries, v.fallback) as NodeConfig : config),
  }]])],
  ['getColorConstant', new Map([['colorConstant', {
    label: 'Color',
    widget: 'color' as const,
    read: (config: NodeConfig): FacetValue => ({ widget: 'color', color: readColorConstant(config as Cfg) }),
    write: (config: NodeConfig, v: FacetValue): NodeConfig =>
      (v.widget === 'color' ? writeColorConstant(config as Cfg, v.color) as NodeConfig : config),
  }]])],
]);

/** The spec for one (nodeType, facet), or `undefined` when that node declares no
 *  such facet. */
export function facetSpecFor(nodeType: string, facet: string): FacetSpec | undefined {
  return FACET_SPECS.get(nodeType)?.get(facet);
}

/** Every facet a node type declares, in table order. */
function facetsFor(nodeType: string): string[] {
  return [...(FACET_SPECS.get(nodeType)?.keys() ?? [])];
}

// ---------------------------------------------------------------------------
// Eligibility — what pick mode offers
// ---------------------------------------------------------------------------

const DEFAULT_CLASSES: ReadonlySet<ControlClass> = new Set<ControlClass>(['A', 'B', 'C', 'D']);

/**
 * Every parameter of ONE node a control may bind, in render order: the inline
 * port widgets first (class A, in port order), then the scalar config keys
 * (class B), then the model-element pickers (class C — P4).
 *
 * `connectedHandles` is the set of TARGET handle ids wired on this node inside
 * the macro (built from `def.edges` exactly as `countMacroSubgraphIssues` does).
 * A wired port is still OFFERED — the control renders disabled with the reason
 * (D2), the *temporarily unavailable ⇒ grey it* arm of the enabled-control
 * doctrine — but it is flagged so pick mode can say so.
 */
export function eligibleControlKeys(
  nodeType: string,
  config: NodeConfig,
  model: CAModel,
  connectedHandles?: ReadonlySet<string>,
  classes: ReadonlySet<ControlClass> = DEFAULT_CLASSES,
): ControlKeyDescriptor[] {
  const def = getNodeDef(nodeType);
  if (!def) return [];
  const out: ControlKeyDescriptor[] = [];

  if (classes.has('A')) {
    const { inputs } = getEffectivePorts(nodeType, config, model);
    for (const port of inputs) {
      if (port.category !== 'value') continue;
      const configKey = `_port_${port.id}`;
      if (isExcludedControlKey(configKey)) continue;
      const w = inlineWidgetFor(nodeType, config, port, model);
      if (!w.kind) continue;
      const row: ControlKeyDescriptor = {
        configKey, label: port.label, kind: w.kind, klass: 'A',
      };
      if (w.kind === 'tag') row.options = (w.tagOptions ?? []).map((t, i) => opt(String(i), t));
      if (connectedHandles?.has(handleId(port))) row.wired = true;
      out.push(row);
    }
  }

  if (classes.has('B')) {
    for (const key of scalarKeysFor(nodeType)) {
      if (isExcludedControlKey(key)) continue;
      const spec = scalarSpecFor(nodeType, key);
      if (!spec) continue;
      const kind = typeof spec.kind === 'function' ? spec.kind(config, model) : spec.kind;
      if (!kind) continue;
      const row: ControlKeyDescriptor = { configKey: key, label: spec.label, kind, klass: 'B' };
      const options = typeof spec.options === 'function' ? spec.options(config, model) : spec.options;
      if (options) row.options = options;
      out.push(row);
    }
  }

  if (classes.has('C')) {
    // The key set comes from `ELEMENT_CONFIG_KEYS` — the table the ~32 in-node
    // pickers were extracted into — NOT from `def.defaultConfig`, which is a
    // placeholder key source (a node type that leaves its picker unset declares
    // no default for it, so half these keys never appear there).
    for (const key of elementKeysFor(nodeType)) {
      if (isExcludedControlKey(key)) continue;
      const spec = elementSpecFor(nodeType, key)!;
      if (spec.coupled) continue;      // the in-node picker writes siblings too
      out.push({ configKey: key, label: spec.label, kind: 'element', klass: 'C', options: spec.options(model) });
    }
  }

  if (classes.has('D')) {
    // A facet has no `configKey` — it addresses the WHOLE editor, so the member
    // keys stay excluded and cannot be reached from here either.
    for (const facet of facetsFor(nodeType)) {
      out.push({ configKey: '', facet, label: facetSpecFor(nodeType, facet)!.label, kind: 'facet', klass: 'D' });
    }
  }

  return out;
}

/**
 * The `ControlTarget` one offered row binds to — the ONE place the row's shape
 * decides the target's shape, so no caller has to branch on `klass`.
 */
export function controlTargetOf(nodeId: string, row: ControlKeyDescriptor): ControlTarget {
  return row.facet
    ? { kind: 'facet', nodeId, facet: row.facet }
    : { kind: 'config', nodeId, configKey: row.configKey };
}

/** The two ways pick mode can OFFER one eligible parameter. */
export interface PickTargetPartition {
  /** Its widget is on screen — a translucent hotspot is drawn ON TOP of it. */
  hotspots: ControlKeyDescriptor[];
  /** Its widget is NOT rendered right now — offered in the compact secondary
   *  fallback list instead. */
  fallback: ControlKeyDescriptor[];
}

/**
 * ═══ THE ELIGIBILITY-INTERSECTION INVARIANT ═══
 *
 * Split the parameters `eligibleControlKeys` offered into the ones pick mode can
 * cover WITH AN ON-TOP HOTSPOT (their widget was measured in the DOM) and the
 * ones it must offer as a fallback row instead.
 *
 * Three properties, and each is load-bearing:
 *
 *   1. **ELIGIBILITY COMES ONLY FROM `rows`.** A `data-ctl-key` marker in the
 *      DOM can never ADD a target — a key that is measured but not eligible
 *      (a COUPLED class-C picker shares its element list, and every marked
 *      widget of a node type where that key is not in the tables) is DROPPED
 *      here. The markers are a POSITION source, never an authority.
 *   2. **EXACTLY ONCE.** `hotspots` and `fallback` partition `rows` — no
 *      parameter is offered twice, and none is silently lost.
 *   3. **ORDER IS PRESERVED** within each side, so the fallback list reads in
 *      the same order the node's own inventory does.
 *
 * A key is in `fallback` exactly when its widget is not on screen: a WIRED
 * class-A port (no widget is rendered for one), a widget hidden by a collapsed
 * editor (the Expression formula) or by `hiddenPorts` / a mode. Hiding those
 * would make a genuinely bindable parameter unreachable, which is the opposite
 * of what the enabled-control doctrine asks for — so they are offered, visibly
 * subordinate to the in-place hotspots.
 *
 * ⚠ **FACETS ARE MEASURED IN THEIR OWN NAMESPACE** (`data-ctl-facet`, hence a
 * second set). Folding them into `measuredKeys` would make a config key that
 * happens to share a facet's name able to claim its hotspot — impossible today,
 * but exactly the class of silent mis-binding the position/authority split
 * exists to rule out.
 */
export function partitionPickTargets(
  rows: readonly ControlKeyDescriptor[],
  measuredKeys: ReadonlySet<string>,
  measuredFacets: ReadonlySet<string> = new Set(),
): PickTargetPartition {
  const hotspots: ControlKeyDescriptor[] = [];
  const fallback: ControlKeyDescriptor[] = [];
  for (const r of rows) {
    const on = r.facet ? measuredFacets.has(r.facet) : measuredKeys.has(r.configKey);
    (on ? hotspots : fallback).push(r);
  }
  return { hotspots, fallback };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const findDef = (macroDefs: readonly MacroDef[], defId: string): MacroDef | undefined =>
  macroDefs.find(d => d.id === defId);

/**
 * Walk a `ControlTarget` to its ultimate WRITE ADDRESS, following chained
 * (`kind: 'control'`) targets through nested macro instances until a `config`
 * target is reached (D4).
 *
 * ⚠ The returned `defId` may be a NESTED def — a chained write does NOT land in
 * the def that owns the control, which is exactly why `applyControlValue`
 * returns the def to dispatch rather than assuming it.
 *
 * Cycle-guarded by a `seen` set of `defId::controlId` PLUS a depth cap
 * mirroring the three guards that already exist (`expandMacros` 20,
 * `MAX_MACRO_DEPTH` 20, `isMacroAvailableOnGraph`'s `seen`).
 */
export function resolveTarget(
  macroDefs: readonly MacroDef[],
  defId: string,
  target: ControlTarget,
  seen: Set<string> = new Set(),
  depth = 0,
): { ok: true; at: ResolvedTarget } | { ok: false; block: ControlBlock } {
  if (depth > CONTROL_MAX_CHAIN_DEPTH) return { ok: false, block: 'cycle' };
  const def = findDef(macroDefs, defId);
  if (!def) return { ok: false, block: 'orphan-def' };
  const node = def.nodes.find(n => n.id === target.nodeId);
  if (!node) return { ok: false, block: 'orphan-node' };

  if (target.kind === 'config') return { ok: true, at: { defId, nodeId: node.id, configKey: target.configKey } };
  // A FACET is a leaf exactly like a config key — it names a multi-key editor of
  // THIS node, so the walk ends here (D11).
  if (target.kind === 'facet') return { ok: true, at: { defId, nodeId: node.id, configKey: '', facet: target.facet } };

  // Chained: the node must be a macro INSTANCE, and the def it points at must
  // still declare the named control.
  const innerId = node.data?.config?.macroDefId as string | undefined;
  if (node.data?.nodeType !== 'macro' || !innerId) return { ok: false, block: 'orphan-node' };
  const inner = findDef(macroDefs, innerId);
  if (!inner) return { ok: false, block: 'orphan-def' };
  const key = `${innerId}::${target.controlId}`;
  if (seen.has(key)) return { ok: false, block: 'cycle' };
  seen.add(key);
  const inner_ctl = (inner.controls ?? []).find(c => c.id === target.controlId);
  if (!inner_ctl) return { ok: false, block: 'orphan-control' };
  return resolveTarget(macroDefs, innerId, inner_ctl.target, seen, depth + 1);
}

/** Which target handles are wired on each node inside a def — the same build
 *  `countMacroSubgraphIssues` does (nodeValidation.ts L825-832). */
function connectedHandlesOf(def: MacroDef, nodeId: string): Set<string> {
  const out = new Set<string>();
  for (const e of def.edges) {
    if (e.target === nodeId && e.targetHandle) out.add(e.targetHandle);
  }
  return out;
}

/**
 * Everything the closed instance needs to render ONE control.
 *
 * NEVER returns null: an unresolvable control comes back with `block` + `reason`
 * so it renders DISABLED WITH ITS REASON (D8 — report, never drop). Auto-delete
 * is rejected outright: a node delete inside the macro is UNDOABLE, and Ctrl+Z
 * would restore the node but not a destroyed control, so one mis-click would
 * silently destroy the author's named interface.
 *
 * `openScopeIds` is the currently-open macro scope chain (R7): an instance-side
 * write against the def being edited would be clobbered by the next 100 ms
 * debounce tick, so such a control renders disabled instead.
 */
export function resolveControlDescriptor(
  model: CAModel,
  defId: string,
  control: MacroControl,
  openScopeIds?: readonly string[],
): ControlDescriptor {
  const macroDefs = model.macroDefs ?? [];
  const label = control.name;
  const blocked = (block: ControlBlock, resolved: ResolvedTarget | null = null): ControlDescriptor =>
    ({ kind: 'text', value: '', label, resolved, block, reason: CONTROL_BLOCK_REASON[block] });

  const res = resolveTarget(macroDefs, defId, control.target);
  if (!res.ok) return blocked(res.block);
  const at = res.at;

  const ownerDef = findDef(macroDefs, at.defId);
  if (!ownerDef) return blocked('orphan-def');
  const node = ownerDef.nodes.find(n => n.id === at.nodeId);
  if (!node) return blocked('orphan-node', at);
  const nodeType = node.data?.nodeType;
  if (!nodeType || !getNodeDef(nodeType)) return blocked('orphan-node', at);
  const config = (node.data.config ?? {}) as NodeConfig;

  // --- class D: a FACET resolves to the node's own parse of its editor -------
  if (at.facet) {
    const spec = facetSpecFor(nodeType, at.facet);
    // A node retyped (or a hand-edited facet name) no longer declaring it is the
    // facet's `orphan-key` — reported, never silently dropped.
    if (!spec) return blocked('orphan-key', at);
    const base: ControlDescriptor = {
      kind: 'facet', value: '', label, facet: spec.read(config), resolved: at,
    };
    if (openScopeIds && openScopeIds.includes(at.defId)) {
      return { ...base, block: 'scope-open', reason: CONTROL_BLOCK_REASON['scope-open'] };
    }
    return base;
  }

  if (isExcludedControlKey(at.configKey)) return blocked('orphan-key', at);

  const built = describeKey(nodeType, config, model, at.configKey, ownerDef, at.nodeId);
  if (!built) return blocked('orphan-key', at);

  // R7 — the def that OWNS the key is open for editing.
  if (openScopeIds && openScopeIds.includes(at.defId)) {
    return { ...built, label, resolved: at, block: 'scope-open', reason: CONTROL_BLOCK_REASON['scope-open'] };
  }
  if (built.wired) {
    return { ...built, label, resolved: at, block: 'wired', reason: CONTROL_BLOCK_REASON.wired };
  }
  return { kind: built.kind, value: built.value, label, options: built.options, limits: built.limits, resolved: at };
}

interface BuiltKey { kind: ControlWidgetKind; value: string; options?: ReadonlyArray<ControlOption>; limits?: DragLimits; wired?: boolean }

/** Resolve ONE (nodeType, configKey) to its live kind / value / options. The
 *  shared core of `resolveControlDescriptor`; `null` ⇒ the key is not a
 *  parameter this node has in its current configuration. */
function describeKey(
  nodeType: string,
  config: NodeConfig,
  model: CAModel,
  configKey: string,
  ownerDef: MacroDef,
  nodeId: string,
): BuiltKey | null {
  // --- class A ------------------------------------------------------------
  if (configKey.startsWith('_port_')) {
    const portId = configKey.slice('_port_'.length);
    const port = getEffectivePorts(nodeType, config, model).inputs.find(p => p.id === portId);
    if (!port || port.category !== 'value') return null;
    const w = inlineWidgetFor(nodeType, config, port, model);
    if (!w.kind) return null;
    const wired = connectedHandlesOf(ownerDef, nodeId).has(handleId(port));
    const value = (config[configKey] as string) ?? port.defaultValue ?? '';
    const out: BuiltKey = { kind: w.kind, value: String(value), limits: w.limits, wired };
    if (w.kind === 'tag') out.options = (w.tagOptions ?? []).map((t, i) => opt(String(i), t));
    return out;
  }

  // --- class B ------------------------------------------------------------
  const spec = scalarSpecFor(nodeType, configKey);
  if (spec) {
    const kind = typeof spec.kind === 'function' ? spec.kind(config, model) : spec.kind;
    if (!kind) return null;
    const options = typeof spec.options === 'function' ? spec.options(config, model) : spec.options;
    const raw = config[configKey];
    const value = raw === undefined ? (spec.defaultValue ?? '') : String(raw);
    return options ? { kind, value, options } : { kind, value, limits: settingLimits(configKey) };
  }

  // --- class C ------------------------------------------------------------
  // A COUPLED key is refused here as well as in `eligibleControlKeys`, so a
  // hand-edited (or older) control naming one reports `orphan-key` rather than
  // writing half a state the in-node editor never produces.
  const espec = elementSpecFor(nodeType, configKey);
  if (espec && !espec.coupled) {
    return { kind: 'element', value: String(config[configKey] ?? ''), options: espec.options(model) };
  }

  return null;
}

/** The interface editor's subtitle for a bound target: `Node label · Parameter
 *  label`. Resolved from the SAME descriptor the instance renders, so the editor
 *  can never name a parameter the resolver does not know about.
 *
 *  The node half prefers the author's OWN rename (`data.label`, the strip CaNode
 *  draws above the type header) over the node type's display label — the author
 *  is looking for the box they named "Reproduction", not for one of the four
 *  Compare nodes on the canvas. */
export function describeControlTarget(
  model: CAModel,
  defId: string,
  control: MacroControl,
): { text: string; block?: ControlBlock } {
  const macroDefs = model.macroDefs ?? [];
  const res = resolveTarget(macroDefs, defId, control.target);
  if (!res.ok) return { text: CONTROL_BLOCK_REASON[res.block], block: res.block };
  const ownerDef = findDef(macroDefs, res.at.defId);
  const node = ownerDef?.nodes.find(n => n.id === res.at.nodeId);
  const nodeType = node?.data?.nodeType;
  const def = nodeType ? getNodeDef(nodeType) : undefined;
  if (!def || !node) return { text: CONTROL_BLOCK_REASON['orphan-node'], block: 'orphan-node' };
  const nodeLabelOf = () => node.data?.label?.trim() || displayNodeLabel(def);
  if (res.at.facet) {
    const spec = facetSpecFor(nodeType!, res.at.facet);
    return spec
      ? { text: `${nodeLabelOf()} · ${spec.label}` }
      : { text: CONTROL_BLOCK_REASON['orphan-key'], block: 'orphan-key' };
  }
  const built = describeKey(nodeType!, (node.data.config ?? {}) as NodeConfig, model, res.at.configKey, ownerDef!, res.at.nodeId);
  const keyLabel = built
    ? (eligibleControlKeys(nodeType!, (node.data.config ?? {}) as NodeConfig, model)
      .find(k => k.configKey === res.at.configKey)?.label ?? res.at.configKey)
    : res.at.configKey;
  return { text: `${nodeLabelOf()} · ${keyLabel}`, ...(built ? {} : { block: 'orphan-key' as const }) };
}

// ---------------------------------------------------------------------------
// The write path — ONE dispatch (D6)
// ---------------------------------------------------------------------------

/**
 * Build the ONE `updateMacro` a control edit dispatches.
 *
 * Returns the def that OWNS the key — which for a CHAINED control is a NESTED
 * def, not the one holding the control — together with its fully-patched node
 * array. The caller does exactly ONE dispatch; building the merged object first
 * is the documented "never call updateConfig twice in sequence" rule.
 *
 * Returns `null` when the control is BLOCKED (orphaned / circular / wired /
 * scope-open) — a disabled control's handler must be inert, and returning null
 * makes that structural rather than a UI convention.
 *
 * Every UNTOUCHED node keeps its object IDENTITY (only the target node is
 * rebuilt), so React's memoised nodes do not re-render for a sibling's edit.
 */
export function applyControlValue(
  model: CAModel,
  defId: string,
  control: MacroControl,
  value: string,
  openScopeIds?: readonly string[],
): { defId: string; nodes: GraphNode[] } | null {
  const at = writableTarget(model, defId, control, openScopeIds);
  // A FACET is written by `applyControlFacet`; a one-key write against one would
  // be exactly the half-state the coupled-write rule forbids.
  if (!at || at.facet) return null;
  return patchNodeConfig(model, at, cfg => ({ ...cfg, [at.configKey]: value }));
}

/**
 * Build the ONE `updateMacro` a class-D FACET edit dispatches (D11).
 *
 * ⚠ **THE WHOLE CONFIG IS BUILT BY THE NODE'S OWN WRITER**, never key by key
 * here — that is what makes an instance edit byte-identical to the same edit
 * made inside the macro, and what carries the Option-A alpha gate for free. A
 * value whose `widget` tag does not match the spec's is REFUSED (returning
 * `null`) rather than coerced.
 *
 * Same contract as `applyControlValue` otherwise: `null` for a blocked control,
 * the OWNING def (a nested one for a chained control), and every untouched node
 * keeps its object identity.
 */
export function applyControlFacet(
  model: CAModel,
  defId: string,
  control: MacroControl,
  value: FacetValue,
  openScopeIds?: readonly string[],
): { defId: string; nodes: GraphNode[] } | null {
  const at = writableTarget(model, defId, control, openScopeIds);
  if (!at || !at.facet) return null;
  const ownerDef = findDef(model.macroDefs ?? [], at.defId);
  const node = ownerDef?.nodes.find(n => n.id === at.nodeId);
  const nodeType = node?.data?.nodeType;
  const spec = nodeType ? facetSpecFor(nodeType, at.facet) : undefined;
  if (!spec || spec.widget !== value.widget) return null;
  return patchNodeConfig(model, at, cfg => spec.write(cfg, value));
}

/** The resolved write address of a control that is actually WRITABLE — `null`
 *  when it is blocked (orphaned / circular / wired / scope-open). Returning null
 *  is what makes a disabled control's handler inert STRUCTURALLY rather than by
 *  UI convention. */
function writableTarget(
  model: CAModel,
  defId: string,
  control: MacroControl,
  openScopeIds?: readonly string[],
): ResolvedTarget | null {
  const desc = resolveControlDescriptor(model, defId, control, openScopeIds);
  return desc.block || !desc.resolved ? null : desc.resolved;
}

/** Rebuild ONE node's config inside its owning def, preserving every other
 *  node's object IDENTITY (so React's memoised nodes do not re-render for a
 *  sibling's edit). */
function patchNodeConfig(
  model: CAModel,
  at: ResolvedTarget,
  next: (config: NodeConfig) => NodeConfig,
): { defId: string; nodes: GraphNode[] } | null {
  const ownerDef = findDef(model.macroDefs ?? [], at.defId);
  if (!ownerDef) return null;
  let hit = false;
  const nodes = ownerDef.nodes.map(n => {
    if (n.id !== at.nodeId) return n;
    hit = true;
    return { ...n, data: { ...n.data, config: next((n.data.config ?? {}) as NodeConfig) } };
  });
  if (!hit) return null;
  return { defId: at.defId, nodes };
}
