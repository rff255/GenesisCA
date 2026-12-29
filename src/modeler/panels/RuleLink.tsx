import { createContext, useContext, useState } from 'react';
import { rulesOf } from '../../model/diagramEdits';
import type { Why } from '../../model/agentEffects';
import type { AgentReason } from '../../model/agentSettings';
import { partName, partText, PHYSICS_NAME } from '../../model/ruleNames';
import type { RulePlace } from '../../model/ruleScan';
import type { CAModel } from '../../model/types';
import { getLiveShown } from '../../live/liveState';
import { select } from '../stateMachine/diagramSelection';
import { diagramScopeId, openScope } from '../vpl/graphState';
import { LinkButton, openModelerPanel, showSetting, SubBlock } from './propertiesWidgets';

/** Go to it: the graph it is in, with the node or the arrow selected and in view. */
export function openPart(model: CAModel, { rules, diagram, arrow, graphs, node }: RulePlace): void {
  const open = (): void => {
    openScope?.(diagram ? rulesOf(model, diagram) : rules ?? 'agents', ['root', ...(diagram ? [diagramScopeId(diagram)] : []), ...graphs], node);
    if (diagram && arrow) select(diagram, [arrow], { reveal: true });
  };
  if (!getLiveShown()) { open(); return; }
  openModelerPanel(null); // as `openDiagram` does: half a window has no room for both
  setTimeout(open);
}

/** Show a setting of the agents that another row of Properties › Agents names. */
function showRow(_model: CAModel, row: string): void {
  showSetting(row === 'momentum' ? 'agents.motion' : row === 'maxBonds' ? 'agents.limits' : 'agents.physics', row);
}
/** Where the rows of the settings stand. */
export interface SettingsPlace {
  /** Where a link to a setting goes: the pipeline opens the step that has it. */
  goTo: (model: CAModel, row: string) => void;
  /** This choice can move the setting to another step: keep the focus on it. */
  follow?: (row: string) => void;
  /** The step around the rows says why it does nothing, so they need not. */
  said?: readonly Why[];
}
export const SettingsAt = createContext<SettingsPlace>({ goTo: showRow });

function ReasonLink({ model, reason, full = false }: { model: CAModel; reason: AgentReason; full?: boolean }) {
  const { goTo } = useContext(SettingsAt);
  if ('physics' in reason) return <LinkButton onClick={() => goTo(model, reason.physics)} title="Show it">{PHYSICS_NAME[reason.physics]} ›</LinkButton>;
  const text = partText(model, reason);
  return <LinkButton onClick={() => openPart(model, reason.place)} title={`Show it: ${text}`}>{full ? text : partName(model, reason)} ›</LinkButton>;
}

/** "Apply Force › and 2 more", each a link. The others come with a click. */
export function Reasons({ model, reasons }: { model: CAModel; reasons: readonly AgentReason[] }) {
  const [open, setOpen] = useState(false);
  const [first, ...others] = reasons;
  if (!first) return null;
  return (
    <>
      <ReasonLink model={model} reason={first} full={open} />
      {others.length > 0 && <> and <LinkButton onClick={() => setOpen(!open)} title={open ? 'Show only the first' : others.map(r => `• ${'physics' in r ? PHYSICS_NAME[r.physics] : partText(model, r)}`).join('\n')}>{others.length} more {open ? '▾' : '▸'}</LinkButton></>}
      {open && others.length > 0 && <SubBlock>{others.map((r, i) => <div key={i}><ReasonLink model={model} reason={r} full /></div>)}</SubBlock>}
    </>
  );
}
