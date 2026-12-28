import type { CAModel, Indicator } from './types';
import { linkedAttributeOf, type WithAttributes } from './indicatorSource';
import { resolveMaxBonds } from './centerBased';
import { indicatorIsFrequencyShaped, indicatorScalarBlocker } from './indicatorValue';
import { degreeHistogramKeys } from '../simulator/engine/graphMetrics';

/**
 * ONE CATEGORY of an indicator that counts each value apart: "how many cells (or agents) are Kelp".
 * That is a single number, so a rule can read it (Get Indicator, a diagram's formula). A
 * category is named as End Conditions and the Overseer name it: the tag's option,
 * "true" / "false", a whole number, or a number of bonds.
 */

/** What a category of `ind` can be: one of a list, or any whole number. Undefined: `ind`
 *  does not count values apart, or its groups are only known while it runs (Decimal). */
export function categoryChoice(ind: Indicator, model: WithAttributes & Pick<CAModel, 'centerBased'>): string[] | 'number' | undefined {
  if (!indicatorIsFrequencyShaped(ind)) return undefined;
  if (ind.kind === 'graph') return degreeHistogramKeys(resolveMaxBonds(model.centerBased));
  const attr = linkedAttributeOf(ind, model);
  if (attr?.type === 'bool') return ['true', 'false'];
  if (attr?.type === 'tag') return attr.tagOptions ?? [];
  return attr?.type === 'integer' ? 'number' : undefined;
}

/** Why a rule cannot read this choice as one number, or null. For after the name. */
export function indicatorReadBlocker(ind: Indicator, category: unknown, model: WithAttributes & Pick<CAModel, 'centerBased'>): string | null {
  const choice = categoryChoice(ind, model);
  if (!choice) {
    const blocker = indicatorScalarBlocker(ind);
    return blocker && `is ${blocker}`;
  }
  const chosen = String(category ?? '');
  if (chosen === '') return 'counts each value apart: choose which one to read';
  if (choice === 'number' ? !/^-?\d+$/.test(chosen) : !choice.includes(chosen)) return `has no value "${chosen}"`;
  return null;
}
