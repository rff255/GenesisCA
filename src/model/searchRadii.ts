import type { CAModel, CenterBasedConfig } from './types';
import { CENTER_BASED_DEFAULTS, cbNum } from './centerBased';
import { AGENT_SEARCH_TYPES } from '../modeler/vpl/compiler/agentHashWalk';
import { DENSITY_RADIUS_HANDLE as RADIUS, densityRadiusInlineActive } from '../modeler/vpl/compiler/densityExpand';
import { multiAttrSlotIndices, slotAttrKey, slotPortId } from '../modeler/vpl/compiler/multiAttrExpand';
import { runningNodes, type RulePlace, type RunningNode } from './ruleScan';

/**
 * HOW FAR THE RULES OF A MODEL LOOK FOR AGENTS: every search that runs (ruleScan.ts), with
 * its radius if that is known before the run, and where the user finds it. The size of the
 * bins, the row in Properties and the drawn vision all ask here.
 */

export interface AgentSearch {
  nodeType: string;
  /** Undefined: calculated while running. */
  radius?: number;
  /** The model attribute the radius is read from. `radius` is then its value in the file,
   *  and a slider or a rule can change it during a run. */
  attributeId?: string;
  /** It runs in every generation (or for every picture): not only at the start, now and then,
   *  when painting, or at a division. */
  often: boolean;
  /** The half angle of Get Agents In View and Sense Hemifield, and other settings of the node. */
  config: Readonly<Record<string, unknown>>;
  place: RulePlace;
}

function findSearches(model: CAModel): AgentSearch[] {
  const radiusOf = ({ config, from }: RunningNode): Pick<AgentSearch, 'radius' | 'attributeId'> => {
    const wire = from(RADIUS);
    if (!wire?.node) return known(config._port_radius, 5);
    const { nodeType, config: source = {} } = wire.node.data;
    if (nodeType === 'getConstant') {
      const { constType, constValue } = source;
      return known(constType === 'bool' ? Number(constValue === 'true') : constType === 'float' ? constValue : parseInt(String(constValue), 10), 0);
    }
    if (nodeType !== 'getModelAttribute') return {};
    const slot = multiAttrSlotIndices(source).find(i => wire.output === `output_value_${slotPortId(i)}`);
    const id = String((slot === undefined ? source.attributeId : source[slotAttrKey(slot)]) ?? '');
    const attr = model.attributes.find(a => a.id === id && a.isModelAttribute);
    return attr?.type === 'integer' || attr?.type === 'float' ? { ...known(attr.defaultValue, 0), attributeId: id } : {};
  };
  const searches = ({ type, config, from }: RunningNode): boolean => AGENT_SEARCH_TYPES.has(type)
    || (type === 'neighbourCensus' && config.source === 'nearby')
    || (type === 'neighbourDensity' && (!!from(RADIUS) || densityRadiusInlineActive(config)));

  return runningNodes(model).filter(searches).flatMap(n => {
    const { type, config, place, when, formula } = n, search = { nodeType: type, often: when === 'often', config, place };
    if (!formula) return [{ ...search, ...radiusOf(n) }];
    // A radius that is being typed is not one yet.
    return formula.kind === 'agentCount' && formula.radius?.trim() && Number.isFinite(Number(formula.radius)) ? [{ ...search, ...known(Number(formula.radius), 0) }] : [];
  });
}

/** A number as the compilers read it. */
function known(value: unknown, otherwise: number): { radius: number } {
  const n = parseFloat(String(value));
  return { radius: Math.abs(Number.isFinite(n) ? n : otherwise) };
}

const searches = new WeakMap<CAModel, AgentSearch[]>();

/** Every search for agents that the rules of the model run. */
export function agentSearches(model: CAModel): AgentSearch[] {
  let list = searches.get(model);
  if (!list) searches.set(model, list = findSearches(model));
  return list;
}

/** The search that looks furthest, of those whose radius is known. */
export function furthestSearch(model: CAModel): AgentSearch | undefined {
  return agentSearches(model).reduce<AgentSearch | undefined>(
    (far, s) => (s.radius !== undefined && s.radius > (far?.radius ?? -1) ? s : far), undefined);
}

/** What the size of the bins is made for: the largest radius that is known, and the usual
 *  size when all are calculated while running. 0: nothing searches. */
export function searchReach(model: CAModel): number {
  return furthestSearch(model)?.radius ?? (agentSearches(model).length > 0 ? CENTER_BASED_DEFAULTS.neighbourQueryRadius : 0);
}

/** What the bins are made for: the reach of the rules, or the number of an old file. */
export const binReach = (model: CAModel): number =>
  (model.centerBased?.searchBins === 'auto' ? searchReach(model) : cbNum(model.centerBased, 'neighbourQueryRadius'));

/** The settings as they are written into a file. An app from before `searchBins` only finds
 *  what is within the number, so it gets the reach of the rules; this one never reads it. */
export function centerBasedForFile(model: CAModel): CenterBasedConfig | undefined {
  const cfg = model.centerBased;
  return cfg?.searchBins !== 'auto' ? cfg : { ...cfg, neighbourQueryRadius: searchReach(model) || CENTER_BASED_DEFAULTS.neighbourQueryRadius };
}
