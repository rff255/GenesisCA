import { agentSearches, furthestSearch, type AgentSearch } from '../../model/searchRadii';
import { resolveEngines } from '../../model/engineResolution';
import { cbNum } from '../../model/centerBased';
import type { CAModel } from '../../model/types';
import { is3dModel } from '../vpl/compiler/compile';
import { FieldRow, Hint, LinkButton } from './propertiesWidgets';
import { partName, partText, type RulePart } from '../../model/ruleNames';
import { openPart } from './RuleLink';
import styles from './PanelContent.module.css';

/**
 * HOW FAR THE RULES LOOK FOR AGENTS, and which node, state or arrow does it. Only to read:
 * the radius is set where the search is. No row while nothing searches.
 */
export function AgentSearchRow({ model }: { model: CAModel }) {
  const all = agentSearches(model);
  if (all.length === 0) return null;
  const shown = furthestSearch(model) ?? all[0]!;
  const others = all.length - 1;
  const cfg = model.centerBased;
  const costly = costliest(model, all);

  return (
    <>
      <FieldRow
        label="Neighbor search"
        title={[
          'How far the rules look for agents, at most. A search finds everybody within its radius, whatever it is. To change it, change the rule.',
          others > 0 && all.map(s => `• ${radiusText(s)}: ${searchText(model, s)}`).join('\n'),
          cfg?.searchBins === 'auto'
            ? 'For speed the agents are sorted into boxes about as large as the largest radius. A new size takes effect at the next Reset.'
            : `For speed the agents are sorted into boxes of ${num(cbNum(cfg, 'neighbourQueryRadius'))}, the size this file came with. It never changes what is found.`,
        ].filter(Boolean).join('\n\n')}
      >
        <span className={styles.readOut}>
          {radiusText(shown)}{shown.radius === undefined ? ', in ' : shown.attributeId ? ', from ' : ' from '}
          <LinkButton onClick={() => openPart(model, shown.place)} title={`Show it: ${searchText(model, shown)}`}>
            {shown.attributeId ? attributeName(model, shown.attributeId) : partName(model, part(shown))} ›
          </LinkButton>
          {others > 0 && ` and ${others} more`}
        </span>
      </FieldRow>
      {costly && (
        <Hint warn>
          ⚠ Slow: with {cbNum(cfg, 'maxAgents').toLocaleString('en-US')} agents, each one looks at about {costly.others.toLocaleString('en-US')} others.{' '}
          <LinkButton onClick={() => openPart(model, costly.search.place)} title={searchText(model, costly.search)}>Show the search ›</LinkButton>
        </Hint>
      )}
    </>
  );
}

const num = (n: number): string => String(Math.round(n * 100) / 100);
const attributeName = (model: CAModel, id: string): string => model.attributes.find(a => a.id === id)?.name ?? id;
const radiusText = (s: AgentSearch): string =>
  (s.radius === undefined ? 'calculated while running' : s.attributeId ? `${num(s.radius)} at the start` : num(s.radius));

const part = ({ nodeType, place }: AgentSearch): RulePart => ({ node: nodeType, place });
const searchText = (model: CAModel, s: AgentSearch): string =>
  partText(model, part(s), s.attributeId ? `, radius from ${attributeName(model, s.attributeId)}` : '');

/** Looking at one agent takes about so long, in ns: measured with a simple rule. */
const LOOK_NS = { js: 25, wasm: 25, webgpu: 1.6 };
const SLOW_NS = 100e6;
/** The search that looks at most agents, if all of them together take long in every generation. As if all agents were there. */
function costliest(model: CAModel, all: readonly AgentSearch[]): { search: AgentSearch; others: number } | undefined {
  const { gridWidth: W, gridHeight: H, gridDepth } = model.properties, D = is3dModel(model) ? Math.max(1, gridDepth ?? 1) : 1;
  const agents = cbNum(model.centerBased, 'maxAgents');
  const looks = all.filter(s => s.often && s.radius !== undefined).map(search => {
    const r = search.radius!, room = D > 1 ? 4 / 3 * Math.PI * r ** 3 : Math.PI * r ** 2;
    return { search, others: Math.round(Math.min(1, room / (W * H * D)) * Math.max(0, agents - 1)) };
  });
  const most = looks.reduce<typeof looks[number] | undefined>((a, b) => (b.others > (a?.others ?? 0) ? b : a), undefined);
  const engine = resolveEngines(model).agents?.resolved ?? 'js';
  return agents * looks.reduce((sum, l) => sum + l.others, 0) * LOOK_NS[engine] > SLOW_NS ? most : undefined;
}
