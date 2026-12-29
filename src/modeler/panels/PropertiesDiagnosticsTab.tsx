import { useMemo } from 'react';
import { useModel } from '../../model/ModelContext';
import type { CAModel } from '../../model/types';
import { REPRODUCIBILITY_LABEL } from '../../model/reproducibility';
import {
  diagnoseTargets, ENGINE_LABEL, REASON_CLASS_TAG, REASON_CLASS_TITLE,
  type Reason, type ReasonClass,
} from '../../model/targetDiagnosis';
import { reasonNames, whyText } from '../../model/ruleNames';
import { useGpuHere } from '../../model/useGpuHere';
import {
  describeGenerationPipeline, describePipelineGroups, TEMPO_LABEL, type PipelinePhase,
} from '../../model/generationPipeline';
import {
  analyzeGeometryTaint, PRESENTATION_ONLY_LABEL, PRESENTATION_ONLY_EXPLAINER,
  GEOMETRY_PROMOTED_EXPLAINER,
} from '../vpl/compiler/geometryTaint';
import { estimateAgentFootprint } from '../../model/agentCapabilities';
import { withAgentSettings } from '../../model/agentSettings';
import { setPipeline } from '../pipeline/pipelineState';
import { Section, CopyButton, Hint, LinkButton } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * Properties › Diagnostics — READ-ONLY. "What will actually run?" The
 * Compatibility readout (C1), a link to the pipeline and the per-agent
 * footprint. Nothing here edits the model; every fact comes from the function
 * that ENFORCES it (`diagnoseTargets`, `describeGenerationPipeline`,
 * `estimateAgentFootprint`), so the readouts cannot drift from the engine.
 *
 * The two readout blocks are moved VERBATIM from the pre-refactor Properties
 * panel (their dense chip styling was designed with the C1/C2 phases and is
 * deliberately kept as-is); the tab only re-homes them.
 */

// verdict comes from `diagnoseTargets`, which calls the REAL gates — so this can
// never drift from what the engine does. Read-only: it explains the radios
// above, it never blocks a choice.
const REASON_CLASS_COLOR: Record<ReasonClass, string> = {
  semantics: '#e0605a', reproducibility: '#5aa9e0', fastpath: '#8a8f99', capacity: '#e0a050',
};

function ReasonLine({ reason }: { reason: Reason }) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: '0.62rem', color: '#b9bdc5' }}>
      <span
        title={REASON_CLASS_TITLE[reason.class]}
        style={{
          flex: '0 0 auto', fontSize: '0.54rem', fontWeight: 700, lineHeight: 1.35, marginTop: 1,
          padding: '0 3px', borderRadius: 3, border: `1px solid ${REASON_CLASS_COLOR[reason.class]}`,
          color: REASON_CLASS_COLOR[reason.class],
        }}
      >{REASON_CLASS_TAG[reason.class]}</span>
      <span>{reason.text}</span>
    </div>
  );
}

const COMPAT_LEGEND =
  'Legend: S semantics (the engine cannot express it) · R reproducibility (runs, not bit-reproducibly) · '
  + 'F fast path (same results, different speed) · C capacity (a limit with a number).';

/** The Compatibility section as clean plain text — the copy-button counterpart
 *  of `CompatibilityBlock`, built from the SAME `diagnoseTargets` /
 *  `analyzeGeometryTaint` results (kept directly beside it so a change to one
 *  is a change under the other's nose). Called on click only. */
function compatibilityToText(model: CAModel): string {
  const diagnosis = diagnoseTargets(model);
  const out: string[] = [];
  out.push(`Compatibility — ${model.properties.name || 'Untitled Model'}`);
  out.push(`Reproducibility contract: ${REPRODUCIBILITY_LABEL[diagnosis.contract]}`);
  for (const layer of diagnosis.layers) {
    out.push('');
    const status = layer.requested === layer.resolved
      ? `${layer.selected === 'auto' ? 'Auto → ' : ''}running ${ENGINE_LABEL[layer.resolved]}`
      : `requested ${ENGINE_LABEL[layer.requested]} → running ${ENGINE_LABEL[layer.resolved]}`;
    out.push(`${layer.label.toUpperCase()} — ${status}`);
    for (const v of layer.verdicts) {
      out.push(`  ${v.ok ? '✓' : '✗'} ${ENGINE_LABEL[v.engine]}${v.engine === layer.resolved ? '  (running)' : ''}`);
      for (const r of [...v.blockers, ...v.notes]) {
        out.push(`      [${REASON_CLASS_TAG[r.class]}] ${r.text}`);
      }
    }
    if (layer.contractViolation) out.push(`  ⚠ Contract: ${layer.contractViolation.text}`);
  }
  const taint = analyzeGeometryTaint(model);
  if (taint.says) {
    const eye = taint.says === 'eye';
    out.push('');
    out.push(`${eye ? 'Layout is presentation' : 'Layout is part of your rule'} — `
      + (eye ? PRESENTATION_ONLY_EXPLAINER : GEOMETRY_PROMOTED_EXPLAINER));
    if (!eye && taint.witness) out.push(`  e.g. ${taint.witness.summary}`);
  }
  out.push('');
  out.push(COMPAT_LEGEND);
  out.push('Computed from the same checks the compilers enforce.');
  return out.join('\n');
}

function CompatibilityBlock({ model }: { model: CAModel }) {
  // The agent gates flatten the agent graph, so memoise on the model.
  const gpu = useGpuHere();
  const diagnosis = useMemo(() => { void gpu; return diagnoseTargets(model); }, [model, gpu]);
  if (diagnosis.layers.length === 0) return null;
  return (
    <div className={`${styles.fieldGroup} ${styles.selectableText}`}>
      {diagnosis.layers.map(layer => (
        <div key={layer.layer} style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 4 }}>
            <span style={{ fontSize: '0.6rem', color: '#b58fd6', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{layer.label}</span>
            {/* C5 — the declared contract, right where the engine outcome is
                stated: these two lines are one sentence ("Exact, running WASM"). */}
            <span style={{
              marginRight: 'auto', fontSize: '0.54rem', fontWeight: 700, padding: '0 5px', borderRadius: 8,
              border: `1px solid ${diagnosis.contract === 'exact' ? 'rgba(92,191,122,.4)' : 'rgba(90,169,224,.4)'}`,
              color: diagnosis.contract === 'exact' ? '#5cbf7a' : '#5aa9e0', whiteSpace: 'nowrap',
            }} title="The model's declared reproducibility contract (Properties → Execution).">
              {REPRODUCIBILITY_LABEL[diagnosis.contract]}
            </span>
            <span style={{ fontSize: '0.62rem', color: layer.demotionReason ? '#e0a050' : '#888' }}>
              {/* C4 — name the SELECTION as well as the outcome, so "Auto" is
                  never mistaken for an engine of its own. */}
              {layer.requested === layer.resolved
                ? <>{layer.selected === 'auto' && <span style={{ color: '#5cbf7a' }}>Auto → </span>}running <b style={{ color: '#ddd' }}>{ENGINE_LABEL[layer.resolved]}</b></>
                : <>requested <b>{ENGINE_LABEL[layer.requested]}</b> → running <b>{ENGINE_LABEL[layer.resolved]}</b></>}
            </span>
          </div>
          {layer.verdicts.map(v => (
            <div key={v.engine} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', padding: '4px 0', borderTop: '1px solid #22252c' }}>
              <span style={{ flex: '0 0 12px', textAlign: 'center', fontWeight: 700, fontSize: '0.72rem', lineHeight: 1.5, color: v.ok ? '#5cc27a' : '#e0605a' }}>
                {v.ok ? '✓' : '✗'}
              </span>
              <span style={{ flex: '0 0 92px', fontSize: '0.66rem', color: '#ddd' }}>
                {ENGINE_LABEL[v.engine]}
                {v.engine === layer.resolved && <span style={{ display: 'block', color: '#888', fontSize: '0.58rem' }}>running</span>}
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                {v.blockers.map((r, i) => <ReasonLine key={`b${i}`} reason={r} />)}
                {v.notes.map((r, i) => <ReasonLine key={`n${i}`} reason={r} />)}
              </span>
            </div>
          ))}
          {/* C5 — the layer-level amber line: the engine that IS running cannot
              honour the declared contract. Never a blocker (it runs) — a
              mismatch between what the model claims and what it delivers. */}
          {layer.contractViolation && (
            <div style={{
              marginTop: 5, fontSize: '0.62rem', color: '#e8c08a', background: 'rgba(224,160,80,.09)',
              border: '1px solid rgba(224,160,80,.4)', borderRadius: 5, padding: '5px 8px',
            }}>⚠ <b>Contract:</b> {layer.contractViolation.text}</div>
          )}
        </div>
      ))}
      <GeometryTaintNote model={model} />
      <span style={{ color: '#777', fontSize: '0.58rem', display: 'block', fontStyle: 'italic', borderTop: '1px solid #22252c', paddingTop: 6 }}>
        <b>S</b> semantics (the engine cannot express it) · <b>R</b> reproducibility (runs, not bit-reproducibly) ·
        {' '}<b>F</b> fast path (same results, different speed) · <b>C</b> capacity (a limit with a number).
        Computed from the same checks the compilers enforce. See Help → Engines and speed.
      </span>
    </div>
  );
}

// --- C8 (P9) — is the layout presentation, or part of the rule? -------------
// Deliberately NOT styled as a warning in either state. P9 is a GRANT OF
// FREEDOMS: reading a position is a PROMOTION (the layout physics become part of
// what the simulation computes), not a defect. So the presentational case is
// green + informative and the promoted case is plain grey with its witness.
function GeometryTaintNote({ model }: { model: CAModel }) {
  // The analyzer flattens the agent graph (macros + reroutes), so memoise it on
  // the model exactly like the gates above.
  const taint = useMemo(() => analyzeGeometryTaint(model), [model]);
  if (!taint.says) return null; // no agents, or agents that only move
  const good = taint.says === 'eye';
  return (
    <div style={{
      marginTop: 4, marginBottom: 8, fontSize: '0.62rem', borderRadius: 5, padding: '5px 8px',
      color: good ? '#a8d8b4' : '#b9bdc5',
      background: good ? 'rgba(92,191,122,.08)' : 'rgba(255,255,255,.03)',
      border: `1px solid ${good ? 'rgba(92,191,122,.35)' : '#2a2e36'}`,
    }}>
      <b style={{ color: good ? '#5cbf7a' : '#dfe2e8' }}>
        {good ? 'Layout is presentation' : 'Layout is part of your rule'}
      </b>{' — '}
      {good ? PRESENTATION_ONLY_EXPLAINER : GEOMETRY_PROMOTED_EXPLAINER}
      {!good && taint.witness && (
        <span style={{ display: 'block', marginTop: 3, color: '#8a8f99' }}>
          e.g. <span style={{ color: '#aeb3bc' }}>{taint.witness.summary}</span>
        </span>
      )}
    </div>
  );
}

// --- The list of generationPipeline.ts as text, for a report. On the screen it is the tab Pipeline.
/** What is said below a step: why it does nothing, or what it does and what it is there for. */
function phaseNotes(model: CAModel, { state, why, reasons, detail }: PipelinePhase): string[] {
  const whys = why.map(w => whyText(model, w)).join('. ');
  if (state === 'off') return [`off: ${whys}`];
  return [...(state === 'idle' ? [`does nothing now: ${whys}`] : []), ...(detail ? [detail] : []), ...(reasons.length > 0 ? [`because of ${reasonNames(model, reasons)}`] : [])];
}

/** Every phase, also those that the tab tells inside another step. What is done again in each
 *  round stands under a line of its own, further in. Called on click only. */
function pipelineToText(model: CAModel): string {
  const phases = describeGenerationPipeline(model);
  const groups = describePipelineGroups(model);
  const out: string[] = [];
  out.push(`Generation Pipeline — ${model.properties.name || 'Untitled Model'}`);
  out.push('Legend: [graph] = your graph · [engine] = the engine · "off" = this model does not have it.');
  out.push('');
  let lastGroup: PipelinePhase['group'];
  let n = 0;
  let anyPresentation = false;
  for (const p of phases) {
    if (p.group !== lastGroup) {
      if (p.group) {
        const g = groups[p.group];
        out.push(`  -- ${g.title} (${g.detail}) --`);
      }
      lastGroup = p.group;
    }
    const pad = p.group ? '    ' : '  ';
    const tags = `(${TEMPO_LABEL[p.tempo]})${p.presentation ? '  [presentation]' : ''}`;
    if (p.presentation) anyPresentation = true;
    out.push(`${pad}${String(++n).padStart(2, ' ')}. ${p.owner === 'graph' ? '[graph] ' : '[engine]'} ${p.title}  ${tags}`);
    for (const note of phaseNotes(model, p)) out.push(`${pad}      ${note}`);
  }
  out.push('');
  if (anyPresentation) out.push(`[presentation] = ${PRESENTATION_ONLY_LABEL}. ${PRESENTATION_ONLY_EXPLAINER}`);
  return out.join('\n');
}

// --- Per-agent footprint (moved out of the capability section) --------------
function FootprintBlock({ model }: { model: CAModel }) {
  const footprint = useMemo(() => estimateAgentFootprint(withAgentSettings(model)), [model]);
  return (
    <div className={styles.fieldGroup}>
      <div className={styles.rowSplit}>
        <span className={styles.rowLabel}>Bytes per agent</span>
        <b style={{ color: 'var(--color-accent)' }}>≈ {footprint.bytesPerAgent} B</b>
      </div>
      {footprint.groups.map((g, i) => (
        <div key={i} className={styles.rowSplit}>
          <span className={`${styles.rowLabel} ${g.core ? styles.rowLabelMuted : ''}`}>{g.label}</span>
          <span className={styles.rowLabelMuted}>{g.bytes} B</span>
        </div>
      ))}
      <Hint>The engine only makes room for what your rules and the physics use.</Hint>
    </div>
  );
}

export function PropertiesDiagnosticsTab() {
  const { model } = useModel();
  const agentsOn = !!model.topologyMode?.agents;
  return (
    <>
      {/* C1 (P2) — which engines this model can use, and why not the others. */}
      <Section
        id="compatibility"
        title="Compatibility"
        action={<CopyButton title="Copy the whole compatibility report as plain text" getText={() => compatibilityToText(model)} />}
      >
        <CompatibilityBlock model={model} />
      </Section>
      {/* C2 (P3) — what actually happens each generation for THIS model. */}
      <Section
        id="pipeline"
        title="One generation"
        action={<CopyButton title="Copy the whole list as plain text" getText={() => pipelineToText(model)} />}
      >
        <Hint>In order, with your rules and what the engine does: <LinkButton onClick={() => setPipeline({ open: true })} title="The tab Pipeline over the graph">Open the pipeline ›</LinkButton></Hint>
      </Section>
      {agentsOn && (
        <Section id="diag.footprint" title="Per-agent footprint">
          <FootprintBlock model={model} />
        </Section>
      )}
    </>
  );
}
