# The Help — pages, live graphs, pictures

> Area doc for **GenesisCA**. The Help tab (`src/help/**`), the pictures in `public/help/`, the scenes that take them
> (`scripts/help/**`), the two commands, and the "?" buttons. Read before touching any of these, **and before changing
> anything on the screen that the Help shows or names**.
>
> **Also read** — a change here usually reaches [`modeler-ui.md`](modeler-ui.md) · [`simulator-ui.md`](simulator-ui.md) · [`state-machines.md`](state-machines.md) · [`engines-and-targets.md`](engines-and-targets.md) (the tables of the page *Engines and speed*) · [`testing-harnesses.md`](testing-harnesses.md). The text of a page is checked against the area doc of its subject **and** the code.
>
> Why it is made this way, and what was rejected: `docs/PLAN_HELP_VISUALS.md` / `.html`. Paths here are repo-root-relative.

## THE RULE — who changes the UI updates its Help

**Whoever changes, adds or removes something the user sees or does also updates the Help, in the same change.** That
means a name, a control, a default, a limit, a gesture, a shortcut, a panel, or what a node does.

1. **Read the page.** Search `src/help/topics/` for the name and the subject. Is every sentence still true? A new
   feature gets its place on the page of its subject. **No command can do this step**: the check knows whether a name
   exists, not whether a sentence is true.
2. `npm run help:check` must pass. It also lists the pictures whose files changed since they were taken.
3. `npm run help:pictures -- --stale` takes those again. Then **look at each picture it reports as `new`**: is it what
   the text beside it says? Does the `alt` text still fit?
4. **A scene that stops has found something.** A button it uses is renamed or gone, or a gesture no longer works.
   Correct the scene *and* the text of the page.
5. Commit text, scenes, pictures and `src/help/pictures.gen.ts` together with the change of the app.

A change that nobody can see needs none of this. If the app and the Help disagree and it is not clear which is right,
the app may be the one that is wrong: say so instead of describing the fault as a feature.

## What follows the app by itself, and what does not

| In the Help | Comes from | After a change of the app |
|---|---|---|
| Rule graphs (`<Graph>`), the nodes on *All nodes* | the app's own `CaNode` | nothing; a node or port that is gone stops the check |
| Node names, colors, descriptions (`<Node>`, `<NodeList>`) | the registry | nothing |
| Shortcuts | `GROUPS` in `src/components/KeyboardShortcutsOverlay.tsx` | nothing |
| Steps of a generation | `src/model/generationPipeline.ts` | nothing |
| What hides an agent node, limits, what WebGPU rejects | `src/help/capabilityMatrix.gen.ts` | `node scripts/gen-capability-docs.mjs` |
| Pictures and clips (`<Pic>`) | the real app, by a scene | `npm run help:pictures -- --stale` |
| Names (`<Ui>`, `<Model>`, `<To>`) | typed, but checked | the check names the ones that are gone |
| Every other sentence | typed | **read it** |

Never type by hand what can be read from the app: a second list is a list that goes stale.

## The parts

| File | What it is |
|---|---|
| `src/help/HelpView.tsx` | The list of pages, the search, the open page. Loaded only when the Help is opened. |
| `src/help/topics/*.tsx`, `index.ts` | The pages, and their order in the list |
| `src/help/kit.tsx` | What pages are written with, and `partsOf`, which reads a page without drawing it |
| `src/help/Graph.tsx`, `examples.ts` | A rule graph, drawn live from an example |
| `src/help/openHelp.ts`, `src/components/HelpLink.tsx` | Opens a page from anywhere; the "?" in the header of a panel |
| `scripts/help/scenes/*.mjs` | One scene per picture |
| `scripts/help/app.mjs`, `browser.mjs`, `webp.mjs`, `hash.mjs`, `models.mjs`, `panels.mjs` | What scenes are written with; the browser; the files |
| `public/help/`, `src/help/pictures.gen.ts` | The pictures and their list. **Written by the command, never by hand.** |

## Writing a page

- First what a thing is **for**, then how to use it. Details for few readers go into `<More>`. Short sentences, plain
  words, no story of how a feature came to be. American spelling, *binary* and *decimal*: the check knows these words.
- **Mark every name.** `<Ui>` for what stands on the screen, letter by letter; `<Node>`, `<Model>`, `<Key>`, `<To>`.
  A name typed as plain text is a name that nobody will miss when it is gone.
- `H at="…"` is the address of a heading. The app and other pages link to it, so renaming one is a change of links.
- A new component of the kit that shows more than its children needs a `textOf`, or the search does not find it.
- `<Pic>` and `<Graph>` need an `alt` that says what is to be seen, for somebody who cannot see it.
- **Graph or picture?** Nodes and wires: `<Graph>`. All else: `<Pic>`; a clip (`clip: true`) only where the movement is
  the point.

## Live graphs

- ⚠ **Two things that nodes read are single values for the whole app**: which graph is open (Cells or Agents) and which
  ports have a wire. The Help sets both, which is safe only because the editor is not mounted while the Help is open.
  So: one kind of graph per page (checked), and never `<Graph>` beside a mounted editor.
- The model of an example comes from `ExampleModelProvider` (in `ModelContext.tsx`), whose edits do nothing. A graph is
  `inert`. Something new that a node reads or writes outside `useModel` (a store, `localStorage`, `window`) has to be
  safe here too.

## Pictures

- `npm run help:pictures` takes all; `-- --only <start of an id>`, `-- --stale`, `-- --list` (which picture shows which
  files). It needs Chrome or Edge, starts its own server, and **never uses the graphics card**.
- A file is replaced only if it *looks* different, so an unchanged app changes no file.
- **`shows` is what `--stale` goes by**: name the files whose change can be seen in the picture. A file that is missing
  there means a picture that goes stale and is not reported, so add it when you notice one.
- `SimulatorView.tsx` is in many scenes, so nearly every change of it makes them "stale". That is expected: take them
  again, and most report `same`. Do not take a file out of `shows` to silence the list.
- A scene uses the app **by the words on it** (`app.click('Resize')`), not by class names, which say nothing when they
  change. Same start, same result: `app.seed()` before random models, `app.steps()` instead of waiting.
- `HELP_DEBUG=<folder>` saves what was on the screen when a scene stopped. A scene also fails when the app reports an
  error, so do not hide one: it is a fault of the app.
- They belong to the offline download (`help/*.webp` in `vite.config.ts`): 11 MB in all, keep it under 12.

## The check

`npm run help:check` (`scripts/check-help.mjs`) fails on: a name, node, model, page or heading that does not exist; an
example with a port or a field that is gone; a picture that is missing, on no page, or without a text; words the app
does not use; a "?" or a "See Help › …" in the app that leads nowhere. It first reads a page that is wrong in all these
ways, and stops if it misses one. A new kind of mark needs its fault on that page.

It reads **the texts of the app** too: British spelling in what the user reads, and in the descriptions of nodes also
HTML codes (`&deg;`) and words from the code (`INVALID_NI`, *splat*, *bool*). It also types an old spelling and expects
the node to be found. Names in the code (`neighbourQueryRadius`) are left out: they are what files contain.

⚠ `<Ui>` passes if the words stand **anywhere** in the source of the app. A name that moved to another panel, or a
common word such as *Size*, is not noticed.

## In the app

- `<HelpLink topic="…" at="…">` goes into the header of a panel. Write both as plain text, or the check cannot read
  them. A new panel gets one.
- An exported simulation has no Help: `helpPlace.inApp` is false there and `HelpLink` shows nothing.
