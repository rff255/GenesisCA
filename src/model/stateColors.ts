import { buildTagColors } from '../modeler/vpl/compiler/linkedOutputMappings';
import type { Attribute, CAModel, Mapping } from './types';

/** The colours of the states on a diagram, for whoever reads it. The simulation never asks. */

/** The views that paint `attr` by themselves, and so have a colour for each of its options. */
export const viewsOf = (model: CAModel, attr: Attribute): Mapping[] =>
  [...model.mappings, ...(model.agentMappings ?? [])].filter(m => m.isAttributeToColor && m.linked && m.linkedAttributeId === attr.id);

/** The view the diagram takes its colours from. One that is gone, or paints another attribute
 *  by now, is none: so nothing has to follow when a view changes. */
export const viewOfColors = (model: CAModel, attr: Attribute): Mapping | undefined =>
  viewsOf(model, attr).find(m => m.id === attr.diagram?.colorsOf);

/** One per state, in their order: '#rrggbb', or none. */
export function stateColors(model: CAModel, attr: Attribute): Array<string | undefined> {
  const view = viewOfColors(model, attr), hex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  if (view) return buildTagColors(view, attr).map(c => `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`);
  return (attr.diagram?.states ?? []).map(s => s.color);
}
