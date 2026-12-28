import type { Topic } from '../kit';
import { oldHelp } from './old';
import { stateMachines } from './state-machines';

/** The pages in the order of the list. */
export const GROUPS: Array<{ title: string; topics: Topic[] }> = [
  { title: 'Rules', topics: [stateMachines] },
  { title: 'Not rewritten yet', topics: [oldHelp] },
];

export const TOPICS: Topic[] = GROUPS.flatMap(g => g.topics);
