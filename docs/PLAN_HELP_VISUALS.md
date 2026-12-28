# Plan: a Help with pictures that stay true

Mockup: [PLAN_HELP_VISUALS.html](PLAN_HELP_VISUALS.html). The rules for whoever changes the app or the Help
afterwards are in [areas/help.md](areas/help.md).

## What is wrong today

The Help is one page of 58,000 words and no picture. Every feature added its paragraphs at the end of a section, so the
first sentence of a part is often a detail, and what the part is for comes late or not at all. Twelve entries lead
through it, there is no search, and the app has no link to it. Its 486 KB are loaded at every start of the app.

## How the pictures are made

| | Live: the app's own components in the Help | Taken from the real app by a script | **Both (chosen)** |
|---|---|---|---|
| Follows a change of the app | by itself | with one command | nodes by itself, the rest with one command |
| Can show a gesture | no (it would have to be acted out) | yes, the real one | yes |
| Can show a whole screen, a menu, the simulator | no | yes | yes |
| Danger for the open model | has to be kept out | none | small, see below |
| Cost | time when a page opens | file size | little of both |

**Live: rule graphs and nodes.** They are the largest part of what the Help explains, there are 150 of them, and they
change often. The Help draws the app's own `CaNode` with a fixed example. This is safe because:

- an `ExampleModelProvider` gives the nodes an example model whose edits do nothing, so the open model, its undo
  history and its unsaved mark are out of reach;
- the whole graph is `inert`: no focus, no click, no key;
- two things that nodes read are single values for the whole app (which graph is open, which ports have a wire). The
  editor is not mounted while the Help is open, so the Help may set them, and puts them back;
- a graph is drawn when it comes near the screen, and taken away again.

**Taken from the app: everything else.** The simulator is one component of 19,000 lines that owns the worker and the
graphics card; the state diagram listens to the keyboard of the whole window; panels write settings. Mounting a second
one of these beside the user's own is where the danger is, and a gesture cannot be shown that way at all.
`npm run help:pictures` starts the app in a browser without a window and uses it as a person would: it finds buttons by
their words, moves a visible pointer, drags, types. Each picture is taken in both themes.

- **A scene is also a test.** If a button is renamed or a gesture no longer works, its scene stops and says so.
- **Only what looks different is replaced**, so running it on an unchanged app changes no file. Random numbers are
  seeded.
- No new dependency: Node speaks to Chrome or Edge directly, `sharp` (already here) compresses, and 60 lines put the
  frames together. The graphics card is not used.
- Animated WebP in which a frame holds only what changed: 10 s of dragging are 100 to 200 KB.

**Rejected:** the whole app in a small frame (`iframe`) per picture. It would be always true and fully separate, but
each one costs a second and some 50 MB, on pages with ten pictures.

## How it stays true

1. Names are marked, not just typed: `<Ui>`, `<Node>`, `<Model>`, `<To>`. Node names, colors and descriptions come from
   the catalogue. Shortcuts come from the same list as the shortcuts window. Capabilities and limits stay generated.
2. `npm run help:check` fails when a marked name is not in the app any more, a link leads nowhere, an example names a
   port that does not exist, or a picture is missing. It lists the pictures whose files changed since they were taken.
3. One line in `CLAUDE.md`: whoever changes the UI runs both. Which picture shows what: `npm run help:pictures -- --list`.

## Structure

One page per subject instead of one long page, in groups: **Start**, **Build a model**, **Rules**, **Run**, **Agents**,
**Experiments**, **Reference**. Each page says first what the thing is for, then how to use it, with pictures;
details for few readers are in parts that open with a click, and nothing true is lost. New: a search over everything, the headings of the
open page in the list, "Before / Next", links between pages, and a **?** in the header of each side panel that opens the right page.
A narrow window folds the list away.

Animations play only while they are in view, can be stopped, and wait for a click if the system asks for less motion.
Every picture has a text for those who cannot see it.

## Cost

The Help becomes a file of its own that is loaded when it is opened, so the app starts with less than before. The
pictures are part of what is stored for offline use (about 70 MB today): the aim is under 12 MB for all of them.

## Steps

1. The kit, the picture script and one complete page as a pilot: State machines.
2. All other pages, each checked against the code first.
3. `check-help.mjs`, `docs/areas/help.md`, the rule in `CLAUDE.md`.
4. Both themes, narrow window, sizes, all checks.
