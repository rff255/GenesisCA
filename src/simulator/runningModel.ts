// WHICH MODEL THE SIMULATOR WORKS WITH: the last one whose rules can be compiled.
//
// While the rules have an error, the whole simulator stays with the model from before it: the
// worker, and also the sliders, the brush, the mappings, the indicators, Reset and Recompile.
// Nothing of the edited model is mixed in, as its attributes, memory and rules belong together.
// The edit that repairs the rules is then ONE step from the model that runs to the new one.
//
// A model that was just loaded has nothing from before. With an error in it, it runs as it is:
// a layer whose rules have the error does nothing.
import { useCallback, useMemo, useRef } from 'react';
import { withAgentSettings } from '../model/agentSettings';
import { withResolvedEngine } from '../model/engineResolution';
import { gpuHere, type GpuHere } from '../model/gpuAvailability';
import { applyToModel, useModel, type ModelContextValue } from '../model/ModelContext';
import type { CAModel, SettledModel } from '../model/types';
import { compileAgentGraph, compileGraph, type CompileResult } from '../modeler/vpl/compiler/compile';

type AgentCompileResult = ReturnType<typeof compileAgentGraph>;

const perModel = <T, M extends CAModel = CAModel>(make: (model: M) => T): ((model: M) => T) => {
  const kept = new WeakMap<M, { it: T }>();
  return model => {
    let hit = kept.get(model);
    if (!hit) kept.set(model, hit = { it: make(model) });
    return hit.it;
  };
};
// "Include central cell" is a schema-level flag that is compiled away before
// simulation: a neighborhood with the flag set gets [0,0] appended to its
// effective `coords`, so the worker + all three compilers (which iterate
// `coords` / read `coords.length`) treat the cell itself as a member with no
// code changes of their own. This MUST be applied as the first transform at
// every point the model is handed to the compile/sim pipeline — applying it
// per-site risks the worker's neighbor tables and the compiled `nSz_<nbr>`
// desyncing. Returns the same model reference when no neighborhood uses it.
function withEffectiveNeighborhoods(model: SettledModel): SettledModel {
  if (!model.neighborhoods.some(n => n.includeCentralCell)) return model;
  return {
    ...model,
    neighborhoods: model.neighborhoods.map(n => {
      if (!n.includeCentralCell) return n;
      // 3D Grid CA: a 3D neighbourhood carries coords3d as the source of truth
      // and a same-length 2D `coords` projection. The central cell must be
      // appended to BOTH so the stride invariant (coords.length ===
      // coords3d.length) holds. Guard against an already-listed centre.
      if (n.coords3d) {
        if (n.coords3d.some(([dr, dc, dl]) => dr === 0 && dc === 0 && dl === 0)) return n;
        return {
          ...n,
          coords: [...n.coords, [0, 0] as [number, number]],
          coords3d: [...n.coords3d, [0, 0, 0] as [number, number, number]],
        };
      }
      // Guard against a hand-edited file that already lists [0,0] — never
      // double-count the central cell.
      if (n.coords.some(([r, c]) => r === 0 && c === 0)) return n;
      return { ...n, coords: [...n.coords, [0, 0] as [number, number]] };
    }),
  };
}

const pipelineModel = (gpu: GpuHere) => {
  const of = perModel<SettledModel, SettledModel>(model => withResolvedEngine(withEffectiveNeighborhoods(model), gpu));
  return (model: CAModel): SettledModel => of(withAgentSettings(model));
};
const pipelineModels: Record<GpuHere, (model: CAModel) => SettledModel> = { all: pipelineModel('all'), agents: pipelineModel('agents'), none: pipelineModel('none') };

/** The model as the compilers and the worker get it. */
export const withPipelineModel = (model: CAModel): SettledModel => pipelineModels[gpuHere()](model);

const failed = (e: unknown): string => `Compile failed: ${String((e as Error)?.message || e)}`;

/** The JavaScript of the cells' rules, guarded: a graph with references that lead nowhere is
 *  allowed (paste from another model, a macro from a file), and a throw in an effect would take
 *  the whole app away. */
export const compileCells = perModel((m): CompileResult => {
  try { return compileGraph(m.graphNodes, m.graphEdges, m); } catch (e) {
    return { stepCode: '', initCode: '', gridInitCode: '', gridPeriodicCodes: [], inputColorCodes: [], outputMappingCodes: [], stopMessages: [], error: failed(e) };
  }
});
/** The same for the agents. Their stop messages come after those of the cells. */
export const compileAgents = perModel((m): AgentCompileResult => {
  try { return compileAgentGraph(m.agentGraphNodes ?? [], m.agentGraphEdges ?? [], m, compileCells(m).stopMessages.length); } catch (e) {
    return { behaviourCode: '', initCode: '', periodicCodes: [], divisionCode: '', stopMessages: [], outputMappingCodes: [], inputMappingCodes: [], dividePartitions: [], error: failed(e) };
  }
});

/** What is wrong with the rules, of the layers that the model has. */
export function ruleErrorOf(model: CAModel): string {
  const m = withPipelineModel(model);
  const cells = m.topologyMode?.gridCells !== false ? compileCells(m).error : '';
  const agents = m.topologyMode?.agents ? compileAgents(m).error : '';
  return [cells, agents && `[agents] ${agents}`].filter(Boolean).join('\n');
}

export interface RunningModel extends Pick<ModelContextValue, 'modelVersion' | 'travels' | 'addPreset' | 'duplicatePreset' | 'deletePreset' | 'updatePreset' | 'reorderPresets' | 'setSimulationState' | 'updateProperties' | 'updateAttribute' | 'updateIndicator'> {
  model: SettledModel;
  /** The edited model and its error, while an earlier one runs instead of it. */
  unfinished: { model: CAModel; error: string } | null;
}

/** `useModel` for the simulator. */
export function useRunningModel(): RunningModel {
  const ctx = useModel();
  const { model: edited, modelVersion } = ctx;
  const error = useMemo(() => ruleErrorOf(edited), [edited]);
  const good = useRef<{ model: CAModel; version: number } | null>(null);
  if (!error) good.current = { model: edited, version: modelVersion };
  const held = error && good.current?.version === modelVersion ? good.current.model : null;

  // Presets and the saved board are no part of the rules.
  const { presets, simulationState } = edited, rules = held ?? edited;
  const model = useMemo(
    () => withAgentSettings(rules.presets === presets && rules.simulationState === simulationState ? rules : { ...rules, presets, simulationState }),
    [rules, presets, simulationState],
  );

  // What the simulator itself changes goes into both.
  const here = useCallback((action: Parameters<typeof applyToModel>[1]) => {
    if (good.current) good.current = { ...good.current, model: applyToModel(good.current.model, action) };
  }, []);
  const { updateProperties: properties, updateAttribute: attribute, updateIndicator: indicator } = ctx;
  const holding = useRef(false);
  holding.current = !!held;
  const updateProperties = useCallback<typeof properties>(changes => {
    if (holding.current) here({ type: 'UPDATE_PROPERTIES', changes });
    properties(changes);
  }, [here, properties]);
  const updateAttribute = useCallback<typeof attribute>((id, changes) => {
    if (holding.current) here({ type: 'UPDATE_ATTRIBUTE', id, changes });
    attribute(id, changes);
  }, [here, attribute]);
  const updateIndicator = useCallback<typeof indicator>((id, changes) => {
    if (holding.current) here({ type: 'UPDATE_INDICATOR', id, changes });
    indicator(id, changes);
  }, [here, indicator]);

  const unfinished = useMemo(() => (held ? { model: edited, error } : null), [held, edited, error]);
  return { ...ctx, model, unfinished, updateProperties, updateAttribute, updateIndicator };
}
