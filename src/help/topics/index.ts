import type { Topic } from '../kit';
import { nodes } from './nodes';
import { attributes, indicators, mappings, modeler, neighborhoods } from './build';
import { firstModel, library, offline, welcome } from './start';
import { data, live, paint, share, simulator, threeD, trace } from './run';
import { agentsTopic, bonds, brush, fields, life, looks, motion } from './agents';
import { async, editor, macros, rules, variegated } from './rules';
import { engines, files, overseer, shortcuts } from './reference';
import { stateMachines } from './state-machines';

/** The pages in the order of the list. */
export const GROUPS: Array<{ title: string; topics: Topic[] }> = [
  { title: 'Start', topics: [welcome, firstModel, library, offline] },
  { title: 'Build a model', topics: [modeler, attributes, neighborhoods, mappings, indicators] },
  { title: 'Rules', topics: [editor, rules, stateMachines, macros, async, variegated] },
  { title: 'Run', topics: [simulator, paint, live, trace, threeD, data, share] },
  { title: 'Agents', topics: [agentsTopic, motion, bonds, life, fields, looks, brush] },
  { title: 'Experiments', topics: [overseer] },
  { title: 'Look it up', topics: [nodes, engines, shortcuts, files] },
];

export const TOPICS: Topic[] = GROUPS.flatMap(g => g.topics);
