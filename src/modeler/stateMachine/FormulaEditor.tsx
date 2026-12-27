import { useEffect, useRef, useState } from 'react';
import type { ArrowCheck, Attribute, CAModel, DiagramArrow, DiagramInput, DiagramTest, Indicator } from '../../model/types';
import { isThere, setCheck, siblingsOf, subjectOf, type Subject } from '../../model/diagramEdits';
import { automaticName, changeInput, firstCondition, inputText, OPERATORS, renameInput, unusedInputs, wordProblem } from '../../model/diagramText';
import { resolveMaxBonds } from '../../model/centerBased';
import { categoryChoice, indicatorReadBlocker } from '../../model/indicatorCategory';
import { formulaProblem } from '../vpl/compiler/stateMachines';
import { NumberField } from '../vpl/widgets/InlineWidgets';
import { setShowAllAttributes, useShowAllAttributes } from './attributeScope';
import { capital, useDiagramTools } from './diagramTools';
import { StateSelect } from './StateSelect';
import styles from './StateDiagram.module.css';

type Formula = Extract<ArrowCheck, { kind: 'formula' }>;
type Kind = DiagramInput['kind'] | 'bonded';
const MAX_INPUTS = 8;

/** Text that is stored when the typing pauses, or when the field is left: the rule is built
 *  again on every change, and in Live it runs. */
function useDraft(value: string, store: (text: string) => void): { text: string; set: (text: string) => void; flush: () => void } {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ text: string; timer: number } | null>(null);
  const save = useRef(store);
  save.current = store;
  const flush = (): void => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    save.current(p.text);
    setDraft(null);
  };
  const leave = useRef(flush);
  leave.current = flush;
  useEffect(() => () => leave.current(), []);
  return {
    text: draft ?? value,
    set: text => {
      if (pending.current) clearTimeout(pending.current.timer);
      setDraft(text);
      pending.current = { text, timer: window.setTimeout(() => leave.current(), 500) };
    },
    flush,
  };
}

const single = (a: Attribute): boolean => a.type !== 'vector' && a.type !== 'color' && a.type !== 'lookupTable';
const isChoice = (a: Attribute | undefined): boolean => a?.type === 'tag' || a?.type === 'bool';
/** What a comparison with this attribute starts as. A tag or a yes / no attribute always has one. */
const testOf = (a: Attribute | undefined): DiagramTest | undefined =>
  (a?.type === 'tag' ? { op: '==', value: '0' } : a?.type === 'bool' ? { op: '==', value: 'true' } : undefined);

export function FormulaEditor({ arrow, check }: { arrow: DiagramArrow; check: Formula }) {
  const { model, attr, edit } = useDiagramTools();
  const [opened, setOpened] = useState<number | null>(null);
  const store = (next: Formula, key?: string): void => edit(m => setCheck(m, attr.id, arrow.id, next), key);
  const { text, set, flush } = useDraft(check.expression, expression => { if (expression !== check.expression) store({ ...check, expression }, `formula ${arrow.id}`); });
  const problem = formulaProblem({ ...check, expression: text });
  const unused = text.trim() ? unusedInputs({ ...check, expression: text }) : [];
  const full = check.inputs.length >= MAX_INPUTS;

  const add = (): void => {
    // The state itself is known on its own arrow: with nothing else to read, ask for luck.
    const read = newInput(model, attr, subjectOf(model, attr.id) === 'model' ? 'random' : 'attribute', arrow);
    const x = read.kind === 'attribute' && read.attributeId === attr.id ? newInput(model, attr, 'random', arrow) : read;
    x.name = automaticName(model, x, check.inputs.map(i => i.name));
    flush();
    store({ ...check, inputs: [...check.inputs, x], expression: text.trim() || (check.inputs.length === 0 ? firstCondition(x) : '') });
    setOpened(check.inputs.length);
  };
  return <>
    <div className={styles.section}>
      <div className={styles.heading}>Inputs</div>
      {check.inputs.map((x, i) => (
        <div key={i} className={opened === i ? styles.card : undefined}>
          <button className={styles.line} onClick={() => { flush(); setOpened(opened === i ? null : i); }} aria-expanded={opened === i} title={inputText(model, attr.id, x)}>
            <b>{x.name}</b><span className={`${styles.grow} ${styles.quiet}`}>{inputText(model, attr.id, x)}</span><span>{opened === i ? '▾' : '▸'}</span>
          </button>
          {opened === i && <InputEditor key={`${arrow.id} ${i}`} arrow={arrow} check={check} index={i} store={store} onRemove={() => {
            store({ ...check, inputs: check.inputs.filter((_, j) => j !== i) });
            setOpened(null);
          }} />}
        </div>
      ))}
      <button className={styles.button} onClick={add} disabled={full} title={full ? `A formula can have ${MAX_INPUTS} inputs at most` : 'Something the formula can use: an attribute, a count, a random number …'}>+ Input</button>
    </div>
    <div className={styles.section}>
      <label className={styles.heading} htmlFor="fires-when">Fires when</label>
      <textarea
        id="fires-when" data-formula={arrow.id} className={`${styles.input} ${styles.formula}`} spellCheck={false}
        value={text} placeholder={check.inputs.length > 0 ? 'age > 80 AND luck < 0.1' : 'Add an input first'}
        onChange={e => set(e.target.value)} onBlur={flush}
        title="Use the names of the inputs with >, <, >=, <=, ==, !=, AND, OR, NOT and ( )"
      />
      {problem ? <div className={styles.wrong}>{capital(problem)}</div> : <div className={styles.good}>✓ The formula can be read</div>}
      {unused.length > 0 && <div className={styles.note}>Not used: {unused.map(x => x.name).join(', ')}</div>}
    </div>
  </>;
}

/** An indicator, with the first of its categories where it has some. */
const firstReading = (model: CAModel, i: Indicator): { indicatorId: string; category?: string } => {
  const choice = categoryChoice(i, model);
  return { indicatorId: i.id, ...(choice ? { category: choice === 'number' ? '0' : choice[0] ?? '' } : {}) };
};
const readable = (model: CAModel, i: Indicator): boolean => !indicatorReadBlocker(i, firstReading(model, i).category, model);
/** The diagrams a formula can ask about: those of the same cell or agent, and the model's. */
const diagramsFor = (model: CAModel, tag: Attribute): Attribute[] =>
  [...siblingsOf(model, tag.id), ...(tag.isModelAttribute ? [] : model.attributes.filter(a => a.isModelAttribute))].filter(a => a.diagram);

/** Something this kind of input can read, to start with. */
function newInput(model: CAModel, tag: Attribute, kind: Kind, arrow: DiagramArrow): DiagramInput {
  const own = siblingsOf(model, tag.id).filter(single);
  const here = own.filter(a => isThere(own, tag, { attributeId: tag.id, elementId: arrow.id, role: 'check' }, a));
  const first = here.find(a => a !== tag && !isChoice(a)) ?? here.find(a => a !== tag) ?? tag;
  const name = ''; // the caller names it
  switch (kind) {
    case 'attribute': return { name, kind, attributeId: first.id, test: testOf(first) };
    case 'modelAttribute': { const a = model.attributes.find(x => x.isModelAttribute && single(x))!; return { name, kind, attributeId: a.id, test: testOf(a) }; }
    case 'indicator': return { name, kind, ...firstReading(model, model.indicators.find(i => readable(model, i))!) };
    case 'generation': return { name, kind };
    case 'random': return { name, kind, min: '0', max: '1' };
    case 'neighborCount': return { name, kind, neighborhoodId: model.neighborhoods[0]!.id, attributeId: tag.id, test: testOf(tag)! };
    case 'agentCount': return { name, kind, among: 'nearby', radius: '3' };
    case 'bonded': return { name, kind: 'agentCount', among: 'bonded' };
    case 'state': return { name, kind, attributeId: tag.id, stateId: tag.diagram!.states.find(s => s.id !== arrow.from)?.id ?? tag.diagram!.states[0]!.id };
  }
}

/** Every kind, with why it has nothing to choose in this model. */
function kindsFor(model: CAModel, subject: Subject): Array<{ kind: Kind; text: string; off?: string }> {
  return [
    ...(subject === 'model' ? [] : [{ kind: 'attribute' as const, text: 'Attribute' }]),
    { kind: 'modelAttribute', text: 'Model attribute', off: model.attributes.some(a => a.isModelAttribute && single(a)) ? undefined : 'the model has none' },
    { kind: 'indicator', text: 'Indicator', off: model.indicators?.some(i => readable(model, i)) ? undefined : model.indicators?.length ? 'none has a number to read' : 'the model has none' },
    { kind: 'generation', text: 'Generation' },
    { kind: 'random', text: 'Random number' },
    ...(subject === 'model' ? [] : subject === 'agent' ? [
      { kind: 'agentCount' as const, text: 'Count of nearby agents' },
      { kind: 'bonded' as const, text: 'Count of bonded agents', off: resolveMaxBonds(model.centerBased) > 0 ? undefined : model.centerBased?.agentCapabilities?.bonds === 'off' ? 'bonds are off' : 'Max bonds is 0' },
    ] : [{ kind: 'neighborCount' as const, text: 'Count of neighbours', off: model.neighborhoods.length ? undefined : 'there is no neighborhood' }]),
    { kind: 'state', text: 'Is in state' },
  ];
}

function InputEditor({ arrow, check, index, store, onRemove }: {
  arrow: DiagramArrow; check: Formula; index: number; store: (next: Formula, key?: string) => void; onRemove: () => void;
}) {
  const { model, attr, subject } = useDiagramTools();
  const x = check.inputs[index]!, own = siblingsOf(model, attr.id);
  const put = (next: DiagramInput, key?: string): void => store(changeInput(model, check, index, next), key);
  const [word, setWord] = useState<string | null>(null);
  const wrong = word === null ? undefined : wordProblem(check.inputs, index, word.trim());
  const kind: Kind = x.kind === 'agentCount' && x.among === 'bonded' ? 'bonded' : x.kind;
  const kinds = kindsFor(model, subject);
  const diagrams = diagramsFor(model, attr);
  const typing = `input ${arrow.id} ${index}`;
  const indicator = x.kind === 'indicator' ? model.indicators?.find(i => i.id === x.indicatorId) : undefined;
  const categories = indicator && categoryChoice(indicator, model);

  return <>
    <Row label="Name in the formula">
      <input className={`${styles.input} ${wrong ? styles.fieldWrong : ''}`} value={word ?? x.name} spellCheck={false}
        onChange={e => setWord(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={() => { if (word !== null && !wrong) store(renameInput(check, index, word.trim())); setWord(null); }} />
    </Row>
    {wrong && <div className={styles.wrong}>{wrong}</div>}
    <Row label="What">
      <select className={styles.input} value={kind} onChange={e => put(newInput(model, attr, e.target.value as Kind, arrow))}>
        {kinds.map(k => <option key={k.kind} value={k.kind} disabled={!!k.off}>{k.text}{k.off ? ` (${k.off})` : ''}</option>)}
      </select>
    </Row>
    {x.kind === 'attribute' && <>
      <Row label="Attribute"><AttributeSelect arrow={arrow} list={own.filter(single)} value={x.attributeId} onChange={a => put({ ...x, attributeId: a.id, test: testOf(a) })} narrow /></Row>
      <Row label="Compare"><Test a={own.find(a => a.id === x.attributeId)} test={x.test} optional onChange={test => put({ ...x, test }, typing)} /></Row>
    </>}
    {x.kind === 'modelAttribute' && <>
      <Row label="Attribute"><AttributeSelect arrow={arrow} list={model.attributes.filter(a => a.isModelAttribute && single(a))} value={x.attributeId} onChange={a => put({ ...x, attributeId: a.id, test: testOf(a) })} /></Row>
      <Row label="Compare"><Test a={model.attributes.find(a => a.id === x.attributeId)} test={x.test} optional onChange={test => put({ ...x, test }, typing)} /></Row>
    </>}
    {x.kind === 'indicator' && (
      <Row label="Indicator">
        <select className={styles.input} value={x.indicatorId} onChange={e => put({ name: x.name, kind: 'indicator', ...firstReading(model, model.indicators.find(i => i.id === e.target.value)!) })}>
          {!indicator && <option value={x.indicatorId}>(deleted)</option>}
          {(model.indicators ?? []).map(i => {
            const why = readable(model, i) ? null : indicatorReadBlocker(i, firstReading(model, i).category, model);
            return <option key={i.id} value={i.id} disabled={!!why}>{i.name}{why && ` (${why})`}</option>;
          })}
        </select>
      </Row>
    )}
    {x.kind === 'indicator' && categories && (
      <Row label="How many are">
        {categories === 'number' ? <NumberField className={styles.input} integer value={x.category ?? '0'} noSpinner onNumber={n => put({ ...x, category: String(n) }, typing)} /> : (
          <select className={styles.input} value={x.category ?? ''} aria-label="Which value to count" onChange={e => put({ ...x, category: e.target.value })}>
            {!categories.includes(x.category ?? '') && <option value={x.category ?? ''}>{x.category ? `${x.category} (deleted)` : 'Choose a value...'}</option>}
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </Row>
    )}
    {x.kind === 'random' && (
      <Row label="Between">
        <NumberField className={styles.input} value={x.min} noSpinner onNumber={n => put({ ...x, min: String(n) }, typing)} />
        <span>and</span>
        <NumberField className={styles.input} value={x.max} noSpinner onNumber={n => put({ ...x, max: String(n) }, typing)} />
      </Row>
    )}
    {x.kind === 'neighborCount' && <>
      <Row label="Neighborhood">
        <select className={styles.input} value={x.neighborhoodId} onChange={e => put({ ...x, neighborhoodId: e.target.value })}>
          {!model.neighborhoods.some(n => n.id === x.neighborhoodId) && <option value={x.neighborhoodId}>(deleted)</option>}
          {model.neighborhoods.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </Row>
      <Row label="Where"><AttributeSelect arrow={arrow} list={own.filter(single)} value={x.attributeId} onChange={a => put({ ...x, attributeId: a.id, test: testOf(a) ?? { op: '>', value: '0' } })} /></Row>
      <Row label=""><Test a={own.find(a => a.id === x.attributeId)} test={x.test} counts onChange={test => put({ ...x, test: test! }, typing)} /></Row>
    </>}
    {x.kind === 'agentCount' && <>
      {x.among === 'nearby' && <Row label="Within"><NumberField className={styles.input} value={x.radius} min={0} onNumber={n => put({ ...x, radius: String(n) }, typing)} title="Distance from the middle of the agent" /></Row>}
      <Row label="Where"><AttributeSelect arrow={arrow} list={own.filter(single)} value={x.attributeId ?? ''} none="any agent"
        onChange={a => put({ ...x, attributeId: a.id, test: testOf(a) ?? { op: '>', value: '0' } })} onNone={() => put({ ...x, attributeId: undefined, test: undefined })} /></Row>
      {x.test && <Row label=""><Test a={own.find(a => a.id === x.attributeId)} test={x.test} counts onChange={test => put({ ...x, test }, typing)} /></Row>}
    </>}
    {x.kind === 'state' && <>
      {diagrams.length > 1 && (
        <Row label="Diagram">
          <select className={styles.input} value={x.attributeId} onChange={e => put({ ...x, attributeId: e.target.value, stateId: diagrams.find(a => a.id === e.target.value)!.diagram!.states[0]?.id ?? '' })}>
            {!diagrams.some(a => a.id === x.attributeId) && <option value={x.attributeId}>(deleted)</option>}
            {diagrams.map(a => <option key={a.id} value={a.id}>{a.name}{a.isModelAttribute && !attr.isModelAttribute ? ' (model)' : ''}</option>)}
          </select>
        </Row>
      )}
      <Row label="State"><StateSelect className={styles.input} tag={diagrams.find(a => a.id === x.attributeId)} value={x.stateId} onChange={stateId => put({ ...x, stateId })} /></Row>
    </>}
    <button className={styles.button} onClick={onRemove}>Remove input</button>
  </>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className={styles.row}><span className={styles.rowName}>{label}</span>{children}</div>;
}

/** `narrow`: leave out what the state the arrow starts at does not have. */
function AttributeSelect({ arrow, list, value, onChange, narrow, none, onNone }: {
  arrow: DiagramArrow; list: readonly Attribute[]; value: string; onChange: (a: Attribute) => void; narrow?: boolean; none?: string; onNone?: () => void;
}) {
  const { attr } = useDiagramTools();
  const all = useShowAllAttributes();
  const there = (a: Attribute): boolean => !narrow || isThere(list, attr, { attributeId: attr.id, elementId: arrow.id, role: 'check' }, a);
  const shown = list.filter(a => all || a.id === value || there(a));
  return (
    <select className={styles.input} value={value} onChange={e => {
      if (e.target.value === '*all') setShowAllAttributes(true);
      else if (e.target.value === '') onNone?.();
      else onChange(list.find(a => a.id === e.target.value)!);
    }}>
      {none && <option value="">{none}</option>}
      {value && !list.some(a => a.id === value) && <option value={value}>(deleted)</option>}
      {shown.map(a => <option key={a.id} value={a.id}>{a.name}{there(a) ? '' : ' (not in this state)'}</option>)}
      {shown.length < list.length && <option value="*all">Show all…</option>}
    </select>
  );
}

/** `optional`: a number can also be used as it is. `counts`: what a count can compare with. */
function Test({ a, test, onChange, optional, counts }: {
  a: Attribute | undefined; test: DiagramTest | undefined; onChange: (test: DiagramTest | undefined) => void; optional?: boolean; counts?: boolean;
}) {
  const choice = isChoice(a);
  // The attribute got another type, so there is no value until the user picks one.
  const choose = test?.value === '' && <option value="">(choose)</option>;
  const ops = OPERATORS.filter(o => (choice ? o.op === '==' || o.op === '!=' : !counts || !['>=', '<='].includes(o.op)));
  return <>
    <select className={styles.input} value={test?.op ?? ''} aria-label="Comparison"
      onChange={e => onChange(e.target.value ? { op: e.target.value as DiagramTest['op'], value: test?.value ?? '0' } : undefined)}>
      {optional && !choice && <option value="">use its number</option>}
      {ops.map(o => <option key={o.op} value={o.op}>{o.text}</option>)}
    </select>
    {test && (a?.type === 'tag' ? (
      <select className={styles.input} value={test.value} aria-label="Value" onChange={e => onChange({ ...test, value: e.target.value })}>
        {choose}
        {test.value !== '' && !a.tagOptions?.[Number(test.value)] && <option value={test.value}>(deleted)</option>}
        {(a.tagOptions ?? []).map((o, i) => <option key={i} value={String(i)}>{o}</option>)}
      </select>
    ) : a?.type === 'bool' ? (
      <select className={styles.input} value={test.value} aria-label="Value" onChange={e => onChange({ ...test, value: e.target.value })}>
        {choose}
        <option value="true">true</option><option value="false">false</option>
      </select>
    ) : <NumberField className={styles.input} value={test.value} noSpinner onNumber={n => onChange({ ...test, value: String(n) })} />)}
  </>;
}
