#!/usr/bin/env node
/**
 * Generates public/models/Chromatography - Automatic Run.gcaproj: the shipped Chromatography
 * with an experiment that runs itself, the sample for a state machine of the WHOLE MODEL.
 *
 * The Model Attribute "Phase" has the diagram:
 *   Settling     only the solvent flows; the two solutes are held at the top
 *   Separating   the solutes go; the run waits until all of S1 has left the column
 *   Washing      a stronger solvent loosens the bonds, until all of S2 has left
 *   Finished     a Stop Event stops the run
 * It reads how many cells hold S1 and S2 (one value of an indicator), sets "Solvent
 * Strength", and writes down the generation in which each solute was out.
 *
 * WHAT IS CHANGED IN THE RULE OF THE CELLS, all else is the shipped rule as it is:
 *   - a solute at the detector leaves the column and solvent takes its place (shipped: the run stops);
 *   - a solute does not move while the phase is Settling;
 *   - a break factor pb becomes pb + (1 - pb) * Solvent Strength. At 0 it is the paper's.
 * The column is half as long. The Overseer and the presets of the paper's studies stay with the shipped model.
 *
 * The shipped file is only read. Re-run: node scripts/gen-chromatography-run.mjs
 * (The thumbnail in the present file is kept.)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagramOf, tidy } from './diagramLib.mjs';

const MODELS = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models');
const OUT = resolve(MODELS, 'Chromatography - Automatic Run.gcaproj');
const model = JSON.parse(readFileSync(resolve(MODELS, 'Chromatography.gcaproj'), 'utf8'));

// ---------------------------------------------------------------------------
// The phases
// ---------------------------------------------------------------------------
const set = (g, from, attributeId, value) => (Array.isArray(value)
  ? g.then(from, 'setAttribute', { attributeId }, { value })
  : g.then(from, 'setAttribute', { attributeId, _port_value: String(value) }));
const generation = g => g.get('getGeneration', 'value');
const left = category => ({ kind: 'indicator', indicatorId: 'cellCount', category });

const phase = diagramOf('phase', 'Phase', {
  states: {
    Settling: { at: [40, 40] },
    Separating: { at: [340, 40], enter: (g, from) => set(g, from, 'solventStrength', 0) },
    Washing: { at: [340, 220], enter: (g, from) => set(g, from, 'solventStrength', g.get('getModelAttribute', 'value', { attributeId: 'washStrength', isColorAttr: false })) },
    Finished: { at: [40, 220], enter: (g, from) => g.then(from, 'stopEvent', { message: 'Both solutes have left the column. "S1 Out" and "S2 Out" in the Settings say when. Reset to run the experiment again.' }) },
  },
  arrows: [
    { from: 'Settling', to: 'Separating', when: { formula: 'generation >= settling', inputs: { generation: { kind: 'generation' }, settling: { kind: 'modelAttribute', attributeId: 'settlingTime' } } } },
    { from: 'Separating', to: 'Washing', when: { formula: 's1 = 0', inputs: { s1: left('S1') } }, do: (g, from) => set(g, from, 's1Out', generation(g)) },
    { from: 'Washing', to: 'Finished', when: { formula: 's2 = 0', inputs: { s2: left('S2') } }, do: (g, from) => set(g, from, 's2Out', generation(g)) },
  ],
});

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------
const p = model.properties;
Object.assign(p, {
  createdDate: '2026-12-27',
  gridHeight: 100, // half of the paper's column, so that an experiment takes about 1,500 generations
  name: 'Chromatography - Automatic Run',
  description: 'The chromatography column of Kier, Cheng & Karnes (2000) with an experiment that runs itself. A state machine of the whole model leads through four phases: the solvent settles while the solutes are held at the top; the solutes flow down and separate; when all of S1 (green) is out, a stronger solvent washes out S2 (red); then the run stops by itself. "S1 Out" and "S2 Out" show in which generation each solute had left. Open "Phase" in the Attributes to see the diagram, and change Settling Time, Gravity or Washing Strength to see what they do.',
  ruleDescription: 'THE COLUMN: the rule of the sample Chromatography, with three changes. A solute at the detector (bottom row) leaves the column. While the phase is Settling, solutes do not move. The probability to break free is raised by Solvent Strength, from the paper\'s value at 0 to certain at 1. THE PHASES: a diagram on the Model Attribute Phase, run once per generation by a Grid Periodic Event.',
  tags: ['chemistry', 'chromatography', 'state machines', 'experiment', 'separation', 'lookup table', 'kier'],
});
delete p.thumbnail;
for (const key of ['simulationState', 'presets', 'overseerConfig', 'overseerGraphNodes', 'overseerGraphEdges']) delete model[key];

const slider = (id, name, type, defaultValue, min, max, description) => ({ id, name, type, description, isModelAttribute: true, defaultValue: String(defaultValue), hasBounds: true, min, max });
const written = (id, name, description) => ({ id, name, type: 'integer', description, isModelAttribute: true, defaultValue: '0' });
model.attributes.find(a => a.id === 'monitor').description = 'Marks the bottom row, where the column ends. A solute that arrives there has left the column. Shown by small purple arrows.';
// First in the list, so that they stand above the two large tables in the Settings.
model.attributes.unshift(
  { id: 'phase', name: 'Phase', type: 'tag', description: 'How far the experiment is. It has a state diagram: open it to see what happens in each phase.', isModelAttribute: true, defaultValue: '0', tagOptions: phase.tagOptions, diagram: phase.diagram },
  written('s1Out', 'S1 Out', 'The generation in which the last S1 left the column. Written by the diagram of Phase.'),
  written('s2Out', 'S2 Out', 'The generation in which the last S2 left the column. Written by the diagram of Phase.'),
  slider('settlingTime', 'Settling Time', 'integer', 100, 0, 1000, 'Generations in which only the solvent flows, before the solutes are let go.'),
  slider('washStrength', 'Washing Strength', 'float', 0.8, 0, 1, 'How strong the solvent becomes in the phase Washing.'),
  slider('solventStrength', 'Solvent Strength', 'float', 0, 0, 1, 'How much the solvent loosens every bond: 0 = as in the paper, 1 = nothing holds. The phases set it.'),
);
// In the charts the solutes have the colours they have in the column.
const chartSettings = { seriesColors: { S1: '#3cc85a', S2: '#e63c3c' } };
model.indicators[0].chartSettings = chartSettings;
model.indicators.push({
  id: 'cellCount', name: 'Solutes in the Column', kind: 'linked', dataType: 'tag', defaultValue: '0', linkedAttributeId: 'cellType', linkedAggregation: 'frequency',
  trackedValues: ['S1', 'S2'], accumulationMode: 'per-generation', watched: true, chartSettings,
});
model.macroDefs.push(...phase.macroDefs);

// ---------------------------------------------------------------------------
// The rule of the cells: the nodes that change, found by what they are
// ---------------------------------------------------------------------------
const { graphNodes: nodes, graphEdges: edges } = model;
const only = (what, list) => { if (list.length !== 1) throw new Error(`the shipped Chromatography has changed: ${list.length} × ${what}`); return list[0]; };
const find = (nodeType, test = () => true) => only(nodeType, nodes.filter(n => n.data.nodeType === nodeType && test(n.data.config ?? {})));
const into = (node, port) => only(`wire into ${port}`, edges.filter(e => e.target === node.id && e.targetHandle.endsWith(`_${port}`)));
const add = (id, nodeType, config, x, y, label) => { const n = { id, type: 'caNode', position: { x, y }, data: { nodeType, config, ...(label ? { label } : {}) } }; nodes.push(n); return n; };
const wire = (category, source, out, target, port) => edges.push({ id: `run_${source.id}_${target.id}_${port}`, source: source.id, target: target.id, sourceHandle: `output_${category}_${out}`, targetHandle: `input_${category}_${port}` });
const nodeOf = id => nodes.find(n => n.id === id);
const groupOf = text => only(`group "${text}"`, nodes.filter(n => n.type === 'groupNode' && n.data.label.startsWith(text)));

// A solute at the detector leaves the column.
const detected = find('stopEvent');
Object.assign(detected.data, { nodeType: 'setAttribute', config: { attributeId: 'cellType', _port_value: '1' }, label: 'type ← W: it leaves the column' });
nodeOf(into(detected, 'do').source).data.label = 'If solute at the end';
groupOf('Detector line').data.label = 'End of the column: a solute here leaves it, solvent takes its place';
const seen = only('comment on the detector', nodes.filter(n => n.type === 'commentNode'));
seen.data.text = 'Marks the end of the column with small purple arrows.';

// Solutes are held while the phase is Settling.
const mobile = into(nodeOf(only('gate', nodes.filter(n => n.data.label === 'If mobile (occupied, not B)')).id), 'condition');
const gate = nodeOf(mobile.target), isSolute = nodeOf(into(nodeOf(into(nodeOf(into(detected, 'do').source), 'condition').source), 'b').source);
const settling = add('run_settling', 'isInState', { attributeId: 'phase', stateId: phase.elementId('Settling') }, -250, 0, 'Is the column settling?');
const free = add('run_free', 'logicalExpression', { expression: 'mobile AND NOT (solute AND settling)', visibleCount: 3, _varName_a: 'mobile', _varName_b: 'solute', _varName_c: 'settling' }, 60, 0, 'Solutes wait while it settles');
wire('value', nodeOf(mobile.source), 'result', free, 'a');
wire('value', isSolute, 'result', free, 'b');
wire('value', settling, 'result', free, 'c');
Object.assign(mobile, { source: free.id, sourceHandle: 'output_value_result' });
gate.data.label = 'If it may move';

// A stronger solvent loosens the bonds.
const store = find('setArrayElement', c => c.variableId === 'pbFactors'), looked = into(store, 'value');
const strength = add('run_strength', 'getModelAttribute', { attributeId: 'solventStrength', isColorAttr: false }, 2050, -840);
const loosened = add('run_loosened', 'expression', { expression: 'pb + (1 - pb) * strength', visibleCount: 2, _varName_a: 'pb', _varName_b: 'strength' }, 2050, -700, 'The solvent loosens bonds');
wire('value', nodeOf(looked.source), 'value', loosened, 'a');
wire('value', strength, 'value', loosened, 'b');
Object.assign(looked, { source: loosened.id, sourceHandle: 'output_value_result' });
store.position.x = 2330;

// The experiment, above the rule.
const every = add('run_every', 'gridPeriodic', { period: 1, phase: 0 }, -380, -860);
const run = add('run_phase', 'runStateMachine', { attributeId: 'phase' }, -60, -860);
wire('flow', every, 'do', run, 'do');
nodes.push({ id: 'run_note', type: 'commentNode', position: { x: 320, y: -860 }, width: 420, height: 130, style: { width: 420, height: 130 }, data: { width: 420, height: 130, text: 'THE EXPERIMENT. Runs once per generation, before the cells. The mark ◉ on Run State Machine opens the diagram: Settling, Separating, Washing, Finished.' } });
groupOf('Per-direction body').data.height += 130;
groupOf('Per-direction body').data.width += 280;
groupOf('Per-direction body').position.y -= 130;
groupOf('Gating chain').data.height += 100;

await tidy({ ...model, graphNodes: [], graphEdges: [], macroDefs: phase.macroDefs });
if (existsSync(OUT)) {
  const { thumbnail } = JSON.parse(readFileSync(OUT, 'utf8')).properties;
  if (thumbnail) p.thumbnail = thumbnail;
}
const target = process.argv[2] ?? OUT;
writeFileSync(target, JSON.stringify(model, null, 2));
console.log(`wrote ${target}`);
