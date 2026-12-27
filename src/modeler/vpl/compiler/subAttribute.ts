/** Sub-attribute helpers shared across compile targets.
 *
 *  A sub-attribute is a cell or agent attribute marked as "only well-defined" when a
 *  parent (Tag or Boolean) attribute holds one of the configured parent
 *  values. The schema fields (parentAttributeId, parentValues, undefinedValue)
 *  live on Attribute; this module groups the logic for inspecting them.
 *
 *  Two kinds of guard emission are needed by compilers:
 *    - Scalar reads (GetCellAttribute, GetNeighborAttributeByIndex, etc.) wrap
 *      the read with `parent_matches ? raw_read : undefinedValue`.
 *    - Iteration contexts (GetNeighborsAttribute scratch fill, FilterNeighbors
 *      predicate, indicator aggregation, copy lines) skip / scrub non-matching
 *      cells via the parent-match expression as a guard.
 *
 *  A parent may be a sub-attribute itself. An entity HAS an attribute only when every
 *  parent up the chain has a matching value; `subAttrInfo().owners` is that chain and
 *  every guard must test all of it. Agents use the same rules over `agentAttributes`.
 *
 *  This file provides JS-string helpers. WASM / WebGPU emitters use their own
 *  target-specific helpers but share `subAttributesOf` and `isSubAttribute`. */

import type { Attribute, CAModel } from '../../../model/types';
import { optionsIn } from '../../../model/stateMachine';

/** One link of the chain: `parent` must hold one of `values` (as stored, a number). */
export interface AttrOwner { parent: Attribute; values: number[] }

export interface SubAttrInfo {
  /** The nearest parent, and its enabling values: groups resolved to their states. */
  parent: Attribute;
  parentValues: string[];
  undefinedValue: string | undefined;
  /** The whole chain, nearest parent first. The attribute is there when ALL match. */
  owners: AttrOwner[];
}

/** True iff this attribute is a sub-attribute (has a configured parent). */
export function isSubAttribute(attr: Attribute | undefined): attr is Attribute & { parentAttributeId: string } {
  return !!attr && typeof attr.parentAttributeId === 'string' && attr.parentAttributeId.length > 0;
}

/** Lookup the resolved parent attribute and value set for a sub-attribute.
 *  Returns null when `attr` is not a sub-attribute, or when the parent has
 *  been deleted, or when no parent values are configured. (Groups without states
 *  ARE configured: nothing has the attribute.) `model` is anything whose
 *  `attributes` hold the attribute and its parents — see `attrsUnderRoot`. */
export function subAttrInfo(
  attr: Attribute | undefined,
  model: { attributes: Attribute[] } | CAModel,
): SubAttrInfo | null {
  const owners: AttrOwner[] = [];
  let direct: { parent: Attribute; parentValues: string[] } | null = null;
  const seen = new Set<Attribute>();
  for (let a = attr; isSubAttribute(a) && !seen.has(a);) {
    seen.add(a);
    const child = a;
    const parent = model.attributes.find(p => p.id === child.parentAttributeId);
    const groups = child.parentGroups ?? [];
    if (!parent || (child.parentValues ?? []).length + groups.length === 0) break;
    const inGroups = parent.diagram ? groups.flatMap(g => optionsIn(parent.diagram!, g) ?? []) : [];
    const parentValues = [...new Set([...(child.parentValues ?? []), ...inGroups.map(String)])];
    direct ??= { parent, parentValues };
    owners.push({ parent, values: parentValues.map(v => parentValueToInt(parent, v)) });
    a = parent;
  }
  return direct && { ...direct, undefinedValue: attr!.undefinedValue, owners };
}

/** Does an entity have the attribute, given what it stores in each parent? */
export function ownersMatch(owners: readonly AttrOwner[], valueOf: (parentId: string) => number | undefined): boolean {
  return owners.every(o => { const v = valueOf(o.parent.id); return v !== undefined && o.values.includes(v); });
}

/** Event nodes whose rules run for an agent, not for a cell. */
export const AGENT_ROOT_TYPES: ReadonlySet<string> = new Set(['behaviourStep', 'divisionEvent', 'agentInit', 'agentPeriodic', 'agentOutputMapping', 'agentInputMapping']);

/** The attributes the rules under this event node call their own: the agents' or the cells'. */
export function attrsUnderRoot(model: CAModel, rootType: string): { attributes: Attribute[] } {
  return AGENT_ROOT_TYPES.has(rootType) ? { attributes: model.agentAttributes ?? [] } : model;
}

/** The attributes that decide whether an entity has `attrId`: reading it reads them too. */
export function ownerIdsOf(list: { attributes: Attribute[] }): (attrId: string) => string[] {
  return id => subAttrInfo(list.attributes.find(a => a.id === id), list)?.owners.map(o => o.parent.id) ?? [];
}

/** All sub-attributes in the model, in declaration order. */
export function subAttributesOf(model: { attributes: Attribute[] } | CAModel): Attribute[] {
  return model.attributes.filter(a => !a.isModelAttribute && isSubAttribute(a));
}

/** Convert a stored string value (matching Attribute.defaultValue's encoding)
 *  to a JS literal. Falls back to a type-appropriate zero when missing or
 *  malformed. Mirrors how SetAttribute/getInlineValue treat inline numeric
 *  ports — bool 'true'/'false' → '1'/'0', tag indices → integer literal,
 *  float/integer → numeric string. */
export function attrValueLiteralJS(attr: Attribute, valueStr: string | undefined): string {
  const raw = valueStr ?? attr.defaultValue ?? '';
  switch (attr.type) {
    case 'bool':
      return raw === 'true' || raw === '1' ? '1' : '0';
    case 'integer':
    case 'tag':
    case 'neighborIndex': {
      const n = parseInt(raw, 10);
      return Number.isFinite(n) ? String(n) : '0';
    }
    case 'float': {
      const n = parseFloat(raw);
      return Number.isFinite(n) ? String(n) : '0';
    }
    case 'color':
      // Color is model-only; cell sub-attributes can't be color. Defensive fallback.
      return '0';
    default:
      return '0';
  }
}

/** What a rule reads from an entity that does not have the sub-attribute. */
export function undefinedNumber(attr: Attribute): number {
  return Number(attrValueLiteralJS(attr, attr.undefinedValue));
}

/** Convert a parentValues entry (string) to the integer that the parent's
 *  typed-array storage holds. Tag parent: index as integer. Bool parent: 0/1.
 *  Exported so non-compile-target consumers (e.g. the simulator's Manual Brush
 *  worker handler) share the canonical encoding rule. */
export function parentValueToInt(parent: Attribute, raw: string): number {
  if (parent.type === 'bool') return raw === 'true' || raw === '1' ? 1 : 0;
  if (parent.type === 'tag') {
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** JS expression that evaluates true when the entity at `idxExpr` has the attribute:
 *  every parent of the chain holds one of its values. Read or write buffer per `buf`. */
export function parentMatchExprJS(owners: readonly AttrOwner[], idxExpr: string, buf: 'r' | 'w' = 'r'): string {
  const one = ({ parent, values }: AttrOwner): string => {
    // Compact: dedupe and emit an OR chain. Typical models have 1–4 values.
    const tests = [...new Set(values)].map(l => `${buf}_${parent.id}[${idxExpr}] === ${l}`);
    return tests.join(' || ') || 'false';
  };
  return owners.length === 1 ? one(owners[0]!) : owners.map(o => `(${one(o)})`).join(' && ');
}
