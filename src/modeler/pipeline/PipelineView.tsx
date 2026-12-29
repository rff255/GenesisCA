import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useModel } from '../../model/ModelContext';
import type { Why } from '../../model/agentEffects';
import { describeGenerationPipeline, describePipelineGroups, eventText } from '../../model/generationPipeline';
import { ABOUT, cellsTouched, EXPECTED, pipelineParts, stepOfSetting, wayOut, WHERE, type PipelineStep, type Way } from '../../model/pipelineSteps';
import { partText, whatToAdd, whyText } from '../../model/ruleNames';
import type { CAModel } from '../../model/types';
import { useGpuHere } from '../../model/useGpuHere';
import { getLiveFocus, getLiveShown } from '../../live/liveState';
import { isTypingTarget, overlayOwnsKeyboard } from '../../live/liveKeyboard';
import { GoToSetting, openPart, Reasons, showAgentSetting } from '../panels/RuleLink';
import { LinkButton, openModelerPanel, showSetting } from '../panels/propertiesWidgets';
import { openScope } from '../vpl/graphState';
import { PRESENTATION_ONLY_EXPLAINER } from '../vpl/compiler/geometryTaint';
import { getPipeline, pipelinePage, setPipeline, usePipeline } from './pipelineState';
import styles from './Pipeline.module.css';

/**
 * THE PIPELINE TAB: what happens at the start, in every generation and for every picture of this
 * model, in the order of the engine. The data are `describeGenerationPipeline` and
 * pipelineSteps.ts. It lies over the graph editor, beside it in the tree, so nothing that is
 * dropped, typed or clicked here can reach the graph below. Closed, it computes nothing.
 */
export function PipelineView() {
  const { open } = usePipeline();
  return open ? <Page /> : null;
}

function Page() {
  const { model, modelVersion } = useModel(), { step, unused } = usePipeline(), gpu = useGpuHere();
  // Which cells are skipped depends on the engine, and that on the graphics card.
  const phases = useMemo(() => { void gpu; return describeGenerationPipeline(model); }, [model, gpu]);
  const parts = useMemo(() => pipelineParts(phases, step), [phases, step]);
  const page = useRef<HTMLDivElement>(null), [whyOrder, setWhyOrder] = useState(false);

  useLayoutEffect(() => {
    const el = page.current!;
    if (pipelinePage.version !== modelVersion) { // another model: nothing is open in it
      Object.assign(pipelinePage, { top: 0, version: modelVersion });
      setPipeline({ step: null, unused: false });
    }
    el.scrollTop = pipelinePage.top;
    return () => { pipelinePage.top = el.scrollTop; };
  }, [modelVersion]);
  // A link can open a step that is out of sight.
  useEffect(() => { if (step) page.current?.querySelector(`[data-step="${step}"]`)?.scrollIntoView({ block: 'nearest' }); }, [step]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || !getPipeline().step || isTypingTarget() || overlayOwnsKeyboard()) return;
      if (getLiveShown() && getLiveFocus() !== 'graph') return;
      e.preventDefault();
      setPipeline({ step: null });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const list = (steps: PipelineStep[]): ReactNode => steps.map((s, i) => <Step key={s.phase.id} model={model} step={s} open={s.phase.id === step} next={i > 0} />);
  const { agents, cells } = parts, touched = agents && cells ? cellsTouched(model) : [];
  return (
    <GoToSetting.Provider value={goToSetting}>
      <div className={styles.cover}><div ref={page} className={styles.page} data-pipeline tabIndex={-1}>
        <div className={styles.lead}>
          What happens in this model, in order.
          <span><i className={`${styles.key} ${styles.yours}`} />Your rules</span>
          <span><i className={styles.key} />The engine</span>
          <LinkButton onClick={() => setWhyOrder(!whyOrder)}>Why this order?</LinkButton>
        </div>
        {whyOrder && (
          <p className={styles.order}>
            Agents go before cells, so that the cells answer in the same generation to what agents leave in them. The agents read the cells as the last generation left them.
            Bonds, deaths and divisions wait until all agents have moved, so that no agent changes while others still look at it.
            The order is the same in all engines and cannot be changed: another one would give other results.
          </p>
        )}
        <div className={styles.parts}>
          <div className={styles.side}>
            <Part title="At the start" note="and at each Reset">{list(parts.start)}</Part>
            {parts.paint.length > 0 && <Part title="When you paint">{list(parts.paint)}</Part>}
          </div>
          <Part title="Every generation" loop>
            {list(parts.before)}
            {agents && (
              <>
                {parts.before.length > 0 && <Arrow />}
                <div className={styles.layer}>
                  <h4><i style={{ background: '#7e57c2' }} />Agents</h4>
                  {list(agents.first)}
                  {agents.first.length > 0 && <Arrow />}
                  <Movement model={model} open={step === 'forces'} seen={phases.some(p => p.presentation && p.state === 'on')}>
                    {list(agents.rounds.first)}
                    {agents.rounds.first.length > 0 && agents.rounds.added.length > 0 && <Arrow />}
                    {agents.rounds.added.length > 0 && (
                      <>
                        <div className={styles.added}>{agents.rounds.added.map(s => <Step key={s.phase.id} model={model} step={s} open={s.phase.id === step} />)}</div>
                        {agents.rounds.added.length > 1 && <div className={styles.sum}>added up</div>}
                      </>
                    )}
                    {agents.rounds.then.length > 0 && agents.rounds.first.length + agents.rounds.added.length > 0 && <Arrow />}
                    {list(agents.rounds.then)}
                    {agents.rounds.first.length + agents.rounds.added.length + agents.rounds.then.length === 0 && <p className={styles.quiet}>Nothing moves the agents. They move when a rule uses Apply Force or Set Velocity, or with physics.</p>}
                  </Movement>
                  {agents.then.length > 0 && <Arrow />}
                  {list(agents.then)}
                </div>
              </>
            )}
            {agents && cells && <Arrow />}
            {touched.length > 0 && <p className={styles.quiet}>The agents read or change the cells, with <Reasons model={model} reasons={touched} />. The cells see it in the same generation.</p>}
            {cells && (
              <>
                {!agents && parts.before.length > 0 && <Arrow />}
                <div className={styles.layer}>
                  <h4><i style={{ background: '#4cc9f0' }} />Cells</h4>
                  {list(cells)}
                </div>
              </>
            )}
          </Part>
          <Part title="Every picture" note="after one or more generations">{list(parts.picture)}</Part>
        </div>
        <Unused model={model} steps={parts.unused} open={unused} />
      </div></div>
    </GoToSetting.Provider>
  );
}

/** A link to a setting opens the step that has it. */
function goToSetting(model: CAModel, row: string): void {
  const step = stepOfSetting(model, row);
  if (step) setPipeline({ step }); else showAgentSetting(model, row);
}

function Part({ title, note, loop, children }: { title: string; note?: string; loop?: boolean; children: ReactNode }) {
  return (
    <section className={`${styles.part} ${loop ? styles.again : ''}`}>
      <h3>{title}{note && <small>{note}</small>}</h3>
      {children}
      {loop && <div className={styles.loop} aria-hidden="true"><span>next generation</span></div>}
    </section>
  );
}

const Arrow = () => (
  <svg className={styles.arrow} viewBox="0 0 12 14" aria-hidden="true"><path d="M6 0v11M2 8l4 5 4-5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
);

/** The frame of what is done again in each round. It opens like a step. */
function Movement({ model, open, seen, children }: { model: CAModel; open: boolean; seen: boolean; children: ReactNode }) {
  const { title, detail } = describePipelineGroups(model).forces;
  return (
    <div className={styles.rounds} data-step="forces">
      <button type="button" className={styles.title} aria-expanded={open} onClick={() => setPipeline({ step: open ? null : 'forces' })}>
        <Chevron open={open} /><b>{title}</b> <span>{detail}</span>
      </button>
      {seen && <span className={styles.eye} title={PRESENTATION_ONLY_EXPLAINER}>only for the eye</span>}
      {open && (
        <div className={styles.body}>
          <p>Everything in this frame is done again in each round. Rules, growth, age, bonds, deaths and divisions happen once in a generation.</p>
          {seen && <p>{PRESENTATION_ONLY_EXPLAINER}</p>}
          <Settings model={model} id="forces" />
        </div>
      )}
      {children}
    </div>
  );
}

const Chevron = ({ open }: { open: boolean }) => <i className={styles.chevron} aria-hidden="true">{open ? '▾' : '▸'}</i>;

function Step({ model, step: { phase, also }, open, next }: { model: CAModel; step: PipelineStep; open: boolean; next?: boolean }) {
  const { id, title, owner, state, why, reasons, events, short, detail } = phase, yours = owner === 'graph';
  const missing = state === 'off', diagrams = [...new Set(events.flatMap(e => e.diagrams))];
  const attrs = [...model.attributes, ...model.agentAttributes ?? []];
  return (
    <>
      {next && <Arrow />}
      <div className={`${styles.step} ${yours ? styles.yours : ''} ${open ? styles.open : ''} ${missing ? styles.missing : ''}`} data-step={id} data-state={state}>
        <div className={styles.head}>
          <button type="button" className={styles.title} aria-expanded={open} onClick={() => setPipeline({ step: open ? null : id })}>
            <Chevron open={open} /><b>{title}</b>{' '}
            {state === 'on' ? short && <span>{short}</span> : missing
              ? <span>{EXPECTED.has(id) ? 'There is none yet' : 'Not used now'}</span>
              : <span className={styles.warn}>⚠ {whyText(model, why[0]!)}</span>}
          </button>
          {state === 'on' && !short && reasons.length > 0 && <span className={styles.links}><Reasons model={model} reasons={reasons} /></span>}
          {events.length === 1 && <LinkButton onClick={() => openPart(model, events[0]!.place)} title={`Show it: ${partText(model, { node: events[0]!.type, place: events[0]!.place })}`}>Open ›</LinkButton>}
          {events.length > 1 && !open && <LinkButton onClick={() => setPipeline({ step: id })} title={events.map(e => eventText(model, e)).join('\n')}>{events.length} events ▸</LinkButton>}
          {missing && !open && <Out model={model} why={why[0]!} />}
          {diagrams.map(d => <LinkButton key={d} onClick={() => openPart(model, { diagram: d, graphs: [] })} title="Open the diagram that it runs">◉ {attrs.find(a => a.id === d)?.name}</LinkButton>)}
        </div>
        {open && (
          <div className={styles.body}>
            <p>{ABOUT[id]}</p>
            {state !== 'on' && why.map((w, i) => <p key={i} className={state === 'idle' ? styles.warn : ''}>{state === 'idle' && '⚠ '}{whyText(model, w)}. <Out model={model} why={w} /></p>)}
            {events.length > 1 && events.map((e, i) => (
              <div key={i}><LinkButton onClick={() => openPart(model, e.place)} title={`Show it: ${partText(model, { node: e.type, place: e.place })}`}>{eventText(model, e)} ›</LinkButton>{e.empty && <span className={styles.quiet}> Nothing is connected to it</span>}</div>
            ))}
            {state !== 'off' && reasons.length > 0 && <p className={styles.quiet}>Because of <Reasons model={model} reasons={reasons} /></p>}
            {state !== 'off' && detail && detail !== short && <p className={styles.quiet}>{detail[0]!.toUpperCase() + detail.slice(1)}.</p>}
            {also.length > 0 && <p className={styles.quiet}>Also here: {also.map(p => p.title.toLowerCase()).join(', ')}.</p>}
            <Settings model={model} id={id} />
          </div>
        )}
      </div>
    </>
  );
}

/** Where one changes the numbers of a step. */
function Settings({ model, id }: { model: CAModel; id: string }) {
  const agents = ['start.room', 'start.agents', 'forces', 'structural.autoBond'].includes(id) || /^agent\.(count|charge|softCollision|attraction|springs|integrate|growth|positional)$/.test(id);
  return (
    <>
      {agents && <p><LinkButton onClick={() => { openModelerPanel('properties', 'agents'); }}>Change it in Properties, Agents ›</LinkButton></p>}
      {WHERE[id] && <p className={styles.quiet}>Change it: {WHERE[id].map((w, i) => <span key={i}>{i > 0 && ', '}<WayLink model={model} way={w} /></span>)}</p>}
    </>
  );
}

function WayLink({ model, way }: { model: CAModel; way: Way }) {
  if ('rules' in way) return <LinkButton onClick={() => openScope?.(way.rules, ['root'])}>Open the rules of the {way.rules} ›</LinkButton>;
  if ('setting' in way) return <LinkButton onClick={() => showAgentSetting(model, way.setting)} title="Open Properties, Agents">Change it ›</LinkButton>;
  const go = (): void => {
    if (way.panel !== 'properties') { openModelerPanel(way.panel); return; }
    openModelerPanel('properties', way.tab);
    setTimeout(() => showSetting(way.section, way.row ?? way.name));
  };
  return <LinkButton onClick={go} title={way.panel === 'properties' ? 'Show it in Properties' : 'Open the panel'}>{way.name} ›</LinkButton>;
}

/** What to do about it. */
function Out({ model, why }: { model: CAModel; why: Why }) {
  const way = wayOut(model, why), add = whatToAdd(why);
  return <>{add && `${add}. `}{way && <WayLink model={model} way={way} />}</>;
}

const TEMPOS = { reset: 'At the start', generation: 'Every generation', event: 'Every generation', frame: 'Every picture', paint: 'When you paint' };
/** One quiet line. It opens to what each would do, and what brings it in. */
function Unused({ model, steps, open }: { model: CAModel; steps: PipelineStep[]; open: boolean }) {
  if (steps.length === 0) return null;
  return (
    <div className={styles.unused} data-unused>
      <button type="button" className={styles.title} aria-expanded={open} onClick={() => setPipeline({ unused: !open })}>
        <Chevron open={open} /><b>Not used by this model</b> {!open && <span>{steps.map(s => s.phase.title).join(' · ')}</span>}
      </button>
      {open && [...new Set(steps.map(s => TEMPOS[s.phase.tempo]))].map(tempo => (
        <div key={tempo}>
          <h4>{tempo}</h4>
          {steps.filter(s => TEMPOS[s.phase.tempo] === tempo).map(({ phase }) => (
            <p key={phase.id} data-off={phase.id}><b>{phase.title}</b> <span>{ABOUT[phase.id]}</span> {phase.why.map((w, i) => <i key={i}>{whyText(model, w)}. <Out model={model} why={w} /> </i>)}</p>
          ))}
        </div>
      ))}
    </div>
  );
}
