import type { NodeTypeDef } from '../types';

export const GetIndicatorNode: NodeTypeDef = {
  type: 'getIndicator',
  label: 'Get Indicator',
  description: 'Reads the current value of an indicator. Of one that counts each value apart, choose which value to read: how many cells have it.',
  category: 'data',
  color: '#b71c1c',
  ports: [
    { id: 'value', label: 'Value', kind: 'output', category: 'value', dataType: 'any' },
  ],
  defaultConfig: { indicatorId: '', category: '' },
  compile: (nodeId, config) => {
    const idx = Number(config._indicatorIdx ?? -1);
    return `const _v${nodeId} = _indicators[${idx}];\n`;
  },
};
