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

## Explained route costs (`costs.mjs`)

`NavGrid` counts steps and accepts no cell costs, so `costField(grid, goal, samples, weights)` is a host
sweep (Dijkstra) over the grid's `blocked` mask, which stays authoritative: blocked cells are never
entered, whatever the samples say. `explainRoute` returns the chosen route and the routes forced through
each named waypoint, each with `steps`, `base`, `density`, `exposure`, `attraction` and `total`.

Costs are integers in thousandths of a step. Entering a cell costs
`1000 + wd × density + we × exposure − wa × attraction`.

| influence | sample per cell | weight (thousandths of a step per unit) |
|---|---|---|
| `density` | agents in the cell, 0 to 8 | 0 to 4000 |
| `exposure` | exposed fraction, 0 to 1 | 0 to 20000 |
| `attraction` | fraction, 0 to 1 | 0 to 900, so every step still costs at least 100 |

Out-of-range or non-finite samples, unknown names, wrong lengths and grids over 65,536 cells throw. With
no samples or no weights, the distances equal `navFlowField`'s times 1000 on every cell.

- **Work** per update is one sweep: each open cell settles once, at most `4 × cells + 1` queue pushes
  (`work` in the result). `explainRoute` adds one sweep per waypoint.
- **Ties:** among equal next steps the first of west, east, north, south wins.
- **`revision` and `seed`** are the caller's and are echoed back. `fluctuate` is a seeded sample jitter.
- **Host choices**, none of them core behavior: the influences, their units and weights, when to replan,
  and any hysteresis. There is none here, so inputs that hover around a tie flip the preferred route.
- **Missing contract:** the library has no weighted sweep, and `navFlowAt` reads step distances only, so
  a weighted route is followed cell by cell. No core API is proposed by this example.

The samples are caller-supplied; this example does not compute transport or diffusion.
