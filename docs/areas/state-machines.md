# State machines

> Area doc for **GenesisCA**. A tag attribute (of the cells, of the agents or of the model) can carry a **state
> diagram**: its options are states, states sit in groups, arrows lead from one to another, and
> attributes can belong to some states. This doc covers what a diagram means, how it becomes ordinary
> nodes before any compiler sees it, and the editor that draws it.
>
> **Also read** — a change here usually reaches [`help.md`](help.md) (text and pictures of what changes on the screen) · [`cell-features.md`](cell-features.md) (attributes that belong to a tag) ·
> [`compiler-core.md`](compiler-core.md) · [`agent-compilers.md`](agent-compilers.md) (lists of agents) ·
> [`macros.md`](macros.md) (the graphs a diagram owns are `MacroDef`s) · [`modeler-ui.md`](modeler-ui.md) (tag option edits, undo, the canvas) ·
> [`io-and-formats.md`](io-and-formats.md) (what loading repairs) · [`rule-trace.md`](rule-trace.md) § *State machines* · [`testing-harnesses.md`](testing-harnesses.md).
> Keep following those onward until a pass turns up nothing new; the reading is not done at the first
> doc that answers your question. See *Read to CLOSURE, not to the first hit* in `../../CLAUDE.md`.
>
> **Paths here are repo-root-relative** (e.g. `src/model/stateMachine.ts`). Read them from the repository
> root; they will not resolve as links from this directory.

**Contents**

- What a diagram is, and what one run does
- The schema
- From diagram to nodes (`stateMachines.ts`)
- What is refused, and the list of problems
- Editing: pure functions, one history
- Deleting
- Copies, macro files, damaged files
- The editor on screen
- In Live: counts, trace, breakpoints
- Traps
- Tests
- Whole-model machines

---

## What a diagram is, and what one run does

A **state** is one option of the tag; the tag's stored number says which. A **group** is a set of states and stores nothing. Parallel states are two tags with two diagrams. There is no built-in time: count generations in an attribute. A diagram does nothing until a **Run State Machine** node runs it.

One run, for one cell or agent:

1. The state is read once.
2. Arrows are tested: those of the outermost group first, inwards, then the state's own; arrows with the same start in the order of the list. The first that fires wins. With several exits, the check says which.
3. **None fires**: "while here" runs, outermost group first.
4. **One fires**: what only the new state has gets its default → "leave" (inside out) → the arrow's action → what only the old state had gets its default → the new state is stored → "enter" (outside in). What both have is kept. Only groups that are really left or entered run theirs.

An arrow to a **group** arrives at the group's start state (`initialStateId`, else its first state). A **self-arrow** leaves and enters. Something else that writes the tag (Set Attribute, the brush, another agent) runs no enter and no leave.

**A stored number that is no state does nothing**: no arrow, no action, no error, the flow goes on. Deleting a state converts no board (the user's decision).

**When divided** (agents): Run State Machine under the Division Event tests no arrow. It runs only the "when divided" actions, outer groups first, once per daughter.

## The schema

[types.ts](src/model/types.ts): `Attribute.diagram?: StateDiagram { states, groups, arrows, comments?, colorsOf? }`.

- ⚠ `states` is **parallel to `tagOptions`**: `states[i]` is option `i` and the option's text is its name. Everything else names a state by `id`, which a rename or a reorder never changes. Every edit of the options goes through `applyTagOptionsEdit` ([tagOptionCascade.ts](src/model/tagOptionCascade.ts)), which moves the diagram along (`followTagOptionsInDiagrams`).
- ⚠ No array in here may be called `nodes`, `edges` or `coords`: the file writer formats arrays by those names.
- An arrow's `check` is `always`, a `formula` with named inputs, or `graph`. `DiagramTest.value` holds a tag option by POSITION, so it is a holder in tagOptionCascade.ts.
- **Owned graphs**: a check graph, an action, and the four rules of a state are `MacroDef`s with an `owner { attributeId, elementId, role }`. They have no instances and are never a macro in the palette. The flow input is called `do`; a check has one output per exit, whose `portId` is the exit's id: a flow (first one reached wins) or a yes/no value (first true one wins).
- **Comments** (`DiagramComment`) are text for the reader. No compiler looks at them, and the list is absent when there is none. Which group one is in is not stored: the middle of its box decides (`commentsIn`), and it moves with that group. A group does not grow for a comment.
- **Colours of states** are for the reader too. A state has its own (`color`), or none, which is the start; or the diagram follows a view, a linked mapping of this tag (`colorsOf`). ⚠ Read them through `stateColors` ([stateColors.ts](src/model/stateColors.ts)): it checks that the view is still there and still paints this tag, so nothing has to be cleaned up when a view changes or goes. A copy of the diagram keeps the states' colours and not `colorsOf`: that view paints the original. Plan: `docs/PLAN_STATE_COLOURS.md`.
- An attribute belongs to states through `parentAttributeId` + `parentValues` (options) + `parentGroups` (group ids). See [`cell-features.md`](cell-features.md) § *Attributes that belong to states*.

## From diagram to nodes (`stateMachines.ts`)

`withStateMachines` ([stateMachines.ts](src/modeler/vpl/compiler/stateMachines.ts)) rewrites a graph BEFORE `expandMacros`, in all six front-ends. **No engine knows about state machines**, so JS, WebAssembly and WebGPU, cells and agents, 2D and 3D, synchronous and asynchronous all follow. Nothing generated is ever saved.

- **One exception, on purpose:** how far rules look for agents ([searchRadii.ts](src/model/searchRadii.ts), through [ruleScan.ts](src/model/ruleScan.ts)) and what the settings of the agents follow from ([agentSettings.ts](src/model/agentSettings.ts), with the fields and the bond queue in memory) read diagrams as drawn. With an error in it a diagram becomes no nodes at all, and all of these would jump while somebody types.
- ⚠ **Anything that looks inside a graph before it is compiled must look at `stateMachineView(model)`** ([graphScans.ts](src/modeler/vpl/compiler/graphScans.ts)), or it misses what a machine contains (a profile completed from an old file, engine choice, division, geometry taint, glyphs).
- Lowering a lowered model changes nothing. Keep it so: Diagnostics does it, and it once froze the window.
- Each owned graph is placed exactly ONCE. A check of a group is not copied into every state: WebGPU has few neighbour lists, and code size stays linear.
- **A drawn check and a formula must write the same question as the same nodes**, or it is asked twice: equal nodes are merged, whichever arrow they come from. A neighbour count that compared with a number in the one and with a tag option in the other cost Kelp War - State Machine 20 to 40 % of its speed.
- Every state is matched by its number. Never give a Switch here a default, or a group a test shorter than its list: a number that is no state must match nothing.
- Lists of agents are shared between blocks that never run together (`listSlots.ts`, [`agent-compilers.md`](agent-compilers.md)).
- **"Open as graph" uses the lowering's own formula code** (`formulaAsGraph` → `formulaNodes`), so graph and formula cannot disagree. Section I of the harness runs both.

## What is refused, and the list of problems

`failAt` names the element an error is about (`MachineProblem.at`). The lowering that the compilers call stops at the first error; `machineErrors` runs **the same lowering** and goes on collecting, so the editor has no second set of rules. `machineProblems` ([machineProblems.ts](src/modeler/vpl/compiler/machineProblems.ts)) adds what is allowed but surely not meant (a state nothing leads to, an arrow after an "always", a state without the attribute its rule uses, a diagram no node runs).

- `ALLOWED_IN_CHECK` is an **allowlist**: a check only reads. A new node is refused in a check until somebody adds it; the harness fails when a node that only reads is missing.
- `NEEDS_THE_STEP.division` ([agentAbi.ts](src/modeler/vpl/compiler/agentAbi.ts)) lists what the Division Event cannot do: forces, and creating, dividing or killing agents. The editor and the compiler read the same list. The harness runs every agent node there.
- A new arrow has **no condition yet**. That is an error, never an arrow that always fires.
- Run State Machine works under Generation Step, Behavior Step, Agent Periodic Step and Division Event only, that of a machine of the model under a Grid or Population Periodic Event only; a machine cannot run itself.

## Editing: pure functions, one history

[diagramEdits.ts](src/model/diagramEdits.ts) has every edit as `model → model`. The editor passes them to `editModel` (ModelContext). An edit that changes nothing returns the SAME model, which is how `editModel` knows not to make an undo step. To do two things in one step, call one on the result of the other.

**One history** ([graphHistory.ts](src/modeler/vpl/graphHistory.ts)) for the rules, every macro, diagrams and owned graphs, on both tabs. An entry has a `Place` (tab + scope), and undo goes there first.

- A `graph` entry is one graph before a change on the canvas; a `model` entry is the model before and after an edit.
- ⚠ Undo does not put the old model back: `revertEdit` ([revertEdit.ts](src/model/revertEdit.ts)) takes only what the edit changed out of the model of NOW, because side panels change it without a history entry.
- ⚠ An edit that is not recorded but rewrites graphs (a tag option deleted in the attribute panel of a tag without a diagram) must be replayed in the entries (`replayInHistory`), or undo brings old option positions back.
- Attribute panel edits, duplicating included, are recorded only for attributes that have a diagram or belong to one.
- A canvas change that also adds or removes macros (paste, Create Macro, Undo Macro, import, Make Independent) is ONE entry: the reducer's `joinSnapshot` puts the model edit into the snapshot just pushed. So push the snapshot FIRST (`takeSnapshot` in graphState.ts for code outside GraphEditor).

## Deleting

`deleteElements` removes states, groups and arrows with all that only they had: arrows, exits, owned graphs. Deleting a group keeps what is inside; its attributes go to its direct content. Nodes that named a deleted state become unset and say so.

[deletion.ts](src/model/deletion.ts) writes the text of the dialog by **doing the deletion on the side and comparing the two models**, so the list cannot differ from what happens. Every way to delete goes through `useAskedDeletions` ([askedDeletions.tsx](src/modeler/stateMachine/askedDeletions.tsx)): the canvas, the panel, the options list, Remove diagram, deleting or retyping the attribute. Without consequences there is no dialog.

What follows from a deleted or retyped attribute is one function for all three attribute lists: [attributeCascade.ts](src/model/attributeCascade.ts).

## Copies, macro files, damaged files

Ids of states, groups, arrows, exits, comments and owned graphs are unique in a model. **Everything that makes a second diagram gives all of them new ids** (`freshElementIds`, [machineCopy.ts](src/model/machineCopy.ts)); `Renaming` carries the two maps, attribute ids and ids inside a diagram, to every place that names one: `renamedDiagram`, `ownedByCopy`, node settings, exit handles (`exitPort`), `parentGroups`. A new place that stores such an id must be added there AND in [macroImportPlan.ts](src/model/macroImportPlan.ts).

- **Duplicate an attribute** (`duplicateAttribute`): the copy has its own diagram and owned graphs. What they say about the original they say about the copy; the canvas, other attributes and other machines still mean the original. It asks nothing about the kind of attribute.
- **A macro file** (`collectMacroExport`, [macroReferences.ts](src/model/macroReferences.ts)) takes the diagram and its owned graphs along if something in the macro runs the machine or asks for one of its states, by a node or by a formula. ⚠ A tag that is only read or written goes as a **plain tag**; `parentGroups` that name its groups become `parentValues`.
- **Import**: a tag that is imported as new gets its diagram with new ids. A tag that is remapped keeps the diagram it has HERE; the one in the file stays out, with its owned graphs and with everything only they need (`neededRows`; the dialog says "stays out"). States and groups are found by name. The suggestion is "Import as new" when the tag here lacks a state or group.
- ⚠ Consequence: import a macro that only reads a tag, then one that runs its machine, and there are two tags, because the first came without a diagram.
- **Loading a model** runs `repairDiagrams` ([repairDiagrams.ts](src/model/repairDiagrams.ts)): one state per option, no unknown or double ids, no rings of groups, no owned graph without a place (it is kept as an ordinary macro). ⚠ It builds the diagram anew from the lists it knows, as `renamedDiagram` does for copies: **a new list in `StateDiagram` must be added to both**, or it is gone after loading or duplicating. The rest of the app relies on the repair and does not check again. A sound model comes back as the same object; what was repaired is a warning in the console. What the user can see and repair in the editor is left to the list of problems.
- ⚠ **A version of the app without state machines** loads and saves a file with diagrams without losing them, and its rules skip Run State Machine without an error. Options added or deleted there are repaired on the next load ("Check which state is which"); options REORDERED there give the states other names, and nothing can notice it.
- A `.gcastate`, a preset and a CSV hold values, never a diagram.

## The editor on screen

- **Scope.** A diagram is a level of the scope path, between the rules and an owned graph: `['root', 'diagram:<attributeId>', '<owned def id>']` (`diagramScopeId` / `diagramOfScope` in [graphState.ts](src/modeler/vpl/graphState.ts)). `openDiagram` ([ownedGraph.ts](src/modeler/vpl/ownedGraph.ts)) opens one from anywhere. A path whose target is gone falls back to the part that is still there.
- **The rules canvas stays mounted under the diagram**, `inert` and with React Flow's delete key off. ⚠ Without the second, its hidden key listener calls `preventDefault` on Delete and the diagram never deletes.
- **The canvas** ([StateDiagramCanvas.tsx](src/modeler/stateMachine/StateDiagramCanvas.tsx)) uses React Flow only for pan, zoom, box selection and dragging boxes. Arrows are drawn by [arrowShapes.ts](src/modeler/stateMachine/arrowShapes.ts) (pure: positions in, shapes out), and drawing or moving an arrow is our own pointer gesture (`follow`).
- **Positions are absolute**, also inside a group ([diagramGeometry.ts](src/model/diagramGeometry.ts)). Groups grow with what is in them and never shrink by themselves.
- **The panel** ([DiagramPanel.tsx](src/modeler/stateMachine/DiagramPanel.tsx)) is the **Diagram tab** of the right side panel, which stands in the place of Palette while a diagram is open: a diagram takes no nodes. ModelerView owns the panel, the diagram editor draws into its body (a portal), and they meet in [diagramDock.ts](src/modeler/stateMachine/diagramDock.ts). `showDiagramPanel()` opens it for what can only be done there (the formula of an arrow, a new exit). When it opens later, the selection is brought back into view, as the canvas gets narrower. In Live, opening a diagram closes the side panels first, since half a window has no room for both.
- **Comments** are the same box as on the rule graphs ([CommentBox.tsx](src/modeler/vpl/CommentBox.tsx)); there the node's data holds the text, here `changeComment`. They lie above groups and below arrows and states, so they are never in the way of what the diagram says.
- **An owned graph** is edited on the rules canvas. Start and end nodes follow from the diagram and cannot be deleted. `whyNotHere` greys nodes that cannot work there, in every way to add one. `isThereNow` narrows attribute pickers to what the state has; "Show all" lifts it.
- **An empty owned graph is not saved.** Opening an action makes the def, leaving it untouched drops it (`dropUntouched`), and neither is an undo step.

## In Live: counts, trace, breakpoints

[liveDiagram.tsx](src/modeler/stateMachine/liveDiagram.tsx) is the one place that connects a diagram to the running simulation, and only in Live. Rule Trace on a diagram: [`rule-trace.md`](rule-trace.md) § *State machines*.

- **Counts** ("how many are in each state"): the open diagram asks for ONE attribute (`wantStateCounts`, [stateCountsState.ts](src/simulator/stateCountsState.ts)), the worker answers `stateCounts` with a number per option and `none`: those that do not have the tag, or hold a number that is no state. Dead agents are counted nowhere. With the box off, or another view open, nothing is counted.
- **Cost**: at most 4 times a second, and the pause after a count is a multiple of what it took (`STATE_COUNTS_REST`). At 5000 x 5000 one count takes 65 ms on the CPU (350 ms for a tag with an owner), so at most 4 % of the run; on the graphics card, where a shader counts without reading the board back, the run was 1.7 % slower.
- ⚠ A count is made between two batches, never inside one: half a generation is no state. A GPU-resident population is read back first, with the batch lock held.
- **Selecting by Rule Trace is not selecting by hand**: `select(…, { shown: true })` does not open the drawer of a narrow window.
- **A saved view** (pan and zoom per diagram) must be stored in a layout effect: when an ordinary effect cleans up, React Flow has already reset it.

## Traps

- A colour is a stripe and a tint, never the border of a box: borders say what is selected, pointed at and traced. The padding of a coloured box shifts and does not grow, or long names are cut off.
- React Flow gives the node type `group` its own box: ours is `stateGroup`.
- States lie above arrows, so the handles of a selected arrow need a layer of their own (`.grips`), or they cannot be grabbed under a state.
- A gesture that calls `preventDefault` on `pointerdown` also keeps the focus where it was: `follow` blurs the active field, or a name being typed would stay open.
- The editor waits with the canvas until its width is known (`narrow === undefined`): React Flow fits the view once, to the room it has at that moment.
- The text of a formula or a comment is stored 500 ms after the last key or when the field is left ([useDraft.ts](src/modeler/stateMachine/useDraft.ts)). A stored formula recompiles the rule, and in Live it runs; a comment changes nothing there.
- A formula of an arrow is a Logical Expression node (`formulaCheck`), so what one can say the other can too: `blue > red + waste`, `max(a, b) >= 3`. `^` is XOR, a power is `pow(x, 2)`. Renaming an input leaves the function of the same name alone (`NAME` in [diagramText.ts](src/model/diagramText.ts)).
- **All inputs of a formula are read whenever its arrow is tested**, also those the answer does not need. With an input at random that draws a number every time, which matters when two rules must draw alike (Kelp War).
- A formula input that compares a tag must store an option's position; a value that is no option is an error, not a comparison that never holds.
- The clipboard carries nodes and macros, no attributes: a Run State Machine pasted into another model names an attribute that is not there and gets the amber badge, like any other node. Use a macro file to take the machine along.
- A node that is grey in Add Node can still be pasted. The compiler refuses it (`stateMachines.ts` reads the same lists).

## Tests

- [verify-state-machines.mjs](scripts/verify-state-machines.mjs): the generated rule against an interpreter that shares no code with it ([state-machine-interpreter.mjs](scripts/state-machine-interpreter.mjs)); section I the opened formulas, section J machines built only with the editor's edits.
- [verify-diagram-edits.mjs](scripts/verify-diagram-edits.mjs): every edit, random edits with undo and redo to equal models, the deletion dialog, the problems, the drawn shapes.
- [verify-machine-operations.mjs](scripts/verify-machine-operations.mjs): the machines of the first harness saved and loaded, duplicated, exported and imported, imported again onto other option orders, damaged at random: they must hold together and still do what the interpreter says.
- Section T of [verify-state-machines.mjs](scripts/verify-state-machines.mjs): Rule Trace. The state, the arrow and the actions it shows equal the interpreter's.
- [verify-kelp-war-machine.mjs](scripts/verify-kelp-war-machine.mjs): the two Kelp Wars of the library, graph and diagram, are equal cell by cell ([`model-library.md`](model-library.md)).
- [verify-live-diagram.mjs](scripts/verify-live-diagram.mjs): counts and state breakpoints in the real worker, the brush, an empty graph beside a full one.
- [state-machine-gpu-page.mjs](scripts/state-machine-gpu-page.mjs): the same models on a real graphics card, inside the app.
- [test-tag-options.mjs](scripts/test-tag-options.mjs): the diagram follows its tag's options.

## Whole-model machines

A tag among the **Model Attributes** can have a diagram: one state for the whole model (a season, an
experiment's phase). It is lowered by the same code as a cell's or an agent's
([stateMachines.ts](src/modeler/vpl/compiler/stateMachines.ts)); what is different is that it runs
once, that rules now CHANGE model attributes, and that the order inside a generation matters.

### Impact map: who holds a model attribute's value

| Place | Who writes it | What keeps it right |
|---|---|---|
| `cachedModelAttrs` (worker) | **the truth**. The events write it directly (`modelAttrs["id"] = …`): on every engine they are JS functions in the worker | — |
| `startModelAttrs` (worker) | init, `updateModelAttrs`, `loadState` | what **Reset** goes back to. Never written by a rule |
| WASM memory of the cells | `syncModelAttrsToMemory` | `shareModelAttrs()`, after the events |
| Memory of the agents, GPU buffers of cells and agents | the uploads of each step | `shareModelAttrs()` marks them; the agents' `auxF32` is uploaded with every step |
| Lookup tables | the user only | rules cannot set one, nor a colour |
| Sliders, presets, the Overseer | `changeModelAttrs` (SimulatorView), the ONE way to change a model attribute from outside | `modelAttrsSeq`, see below |
| `modelAttrs` of `stepped` | `steppedExtras()`: only the ones in `ruleUse.sets` | absent for a model without such a rule |
| `.gcastate`, presets, `getState` | `saveModelAttrs` ([fileOperations.ts](src/model/fileOperations.ts)) | with a board: the values now, plus `startModelAttrs` where they differ. Without a board (parameters only, or "controls only"): the STARTING values |
| Exported page, capture | nothing of their own | the page runs the same worker and the same view |
| Overseer (`O.modelAttrs`) | its own writes, and the `stepped` that answers its batch | `overseerRuntime.ts` merges it, so Read Model Attribute after Run Generations gives the value now |

### Order inside a generation — the same on every engine

1. **Measure.** Every computed indicator that a rule reads (`ruleUse`: a linked total, one category, a
   graph metric) is measured from the board as it stands, right from generation 0 and also after a
   brush stroke, once. Standalone per-generation indicators that an EVENT writes go back to their default.
2. **Grid Periodic Events**, then **Population Periodic Events**, in the order of the nodes in the
   file. An event sees what the event before it set. After them, the per-generation indicators that
   AGENTS write go back to their default: an event still reads the count of the generation before.
3. **The agents' step.** It sees the new model attributes.
4. **The cells' step.** It sees them too. The other per-generation standalone indicators go back to
   their default here.
5. The colours are made from the attributes and indicators of the generation just finished.

- An accumulated indicator sums the boards of the generations AFTER the start; the board a run starts
  from counts as 0, as in the panel.
- Nothing runs when the generation cannot advance (`generationCanAdvance`: every layer frozen in
  Simulator, a GPU engine still being built): no event, no agent, no cell. Otherwise a timer in a rule
  would run on, and agents would go on without the cells.
- **An outside change wins until the next arrow.** It becomes the start value as well, so Reset gives
  back what the user chose. A `stepped` that was under way when the user moved a slider still holds the
  old value; the view sends a number (`seq`) with each change, the worker repeats the last one in
  `modelAttrsSeq`, and the view ignores values of rules with an older number.

### `ruleUse(model)` — the one scan

[graphScans.ts](src/modeler/vpl/compiler/graphScans.ts). It says which computed indicators are read
(`reads`, or `eventReads` when only events do, so that they are measured only on generations when one is
due), which standalone ones the events touch, and which model attributes they set. SimulatorView sends it
with init and recompile. It runs on `stateMachineView`, so formulas and hooks count. Every shipped model
but Growing Graphs (graph metrics) has an empty one and pays nothing.

### What it costs

| | |
|---|---|
| A linked total or category on JS / WASM | one pass over the cells per generation. With skipped isolated cells nothing extra, as long as ALL linked indicators can be kept up to date from the cells that change ([`simulation-engine.md`](simulation-engine.md)); otherwise that pass is the largest cost |
| The same on WebGPU cells | counted on the card, but the few numbers come back EVERY generation, so the batch waits for each |
| A linked total or category of agents | one pass over the agents, on the CPU; on WebGPU they do not stay on the card for a whole batch |
| A graph metric | one pass over the agents and bonds |
| A periodic event beside agents on WebGPU | the agents do not stay on the card for a whole batch (`residencyModelBlockers`) |

The Pipeline tab and Diagnostics say all of this: the phase `indicators.rules` in
[generationPipeline.ts](src/model/generationPipeline.ts) and the facts `cellsReadGraph`,
`agentsCounted`, `usesPeriodicEvents` in [targetDiagnosis.ts](src/model/targetDiagnosis.ts).

### Where a model attribute may be set

[modelAttrWrites.ts](src/modeler/vpl/compiler/modelAttrWrites.ts) is the one rule, used by the
compilers, the badge ([modelAttrWriteIssues.ts](src/modeler/vpl/nodes/modelAttrWriteIssues.ts)) and the
picker. Allowed: under a Grid or Population Periodic Event, and in the graphs of a machine of the model.
Elsewhere thousands of cells would write one number in no defined order, so it is refused on every
engine, not only on WebGPU. A value outside the attribute's bounds is cut off to them.

- `needsOne.ts` lists the nodes that need one cell or agent. A machine of the model may not contain
  them, and `verify-model-machines.mjs` section D checks the list against the generated code of
  every node: **a new node that uses the current cell or agent must be added there.**
- A machine of the model and one of the cells or agents cannot run each other. Is In State works across.
- One machine may be run from both graphs. Its macro and variables (`sm_<id>`) are shared, so both
  graphs get the variables.
- `modelAttrWrites.ts` and `needsOne.ts` must not import the node registry: nodes import them.

### In the editor

One question decides everything: `subjectOf(model, attrId)` in [diagramEdits.ts](src/model/diagramEdits.ts)
answers `cell`, `agent` or `model`, and `rulesOf` says which rules run the machine (for the model: the
cells' rules, or the agents' in a model without cells). ⚠ Do not ask whether an attribute is in
`agentAttributes`: a Model Attribute is in `attributes`, like a cell's.

- "Add Run State Machine" makes a periodic event of period 1, and never uses one of another period.
- The panel has no "Attributes of this state" and no "when divided": the model has neither.
- `whyNotHere` greys what `needsOne.ts` lists, and `failAt` refuses the same.
- A formula offers model attributes, indicators (with a value to count, where the indicator counts each
  value), the generation, random numbers and states of the model's machines.
- ⚠ `repairDiagrams` rebuilds each formula input from the fields it knows. **A new kind of input, or a
  new field of one, must be added there**, or it is gone after the next load.

### One category of an indicator

Get Indicator and a formula's indicator input can name a `category` of an indicator that counts each
value (linked frequency of a tag, Binary or Integer; degree histogram). A model never stores more
indicators for it: `engineIndicators(model)` = the model's own, then one of kind `category` per value
that is read ([categorySlots.ts](src/modeler/vpl/compiler/categorySlots.ts)). **Whatever sizes, numbers
or lists `_indicators` must use `engineIndicators`, not `model.indicators`**; whatever shows indicators
to the user must use `model.indicators`. The category is stored as its NAME; renaming a tag option
renames it (`tagOptionCascade.ts`), and a name that is gone is refused with a message.

### Traps

- The board can be edited several times inside one message (Reset seeds, then a Grid Init Event runs),
  so `rebuildActiveSetFromGrid` clears `ruleValuesFresh`; a new path that writes cells must go through it.
- In an asynchronous model only the STEP declares `order` and `_skipped`, so only it calls
  `buildLoopArgs(…, true)`. Any other function would take the order for its generation number.
- On a WebGPU grid Reset runs the Init Events on the CPU when a rule measures cells (`cpuMustInit`): the
  first colours may need the measurement before anything could be read back.
- The counts that skipped isolated cells keep up to date (`sieIncrementalActive`) belong to the CPU's own
  step. On a WebGPU grid they stay those of the start, so `measureForRules` must not use them there.
- Reading a category that no rule read before adds an indicator, so in Live it asks for a rebuild, like
  adding an indicator does; choosing another one of the same number does not.
- On WebGPU cells, `ruleValuesFresh` must stay false when the cells are owned by the card and were skipped.
- With skipped isolated cells, a model attribute set by a rule repaints ALL cells (`sieColorDirtyAll`):
  an isolated cell's colour can depend on it.

Rule Trace shows a rule the state after the events of its generation: [`rule-trace.md`](rule-trace.md), `foretellEvents`.

Harness: `scripts/verify-model-machines.mjs` (Node, all of the above, with controls),
`scripts/model-machine-gpu-page.mjs` (the same scripts on a real card). Both drive the worker through
`scripts/model-machine-follow.mjs`. On the card, a message without a number (a brush stroke) must be
answered before the next step is sent, or its answer is taken for the step's.
