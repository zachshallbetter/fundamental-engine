# @fundamental-engine/dom

**The platform layer for [Fundamental](../core)** — the native browser primitives the engine wishes
existed, built on the ones it has. The core is renderer-agnostic; this package owns DOM participation:
it supplies the browser host, the six registries that let the engine treat the DOM as a connected,
measurable, semantic environment, the frame scheduler that keeps reads and writes from thrashing, and
the runtime that runs recipes and binds data.

→ Live at **[fundamental-engine.com](https://fundamental-engine.com)**.

## Install

```sh
npm i @fundamental-engine/dom
```

The public surface is frozen for `0.x` (see
[API stability](../../docs/canonical/api-stability.md)).

## The browser host

The core's `createField` is renderer-agnostic and requires a `FieldHost`. `browserHost()` is the
canonical DOM implementation, and `createBrowserField()` is the host-bundled shortcut:

```ts
import { createField } from '@fundamental-engine/core';
import { browserHost, createBrowserField } from '@fundamental-engine/dom';

const canvas = document.querySelector('canvas')!;
const field = createField(canvas, { host: browserHost() });
// or, equivalently:
const same = createBrowserField(canvas, {});
```

For overlay readings (drawn on a second canvas in front of the content), `createOverlaySurface()`
creates and places that canvas the way `<field-root>` does — fixed, click-through, `aria-hidden`,
marked `data-field-overlay` — with a configurable blend mode and stacking level:

```ts
import { createBrowserField, createOverlaySurface } from '@fundamental-engine/dom';

const surface = createOverlaySurface(document, { blend: 'screen', zIndex: 5 }); // the defaults
const field = createBrowserField(canvas, { overlay: 'grid', overlayCanvas: surface.canvas });
// core sizes the surface's backing store; `surface.destroy()` removes it after `field.destroy()`.
```

## The platform

`createFieldPlatform(root)` wires the six native-first registries on a root element and a frame
scheduler that runs them in order: **discover → read → compute → state → write → render**.

| Registry | Role |
|---|---|
| `MeasurementRegistry` | frame-stable geometry snapshots (read-phase only) |
| `StateRegistry` | typed numeric / boolean / vector2 element state (not ARIA) |
| `FeedbackRegistry` | write-phase CSS vars + thresholded, debounced events |
| `RelationshipRegistry` | normalize native links (`href#id`, `aria-controls`, `for`, …) into one graph |
| `readRelationships(field, registry)` | one list of a page's relationships: the field's `addEdge` edges plus the registry's, each tagged with its `source` |
| `VisualBindingRegistry` | bind a Canvas / SVG / WebGL visual layer to its semantic source |
| `OverlayRegistry` | relationship / field-line / debug render layers |

<!-- check:readme-code prelude: declare const card: HTMLElement; -->
```ts
import { createFieldPlatform } from '@fundamental-engine/dom';

const platform = createFieldPlatform(document.documentElement);
platform.measure.register(card, { role: 'body' });
platform.state.set(card, 'density', 0.72);
platform.feedback.bind(card, { density: '--field-density' });
platform.feedback.threshold(card, 'field:lit', { metric: 'density', enter: 0.7, exit: 0.45 });
platform.tick(); // run one frame through the scheduler
```

`createFieldPlatform` returns a `FieldPlatform` — the surface the inspector and tools read.

## Field Patterns and data

The platform runs Field Patterns and binds application data to the field. `compilePattern()` (the pure
compiler) lives in [the core](../core); application lives here. (`applyRecipe` / `recipeById` /
`compileRecipe` remain as deprecated aliases until 1.0.)

<!-- check:readme-code prelude: declare const listEl: HTMLElement; declare const tasks: { id: string; title: string; priority: number }[]; declare const nextTasks: typeof tasks; -->
```ts
import { applyPattern, bindData } from '@fundamental-engine/dom';
import { patternById } from '@fundamental-engine/core';

// Run a pattern over a region; inspect the live run.
const applied = applyPattern(root, patternById('reading-field')!);
applied.inspect(); // { frame, measurements, relationships, lint }

// Bind records → bodies. Updates diff by id; removed records decay out.
const binding = bindData(listEl, tasks, (t) => ({
  id: t.id,
  body: { tokens: ['attract'], strength: 0.4 + t.priority },
  metrics: { priority: t.priority },
  label: t.title,
}), { pattern: 'priority-well' });
binding.update(nextTasks);
```

`computeMetrics()` (pure) turns measurements and relationships into the metric values recipes track.

## Lint

`lintPlatform(platform)` runs pure rules over the live registries and the markup (missing
relationship targets, sinks that capture without `data-feedback`, styles reading feedback
variables no body writes, unregistered state, overlays without links, off-phase measurement,
orphan visuals, …) and returns structured diagnostics. The inspector reads it each frame.

## Dependency direction

Strict and one-way: **`platform → core`**. The core stays renderer-agnostic and never imports this
package. During the migration window, writes mirror `--field-*` to `--forces-*` and `field:*` events to
`forces:*`. See [`docs/canonical/platform-architecture.md`](../../docs/canonical/platform-architecture.md).

## Related

[`Fundamental`](../core) · [`@fundamental-engine/elements`](../elements) · [`@fundamental-engine/react`](../react) ·
[`@fundamental-engine/vanilla`](../vanilla) · the [documentation map](../../docs/README.md).

## License

MIT © Zach Shallbetter
