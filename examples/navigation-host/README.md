# Fundamental example: host-side navigation

Headless Node modules that build on the published `NavGrid`
([`@fundamental-engine/core`](https://www.npmjs.com/package/@fundamental-engine/core) 0.12.0). Everything
here is host code using public API. The library sweeps one flat grid; the host owns links between grids,
occupancy and movement.

```bash
npm install
npm test
```

## Linked floors (`levels.mjs`)

`createLevels({ floors, links })` joins flat grids with **directed** links. Floors that overlap in XY are
not adjacent unless a link says so. `route({ from, to, width })` returns the link ids in order and one
local goal per leg; steer each leg with `navFlowAt(levels.legField(route, leg), x, y)`.

| `status` | meaning |
|---|---|
| `ok` | `linkIds`, `localGoals`, `cost` in cell steps, `revision` |
| `blocked` | only closed links stand in the way (`closedLinkIds`) |
| `unreachable` | opening every link would not help: direction, clearance, walls, or an endpoint inside an obstacle |

Ties go to the lower cost, then fewer links, then the lower link id.

What each cached result depends on:

| cached | key | dropped by |
|---|---|---|
| goal field (one `NavGrid` sweep) | floor, floor revision, goal cell | `setObstacles` on that floor only |
| route | start cell, goal cell, width | any change: `setOpen`, `reviseLink`, `setObstacles` |

A route planned before the latest change is stale and `legField` throws, even if the change could not
have affected it. Closing, reopening or re-pricing a link therefore costs a graph search and no sweep.

`npm run measure:levels` writes [`results/levels.json`](./results/levels.json): sweeps and replan time per
kind of change, and the route costs next to a reference that searches one plain graph of every cell
(`levels-reference.mjs`). The fixture is 2 floors of 50 cells and 3 links, so the times only show relative
work.

Limits: clearance applies to links, not to passages within a floor (inflate obstacles for that); the
graph search is a linear scan, meant for tens of links; a wall on a floor reads as `unreachable`, not
`blocked`.
