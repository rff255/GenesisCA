import { EMPTY_MODEL } from '../../model/defaultModel';
import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, More, Node, Pic, Tip, To, Ui, type Topic } from '../kit';
import { moore } from './start';

const heat = attribute({ id: 'heat', name: 'Heat', type: 'float', defaultValue: '0' });
const kind = attribute({ id: 'kind', name: 'Kind', type: 'tag', defaultValue: '0', tagOptions: ['Empty', 'Sand', 'Rock'] });
const charge = attribute({ id: 'charge', name: 'Charge', type: 'float', defaultValue: '0' });

export const chain = example({
  height: 220, model: { attributes: [heat, kind], neighborhoods: [moore] },
  nodes: {
    step: [0, 0, 'step'],
    first: [215, 0, 'updateAttribute', { attributeId: 'heat', operation: 'increment', _port_value: '0.1' }],
    if: [440, 0, 'conditional'],
    self: [0, 190, 'getCellAttribute', { attributeId: 'heat' }],
    hot: [210, 190, 'statement', { operation: '>', _port_y: '1' }],
    then: [650, 60, 'setAttribute', { attributeId: 'kind', _port_value: '1' }],
    after: [650, -90, 'setAttribute', { attributeId: 'heat', _port_value: '0' }],
  },
  wires: 'step.do > first.do, first.next > if.check, self.value > hot.x, hot.result > if.condition, if.then > then.do, if.next > after.do',
});

export const randomStart = example({
  height: 170, model: { attributes: [kind] },
  nodes: {
    event: [0, 0, 'initEvent'],
    luck: [0, 170, 'getRandom', { randomType: 'bool', _port_probability: '0.3' }],
    set: [270, 0, 'setAttribute', { attributeId: 'kind' }],
  },
  wires: 'event.do > set.do, luck.value > set.value',
});

export const seeds = example({
  height: 230, model: { attributes: [kind] },
  nodes: {
    event: [0, 0, 'gridInit'],
    loop: [210, 0, 'loop', { mode: 'count', _port_count: '20' }],
    x: [0, 150, 'getRandom', { randomType: 'integer', _port_min: '0', _port_max: '99' }],
    y: [210, 150, 'getRandom', { randomType: 'integer', _port_min: '0', _port_max: '99' }],
    set: [500, 0, 'setCellAtPosition', { attributeId: 'kind', _port_value: '1' }],
  },
  wires: 'event.do > loop.do, loop.body > set.do, x.value > set.x, y.value > set.y',
});

export const formula = example({
  height: 150, model: { attributes: [heat], neighborhoods: [moore] },
  nodes: {
    around: [0, 0, 'getNeighborsAttribute', { neighborhoodId: 'moore', attributeId: 'heat' }],
    mean: [250, 0, 'aggregate', { operation: 'average' }],
    self: [250, 100, 'getCellAttribute', { attributeId: 'heat' }],
    math: [480, 0, 'expression', { expression: 'u + 0.2 * (m - u)', visibleCount: 2, _varName_a: 'm', _varName_b: 'u' }],
  },
  wires: 'around.values > mean.values, mean.result > math.a, self.value > math.b',
});

export const move = example({
  height: 330, model: { attributes: [kind], neighborhoods: [moore], properties: { ...EMPTY_MODEL.properties, updateMode: 'asynchronous' } },
  nodes: {
    all: [0, 150, 'getAllNeighborIndexes', { neighborhoodId: 'moore' }],
    free: [220, 150, 'filterNeighbors', { attributeId: 'kind', operation: 'equals' }],
    empty: [0, 260, 'getConstant', { constType: 'tag', constValue: '0', tagAttributeId: 'kind' }],
    one: [430, 150, 'pickRandomNeighbor'],
    any: [430, 260, 'statement', { operation: '>', _port_y: '0' }],
    step: [220, 0, 'step'],
    if: [650, 0, 'conditional'],
    there: [870, 40, 'setNeighborAttributeByIndex', { attributeId: 'kind', _port_value: '1' }],
    here: [1110, 40, 'setAttribute', { attributeId: 'kind', _port_value: '0' }],
    once: [1330, 40, 'markCellUpdated'],
  },
  wires: `all.indexes > free.indexes, empty.value > free.compare, free.result > one.indexes, free.count > any.x, any.result > if.condition,
    step.do > if.check, if.then > there.do, one.value > there.index, there.next > here.do, here.next > once.do, one.value > once.index`,
});

const bonds = attribute({ id: 'table', name: 'Attraction', type: 'lookupTable', isModelAttribute: true,
  rowKeySource: { kind: 'facePalette', paletteId: 'faces' }, colKeySource: { kind: 'facePalette', paletteId: 'faces' }, tableValues: {} });

export const facing = example({
  height: 200,
  model: {
    attributes: [kind, charge, bonds],
    variegatedCells: { enabled: true, sourceAttributeId: 'kind', facePalettes: [{ id: 'faces', name: 'Faces', labels: ['H', 'O'] }], facePatterns: [] },
  },
  nodes: {
    faces: [0, 0, 'getFacingLabels', { directionTag: 'N' }],
    table: [290, 0, 'lookupInteraction', { tableId: 'table' }],
    pull: [580, 0, 'statement', { operation: '>', _port_y: '0.5' }],
  },
  wires: 'faces.myFaceLabel > table.labelA, faces.theirFaceLabel > table.labelB, table.value > pull.x',
});

export const editor: Topic = {
  id: 'editor', title: 'The graph editor',
  lead: 'Add nodes, join them with wires, and keep the graph easy to read.',
  words: 'canvas node wire link connect port palette search quick add reroute dissolve morph insert group comment organize layout align collapse copy paste undo',
  body: () => <>
    <Pic id="editor-wire" alt="A wire is dragged from the output of a node and dropped on the empty canvas. A menu lists the nodes that fit, some letters are typed, and Enter adds the node, already connected.">
      Drag a wire into the empty space, type, <Key>Enter</Key>. The new node is already connected.
    </Pic>
    <H at="add">Add a node</H>
    <table>
      <tbody>
        <tr><td><Key>Space</Key> or right-click</td><td>A menu with a search at the pointer. Type part of the name, then <Key>Enter</Key>.</td></tr>
        <tr><td>Drop a wire on the canvas</td><td>The same menu, with only what fits.</td></tr>
        <tr><td>Hold a wire for half a second</td><td>Puts a node <b>into</b> the wire.</td></tr>
        <tr><td>Drag an item from a panel</td><td>An attribute, neighborhood, mapping or indicator becomes a node that is already set to it.</td></tr>
        <tr><td><Ui>Palette</Ui></td><td>Everything there is, by category. Drag it from there.</td></tr>
      </tbody>
    </table>
    <Pic id="editor-insert" alt="The mouse button is held on a wire between two nodes. A menu opens, a node is chosen, and it now sits between the two." />

    <H at="read">Read a node</H>
    <ul>
      <li><b>Green triangles</b> say <b>when</b>: the action wires. <b>Blue dots</b> carry <b>values</b>. Neighbor indexes have amber dots.</li>
      <li>An input without a wire often has a small field beside it. A wire takes its place. To change a number, drag it left or right, or click it and type.</li>
      <li>An orange <b>!</b> means that something is missing. Rest the pointer on it to read what.</li>
      <li>Rest the pointer on a node, and its wires and neighbors light up: on the left part what it reads, on the right part what uses it. On a port or a wire, exactly that one.</li>
      <li>A double-click makes a node small, and large again.</li>
      <li><To topic="nodes">What every node does</To> is on a page of its own. Resting on its name in the Palette tells you, too.</li>
    </ul>

    <H at="mouse">Move around</H>
    <table>
      <tbody>
        <tr><td>Drag with the right button</td><td>Move the view, even in the middle of drawing a wire.</td></tr>
        <tr><td>Mouse wheel</td><td>Zoom.</td></tr>
        <tr><td>Drag on the empty canvas</td><td>Select. With <Key>Shift</Key> more, with <Key>Ctrl</Key> fewer.</td></tr>
        <tr><td><Key>Ctrl</Key> while dragging a node</td><td>Line it up with others.</td></tr>
        <tr><td><Key>Ctrl + F</Key></td><td>Find a node in the graph.</td></tr>
        <tr><td>The small map</td><td>Click it to jump, drag it to move.</td></tr>
        <tr><td><Key>F</Key></td><td>Hide the panels.</td></tr>
      </tbody>
    </table>
    <p>
      Undo, copy and paste work as everywhere (<To topic="shortcuts">all shortcuts</To>). You can also paste into <b>another model</b> in another tab of the browser. What the
      copied nodes point to may be missing there; they then show the <b>!</b>.
    </p>

    <H at="change">Change what is there</H>
    <p>Right-click a node.</p>
    <table>
      <tbody>
        <tr><td><b>Morph into</b></td><td>Turn it into a related node and keep its wires: a <Node type="arithmeticOperator" /> into a <Node type="expression" />, a <Node type="statement" /> into a <Node type="logicalExpression" />.</td></tr>
        <tr><td><b>Dissolve</b></td><td>Remove it, and join what was before it to what comes after.</td></tr>
        <tr><td><b>Rename</b></td><td>Give it a name that says what it is for.</td></tr>
        <tr><td><b>Breakpoint</b></td><td>Pause here while you <To topic="trace" at="breakpoints">trace</To>.</td></tr>
      </tbody>
    </table>

    <H at="tidy">Keep it tidy</H>
    <Pic id="editor-organize" alt="A messy graph. Organize, Compact is chosen from the menu of the canvas, and the nodes stand in clean columns.">
      <Ui>Organize</Ui> in the menu of the canvas. <Key>O</Key> does it again with the same style.
    </Pic>
    <ul>
      <li><Ui>Organize</Ui>: <Ui>Tidy</Ui> only straightens your own order, <Ui>Compact</Ui> and <Ui>Expanded</Ui> arrange anew. With nodes selected it takes only those. One undo brings everything back.</li>
      <li><b>Reroute</b>: a point on a wire that you can drag to lead it around things. Hold the wire and choose <b>Reroute</b>. A double-click on the point removes it.</li>
      <li><b>Groups</b>: select nodes, right-click, <Ui>Create Group</Ui>. Drag the group by its title.</li>
      <li><b>Comments</b>: right-click the canvas, <Ui>Add Comment</Ui>.</li>
      <li><To topic="macros">Macros</To> pack a part of the graph into one node.</li>
    </ul>
    <p>The button <b>Aa</b> below the canvas shows or hides the names of the ports, <b>#</b> snaps nodes to the grid.</p>
  </>,
};

export const rules: Topic = {
  id: 'rules', title: 'How a rule runs',
  lead: 'What starts a rule, in which order its nodes run, and what a cell can see.',
  words: 'event generation step init periodic flow do next done then else loop for each switch sequence order formula expression synchronous cadence every nth',
  body: () => <>
    <p>
      A rule begins at a white <b>event</b>. From there, the green wires lead from action to action. The value nodes have no turn of their own: an
      action asks for its values when it runs.
    </p>
    <Graph of={chain} alt="Generation Step leads to Update Attribute, which adds 0.1 to Heat. Its Next leads to If / Then / Else, whose condition compares Heat with 1. Then sets Kind to Sand. Done sets Heat to 0.">
      Add a little heat. <b>Then</b>, if it is hot, become sand. <b>After that</b>, hot or not, set the heat to 0.
    </Graph>
    <table>
      <tbody>
        <tr><td><b>DO</b></td><td>Start here.</td></tr>
        <tr><td><b>NEXT</b></td><td>When this action is finished.</td></tr>
        <tr><td><b>THEN</b>, <b>ELSE</b>, <b>BODY</b></td><td>A branch of the node, or what it repeats.</td></tr>
        <tr><td><b>DONE</b></td><td>After the whole thing, whichever branch it took and however often it went around.</td></tr>
      </tbody>
    </table>

    <H at="see">What does a cell see?</H>
    <p>
      All cells change <b>together</b>. While a rule runs, every reading of an attribute, of the cell itself or of a neighbor, gives the value from the <b>beginning</b> of the
      generation. In the example above, the heat that is compared does not contain the 0.1 yet. If you need a value at once, keep it
      in a <To topic="attributes" at="variables">local variable</To>, which can be read right after it was written.
    </p>
    <p>With <To topic="async">asynchronous update</To>, cells take turns, and each sees what those before it have changed.</p>

    <H at="events">Events</H>
    <table>
      <thead><tr><th>Event</th><th>Runs</th><th>For</th></tr></thead>
      <tbody>
        <tr><td><Node type="step" /></td><td>In every generation, for every cell</td><td>The rule</td></tr>
        <tr><td><Node type="initEvent" /></td><td>At a reset, for every cell</td><td>A random start, a gradient</td></tr>
        <tr><td><Node type="gridInit" /></td><td>At a reset, once</td><td>A few seeds, a shape</td></tr>
        <tr><td><Node type="gridPeriodic" /></td><td>Every so many generations, once</td><td>Seasons, feeding, <To topic="indicators" at="end">stopping</To></td></tr>
        <tr><td><Node type="outputMapping" /></td><td>After the rule, for every cell</td><td><To topic="mappings" at="view">Colors</To></td></tr>
        <tr><td><Node type="inputColor" /></td><td>For every painted cell</td><td><To topic="mappings" at="brush">Brushes</To></td></tr>
      </tbody>
    </table>
    <Graph of={randomStart} alt="Init Event leads to Set Attribute, which gets its value from Get Random with a chance of 0.3.">
      A random start: each cell is sand with a chance of 30 percent.
    </Graph>
    <Graph of={seeds} alt="Grid Init Event leads to a Loop with 20 rounds. Its body runs Set Cell (at Position), with x and y from two Get Random nodes.">
      Exactly 20 grains. An event that runs <b>once</b> has no cell of its own, so it says which one it means. A node that needs one, such as <Node type="getCellAttribute" />, gets a sign there with what to use instead.
    </Graph>
    <p>
      <Node type="gridPeriodic" /> runs before the rule of the same generation. It can also change the <To topic="attributes">attributes of the model</To> with <Node type="setAttribute" />: a
      temperature that rises, a food supply that follows an indicator. In the Simulator, such an attribute has the mark ◉. You can still turn it, until the rule sets it again.
    </p>
    <p>For something that a cell should do only sometimes, compare <Node type="getGeneration" /> with a number.</p>

    <H at="decide">Decide and repeat</H>
    <table>
      <tbody>
        <tr><td><Node type="conditional" /></td><td>One question, two ways.</td></tr>
        <tr><td><Node type="switch" /></td><td>Many ways: by the value of a tag or number, or with a condition for each.</td></tr>
        <tr><td><Node type="loop" /></td><td>A number of times. The port <b>INDEX</b> counts from 0, or in the mode Range from one number to another.</td></tr>
        <tr><td><Node type="forEachInArray" /></td><td>Once for each entry of a list, for example each neighbor.</td></tr>
        <tr><td><Node type="valueSwitch" /></td><td>Choose between two values without a green wire.</td></tr>
      </tbody>
    </table>
    <p>If a rule is mostly “when this, become that”, draw it as a <To topic="state-machines">state machine</To> instead.</p>

    <H at="formulas">Formulas</H>
    <p>
      One line often says more than ten nodes. <Node type="expression" /> calculates, <Node type="logicalExpression" /> answers yes or no. Name
      the inputs under <Ui>Inputs</Ui>, and write with those names.
    </p>
    <Graph of={formula} alt="Get Neighbors Attribute goes into Aggregate, set to average. This and the cell's own Heat go into a Math Expression, shown as u plus 0.2 times m minus u.">
      Heat spreads: go a fifth of the way toward the average of the neighbors.
    </Graph>
    <table>
      <tbody>
        <tr><td>Calculate</td><td><code>+ - * / %</code>, <code>sqrt abs floor ceil round min max mod pow exp log sin cos tan tanh</code>, <code>pi</code>, <code>e</code>. In a Math Expression also <code>^</code> for powers.</td></tr>
        <tr><td>Compare</td><td><code>== != &lt; &lt;= &gt; &gt;=</code>. For a range write <code>1 &lt;= n AND n &lt;= 5</code>.</td></tr>
        <tr><td>Combine</td><td><code>NOT</code>, <code>AND</code>, <code>XOR</code>, <code>OR</code>, in this order of strength. Use brackets when in doubt.</td></tr>
      </tbody>
    </table>
    <More title="Small print">
      <ul>
        <li>In a Logical Expression, <code>^</code> means XOR; write a power as <code>pow(x, 2)</code>. An input alone counts as “yes” unless it is 0.</li>
        <li><code>log</code> is the natural logarithm. Halves are rounded up.</li>
        <li>Drag the lower right corner of the node to make room for a long formula. A double-click there fits it again.</li>
        <li>Lists come in one wire: the values of all neighbors. <Node type="aggregate" />, <Node type="groupCounting" />, <Node type="groupStatement" /> and <Node type="groupOperator" /> make one answer of them.</li>
      </ul>
    </More>
  </>,
};

export const macros: Topic = {
  id: 'macros', title: 'Macros',
  lead: 'Pack a part of the graph into one node: to use it again, to share it, or to see the big picture.',
  words: 'subgraph reuse function linked independent copy parameters export import gcamacro inputs outputs library',
  body: () => <>
    <Pic id="macro-create" alt="Several nodes are selected with a frame, Create Macro is chosen from the menu, and one node takes their place. A double-click opens it, and the bar at the top leads back.">
      Select, right-click, <Ui>Create Macro</Ui>. A double-click opens it.
    </Pic>
    <p>
      The wires that crossed the frame become the ports of the new node. Inside, two teal nodes, <b>Macro Input</b> and <b>Macro Output</b>, stand for them; add,
      rename or order ports there. The bar at the top (or Back in the browser) leads out again. The Palette already has some ready macros.
    </p>
    <p><Ui>Undo Macro</Ui> in its menu puts the nodes back in its place.</p>

    <H at="parameters">Settings on the outside</H>
    <Pic id="macro-parameters" alt="A macro node with two settings of its inner nodes on its face, in a box with a title." side />
    <p>A macro can show some settings of the nodes inside, so that nobody has to open it to change them.</p>
    <ol>
      <li>Open the macro. On the Macro Input node, press <Ui>+ Parameter</Ui>.</li>
      <li>Everything you can choose gets a dashed frame. Click one, and give it a name.</li>
    </ol>
    <p>
      It is the same setting in two places, not a copy. Drag the dots to order the list. <Ui>+ Group</Ui> adds a title that can be folded.
    </p>

    <H at="copies">Linked or independent copies</H>
    <table>
      <tbody>
        <tr><td><b>Linked</b></td><td>All have the same inside. Change one, and all change.</td></tr>
        <tr><td><b>Independent</b></td><td>Its own inside from then on.</td></tr>
      </tbody>
    </table>
    <p>
      <Key>Ctrl + D</Key> asks which you want. Copy and paste makes independent ones, dragging from <b>Project Macros</b> in the Palette linked ones. A number
      on the node says how many share the same inside; click it to make this one independent.
    </p>

    <H at="move">Move nodes in and out</H>
    <p>
      Select nodes and drag them by the small <b>grip</b> at the right of the title: onto a macro to put them in, or, inside a macro, onto its input or output node to take
      them out. Wires are kept, and ports appear or go as needed.
    </p>
    <Tip care>Undo restores only the side you are looking at. Moving nodes <b>out</b> is refused while there are linked copies.</Tip>

    <H at="share">Share a macro</H>
    <p>
      <Ui>Export Macro…</Ui> in its menu writes a <b>.gcamacro</b> file. What its nodes use, such as attributes, neighborhoods or a state diagram, goes with it; you can leave things
      out, for instance a large sprite.
    </p>
    <p>To use it, drop the file on the window. For everything your model does not have yet, choose:</p>
    <table>
      <tbody>
        <tr><td><b>Import as new</b></td><td>Create it here.</td></tr>
        <tr><td><b>Remap to existing</b></td><td>Use one of yours instead. One with the same name and type is suggested.</td></tr>
        <tr><td><b>Discard</b></td><td>Leave the place empty and choose later. The node shows an orange <b>!</b>.</td></tr>
      </tbody>
    </table>
    <More title="More about importing">
      <ul>
        <li>Tag options and other names are matched by name, not by position. What has no counterpart is left as it was, and reported.</li>
        <li>A tag with a state diagram that you map to one of yours takes the diagram that is here.</li>
        <li>Things for a part that your model does not have, such as agents, are imported and wait until you switch it on.</li>
        <li><To topic="simulator" at="presets">Presets</To> cannot travel in a macro. Export them on their own.</li>
      </ul>
    </More>
  </>,
};

export const async: Topic = {
  id: 'async', title: 'Moving things: asynchronous update',
  lead: 'Let cells take turns, so that a grain of sand can move into an empty place without being lost or doubled.',
  words: 'asynchronous random order independent cyclic neighbor index pick filter move swap particle gas conserve mass sequential kawasaki',
  body: () => <>
    <p>
      Normally all cells change at the same moment. Then two grains can choose the same empty cell, and one of them is gone. With <Ui>Asynchronous</Ui> (Properties, Execution) the
      cells take turns, each sees the grid as the last one left it, and a cell may also <b>change its neighbors</b>.
    </p>
    <H at="move">The pattern for moving</H>
    <Graph of={move} alt="Get All Neighbor Indexes goes into Filter Neighbors, which keeps those whose Kind is Empty. Its count decides an If. Pick Random Neighbor chooses one. Then: Set Neighbor Attribute By Index makes that cell Sand, Set Attribute makes this one Empty, and Mark Cell Updated marks the chosen one.">
      Find the empty neighbors, pick one, put the sand there, empty this cell.
    </Graph>
    <p>
      The last node, <Node type="markCellUpdated" />, says “this cell has had its turn”. Without it, a grain that moves to a cell whose turn is still to come would
      move again and again in the same generation.
    </p>
    <p>See it at work in <Model>Kelp War</Model> or <Model>Chromatography</Model>.</p>

    <H at="index">Neighbor indexes</H>
    <p>
      A neighbor index is an arrow to a neighbor: “one up, two to the right”. Its ports are <b>amber</b>. Most nodes take a whole list of them:
    </p>
    <table>
      <tbody>
        <tr><td>Get them</td><td><Node type="getAllNeighborIndexes" /> <Node type="neighborIndexFromOffset" /> <Node type="neighborIndexFromTag" /></td></tr>
        <tr><td>Choose</td><td><Node type="filterNeighbors" /> <Node type="joinNeighbors" /> <Node type="pickRandomNeighbor" /> <Node type="pickNRandomNeighbors" /></td></tr>
        <tr><td>Use them</td><td><Node type="getNeighborAttributeByIndex" /> <Node type="setNeighborAttributeByIndex" /> <Node type="forEachInArray" /></td></tr>
        <tr><td>Turn them</td><td><Node type="flipNeighborIndex" /> <Node type="breakDownNeighborIndex" /></td></tr>
      </tbody>
    </table>
    <p>
      If there is nothing to pick, the result is “no neighbor”, and nodes that get it do nothing. Reading and choosing works in
      synchronous models as well. An attribute can also keep a neighbor index, for example the direction a cell is moving in.
    </p>

    <H at="order">Who comes first?</H>
    <table>
      <tbody>
        <tr><td><Ui>Random Order</Ui></td><td>Everyone once per generation, in a new random order. A good choice in most cases.</td></tr>
        <tr><td><Ui>Random Independent</Ui></td><td>As many turns as cells, but each time any cell. Some get two, some none.</td></tr>
        <tr><td><Ui>Cyclic</Ui></td><td>One random order, the same in every generation. The fastest.</td></tr>
      </tbody>
    </table>
    <More title="What else changes">
      <ul>
        <li>A cell that writes an attribute and reads it again sees the new value.</li>
        <li>It runs on the processor, not on the graphics card, as taking turns is the opposite of doing all at once. See <To topic="engines">Engines</To>.</li>
        <li><Node type="setNeighborhoodAttribute" /> changes all neighbors in one go.</li>
        <li>Agents have a setting of their own for this.</li>
      </ul>
    </More>
  </>,
};

export const variegated: Topic = {
  id: 'variegated', title: 'Cells with sides, and tables',
  lead: 'For chemistry and the like: what happens depends on which side of one cell meets which side of the other.',
  words: 'variegated directional interactions face label pattern palette orientation rotate lookup table matrix randomize chemistry water molecule amphiphile chiral',
  body: () => <>
    <H at="sides">Cells with sides</H>
    <p>
      Switch on <b>Variegated Cells</b> in Properties, Setup, Extensions (2D only). Every cell then also has an <b>orientation</b>: 0, 90, 180 or 270 degrees. In the
      new panel you say what its sides are:
    </p>
    <Pic id="variegated" alt="The Variegated Cells panel with the source attribute, a palette of face labels and a list of face patterns. In the editor beside it, the labels are placed on the eight sides of a cell." side />
    <ol>
      <li><Ui>Source attribute (cell, tag)</Ui>: the tag that says what kind of cell it is, such as Water or Empty.</li>
      <li><b>Palette</b>: names for sides, such as “H” and “lone pair”.</li>
      <li><b>Face patterns</b>: which name is on which side. Then choose a pattern for each option of the tag, in the Attributes panel.</li>
    </ol>
    <p>
      <Node type="getAllFacingLabels" /> gives all sides at once, and <Node type="interactionTableMap" /> looks all of them up. In an <To topic="async">asynchronous</To> model
      a cell can also turn its neighbors, and <Node type="moveSelfToNeighbor" /> moves or swaps everything a cell has.
    </p>
    <Graph of={facing} alt="Get Facing Labels looks to the north and gives My Face and Their Face. Both go into Table Lookup with the table Attraction, and the result is compared with 0.5.">
      Which sides meet in the north, and how strongly do they attract each other?
    </Graph>
    <p>Examples: <Model>Amphiphile</Model>, <Model>Chromatography</Model>.</p>

    <H at="tables">Lookup tables</H>
    <p>
      A table of numbers to look things up in: how strongly A attracts B, or what becomes of a cell with 3 neighbors. It is an attribute of the
      model of the type Lookup Table, and works in every model.
    </p>
    <Pic id="lookup-matrix" alt="The matrix of the model Particle Life: red squares push, cyan squares pull. A square is dragged to the right and turns from red to cyan, and to the left again." side>
      Drag over a square to change it, also while the model runs. Red pushes, cyan pulls.
    </Pic>
    <ul>
      <li><Ui>Axes mode</Ui>: rows and columns, or up to six axes. An axis can be a tag, names of sides, names of your own, or a range of whole numbers, which is good for counts.</li>
      <li><Ui>Value type</Ui>: binary, integer, decimal or tag.</li>
      <li><Node type="lookupInteraction" /> has one input for each axis.</li>
      <li><b>Randomize</b> fills the table from a number, the seed. The same seed always gives the same table: a quick way to explore rules nobody has seen. Try it in <Model>Accretor</Model>.</li>
      <li>For tables of decimals: click a square, or several with <Key>Ctrl</Key>, and use the slider. <Ui>Fill pattern</Ui> has ready arrangements; <Ui>Symmetrize</Ui>, <Ui>Transpose</Ui>, <Ui>Negate</Ui> and <Ui>Mutate</Ui> change what is there. <Ui># Values</Ui> shows plain numbers.</li>
    </ul>
  </>,
};
