import type { ArrowCheck, Attribute, CAModel, DiagramInput, DiagramTest, MacroDef } from './types';
import { attributeOf } from './diagramEdits';
import { elementName } from './stateMachine';

/** How the parts of a state diagram are written for the user. */

/** A word of a formula: letters, digits and _, not starting with a digit. */
const WORD = /[A-Za-z_][A-Za-z0-9_]*/g;
/** A word that names an input: one before a "(" is a function, as in `max(max, 2)`. */
const NAME = /[A-Za-z_][A-Za-z0-9_]*\b(?!\s*\()/g;
/** Words a formula understands itself (`RESERVED_LOGIC` in logicParser.ts). */
const OWN_WORDS = new Set(['not', 'and', 'xor', 'or', 'true', 'false']);

export const OPERATORS: ReadonlyArray<{ op: DiagramTest['op']; text: string }> = [
  { op: '==', text: 'is' }, { op: '!=', text: 'is not' },
  { op: '>', text: '>' }, { op: '<', text: '<' }, { op: '>=', text: '≥' }, { op: '<=', text: '≤' },
];

/** The value a comparison is with, as the attribute shows it. */
export function valueText(a: Attribute | undefined, value: string): string {
  if (value === '') return '(choose)';
  return a?.type === 'tag' ? a.tagOptions?.[Number(value)] ?? '(deleted)' : value;
}

function testText(a: Attribute | undefined, test: DiagramTest | undefined): string {
  return test ? ` ${OPERATORS.find(o => o.op === test.op)?.text ?? test.op} ${valueText(a, test.value)}` : '';
}

/** "nearby agents, within 3, where Life is Young". `attrId`: the diagram's tag. */
export function inputText(model: CAModel, attrId: string, x: DiagramInput): string {
  const name = (a: Attribute | undefined): string => a?.name ?? '(deleted)';
  switch (x.kind) {
    case 'attribute': { const a = attributeOf(model, x.attributeId); return `attribute ${name(a)}${testText(a, x.test)}`; }
    case 'modelAttribute': { const a = attributeOf(model, x.attributeId); return `model attribute ${name(a)}${testText(a, x.test)}`; }
    case 'indicator': return `indicator ${model.indicators?.find(i => i.id === x.indicatorId)?.name ?? '(deleted)'}${x.category ? `, how many are ${x.category}` : ''}`;
    case 'generation': return 'the number of the generation';
    case 'random': return `random, ${x.min} to ${x.max}`;
    case 'neighborCount': {
      const a = attributeOf(model, x.attributeId);
      return `neighbours in ${model.neighborhoods.find(n => n.id === x.neighborhoodId)?.name ?? '(deleted)'} where ${name(a)}${testText(a, x.test)}`;
    }
    case 'agentCount': {
      const a = x.attributeId ? attributeOf(model, x.attributeId) : undefined;
      return `${x.among === 'nearby' ? `nearby agents, within ${x.radius ?? '?'}` : 'bonded agents'}${x.test ? `, where ${name(a)}${testText(a, x.test)}` : ''}`;
    }
    case 'state': {
      const tag = attributeOf(model, x.attributeId);
      return `${x.attributeId === attrId ? 'is' : `${name(tag)} is`} ${tag ? (x.stateId ? elementName(tag, x.stateId) : 'a state to choose') : '(deleted)'}`;
    }
  }
}

export const shortened = (text: string, max = 24): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** What stands beside an arrow. */
export function checkText(check: ArrowCheck): string {
  return check.kind === 'formula' ? check.expression.trim() || 'no condition yet' : check.kind;
}

/** The inputs no word of the formula names. */
export function unusedInputs({ inputs, expression }: { inputs: readonly DiagramInput[]; expression: string }): DiagramInput[] {
  const words = new Set(expression.match(NAME));
  return inputs.filter(x => !words.has(x.name));
}

/** A free word for a new input, made from what it reads. */
export function wordFor(source: string, taken: readonly string[]): string {
  let word = source.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'input';
  if (/^[0-9]/.test(word) || OWN_WORDS.has(word)) word = `_${word}`;
  if (!taken.includes(word)) return word;
  for (let n = 2; ; n++) if (!taken.includes(`${word}${n}`)) return `${word}${n}`;
}

/** What an input is called until the user gives it a name. */
export function automaticName(model: CAModel, x: DiagramInput, taken: readonly string[]): string {
  const source = (): string | undefined => {
    switch (x.kind) {
      case 'attribute': case 'modelAttribute': return attributeOf(model, x.attributeId)?.name;
      case 'indicator': return model.indicators?.find(i => i.id === x.indicatorId)?.name;
      case 'random': return 'luck';
      case 'generation': return 'generation';
      case 'neighborCount': return 'neighbours';
      case 'agentCount': return x.among;
      case 'state': return 'in_state';
    }
  };
  return wordFor(source() ?? '', taken);
}

/** Let an input read something else. A name and a starting condition that the user did not
 *  touch follow it: a formula "type" over a random number would only confuse. */
export function changeInput(model: CAModel, check: Extract<ArrowCheck, { kind: 'formula' }>, index: number, next: DiagramInput): Extract<ArrowCheck, { kind: 'formula' }> {
  const old = check.inputs[index]!, taken = check.inputs.filter((_, i) => i !== index).map(x => x.name);
  const untouched = check.expression.trim() === firstCondition(old);
  const changed = { ...check, inputs: check.inputs.map((x, i) => (i === index ? { ...next, name: old.name } : x)) };
  const named = old.name === automaticName(model, old, taken) ? renameInput(changed, index, automaticName(model, next, taken)) : changed;
  return untouched ? { ...named, expression: firstCondition(named.inputs[index]!) } : named;
}

/** Give an input another name, in the formula too. The name must be free (`wordProblem`). */
export function renameInput(check: Extract<ArrowCheck, { kind: 'formula' }>, index: number, name: string): Extract<ArrowCheck, { kind: 'formula' }> {
  const old = check.inputs[index]?.name;
  if (old === undefined || old === name || wordProblem(check.inputs, index, name)) return check;
  return {
    ...check,
    inputs: check.inputs.map((x, i) => (i === index ? { ...x, name } : x)),
    expression: check.expression.replace(NAME, w => (w === old ? name : w)),
  };
}

/** A simple condition to start from, for the first input of an empty formula. */
export const firstCondition = (x: DiagramInput): string =>
  (isAnswer(x) ? x.name : x.kind === 'random' ? `${x.name} < 0.1` : `${x.name} > 0`);
export const isAnswer = (x: DiagramInput): boolean => x.kind === 'state' || ((x.kind === 'attribute' || x.kind === 'modelAttribute') && !!x.test);

/** "Set Agent Radius", or "5 nodes"; undefined when the graph does nothing. `labelOf`: a node type's name. */
export function graphText(def: MacroDef | undefined, labelOf: (nodeType: string) => string): string | undefined {
  const own = def?.nodes.filter(n => !['macroInput', 'macroOutput'].includes(n.data.nodeType) && n.type !== 'groupNode' && n.type !== 'commentNode' && n.type !== 'rerouteNode') ?? [];
  return own.length === 0 ? undefined : own.length === 1 ? labelOf(own[0]!.data.nodeType) : `${own.length} nodes`;
}

/** Why an input cannot have this name; undefined when it can. */
export function wordProblem(inputs: readonly DiagramInput[], index: number, name: string): string | undefined {
  if (!name) return 'It needs a name.';
  if (name.match(WORD)?.[0] !== name) return 'Use letters, digits and _, and do not start with a digit.';
  if (OWN_WORDS.has(name.toLowerCase())) return `"${name}" already means something in a formula.`;
  return inputs.some((x, i) => i !== index && x.name === name) ? `There is already an input "${name}".` : undefined;
}
