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
| route | start cell, goal point, width | any change: `setOpen`, `reviseLink`, `setObstacles` |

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

## Shared goal fields (`goal-fields.mjs`, `scale.mjs`)

`createGoalFields({ capacity })` shares one `NavGrid` sweep among agents, keyed by surface, topology
revision, cost input and goal cell. A new revision drops that surface's fields; past `capacity` the least
recently used field goes. Agents move and separate in host code.

`npm run measure:scale` writes [`results/scale.json`](./results/scale.json): both strategies on a 40 x 24
cell surface, 120 ticks, 6 measured trials after one warm-up, clustered and dispersed placement.

### Result

Measured headless on Apple M4 Pro (14 cores), Node v26.15.1, core 0.12.0, with other work
running: load average 11.5 to 14.3. Compare the two columns, not the absolute times. Times are
routing only, in milliseconds per tick, dispersed placement (clustered is in the JSON).

| agents | goals | per agent median / P95 | shared median / P95 | total ratio | sweeps, shared | retained, shared |
|---|---|---|---|---|---|---|
| 12 | one | 0.057 / 0.075 | 0.003 / 0.006 | 16.004x | 1 of 1440 | 3,840 B |
| 12 | several | 0.059 / 0.089 | 0.003 / 0.004 | 18.374x | 4 of 1440 | 15,360 B |
| 12 | changing | 0.064 / 0.118 | 0.003 / 0.015 | 10.363x | 15 of 1440 | 15,360 B |
| 12 | unique | 0.063 / 0.072 | 0.003 / 0.004 | 14.971x | 12 of 1440 | 46,080 B |
| 60 | one | 0.326 / 0.393 | 0.014 / 0.016 | 22.184x | 1 of 7200 | 3,840 B |
| 60 | several | 0.32 / 0.379 | 0.015 / 0.029 | 18.973x | 4 of 7200 | 15,360 B |
| 60 | changing | 0.301 / 0.378 | 0.015 / 0.031 | 17.426x | 15 of 7200 | 15,360 B |
| 60 | unique | 0.324 / 0.608 | 0.017 / 0.031 | 15.994x | 60 of 7200 | 230,400 B |
| 150 | one | 0.758 / 0.962 | 0.027 / 0.055 | 24.616x | 1 of 18000 | 3,840 B |
| 150 | several | 0.779 / 1.161 | 0.029 / 0.054 | 24.116x | 4 of 18000 | 15,360 B |
| 150 | changing | 0.74 / 0.96 | 0.03 / 0.058 | 22.31x | 15 of 18000 | 15,360 B |
| 150 | unique | 0.949 / 2.445 | 0.037 / 0.186 | 16.731x | 150 of 18000 | 576,000 B |
| 300 | one | 1.81 / 2.746 | 0.063 / 0.107 | 29.433x | 1 of 36000 | 3,840 B |
| 300 | several | 1.581 / 2.418 | 0.061 / 0.139 | 24.533x | 4 of 36000 | 15,360 B |
| 300 | changing | 1.566 / 2.082 | 0.061 / 0.1 | 23.547x | 15 of 36000 | 15,360 B |
| 300 | unique | 1.771 / 2.317 | 0.071 / 0.117 | 19.665x | 300 of 36000 | 1,152,000 B |

`changing` moves its four goals every 30 ticks and shuts a room's only door for a quarter of the run;
agents outside then read as unreachable and hold still. The tests check every shared field against a cold
rebuild on each tick and that both strategies move every agent identically.

### Crossover

The table above mixes two kinds of reuse: between agents, and across ticks. Here every goal is new each
tick, so only sharing between agents is left (dispersed; one field is 3,840 B):

| agents | new goals per tick | per agent median | shared median | total ratio |
|---|---|---|---|---|
| 12 | 1 | 0.066 | 0.01 | 6.377x |
| 12 | 4 | 0.07 | 0.03 | 2.385x |
| 12 | 12 | 0.077 | 0.085 | 0.915x |
| 60 | 1 | 0.308 | 0.025 | 11.819x |
| 60 | 4 | 0.31 | 0.044 | 7.126x |
| 60 | 12 | 0.328 | 0.097 | 3.435x |
| 60 | 60 | 0.358 | 0.422 | 0.892x |
| 150 | 1 | 0.738 | 0.053 | 14.168x |
| 150 | 4 | 0.78 | 0.071 | 10.962x |
| 150 | 12 | 0.78 | 0.119 | 6.924x |
| 150 | 60 | 0.855 | 0.433 | 1.953x |
| 150 | 150 | 0.881 | 1.015 | 0.893x |
| 300 | 1 | 1.493 | 0.114 | 13.853x |
| 300 | 4 | 1.491 | 0.117 | 13.259x |
| 300 | 12 | 1.585 | 0.164 | 10.013x |
| 300 | 60 | 1.771 | 0.51 | 3.395x |
| 300 | 150 | 1.798 | 1.096 | 1.572x |
| 300 | 300 | 1.744 | 2.073 | 0.845x |

Shared fields win while agents outnumber distinct goals. When every agent has its own new goal there is no
reuse, and the cache is slower (0.845x to 0.915x of per-agent speed) while still holding up to 512 dead fields
(about 2 MB).

### Limits

- Per agent means a sweep for every agent on every tick. A host that kept one field per agent until its
  goal or the topology changed would avoid most of that in the unchanging rows; that variant is not measured.
- Routing excludes collision separation (spatial hash), timed on its own: at 300 agents its median was
  0.092 to 0.175 ms, more than shared routing. It does not prevent overlap and is not crowd avoidance.
- Allocation figures in the JSON count the two typed arrays a sweep and a cached field take; other objects
  are not counted. Retained bytes are the measured `arrayBuffers` drop when the cache is cleared.
- 30 setup and teardown cycles of 300 agents left `arrayBuffers` at 152,715 B, the same as after the first.
- One surface, one machine, Node only. No device or browser measurement.
