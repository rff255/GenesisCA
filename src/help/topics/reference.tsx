import { Fragment } from 'react';
import { GROUPS } from '../../components/KeyboardShortcutsOverlay';
import { defaultCenterBasedConfig } from '../../model/centerBased';
import { EMPTY_MODEL } from '../../model/defaultModel';
import { describeGenerationPipeline, describePipelineGroups, TEMPO_LABEL, type PipelineGroupId } from '../../model/generationPipeline';
import type { CAModel, GraphNode } from '../../model/types';
import { AGENT_NODE_MATRIX, CAPACITY_LIMITS, WEBGPU_GRID_REJECTS } from '../capabilityMatrix.gen';
import { Graph } from '../Graph';
import { attribute, example } from '../examples';
import { H, Key, Model, More, Node, Pic, Said, Tip, To, Ui, type Topic } from '../kit';

// --- experiments -------------------------------------------------------------------------------

export const repeat = example({
  kind: 'overseer', height: 260,
  model: {
    overseerConfig: { enabled: true },
    attributes: [attribute({ id: 'alive', name: 'Alive', type: 'bool', defaultValue: 'false' })],
    indicators: [{ id: 'cells', name: 'Living cells', kind: 'linked', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', watched: true,
      linkedAttributeId: 'alive', linkedAggregation: 'total' }],
  },
  nodes: {
    start: [0, 0, 'experiment'],
    loop: [180, 0, 'loop', { mode: 'count', _port_count: '20' }],
    reset: [400, 40, 'ovResetBoard'],
    run: [620, 40, 'ovRunGenerations', { _port_count: '500' }],
    keep: [840, 40, 'ovCollectSample', { series: 'living' }],
    read: [600, 140, 'ovReadIndicator', { indicatorId: 'cells' }],
    log: [430, -130, 'ovLog', { text: 'On average: {value}' }],
    mean: [180, -130, 'ovSeriesStat', { series: 'living', op: 'mean' }],
  },
  wires: 'start.do > loop.do, loop.body > reset.do, reset.next > run.do, run.next > keep.do, read.value > keep.value, loop.next > log.do, mean.result > log.value',
});

export const overseer: Topic = {
  id: 'overseer', title: 'Experiments: the Overseer',
  lead: 'Run a model many times by itself, with other seeds or settings, and get averages, charts and tables.',
  words: 'replicate repeat sweep parameter statistics mean standard deviation confidence interval series journal csv json histogram seed abort batch screenshot recording',
  body: () => <>
    <p>
      One run is one story. To know what a rule <b>usually</b> does, run it 20 times and take the average. The Overseer does that for you: a third graph that says what to do <b>with</b> the
      simulation.
    </p>
    <ol>
      <li>Switch on <Ui>Overseer</Ui> in Properties, Setup, Extensions. Beside the other graphs there is now a tab <Ui>Overseer</Ui>.</li>
      <li>Build the experiment, beginning at the node <Node type="experiment" />.</li>
      <li>In the Simulator, open the tab <Ui>Overseer Experiments</Ui> on the right and press <Ui>Run Experiment</Ui>.</li>
    </ol>
    <Graph of={repeat} alt="Experiment leads to a Loop with 20 rounds: Reset Board, Run 500 generations, Collect Sample with the indicator Living cells. When the loop is done, Log Message writes the mean of the series.">
      20 times: start again, run 500 generations, note how many cells live. At the end, write down the average.
    </Graph>
    <Pic id="overseer" alt="The tab Overseer Experiments: a status line, a journal with a line for each run, a table of the series with mean and deviation, and a histogram." />

    <H at="nodes">What it can do</H>
    <table>
      <tbody>
        <tr><td>Run</td><td><Node type="ovResetBoard" /> <Node type="ovRunGenerations" /> <Node type="ovRunUntilStop" /></td></tr>
        <tr><td>Change</td><td><Node type="ovSetModelAttribute" /> <Node type="ovLoadPreset" /> <Node type="ovRandomizeTable" /> <Node type="ovSetSeed" /></td></tr>
        <tr><td>Measure</td><td><Node type="ovReadIndicator" /> <Node type="ovCollectSample" /> <Node type="ovCollectSpatial" /> <Node type="ovSeriesStat" /></td></tr>
        <tr><td>Keep</td><td><Node type="ovLog" /> <Node type="ovScreenshot" /> <Node type="ovStartRecording" /> <Node type="ovStopRecording" /></td></tr>
      </tbody>
    </table>
    <p>
      To try several values, wire <Node type="ovSweepValues" /> into <Node type="forEachInArray" /> and set the attribute with its element. This changes the running simulation, never the model.
    </p>
    <p>The nodes for decisions and loops are <To topic="rules" at="decide">the same</To> as in other graphs.</p>

    <H at="results">Results</H>
    <p>
      The journal has your messages, and each series has its statistics and a histogram. <Node type="ovCollectSpatial" /> collects whole curves, such as a chromatogram, and draws their mean with
      the deviation. Export everything as CSV or JSON. Results are <b>not</b> saved in the model.
    </p>
    <p>
      While an experiment runs, you cannot play the simulation by hand, and Live is not available. <Ui>Abort</Ui> ends it. If the rules have an error, no experiment can start, and the
      panel says why.
    </p>

    <H at="seeds">Same numbers next time?</H>
    <p>
      In the card <Ui>Overseer</Ui> in Properties you choose what happens to the random numbers at each reset. With “sequential”, each run gets another seed, but the whole experiment gives the same result
      whenever you repeat it. That holds for WebAssembly, see <To topic="engines" at="seeds">Same seed, same run</To>.
    </p>
    <p>Examples: <Model>GoL Replicate Statistics</Model>, <Model>Chromatography</Model>, <Model>Graph Metrics - Growth Sweep</Model>.</p>
  </>,
};

// --- engines -----------------------------------------------------------------------------------

const refNode = (id: string, nodeType: string): GraphNode => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config: {} } });
const refMapping = (id: string) => ({ id, name: 'ref', description: '', isAttributeToColor: true, linked: true, redDescription: '', greenDescription: '', blueDescription: '' });
/** Everything switched on, so that the list has every phase there is. */
const EVERYTHING: CAModel = {
  ...EMPTY_MODEL,
  properties: { ...EMPTY_MODEL.properties, updateMode: 'synchronous' },
  topologyMode: { gridCells: true, agents: true },
  graphNodes: ['step', 'initEvent', 'gridInit'].map(t => refNode(t, t)),
  agentGraphNodes: ['behaviourStep', 'agentInit', 'divisionEvent', 'formBond', 'killAgent', 'divideAgent'].map(t => refNode(t, t)),
  centerBased: { ...defaultCenterBasedConfig(), enabled: true, maxBonds: 8, autoBond: true, growthRate: 0.02, agentUpdateMode: 'sync', choices: { collision: 'soft', charge: true, springs: true } },
  sprites: [{ id: 'sp', name: 'ref', dataUrl: '', mimeType: 'image/png' }],
  indicators: [{ id: 'ind', name: 'ref', kind: 'linked', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation', watched: false }],
  mappings: [refMapping('om')],
  agentMappings: [refMapping('aom')],
};

function pipeline() {
  const groups = describePipelineGroups(EVERYTHING);
  let last: PipelineGroupId | undefined;
  return (
    <ol>
      {describeGenerationPipeline(EVERYTHING).map(p => {
        const head = p.group && p.group !== last ? groups[p.group].title : null;
        last = p.group;
        return <li key={p.id}><Said>{head && <i>{head}: </i>}{p.owner === 'graph' ? <><b>{p.title}</b> (your graph)</> : p.title}, {TEMPO_LABEL[p.tempo]}</Said></li>;
      })}
    </ol>
  );
}

const MARK = { yes: '✓', exempt: '–', no: '✗' } as const;

export const engines: Topic = {
  id: 'engines', title: 'Engines and speed',
  lead: 'What calculates your model, how to make it faster, and when a run can be repeated exactly.',
  words: 'webassembly wasm webgpu javascript debug auto exact statistical reproducibility seed performance slow fast compile target compatibility diagnostics pipeline gpu graphics card skip isolated empty cells sparse layout only for the eye',
  body: () => <>
    <p>
      Your graphs are translated into a program. There are three kinds, in Properties, Execution, <Ui>Engine</Ui>. You can leave it at <Ui>Auto</Ui>.
    </p>
    <table>
      <tbody>
        <tr><td><Ui>Auto</Ui></td><td>The fastest that can run this model. The panel says which one that is, and why.</td></tr>
        <tr><td><Ui>WASM</Ui></td><td>WebAssembly, on the processor. Runs every model, always with the same result.</td></tr>
        <tr><td><Ui>WebGPU</Ui></td><td>On the graphics card. Very fast for large grids and many agents. Not for every model, and not in every browser.</td></tr>
        <tr><td><Ui>Debug JS</Ui></td><td>Under Advanced. Slow, but the one the others are checked against.</td></tr>
      </tbody>
    </table>
    <p>
      The chip with the gear, at the lower right of the simulation, shows what is running. If it is <b>orange</b>, it is not the one you asked for; rest the pointer on it to see why.
      The model still runs correctly.
    </p>
    <p>
      On a computer without a graphics card that can be used, <Ui>Auto</Ui> takes another engine by itself, and a model that is set to <Ui>WebGPU</Ui> runs on WebAssembly. The same happens
      if the grid is too large for the card. The setting in the model stays as it is, for computers that can.
    </p>
    <p>
      On the graphics card an agent can list up to 2,048 others at a time. If one finds more, the agents go on in JavaScript from the same generation, so none is left out. <Ui>Reset</Ui> tries the card
      again. If it happens often, choose <Ui>WebAssembly</Ui>, which has no such limit and is faster than JavaScript.
    </p>

    <H at="gpu">Why not on the graphics card?</H>
    <p>
      A graphics card does everything <b>at the same time</b>. So it cannot run rules where one cell waits for another: <To topic="async">asynchronous update</To>, writing to neighbors, or
      agents overwriting each other. For your model, open Properties, <Ui>Diagnostics</Ui>, <Ui>Compatibility</Ui>. Each reason has a letter:
    </p>
    <table>
      <tbody>
        <tr><td><b>S</b></td><td>The rule needs an order. It cannot run there.</td></tr>
        <tr><td><b>C</b></td><td>A limit is reached. The number is shown.</td></tr>
        <tr><td><b>R</b></td><td>It runs, but the numbers cannot be repeated exactly.</td></tr>
        <tr><td><b>F</b></td><td>It runs, but not in the fastest way.</td></tr>
      </tbody>
    </table>

    <H at="fast">Make it faster</H>
    <ul>
      <li>Raise <b>G/F</b> (generations per frame) in the Simulator: less drawing, more calculating.</li>
      <li>Large grid and synchronous? Try <b>WebGPU</b>.</li>
      <li>Most of the grid is empty? See below.</li>
      <li>Agents: what costs time is how many <b>neighbors</b> each one looks at. Keep radii small, and make the world larger if there are more of them. The row <To topic="agent-motion" at="sense">Neighbor search</To> warns you when a radius is slow.</li>
      <li>Agents with bonds or that divide are often faster on <b>WebAssembly</b>, as their changes are always made on the processor.</li>
      <li>Close inspectors, and do not record. Both need the agents on the screen at every frame.</li>
    </ul>
    <p>Click the chip to see which shortcuts are in use right now, and what keeps the others from being used. A shortcut never changes the result.</p>

    <H at="skip">Skip empty regions</H>
    <p>
      In a crystal that grows in a large empty space, most cells have nothing to do. <Ui>Skip Isolated Empty Cells</Ui> in Properties, Execution leaves out cells that are empty and have only empty cells
      around them.
    </p>
    <ol>
      <li><Ui>Empty attribute</Ui> and <Ui>Empty value</Ui>: what empty means.</li>
      <li><Ui>Processing range</Ui>: how far around something the rule still has to run. At least as far as your rule looks.</li>
    </ol>
    <Tip care>Only right if an empty cell with empty neighbors always <b>stays</b> empty. A rule where life can begin out of nothing would be changed by it. It works on WebAssembly and Debug JS, not on WebGPU.</Tip>

    <H at="seeds">Same seed, same run?</H>
    <p>
      Every model uses random numbers from one place. If an <To topic="overseer">experiment</To> sets the seed and then resets, the run is the same each time. Without that, every start is different, also
      after pressing Reset again.
    </p>
    <p>In Properties, Execution, <Ui>Contract</Ui> you say what you need, and Auto obeys:</p>
    <table>
      <tbody>
        <tr><td><Ui>Exact</Ui></td><td>The same seed gives the same run. Agents then stay on the processor.</td></tr>
        <tr><td><Ui>Statistical</Ui></td><td>Runs may differ in detail; only averages count. The graphics card may be used for agents, too.</td></tr>
      </tbody>
    </table>
    <More title="How exact is exact?">
      <ul>
        <li>WebAssembly and Debug JS give the same numbers, bit for bit, on every computer.</li>
        <li>WebGPU calculates with fewer digits. A grid with a fixed seed repeats on the same device, but do not compare its numbers with those of another device or engine.</li>
        <li>Agents on the graphics card get other random numbers with each seed, too. But the card works on many of them at once and in no fixed order, so the same seed can still give a slightly different run.</li>
      </ul>
    </More>

    <H at="pipeline">What happens in one generation?</H>
    <p>
      The tab <To topic="modeler" at="pipeline">Pipeline</To> over the graph shows it for your model, in order: which steps are your rules, and which the program does itself.
    </p>
    <More title="All steps there are">{pipeline()}</More>

    <More title="Is the layout part of your rule, or only how it looks?">
      <p>
        Agents need forces to find their places. In a network, that is often <Ui>only for the eye</Ui>: the result would be the same with any other arrangement. The app finds out by following the wires: if a
        place, distance or speed has an influence on an attribute, an indicator or who is joined to whom, the layout is part of the rule.
      </p>
      <p>
        Properties, Diagnostics, Compatibility says which it is, and what makes it so. In the Pipeline, the frame <Ui>Movement</Ui> has a mark when it is only for the eye. Where agents do nothing but
        move, as in a flock, neither says anything: there the movement is the result.
      </p>
    </More>

    <H at="matrix">Tables</H>
    <More title="Agent nodes: which engine, and what hides them">
      <p>✓ runs there. ✗ does not: the agents are then calculated on the processor. – runs anyway, as it is turned into other nodes or always works on the processor.</p>
      <p>All of them are in the Palette, unless a setting that you made <To topic="agents" at="capabilities">by hand</To> would leave a node without effect. The last column says which.</p>
      <table>
        <thead><tr><th>Node</th><th>WASM</th><th>WebGPU</th><th>Hidden by</th></tr></thead>
        <tbody>
          {[...AGENT_NODE_MATRIX].sort((a, b) => a.label.localeCompare(b.label)).map(r => (
            <tr key={r.type}><td><Node type={r.type} agents /></td><td>{MARK[r.wasmStatus]}</td><td>{MARK[r.webgpuStatus]}</td><td><Said>{r.hiddenBy}</Said></td></tr>
          ))}
        </tbody>
      </table>
    </More>
    <More title="Cells: what cannot run on WebGPU">
      <table>
        <tbody>{WEBGPU_GRID_REJECTS.map((r, i) => <tr key={i}><td><Node type={r.type} /></td><td><Said>{r.condition}</Said></td><td><Said>{r.reason}</Said></td></tr>)}</tbody>
      </table>
    </More>
    <More title="Limits">
      <table>
        <tbody>{CAPACITY_LIMITS.map(l => <tr key={l.key}><td><Said>{l.label}</Said></td><td>{l.value.toLocaleString('en-US')}</td><td><Said>{l.note}</Said></td></tr>)}</tbody>
      </table>
    </More>
  </>,
};

// --- shortcuts ---------------------------------------------------------------------------------

export const shortcuts: Topic = {
  id: 'shortcuts', title: 'Keyboard and mouse',
  lead: 'All shortcuts. The key ? shows them anywhere in the app.',
  words: 'keys keyboard mouse shortcut hotkey cheat sheet',
  body: () => <>
    {GROUPS.map((g, i) => (
      <Fragment key={g.title}>
        <H at={`g${i}`}>{g.title}</H>
        <table>
          <tbody>{g.rows.map(([keys, does]) => <tr key={keys + does}><td><Key>{keys}</Key></td><td><Said>{does}</Said></td></tr>)}</tbody>
        </table>
      </Fragment>
    ))}
  </>,
};

// --- files -------------------------------------------------------------------------------------

export const files: Topic = {
  id: 'files', title: 'Files',
  lead: 'What the app saves, and what is in it.',
  words: 'gcaproj gcastate gcamacro gcapreset csv json save load export import board state autosave format project version',
  body: () => <>
    <table>
      <thead><tr><th>File</th><th>What it is</th></tr></thead>
      <tbody>
        <tr><td><code>.gcaproj</code></td><td>A whole model. With <b>File → Save</b>.</td></tr>
        <tr><td><code>.gcastate</code></td><td>One moment of a simulation: all cells and agents, the generation, the indicators.</td></tr>
        <tr><td><code>.gcapreset</code></td><td><To topic="simulator" at="presets">Presets</To>.</td></tr>
        <tr><td><code>.gcamacro</code></td><td>A <To topic="macros" at="share">macro</To> with what it needs.</td></tr>
        <tr><td><code>.csv .asc .tif .geojson</code></td><td><To topic="data">Your own data and maps</To>.</td></tr>
        <tr><td><code>.html</code></td><td>A <To topic="share" at="standalone">simulation of its own</To> to send to others.</td></tr>
      </tbody>
    </table>
    <p>Drop any of them on the window to open it.</p>

    <H at="save">Saving a model</H>
    <Pic id="save-dialog" alt="The Save dialog with name and authors, and below them check boxes for what goes into the file." side />
    <p>Everything stays on your computer; nothing is uploaded. The dialog asks what should be in the file:</p>
    <ul>
      <li><b>Simulator controls</b>: speed, brush, the chosen view, values of model attributes.</li>
      <li><b>Board state</b>: the cells and agents as they are now. It begins at generation 0 when it is opened again.</li>
      <li><b>Presets</b>.</li>
    </ul>
    <p>
      If the board belongs to the model, such as a map or a drawing, tick <b>Use as initial state</b>. Then <b>Reset</b> comes back to it.
    </p>

    <H at="state">Saving a moment</H>
    <p>
      In the Simulator, the disk and the folder in the bar at the bottom save and load the state. Loaded into the same model, the simulation goes on from there.
    </p>
    <More title="A board that does not fit">
      <ul>
        <li>
          Change the size or the boundary of the model, and the board saved in it is put aside, with a message. It comes back when you go back to its size and boundary, as long as the
          model stays open and you save no other board.
        </li>
        <li>A board of agents also loads if the model has another <Ui>Max bonds / agent</Ui> or <Ui>Max agents</Ui>. If there is too little room, a message says which number to raise. If the model has no bonds, those of the board are left out.</li>
      </ul>
    </More>
    <More title="Inside a .gcaproj">
      <p>
        Text (JSON), so it works well with version control. It contains the parts of the model under their names: <code>properties</code>, <code>attributes</code>, <code>neighborhoods</code>, <code>mappings</code>, <code>graphNodes</code>, <code>graphEdges</code>, <code>macroDefs</code>, …, and <code>simulationState</code> if
        the board was saved. Older files are brought up to date when they are opened.
      </p>
    </More>
  </>,
};
