# Comments on state diagrams

Asked for by the user on 2026-12-28: "we should be able to add comments to the diagrams as well, just
like we can for the general rule graphs. It will greatly add to understanding". Pictures:
[PLAN_DIAGRAM_COMMENTS.html](PLAN_DIAGRAM_COMMENTS.html).

## What it does

A comment is a coloured box with text, the same one as on the rule graphs: double-click to write, drag to
move, drag its edges to resize, the small square changes its colour.

| | On the rule graphs | On a diagram |
|---|---|---|
| Add | Right-click › Add Comment | Right-click › Add comment, on the background or in a group, or **+ Comment** in the bar |
| Order | With the nodes | Above groups, below arrows and states: a comment never hides or blocks what the diagram says |
| In a group | Moves with the group that its middle is in | The same. A group does not grow for a comment |
| Undo | Yes | Yes. Typing without a long pause is one step |
| Delete | Delete key, menu | The same, also from the side panel. Nothing depends on a comment, so nothing is asked |

A comment does nothing in the simulation. An arrow cannot start or end at one, and it cannot belong to a
state.

## Decisions

- **One optional list, `StateDiagram.comments`.** Absent when there is none, so files without comments
  stay as they are, and an older version of the app loads the file without its comments.
- **Which group a comment is in is seen, not stored**: the middle of its box decides. Storing it would add
  something that a repair, a copy and a deletion have to keep right, for nothing the user can see.
- **One look for both**: the box is a component of its own (`CommentBox`), used by the rule graphs and by
  the diagram. They differ only in where the text is stored.
- The Explorer lists comments by their first line, so that Search finds what was written.

## Who has to know about the list

Everything that builds a diagram anew instead of copying it, or walks its elements: `repairDiagrams`
(would drop it on every load), `renamedDiagram` and `freshElementIds` (duplicate, macro import), `idsOf`
(selection, deletion), `moved`, `rectOf`, `freeSpot`, `deleteElements`, `deletionOfDiagram`,
`diagramLib.mjs`. `verify-diagram-edits.mjs` and `verify-machine-operations.mjs` cover them.
