import type { NodeTypeDef } from '../types';

/** Writes a value to an array Local Variable at a runtime-computed index.
 *  Use Set Variable for scalar variables — the kind dropdown on the variable
 *  definition determines which write node applies (validation enforces). */
export const SetArrayElementNode: NodeTypeDef = {
  type: 'setArrayElement',
  label: 'Set Array Element',
  description: "Assigns a value at index `i` of an array Local Variable (per-cell scratch storage).",
  category: 'output',
  color: '#5e35b1',
  ports: [
    { id: 'do', label: 'DO', kind: 'input', category: 'flow' },
    { id: 'next', label: 'NEXT', kind: 'output', category: 'flow' },
    { id: 'index', label: 'Index', kind: 'input', category: 'value', dataType: 'integer', inlineWidget: 'number', defaultValue: '0' },
    { id: 'value', label: 'Value', kind: 'input', category: 'value', dataType: 'any', inlineWidget: 'number', defaultValue: '0' },
  ],
  defaultConfig: { variableId: '' },
  compile: (nodeId, config, inputs) => {
    const variableId = (config.variableId as string) || '';
    const index = inputs['index'] || '0';
    const value = inputs['value'] || '0';
    void nodeId;
    if (!variableId) return '';
    const safe = variableId.replace(/[^a-zA-Z0-9_]/g, '_');
    // A place outside of the array: nothing is stored. A decimal place is cut, as Get Array
    // Element does (a typed array would lose the value).
    return `{ const _i = (${index}) | 0; if (_i >= 0 && _i < _var_${safe}.length) _var_${safe}[_i] = ${value}; }\n`;
  },
};
