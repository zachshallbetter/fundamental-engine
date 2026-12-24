# Fundamental for Swift

The reciprocal field engine — elements bend the field; the field's density bends them back —
as a native Swift package for **iOS**, **macOS**, and **visionOS**.

This is a port of the [Fundamental](https://fundamental-engine.com) JS engine, not a reinterpretation.
The package layout, the API surface, and the physics mirror the npm packages one-to-one;
where the two diverge it is a bug (or listed under [Parity](#parity) below). The sibling
[**Android / Kotlin** port](../android/README.md) takes the same approach and is held to the same
shared cross-plane conformance golden.

## Packages

| Swift target      | npm equivalent       | What it is |
|-------------------|----------------------|------------|
| `FundamentalCore`     | `@fundamental-engine/core`     | The pure physics: particles, bodies, forces, the integrator, formations, reactions. Zero platform imports. |
| `FundamentalPlatform` | `@fundamental-engine/dom` | The six-phase frame scheduler (`discover → read → compute → state → write → render`) and the registries (measurement, state, feedback, relationships, visual bindings, overlays). |
| `FundamentalVanilla`  | `@fundamental-engine/vanilla`  | The universal imperative API: `FieldField`, `mountField`. One import, every Apple platform — the host (UIKit / AppKit / RealityKit) is selected internally at compile time. |
| `FundamentalSwiftUI`  | `@fundamental-engine/react`    | The declarative adapter: `FieldView`, `.fieldBody()`, `.fieldBurst()`, the `fieldHandle` environment value. |

Anything platform-specific lives in `FundamentalVanilla/Hosts/` as an internal implementation
detail. Consumers never import UIKit/AppKit/RealityKit through this API.

## Usage

### Vanilla (the universal imperative API)

```swift
import FundamentalVanilla

// managed mount — mirrors `new FieldField()` / `mountField()`
let field = FieldField(in: myView)            // myView: UIView or NSView
field.scan()                                  // discover bodies in the view tree
field.setFormation("wells")
field.burst(x: 200, y: 300)                   // the JS-shaped call
field.burst(at: tap.location(in: myView))     // or a CGPoint from a gesture
field.pause()                                 // stop the display link (state retained) —
field.resume()                                //   e.g. around a .sheet / .fullScreenCover
// …
field.destroy()
```

```swift
// custom host — mirrors passing your own { canvas }
let field = FieldField(host: myHost, renderer: myRenderer)
```

### SwiftUI

```swift
import FundamentalSwiftUI

ZStack {
    FieldView(options: .init(accent: "#4da3ff", render: .dots))
    ContentView()
        .fieldBody(tokens: ["attract"], strength: 1.2, range: 150)
}
```

### visionOS (volumetric)

```swift
// any RealityKit Entity hierarchy can host the field; the simulation runs in
// native 3D — depth is a real axis, not a projection trick.
let host = RealityFieldHost(root: rootEntity, width: 1.0, height: 0.6, depth: 0.4)
let field = FieldField(host: host)
```

## The z axis

The engine is **3D-native**: every position, velocity, and force is a `SIMD3<Float>`.
The JS engine is 2D because the DOM and `CanvasRenderingContext2D` are; that constraint
doesn't exist here, and some of the physics is simply more correct in 3D — magnetism's
Lorentz rotation has a real axis, orbits have a plane, walls are boxes.

**Flat is the default, and flat is exact.** A mount with `depth: 0` (the default
everywhere) runs the whole simulation in the z = 0 plane, and every formula reduces to
the JS math exactly — same falloffs, same constants, same behavior. The conformance rule:
at z = 0, a Swift field and a JS field given the same inputs produce the same motion.

This is **machine-checked across planes** (#526): `pnpm gen:golden` fires the canonical
forces through the f64 JS engine and writes the frame-0 force deltas to
`Tests/FundamentalCoreTests/Fixtures/conformance-golden.json`; `GoldenConformanceTests`
then makes the f32 Swift engine reproduce every one within tolerance. The JS CI gate
(`pnpm check:golden`) fails if the golden drifts from the JS math; the Swift CI legs fail
if a Swift force drifts from the golden. A divergence is a Swift bug — fix the force, never
loosen the tolerance.

Three ways to open the third axis:

```swift
// 1. flat (default) — byte-equivalent to the JS field
let field = FieldField(in: myView)

// 2. a shallow volume behind a flat surface — matter drifts in z, rendered through a
//    perspective projection (size/opacity recede with depth). iOS/macOS.
let field = FieldField(in: myView, depth: 300)

// 3. fully volumetric — visionOS, real meters, no projection
let field = FieldField(host: RealityFieldHost(root: entity))
```

`depth` opens the *volume*, never changes the *math*: z-seeding, z-wander, toroidal
z-wrap, and 3D thermal kicks all key off `volume.depth > 0`, and the force laws are the
same equations either way. The same `burst(x:y:)` call works in all three — `z` defaults
to 0.

## Architecture

```
FieldHost (protocol)               ← the only per-platform code
 ├─ UIKitFieldHost     (internal)    CADisplayLink, UIView geometry
 ├─ AppKitFieldHost    (internal)    CVDisplayLink, NSView geometry
 ├─ RealityFieldHost   (internal)    Entity hierarchy, volumetric
 └─ your custom host   (public)      headless renderers, tests, new platforms

FieldEngine                        ← the createField loop: pool, env services,
                                     formation easing, step, feedback easing
FieldRenderer (protocol)           ← the render seam
 └─ CoreGraphicsFieldRenderer        the `dots` mode on a CALayer
```

This mirrors the JS seam exactly: `browserHost()` is the one thing `@fundamental-engine/dom`
swaps per environment, and `FieldHost` is its Swift counterpart. Everything above the
host — the integrator, the forces, the registries — is platform-free and identical
across all three OS targets.

Two deliberate representation choices (semantics over idiom):

- **`Particle` and `Env` are classes.** The JS engine mutates particles through neighbour
  lists (`collide` exchanges momentum with `q` directly) and mutates `env.dx/dy/dist` per
  body–particle pair in the hot loop. Reference semantics keep the port line-for-line;
  value types would have forced a different algorithm.
- **`Force.hasModify` replaces the JS `f.modify` existence check.** A Swift protocol
  default can't be distinguished from an implementation, so modifier forces declare it.

## Parity

Ported and tested — the full engine:

- **The integrator** (`integrator.ts`, line-for-line): captured-matter drift, the wave
  current (§2.3), formation currents, shaped sources, the 2.56× range cull, feedback
  density + thermodynamic sampling, condition gates, the modifier contract (spotlight →
  screen → resonate), cross-body screen attenuation, conserved attention, first-class
  mass, the `c` velocity cap, friction/heat decay, wander, mortal age, toroidal wrap,
  the source pass.
- **Integrator modes** (`Env.integrator` / `FieldOptions.integrator` — the JS mirror, doc 04
  §Step 3 + #659/#959): `.legacy` (the default — byte-identical semi-implicit Euler), `.fixed`
  (dt-scaled per-step decays, `FRICTION^dt`), and the opt-in second-order `.velocityVerlet` —
  position full-step BEFORE the force pass (`x += v·dt + ½·a·dt²`), a′ read as the pass's net
  Δv/dt, velocity half-step average, with kinematic velocity-REPLACING forces treated as
  discontinuities (never averaged; stored acceleration resets). Non-symplectic by design (the
  decays sit outside the scheme): it buys positional accuracy, not conservation — count stays
  the invariant. Pinned by `IntegratorVerletTests`, the JS `integrator-verlet.test.ts` suite
  test-for-test.
- **The determinism seam** (`Env.rng` / `FieldOptions.rng` — the JS #371 mirror; #974): ALL engine
  randomness — pool seeding, the integrator's brownian wander, force jitter (thermal / jet / morph /
  spawn), spark counts + directions, wave-bound riders, supernova release angles — flows through one
  injectable `() -> Float`. Unseeded (the default) is the platform generator, unchanged; pass
  `seededRng(seed)` (the mulberry32 mirror of the JS `record/rng.ts`) and a run reproduces
  bit-for-bit. Pinned by `DeterminismTests` (the core seam) + the whole-run fingerprint suite in
  `FundamentalVanillaTests`.
- **All 37 forces.** The canonical nine (§6: attract, jet, tether, wall, stream, repel,
  viscosity, swirl, sink); the natural primitives (§20.10: gravity, charge, magnetism,
  thermal, collide, diffuse, propagate, memory — the grid-backed three run against real
  scalar grids); the designed extended set (§20.3: lens, gate, buoyancy, shear,
  crystallize, align, wind, cohesion, pressure, link, hunt, morph, spawn, resonate,
  spotlight, screen, pigment, fieldflow, warp, relief). Stage B `field()` structure hooks
  (dipole, monopole, gravity well) included.
- **Scalar grids** (`scalar-grid.ts`): the three stepping modes — diffuse (explicit heat
  equation), wave (leapfrog, CFL-clamped), memory (slow decay) — with bilinear sampling
  and central-difference gradients.
- **Currents** (§2.3/§24): the five carrier waves, the bound shimmer pool, wave pulls.
- **The bound↔free reservoir** (§2.4): wave-healing, tearing (burst/supernova/forces),
  charge induction — count conserved throughout.
- **Flow focus** (`flow.ts`): `flowTo`/`clearFlow` with linear-falloff pull, live.
- **Formations** (§7), **reactions + accretion** (§23/§6.9), **feedback** (§8),
  **conditions** (§5: active/fast/slow/hot/cool/scrolling).
- **Measured thermodynamics** (workover §"Metrics"): entropy/coherence/temperature from
  the accumulator sums, exported through the feedback sink.
- **Conserved attention** (§2.4): the rest-neutral, total-conserving multiplier model +
  the water-filling allocator. **Cross-boundary causality** (Concept 4): conserved
  density spillover → the `lit` channel.
- **Weights + temporal kernels** (`weights.ts`/`temporal.ts`): log-normalization, the
  weight→strength contract, imminence/freshness/retention/phase.
- **Overlay readings** (Field Surfaces): streamlines, force-vectors, field-lines
  (traced), grid (deformation), temperature/energy (iso-contours via marching squares),
  path, data — additive stacks on the render surface.
- **Render modes** (§20.6): dots, trails, links, metaballs (marching squares), voronoi
  (nearest-site walls), streamlines, flow (dots and streamlines), lic (the field as
  texture), knockout (matter punched out of an accent sheet), depth (perspective by `z`),
  blackbody (colour by energy), redshift (colour by motion), none (signals-only) — plus waves, the bound
  shimmer, sparks (§23), and the heatmap glow (H1) on the CoreGraphics backend.
  Matter presentation matches the JS treatment (#416/#417): every free particle is a
  soft ADDITIVE glow — a wide faint bloom under a crisp core (`particleSprite`, the
  exact field.ts size/alpha/falloff math) — and captured matter (`p.cap`, §6.9) draws
  as the dim orbital cloud (small fixed accent dots), never linked/streaked/splatted as
  free matter. Both backends share the sprite + tint math (`RenderModes.swift`), pinned
  by `ParticleSpriteTests` (exact numbers), `SoftGlowRenderTests` (deterministic
  pixels through the real CG surface), and the `VisualSnapshot` glow signature.
  DIVERGENCES (host-API/perf-forced): CG batches dots into per-color path fills, so
  same-bucket overlaps fill once instead of summing per particle; Metal's fragment
  shader soft-steps every disc edge where canvas arcs are hard-edged; CG `trails`
  streaks by velocity instead of the canvas faded-clear accumulation.
- **Recipes** (authoring §5): schema + validation + the compiler, with the locked
  64-recipe catalog embedded from the canonical `recipes.json` (4 tiers × 16, never
  hand-retyped) — every recipe validates against the standard registry in the tests.
- **Substrate READ API — `query()`** (JS #837 / critical-path 02): `FieldHandle.query(_:)` answers a
  structured, read-only question over the live field — bodies (identity + rect + tokens + metrics:
  density/count/engaged/load), the active formation, field-level metrics (`particles`/`bodies`/
  `meanDensity`), and relationships (identity-keyed endpoints) — scoped by a point/rect/global region and
  an `include` filter. The result (`FieldQueryResult`) mirrors the JS shape 1:1 so a reading serializes
  identically across planes; tested (`SubstrateParityTests`). `projections` is populated from the field's
  projection registry (see below); the `influences`/`lens` lanes are present-but-empty for now (no impulse
  accumulator or lens lane in the port yet).
- **Substrate READ API — `snapshot()`** (JS critical-path 03): `FieldHandle.snapshot(_:)` captures the
  field's STATE at a frame — a portable, serializable `FieldSnapshot` (bodies with identity + rect +
  position + tokens + metrics, the active formation, field-level metrics, relationships). Distinct from
  the perf `FieldPerfSnapshot`. Body `data` is WITHHELD by default and included only when the caller opts
  in (`includeData` / a permissive `profile`) AND the runtime `FieldPolicy` permits it; a `public`
  profile strips it even against an explicit `includeData: true` (TIGHTEST-wins, `resolveSnapshotFlags`).
  `createdAt` is the field clock (`env.t`, deterministic), `id` is `snap-<frame>-<n>`, `version` is
  `FIELD_VERSION`. The result mirrors the JS shape + the Kotlin port 1:1; tested (`SubstrateParityTests`).
  `projections` is populated from the field's projection registry (see below); `influences` is
  present-but-empty for now.
- **Substrate READ API — `diff()`** (JS critical-path 03): `FieldHandle.diff(_:_:)` is a PURE comparison of
  two `FieldSnapshot`s (no live field access, no mutation) reporting what changed by lane — `bodyChanges`
  (added/removed/changed, with per-metric before/after over the union of metric keys, missing read as `0`),
  `relationshipChanges` (keyed by `from`+`to`+`type`, carrying the differing `strength`/`active`),
  `metricChanges` (field-level, key union, missing → 0), and `formationChanges` (activated/deactivated set
  difference). The handle method delegates to the free `diffFieldSnapshots(_:_:)`; the `MetricDelta` /
  `BoolDelta` named structs stand in for JS's inline `{ from, to }` (matching the Kotlin port). The
  `FieldDiff` shape + field names + comparison semantics mirror the JS core and the Kotlin `:fundamental-core`
  port 1:1; tested (`SubstrateParityTests`).
- **Substrate READ API — `replay()`** (JS critical-path 03 phase 2): `FieldHandle.replay(_:_:_:)` explains
  HOW the field changed between two `FieldSnapshot`s — a PURE, ordered narration composed from the diff, in
  canonical lane order: formations → relationships (formed/dissolved/strengthened/activated) → bodies
  (entered/left, then per-metric moves) → forces. Every `CausalReplayStep` is stamped with `b`'s frame/time
  and carries the structured before/after in `contribution`; `ReplayOptions.focus` drops steps not touching
  that body id. The handle method delegates to the free `replayFieldSnapshots(_:_:_:)` (which composes
  `diffFieldSnapshots`). The `force` lane derives from each snapshot's `influences` — empty-for-now on this
  port (no impulse accumulator), so that lane is dormant while formation/relationship/measurement/metric are
  fully live; it comes alive unchanged once an accumulator lands. `CausalReplay` / `CausalReplayStep` /
  `CausalCause` / `ReplayOptions` shape + field names + step ordering + phrasing mirror the JS core and the
  Kotlin `:fundamental-core` port 1:1; tested (`SubstrateParityTests`).
- **Substrate — projection registry** (JS critical-path 05): `FieldHandle.projections` is the field's
  `ProjectionRegistry` — register named `FieldProjection`s that map field STATE onto an output surface, and
  read their metadata (`FieldProjectionInfo`) back through `query()` / `snapshot()` `projections`.
  GOVERNANCE: a projection reveals state; it MAY NOT mutate the field (no forces, no body/metric writes) —
  enforced structurally (`apply` receives a plain reading + a target, never the field) and proven by the
  no-mutation tests (particle count identical over N frames with a projection bound + auto-applying). Bound
  projections auto-apply once per write phase (after feedback) via the after-tick hook — read-only, never
  moving matter. Portable surfaces on this plane: `agent-json` (`agentJsonProjection` / `agentJsonTarget`,
  incl. JS-parity whole-float JSON serialization) and a generic host `callback` (`callbackProjection` /
  `callbackTarget`); the web surfaces (`css` / `dom-attribute` / `svg`) are declared in the surface enum for
  metadata parity but are web-first (they live in `@fundamental-engine/dom`). NAME NOTE: the host SPI
  coordinate projection is spelled `HostProjection` here so the substrate `FieldProjection` keeps its
  cross-plane public name (Kotlin separates the two by package — `runtime` vs `engine`). `register` /
  `unregister` / `get` / `list` / `apply` / `bind` shape + semantics mirror the JS core and the Kotlin
  `:fundamental-core` port (#936) 1:1; tested (`ProjectionRegistryParityTests`). **This completes the
  substrate READ API — `query` / `snapshot` / `diff` / `sample` / `replay` / `projections` — at cross-plane
  parity on both native planes (Swift + Kotlin).**
- **Force-probe — `sample(x:y:)`** (JS #816): `FieldHandle.sample(x:y:)` returns the net force vector a
  free particle would feel at a world-space point, summed over all active bodies via the shared `forceAt`
  streamlines probe (velocity- and charge-dependent forces contribute through their `field()`). Read-only
  and safe between ticks; the same routine the agent consumers use. Field/world coordinate space, matching
  `query`/`snapshot` rects and the JS golden. Mirrors the Kotlin `:fundamental-core` port 1:1; tested
  (`SubstrateParityTests`).
- **Loop lifecycle — `pause()` / `resume()` + presentation-aware auto-pause** (#605):
  `FieldHandle.pause()` stops the host's display link outright (simulation state fully retained);
  `resume()` restarts it. Both idempotent; an explicit pause is *sticky* — a host visibility resume
  never overrides it — and the engine re-bases its frame clock on resume so a long pause can't
  integrate as elapsed time (the first resumed frame runs at `dt = 1`). The hosts drive the same gate
  automatically through the visibility seam: `UIKitFieldHost` observes the app + scene background/
  foreground notifications (`UIApplication.didEnterBackground`/`willEnterForeground`/`didBecomeActive`,
  `UIScene.didEnterBackground`/`willEnterForeground` filtered to the view's scene) and
  `AppKitFieldHost` observes app hide/unhide + window occlusion — the native analog of the web
  field's Page Visibility pause (`browserHost.hidden()` + `onVisibility` → rAF cancelled). Each host
  also has an `isPaused` SPI folded into `isHidden` for compositions that hold the host rather than
  the handle. SwiftUI does NOT hide views covered by `.sheet`/`.fullScreenCover` — call `pause()` on
  presentation and `resume()` on dismiss. Tested (`PauseResumeTests`).
- **Vanilla surface** (§13): the full FieldHandle.

- **Interaction**: `pointer` / `clearPointer` (SwiftUI: `.fieldPointer()`), `pulse`, `focus` / `focusState`,
  `navigate` / `clearNavigation`. An `AgentSpec(at:…)` agent is moved by the field and can navigate; an
  `AgentSpec(position:…)` agent is moved by the app and only samples it. `on(_:_:)` also delivers `enter`,
  `exit`, `met` and `focus`, at the end of the frame. The `next` channel and the lean toward the next Tab
  stop need a host that knows the key order: AppKit does, UIKit does not.

Not yet ported (the platform-adjacent tranche — most is DOM-specific and maps to
different Swift idioms):

- The platform package's DOM modules: apply-recipe (DOM application), bind-data,
  text-bodies, flip, export-dom — their Swift counterparts are view-tree concerns
- The frame governor + experiential metrics pipeline (`governor.ts`, `metrics.ts`)
- Inspect/diagnostics tooling, the conformance harness, semantic/visual registries

Where Swift differs:

- A body with `move` never writes a view's frame. The field sets a transform, opacity and visibility on top of layout (`.fieldBody` does the same in SwiftUI) and removes them when the body or the field goes. On AppKit the view still takes clicks at its layout position
- `BodySpec.onMove` gives the same motion to a body with no view. `authority: .dynamic` has the field own the position; read it from `BodyHandle.center`
- `BodyTrigger` runs a closure on both edges of a state, which covers `data-on` and `data-class`. `data-emit` has no counterpart: a native view cannot be cloned, so add bodies yourself
- The field's depth belongs to the host (`FieldHost.volume`), so there is no `depth` option
- Metal draws dots, trails and links. CoreGraphics draws every other render mode, and any mode with a custom particle shape
- SwiftUI `.fieldBody()` is fully wired (registers as a programmatic body, tracks view geometry, and supports `onFeedback` callbacks). `engaged:` is live, and a trailing `configure` closure sets any other `BodySpec` parameter (`when`, `capacity`, `pair`, `species`, …)
- `.fieldBody(intent:)`, `.fieldBody(role:)` and `.fieldBody(preset:)` compile to the same bodies as `data-intent`, `data-field-role` and `data-preset`. Outside SwiftUI, use `compileIntent`, `FieldRole.spec` and `addPreset`
- `absorbR` defaults to 10 and `capacity` to 30 on a Swift body; a JS body defaults to 64 and 60. Intents, roles and presets use the JS values
- A field nested inside another owns the bodies under its own root view; the outer field's scan stops there

## FieldLab — the showcase

The engine's pillars as live, interactive scenes, in a native macOS app:

```sh
cd swift
Scripts/package-fieldlab.sh   # build + bundle dist/FieldLab.app + launch
```

- **The tour** — nine scenes, each one claim proven live: Mass, Magnetism, Gravity Field,
  Attention, Causality, Volume, Source & Sink, Warp, Storm.
- **Motion and input** — nine scenes where the field moves the cards and the pointer reaches into
  the field: Drift, Make Room, Docking, Passage, Wake, Wayfinding, Pulse, Focus, Ripples. The canvas
  logs the field's own events (`enter`, `exit`, `met`, `docked`, `relocated`) as they fire.
- **The force catalog** — all 36 registered forces as browsable scenes (canonical /
  natural / extended), each with its honest minimum pairing and a one-line physics blurb.
- **The canon** — the locked 64 recipes, compiled and runnable, with each recipe's
  lanes (tokens · metrics · reduced-motion meaning) shown from the canon data.
- Every sidebar entry carries its description from the data — scenes their claim,
  forces their physics, recipes their intent.
- The inspector exposes everything live: formation, all twelve matter modes, all eight
  overlay readings, accent, density, and a frame-time readout.
- Cards are real AppKit views that ARE bodies: hover engages, the feedback sink glows
  them with gathered density. Click = burst, drag = flow focus; the motion and input scenes
  use the pointer for their own subject, and each one's caption says how.

### Rendering: Metal + CoreGraphics hybrid

Managed mounts render through `HybridFieldRenderer` when a GPU exists: the hot
per-frame layers — matter (dots / trails / links), the carrier waves, the bound
shimmer, sparks — draw on a `CAMetalLayer` (soft-circle instances + line primitives,
4× MSAA, two pipelines, ≤4 draw calls, ~0.1 ms CPU encode), while the CoreGraphics
layer above keeps the diagnostic readings and the CG-only matter modes (all
but dots, trails and links). `CoreGraphicsFieldRenderer` remains the complete single-layer
fallback — it draws everything when Metal is unavailable, and it's what the headless
snapshot and bench pipelines use deterministically.

Headless proof and performance:

```sh
swift run -c release FieldLabSnapshots /tmp/fieldlab   # render the tour to PNGs
swift run -c release FieldLabSnapshots --bench         # sim vs draw ms per configuration
```

## Building & testing

```sh
cd swift
swift build                  # macOS
swift test                   # 217 tests: unit + headless integration + cross-plane conformance + perf gate

# cross-platform checks
swift build --triple arm64-apple-ios17.0-simulator \
  --sdk $(xcrun --sdk iphonesimulator --show-sdk-path)
swift build --triple arm64-apple-xros1.0-simulator \
  --sdk $(xcrun --sdk xrsimulator --show-sdk-path)

# performance: measure (reported) vs gate (deterministic)
swift run -c release FieldLabSnapshots --bench   # sim/draw ms per scene/mode/reading — Bench.standardSweep
```

The test suite runs the *whole* engine headlessly — `HeadlessFieldHost` drives frames
synchronously, so the integration tests assert real behavior: an `attract` body charges
up (`d` rises) from gathered matter, friction bleeds burst energy back out, a volumetric
field spreads matter through z while a flat one provably stays planar.

**Performance has two halves.** `--bench` *measures* wall-clock (sim vs draw ms) for reasoning
about a change — reported, never CI-gated, because the field is fill-rate-bound and headless
rasterization exaggerates fill (real frame-time budgets need on-hardware measurement). What CI
*does* gate is the deterministic, machine-independent half: `PerfRegressionTests` runs a heavy
1200-particle field for 600 frames and asserts the work stays bounded — particle count conserved
(no leak / unbounded spawn), every value finite (no NaN/Inf blowup), velocity and heat in range.
That's the perf-bug class that actually ships — a runaway allocation or a divergent integrator —
caught without a clock. See [`docs/canonical/testing-and-conformance.md`](../docs/canonical/testing-and-conformance.md) §20.
