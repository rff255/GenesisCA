import { defaultCenterBasedConfig } from '../../model/centerBased';
import type { CAModel } from '../../model/types';
import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, More, Node, Pic, Tip, To, Ui, type Topic } from '../kit';

const energy = attribute({ id: 'energy', name: 'Energy', type: 'float', defaultValue: '1' });
const mood = attribute({ id: 'mood', name: 'Mood', type: 'tag', defaultValue: '0', tagOptions: ['Calm', 'Alert'] });
const scent = attribute({ id: 'scent', name: 'Scent', type: 'float', defaultValue: '0', agentAccess: 'readWrite' });
const rule = attribute({ id: 'rule', name: 'Rule', type: 'lookupTable', isModelAttribute: true,
  rowKeySource: { kind: 'tagAttribute', attributeId: 'mood' }, colKeySource: { kind: 'custom', labels: ['0', '1', '2', '3'] }, tableValues: {} });

/** Bonds and springs, so that no example has a node that says something is missing. */
const agents: Partial<CAModel> = {
  topologyMode: { gridCells: true, agents: true },
  agentAttributes: [energy, mood],
  centerBased: {
    ...defaultCenterBasedConfig(), enabled: true, maxBonds: 8,
    choices: { collision: 'soft', springs: true },
  },
};

export const gather = example({
  kind: 'agents', height: 200, model: agents,
  nodes: {
    step: [0, 0, 'behaviourStep'],
    each: [230, 0, 'forEachInArray'],
    near: [0, 260, 'getNearbyAgents', { _port_radius: '10' }],
    way: [430, 160, 'getAgentOffset'],
    push: [660, 0, 'applyForce'],
  },
  wires: 'step.do > each.do, near.agents > each.array, each.body > push.do, each.element > way.agentId, way.dx > push.fx, way.dy > push.fy',
});

export const start = example({
  kind: 'agents', height: 260, model: agents,
  nodes: {
    event: [0, 0, 'agentInit'],
    loop: [220, 0, 'loop', { mode: 'count', _port_count: '20' }],
    make: [430, 0, 'createAgent', { _port_radius: '2' }],
    x: [0, 200, 'getRandom', { randomType: 'float', _port_min: '0', _port_max: '100' }],
    y: [220, 200, 'getRandom', { randomType: 'float', _port_min: '0', _port_max: '100' }],
    set: [660, 0, 'setAttribute', { attributeId: 'energy', _port_value: '5' }],
    add: [900, 0, 'addAgentToWorld'],
  },
  wires: 'event.do > loop.do, loop.body > make.do, x.value > make.x, y.value > make.y, make.next > set.do, make.handle > set.agentId, set.next > add.do, make.handle > add.handle',
});

export const divide = example({
  kind: 'agents', height: 200, model: agents,
  nodes: {
    step: [0, 0, 'behaviourStep'],
    grow: [240, 0, 'setTargetRadius', { _port_value: '4' }],
    big: [240, 130, 'statement', { operation: '>', _port_y: '3.5' }],
    if: [480, 0, 'conditional'],
    split: [690, 20, 'divideAgent'],
  },
  wires: 'step.do > grow.do, step.myRadius > big.x, grow.next > if.check, big.result > if.condition, if.then > split.do',
});

export const daughters = example({
  kind: 'agents', height: 170, model: agents,
  nodes: {
    event: [0, 0, 'divisionEvent'],
    second: [230, 90, 'statement', { operation: '==', _port_y: '1' }],
    if: [440, 0, 'conditional'],
    set: [650, 20, 'setAttribute', { attributeId: 'mood', _port_value: '1' }],
  },
  wires: 'event.do > if.check, event.daughterIndex > second.x, second.result > if.condition, if.then > set.do',
});

export const smell = example({
  kind: 'agents', height: 160, model: { ...agents, attributes: [scent] },
  nodes: {
    step: [0, 0, 'behaviourStep'],
    drop: [240, 0, 'secreteToField', { attributeId: 'scent', _port_rate: '1' }],
    slope: [240, 120, 'fieldGradient', { attributeId: 'scent' }],
    go: [480, 0, 'applyForce'],
  },
  wires: 'step.do > drop.do, drop.next > go.do, slope.dx > go.fx, slope.dy > go.fy',
});

export const census = example({
  kind: 'agents', height: 210, model: { ...agents, attributes: [rule] },
  nodes: {
    step: [230, 0, 'behaviourStep'],
    count: [0, 150, 'neighbourCensus', { attributeId: 'mood', source: 'bonded' }],
    self: [0, 330, 'getCellAttribute', { attributeId: 'mood' }],
    table: [250, 230, 'lookupInteraction', { tableId: 'rule' }],
    if: [500, 0, 'switch', { mode: 'value', valueType: 'integer', caseCount: 2, case_0_value: '1', case_1_value: '2', _port_case_0_val: '1', _port_case_1_val: '2' }],
  },
  wires: 'step.do > if.check, self.value > table.labelA, count.count_1 > table.labelB, table.value > if.value',
});

export const agentsTopic: Topic = {
  id: 'agents', title: 'Agents: the basics',
  lead: 'Things that move freely, instead of sitting in a grid: birds, cells of a tissue, particles, the nodes of a network.',
  words: 'bond graph center based off lattice behavior step capability capabilities profile preset population seed start agents tab attribute by id automatic switch on enable set by hand nothing happens without effect does not move max agents full room',
  body: () => <>
    <Pic id="agents-boids" alt="Hundreds of small agents in the Simulator. They start in all directions, and soon fly together in flocks.">
      <Model>Boids - Flocking</Model>: every agent looks at its neighbors, and a flock appears.
    </Pic>
    <p>
      An agent has a <b>place</b>, a <b>size</b> and a <b>speed</b>, and attributes of its own. It can push others, be joined to them by <b>bonds</b>, divide and
      die. A model can have a grid, agents, or both; agents work in 2D and 3D.
    </p>

    <H at="start">Your first agents</H>
    <ol>
      <li>Choose <Ui>File</Ui>, <Ui>New</Ui>, <Ui>Empty</Ui>, and beside <Ui>Start with</Ui> choose <Ui>Agents</Ui>. In a model you have, switch on <Ui>Bond-Graph Agents</Ui> in Properties, Setup.</li>
      <li>In Properties, open the tab <Ui>Agents</Ui>, then <Ui>Start</Ui>. Set <Ui>Seed pattern</Ui> to <Ui>Scatter</Ui> and <Ui>Seed count</Ui> to 200.</li>
      <li>A little above, set <Ui>Collision</Ui> to <Ui>Hard</Ui>, so that they do not end up on top of each other.</li>
      <li>Now the rule. If there are several tabs over the canvas, open <Ui>Agents</Ui>. Build this:</li>
    </ol>
    <Graph of={gather} alt="Behavior Step leads to For Each In Array over the agents from Get Nearby Agents with radius 10. For each, Get Agent Offset gives the way to it, and Apply Force pushes the agent that way.">
      In every generation, each agent looks at all others closer than 10 and pulls itself toward each of them.
    </Graph>
    <p>Press Play in the Simulator: they gather in clumps.</p>
    <p>
      Or begin with something that works already: the cards <Ui>Particle system</Ui>, <Ui>Flocking</Ui>, <Ui>Growing tissue</Ui>, <Ui>Growing graph</Ui> and <Ui>CA on agents</Ui> in <To topic="modeler" at="new">File, New</To> each
      show one thing that agents can do.
    </p>

    <H at="self">Me and the others</H>
    <p>
      The rule runs once for <b>every</b> agent, from its own point of view. Other agents are known by a number, their <b>id</b>. You get ids from nodes that look around, such
      as <Node type="getNearbyAgents" agents /> or <Node type="getBondedAgents" agents />.
    </p>
    <p>
      Many nodes have an input for an agent. <b>Left empty, it means “me”</b>. With an id it means that one: read its attribute, push it, kill it. A few nodes only make sense
      with an id. They show an orange <b>!</b> until they have one.
    </p>

    <H at="capabilities">Nothing to switch on</H>
    <Pic id="agent-capabilities" alt="The Agents tab of Properties for a growing tissue. What your rules use has a row for Motion, Bonds, Growth and Division, each with a link to what it comes from. Physics you can add has Collision, Attraction, Charge and Springs, some of them with numbers underneath." side />
    <p>
      <b>Draw the rule, and the settings follow.</b> A rule with <Node type="applyForce" agents /> makes agents move, one with <Node type="formBond" agents /> gives them bonds,
      one with <Node type="setTargetRadius" agents /> lets them grow. In Properties, the tab <Ui>Agents</Ui> lists this under <Ui>What your rules use</Ui>, and each line has a link to the node it comes from.
    </p>
    <p>
      Only what no rule can say is yours to choose: <To topic="agent-motion" at="physics">physics</To> that works without a rule, how agents start, and how many there may be.
    </p>
    <Tip>
      <b>Something does nothing?</b> Open the tab <To topic="modeler" at="pipeline">Pipeline</To> over the graph. The step has a ⚠ and says why.
    </Tip>
    <More title="Set by hand">
      <p>
        <Ui>Motion</Ui> and <Ui>Bonds</Ui> are menus, and begin with “Automatic”. Any other entry is <b>set by hand</b> and stays as it is, whatever your rules do. The line below says what automatic
        would be, and <Ui>Use automatic</Ui> goes back to it. This is rarely needed. One case: bonds that only you make, with the <To topic="agent-brush">Glue brush</To>.
      </p>
      <p>
        A choice by hand can stop a rule. Then a yellow line names what has no effect because of it, and the Palette leaves out the nodes that could do nothing.
        The <To topic="engines" at="matrix">table of agent nodes</To> has them all.
      </p>
    </More>

    <H at="seed">How many, and where?</H>
    <table>
      <tbody>
        <tr><td><Ui>Seed count</Ui></td><td>How many there are after a reset. A new model has 0.</td></tr>
        <tr><td><Ui>Seed pattern</Ui></td><td><Ui>Compact</Ui>: one clump in the middle. <Ui>Scatter</Ui>: anywhere. <b>None</b>: an empty world, which you fill <To topic="agent-life" at="spawn">by a rule</To> or <To topic="agent-brush">by hand</To>.</td></tr>
        <tr><td><Ui>Default radius</Ui></td><td>Their size.</td></tr>
        <tr><td><Ui>Max agents</Ui></td><td>How many there is room for, under <Ui>Limits and solver</Ui>. Being generous costs only a little memory.</td></tr>
      </tbody>
    </table>
    <p>
      When the room is used up, no new agents are made, and a message says so. <Node type="createAgent" agents /> takes a new place every time, also when others have died. So in a world where agents come and go,
      set <Ui>Max agents</Ui> to all that will be created until the next reset.
    </p>

    <H at="events">Events for agents</H>
    <table>
      <tbody>
        <tr><td><Node type="behaviourStep" agents /></td><td>In every generation, for every agent. The rule.</td></tr>
        <tr><td><Node type="periodicStep" agents /></td><td>The same, but only every so many generations.</td></tr>
        <tr><td><Node type="agentPeriodic" agents /></td><td>Every so many generations, <b>once</b>: a new wave of agents, a season.</td></tr>
        <tr><td><Node type="agentInit" agents /></td><td>Once at a reset, to place the first agents.</td></tr>
        <tr><td><Node type="divisionEvent" agents /></td><td>For each daughter, after a <To topic="agent-life" at="divide">division</To>.</td></tr>
        <tr><td><Node type="agentOutputMapping" agents /></td><td><To topic="agent-looks">How they look</To>.</td></tr>
        <tr><td><Node type="agentInputMapping" agents /></td><td><To topic="agent-brush" at="own">A brush of your own</To>.</td></tr>
      </tbody>
    </table>
    <p>Agents have their turn <b>before</b> the cells in each generation.</p>
    <More title="In turns or all at once?">
      <p>In Properties, Execution, agents have an <Ui>Agent update mode</Ui>:</p>
      <ul>
        <li><Ui>Asynchronous</Ui> (the usual one): what an agent changes, those after it in this generation already see. Only here may an agent overwrite the attributes, place or speed of <b>another</b>.</li>
        <li><Ui>Synchronous</Ui>: everyone sees the state of the generation before. Right for rules like Game of Life.</li>
        <li>Pushing others and killing them works in both, as the order makes no difference there.</li>
      </ul>
    </More>
  </>,
};

export const motion: Topic = {
  id: 'agent-motion', title: 'Motion, forces and sensing',
  lead: 'Agents move because something pushes them: your rule, their neighbors, or their bonds.',
  words: 'force velocity momentum friction speed collision repulsion adhesion attraction stiffness soft hard positional sphere static charge barnes hut layout iterations drag time step stable neighbor search query radius nearby agents field of view cone hemifield flocking boids density',
  body: () => <>
    <H at="push">Push</H>
    <p>
      <Node type="applyForce" agents /> pushes the agent. Several pushes in one generation add up. <Node type="applyForceToAgent" agents /> pushes another one, and <Node type="setVelocity" agents /> sets
      the speed directly.
    </p>
    <p>New agents stand still until something moves them. What your rules use decides how they move. Properties, <Ui>Agents</Ui> shows it as <Ui>Motion</Ui>:</p>
    <table>
      <tbody>
        <tr><td><Ui>Force</Ui></td><td>As soon as a rule or physics pushes. Pushes change the speed, the speed changes the place.</td></tr>
        <tr><td><Ui>Velocity</Ui></td><td>If a rule only sets the speed. Agents keep it.</td></tr>
        <tr><td><Ui>Static</Ui></td><td>If there is neither. Only <Node type="setAgentPosition" agents /> can move an agent.</td></tr>
      </tbody>
    </table>
    <Tip>
      <b>They get faster and faster, or stop at once?</b> That is <Ui>Momentum</Ui>. At 0, an agent stops as soon as nobody pushes. At 0.9 it glides on for a while, good for
      flocks. At 0.999 it hardly ever stops.
    </Tip>

    <H at="sense">Look around</H>
    <Pic id="agent-vision" alt="Agents in the Simulator, each with colored wedges in front of it that show what it can see." />
    <table>
      <tbody>
        <tr><td><Node type="getNearbyAgents" agents /></td><td>All within a radius.</td></tr>
        <tr><td><Node type="getAgentsInView" agents /></td><td>Only those in front, in a cone.</td></tr>
        <tr><td><Node type="senseHemifield" agents /></td><td>How many on the left, how many on the right.</td></tr>
        <tr><td><Node type="neighbourDensity" agents /></td><td>How crowded it is here.</td></tr>
        <tr><td><Node type="getAgentOffset" agents /></td><td>The way to one of them, and how far. Use this instead of subtracting positions: it also works across the edge of a <To topic="attributes" at="boundary">torus</To>.</td></tr>
      </tbody>
    </table>
    <p>
      With <Ui>Show vision</Ui> in the Simulator you see the cones, as in the picture (<Model>Boids - Hemifield Vision</Model>, 2D). “In front” is where the agent is going. To let it look elsewhere, keep a
      direction in a vector attribute and wire it to the heading.
    </p>
    <p>
      Lists of agents can be worked with: <Node type="filterAgents" agents />, <Node type="joinAgents" agents />, <Node type="pickRandomAgent" agents />. <Node type="getAgentsAttribute" agents /> reads one
      attribute of all of them, ready to be added up or counted.
    </p>
    <p>
      Every neighbor is found, whatever radius you use. In Properties, <Ui>Agents</Ui>, the row <Ui>Neighbor search</Ui> says how far your rules look at most. It is only to read: click the
      name in it to see the node or the arrow, and change the radius there.
    </p>
    <More title="What the row says">
      <ul>
        <li>“At the start”: the radius comes from a model attribute, which can change during a run.</li>
        <li>“Calculated while running”: your rules work it out, so it is not known before.</li>
        <li>A yellow line that begins with “Slow”: the radius is large for this world, and each agent looks at very many others. A smaller one, or a larger world, is faster.</li>
      </ul>
    </More>

    <H at="physics">Forces that come built in</H>
    <p>
      They need no rule. Switch them on in Properties, <Ui>Agents</Ui>, <Ui>Physics you can add</Ui>, or with <Ui>+ Add physics</Ui> in the <To topic="modeler" at="pipeline">Pipeline</To>. They
      add up with what your rule pushes.
    </p>
    <table>
      <tbody>
        <tr><td><Ui>Collision</Ui></td><td>Keeps them apart. <Ui>Soft</Ui>: they push each other softly, like cells. <Ui>Hard</Ui>: they hardly ever overlap, like billiard balls.</td></tr>
        <tr><td><Ui>Attraction</Ui></td><td>Those that touch stick together.</td></tr>
        <tr><td><Ui>Springs</Ui></td><td>Bonds pull and hold at a distance. See <To topic="bonds">Bonds and networks</To>.</td></tr>
        <tr><td><Ui>Charge</Ui></td><td>All push each other over a distance. This spreads a network out, so that you can see it.</td></tr>
      </tbody>
    </table>
    <More title="A network that collapses into a blob">
      <ul>
        <li>Switch on <b>Charge</b>. If it is still cramped, make its <Ui>Strength</Ui> more negative first (−10 instead of −3). That costs nothing, while a larger <Ui>Cutoff</Ui> costs time, most of all in 3D.</li>
        <li>For large networks set its <Ui>Reach</Ui> to Global: everyone pushes everyone, however far, with distant groups taken together. A smaller <Ui>Group size</Ui> is more exact and slower.</li>
        <li>Give it room: a world of about √(number of agents) × 1.5 × the length of a bond on each side.</li>
        <li>Give it time: raise <Ui>Layout iterations</Ui> under <Ui>Limits and solver</Ui>, which lets the forces work several times per generation, or let the rule run only now and then with <Node type="periodicStep" agents />.</li>
        <li>Widening <Ui>Interaction range</Ui> does not help. That only looks further, it does not push further.</li>
      </ul>
    </More>
    <More title="Exactly how an agent moves">
      <p><code>speed = momentum × speed + (time step ÷ drag) × all forces</code>, then <code>place = place + speed</code>. <Ui>Max speed</Ui> limits it.</p>
      <p>These numbers are in Properties, <Ui>Agents</Ui>, <Ui>How they move</Ui>.</p>
      <p>
        The time step is made smaller by itself if strong springs or a strong repulsion would make it unstable. The panel then shows the number that is really used. If a strength counts that nothing uses,
        <Ui>Leave it out</Ui> sets it to 0.
      </p>
    </More>
  </>,
};

export const bonds: Topic = {
  id: 'bonds', title: 'Bonds and networks',
  lead: 'Join agents: springs that hold a tissue together, or the links of a network that changes.',
  words: 'spring form break rewire transfer bond attribute edge weight graph rewriting automata census degree partner auto-bond queue network social',
  body: () => <>
    <Pic id="bonds-tissue" alt="A few cells grow and divide again and again and stay joined, until they are a large tissue. Their colors go from green in the middle to red at the edge." side>
      <Model>Morphogenesis - Differential Tissue</Model>: cells divide and stay joined.
    </Pic>
    <p>There are <Ui>Bonds</Ui> as soon as a rule makes or reads one. In Properties, <Ui>Agents</Ui>, <Ui>Physics you can add</Ui> you can also make them pull:</p>
    <table>
      <tbody>
        <tr><td>Without <Ui>Springs</Ui></td><td>Links that only say who belongs to whom.</td></tr>
        <tr><td>With <Ui>Springs</Ui></td><td>They also pull, as strongly as their <Ui>Stiffness</Ui>. The length they want to have is the <Ui>Rest Length</Ui> of Form Bond, or the distance at which the two agents touch.</td></tr>
      </tbody>
    </table>
    <H at="make">Make and break them</H>
    <p>The simplest way: <Ui>Bond by distance</Ui>, below <Ui>Springs</Ui>. Agents that come close are joined, and separated when they are far apart. Or let the rule do it:</p>
    <table>
      <tbody>
        <tr><td><Node type="formBond" agents /> <Node type="breakBond" agents /></td><td>Between me and another. With the first input, also between two others.</td></tr>
        <tr><td><Node type="rewireBond" agents /></td><td>Move my bond from one partner to another.</td></tr>
        <tr><td><Node type="transferBond" agents /></td><td>Hand my end of a bond over to another agent.</td></tr>
        <tr><td><Node type="forEachBond" agents /> <Node type="getBondedAgents" agents /></td><td>Go through my partners.</td></tr>
      </tbody>
    </table>
    <p>
      Changes to bonds take effect at the <b>end</b> of the generation, all together. Each is done completely or not at all: if a partner is gone or has no room for another
      bond (<Ui>Max bonds / agent</Ui>), nothing happens.
    </p>

    <H at="attributes">Bonds with attributes</H>
    <p>
      A bond can have attributes as well, such as a weight or an age. Add them under <Ui>Bond Attributes</Ui> in the Attributes panel. Read and write them
      with <Node type="getBondAttribute" agents /> and <Node type="setBondAttribute" agents />; <Node type="formBond" agents /> has an input for each.
    </p>
    <p>A bond belongs to both ends. If one writes, the other sees it. If a bond has a direction, keep the id of its owner in an attribute.</p>
    <p>In the Simulator, <Key>Shift</Key> + click a bond (2D) to see and change its values.</p>

    <H at="census">Rules for networks</H>
    <p>
      In a network there is no “neighbor to the north”. What a node can know is <b>how many</b> partners are in which state. <Node type="neighbourCensus" agents /> counts
      just that: one output for each option of a tag. A <To topic="variegated" at="tables">lookup table</To> then says what to do.
    </p>
    <Graph of={census} alt="Neighbor Census counts the bonded partners by their Mood. The own Mood and the number of Alert ones go into Table Lookup, whose value decides a Switch.">
      Count, look up, act. The macro <b>GRA Rule Table</b> in the Palette has this ready.
    </Graph>
    <p>
      With <b>Randomize</b> in the table you get a new kind of network each time. Good ones to open: <Model>Growing Graphs</Model>, where nodes split and the network
      grows, and <Model>SDCA - Couplers and Decouplers</Model>, where links come and go with the state of their ends.
    </p>
    <p>To measure a network, add a <To topic="indicators" at="kinds">graph indicator</To>: nodes, links, links per node, separate parts.</p>
    <More title="Small print">
      <ul>
        <li>An agent can ask for up to 8 changes of bonds in one generation; more with <Ui>Bond requests / agent / step</Ui>. What is too much is left out, and you are told.</li>
        <li>With synchronous agents, attributes of <b>bonds</b> are still changed at once. Rules where both ends calculate the same are not affected.</li>
        <li>On the graphics card, if both ends write <b>different</b> values to the same bond in one generation, either may win. Let only one end write.</li>
        <li>There is room for 8 bonds at each agent, unless you change <Ui>Max bonds / agent</Ui> under <Ui>Limits and solver</Ui>.</li>
        <li>In <Model>Life on Bonds</Model>, Game of Life runs on agents joined to their eight neighbors.</li>
      </ul>
    </More>
  </>,
};

export const life: Topic = {
  id: 'agent-life', title: 'Birth, growth, division, death',
  lead: 'How a population begins and changes.',
  words: 'spawn create agent add to world grow target radius divide daughter sibling partition tension axis volume area kill apoptosis predator age lifespan',
  body: () => <>
    <H at="spawn">New agents by a rule</H>
    <Graph of={start} alt="Agent Init Event leads to a Loop with 20 rounds: Create Agent at a random place, Set Attribute Energy to 5 on the new agent, Add Agent To World.">
      Three steps: create it, set it up, add it to the world.
    </Graph>
    <p>
      <Node type="createAgent" agents /> gives the id of the new agent. Use it to set attributes, and finish with <Node type="addAgentToWorld" agents />. The same works in the Behavior
      Step: a bird lays an egg. A new agent begins to act in the next generation. Set <Ui>Seed pattern</Ui> to None if only your rule should create agents.
    </p>

    <H at="divide">Grow and divide</H>
    <Graph of={divide} alt="Behavior Step sets the target radius to 4. If the radius is larger than 3.5, Divide Agent runs.">
      Grow toward size 4, and divide when it is nearly reached.
    </Graph>
    <p>
      <Node type="setTargetRadius" agents /> says how large an agent wants to be; it gets there step by step (<Ui>Growth rate</Ui> in Properties, <Ui>Agents</Ui>). <Node type="divideAgent" agents /> makes two smaller ones of it. Both
      begin with the attributes of the mother.
    </p>
    <p>To make the two different, use <Node type="divisionEvent" agents />. It runs once for each of them:</p>
    <Graph of={daughters} alt="Division Event. If Daughter # equals 1, Set Attribute makes its Mood Alert.">
      The second daughter becomes Alert, the first stays as the mother was.
    </Graph>
    <p>Who gets the bonds of the mother? Choose under <b>Partition</b> in the node:</p>
    <table>
      <tbody>
        <tr><td><b>By tension axis</b></td><td>The cell splits across the direction in which its bonds pull most, and each half keeps the bonds on its side. Good for tissue.</td></tr>
        <tr><td><b>Alternate A / B</b></td><td>In turn.</td></tr>
        <tr><td><b>By bond attribute</b></td><td>A value of the bond decides.</td></tr>
      </tbody>
    </table>
    <More title="More about divisions">
      <ul>
        <li>The setting <b>A–B bond</b> says whether the daughters are joined to each other: always, never, or if the mother had bonds.</li>
        <li>If there is no room for the bonds, the division does not take place.</li>
        <li>The Division Event does not know the local variables of the Behavior Step. Write what it needs into an attribute before dividing; both daughters inherit it.</li>
        <li>It can form and break bonds and look for agents nearby. Forces, dividing, creating and killing do not work there.</li>
        <li>In 3D, <b>Conserve</b> can keep the volume the same. The normal setting keeps the area, which loses about 29 % of the volume in each division.</li>
      </ul>
    </More>

    <H at="death">Death</H>
    <p>
      <Node type="killAgent" agents /> removes the agent and its bonds, or, with an id, another one: that is a predator. <Node type="getAge" agents /> tells
      how many generations old an agent is.
    </p>
  </>,
};

export const fields: Topic = {
  id: 'fields', title: 'Agents and cells together',
  lead: 'Agents leave something on the grid, the grid spreads it, and other agents follow it.',
  words: 'field morphogen secrete sample gradient chemotaxis stigmergy ants trail diffuse coupling agent access readable writable',
  body: () => <>
    <Pic id="fields" alt="Agents spread over a dark grid leave a glowing trail. The trails spread, and the agents gather where it is brightest." side>
      <Model>Chemotaxis - Aggregation</Model>: each leaves a scent and walks to where it is strongest.
    </Pic>
    <Graph of={smell} alt="Behavior Step leads to Secrete To Field, which adds 1 to Scent. Then Apply Force pushes in the direction that Field Gradient gives for Scent.">
      The rule of the agents: leave some scent, go up the slope.
    </Graph>
    <p>The rule of the <b>cells</b> makes the scent spread and fade, for example by moving toward the average of the neighbors. Two rules, one model.</p>
    <ol>
      <li>Give the model a decimal attribute for the cells.</li>
      <li>In its settings, set <b>Agent access</b> to <b>Readable &amp; writable</b>. Before that, agents do not see it.</li>
      <li>Use it in the graph of the agents:</li>
    </ol>
    <table>
      <tbody>
        <tr><td><Node type="secreteToField" agents /></td><td>Add some where I am. A negative number takes some away.</td></tr>
        <tr><td><Node type="sampleField" agents /></td><td>How much is here?</td></tr>
        <tr><td><Node type="fieldGradient" agents /></td><td>In which direction does it grow?</td></tr>
        <tr><td><Node type="readCellsUnder" agents /></td><td>The average, sum, … of the cells under me.</td></tr>
        <tr><td><Node type="affectCellsUnder" agents /></td><td>Change the cells under me.</td></tr>
      </tbody>
    </table>
    <p>
      Cells cannot read agents. If they should notice them, let the agents write something. <Model>Ant Necrophoresis</Model> and <Model>Organism</Model> work this way.
    </p>
  </>,
};

export const looks: Topic = {
  id: 'agent-looks', title: 'How agents look',
  lead: 'Colors, pictures instead of circles, glow, and blobs that melt together.',
  words: 'view output mapping sprite sheet animation gif image crop chroma key colorize glow metaballs outline background rotation frame speed',
  body: () => <>
    <H at="views">Colors</H>
    <p>
      As for cells, there are <To topic="mappings">views</To>. In the Mappings panel, press <Ui>+ Add Agent View</Ui> and choose an attribute: that is all. For more freedom set it to <Ui>Standalone</Ui> and
      draw it: <Node type="agentOutputMapping" agents />, then <Node type="setCellLooks" agents />. In the Simulator you choose one view for the cells and one for the agents.
    </p>
    <p>The card <Ui>Growing tissue</Ui> in <To topic="modeler" at="new">File, New</To> has a small view with nodes: it colors each agent by its number of bonds, and one can see through them a little.</p>
    <H at="sprites">Pictures and animations</H>
    <Pic id="agent-sprites" alt="The sprite sheet dialog: a sheet with four fish in four positions each. The four pictures of the first fish are marked and numbered. Below, the grid can be adjusted, and a preview plays the animation." side>
      A sheet with many pictures: click the ones of your animation, in order.
    </Pic>
    <ol>
      <li>In the Mappings panel, under <Ui>Sprites</Ui>, press <Ui>+ Image / GIF</Ui>, <Ui>+ Frame sequence</Ui> or <Ui>+ Sprite sheet</Ui>.</li>
      <li>Click the new sprite to set its size, which way it points, and whether it turns with the movement.</li>
      <li>Drag it onto the graph of the agents. That makes a <Node type="setAgentSprite" agents />. The best place for it is after an <Node type="agentOutputMapping" agents />.</li>
    </ol>
    <p>
      In <Node type="setAgentSprite" agents /> tick what you want to control: which picture, which frame, how fast it plays (negative is backward, 0 stops), direction, size, transparency. An animation
      moves only while the simulation runs.
    </p>
    <More title="Settings of a sprite">
      <ul>
        <li><Ui>Size mode</Ui>: relative to the agent, or a fixed size in the world whatever the size of the agent.</li>
        <li><b>Colorize by agent color</b>: draw it in white or gray, and each agent tints it with its color.</li>
        <li><b>Crop</b> cuts away empty borders. <b>Remove a background color</b> makes one color transparent; click it in the picture.</li>
        <li>For a sheet, drag the orange frame over the first picture and pull its corner until it fits. <Ui>Reverse</Ui> and <Ui>Ping-pong</Ui> change the order.</li>
        <li>Sprites are saved in the file of the model.</li>
      </ul>
    </More>
    <H at="effects">Effects</H>
    <Pic id="agent-effects" alt="A tissue of agents. With Outline agents each gets a line around it, with Glow agents light, and with Fuse agents into blobs they melt together." />
    <p>In the right panel of the Simulator:</p>
    <table>
      <tbody>
        <tr><td><Ui>Outline agents</Ui></td><td>A line around each.</td></tr>
        <tr><td><Ui>Glow agents</Ui></td><td>Light around them. <b>Core</b> says how much of the body stays solid; below 0 nothing but light is left.</td></tr>
        <tr><td><Ui>Fuse agents into blobs</Ui></td><td>Agents that touch melt into one shape.</td></tr>
        <tr><td><Ui>Agents-only backdrop</Ui></td><td>A color behind them.</td></tr>
      </tbody>
    </table>
    <p>Under <b>Layers</b> you can hide the cells, the agents or the bonds, or stop one of them while the other goes on. All of this only changes the picture, except <b>Simulate</b>.</p>
  </>,
};

export const brush: Topic = {
  id: 'agent-brush', title: 'Working with agents by hand',
  lead: 'Add, move, push and change agents while the simulation runs, and follow one of them.',
  words: 'agent brush add remove move edit push pull glue cut density drag step inspect inspector follow camera copy paste spawner editor input mapping user defined',
  body: () => <>
    <Pic id="agent-brush" alt="In the Simulator, a circle of agents is added with a click, then pulled together, then pushed apart." />
    <p>If the model has cells too, first choose <Ui>Agents</Ui> or <Ui>CA Grid</Ui> at the top of the brush. Then:</p>
    <table>
      <tbody>
        <tr><td><b>Add</b></td><td>Fill the shape. <Ui>Density</Ui> 1 means packed side by side. The values of the new ones are set under <Ui>Add config</Ui>.</td></tr>
        <tr><td><b>Remove</b></td><td>Everything under the brush.</td></tr>
        <tr><td><b>Move</b></td><td>Drag them. The right button cancels.</td></tr>
        <tr><td><b>Edit</b></td><td>Give those you touch new values.</td></tr>
        <tr><td><b>Push</b>, <b>Pull</b></td><td>Hold the button: away from the pointer, or toward it.</td></tr>
        <tr><td><b>Glue</b>, <b>Cut</b></td><td>Click two agents to join or separate them. Only there when the model has bonds; if no rule makes any, set <Ui>Bonds</Ui> to <Ui>On</Ui> in Properties, <Ui>Agents</Ui>.</td></tr>
      </tbody>
    </table>
    <p>
      <Key>Ctrl</Key> + drag changes the size; for Push and Pull, up and down is the strength. <Key>Alt</Key> + wheel goes through the tools. <b>Single</b> takes one agent, <b>Area</b> all under the brush.
      <Key>Ctrl + C</Key> and <Key>Ctrl + V</Key> copy agents, without their bonds.
    </p>
    <H at="inspect">Look at one, and follow it</H>
    <Pic id="agent-follow" alt="Shift and a click on an agent open a small window with its position, speed and attributes. The button in its title makes the camera follow the agent." />
    <p>
      <Key>Shift</Key> + click an agent. The window shows its values as they change, and you can have several open. The button <b>◎</b> in its title makes the view <b>follow</b> it. Move the view
      yourself to stop.
    </p>
    <H at="own">A brush of your own</H>
    <p>
      In the Mappings panel, press <Ui>+ Add Agent Input</Ui>. Its rule starts at <Node type="agentInputMapping" agents /> and runs for every agent you paint. Give it <To topic="mappings" at="brush">parameters</To>, and
      the brush shows a field for each. Under <Ui>Brush kind</Ui>:
    </p>
    <table>
      <tbody>
        <tr><td><b>Editor</b></td><td>Changes the agents you touch.</td></tr>
        <tr><td><b>Spawner</b></td><td>Runs once per click, knows where, and <To topic="agent-life" at="spawn">creates</To> agents there.</td></tr>
      </tbody>
    </table>
    <p>Such a brush cannot push, divide or bond agents. That belongs in the Behavior Step.</p>
  </>,
};
