import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, More, Node, Pic, Tip, To, Ui, type Topic } from '../kit';

const land = attribute({ id: 'land', name: 'Land', type: 'tag', defaultValue: '0', tagOptions: ['Tree', 'Fire', 'Ash'] });

export const run = example({
  height: 110, model: { attributes: [{ ...land, diagram: { states: [{ id: 's0', x: 0, y: 0 }, { id: 's1', x: 0, y: 0 }, { id: 's2', x: 0, y: 0 }], groups: [], arrows: [] } }] },
  nodes: { step: [0, 0, 'step'], run: [320, 0, 'runStateMachine', { attributeId: 'land' }] },
  wires: 'step.do > run.do',
});

export const stateMachines: Topic = {
  id: 'state-machines', title: 'State machines',
  lead: 'Draw a rule as boxes and arrows: what can a cell be, and when does it become something else?',
  words: 'state diagram tag formula arrow group colour color comment',
  body: () => <>
    <p>
      Many rules are easiest to say as “a tree catches fire, fire turns to ash, ash grows a tree again”. For
      those, give a <b>tag</b> attribute a <b>state diagram</b>. Each option of the tag is a <b>state</b>, and
      each <b>arrow</b> says when one state becomes another. It works for cells, for agents and
      for <To topic="state-machines" at="model">the model as a whole</To>.
    </p>
    <Pic id="sm-overview" alt="A state diagram with the states Empty, Red, Blue, Disputed and Waste. Arrows between them carry short conditions, and colored comments explain each state.">
      The whole rule of the library model Kelp War - State Machine: five states, their arrows, and comments that explain them.
    </Pic>

    <H at="draw">Draw a diagram</H>
    <ol>
      <li>In the <Ui>Attributes</Ui> panel, add an attribute of type Tag and press <Ui>Add diagram</Ui>.</li>
      <li><b>Double-click</b> the background to add a state, and type its name.</li>
      <li><b>Drag from the edge</b> of a state to another state to draw an arrow. If you let go on the background, the state is made there too.</li>
      <li>Give every arrow a <To topic="state-machines" at="when">condition</To>. Until then it is dashed and the rule does not run.</li>
      <li>Press <Ui>Add Run State Machine</Ui> above the diagram. This adds the node that runs it.</li>
    </ol>
    <Pic id="sm-draw" alt="A double-click on the background adds the state Ash. Then arrows are dragged from Fire to Ash, from Ash to Tree and from Tree to Fire.">
      One new state and three arrows. The dot marks the state in which new cells start.
    </Pic>
    <Graph of={run} alt="The node Generation Step, wired to the node Run State Machine, which names the attribute Land.">
      What the rule graph then looks like: every generation, each cell runs its diagram once.
    </Graph>
    <p>
      The mark ◉ in the list of attributes shows which tags have a diagram. Double-click one to open it, and press <Key>Esc</Key> to
      get back to the rules. <b>Right-click</b> anything for its menu; <Key>Delete</Key> removes what is selected. The <Ui>Diagram</Ui> tab on
      the right describes the selection, and lists what is still wrong: click a problem to go there.
    </p>

    <H at="when">When an arrow fires</H>
    <p>Select an arrow and choose one of three ways:</p>
    <table>
      <tbody>
        <tr><td><Ui>Formula</Ui></td><td>Name what the arrow needs to know under <Ui>Inputs</Ui>, then write the condition with those names.</td></tr>
        <tr><td><Ui>Always</Ui></td><td>At the next step, without a condition.</td></tr>
        <tr><td><Ui>Graph</Ui></td><td>The condition as nodes, for what a formula cannot say.</td></tr>
      </tbody>
    </table>
    <Pic id="sm-formula" alt="The arrow from Tree to Fire is selected. On the right, the input 'burning' counts the neighbors that are Fire, and the formula says: burning at least 1, or luck below lightning.">
      “Burning” counts the neighbors that are Fire. The tree catches fire if there is one, or by chance.
    </Pic>
    <p>
      An input can be an attribute, a random number, a count of neighbors or of nearby agents, and more. A formula can
      calculate: <code>blue &gt; red + waste</code>, <code>max(a, b) / 2 &gt;= 3</code>, <code>energy &lt; 1 or luck &lt; 0.1</code>.
    </p>
    <p>
      If several arrows leave one state, they are tried in the order of the small numbers at their start, and the first that fires wins.
    </p>
    <More title="One arrow to several states">
      <p>
        With <Ui>+ Exit</Ui>, an arrow can lead to different states. This needs a graph, so GenesisCA offers to turn the
        formula into nodes that give the same answer (<Ui>Open as graph</Ui> does only that). In the graph, the
        node <b>Decide</b> has one input per exit, and the first one that is true wins, from top to bottom.
      </p>
      <p>A condition only looks and never changes anything, so nodes that would change something are gray in it.</p>
    </More>

    <H at="groups">Groups, comments and colors</H>
    <Pic id="sm-group" alt="The state Eats is dragged into the group Awake, beside Hunts. Then one arrow is dragged from the edge of the group to the state Flees.">
      An arrow from a group counts for every state in it, so “flee” is drawn once and not for each state.
    </Pic>
    <ul>
      <li><Ui>+ Group</Ui> adds a group. Drag states into it. Its arrows are tried before those of the states inside.</li>
      <li><Ui>+ Comment</Ui> adds a note for the reader. One that lies in a group moves with it.</li>
      <li>
        <b>Colors</b> help to find states: select one or several and pick a color in the <Ui>Diagram</Ui> tab. If a view paints this
        tag, <Ui>State colors</Ui> (with nothing selected) makes the diagram use the colors of that view.
      </li>
    </ul>
    <p>Comments and colors never change the simulation.</p>

    <H at="actions">Do something in a state</H>
    <p>States, groups and arrows can have small rule graphs of their own. Select one and open:</p>
    <table>
      <tbody>
        <tr><td><Ui>Enter</Ui></td><td>Runs once, when an arrow leads into the state.</td></tr>
        <tr><td><Ui>Leave</Ui></td><td>Runs once, when an arrow leads out of it.</td></tr>
        <tr><td><Ui>While here</Ui></td><td>Runs in every step in which no arrow fires.</td></tr>
        <tr><td><Ui>When divided</Ui></td><td>For agents: what each daughter does after a division. Needs a <Node type="runStateMachine" /> under the <Node type="divisionEvent" />.</td></tr>
        <tr><td><Ui>Action</Ui></td><td>Of an arrow: runs when it fires, after Leave and before Enter.</td></tr>
      </tbody>
    </table>
    <Tip>
      <b>Stay for some time.</b> There is no built-in clock. Add an Integer attribute that belongs to the state, let <Ui>While here</Ui> add
      1 to it, and let an arrow ask for it. It starts again each time the state is entered.
    </Tip>
    <More title="Attributes that only some states have">
      <p>
        Press <Ui>+ Attribute</Ui> on a state, or choose <Ui>Belongs to</Ui> in the editor of an attribute. Cells in other states do not have it,
        and it starts at its default when an arrow leads into the state.
      </p>
    </More>
    <More title="Good to know">
      <ul>
        <li>Setting the tag in another way, with <Node type="setAttribute" /> or with the brush, runs neither Enter nor Leave.</li>
        <li><Node type="isInState" /> asks for a state or a whole group, anywhere in the rules.</li>
        <li>Deleting a state first shows what goes with it. Saved boards are not changed: a cell whose stored state no longer exists does nothing in this diagram.</li>
        <li>A cell can have several tags with a diagram each. They run side by side.</li>
      </ul>
    </More>

    <H at="live">Watch it run</H>
    <Pic id="sm-live" alt="Live mode: on the left the diagram with a number in every state, on the right the forest. As the fire spreads step by step, the numbers change.">
      In Live, every state shows how many cells are in it now.
    </Pic>
    <ul>
      <li><Ui>Counts</Ui>, at the top right of the diagram, switches the numbers on and off.</li>
      <li><To topic="trace">Trace</To> one cell or agent: its state is filled, and the arrow it takes in this generation is lit. Hover another arrow to read why it did not fire.</li>
      <li>Right-click a state or an arrow and choose <Ui>Breakpoint</Ui> to pause the run when the traced cell gets there.</li>
    </ul>

    <H at="model">One state for the whole model</H>
    <p>
      A tag among the <Ui>Model Attributes</Ui> can have a diagram too: a season, or the phase of an experiment. It runs
      once per generation, before the agents and the cells, and not once per cell.
    </p>
    <ul>
      <li><Ui>Add Run State Machine</Ui> puts the node under a <Node type="gridPeriodic" /> or a <Node type="agentPeriodic" />.</li>
      <li>Its formulas can ask for model attributes, for an indicator (how many cells are Fire?) and for the number of the generation.</li>
      <li>Its rules can change model attributes, and a <Node type="stopEvent" /> can end the run.</li>
      <li>The rules of the cells use <Node type="isInState" /> to behave differently in each phase.</li>
    </ul>
    <p>In the simulator, ◉ marks the model attributes that rules change. You can still change them by hand; Reset brings your value back.</p>

    <H at="models">Models to learn from</H>
    <ul>
      <li><Model>Kelp War - State Machine</Model>: the same rule as <Model>Kelp War</Model>, one as a diagram and one as an ordinary graph. Open both to compare.</li>
      <li><Model>Organism</Model>: three diagrams in every cell, with groups, attributes of some states, and rules for a division.</li>
      <li><Model>Chromatography - Automatic Run</Model>: one diagram for the whole model leads an experiment through its phases, then stops it.</li>
    </ul>
  </>,
};
