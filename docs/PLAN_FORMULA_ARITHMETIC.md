# Formulas that calculate

Asked for by the user on 2026-12-28, after Kelp War was drawn as a state diagram: two of its arrows add
numbers (`blue > red + waste`) and had to be graphs, only for that. Pictures:
[PLAN_FORMULA_ARITHMETIC.html](PLAN_FORMULA_ARITHMETIC.html).

## What it does

Each side of a comparison may be a calculation: `+ - * / %`, brackets, and the functions of the Math
Expression node (`max(a, b)`, `abs(a)`, `pow(a, 2)` …). In the formulas of arrows, and in the Logical
Expression node, which is the same thing.

| Written | Read as |
|---|---|
| `blue > red + waste` | blue more than the two together |
| `max(a, b) / 2 >= 3 AND NOT old` | calculations first, then comparisons, then NOT, AND, XOR, OR |
| `a / 0 == 0` | true: a division by zero gives 0, as everywhere in the app |
| `a + b` | an error: "This calculates a number, not yes or no — compare it with something" |
| `a ^ 2 > 9` | an error: "^" means XOR here, write `pow(a, 2)` |
| `2a > 1` | an error: "*" is missing |

## Decisions

- **The answer of a formula is always yes or no.** That is what still separates it from the Math
  Expression node. So a calculation has to be compared with something.
- **`^` stays XOR.** Changing it would turn the meaning of existing formulas around. Followed by a number
  other than 0 or 1 it can only have been meant as a power, so that is an error with the right way to
  write it.
- **One definition of the calculations.** They use the tree and the emitters of the Math Expression node,
  so both nodes give the same number on every engine.
- **An input may still be called `max`.** A word is a function only before a bracket. Old formulas keep
  working, and renaming an input leaves the functions alone.
- **Formulas without a calculation compile to the same code as before**: only Kelp War — State Machine
  differs among the shipped models, because its two graphs became formulas.

## How it is checked

- `test-logical-expression.mjs`: how each formula is read, and where each error points.
- `verify-meeting-paths.mjs`, section M: every operator and function against answers worked out by hand,
  for cells and agents, on the three engines.
- `verify-state-machines.mjs`: a machine whose arrows calculate, against the independent interpreter, also
  opened as a graph and in the trace.
- `verify-kelp-war-machine.mjs`: the machine still equals the original in every cell.
