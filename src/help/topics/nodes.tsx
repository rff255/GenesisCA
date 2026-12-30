import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getNodeDefsByCategory } from '../../modeler/vpl/nodes/registry';
import type { NodeTypeDef } from '../../modeler/vpl/types';
import { AGENT_NODE_MATRIX, NODE_COUNTS } from '../capabilityMatrix.gen';
import { Graph } from '../Graph';
import { example } from '../examples';
import styles from '../HelpView.module.css';
import { H, inkOn, nodeSays, To, type Topic } from '../kit';
import { helpPlace, OPEN_HELP_EVENT } from '../openHelp';

/** What the sentence of a node does not say. Everything else comes from the catalogue itself. */
const NOTES: Record<string, ReactNode> = {
  getRandom: <>
    <p>Every setting is an input, so it can also come from a wire.</p>
    <ul>
      <li><b>Binary</b>: “P” is the chance of a yes. <b>Integer</b>: from Min to Max, both included.</li>
      <li><b>Decimal</b>: evenly between Min and Max, or <b>Normal</b> (a bell curve with a mean and a deviation), or <b>Exponential</b> (waiting times).</li>
      <li><b>Options</b>: one of the values you wire in, or one of a list. “Fallback” is used when the list is empty.</li>
      <li><b>Vector</b>: a direction within a span around an angle (0° is up, 90° right), with the length Norm. <b>Color</b>: any color, never transparent.</li>
    </ul>
  </>,
  expression: <p>See <To topic="rules" at="formulas">Formulas</To>.</p>,
  logicalExpression: <p>See <To topic="rules" at="formulas">Formulas</To>.</p>,
  arithmeticOperator: <p>Round goes up at a half: 2.5 becomes 3, and −2.5 becomes −2. Log is the natural logarithm. Angles of sin, cos and tan are in radians.</p>,
  proportionMap: <p>Linear goes on beyond the ends of the range. The other curves stop there.</p>,
  statement: <p>“Between” and “Not Between” have two limits, and for each you say whether it belongs to the range. Choose the type Tag to pick an option from a list.</p>,
  groupCounting: <p>An input that is not connected counts as 0. To count cells that are “on”, wire in a <b>Get Constant</b> with True.</p>,
  groupOperator: <p>Minimum and maximum of an empty list are 0, with the position −1. <b>Weighted Random</b> takes the list as chances and says which place was drawn.</p>,
  aggregate: <p>Accepts several wires at once, single values and lists alike.</p>,
  valueSwitch: <p>Works for lists, vectors and colors too. Both sides must be of the same kind.</p>,
  switch: <p><b>By Value</b> compares with a number, a tag or a neighbor index, <b>By Conditions</b> has an input for each case. “First match only” stops after the first that fits.</p>,
  loop: <p>The index begins at 0. In the mode Range it goes from From to To, both included, and not at all if From is larger.</p>,
  assertActiveViewer: <p>For work that is only there to be looked at: what hangs on it is not calculated while another view is shown.</p>,
  getCellAttribute: <p>One node can read several: press “+ Attribute”.</p>,
  setAttribute: <p>One node can set several: press “+ Attribute”. In periodic events that run once, it can also set <To topic="attributes">model attributes</To>.</p>,
  getGridDimensions: <p>Use it instead of typing the size, so that the rule still works when the grid changes. “Output center” also gives the middle.</p>,
  getGeneration: <p>The first step after a reset is 0.</p>,
  outputMapping: <p>If the view also colors by an attribute on its own, that comes first, and this graph paints over it.</p>,
  stopEvent: <p>If several fire in one generation, the first counts.</p>,
  setCellLooks: <p>With a character: it is drawn when cells are large enough. “Color when zoomed out” is used before that. Without a view it colors whichever is shown.</p>,
  colorInterpolation: <p>Pull the stops along the bar, or choose a ready gradient. An output A appears as soon as a stop is transparent.</p>,
  vectorOp: <p>Angles are in degrees and turn from right toward down, so clockwise on the screen.</p>,
  markCellUpdated: <p>See <To topic="async" at="move">The pattern for moving</To>.</p>,
  getIndicator: <p>Values that are calculated from all cells are those from the beginning of the generation.</p>,
  updateIndicator: <p>A whole-number indicator cuts off decimals <b>before</b> adding. Make it Decimal to add up fractions.</p>,
  neighbourDensity: <p>Without a radius it takes the count that the forces made, which is one generation old and costs nothing. With a radius it counts now.</p>,
  divideAgent: <p>See <To topic="agent-life" at="divide">Grow and divide</To>.</p>,
  formBond: <p>See <To topic="bonds" at="make">Make and break bonds</To>. A rest length of 0 means: as far apart as they are when they touch.</p>,
  getAgentPosition: <p><b>Relative</b> gives the way from another agent, the short way around on a torus.</p>,
  setAgentSprite: <p>See <To topic="agent-looks" at="sprites">Pictures and animations</To>.</p>,
};

const hiddenBy = new Map(AGENT_NODE_MATRIX.map(r => [r.type, r.hiddenBy]));
const isAgents = (d: NodeTypeDef): boolean => hiddenBy.has(d.type);
const isOverseer = (d: NodeTypeDef): boolean => d.type === 'experiment' || /^ov[A-Z]/.test(d.type);

/** One node: its name and sentence, and opened, the node itself and what else there is to know.
 *  Only one is open at a time (`name`), so that cells and agents never meet on one page. */
function Entry({ def, agents, children }: { def: NodeTypeDef; agents?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(() => helpPlace.at === `node-${def.type}`);
  const of = useMemo(() => example({ kind: agents ? 'agents' : isOverseer(def) ? 'overseer' : 'cells', height: 90, nodes: { it: [0, 0, def.type] }, wires: '' }), [def, agents]);
  // A link that leads here while the page is already open.
  useEffect(() => {
    const show = (): void => { if (helpPlace.at === `node-${def.type}`) setOpen(true); };
    window.addEventListener(OPEN_HELP_EVENT, show);
    return () => window.removeEventListener(OPEN_HELP_EVENT, show);
  }, [def]);
  const hidden = hiddenBy.get(def.type), name = (agents && def.agentLabel) || def.label;
  return (
    <details id={`node-${def.type}`} name="node" open={open} onToggle={e => setOpen(e.currentTarget.open)} className={styles.entry}>
      <summary><span className={styles.entryName} style={{ background: def.color, color: inkOn(def.color) }}>{name}</span> <span>{nodeSays(def, agents)}</span></summary>
      {open && (
        <div>
          <Graph of={of} alt={`The node ${name}`} />
          {children}
          {hidden && <p>Not in the Palette while this is <To topic="agents" at="capabilities">set by hand</To>: <b>{hidden}</b>.</p>}
        </div>
      )}
    </details>
  );
}
Entry.textOf = (p: { def: NodeTypeDef; agents?: boolean }) => `${(p.agents && p.def.agentLabel) || p.def.label}. ${nodeSays(p.def, p.agents)}`;

const CATEGORIES: Array<[NodeTypeDef['category'], string]> = [
  ['event', 'Events'], ['flow', 'Flow control'], ['data', 'Data'], ['logic', 'Logic and math'], ['aggregation', 'Lists to one value'], ['output', 'Output'], ['color', 'Color'],
];

function entries(of: (d: NodeTypeDef) => boolean, agents?: boolean): ReactNode {
  return [...getNodeDefsByCategory().values()].flat().filter(of).map(d => <Entry key={d.type} def={d} agents={agents}>{NOTES[d.type]}</Entry>);
}

export const nodes: Topic = {
  id: 'nodes', title: 'All nodes',
  lead: 'Every node with a sentence. Click one to see it.',
  words: 'node reference catalog list types ports',
  body: () => <>
    <p>
      There are {NODE_COUNTS.selectable}, {NODE_COUNTS.agent} of them for <To topic="agents">agents</To> and {NODE_COUNTS.overseer} for <To topic="overseer">experiments</To>. The Palette shows only those your
      model can use. A click on the name of a node anywhere in this Help leads here.
    </p>
    {CATEGORIES.map(([key, title]) => (
      <div key={key}>
        <H at={key}>{title}</H>
        {entries(d => d.category === key && !isAgents(d) && !isOverseer(d))}
      </div>
    ))}
    <H at="agents">For agents</H>
    {entries(isAgents, true)}
    <H at="overseer">For experiments</H>
    {entries(isOverseer)}
  </>,
};
