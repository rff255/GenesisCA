import type { NodeTypeDef } from '../types';

/** Runs the state diagram of a tag attribute once: for the current cell or agent, or for
 *  the whole model under a Grid or Population Periodic Event.
 *  Never compiled itself: `compiler/stateMachines.ts` replaces it by ordinary nodes
 *  before macro expansion. */
export const RunStateMachineNode: NodeTypeDef = {
  type: 'runStateMachine',
  label: 'Run State Machine',
  description: 'Runs the state diagram of a tag attribute once: tests the arrows of the current state, then follows the first one that fires, or runs "while here". The diagram of a Model Attribute runs under a Grid or Population Periodic Event.',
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
