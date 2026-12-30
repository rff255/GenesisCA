import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, Node, Pic, Tip, To, Ui, type Topic } from '../kit';

export const moore = {
  id: 'moore', name: 'Moore', description: '', margin: 2,
  coords: [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]] as Array<[number, number]>,
};
const alive = attribute({ id: 'alive', name: 'Alive', type: 'bool', defaultValue: 'false' });

const lifeModel = {
  attributes: [alive], neighborhoods: [moore],
  mappings: [{ id: 'view', name: 'Alive', description: '', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '',
    linked: true, linkedAttributeId: 'alive' }],
};

/** The whole Game of Life. The picture first-run plays exactly this graph (scripts/help/scenes/start.mjs). */
export const life = example({
  height: 330, model: lifeModel,
  nodes: {
    step: [0, 0, 'step'],
    around: [0, 110, 'getNeighborsAttribute', { neighborhoodId: 'moore', attributeId: 'alive' }],
    yes: [0, 240, 'getConstant', { constType: 'bool', constValue: 'true' }],
    count: [250, 110, 'groupCounting', { operation: 'equals' }],
    self: [250, 240, 'getCellAttribute', { attributeId: 'alive' }],
    decide: [480, 110, 'logicalExpression', { expression: 'n == 3 OR (alive AND n == 2)', visibleCount: 2, _varName_a: 'n', _varName_b: 'alive' }],
    set: [790, 0, 'setAttribute', { attributeId: 'alive' }],
  },
  wires: 'step.do > set.do, around.values > count.values, yes.value > count.compare, count.count > decide.a, self.value > decide.b, decide.result > set.value',
});

export const welcome: Topic = {
  id: 'welcome', title: 'Welcome',
  lead: 'GenesisCA is a free online integrated development environment (IDE) for code-free modeling and simulation of cellular automata (CA) and agents, in 2D and 3D, and of emergent complex systems in general.',
  words: 'about introduction what is fundamentals theory cell generation',
  body: () => <>
    <p>
      In a <b>cellular automaton</b>, every cell of a grid follows the same small rule and looks only at its neighbors. Repeated many times,
      such rules make fires spread, crystals grow and patterns move. In GenesisCA you build the rule from <b>nodes and wires</b>, without
      writing code, and it is turned into fast code that can run millions of cells.
    </p>
    <Pic id="welcome-live" alt="The Live screen. On the left, a rule made of colored nodes joined by wires. On the right, the Game of Life running with it.">
      The rule and the world it makes, side by side in <Ui>Live</Ui>.
    </Pic>

    <H at="start">Where to start</H>
    <table>
      <tbody>
        <tr><td><To topic="library">Open a ready model</To></td><td>The quickest way to see what is possible. 34 models are included.</td></tr>
        <tr><td><To topic="first-model">Build your first model</To></td><td>The Game of Life from nothing, in six short steps.</td></tr>
        <tr><td><To topic="modeler" at="new">Start from a small example</To></td><td><Ui>File</Ui>, <Ui>New</Ui> has seven rules that work, to change as you like.</td></tr>
        <tr><td><To topic="nodes">Look up a node</To></td><td>Every node, drawn as in the editor, with what it does.</td></tr>
        <tr><td><To topic="shortcuts">Keyboard and mouse</To></td><td>All shortcuts on one page.</td></tr>
      </tbody>
    </table>

    <H at="screens">The parts of the app</H>
    <table>
      <tbody>
        <tr><td><Ui>File</Ui></td><td><Ui>New</Ui>, <Ui>Save</Ui>, <Ui>Load</Ui>, and <Ui>Export standalone simulation…</Ui> to share a model as one web page.</td></tr>
        <tr><td><Ui>Library</Ui></td><td>The included models.</td></tr>
        <tr><td><Ui>Modeler</Ui></td><td><To topic="modeler">Here you build</To>: what a cell knows, whom it sees, its rule and its colors.</td></tr>
        <tr><td><Ui>Simulator</Ui></td><td><To topic="simulator">Here it runs</To>: play, paint, measure, record.</td></tr>
        <tr><td><Ui>Live</Ui></td><td><To topic="live">Both at once</To>: change the rule while it runs.</td></tr>
      </tbody>
    </table>
    <p>Going from one to the other never stops a run. At the top right you can choose between two themes, and see the shortcuts (<Key>?</Key>).</p>

    <H at="ideas">Six ideas behind every model</H>
    <ul>
      <li><b>Any calculation.</b> A cell may compute whatever it wants from what it knows.</li>
      <li><b>Attributes.</b> What a cell knows: any number of values, such as “alive”, “age” or “kind of tree”. Together they are its state.</li>
      <li><b>Neighborhood.</b> A cell sees only the cells around it that you allow.</li>
      <li><b>A cell changes itself.</b> Only in <To topic="async">asynchronous mode</To> may it also change its neighbors, so that something can move.</li>
      <li><b>A grid and steps.</b> Space is made of cells, flat or <To topic="three-d">in 3D</To>, and time of generations.</li>
      <li><b>Together or one by one.</b> Normally all cells change at the same moment. In asynchronous mode they take turns.</li>
    </ul>
    <Tip>
      GenesisCA goes further than the grid: <To topic="agents">agents</To> move freely, push and pull each other, join and divide. And
      the <To topic="overseer">Overseer</To> runs whole experiments for you.
    </Tip>

    <H at="about">About</H>
    <p>
      It began in 2017 as an undergraduate final project at the Universidade Federal de Pernambuco (UFPE), Brazil, and was written again from the
      ground up for the web. Everything runs on your computer: no account, no server, and your models are never uploaded. The source code
      is <a href="https://github.com/rff255/GenesisCA" target="_blank" rel="noopener noreferrer">on GitHub</a>.
    </p>
  </>,
};

export const firstModel: Topic = {
  id: 'first-model', title: 'Your first model',
  lead: 'The Game of Life from an empty grid, in about five minutes. You meet every part of a model on the way.',
  words: 'tutorial getting started example conway game of life how to',
  body: () => <>
    <p>The rule: a living cell stays alive with 2 or 3 living neighbors. A dead cell comes to life with exactly 3. All others are dead.</p>

    <H at="new">1. A new model</H>
    <p>
      Choose <Ui>File</Ui>, <Ui>New</Ui>, then <Ui>Empty</Ui> and <Ui>Create</Ui>. You are now in the Modeler, with an empty canvas. (The
      card <Ui>Classic CA (2D)</Ui> is this game already built, if you want to compare.)
    </p>

    <H at="attribute">2. What a cell knows</H>
    <p>
      Open <Ui>Attributes</Ui> in the bar on the left and press <Ui>+ Add Cell Attribute</Ui>. A second panel opens for it: name it <b>Alive</b>.
      Its type, Binary, is already right: yes or no.
    </p>
    <Pic id="first-attribute" alt="The Attributes panel is opened, + Add Cell Attribute is pressed, and the new attribute gets the name Alive in the panel beside it.">
      The list stays on the left, and the editor of the selected item opens beside it. All panels work like this.
    </Pic>

    <H at="neighborhood">3. Whom it sees</H>
    <p>
      In <Ui>Neighborhoods</Ui>, press <Ui>+ Add Neighborhood</Ui>, name it <b>Moore</b> and press <Ui>Generate shape</Ui>: the 8 cells around it are marked.
    </p>

    <H at="colors">4. How it looks</H>
    <p>
      In <Ui>Mappings</Ui>, press <Ui>+ Add A→C Mapping</Ui> (attribute to color). Set <Ui>Color pass</Ui> to <Ui>Linked</Ui> and choose <b>Alive</b>.
      Dead cells are now black and living ones white, without a node.
    </p>

    <H at="rule">5. The rule</H>
    <p>
      Click the empty canvas once. Then point where you want a node, press <Key>Space</Key>, type its name and press <Key>Enter</Key>. Drag from one port to another to
      draw a wire. This is the whole rule:
    </p>
    <Graph of={life} alt="Get Neighbors Attribute reads Alive of all neighbors. Count Matching counts those that are equal to a Constant, True. A Logical Expression, n == 3 OR (alive AND n == 2), decides from this number and the cell's own Alive. Generation Step runs Set Attribute, which stores the answer in Alive.">
      The green wire says <b>when</b>: in every generation. The blue ones say <b>what</b>: count the living neighbors, decide, store.
    </Graph>
    <ul>
      <li>In the nodes that ask for a neighborhood or an attribute, choose <b>Moore</b> and <b>Alive</b>.</li>
      <li>In <Node type="logicalExpression" />, open <Ui>Inputs</Ui> to name the ports <b>n</b> and <b>alive</b>. Then write <code>n == 3 OR (alive AND n == 2)</code> into the field above.</li>
      <li>In <Node type="getConstant" />, choose Binary and True. <Node type="groupCounting" /> counts the neighbors that are equal to it.</li>
      <li>An orange <b>!</b> on a node says that something is still missing. Rest the pointer on it to read what.</li>
    </ul>

    <H at="run">6. Let it run</H>
    <p>
      Go to the <Ui>Simulator</Ui>. On the right, set <b>Alive</b> to True and draw on the grid. Then press <Key>Enter</Key> to play, or <Key>Space</Key> for
      one generation at a time.
    </p>
    <Pic id="first-run" alt="A few strokes are painted on the black grid. Then the pattern runs: it breaks up into the blinking and moving shapes of the Game of Life.">
      This is the graph above, running.
    </Pic>
    <p><Key>Ctrl + S</Key> saves the model as a file on your computer.</p>

    <H at="next">What next?</H>
    <ul>
      <li>Change the rule while it runs in <To topic="live">Live</To>. Try <code>n == 3 OR n == 6 OR (alive AND n == 2)</code>.</li>
      <li>Add a <To topic="indicators">chart</To> of how many cells are alive.</li>
      <li>Open <Model>Game Of Life</Model> in the Library, which uses a <To topic="macros">macro</To> for the decision.</li>
      <li>Draw a rule as <To topic="state-machines">boxes and arrows</To> instead.</li>
      <li>See <To topic="modeler" at="pipeline">everything that happens in a generation</To> in the tab <Ui>Pipeline</Ui>.</li>
    </ul>
  </>,
};

export const library: Topic = {
  id: 'library', title: 'The models library',
  lead: 'Ready models to run, study and change: classics, chemistry, growth, flocks, tissue, maps.',
  words: 'examples samples open load find',
  body: () => <>
    <p>
      Click a card to open the model. It starts in the Simulator, ready to play. Rest the pointer on a card to see it move and to read about
      it. Your changes never touch the library: saving makes a file of your own.
    </p>
    <Pic id="library" alt="The Models Library: a search field, filters for category, 2D or 3D, CA Grid and Agents, and cards with a picture, a name, tags and the size of the grid." />
    <p>
      Search by name, text or tag, filter by category, by 2D or 3D, and by <Ui>CA Grid</Ui> or <Ui>Agents</Ui> (both on: models that use both). A
      click on a tag of a card filters by it too.
    </p>
    <H at="good">Good ones to begin with</H>
    <table>
      <tbody>
        <tr><td><Model>Game Of Life</Model></td><td>The best-known rule, with a macro.</td></tr>
        <tr><td><Model>Kelp War - State Machine</Model></td><td>A rule drawn as <To topic="state-machines">states and arrows</To>, with comments that explain it.</td></tr>
        <tr><td><Model>Gray-Scott Reaction-Diffusion</Model></td><td>Patterns like those of animal skins, from two decimal attributes.</td></tr>
        <tr><td><Model>Life3D</Model>, <Model>Accretor</Model></td><td>Rules <To topic="three-d">in 3D</To>.</td></tr>
        <tr><td><Model>gas_particles</Model></td><td>Particles that move from cell to cell, <To topic="async">one cell at a time</To>.</td></tr>
        <tr><td><Model>Boids - Flocking</Model>, <Model>Particle Life</Model></td><td><To topic="agents">Agents</To> that steer, attract and repel.</td></tr>
        <tr><td><Model>Morphogenesis - Growing Tissue</Model></td><td>Agents that join, grow and divide.</td></tr>
        <tr><td><Model>Wildfire - Sierra Nevada</Model></td><td>A fire on a <To topic="data">real map</To>.</td></tr>
        <tr><td><Model>GoL Replicate Statistics</Model></td><td>An <To topic="overseer">experiment</To> with many runs and their mean.</td></tr>
      </tbody>
    </table>
    <H at="files">Your own files</H>
    <p>
      <Ui>File</Ui>, <Ui>Load</Ui> opens a <code>.gcaproj</code> file. You can also drop files on the window: models, states, presets and macros. See <To topic="files">Files</To>.
    </p>
  </>,
};

export const offline: Topic = {
  id: 'install', title: 'Install and work offline',
  lead: 'GenesisCA is a web page that can become an app on your computer and does not need the internet.',
  words: 'pwa desktop update version download internet storage tauri',
  body: () => <>
    <H at="install">Install it</H>
    <p>
      In Chrome or Edge, press <Ui>Install</Ui> at the top right. GenesisCA gets its own window and icon. The button is only there while the browser offers it.
    </p>
    <H at="offline">Without internet</H>
    <p>
      After the first visit everything works offline: the editor, the engine, this Help, and every model of the Library, also those you never opened. For
      this it downloads about 80 MB, once. When you install it, it also asks the browser not to throw these files away when space gets short.
    </p>
    <H at="update">New versions</H>
    <p>
      A small message says when there is a new version, with <Ui>Update</Ui> and <Ui>Later</Ui>. Nothing is loaded again before you press Update, so a run
      or an unsaved model is never lost by surprise. With Later, it is updated the next time you open the app.
    </p>
    <H at="desktop">The desktop program</H>
    <p>
      The <a href="https://github.com/rff255/GenesisCA/releases" target="_blank" rel="noopener noreferrer">Releases page</a> has a program for the desktop as well. It is
      the same app, and handy where no browser may be used. When it saves something (models, states, pictures, recordings) it asks where to put it.
      If you cancel that question after a recording, you still have the recording and can try again.
    </p>
    <Tip>Neither of the two gives more memory for very large grids: the same browser engine is inside.</Tip>
  </>,
};
