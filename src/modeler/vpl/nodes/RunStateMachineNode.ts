import type { NodeTypeDef } from '../types';

/** Runs the state diagram of a tag attribute for the current cell or agent, once.
 *  Never compiled itself: `compiler/stateMachines.ts` replaces it by ordinary nodes
 *  before macro expansion. */
export const RunStateMachineNode: NodeTypeDef = {
  type: 'runStateMachine',
  label: 'Run State Machine',
  description: 'Runs the state diagram of a tag attribute once: tests the arrows of the current state, then follows the first one that fires, or runs "while here".',
  category: 'flow',
  color: '#1b5e20',
  ports: [
    { id: 'do', label: 'DO', kind: 'input', category: 'flow' },
    { id: 'next', label: 'DONE', kind: 'output', category: 'flow' },
    { id: 'justChanged', label: 'Just Changed', kind: 'output', category: 'value', dataType: 'bool' },
  ],
  defaultConfig: { attributeId: '' },
  compile: () => '', // replaced before compiling
};
