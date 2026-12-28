import type { PanelId } from './ActivityBar';
import type { RightTabs } from './RightActivityBar';
import type { PropertiesTab } from './panels/propertiesWidgets';

// Module-level snapshot of the ModelerView's panel/selection UI state. ModelerView
// is conditionally rendered in App.tsx (unmounted whenever the user switches to the
// Simulator or another top-level tab), which would otherwise reset every panel
// choice on return. ModelerView seeds its useState from this snapshot on mount and
// writes through on change, so the modeler layout — which left tab is focused, which
// side panels are open, and which item is being edited in each — survives a round
// trip through the Simulator. Same approach graphState.ts uses for the graph
// viewport/scope. In-memory only: resets on a full page reload, like the rest of the
// modeler session state.
export const modelerUiState: {
  activePanel: PanelId | null;
  rightTabs: RightTabs;
  lastLeftPanel: PanelId;
  /** The right tab used last: Explorer, or the one beside it. */
  lastRightIsExplorer: boolean;
  selectedByPanel: Partial<Record<PanelId, string | null>>;
  /** Which rule graph the editor is showing (Cells / Agents / Overseer).
   *  Persists across a Modeler↔Simulator round-trip (GraphEditor unmounts and
   *  reseeds from here). Macro navigation does NOT reset it (entering a macro
   *  from the Agents graph returns to the Agents graph). */
  activeGraph: 'cells' | 'agents' | 'overseer';
  /** Which Properties sub-tab (Setup / Execution / Agents / Diagnostics) is
   *  showing — the panel is rebuilt on every mount, so it lives here. */
  propertiesTab: PropertiesTab;
} = {
  activePanel: 'properties',
  // What is selected on a state diagram is edited in its panel, so that one starts open.
  rightTabs: { explorer: false, palette: false, diagram: true },
  lastLeftPanel: 'properties',
  lastRightIsExplorer: false,
  selectedByPanel: {},
  activeGraph: 'cells',
  propertiesTab: 'setup',
};
