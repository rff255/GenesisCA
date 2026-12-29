import { arrowName, ownedGraphName } from '../../model/stateMachine';
import { agentSearches, furthestSearch, type AgentSearch } from '../../model/searchRadii';
import { resolveEngines } from '../../model/engineResolution';
import { attributeOf, rulesOf } from '../../model/diagramEdits';
import { cbNum } from '../../model/centerBased';
import type { CAModel } from '../../model/types';
import { getLiveShown } from '../../live/liveState';
import { select } from '../stateMachine/diagramSelection';
import { is3dModel } from '../vpl/compiler/compile';
import { diagramScopeId, openScope } from '../vpl/graphState';
import { getNodeDef } from '../vpl/nodes/registry';
import { FieldRow, Hint, LinkButton, openModelerPanel } from './propertiesWidgets';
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
          others > 0 && all.map(s => `• ${radiusText(s)}: ${placeText(model, s)}`).join('\n'),
          cfg?.searchBins === 'auto'
            ? 'For speed the agents are sorted into boxes about as large as the largest radius. A new size takes effect at the next Reset.'
            : `For speed the agents are sorted into boxes of ${num(cbNum(cfg, 'neighbourQueryRadius'))}, the size this file came with. It never changes what is found.`,
        ].filter(Boolean).join('\n\n')}
      >
        <span className={styles.readOut}>
          {radiusText(shown)}{shown.radius === undefined ? ', in ' : shown.attributeId ? ', from ' : ' from '}
          <LinkButton onClick={() => openSearch(model, shown)} title={`Show it: ${placeText(model, shown)}`}>
            {shown.attributeId ? attributeName(model, shown.attributeId) : nodeText(model, shown)} ›
          </LinkButton>
          {others > 0 && ` and ${others} more`}
        </span>
      </FieldRow>
      {costly && (
        <Hint warn>
          ⚠ Slow: with {cbNum(cfg, 'maxAgents').toLocaleString('en-US')} agents, each one looks at about {costly.others.toLocaleString('en-US')} others.{' '}
          <LinkButton onClick={() => openSearch(model, costly.search)} title={placeText(model, costly.search)}>Show the search ›</LinkButton>
        </Hint>
      )}
    </>
  );
}

const num = (n: number): string => String(Math.round(n * 100) / 100);
const attributeName = (model: CAModel, id: string): string => model.attributes.find(a => a.id === id)?.name ?? id;
const radiusText = (s: AgentSearch): string =>
  (s.radius === undefined ? 'calculated while running' : s.attributeId ? `${num(s.radius)} at the start` : num(s.radius));

/** A formula has no node: its arrow. */
const nodeText = (model: CAModel, { place, nodeType }: AgentSearch): string => {
  const attr = place.arrow ? attributeOf(model, place.diagram!) : undefined, arrow = attr?.diagram?.arrows.find(a => a.id === place.arrow);
  return arrow ? `the arrow ${arrowName(attr!, arrow)}` : getNodeDef(nodeType)?.label ?? nodeType;
};
/** "Get Nearby Agents, in Type › Red cell: while here › My macro". */
function placeText(model: CAModel, s: AgentSearch): string {
  const { diagram, graphs } = s.place, attr = diagram ? attributeOf(model, diagram) : undefined;
  const path = [attr?.name, ...graphs.map(id => {
    const def = model.macroDefs?.find(d => d.id === id);
    return def?.owner && attr ? ownedGraphName(attr, def.owner) : def?.name;
  })].filter(Boolean);
  const from = s.attributeId ? `, radius from ${attributeName(model, s.attributeId)}` : '';
  return `${nodeText(model, s)}${from}${path.length > 0 ? `, in ${path.join(' › ')}` : ''}`;
}

/** Go to it: the graph it is in, with the node or the arrow selected and in view. */
function openSearch(model: CAModel, { place: { diagram, arrow, graphs, node } }: AgentSearch): void {
  const open = (): void => {
    openScope?.(diagram ? rulesOf(model, diagram) : 'agents', ['root', ...(diagram ? [diagramScopeId(diagram)] : []), ...graphs], node);
    if (diagram && arrow) select(diagram, [arrow], { reveal: true });
  };
  if (!getLiveShown()) { open(); return; }
  openModelerPanel(null); // as `openDiagram` does: half a window has no room for both
  setTimeout(open);
}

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
