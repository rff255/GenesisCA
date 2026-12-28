# Colours for states

Asked for by the user on 2026-12-28: "the state boxes could have some apparent color just to help organize
and for readability … it might also get a bit confusing since the colors wouldn't represent anything in the
simulation". Decided without a review of the mockup, as the user asked. Pictures:
[PLAN_STATE_COLOURS.html](PLAN_STATE_COLOURS.html).

## What it does

- **A state can have a colour.** It is a stripe at the left of its box with a light tint behind the name.
  States have none until someone picks one, so existing diagrams look as they did.
- **Pick it in the Diagram tab**: a row of eight colours, one for any other colour, and one for none. With
  several states selected it colours them all.
- **Or take the colours of a view.** If the tag is what a view paints (a linked mapping), the diagram can
  use the colours of that view: Red is red on the diagram and on the grid. They follow the view, so they
  can never disagree with it.

## Why not the other ways

- **A colour never means something the simulation does not show.** That is the confusion the user feared.
  Where the simulation has a colour for a state, the diagram can use that one. Where it has none, the
  colour is only for reading, and the panel says so.
- **No automatic colours.** Nine boxes in nine colours that nobody chose say nothing, and look as if they did.
- **The view's colours are followed, not copied.** A copy would be wrong as soon as the view is changed.
- **A stripe, not a border or a full box.** Borders already say something: selected, an arrow would lead
  here, the traced cell is here. The stripe leaves them alone, and any colour stays readable under the name.
- **Groups get none.** A group already is a way to organise, with a frame and a name of its own.

## Where it is stored

| | |
|---|---|
| `DiagramState.color` | `#rrggbb`. Absent = none |
| `StateDiagram.colorsOf` | Id of the view. Absent = the states' own colours |

Files without colours stay as they are. If the view is deleted, or paints another attribute, the states show
their own colours again (`stateColors` checks, so nothing has to be cleaned up). The simulation never reads
either field: colouring a state in Live leaves the run alone. A copy of the diagram (duplicated attribute,
macro file) keeps the states' own colours but not the view, which paints the original.
