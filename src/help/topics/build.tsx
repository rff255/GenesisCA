import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, More, Node, Pic, Tip, To, Ui, type Topic } from '../kit';

const view = { id: 'view', name: 'Heat', description: '', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '' };
const heat = attribute({ id: 'heat', name: 'Heat', type: 'float', defaultValue: '0' });
const kind = attribute({ id: 'kind', name: 'Kind', type: 'tag', defaultValue: '0', tagOptions: ['Empty', 'Grass', 'Rabbit'] });

export const colorPass = example({
  height: 200, model: { attributes: [heat], mappings: [view] },
  nodes: {
    event: [0, 0, 'outputMapping', { mappingId: 'view' }],
    heat: [0, 120, 'getCellAttribute', { attributeId: 'heat' }],
    scale: [250, 90, 'colorScale', { method: 'linear', stopCount: 3, stop_0_position: '0', stop_0_r: '0', stop_0_g: '0', stop_0_b: '0', stop_1_position: '0.5', stop_1_r: '200', stop_1_g: '40', stop_1_b: '20', stop_2_position: '1', stop_2_r: '255', stop_2_g: '230', stop_2_b: '120' }],
    looks: [560, 0, 'setCellLooks', { mappingId: 'view' }],
  },
  wires: 'event.do > looks.do, heat.value > scale.t, scale.r > looks.r, scale.g > looks.g, scale.b > looks.b',
});

export const brushPass = example({
  height: 170,
  model: {
    attributes: [kind, heat],
    mappings: [{ ...view, id: 'brush', name: 'Animal', isAttributeToColor: false,
      parameters: [{ key: 'what', name: 'What', type: 'tag', tagAttributeId: 'kind' }, { key: 'warm', name: 'Warmth', type: 'float' }] }],
  },
  nodes: {
    event: [0, 0, 'inputColor', { mappingId: 'brush' }],
    set: [330, 0, 'setAttribute', { attributeId: 'kind', extraCount: 1, attr_2: 'heat' }],
  },
  wires: 'event.do > set.do, event.what > set.value, event.warm > set.value_2',
});

export const modeler: Topic = {
  id: 'modeler', title: 'The Modeler',
  lead: 'Where a model is built: panels on the left say what exists, the canvas in the middle says what happens.',
  words: 'panels properties info setup execution diagnostics new archetype card template example start empty grid size dimension boundary torus walls thumbnail author pipeline order steps of a generation phase physics nothing happens without effect undo',
  body: () => <>
    <Pic id="modeler" alt="The Modeler. A bar of icons at the left edge, the Properties panel beside it, the rule graph in the middle with a small overview map, and two icons at the right edge." />
    <table>
      <tbody>
        <tr><td><Ui>Info</Ui></td><td><To topic="modeler" at="info">Name, authors, description and picture.</To></td></tr>
        <tr><td><Ui>Properties</Ui></td><td><To topic="modeler" at="properties">Size, 2D or 3D, edges, engine, and which parts of GenesisCA the model uses.</To></td></tr>
        <tr><td><Ui>Attributes</Ui></td><td><To topic="attributes">What a cell knows</To>, the settings of the model, and variables.</td></tr>
        <tr><td><Ui>Neighborhoods</Ui></td><td><To topic="neighborhoods">Which cells a cell sees.</To></td></tr>
        <tr><td><Ui>Mappings</Ui></td><td><To topic="mappings">From attributes to colors, and from the brush to attributes.</To></td></tr>
        <tr><td><Ui>Indicators</Ui></td><td><To topic="indicators">What is measured</To>, and when the run stops by itself.</td></tr>
        <tr><td><Ui>Variegated Cells</Ui></td><td><To topic="variegated">Cells with different sides.</To> Only there when it is switched on.</td></tr>
      </tbody>
    </table>
    <p>
      On the right are the <Ui>Node Explorer</Ui>, which finds nodes in your graph, the <Ui>Palette</Ui> with all nodes and macros, and the tab for
      a <To topic="state-machines">state diagram</To> while one is open. <Key>F</Key> hides all panels. The tabs over the canvas change between the
      rules, such as <Ui>Cells</Ui> and <Ui>Agents</Ui>, and the <To topic="modeler" at="pipeline">Pipeline</To>.
    </p>
    <Tip>Almost every setting explains itself: rest the pointer on it. A gray one says there what it is waiting for.</Tip>

    <H at="new">Start a new model</H>
    <p>
      <Ui>File</Ui>, <Ui>New</Ui> shows eight cards. Each one but <Ui>Empty</Ui> opens with a small rule that works. Press Play, then change it: a note
      in the graph says what the rule does and what to try first.
    </p>
    <Pic id="new-model" alt="The New model window with eight cards, each with a small drawing and a sentence: Classic CA (2D), 3D CA, Particle system, Flocking, Growing tissue, Growing graph, CA on agents, and Empty. Empty is selected, and below it one can choose to start with cells, agents or both." />
    <table>
      <tbody>
        <tr><td><Ui>Classic CA (2D)</Ui></td><td>The Game of Life, the best-known rule for cells.</td></tr>
        <tr><td><Ui>3D CA</Ui></td><td>A crystal that grows <To topic="three-d">in space</To>, colored by age.</td></tr>
        <tr><td><Ui>Particle system</Ui></td><td><To topic="agents">Agents</To> that attract each other and form drops, until it gets too hot.</td></tr>
        <tr><td><Ui>Flocking</Ui></td><td>Birds that see each other and steer, with a <To topic="agent-looks" at="sprites">picture</To> for each.</td></tr>
        <tr><td><Ui>Growing tissue</Ui></td><td>Cells that <To topic="agent-life" at="divide">grow and divide</To> while there is room, and show by their color who still has some.</td></tr>
        <tr><td><Ui>Growing graph</Ui></td><td>A network that grows by a rule for its <To topic="bonds">bonds</To>.</td></tr>
        <tr><td><Ui>CA on agents</Ui></td><td>A snowflake. Agents stand still in a honeycomb and follow a rule like that of cells.</td></tr>
        <tr><td><Ui>Empty</Ui></td><td>No rule yet. <Ui>Start with</Ui> asks for cells, agents or both; you can change it later in Properties, Setup.</td></tr>
      </tbody>
    </table>

    <H at="properties">Properties</H>
    <h3>Setup: what the model is made of</h3>
    <ul>
      <li><Ui>Layers</Ui>: <Ui>Grid Cells</Ui>, <Ui>Bond-Graph Agents</Ui>, or both. Each brings its own nodes and its own tab over the canvas.</li>
      <li><Ui>Space</Ui>: 2D or 3D, and the size. Cells and agents share the same space.</li>
      <li>
        <Ui>Boundary</Ui>: with <Ui>Torus</Ui>, what leaves on one side comes back on the other. With <Ui>Constant</Ui>, the world ends,
        and beyond the edge every attribute has its <To topic="attributes" at="boundary">boundary value</To>. With agents only, this is
        called <Ui>Walls</Ui>, as nobody gets past them.
      </li>
      <li><Ui>Extensions</Ui>: <To topic="variegated">Variegated Cells</To>, the <To topic="overseer">Overseer</To> and <To topic="data" at="maps">Geographic tools</To>.</li>
    </ul>
    <p>If a node you look for is not in the Palette, its part is probably switched off here. The Palette says how many nodes are hidden, with a link to the switch.</p>
    <h3>Execution: how it runs</h3>
    <p>
      <Ui>Synchronous</Ui> or <To topic="async">Asynchronous</To>, and the <To topic="engines">engine</To>. <Ui>Auto</Ui> picks the fastest one that can run your
      model and says which. For a rule that grows from a small seed on a huge grid, <To topic="engines" at="skip">Skip Isolated Empty Cells</To> saves most of the work.
    </p>
    <h3>Agents</h3>
    <p>
      Only with agents: <To topic="agents" at="capabilities">what your rules use</To>, physics you can add, how agents move, and how many there may be. <Key>Ctrl + Z</Key> takes
      back a change here too.
    </p>
    <h3>Diagnostics</h3>
    <p>Only to read: which engines could run this model and why not the others, and how much memory agents take.</p>

    <H at="pipeline">Pipeline: what happens, in order</H>
    <p>
      The last tab over the canvas shows everything that happens in <b>your</b> model: at the start, in every generation, and for every picture. Steps with a colored edge are your
      rules, those with a gray one the program does by itself. Look here first when <b>something does nothing</b>.
    </p>
    <Pic id="pipeline" alt="The Pipeline tab. On the left, At the start: make room and place the first agents. In the middle, Every generation: a box for the agents with the steps Find who is near whom, Behavior Step, a frame Movement with Collision and Springs, which are added up, and then Grow, Divide and Bond by distance. On the right, Every picture. An arrow leads back from the end of the generation to its beginning. The step Collision is open and shows its settings." />
    <ul>
      <li>Click a step to read what it does and to change its settings. <Ui>Open ›</Ui> leads to its rule.</li>
      <li>A step with <b>⚠</b> does nothing at the moment. It says why, with a link to what you can do about it.</li>
      <li><Ui>+ Add physics</Ui>, in the frame <Ui>Movement</Ui>, adds <To topic="agent-motion" at="physics">forces that need no rule</To>.</li>
      <li><Ui>Not used by this model</Ui>, at the bottom, opens a list of all other steps and says what brings each one in.</li>
    </ul>
    <p>The settings here are the same as in Properties, <Ui>Agents</Ui>. You can change them in either place.</p>
    <More title="Can I change the order?">
      <p>
        No, it is the same for every model and on every engine. Agents go before cells, so that the cells answer in the same generation to what agents leave in
        them. Bonds, deaths and divisions wait until all agents have moved. Press <Ui>Why this order?</Ui> to read more.
      </p>
    </More>

    <H at="restart">A change that starts the simulation again</H>
    <p>
      Most changes arrive while the simulation runs. A few need a new start, such as a new attribute, or the first rule that makes bonds. In the Modeler it then starts again by itself, and a
      note over the canvas says what the reason was. In <To topic="live">Live</To> you are asked first.
    </p>

    <H at="info">Info</H>
    <p>What somebody else should know about your model. The Library, and a <To topic="share" at="standalone">simulation exported as a web page</To>, show it.</p>
    <table>
      <tbody>
        <tr><td><Ui>Rule Author</Ui></td><td>Who invented the rule.</td></tr>
        <tr><td><Ui>GenesisCA Project Author</Ui></td><td>Who built this model of it.</td></tr>
        <tr><td><Ui>Summary</Ui></td><td>A few lines, for the card in the Library.</td></tr>
        <tr><td><Ui>Rule Description</Ui></td><td>As long as you like: how it works, sources, notes.</td></tr>
        <tr><td><Ui>Simulator Instructions</Ui></td><td>What to try. The Simulator shows them behind a button <b>Instructions</b> at the top left.</td></tr>
        <tr><td><Ui>Creation date</Ui></td><td>Yours to set, as the date of a file changes with every copy.</td></tr>
        <tr><td><Ui>Thumbnail</Ui></td><td>A picture or a short clip (PNG, JPEG, GIF, WebP or WebM, up to 2 MB). A <To topic="share" at="record">recording</To> of the Simulator fits well.</td></tr>
        <tr><td><Ui>Backdrop map</Ui></td><td>A <To topic="data" at="backdrop">picture under the cells</To>, with the geographic tools.</td></tr>
      </tbody>
    </table>
  </>,
};

export const attributes: Topic = {
  id: 'attributes', title: 'Attributes and variables',
  lead: 'Everything a cell knows, the settings of the model, and scratch paper for the rule.',
  words: 'state type binary bool boolean float number integer decimal tag vector color lookup table neighbor index model attribute slider parameter variable array default bounds',
  body: () => <>
    <p>
      The <Ui>Attributes</Ui> panel has a list for each of them. Select an item and its editor opens beside the list.
      Drag the dots at its end to order the list. Drag the item itself <b>onto the canvas</b> to get a node for it.
    </p>
    <table>
      <tbody>
        <tr><td><Ui>Cell Attributes</Ui></td><td>Every cell has its own value, and keeps it from one generation to the next. With agents there are also Agent Attributes and <To topic="bonds" at="attributes">Bond Attributes</To>.</td></tr>
        <tr><td><Ui>Model Attributes</Ui></td><td>One value for the whole model, like a temperature. In the Simulator each becomes a control you can turn while it runs.</td></tr>
        <tr><td><Ui>Local Variables</Ui></td><td>Scratch paper: a cell has it only while it runs its rule, and it is empty again the next time.</td></tr>
      </tbody>
    </table>
    <Pic id="attributes" alt="The Attributes panel with the list of cell and model attributes, and beside it the editor of a tag attribute with its options Empty, Wire, Pulsar and Switch. Some attributes stand under the option they belong to." />

    <H at="types">Types</H>
    <table>
      <tbody>
        <tr><td>Binary</td><td>Yes or no.</td></tr>
        <tr><td>Integer</td><td>A whole number.</td></tr>
        <tr><td>Decimal</td><td>Any number.</td></tr>
        <tr><td>Tag</td><td>One of a list of names, such as Empty, Tree, Fire. A tag can have a <To topic="state-machines">state diagram</To>.</td></tr>
        <tr><td>Vector</td><td>A direction with a length, for cells and agents. Three numbers in a 3D model.</td></tr>
        <tr><td>Neighbor Index</td><td>Points to a neighbor. For <To topic="async" at="index">rules that move things</To>.</td></tr>
        <tr><td>Color</td><td>Only for the model.</td></tr>
        <tr><td>Lookup Table</td><td>Only for the model: <To topic="variegated" at="tables">a table of numbers</To> that a rule looks things up in.</td></tr>
      </tbody>
    </table>
    <p>Give an integer or decimal attribute of the model a <Ui>Min</Ui> and a <Ui>Max</Ui>, and the Simulator shows a slider for it.</p>

    <H at="boundary">At the edge of the world</H>
    <p>
      If the <Ui>Boundary</Ui> is constant, a cell attribute also has a <Ui>Boundary Value</Ui>: what a cell at the edge sees outside. Empty means the default value.
    </p>

    <H at="belongs">An attribute that only some cells have</H>
    <p>
      Perhaps only cells of kind “Wire” have a charge. Choose under <Ui>Belongs to</Ui> the tag (or binary) attribute and its values. Then nodes that
      collect from neighbors, and indicators, skip all other cells by themselves. Reading it where it does not exist gives a value that
      you set just below.
    </p>
    <More title="What happens when a rule writes it there">
      <p>The value is stored but cannot be seen until the cell becomes one that has the attribute. With a state diagram the attribute starts at its default when an arrow leads into such a state.</p>
    </More>

    <H at="variables">Local variables</H>
    <p>
      For rules that need several steps: “for each direction, compute a weight, then choose by weight”. Create one with <Ui>+ Variable</Ui>.
      Use <Node type="setVariable" /> and <Node type="getVariable" /> to write and read it.
    </p>
    <ul>
      <li>A <Ui>Scalar</Ui> holds one value of any type, also a whole vector: good for adding up a force over all neighbors.</li>
      <li>An <Ui>Array</Ui> holds a list of fixed length. Write a place in it with <Node type="setArrayElement" />, and read all of it with <Node type="getVariable" />.</li>
      <li>Every cell begins with the <Ui>Initial Value</Ui>, in every generation. A variable is never shared between cells.</li>
      <li>A read gives what the variable holds at that moment, so reading before and after a write gives two values.</li>
    </ul>
  </>,
};

export const neighborhoods: Topic = {
  id: 'neighborhoods', title: 'Neighborhoods',
  lead: 'Which cells a cell can see. A model can have several, for example a near and a far one.',
  words: 'moore von neumann ring disk radius margin symmetry tags mnca larger than life shape draw',
  body: () => <>
    <Pic id="neighborhoods" alt="The editor of a neighborhood: a shape and a radius are chosen and generated, then cells of the grid below are drawn with the Ring tool. The marked cells are the neighbors of the cell in the middle.">
      A generated shape, and a ring drawn by hand around it.
    </Pic>
    <H at="shape">A ready shape</H>
    <p>Choose a <Ui>Shape</Ui> and a radius, and press <Ui>Generate shape</Ui>.</p>
    <table>
      <tbody>
        <tr><td><b>Moore</b></td><td>A square. Radius 1: the 8 cells around.</td></tr>
        <tr><td><b>von Neumann</b></td><td>A diamond. Radius 1: the 4 cells beside, above and below.</td></tr>
        <tr><td><b>Disk</b>, <b>Ring</b></td><td>Round, filled or not.</td></tr>
        <tr><td><b>Range-N</b></td><td>One entry for all of these: a radius and a way to measure distance.</td></tr>
      </tbody>
    </table>
    <p>In 3D there are balls, shells and boxes, and you step through the <To topic="three-d" at="neighborhoods">layers</To>.</p>

    <H at="draw">Draw it yourself</H>
    <p>Click cells in the grid below. A preview shows what a click would change. <Ui>Margin</Ui> makes the grid larger, up to 50 cells to each side.</p>
    <table>
      <tbody>
        <tr><td><b>Point</b></td><td>One cell per click.</td></tr>
        <tr><td><b>Circle</b></td><td>Click the center, then the edge: all cells inside.</td></tr>
        <tr><td><b>Ring</b></td><td>Center, inner edge, outer edge.</td></tr>
        <tr><td><b>Line</b></td><td>Two ends.</td></tr>
        <tr><td><Ui>Mark</Ui>, <Ui>Unmark</Ui>, <Ui>Toggle</Ui></td><td>Add cells, take them away, or turn each one over.</td></tr>
        <tr><td><b>H</b>, <b>V</b>, <b>D</b>, <b>D2</b></td><td>Mirror what you draw. With three of them you only draw one eighth.</td></tr>
      </tbody>
    </table>
    <p>A right-click cancels a shape you have begun. Click the cell in the middle to make a cell its own neighbor too.</p>

    <H at="tags">Names for single neighbors</H>
    <p>
      Right-click a marked cell to give it a name, such as “left”. <Node type="getNeighborAttributeByTag" /> then
      reads exactly this neighbor. Generating a shape again removes the names.
    </p>
    <p><Ui>Duplicate</Ui> is a quick start for a variation. The library model <Model>MNCA - Multi Neighborhood CA</Model> uses rings of different sizes.</p>
  </>,
};

export const mappings: Topic = {
  id: 'mappings', title: 'Colors and brushes',
  lead: 'Mappings connect the numbers with what you see and paint: attributes become colors, and the brush becomes attributes.',
  words: 'view viewer attribute to color a→c c→a input output mapping linked palette gradient alpha transparency glyph brush parameter image',
  body: () => <>
    <H at="view">Attribute to color: how it looks</H>
    <p>
      Each mapping under <Ui>Attribute → Color (Output)</Ui> is a <b>view</b> of the model. You choose one in the Simulator, so a
      model can have a view for its kinds of cell and another for its temperature.
    </p>
    <h3>Linked: without a node</h3>
    <p>Set <Ui>Color pass</Ui> to <Ui>Linked</Ui> and choose an attribute.</p>
    <ul>
      <li>Binary: two colors. Tag: one color for each option.</li>
      <li>Integer and Decimal: a gradient between a smallest and a largest value. Take a ready palette, such as Viridis or Heat, or move its stops.</li>
    </ul>
    <Pic id="linked-colors" alt="The editor of a linked mapping: the attribute, the range from 0 to 1, a gradient bar with stops, and a list of ready palettes. The simulation beside it is painted with this gradient." />
    <h3>Standalone: with nodes</h3>
    <p>For anything else, draw it. <Node type="outputMapping" /> runs once for every cell after the rule, and <Node type="setCellLooks" /> gives it its color.</p>
    <Graph of={colorPass} alt="Output Mapping runs Set Cell Looks. Get Cell Attribute reads Heat, Color Scale turns it into red, green and blue, and these are wired to Set Cell Looks.">
      A decimal attribute as a color between black, red and yellow.
    </Graph>
    <ul>
      <li>Both together work as well: the linked colors are painted first, and your nodes paint over the cells they want to.</li>
      <li>
        <Ui>Use glyph</Ui> in <Node type="setCellLooks" /> writes a <b>character</b> into the cell, such as an arrow, in its own color. When the cells get too
        small to read it, they can take the color of the character instead.
      </li>
      <li>Costly calculations that are only for one view go under <Node type="assertActiveViewer" />. They then cost nothing while you look at another view.</li>
    </ul>

    <H at="brush">Color to attribute: what the brush does</H>
    <p>
      Without any mapping you can already <To topic="paint">paint</To> values into attributes (<Ui>Manual</Ui>). A mapping
      under <Ui>Color → Attribute (Input)</Ui> is for more: one stroke that sets several attributes, or decides something. It also says
      how an <To topic="paint" at="image">image</To> becomes cells.
    </p>
    <p>
      Its <Ui>Parameters</Ui> are what the brush hands over. Each becomes a control in the brush panel and a port of the node <Node type="inputColor" />, which
      runs for every painted cell. Without parameters it hands over a color as R, G and B.
    </p>
    <Graph of={brushPass} alt="The node Input Mapping with the ports What and Warmth, both wired to one Set Attribute node that sets the attributes Kind and Heat.">
      A brush with two controls: a list “What” and a number “Warmth”.
    </Graph>
    <More title="More about parameters">
      <ul>
        <li>Give each a default: the brush starts with it, and images use it for what they do not provide.</li>
        <li>A number with both a smallest and a largest value gets a slider.</li>
        <li>A tag hands over the number of the option (the first is 0). Let it use an existing tag attribute, and the nodes know the names as well.</li>
        <li>Renaming a parameter keeps its wires. Deleting it removes them.</li>
        <li>For agents, choose the <Ui>Brush kind</Ui>: one that changes the agents under the brush, or one that creates agents where you click.</li>
      </ul>
    </More>

    <H at="alpha">See-through colors</H>
    <p>
      Every color has an <Ui>Alpha</Ui> in its color window: 255 is solid, 0 is invisible. In 3D this is how you look inside: a
      cell with alpha 0 is not drawn at all. The color nodes show an output <b>A</b> as soon as one of their colors is not solid; wire it
      to <b>A</b> of <Node type="setCellLooks" />. A linked view does this by itself. The brush and images ignore alpha.
    </p>
    <H at="sprites">Pictures for agents</H>
    <p>With agents, this panel also keeps the <To topic="agent-looks" at="sprites">sprites</To> they can be drawn with.</p>
  </>,
};

export const indicators: Topic = {
  id: 'indicators', title: 'Indicators and end conditions',
  lead: 'Measure the simulation: counts, sums and curves, and stop it when something has happened.',
  words: 'chart plot graph count statistics histogram chromatogram stop pause end condition max generations measure frequency total',
  body: () => <>
    <Pic id="indicators" alt="The Simulator with a forest fire. On the right, a chart with one line per kind of cell: the number of trees falls while the burnt ones rise.">
      How many cells are Tree, Fire and Ash, generation by generation.
    </Pic>
    <H at="kinds">Three kinds</H>
    <table>
      <tbody>
        <tr><td><Ui>+ Linked</Ui></td><td><b>Start here.</b> It measures an attribute by itself after every generation: how many cells have each value (<Ui>Frequency</Ui>), or the sum of all (<Ui>Total</Ui>).</td></tr>
        <tr><td><Ui>+ Standalone</Ui></td><td>A number of your own that the rule changes, with <Node type="setIndicator" /> and <Node type="updateIndicator" />: births, moves, collisions.</td></tr>
        <tr><td><Ui>+ Graph</Ui></td><td>With agents: how many agents and bonds there are, how many bonds an agent has, how many separate pieces they form.</td></tr>
      </tbody>
    </table>
    <p>
      <Ui>Per Generation</Ui> starts again each time, <Ui>Accumulated</Ui> keeps adding up until you press Reset. An attribute
      that <To topic="attributes" at="belongs">only some cells have</To> is counted only there.
    </p>

    <H at="charts">Charts</H>
    <ul>
      <li>A frequency can be shown as <b>bars</b> (now), as <b>lines</b> or as a <b>stack</b> (over time). The small button on the chart changes it.</li>
      <li>Click a name in the legend to hide its curve. <Ui>Track Categories</Ui> in the Modeler leaves a value out for good, for example a large “Empty”.</li>
      <li>The gear sets the range of the axis, how many generations are shown, and the colors. With a fixed range, two runs can be compared.</li>
      <li>The eye stops a linked indicator from being measured, which saves time.</li>
    </ul>
    <h3>Over space instead of time</h3>
    <p>
      Set <Ui>X Axis</Ui> of a linked indicator to <Ui>Rows (spatial)</Ui> or <Ui>Columns (spatial)</Ui>, and the chart shows <b>where</b> on the grid the
      cells are, as in a chromatogram. In 3D there are also layers. <Ui>Bin Mode</Ui> says how many rows make one point. Try it
      in <Model>Chromatography</Model>.
    </p>

    <H at="read">Use a measurement in the rule</H>
    <p>
      <Node type="getIndicator" /> gives a rule the value of an indicator: “stop growing when there are 1000 cells”. For a frequency, also choose which value.
      It is measured at the start of the generation, so all cells see the same number.
    </p>
    <More title="Which ones can be read">
      <p>
        Those that are one number: standalone ones, totals, one value of a frequency, and the measures of the bond graph. A
        frequency of a decimal and curves over space cannot, and the list says so. Only standalone indicators can be written.
      </p>
    </More>

    <H at="end">Stop by itself</H>
    <p>
      Under <Ui>End Conditions</Ui>, tick <Ui>Auto-pause on end conditions</Ui>. Then set a number of generations, or conditions on indicators, such as “Fire
      == 0”. The first one that is true pauses the run. For anything more complicated, let the rule reach a <Node type="stopEvent" />: it pauses with
      a message of yours.
    </p>
    <p>Neither a frequency of a decimal nor a curve over space can be used as a condition: their steps depend on the data.</p>
  </>,
};
