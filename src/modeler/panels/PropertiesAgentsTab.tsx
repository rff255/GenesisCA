import { useModel } from '../../model/ModelContext';
import { agentSettings } from '../../model/agentSettings';
import { AgentRulesSection } from './AgentRulesSection';
import { AttractionRow, ChargeRow, CollisionRow, Numbers, SeedRows, SpringsRow } from './AgentSettingRows';
import { Section } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * Properties › Agents, while the model has agents: what the rules use (AgentRulesSection), the
 * physics one can add to them, how agents move, how they start, and limits. The rows are those of
 * AgentSettingRows.tsx, and `Numbers` puts each number below what reads it.
 */
export function PropertiesAgentsTab() {
  const { model } = useModel();
  return (
    <>
      <AgentRulesSection model={model} />

      <Section id="agents.physics" title="Physics you can add">
        <div className={styles.fieldGroup}>
          <CollisionRow />
          <AttractionRow />
          <ChargeRow />
          <SpringsRow />
        </div>
      </Section>

      {agentSettings(model).motion.value !== 'static' && (
        <Section id="agents.motion" title="How they move">
          <div className={styles.fieldGroup}><Numbers of="agent.integrate" /></div>
        </Section>
      )}

      <Section id="agents.start" title="Start" startsClosed>
        <div className={styles.fieldGroup}><SeedRows /></div>
      </Section>

      <Section id="agents.limits" title="Limits and solver" startsClosed>
        <div className={styles.fieldGroup}><Numbers of="start.room" /><Numbers of="forces" /></div>
      </Section>
    </>
  );
}
