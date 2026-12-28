import type { ReactElement } from 'react';
import styles from './ActivityBar.module.css';

export type RightPanelId = 'explorer' | 'palette' | 'diagram';

/** Which of the right tabs the user has open. Palette and Diagram share one place: a state
 *  diagram takes no nodes, so its own tab stands there while it is on the canvas. Each keeps
 *  its own yes or no, so leaving the diagram brings back what was open before. */
export interface RightTabs {
  explorer: boolean;
  palette: boolean;
  diagram: boolean;
}
export const NO_RIGHT_TABS: RightTabs = { explorer: false, palette: false, diagram: false };
/** The tab beside Explorer. */
export const secondTab = (inDiagram: boolean): 'palette' | 'diagram' => (inDiagram ? 'diagram' : 'palette');
export const shownTab = (tabs: RightTabs, inDiagram: boolean): RightPanelId | null => {
  const second = secondTab(inDiagram);
  return tabs.explorer ? 'explorer' : tabs[second] ? second : null;
};

interface RightActivityBarProps {
  activePanel: RightPanelId | null;
  onTogglePanel: (panel: RightPanelId) => void;
  /** A state diagram is on the canvas. */
  inDiagram: boolean;
}

const allPanels: Array<{ id: RightPanelId; label: string; icon: ReactElement }> = [
  {
    id: 'explorer',
    label: 'Node Explorer',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
    ),
  },
  {
    id: 'palette',
    label: 'Palette',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <line x1="17.5" y1="14" x2="17.5" y2="21" />
        <line x1="14" y1="17.5" x2="21" y2="17.5" />
      </svg>
    ),
  },
  {
    id: 'diagram',
    label: 'Diagram',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="10" height="7" rx="2.5" />
        <rect x="12" y="14" width="10" height="7" rx="2.5" />
        <path d="M7 10v7.5h4.5" />
        <path d="M9 15l2.5 2.5L9 20" />
      </svg>
    ),
  },
];

export function RightActivityBar({ activePanel, onTogglePanel, inDiagram }: RightActivityBarProps) {
  const panels = allPanels.filter(p => p.id === 'explorer' || p.id === secondTab(inDiagram));
  return (
    <div className={styles.activityBar}>
      {panels.map(({ id, label, icon }) => (
        <button
          key={id}
          className={`${styles.button} ${activePanel === id ? styles.buttonActive : ''}`}
          onClick={() => onTogglePanel(id)}
          title={label}
          aria-label={label}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}
