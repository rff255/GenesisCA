# Linked indicators that count agents

Pictures: [PLAN_AGENT_LINKED_INDICATORS.html](PLAN_AGENT_LINKED_INDICATORS.html). What is true today is in
[`areas/indicators.md`](areas/indicators.md); this file says why it was done this way.

## The fault

A linked indicator counted cells only. The panel offered no agent attribute, but a file can name one
(shipped: `SDCA - Couplers and Decouplers`, "On nodes"), and then the chart stayed empty and nothing said why.
In a model without a grid the panel offered only attributes of cells, which there count nothing either.

## Decisions

| Question | Answer |
|---|---|
| How is it known what an indicator counts? | From its attribute: `linkedSource` ([indicatorSource.ts](../src/model/indicatorSource.ts)). No new field in the file, so SDCA works as it is. |
| The same id among cells and agents | Ids are made unique, so only a file written by hand can have this. The cells win, as before, and the panel does not offer the other one. |
| Who is counted | Living agents. An attribute that belongs to a state counts only in agents that have it, up the whole chain. |
| When | From the agents as they stand when a picture is sent, like the graph indicators. So it also shows at generation 0 and after a brush stroke. |
| Accumulated | Added once per generation, the start counts as 0. The same sum that a rule reads. |
| Rules (Get Indicator, a formula, one category) | Measured at the start of a generation, like every computed indicator. |
| Rows / Columns / Layers | The place of the agent's centre: y, x, z. One agent counts once, however large it is. |
| Compilers | Not touched. Agents of every engine come back to one store in the worker, and it is counted there. |

## What it costs on the graphics card

Agents may stay on the card for many generations. An indicator that nobody watches costs nothing.

- **Watched, per generation**: one read back per picture.
- **Watched and accumulated, or read by a rule**: the count is needed after every generation, so the agents
  cannot stay on the card for a whole batch. Diagnostics says so (`agentsCounted`).

## The panel

- The list of attributes has two groups, Cells and Agents, when the model has both layers, and offers only
  the layers it has and only types that can be counted.
- One line under it says who is counted. If the model has lost that layer, the line says that nothing is.

## Not done

- Counting on the card instead of reading the agents back. It would save the one read per picture.
- An indicator that is not watched has no value for End Conditions and the Overseer. That is so for cells too.
