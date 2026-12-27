# State machines

> Area doc for **GenesisCA**. A tag attribute (of the cells or of the agents) can carry a **state
> diagram**: its options are states, states sit in groups, arrows lead from one to another, and
> attributes can belong to some states. This doc covers what a diagram means, how it becomes ordinary
> nodes before any compiler sees it, and the editor that draws it.
>
> **Also read** — a change here usually reaches [`cell-features.md`](cell-features.md) (attributes that belong to a tag) ·
> [`compiler-core.md`](compiler-core.md) · [`agent-compilers.md`](agent-compilers.md) (lists of agents) ·
> [`macros.md`](macros.md) (the graphs a diagram owns are `MacroDef`s) · [`modeler-ui.md`](modeler-ui.md) (tag option edits, undo, the canvas) ·
> [`testing-harnesses.md`](testing-harnesses.md).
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
- The editor on screen
- Traps
- Tests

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

[types.ts](src/model/types.ts): `Attribute.diagram?: StateDiagram { states, groups, arrows }`.

- ⚠ `states` is **parallel to `tagOptions`**: `states[i]` is option `i` and the option's text is its name. Everything else names a state by `id`, which a rename or a reorder never changes. Every edit of the options goes through `applyTagOptionsEdit` ([tagOptionCascade.ts](src/model/tagOptionCascade.ts)), which moves the diagram along (`followTagOptionsInDiagrams`).
- ⚠ No array in here may be called `nodes`, `edges` or `coords`: the file writer formats arrays by those names.
- An arrow's `check` is `always`, a `formula` with named inputs, or `graph`. `DiagramTest.value` holds a tag option by POSITION, so it is a holder in tagOptionCascade.ts.
- **Owned graphs**: a check graph, an action, and the four rules of a state are `MacroDef`s with an `owner { attributeId, elementId, role }`. They have no instances and are never a macro in the palette. The flow input is called `do`; a check has one output per exit, whose `portId` is the exit's id: a flow (first one reached wins) or a yes/no value (first true one wins).
- An attribute belongs to states through `parentAttributeId` + `parentValues` (options) + `parentGroups` (group ids). See [`cell-features.md`](cell-features.md) § *Attributes that belong to states*.

## From diagram to nodes (`stateMachines.ts`)

`withStateMachines` ([stateMachines.ts](src/modeler/vpl/compiler/stateMachines.ts)) rewrites a graph BEFORE `expandMacros`, in all six front-ends. **No engine knows about state machines**, so JS, WebAssembly and WebGPU, cells and agents, 2D and 3D, synchronous and asynchronous all follow. Nothing generated is ever saved.

- ⚠ **Anything that looks inside a graph before it is compiled must look at `stateMachineView(model)`** ([graphScans.ts](src/modeler/vpl/compiler/graphScans.ts)), or it misses what a machine contains (capabilities, engine choice, density, division, the bond queue, geometry taint, glyphs).
- Lowering a lowered model changes nothing. Keep it so: Diagnostics does it, and it once froze the window.
- Each owned graph is placed exactly ONCE. A check of a group is not copied into every state: WebGPU has few neighbour lists, and code size stays linear.
- Every state is matched by its number. Never give a Switch here a default, or a group a test shorter than its list: a number that is no state must match nothing.
- Lists of agents are shared between blocks that never run together (`listSlots.ts`, [`agent-compilers.md`](agent-compilers.md)).
- **"Open as graph" uses the lowering's own formula code** (`formulaAsGraph` → `formulaNodes`), so graph and formula cannot disagree. Section I of the harness runs both.

## What is refused, and the list of problems

`failAt` names the element an error is about (`MachineProblem.at`). The lowering that the compilers call stops at the first error; `machineErrors` runs **the same lowering** and goes on collecting, so the editor has no second set of rules. `machineProblems` ([machineProblems.ts](src/modeler/vpl/compiler/machineProblems.ts)) adds what is allowed but surely not meant (a state nothing leads to, an arrow after an "always", a state without the attribute its rule uses, a diagram no node runs).

- `ALLOWED_IN_CHECK` is an **allowlist**: a check only reads. A new node is refused in a check until somebody adds it; the harness fails when a node that only reads is missing.
- `NEEDS_THE_STEP.division` ([agentAbi.ts](src/modeler/vpl/compiler/agentAbi.ts)) lists what the Division Event cannot do: forces, and creating, dividing or killing agents. The editor and the compiler read the same list. The harness runs every agent node there.
- A new arrow has **no condition yet**. That is an error, never an arrow that always fires.
- Run State Machine works under Generation Step, Behaviour Step, Agent Periodic Step and Division Event only; a machine cannot run itself.

## Editing: pure functions, one history

[diagramEdits.ts](src/model/diagramEdits.ts) has every edit as `model → model`. The editor passes them to `editModel` (ModelContext). An edit that changes nothing returns the SAME model, which is how `editModel` knows not to make an undo step. To do two things in one step, call one on the result of the other.

**One history** ([graphHistory.ts](src/modeler/vpl/graphHistory.ts)) for the rules, every macro, diagrams and owned graphs, on both tabs. An entry has a `Place` (tab + scope), and undo goes there first.

- A `graph` entry is one graph before a change on the canvas; a `model` entry is the model before and after an edit.
- ⚠ Undo does not put the old model back: `revertEdit` ([revertEdit.ts](src/model/revertEdit.ts)) takes only what the edit changed out of the model of NOW, because side panels change it without a history entry.
- ⚠ An edit that is not recorded but rewrites graphs (a tag option deleted in the attribute panel of a tag without a diagram) must be replayed in the entries (`replayInHistory`), or undo brings old option positions back.
- Attribute panel edits are recorded only for attributes that have a diagram or belong to one.

## Deleting

`deleteElements` removes states, groups and arrows with all that only they had: arrows, exits, owned graphs. Deleting a group keeps what is inside; its attributes go to its direct content. Nodes that named a deleted state become unset and say so.

[deletion.ts](src/model/deletion.ts) writes the text of the dialog by **doing the deletion on the side and comparing the two models**, so the list cannot differ from what happens. Every way to delete goes through `useAskedDeletions` ([askedDeletions.tsx](src/modeler/stateMachine/askedDeletions.tsx)): the canvas, the panel, the options list, Remove diagram, deleting or retyping the attribute. Without consequences there is no dialog.

What follows from a deleted or retyped attribute is one function for all three attribute lists: [attributeCascade.ts](src/model/attributeCascade.ts).

## The editor on screen

- **Scope.** A diagram is a level of the scope path, between the rules and an owned graph: `['root', 'diagram:<attributeId>', '<owned def id>']` (`diagramScopeId` / `diagramOfScope` in [graphState.ts](src/modeler/vpl/graphState.ts)). `openDiagram` ([ownedGraph.ts](src/modeler/vpl/ownedGraph.ts)) opens one from anywhere. A path whose target is gone falls back to the part that is still there.
- **The rules canvas stays mounted under the diagram**, `inert` and with React Flow's delete key off. ⚠ Without the second, its hidden key listener calls `preventDefault` on Delete and the diagram never deletes.
- **The canvas** ([StateDiagramCanvas.tsx](src/modeler/stateMachine/StateDiagramCanvas.tsx)) uses React Flow only for pan, zoom, box selection and dragging boxes. Arrows are drawn by [arrowShapes.ts](src/modeler/stateMachine/arrowShapes.ts) (pure: positions in, shapes out), and drawing or moving an arrow is our own pointer gesture (`follow`).
- **Positions are absolute**, also inside a group ([diagramGeometry.ts](src/model/diagramGeometry.ts)). Groups grow with what is in them and never shrink by themselves.
- **The panel** ([DiagramPanel.tsx](src/modeler/stateMachine/DiagramPanel.tsx)) becomes a drawer below 660 px. In Live, opening a diagram closes the side panels first, since half a window has no room for both.
- **An owned graph** is edited on the rules canvas. Start and end nodes follow from the diagram and cannot be deleted. `whyNotHere` greys nodes that cannot work there, in every way to add one. `isThereNow` narrows attribute pickers to what the state has; "Show all" lifts it.
- **An empty owned graph is not saved.** Opening an action makes the def, leaving it untouched drops it (`dropUntouched`), and neither is an undo step.

## Traps

- React Flow gives the node type `group` its own box: ours is `stateGroup`.
- States lie above arrows, so the handles of a selected arrow need a layer of their own (`.grips`), or they cannot be grabbed under a state.
- A gesture that calls `preventDefault` on `pointerdown` also keeps the focus where it was: `follow` blurs the active field, or a name being typed would stay open.
- The editor waits with the canvas until its width is known (`narrow === undefined`): React Flow fits the view once, to the room it has at that moment.
- Formula text is stored 500 ms after the last key or when the field is left. Each store recompiles the rule, and in Live it runs.
- A formula input that compares a tag must store an option's position; a value that is no option is an error, not a comparison that never holds.
- Not supported yet: the diagram does not travel with a duplicated attribute, a macro file or the clipboard between models.

## Tests

- [verify-state-machines.mjs](scripts/verify-state-machines.mjs): the generated rule against an interpreter that shares no code with it ([state-machine-interpreter.mjs](scripts/state-machine-interpreter.mjs)); section I the opened formulas, section J machines built only with the editor's edits.
- [verify-diagram-edits.mjs](scripts/verify-diagram-edits.mjs): every edit, random edits with undo and redo to equal models, the deletion dialog, the problems, the drawn shapes.
- [state-machine-gpu-page.mjs](scripts/state-machine-gpu-page.mjs): the same models on a real graphics card, inside the app.
- [test-tag-options.mjs](scripts/test-tag-options.mjs): the diagram follows its tag's options.
