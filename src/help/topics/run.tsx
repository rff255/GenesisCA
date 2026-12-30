import { H, Key, Model, More, Pic, Tip, To, Ui, type Topic } from '../kit';

export const simulator: Topic = {
  id: 'simulator', title: 'The Simulator',
  lead: 'Run a model, look around in it, and turn its settings while it runs.',
  words: 'play pause step reset speed fps generations per frame zoom pan inspect view gridlines infinity axes smooth presets parameters settings recompile',
  body: () => <>
    <Pic id="simulator" alt="The Simulator. Settings on the left, the grid in the middle with a column of small buttons at its left edge, the transport bar at the bottom, capture buttons at the bottom right under the readouts, and the brush panel with indicators on the right." />
    <H at="play">Play</H>
    <table>
      <tbody>
        <tr><td><b>▶</b> or <Key>Enter</Key></td><td>Play and pause.</td></tr>
        <tr><td><b>▶|</b> or <Key>Space</Key></td><td>One generation.</td></tr>
        <tr><td><b>■</b> or <Key>Esc</Key></td><td>Reset: every cell gets its default, then the <To topic="rules" at="events">init events</To> run.</td></tr>
        <tr><td><b>FPS</b></td><td>How many pictures per second, at most.</td></tr>
        <tr><td><b>G/F</b></td><td>How many generations between two pictures. Raise it to get through a slow process quickly.</td></tr>
        <tr><td>The name beside them</td><td>The <To topic="mappings" at="view">view</To>. With more than one, click it to choose.</td></tr>
      </tbody>
    </table>
    <p>
      Click a speed for a slider; ∞ removes the limit. At the bottom right you read the generation, the size, the pictures and generations per
      second (<b>g/s</b>), the <To topic="engines">engine</To>, and the cell under the pointer.
    </p>
    <More title="Reset to a board of your own">
      <p>
        Some models start from data, such as a map, and not from a rule. Tick <Ui>Use as initial state (Reset restores this board)</Ui> when
        you <To topic="files" at="save">save</To>, and Reset brings that board back. Imported maps do this by themselves. Rest the pointer on
        the Reset button to choose between that board and the rules.
      </p>
    </More>

    <H at="look">Look around</H>
    <table>
      <tbody>
        <tr><td>Mouse wheel</td><td>Zoom.</td></tr>
        <tr><td>Drag with the right button</td><td>Move the view.</td></tr>
        <tr><td>Double right-click</td><td>Fit everything in view.</td></tr>
        <tr><td>Middle click</td><td>Glide: the view moves toward the pointer until you click again.</td></tr>
        <tr><td><Key>F</Key></td><td>Hide the side panels.</td></tr>
      </tbody>
    </table>
    <p>The small buttons at the left edge of the grid, from top to bottom:</p>
    <table>
      <tbody>
        <tr><td><b>+ − ⤢</b></td><td>Zoom in, zoom out, fit.</td></tr>
        <tr><td><b>ⓘ</b></td><td><To topic="simulator" at="inspect">Inspect</To> with a plain click.</td></tr>
        <tr><td><b>#</b></td><td>Lines between the cells.</td></tr>
        <tr><td><b>⊾</b></td><td>Where cell (0, 0) is, and in which direction rows and columns grow.</td></tr>
        <tr><td><b>≋</b></td><td>Blend the cells into each other. Good for decimal attributes, such as concentrations.</td></tr>
        <tr><td><b>∞</b></td><td>Repeat the grid without end. Only with a torus boundary.</td></tr>
        <tr><td><b>⛶</b></td><td>Hide the side panels.</td></tr>
      </tbody>
    </table>
    <p>A button that could do nothing in this model is not there. A gray one tells you why when you rest the pointer on it.</p>

    <H at="inspect">Look into a cell</H>
    <Pic id="inspect" alt="Shift and click on a cell opens a small window with its position and the values of its attributes. The values change while the simulation takes some steps.">
      <Key>Shift</Key> + click. The window follows the cell while the model runs.
    </Pic>
    <p>
      Open several to compare cells. <Key>Shift</Key> + <b>drag</b> shows one cell after the other without leaving windows behind. In <To topic="live">Live</To>,
      a button in that window shows <To topic="trace">how the rule came to its answer</To>.
    </p>

    <H at="settings">Settings</H>
    <ul>
      <li><Ui>Model Attributes</Ui>: turn them while it runs. Hold the mouse button on a number and drag left or right, or click it and type. This changes only the run, not the model; <Ui>Reset to Default</Ui> brings them back.</li>
      <li><Ui>Grid Dimensions</Ui> and <Ui>Boundary</Ui>: also only for the run. <Ui>Resize</Ui> starts it again.</li>
      <li><b>Show Code</b>: the model as readable code, with everything needed to write it again in another language.</li>
      <li><Ui>Recompile</Ui>: hardly ever needed, as changes arrive by themselves.</li>
    </ul>
    <p>
      While your rules have an error, the last ones without it go on, and a red message says so. Other changes to the model wait until the error is repaired. A model of
      cells that has no rule yet says that, too.
    </p>
    <H at="presets">Presets</H>
    <p>
      Found a good combination of settings? <b>+</b> keeps it under a name, inside the model. With <Ui>Include board state</Ui> it also
      keeps the cells and agents; such presets are marked with ◉.
    </p>
    <ul>
      <li>Click a preset to load it. Without a board, it takes effect in the middle of a run.</li>
      <li>The menu <b>…</b> renames, duplicates, exports or deletes it. Drag the dots to order the list.</li>
      <li>The two arrows beside <b>+</b> read a preset from a file or write one, for another copy of the same model.</li>
    </ul>
    <p>Lookup tables of the model belong to a preset too. Which view, brush and speed you use does not.</p>
  </>,
};

export const paint: Topic = {
  id: 'paint', title: 'Paint and edit',
  lead: 'Draw cells with the brush, copy a piece of the board, or start from a picture.',
  words: 'brush manual mapping shape rectangle circle ring line copy paste cut image picture import clipboard resize',
  body: () => <>
    <Pic id="paint" alt="Painting on the grid: a stroke with the rectangle brush, a filled circle, a ring, and a line between two clicks.">
      The four shapes: rectangle, circle, ring and line.
    </Pic>
    <H at="brush">The brush</H>
    <p>Choose on the right <b>what</b> to paint and with which shape, then drag over the grid. It works while the model runs, too.</p>
    <ul>
      <li><Ui>Manual</Ui>: tick the attributes to set, and give each a value. The others stay as they are. Every model has it.</li>
      <li>The other tabs are <To topic="mappings" at="brush">mappings of the model</To>, with controls their author has chosen.</li>
      <li><Key>Ctrl</Key> + drag changes the size, <Key>Ctrl</Key> + wheel goes to the next tab.</li>
      <li>For a line, click both ends. <Key>Esc</Key> or a right-click gives up the first.</li>
      <li>For a brush with a color: <Key>Shift</Key> + right-click opens the colors at the pointer.</li>
    </ul>
    <p>An attribute that <To topic="attributes" at="belongs">only some cells have</To> is painted only on those. For agents there is <To topic="agent-brush">a brush of its own</To>.</p>

    <H at="copy">Copy and paste</H>
    <p>
      <Key>Ctrl</Key> + <Key>C</Key> copies the cells under the brush, in the shape of the brush. <Key>Ctrl</Key> + <Key>V</Key> puts them where
      the pointer is, and <Key>Ctrl</Key> + <Key>X</Key> also resets what was there. To keep a pattern, save it
      as a <To topic="simulator" at="presets">preset</To> with its board.
    </p>

    <H at="image">Start from a picture</H>
    <p><Ui>Open Image</Ui>, drop a picture on the window, or paste one with <Key>Ctrl</Key> + <Key>V</Key>.</p>
    <Pic id="image-import" alt="The window Map Image to Cells: the picture on the left with a blue frame and a small orange square, the resulting cells on the right, and options such as Invert and Binarize below." />
    <ol>
      <li>Put the <b>blue frame</b> around the part you want.</li>
      <li>Make the <b>orange square</b> as large as one cell in the picture. It also lines up the grid.</li>
      <li>Choose which mapping turns colors into cells. Or tick <Ui>Use manual input mapping</Ui>, and every bright pixel gets the values of the manual brush.</li>
      <li>Let the grid take the size of the picture, or paste it into the middle.</li>
    </ol>
    <More title="A mapping with parameters of its own">
      <p>
        Then a table asks where each one comes from: red, green, blue, alpha or brightness of the pixel (0 to 255), or one value for
        all. With <Ui>Binarize</Ui>, a pixel is either 0 or 255; take the brightness for a yes or no. In 3D, one pixel is one cell and none of this is asked.
      </p>
    </More>
    <p>For numbers in a file, see <To topic="data">Data from files</To>.</p>
  </>,
};

export const share: Topic = {
  id: 'share', title: 'Capture and share',
  lead: 'Pictures, videos and 3D models of a run, and a simulation that anyone can open.',
  words: 'screenshot record video gif webm png svg vector drawing inkscape mesh glb gltf blender 3d print model clipboard export standalone html publish embed quality resolution speed fps slow target playback',
  body: () => <>
    <H at="record">Pictures and videos</H>
    <p>
      The buttons are at the bottom right of the grid. The camera takes a picture. The red dot starts a recording, and the same button ends it. You then see the
      result before anything is saved, and the run waits for you. Rest the pointer on the camera for more: <Ui>Copy PNG</Ui> skips this step.
    </p>
    <Pic id="capture" alt="The capture settings open above the chip beside the record button: capture area, cursor and highlights, format, playback FPS, resolution, quality, and what to do if the encoder lags." />
    <table>
      <tbody>
        <tr><td><Ui>Capture area</Ui></td><td><b>Simulation</b>: always the whole world. <b>View</b>: exactly what you see, with your zoom.</td></tr>
        <tr><td><Ui>Cursor & highlights</Ui></td><td>Show brush and marks as well. For tutorials, together with “View”.</td></tr>
        <tr><td><b>Record format</b></td><td><b>WebM</b> for almost everything. <b>GIF</b> only for short clips: it has 256 colors and stays in memory until you stop.</td></tr>
        <tr><td><Ui>Playback FPS</Ui></td><td><b>Current</b>: as fast as the model ran here. <b>Target</b>: at the FPS set on the bar below the grid, also when your computer cannot keep up with it. A slow model then still gives a video at full speed. With FPS at ∞ there is no target. A GIF plays at 50 at most, a WebM at 120.</td></tr>
        <tr><td><b>Resolution</b></td><td><b>Native</b> gives one pixel per cell in the area “Simulation”.</td></tr>
        <tr><td><b>Quality</b></td><td><b>Standard</b>, or <b>Archival</b>: six times as large, but you can step through every single picture.</td></tr>
        <tr><td><b>If the encoder lags</b></td><td>When the video cannot keep up: leave out pictures, or slow the model down so that it is smooth.</td></tr>
      </tbody>
    </table>
    <p>
      A picture of a model with agents only has a see-through background; a video is put on black.
    </p>
    <H at="svg">A drawing that stays sharp</H>
    <p>
      In 2D, the camera also has <Ui>Save SVG…</Ui>. An SVG is made of shapes, not of pixels: it stays sharp at any size, on a poster too, and you can edit it
      in programs such as Inkscape. It shows the same area as a picture. Sprites and a backdrop map stay pictures inside it. Glow and fused blobs are
      left out, and the agents are plain circles. The window says so before you save.
    </p>
    <p>
      Boards with large areas of one color give small files. On a large, noisy board the SVG can be much larger than the PNG. You then get to choose.
    </p>
    <H at="mesh">A 3D model for Blender</H>
    <p>
      In 3D, rest the pointer on the disk in the transport bar and choose <Ui>Export mesh (.glb)…</Ui>. The file has what the 3D view shows at that moment, with
      its colors: cells, agents as spheres, and bonds. What the clip interval cuts away is left out. Blender opens it with File, Import, glTF 2.0.
    </p>
    <Pic id="mesh" alt="The Export mesh window: a picture of the cells, the choice between One mesh and Separate cells, the number of cells and the size of the file." />
    <ul>
      <li><Ui>One mesh</Ui>: all cells are one object, and only the outside is in the file. Small and fast.</li>
      <li><Ui>Separate cells</Ui>: each cell is an object that you can move, also the ones inside. For up to 20,000 cells.</li>
    </ul>
    <p>Up to 10,000 agents are objects of their own. Light, glow, sprites and gaps between cells are not in the file.</p>
    <Tip>A recording makes a good <To topic="modeler" at="info">thumbnail</To> for your model in the Library.</Tip>

    <H at="standalone">A simulation as one file</H>
    <p>
      <Ui>File</Ui>, <Ui>Export standalone simulation…</Ui> writes an <b>.html</b> file with the Simulator and your model in it. It opens in any browser, also
      without internet. You choose whether board, controls and presets go with it.
    </p>
    <p>The model stays inside: whoever opens the file can download it as a project, and GenesisCA can load the .html itself.</p>
    <H at="project">The model itself</H>
    <p>To let others change it, send the <To topic="files">project file</To>. To pass on a part of a rule, save a <To topic="macros" at="share">macro</To>.</p>
  </>,
};

export const data: Topic = {
  id: 'data', title: 'Data from files',
  lead: 'Tables, text patterns and real maps, in and out.',
  words: 'csv tsv import export spreadsheet excel ascii art gis asc geotiff tif geojson map georeference backdrop qgis elevation raster vector shapefile',
  body: () => <>
    <p>
      Everything is in the menus of the two leftmost buttons of the transport bar: rest the pointer on the disk to export, on the folder to import. Or
      drop a file anywhere on the window.
    </p>
    <table>
      <tbody>
        <tr><td><b>.csv</b>, <b>.tsv</b></td><td><To topic="data" at="csv">A table</To>: cells, or one agent per line.</td></tr>
        <tr><td>Text</td><td><To topic="data" at="text">A pattern</To> with one character per cell.</td></tr>
        <tr><td><b>.asc</b>, <b>.tif</b></td><td><To topic="data" at="maps">A map</To> of numbers: height, land use, population.</td></tr>
        <tr><td><b>.geojson</b></td><td>Rivers, roads, areas and places.</td></tr>
        <tr><td>A picture</td><td><To topic="paint" at="image">Colors into cells.</To></td></tr>
        <tr><td><b>.gcastate</b></td><td><To topic="files" at="state">A whole run</To> as it was.</td></tr>
      </tbody>
    </table>

    <H at="csv">Tables</H>
    <Pic id="csv" alt="The Import CSV window with the table of a small board, the chosen cell attribute, the size options, and a summary of what will be imported." />
    <ul>
      <li><b>Grid</b>: a line of the file is a row, a field is a cell, and all go into one attribute. Let the grid take the size of the table, or keep it if they agree.</li>
      <li>
        <b>Agents</b>: one line per agent. Choose for each column what it is: position, velocity, radius, an attribute. Columns with
        a fitting name are recognized. The new agents replace the old ones or join them.
      </li>
    </ul>
    <p>
      Tags may be given by name or number, and yes/no as 1/0, true/false or yes/no. What cannot be read becomes the default value, and the window tells you how
      many that were <b>before</b> you import. An exported table has just the form the import expects.
    </p>
    <H at="text">Patterns written as text</H>
    <p>
      Many patterns are published as text, for example with <code>.</code> and <code>O</code>. Choose <Ui>no delimiter</Ui>, and every character is one cell. A list shows each
      character that occurs, and you say what it stands for. A space counts, too. Short lines are filled up with the default.
    </p>

    <H at="maps">Real maps</H>
    <p>
      Switch on <Ui>Geographic tools (GIS)</Ui> in Properties, Setup. Importing a map does it for you.
    </p>
    <Pic id="map" alt="The model Wildfire - Sierra Nevada: a burning area on a real map of land cover beside a lake.">
      <Model>Wildfire - Sierra Nevada</Model> from the Library, made from public satellite data.
    </Pic>
    <ol>
      <li><b>Get the layers.</b> Height, land cover, population and roads are public: Copernicus, ESA WorldCover, WorldPop, LANDFIRE, OpenStreetMap.</li>
      <li><b>Same projection.</b> GenesisCA never changes projections. If your layers differ, bring them into one with a program such as QGIS first.</li>
      <li><b>Import them</b>, each into its own attribute. For classes such as “forest” use a tag, and say which number is which tag.</li>
      <li><b>Run.</b> The imported board is what Reset returns to.</li>
      <li><b>Export</b> the result as .asc or CSV. It lies in the right place when you open it in your map program.</li>
    </ol>
    <table>
      <thead><tr><th>Format</th><th>Good to know</th></tr></thead>
      <tbody>
        <tr><td><b>GeoTIFF</b> (.tif)</td><td>Several layers in one file. Drag a frame around the part you need: up to 8192 cells on a side, 16 million in all.</td></tr>
        <tr><td><b>ESRI ASCII</b> (.asc)</td><td>One layer per file; <b>+ Add layer…</b> takes more in one go. All need the same number of rows and columns.</td></tr>
        <tr><td><b>GeoJSON</b></td><td>Draws areas, lines and points into an attribute and leaves all other cells alone, or makes an agent of every point. Give lines a width in cells.</td></tr>
      </tbody>
    </table>
    <p>
      To fit another size, <b>Nearest</b> takes the closest value and <b>Average</b> the mean. For classes only Nearest makes sense, so only
      that is offered. Places without data become the default value. Shapefiles are not read; save them as GeoJSON first.
    </p>
    <H at="georef">Where on Earth</H>
    <p>
      The import remembers the position and the size of a cell. You find them in Properties, and can type them in. With them, the readout shows the
      coordinates of the cell under the pointer, and exports are placed correctly. The rule does not use them.
    </p>
    <H at="backdrop">A map behind the cells</H>
    <p>
      Set a picture of the same area as <Ui>Backdrop map</Ui> in the Info panel (up to 4 MB). It shows wherever cells are <To topic="mappings" at="alpha">see-through</To>. Switch
      it off or make it paler in the settings of the Simulator. It is there for 2D only.
    </p>
  </>,
};

export const live: Topic = {
  id: 'live', title: 'Live',
  lead: 'Rule and simulation side by side: change the rule and see at once what it does.',
  words: 'split edit while running hot reload auto on demand apply synced stale pending rebuild layout dock swap',
  body: () => <>
    <Pic id="live-edit" alt="In Live, the graph is on the left and the running simulation on the right. A number in the graph is changed, and the pattern in the simulation changes without a restart.">
      A number of the rule is changed in the middle of the run.
    </Pic>
    <p>Going to Live and back never restarts anything. The run goes on, wherever you are.</p>

    <H at="chip">Is the simulation up to date?</H>
    <p>While you are still wiring, a rule is often unfinished. The simulation then keeps the last rule that worked. The first sign at the top of the picture tells you:</p>
    <table>
      <tbody>
        <tr><td><Ui>Synced</Ui></td><td>It runs what you see.</td></tr>
        <tr><td><Ui>Stale</Ui></td><td>The graph has an error, so the previous rule goes on. The node with the error has a <b>!</b>.</td></tr>
        <tr><td><Ui>Pending</Ui></td><td>There are changes waiting for you to send them (see below).</td></tr>
        <tr><td><Ui>Rebuild needed</Ui></td><td>A change needs a new start: a new attribute, for example, or the first rule that makes bonds. The question names the reason, and what comes back: the saved board or a fresh start. <Ui>Apply</Ui> starts again, <Ui>Later</Ui> plays on.</td></tr>
      </tbody>
    </table>
    <p>
      Beside it, choose <Ui>Auto</Ui> to send every change at once, or <Ui>On demand</Ui> to collect them until you press <Key>Ctrl</Key> + <Key>Enter</Key>. That
      helps when a change takes several steps.
    </p>

    <H at="keys">Which side gets the keys?</H>
    <p>The one you <b>point at</b>. It has a thin bright frame. <Key>Space</Key> adds a node on the left, and makes a step on the right.</p>
    <ul>
      <li><Key>Enter</Key> plays and pauses from everywhere.</li>
      <li>Undo, redo and duplicate always mean the graph.</li>
      <li><Key>Esc</Key> never resets here. Use the button <b>■</b>.</li>
    </ul>

    <H at="layout">Arrange it</H>
    <p>
      Drag the bar between the two sides; a double-click makes them equal. The menu <Ui>Layout</Ui> puts the simulation below or beside the
      graph, swaps them, or folds the simulation away. Panels open with the small tabs at the edges.
    </p>
    <More title="Two small things">
      <ul>
        <li>Live starts with at most 30 pictures per second, to leave power for the graph. Change it if you like; it is remembered.</li>
        <li><To topic="overseer">Experiments</To> do not run in Live, as every change to the graph would end them.</li>
      </ul>
    </More>
  </>,
};

export const trace: Topic = {
  id: 'trace', title: 'Trace a rule',
  lead: 'Why did this cell do that? Watch one cell or agent run through your graph, step by step.',
  words: 'debug debugger breakpoint step node values inspect why wrong bug path rule trace approximate',
  body: () => <>
    <Pic id="trace" alt="In Live: Shift and click opens a cell, the button Trace is pressed, and the nodes this cell ran light up in the graph. The pointer rests on Count Matching, which shows the number it counted. Then the simulation goes on one generation at a time, and the lights follow." />
    <ol>
      <li>In <To topic="live">Live</To>, <Key>Shift</Key> + click a cell, or an agent.</li>
      <li>In the window that opens, press the button with the <b>steps</b>. The cell gets a pink frame.</li>
      <li>Every node it ran now shines, and so do the wires it used. <b>Rest the pointer on one</b> to see its values.</li>
    </ol>
    <p>One cell and one agent can be traced at the same time. To stop, press the <b>✕</b> at the top of the simulation.</p>

    <H at="panel">The panel below</H>
    <table>
      <tbody>
        <tr><td><Ui>Values</Ui></td><td>Each attribute now and next, with changes marked, and everything else the rule did.</td></tr>
        <tr><td><Ui>Steps</Ui></td><td>The nodes in the order they ran. Click one to go there. A state machine shows which arrows it asked, and what they said.</td></tr>
        <tr><td><Ui>Breakpoints</Ui></td><td>The list of your marks.</td></tr>
      </tbody>
    </table>
    <ul>
      <li><Key>]</Key> goes one node forward, <Key>[</Key> one back. After the last node, <Key>]</Key> goes on with the next generation.</li>
      <li>The row of chips has the last generations. Click one to study it while the simulation runs on.</li>
    </ul>

    <H at="breakpoints">Stop at a node</H>
    <p>
      Right-click a node and choose <Ui>Breakpoint</Ui>. As soon as the traced cell gets there, the simulation pauses, <b>before</b> anything is
      changed. So you still see the board that the rule sees. Breakpoints are forgotten when you load another model or close the app.
    </p>

    <H at="approximate">“Approximate”</H>
    <p>The trace runs the rule of this one cell a second time. The way it takes is right, but some values can differ from the real run. The panel then says why:</p>
    <ul>
      <li><b>Random numbers</b>: the trace draws its own, always the same ones for this cell and generation.</li>
      <li><b>Asynchronous</b>: neighbors may have changed before it was really this cell’s turn.</li>
      <li><b>WebGPU</b> calculates with fewer digits.</li>
      <li><b>Shared sums</b>, such as an indicator: you see what this cell added, not the total.</li>
    </ul>
  </>,
};

export const threeD: Topic = {
  id: 'three-d', title: '3D',
  lead: 'The same rules in a block of cells. Choose “3D volume” in Properties, and everything has a depth.',
  words: 'volume voxel depth layer camera orbit clip slice light shadow brush plane volumetric gizmo numpad',
  body: () => <>
    <Pic id="three-d" alt="A block of cells in the model Life3D. The camera turns around it, then the clip interval cuts away the front so that the inside can be seen.">
      Turn it, and cut it open with <Ui>Clip interval (see inside)</Ui>.
    </Pic>
    <H at="camera">Move the camera</H>
    <table>
      <tbody>
        <tr><td>Turn</td><td>Drag with the middle button, or <Key>Alt</Key> + drag. Or drag the cross in the corner.</td></tr>
        <tr><td>Move</td><td>Drag with the right button.</td></tr>
        <tr><td>Zoom</td><td>Mouse wheel.</td></tr>
        <tr><td>Look along an axis</td><td>Click a ball of the cross: <b>C</b> column, <b>R</b> row, <b>D</b> depth. Click again for the other side. Along D it looks exactly like a 2D model.</td></tr>
        <tr><td>Start again</td><td>Double right-click.</td></tr>
      </tbody>
    </table>
    <p>The number keys work as in Blender: <To topic="shortcuts">see the list</To>.</p>

    <H at="view">See more</H>
    <p>The panel <Ui>3D View</Ui> at the top right has:</p>
    <ul>
      <li><Ui>Clip interval (see inside)</Ui>: cut the block open from two sides, along an axis or toward you.</li>
      <li><Ui>Auto-orbit</Ui> and <Ui>Auto-zoom</Ui>: a camera that moves by itself, for <To topic="share" at="record">recordings</To>.</li>
      <li><Ui>Lighting</Ui>: drag the dot on the ball to move the light. <Ui>Shadows</Ui> and <Ui>Occlusion</Ui> make shapes easier to read, but cost speed on large grids.</li>
      <li><Ui>Cell gaps</Ui>, <Ui>Alpha blend</Ui>, <Ui>Background</Ui>, and lines that show the axes, grid and bounds.</li>
    </ul>
    <Tip>
      Do not draw what is not interesting. A cell with <To topic="mappings" at="alpha">alpha</To> 0 is not there at all. Without that, all you see is a solid block.
    </Tip>

    <H at="paint">Paint in 3D</H>
    <Pic id="three-d-paint" alt="Brush plane is switched on: a see-through plane with a grid crosses the block. The brush paints a circle of cells on the plane.">
      The brush works on a plane that you place in the block.
    </Pic>
    <p>
      Tick <Ui>Brush plane</Ui>, choose its axis and position, and paint on it <To topic="paint">as in 2D</To>. With <Ui>Volumetric Brush</Ui>, a circle becomes a ball and a
      rectangle a box. Copy and paste work here, too.
    </p>

    <H at="neighborhoods">Neighborhoods</H>
    <p>
      Choose a shape, such as box, diamond or ball, and a radius. Or draw it layer by layer: step through the layers and click cells, with mirrors if you like.
    </p>
    <More title="What is different from 2D">
      <ul>
        <li><To topic="variegated">Variegated Cells</To> are for 2D only. So are gridlines, the endless grid and the backdrop map.</li>
        <li>Indicators can also be drawn <To topic="indicators" at="charts">over the layers</To>.</li>
        <li>Nodes that take a position have one more input for the layer.</li>
      </ul>
    </More>
    <p>To begin, open <Model>Life3D</Model> or <Model>Accretor</Model>.</p>
  </>,
};
