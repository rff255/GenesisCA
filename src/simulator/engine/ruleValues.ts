// The pure half of what the worker measures for rules that read a COMPUTED indicator.
// When it is measured, and who sees it: docs/areas/state-machines.md, "Order inside a generation".

import type { RuleUse } from '../../modeler/vpl/compiler/graphScans';
import { linkedSource } from '../../model/indicatorSource';
import { DEFAULT_GRAPH_METRIC, GRAPH_METRICS, isGraphFrequencyMetric, type GraphMetric } from './graphMetrics';

export interface RuleMeasure {
  /** Its place in `_indicators`, and its id: of the indicator, or of the one category. */
  slot: number;
  id: string;
  /** The model's own indicator. */
  of: string;
  /** A metric of the bond graph, or an attribute of the cells, or of the `agents`. */
  metric?: GraphMetric;
  attrId?: string;
  agents?: boolean;
  /** One category: its name, and the number that is stored for it. Absent: a total. */
  category?: string;
  held?: number;
  /** Summed over the generations of a run. */
  accumulated: boolean;
  /** Only the periodic events read it, so it is needed only when one is due. */
  eventsOnly: boolean;
}

interface IndicatorShape {
  id: string; kind: string; accumulationMode: string;
  linkedAttributeId?: string; linkedAggregation?: string; graphMetric?: string;
  counts?: { of: string; category: string };
}

interface AttributeShape { id: string; type: string; tagOptions?: string[]; isModelAttribute?: boolean }

/** What to measure for `use`. An indicator with no single number is not in the list. */
export function planRuleMeasures(
  indicators: readonly IndicatorShape[], use: RuleUse, attributes: readonly AttributeShape[], agentAttributes: readonly AttributeShape[] | undefined,
): RuleMeasure[] {
  return indicators.flatMap((ind, slot): RuleMeasure[] => {
    const always = use.reads.includes(ind.id);
    if (!always && !use.eventReads.includes(ind.id)) return [];
    const base = ind.counts ? indicators.find(i => i.id === ind.counts!.of) : ind;
    if (!base) return [];
    const category = ind.counts?.category;
    const accumulated = base.kind === 'linked' && base.accumulationMode === 'accumulated';
    const common = { slot, id: ind.id, of: base.id, category, accumulated, eventsOnly: !always && !accumulated };
    if (base.kind === 'graph') {
      const metric = (GRAPH_METRICS as readonly string[]).includes(base.graphMetric ?? '') ? base.graphMetric as GraphMetric : DEFAULT_GRAPH_METRIC;
      return isGraphFrequencyMetric(metric) === (category !== undefined) ? [{ ...common, metric }] : [];
    }
    const source = linkedSource(base.linkedAttributeId, attributes, agentAttributes), attr = source?.attr;
    if (!attr || (base.linkedAggregation === 'total') !== (category === undefined)) return [];
    const held = category === undefined ? undefined
      : attr.type === 'bool' ? (category === 'true' ? 1 : 0)
        : attr.type === 'tag' ? (attr.tagOptions ?? []).indexOf(category) : Number(category);
    return [{ ...common, attrId: attr.id, held, ...(source!.agents && { agents: true }) }];
  });
}

type Numbers = { readonly [i: number]: number };

/** The totals and counts of one attribute, in one pass over the cells or agents that `has` it. */
export function measureCells(ms: readonly RuleMeasure[], values: Numbers, total: number, has: ((i: number) => boolean) | null): number[] {
  const out = ms.map(() => 0);
  const held = ms.map(m => m.held);
  for (let i = 0; i < total; i++) {
    if (has && !has(i)) continue;
    const v = values[i]!;
    for (let k = 0; k < held.length; k++) {
      if (held[k] === undefined) out[k]! += v;
      else if (held[k] === v) out[k]! += 1;
    }
  }
  return out;
}

/** The running sums of the accumulated ones: the board of each generation after the one the
 *  run started from counts once, also when it is measured again after an edit. */
export class RuleSums {
  private readonly sums = new Map<string, { before: number; value: number; generation: number }>();
  private start = 0;

  restart(generation: number): void { this.sums.clear(); this.start = generation; }

  forget(id: string): void { this.sums.delete(id); }

  add(id: string, generation: number, measured: number): number {
    const s = this.sums.get(id) ?? { before: 0, value: 0, generation };
    if (s.generation !== generation) { s.before = s.value; s.generation = generation; }
    s.value = s.before + (generation === this.start ? 0 : measured);
    this.sums.set(id, s);
    return s.value;
  }
}
