import type { NodeTypeDef } from '../types';

/** Is the current cell or agent in a state, or in any state of a group? Never compiled
 *  itself: `compiler/stateMachines.ts` replaces it by a formula over the tag. */
export const IsInStateNode: NodeTypeDef = {
  type: 'isInState',
  label: 'Is In State',
  description: 'True when the current cell or agent, or the model, is in a state of a state diagram, or in any state of a group.',
  category: 'logic',
  color: '#1a237e',
  ports: [
    { id: 'result', label: 'Result', kind: 'output', category: 'value', dataType: 'bool' },
  ],
  defaultConfig: { attributeId: '', stateId: '' },
  compile: () => '', // replaced before compiling
};
