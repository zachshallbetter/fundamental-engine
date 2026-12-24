/**
 * createField — the browser entry point (§13).
 *
 * Mounts the simulation against a `<canvas>`: builds the particle pool, scans
 * the document for `[data-body]` bodies, runs the rAF loop (measure → reindex →
 * step → render), and exposes the public `FieldHandle`. Pure glue — the testable
 * physics lives in field-store / integrator / scanner.
 *
 * ── Renderer-agnostic (frontier) ──────────────────────────────────────────────────────
 * This engine touches NO DOM globals. Every environment touchpoint — viewport size, scroll, rAF,
 * reduced-motion, visibility, the scan root, and event wiring — goes through an injected
 * {@link FieldHost} (default `browserHost()`). The browser's `window`/`document` surface is isolated
 * in `browser-host.ts` (the one allowlisted DOM module, with `export.ts`). Pass `opts.host` to drive
 * the same engine from a different renderer/environment. Enforced by `dom-boundary.test.ts`.
 */

import type { AgentCapability, AgentFieldView, AgentViewOptions, AtomPayload, Body, ScalarGrid, BodyHandle, Env, FeedbackChannels, FieldHandle, FieldOptions, FieldPolicy, FieldQuery, FieldQueryInclude, FieldQueryResult, FieldBodyReading, FieldRelationshipReading, FieldInfluenceReading, FieldRect, FieldBodyIdentity, FocusSource, FocusInput, FocusState, FocusReadOptions, FocusEntry, FocusSourceShare, FieldSnapshot, FieldSnapshotOptions, FieldBodySnapshot, FieldParticleSnapshot, FieldDiff, FieldProjection, FieldProjectionInfo, ProjectionRegistry, ProjectionSource, FieldProjectionTarget, CausalReplay, ReplayOptions, Formation, IntegratorMode, OverlayInput, OverlayMode, Particle, Vec2, Vec3 } from './types.ts';
import { FieldStore } from './field-store.ts';
import { createRegistry } from './registry.ts';
import { step } from './integrator.ts';
import { scanBodies, measureBodies, measureBodyGeometry, refreshBodyAttrs, bodyFromElement } from './scanner.ts';

type MorphTargetHost = { resolveMorphTarget?: (body: HTMLElement, selector: string, originX: number, originY: number) => readonly { x: number; y: number }[] | undefined };
import {
  ShadowRegistry,
  REGISTER_BODY,
  UNREGISTER_BODY,
  UPDATE_BODY,
  type RegisterBodyDetail,
} from './shadow.ts';
import { easeFormation } from './formations.ts';
import { Heatmap } from './heatmap.ts';
import {
  buildWaves,
  buildBound,
  waveYat,
  waveRAt,
  type Wave,
  type BoundParticle,
  type WavePull,
} from './currents.ts';
import { healWaves, tearBoundNear, tearBoundByForces, induceCharges } from './reservoir.ts';
import { FORMATION_BY, PALETTE, type FormationId } from '../config/forces.config.ts';
import { resolvePalette } from '../config/palettes.ts';
import { THEMES, DEFAULT_THEME } from '../config/themes.ts';
import { clamp, hexToRgb, particleRGBInto, rgbToHex, sampleStops, type RGB } from '../math/math.ts';
import { feedbackTarget, feedbackWeight } from './feedback.ts';
import { defaultFeedbackSink } from './feedback-sink.ts';
import { thermoMetrics } from './thermo.ts';
import { attentionMuls } from './attention.ts';
import { freshness } from './temporal.ts';
import { updateRelationship, type RelationshipAgent } from '../agents/relationship.ts';
import { Thresholder } from '../agents/event-agent.ts';
import { spillover } from './causality.ts';
import { integrateOffset, anchorForce, elementMass, repelForce, densityPush, type ElementOffset } from './agents.ts';
import { releaseCaptured, sinkLoad, captureEdge, dischargeDisengaged } from './accretion.ts';
import { withinCapture, stepDock, dockTransform, type DockState } from './dock.ts';
import { FieldEventCoalescer, parseEventBindings, triggerActive, type EventBinding, type FieldEventMap, type FieldEventType } from './events.ts';
import { registerCoreForces } from '../forces/index.ts';
import { registerNaturalForces } from '../forces/natural.ts';
import { registerExtendedForces } from '../forces/extended.ts';
import { ScalarGridImpl } from './scalar-grid.ts';
import { sparkCount, burstImpulse, BURST_RADIUS } from './reactions.ts';
import { pulseAdd, pulseDecay, PULSE_FLOOR } from './pulse.ts';
import {
  linkAlpha,
  marchingCell,
  splatDensity,
  nearestSite,
  voronoiWalls,
  knockoutHoleRadius,
  radialVelocity,
  dopplerShift,
  wellWeight,
  redshiftShift,
  redshiftRGBInto,
  blackbodyT,
  blackbodyRGBInto,
  depthScale,
  depthProject,
  depthAlpha,
  depthBlurRadius,
} from './render-modes.ts';
import { canvas2dBackend, type RenderBackend, type Stroke } from './render-backend.ts';
import { createOverlayRecording } from './overlay-recording.ts';
import { forceAt, netField } from './streamlines.ts';
import { traceFieldLines } from './fieldlines.ts';
import { fieldLineSeeds } from './fieldline-seeds.ts';
import { flowBiasInto, makeFlowFocus, type FlowFocus, type FlowOptions } from './flow.ts';
import { licSeeds, licStep, licAlpha, LIC_STEPS, LIC_STEP_PX, type LicSeed } from './lic.ts';
import { tabSequence, tabSuccessor, tabCurrentInto } from './tab-order.ts';
import { makePointer, trackPointer, agePointer, pointerWakeInto, flingVelocity, type PointerOptions, type PointerState } from './pointer.ts';
import { navGrid, navFlowField, type NavObstacle } from './nav-grid.ts';
import type { BodyObserver, FieldHost } from './host.ts';
import { admits as admitsShare } from './agent-read-share.ts';
import { devWarnNoOp } from '../contracts/guards.ts';
import { FIELD_VERSION } from '../version.ts';
import { energyReport } from '../diagnostics/energy.ts';
import { accumulateAt } from '../diagnostics/probes.ts';
import { diffFieldSnapshots, replayFieldSnapshots } from './field-snapshot.ts';
import { lintProjections } from './governance.ts';
import { applyLens } from './query-lens.ts';
import { clonePolicy, applyRedactions, resolveSnapshotInclusion } from './snapshot-policy.ts';

// Shared draw/integrate scratch — reused across the per-particle and per-cell hot loops so an
// active flow focus and the particle draw don't allocate a `{x,y}` / `[r,g,b]` each iteration.
// Safe to share module-wide: each field's frame runs synchronously, and every read consumes the
// scratch before the next write (no overlapping lifetimes, no cross-instance interleaving).
/** What counts as a Tab stop inside a body (#943). The standard focusable set, minus anything
 *  explicitly removed from the sequence with `tabindex="-1"`. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Default steering gain for a navigating agent (#439) — px/frame² toward the goal. Chosen to read
 *  as purposeful without overwhelming the forces the agent is also feeling. */
const NAV_AGENT_GAIN = 0.6;

const _flowB = { x: 0, y: 0 };
/** shared scratch for the pointer wake — the per-particle path allocates nothing (#666). */
const _pointerW = { x: 0, y: 0 };
/**
 * Converts the pointer's px/SECOND velocity into the per-frame velocity the integrator speaks
 * (#666). 1/60 is the unit conversion; the extra 0.5 is taste — at a straight 1/60 a flick hands
 * matter the cursor's full speed and the swarm shoots off ahead of the hand instead of trailing it.
 */
const POINTER_WAKE_GAIN = 0.5 / 60;
const _rgb: RGB = [0, 0, 0];

// ── Focus / attention substrate (experimental) constants ────────────────────────────────────────
/** default half-life of a focus deposit, in the field's simulation-clock unit (env.t SECONDS) — attention
 *  halves in ~8s. freshness() is unit-agnostic, so at/now/halfLife share env.t's unit (seconds). */
const DEFAULT_FOCUS_HALF_LIFE = 8;
/** default cap on the focusState() sharp-tip digest. */
const DEFAULT_FOCUS_LIMIT = 8;
/** default salience floor for the sharp tip — drop entries below this. */
const DEFAULT_FOCUS_THRESHOLD = 0.05;
/** GC floor: drop a ledger source (and clear a body's salience) once its decayed weight falls below this. */
const FOCUS_FLOOR = 0.02;
/** focus-well gain: salience 1 → focusMul 1 + gain (a focused body's forces deepen by up to this fraction,
 *  clamped by FOCUS_MUL_MAX). ACTIVE: the field GATHERS where attention currently is — matter is pulled
 *  harder toward a focused attract body and relaxes as that salience goes stale (temporal.freshness). Any
 *  UNfocused body keeps the `mul === 1` fast path (focusMul stays undefined below the floor); bounded by
 *  FOCUS_MUL_MAX so a focused body can never destabilize the integrator. */
const FOCUS_GAIN = 1.0;
/** hard clamp on focusMul so a focused body can never destabilize the integrator. */
const FOCUS_MUL_MAX = 2;

/** A height-only resize within this many CSS px of the built viewport keeps the swarm (the mobile URL
 *  bar's show/hide delta is ~50–140px); see `resize()` in createField. */
const SOFT_RESIZE_PX = 160;
/** How long the viewport must hold still after a host resize event before the swarm is rebuilt for it. */
const RESIZE_REBUILD_MS = 150;

/**
 * `canvas` is the surface matter is drawn on. A field that never draws (`render: 'none'`, the
 * default) does not touch it, so a headless caller passes `null`. Asking such a field to draw
 * throws here, and `setRender` to a drawing mode later warns and stays signals-only.
 */
export function createField(canvas: HTMLCanvasElement | null | undefined, opts: FieldOptions = {}): FieldHandle {
  // Signals-only mode (`render: 'none'`, §13.7 / #297): the full simulation + feedback pipeline
  // runs, but the engine never acquires a 2d context for THIS canvas, never sizes its backing store
  // (it stays 0×0 — the allocation win), and never draws matter. The field exists purely as signals:
  // `--d`, `--load`, `--lit`, capture events, `scrollV()`. `ctx` stays null until `setRender` to a
  // drawing mode acquires it lazily (and sizes the store then) — so a field created with 'none'
  // allocates no MATTER surface at all unless asked to draw.
  //
  // What the mode does NOT withhold, as of the Field Surfaces amendment to §13.7, is a READING: an
  // overlay reading draws on a different, host-owned canvas, and a field that declares one gets it
  // whatever the underlay mode. The guarantee above is about matter; the coupling to the overlay was
  // incidental. A field that declares no reading — the default — is byte-identical to before: no
  // overlay canvas is requested, no context is acquired, and nothing is drawn anywhere.
  let ctx: CanvasRenderingContext2D | null = null;
  if ((opts.render ?? 'none') !== 'none') {
    if (!canvas) throw new Error(`Fundamental: render '${opts.render}' needs a canvas; pass one, or use render 'none'`);
    ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Fundamental: 2D canvas context unavailable');
  }

  // Field Surfaces: the optional OVERLAY surface, drawn in front of page content. Core only draws to
  // it (the caller owns the element + its fixed/pointer-events placement); its backing store is sized
  // in resize() to match the main canvas dpr. Keeps core DOM-free — the canvas is handed in.
  // The overlay canvas may be handed in eagerly (`overlayCanvas`) OR resolved lazily the first time an
  // overlay actually becomes active (`overlayCanvasProvider`, #676) — the host defers creating a
  // full-viewport light-DOM canvas until a reading is switched on, so the common `overlay: off` case
  // never adds a mix-blend canvas to the compositing tree at boot. Core stays DOM-free either way: the
  // host owns the element; core only draws to it.
  //
  // The overlay does NOT depend on the underlay's render mode (§13.7 amended — Field Surfaces Q-3).
  // `render: 'none'` is a statement about MATTER: the main canvas gets no context, no backing store
  // and no draw. A READING is a separate surface with its own host-owned canvas, so a signals-only
  // field that declares one still draws it. Nothing is provisioned for a field that declares no
  // reading, which is the default — `overlay: 'off'` still creates no canvas and acquires no context.
  let overlayCanvas: HTMLCanvasElement | null = opts.overlayCanvas ?? null;
  let overlayCtx: CanvasRenderingContext2D | null = overlayCanvas?.getContext('2d') ?? null;
  // The overlay draws exclusively through the RenderBackend contract (#373) — the structural
  // seam a WebGL/WebGPU surface implements later. Callers may inject one; the default wraps the
  // overlay's own 2d context.
  let overlayBackend: RenderBackend | null =
    opts.overlayBackend ?? (overlayCanvas && overlayCtx ? canvas2dBackend(overlayCanvas, overlayCtx) : null);
  /**
   * Resolve the overlay surface on demand (#676). If no canvas is bound yet but a provider was supplied,
   * call it once, acquire its 2d context + default backend, and size the backing store to the live dpr.
   * Idempotent — an already-resolved backend (eager canvas, injected backend, or a prior call) short-
   * circuits. Called the first time an overlay reading becomes active (`setOverlay`) and on the
   * `setRender('none' → …)` lazy path.
   *
   * It is deliberately NOT gated on the underlay `ctx`: a reading draws on its own surface, so a
   * signals-only field (`render: 'none'`) resolves one exactly like any other field (§13.7 amended).
   * That also retires the older shape of this function, which called the provider BEFORE the `ctx`
   * check and so left a signals-only host holding a canvas nothing could ever draw to.
   *
   * Sizing goes through `effectiveDpr`, the same ceiling `sizeSurfaces` applies, so the lazy path can
   * never open a surface at a higher DPR than the configured `dprCap` / quality tier allows.
   */
  function ensureOverlaySurface(): void {
    if (overlayBackend) return;
    // No `ctx` check (C-24, closed by Q-3): the two surfaces gate separately, so a signals-only field
    // that declares a reading paints it on this surface. The provider is still only asked when a
    // reading is active, so a field with `overlay: 'off'` never creates a canvas it cannot use.
    if (!overlayCanvas && opts.overlayCanvasProvider) overlayCanvas = opts.overlayCanvasProvider() ?? null;
    if (!overlayCanvas) return;
    overlayCtx ??= overlayCanvas.getContext('2d');
    if (!overlayCtx) return;
    overlayBackend = opts.overlayBackend ?? canvas2dBackend(overlayCanvas, overlayCtx);
    // Size to the live viewport (`resize()` only fires on change) through the SAME ceiling the
    // underlay uses (C-25). The raw host DPR ignores `dprCap` and the quality tier, so on a DPR-3
    // phone at tier 1 this lazy path allocated 2.25x the underlay's pixels — on the full-viewport
    // mix-blend layer, which is the most expensive surface in the tree — until the next resize.
    overlayBackend.size(W, H, effectiveDpr(host.viewport().dpr));
    invalidateOverlayFrame();
  }

  // Unchanged-overlay skipping. Every overlay reading is a pure function of field state, so a static
  // scene issues identical draw calls frame after frame — and each frame used to clear and re-stroke the
  // whole full-viewport surface anyway (at dpr 2, a ~3200×1600 raster pass for no visible change). Each
  // frame now records its calls first (overlay-recording.ts); when the recording equals the last one,
  // the surface already shows it and nothing is drawn. Only for the engine's OWN canvas backend, whose
  // pixels persist between frames — an injected backend (e.g. three's, which finalizes a frame on the
  // next clear()) keeps the draw-every-frame path. Anything that wipes or resizes the surface invalidates.
  const overlayOwned = !opts.overlayBackend;
  let overlayRec = createOverlayRecording();
  let overlayPrev = createOverlayRecording();
  let overlayPrevValid = false;
  let overlayDrawnW = -1;
  let overlayDrawnH = -1;
  function invalidateOverlayFrame(): void {
    overlayPrevValid = false;
  }
  /** may this frame be skipped if it records identically? — the surface must still hold the last frame. */
  function overlaySurfaceIntact(): boolean {
    if (!overlayPrevValid || !overlayCanvas) return false;
    // resized under us (another writer) — the backing store was reset, so its pixels are gone.
    if (overlayCanvas.width !== overlayDrawnW || overlayCanvas.height !== overlayDrawnH) return false;
    // a 2d context lost under memory pressure comes back blank — never trust it across a loss.
    const lost = (overlayCtx as { isContextLost?: () => boolean } | null)?.isContextLost?.() ?? false;
    if (lost) overlayPrevValid = false;
    return !lost;
  }

  const store = new FieldStore();
  let nextParticleId = 1; // monotonic stable particle identity (readParticleIds); never reused
  const grids = new Map<string, ScalarGridImpl>(); // §20.1 class [C] field buffers, lazy
  // ── declared potentials (#443) ──────────────────────────────────────────────────────────────
  // A host channel (`addField`) admitted as a scalar potential Φ and rasterised into a HELD grid the
  // `relief` force reads as −∇Φ. This raster is the ONE place the engine caches a channel sampler
  // (the amended `addField` contract), so its invalidation set is the entire correctness story:
  //
  //   addField(name, …)   a channel appeared          ─┐
  //   handle.set(next)    the sampler was swapped      │  bump the epoch ⇒ the next read re-rasters
  //   handle.remove()     the channel is gone          │  (remove ALSO drops the grid, so a removed
  //   resize()            the buffers were rebuilt    ─┘   channel can never be read stale)
  //
  // There is deliberately NO schedule. Nothing re-rasters on a frame cadence, so held state cannot be
  // frame-phase dependent — registering a channel on frame 3 gives the same trajectory as on frame 0 —
  // and it cannot outlive its channel. `potentialAt` is pulled BY the force during the force pass and
  // re-rasters exactly when the epoch it last saw has moved. Under reduced motion the integrator
  // returns before the force pass (`dt === 0`), so nothing is sampled at all: the raster freezes with
  // the motion, with no dt special-case here.
  let channelEpoch = 0;
  const potentialStamp = new Map<string, number>(); // grid key → the epoch its cells were filled at
  const potentialKey = (name: string): string => `potential:${name}`;
  function invalidatePotentials(): void {
    channelEpoch++;
  }
  function potentialAt(name: string): ScalarGrid | undefined {
    const sampler = fieldChannels.get(name);
    if (!sampler) return undefined; // never registered, or removed — the force no-ops (never stale)
    const key = potentialKey(name);
    let g = grids.get(key);
    if (!g) {
      g = new ScalarGridImpl(W, H, 'held');
      grids.set(key, g);
      potentialStamp.set(key, -1);
    }
    if (potentialStamp.get(key) !== channelEpoch) {
      g.fillFrom(sampler); // non-finite samples are clamped to 0 inside fillFrom, at the boundary
      potentialStamp.set(key, channelEpoch);
    }
    return g;
  }
  const reg = createRegistry();

  // host-agnostic discrete event bus (the read side): plain-data push for occurrences a non-DOM
  // host reacts to (a sink caught/released matter, the swarm settled) — no DOM, no polling. Cheap
  // when unused: detection passes guard on `busHas(type)` so zero listeners cost nothing.
  const busListeners = new Map<FieldEventType, Set<(e: never) => void>>();
  const busHas = (type: FieldEventType): boolean => (busListeners.get(type)?.size ?? 0) > 0;
  function busDeliver<K extends FieldEventType>(type: K, payload: FieldEventMap[K]): void {
    const set = busListeners.get(type);
    if (set) for (const cb of set) (cb as (e: FieldEventMap[K]) => void)(payload);
  }
  // Per-frame coalescing (#684, shadow-dom §31): a force/condition can cross the same edge more than
  // once within a single frame (multiple detection passes, a same-frame fill+release), which would
  // otherwise fire the bus repeatedly per tick. busEmit buffers occurrences during the frame; the
  // single flushBusEvents() at frame end delivers at most ONE event per (source, type) — last write
  // wins. Behaviour-preserving for listeners that just react to "it happened"; it removes intra-frame
  // duplicates only. detectProximityEvents/updateCaptureEvents already dedupe per *state transition*;
  // this layer additionally guarantees one delivery per frame regardless of how many passes ran.
  const busCoalescer = new FieldEventCoalescer();
  function busEmit<K extends FieldEventType>(type: K, payload: FieldEventMap[K]): void {
    if (!busHas(type)) return; // no listeners → don't even buffer
    busCoalescer.record(type, payload);
  }
  // Flush the frame's coalesced bus events to listeners — called once at the end of each frame.
  function flushBusEvents(): void {
    busCoalescer.flush(busDeliver);
  }
  const sinkPeak = new WeakMap<Body, number>(); // matter held at the rising edge, for the release count
  // #441 body-proximity events. Object-identity membership (survives rescan; removed bodies pruned).
  const insideOf = new Map<Body, Set<Body>>(); // enter/exit: bodies currently within a body's range
  const metWith = new Map<Body, Set<Body>>(); // met: bodies currently in box-contact (symmetric, deduped a<b)
  function detectProximityEvents(bs: Body[]): void {
    const wantEE = busHas('enter') || busHas('exit');
    const wantMet = busHas('met');
    if (!wantEE && !wantMet) return; // lazy: zero listeners → zero cost
    for (let i = 0; i < bs.length; i++) {
      const a = bs[i]!;
      if (wantEE) {
        let inside = insideOf.get(a);
        if (!inside) insideOf.set(a, (inside = new Set()));
        const r2 = a.range * a.range;
        for (let j = 0; j < bs.length; j++) {
          if (i === j) continue;
          const o = bs[j]!;
          const dx = o.cx - a.cx, dy = o.cy - a.cy;
          const isIn = dx * dx + dy * dy < r2;
          if (isIn && !inside.has(o)) { inside.add(o); if (busHas('enter')) busEmit('enter', { body: a, other: o }); }
          else if (!isIn && inside.has(o)) { inside.delete(o); if (busHas('exit')) busEmit('exit', { body: a, other: o }); }
        }
      }
      if (wantMet) {
        let met = metWith.get(a);
        if (!met) metWith.set(a, (met = new Set()));
        for (let j = i + 1; j < bs.length; j++) {
          const b = bs[j]!;
          const touch = Math.abs(b.cx - a.cx) < a.hw + b.hw && Math.abs(b.cy - a.cy) < a.hh + b.hh;
          if (touch && !met.has(b)) { met.add(b); busEmit('met', { a, b }); }
          else if (!touch && met.has(b)) met.delete(b);
        }
      }
    }
    // prune tracking for bodies no longer present (rescan removed them) so they neither leak nor re-fire
    const present = new Set(bs);
    for (const m of [insideOf, metWith]) for (const k of m.keys()) if (!present.has(k)) m.delete(k);
  }
  const programmaticBodies: Body[] = []; // bodies added via addBody(); merged into `bodies` each scan
  // programmatic edges (addEdge): relationships between two addBody bodies, with no DOM. Each carries a
  // pure RelationshipAgent stepped every frame (strengthen-with-use / decay / memory). handleToBody lets
  // addEdge resolve the two bodies from the handles addBody returned.
  const handleToBody = new WeakMap<BodyHandle, Body>();
  interface ProgEdge { agent: RelationshipAgent; from: Body; to: Body; fromData: unknown; toData: unknown }
  const programmaticEdges: ProgEdge[] = [];
  let edgeSeq = 0;
  // Reserved agent-threshold events (§22.5, FIELD_EVENTS): per-body hysteretic edge detectors that
  // turn a continuous metric (sink load, density, attention, entropy) into one debounced `field:*`
  // CustomEvent on its rising edge — never per-frame. Lazy: a body gets a Thresholder for a metric
  // only the first frame it has a value to test. On rescan, a persisting body's Thresholders are
  // re-keyed onto its replacement Body (scan()'s reconciliation, #966 — the carried d/attn would
  // otherwise re-fire a rising edge already announced); a removed body's entries drop with it.
  // Keyed body → metric-name → Thresholder; edges track relationship `memory` the same way.
  const bodyThresholds = new WeakMap<Body, Map<string, Thresholder>>();
  const edgeThresholds = new WeakMap<RelationshipAgent, Map<string, Thresholder>>();
  const fieldChannels = new Map<string, (x: number, y: number) => number>(); // addField() input channels
  // custom overlay functions registered via registerOverlay(); keyed by name, dispatched from renderOverlay()
  const customOverlays = new Map<string, (backend: RenderBackend, env: Env, W: number, H: number) => void>();
  // All 37 forces are registered on every field — there is no opt-in. Any of them activates per-body
  // through its `data-body` token (e.g. `data-body="lens crystallize"`); an unused force costs nothing.
  registerCoreForces(reg); // the canonical nine (§6)
  registerNaturalForces(reg); // 8 natural primitives: gravity, charge, magnetism, thermal, … (§20.10)
  registerExtendedForces(reg); // 20 designed extended forces: lens, crystallize, link, morph, relief, … (§20.3)
  // the environment seam: all DOM access goes through this injected host — core imports zero DOM.
  // In the browser, pass `browserHost()` from @fundamental-engine/dom (or use createBrowserField); the
  // @fundamental-engine/{elements,react,vanilla} entry points wire it for you.
  if (!opts.host) {
    throw new Error(
      'Fundamental: createField requires opts.host. Use @fundamental-engine/vanilla (createField/mountField) or ' +
        '@fundamental-engine/elements / @fundamental-engine/react, or pass browserHost() from @fundamental-engine/dom.',
    );
  }
  const host: FieldHost = opts.host;
  const teardowns: Array<() => void> = []; // host event unsubscribers, called on destroy

  // ── body-geometry observation (#689) ──────────────────────────────────────────────────────────
  // `getBoundingClientRect` forces layout, and the engine used to pay for one per body every 6th
  // frame forever — on a page that is usually not moving at all. A host that can OBSERVE geometry
  // (`observeBodies`; `browserHost` backs it with ResizeObserver + IntersectionObserver) lets the
  // engine run that pass when something actually changed instead.
  //
  // The poll is SLOWED, never removed. Neither observer fires when an element merely MOVES — a
  // sibling reflowing above it, a transform animation, a layout shift — so a safety cadence still
  // catches what observation cannot see, and any observation pulls the cadence straight back to hot.
  // With no observing host, `geometryDue()` is unconditionally true and this whole mechanism is a
  // no-op: the historical every-6-frames poll, unchanged.
  let bodyObserver: BodyObserver | null = null;
  const observedEls = new Set<Element>();
  let geometryDirty = true;
  let lastGeometryFrame = -1;

  // Reduced-motion is an ACCESSIBILITY clamp: when the host/user asks for it, motion can only be
  // *removed*, never restored by policy. It's read live (not captured once) so it always reflects the
  // current OS/user state.
  const hostReducedMotion = (): boolean => host.reducedMotion?.() ?? false;

  // Runtime FIELD POLICY (#field-policy): what THIS host/session/user/app PERMITS (runtime), distinct
  // from governance (what doctrine allows — static lint). Replaced live via `setPolicy`. Default: no
  // policy → unbounded, byte-identical to the pre-policy engine.
  let policy: FieldPolicy = clonePolicy(opts.policy);

  // The effective MOTION budget (0..1) — the single value the render/easing/integrator path reads.
  // Unifies reduced-motion + host policy (+ perf pressure, folded via the same `min`). Reduced-motion
  // ALWAYS wins (accessibility can only lower motion, never raise it): when it's on, this is 0.
  const effectiveMotion = (): number => {
    if (hostReducedMotion()) return 0; // accessibility clamp — beats any policy
    let m = 1;
    if (policy.allowMotionProjection === false) return 0; // policy pins motion off
    if (policy.maxMotionBudget != null) m = Math.min(m, policy.maxMotionBudget);
    if (policy.budgets?.motion != null) m = Math.min(m, policy.budgets.motion);
    return Math.max(0, Math.min(1, m)); // perf pressure folds here via the same min (currently 1)
  };
  // the initial static snapshot used for boot/seed state (frame 0 has no perf history):
  const reduceMotion = effectiveMotion() <= 0;

  // Privacy budget → snapshot data gate. A privacy budget below this withholds body `data` even when a
  // caller passes `includeData` (policy tightens; it can't be overridden upward at the call site).
  const PRIVACY_DATA_THRESHOLD = 0.5;
  const policyPermitsBodyData = (): boolean => {
    if (policy.allowBodyDataInSnapshots === false) return false; // explicit deny wins
    const pv = policy.budgets?.privacy;
    if (pv != null && pv < PRIVACY_DATA_THRESHOLD) return false; // low privacy budget → withhold
    return true; // default: fall through to the call-site `includeData`
  };

  // ambient theme (#529): a named preset for the heat ramp + wave baseline; `warm` (default) reproduces
  // the shipped palette. Individual lanes (gradientCool/gradientWarm/waveBaseline) override the preset.
  const theme = THEMES[opts.theme ?? DEFAULT_THEME] ?? THEMES[DEFAULT_THEME]!;

  const cfg = {
    accent: opts.accent ?? resolvePalette(opts.palette)[0] ?? PALETTE[0] ?? '#4da3ff',
    density: opts.density && opts.density > 0 ? opts.density : 1,
    render: opts.render ?? 'none', // signals-first default (#538): a bare field runs the sim + feedback but draws nothing until asked. Pass render:'dots' for the particle surface.
    waves: opts.waves ?? false, // the background Currents (§24) are OPT-IN (#979, doc-06 Step 0): a bare field has no carrier waves; pass waves:true for the ambient resting structure.
    waveStyle: opts.waveStyle ?? 'linear',
    waveCenter: opts.waveCenter ?? null,
    background: opts.background ?? 'opaque', // 'transparent' → clear to transparent, underlay over light content
    mass: opts.mass ?? false, // first-class mass (§21.3): m ∝ size when on
    reaction: opts.reaction ?? false, // Newtonian own-emission recoil for dynamic bodies (#873)
    separation: opts.separation != null && opts.separation >= 0 ? opts.separation : 0,
    // DECLARED ambient bias (Wallpaper Rule, #978): the resting `ambient` formation's swirl (`orbit`)
    // and drift (`wander`), formerly hardcoded (0.1 / 1.0) in FORMATION_BY.ambient.preset — a gray debt.
    // Defaulting to the historical preset values keeps the resting field byte-identical; these dials let
    // a host zero the spiral (ambientOrbit:0 → purely radial attract) or calm the drift.
    ambientOrbit: opts.ambientOrbit != null && opts.ambientOrbit >= 0 ? opts.ambientOrbit : FORMATION_BY.ambient.preset.orbit,
    ambientWander: opts.ambientWander != null && opts.ambientWander >= 0 ? opts.ambientWander : FORMATION_BY.ambient.preset.wander,
    attention: opts.attention ?? false, // conserved attention (§2.4), opt-in
    causality: opts.causality ?? false, // cross-boundary causality (Concept 4), opt-in
    heatmap: opts.heatmap ?? false, // density heatmap layer (field-systems H1), opt-in
    overlay: opts.overlay ?? 'off', // Field Surfaces: overlay-surface visualization mode, opt-in
    // distortion multiplier for the `grid` overlay's lattice deflection (1 = calibrated default; 0 flat).
    gridWarp: opts.gridWarp != null && opts.gridWarp >= 0 ? opts.gridWarp : 1,
    // stroke opacity for the `grid` overlay lines. 0.16 = the calibrated faint diagnostic (default,
    // never overpowers content); raise it (≈0.5) to make the warped lattice a deliberate centerpiece.
    gridIntensity: opts.gridIntensity != null && opts.gridIntensity >= 0 ? Math.min(opts.gridIntensity, 1) : 0.16,
    // theme palette (#529): the heat-ramp ends + wave baseline, resolved from the preset + overrides.
    gradientCool: opts.gradientCool ? hexToRgb(opts.gradientCool) : theme.cool,
    gradientWarm: opts.gradientWarm ? hexToRgb(opts.gradientWarm) : theme.warm,
    waveBaseline: (opts.waveBaseline ?? theme.wave).map(hexToRgb),
    dprCap: opts.dprCap && opts.dprCap > 0 ? opts.dprCap : 2, // backing-store DPR ceiling (#410); the
    // dominant fill-rate lever — the ambient field is soft, so ~1.5 buys ~1.8× headroom on retina.
    // optional z volume (z-axis.md): 0 — the default — is the flat field, byte-identical
    // to the 2D engine; > 0 opens a shallow depth the matter drifts through, opt-in.
    depth: opts.depth && opts.depth > 0 ? opts.depth : 0,
    // DECLARED render reference points (Wallpaper Rule, #975): four content-independent constants
    // formerly painted into the draw path, now dials whose defaults reproduce the historical values
    // (so every render mode stays byte-identical by default).
    // heat vignette center — viewport fractions, formerly (W/2, H·0.4). Resolved to px per frame.
    heatCenterX: opts.heatCenter && Number.isFinite(opts.heatCenter.x) ? opts.heatCenter.x : 0.5,
    heatCenterY: opts.heatCenter && Number.isFinite(opts.heatCenter.y) ? opts.heatCenter.y : 0.4,
    // redshift observer — viewport fractions, formerly (W/2, H/2). Resolved to px per frame.
    redshiftObserverX: opts.redshiftObserver && Number.isFinite(opts.redshiftObserver.x) ? opts.redshiftObserver.x : 0.5,
    redshiftObserverY: opts.redshiftObserver && Number.isFinite(opts.redshiftObserver.y) ? opts.redshiftObserver.y : 0.5,
    // depth-camera focal length in CSS px, formerly the hardcoded FOCAL = 480.
    depthFocal: opts.depthFocal != null && opts.depthFocal > 0 ? opts.depthFocal : 480,
    // heatmap scroll-fade curve (in viewports), formerly the hardcoded (1.15 - scrollY/H)/0.85 —
    // full above start·H, gone by (start+span)·H. Defaults reproduce start=0.3, span=0.85.
    heatmapFadeStart: opts.heatmapFade && Number.isFinite(opts.heatmapFade.start) ? opts.heatmapFade.start : 0.3,
    heatmapFadeSpan: opts.heatmapFade && Number.isFinite(opts.heatmapFade.span) && opts.heatmapFade.span > 0 ? opts.heatmapFade.span : 0.85,
    // the resting-motion floor (declared, default OFF): validated to the two modes; strength ≥ 0 (default 1).
    restingMotion:
      opts.restingMotion && (opts.restingMotion.mode === 'thermal' || opts.restingMotion.mode === 'flow')
        ? {
            mode: opts.restingMotion.mode,
            strength:
              opts.restingMotion.strength != null && opts.restingMotion.strength >= 0 ? opts.restingMotion.strength : 1,
          }
        : undefined,
    // the integration scheme (substrate doc 04 §Step 3, #659); 'legacy' (default) is the shipped engine.
    integrator: (opts.integrator === 'fixed' || opts.integrator === 'velocity-verlet'
      ? opts.integrator
      : 'legacy') as IntegratorMode,
    // ONE write path (#228, Phase 5): every feedback write goes through a sink. The platform
    // supplies one (D3, FeedbackRegistry via <field-root>); without it the engine installs the
    // internal default sink, whose writes are byte-identical to the historical direct writes.
    feedbackSink: opts.feedbackSink ?? defaultFeedbackSink,
  };
  let heatmap: Heatmap | null = null; // lazily built once the viewport size is known

  let bodies: Body[] = [];
  let W = 0;
  let H = 0;
  // field-space origin from the host viewport (#540) — 0,0 for a window host, the container's
  // left/top for a contained host. measureBodies + the move/thread readouts subtract it.
  let originX = 0;
  let originY = 0;
  // a contained field (host viewport returns an origin): its bodies live in container-local space,
  // which is INVARIANT under page scroll (the container + its contents move together). So it refreshes
  // the origin each frame and skips the window-only per-frame scroll shift below.
  let contained = false;
  // cached page scroll extent — reading scrollHeight forces a synchronous reflow, so
  // we cache it (refreshed on resize + sampled occasionally) rather than per frame.
  let maxScroll = 1;
  let lastScrollY = 0; // for the per-frame scroll speed that drives the `scrolling` gate (§5)
  // last variable-font weight written per element — changing fontVariationSettings
  // reflows the text, so we only write it when the rounded weight actually changes.
  const lastWeight = new WeakMap<HTMLElement, number>();
  let raf = 0;
  // Set by destroy(). frame() re-arms the loop AFTER user callbacks (onFeedback, bus events) run, so a
  // destroy() from inside a frame would only cancel the id of the frame already executing and the
  // re-arm below would keep the loop alive for good — every re-arm site checks this flag instead.
  let destroyed = false;
  let frameN = 0;
  // element-level visibility (FieldHandle.setVisible): false skips draw work each frame while
  // the simulation + feedback signals stay live. Tab-level visibility is handled separately
  // (onVisibility stops the loop entirely).
  let canvasVisible = true;
  // the resting `ambient` formation, with its two DECLARED dials applied (#978). Everything that
  // targets `ambient` — the initial form, env.form, and the conductor's idle drift-back — resolves
  // through this so the override is consistent. Defaults reproduce FORMATION_BY.ambient.preset.
  const ambientForm: Formation = {
    ...FORMATION_BY.ambient.preset,
    orbit: cfg.ambientOrbit,
    wander: cfg.ambientWander,
  };
  let formTarget: Formation = { ...ambientForm };
  let formationName = 'ambient'; // the active formation's id, for FieldHandle.query()

  // First-class body identity (substrate critical path). Every body resolves to a stable, structured
  // FieldBodyIdentity, cached on `b.identity` the first time it is keyed. Precedence: a supplied identity
  // (addBody({ identity })) → the `identify` field-option resolver → the element's DOM id → a monotonic
  // `body-N` synthetic. Deterministic (never Math.random); stable for the body's life, so relationship
  // endpoints, body readings, snapshots, and diff/replay all agree on `identity.id`.
  let bodyIdSeq = 0;
  const identify = opts.identify;
  const bodyIdentity = (b: Body): FieldBodyIdentity => {
    if (b.identity) return b.identity;
    let ident: FieldBodyIdentity | undefined;
    if (identify && b.el) ident = identify(b.el);
    if (!ident) {
      const domId = b.el && b.el.id ? b.el.id : undefined;
      ident = { id: domId ?? `body-${bodyIdSeq++}` };
    }
    b.identity = ident;
    return ident;
  };
  const bodyId = (b: Body): string => bodyIdentity(b).id;

  // ── Focus / attention ledger (experimental) — identity-keyed, source-tagged, decaying ──────────
  // focus() deposits here; applyFocus() joins it to present bodies each frame (salience + the focus
  // well); focusState() reads the ranked tip; metrics.salience surfaces the aggregate. Identity-keyed,
  // so a deposit for a not-yet-scanned entity (e.g. 'card:9f3a') is retained until its body appears and
  // then binds. Opt-in: an empty ledger is the byte-identical fast path (applyFocus returns at once).
  const focusLedger = new Map<string, Map<FocusSource, { mass: number; at: number; halfLife: number }>>();
  const focusIdentities = new Map<string, FieldBodyIdentity>();
  const ledgerSalienceAt = (id: string, now: number): number => {
    const perSource = focusLedger.get(id);
    if (!perSource) return 0;
    let s = 0;
    for (const c of perSource.values()) s += c.mass * freshness(c.at, now, c.halfLife);
    return s > 1 ? 1 : s;
  };
  function depositFocus(target: string | FieldBodyIdentity, input?: FocusInput): void {
    const identity: FieldBodyIdentity = typeof target === 'string' ? { id: target } : target;
    const id = identity.id;
    if (!id) return; // the only no-op: a target with no id (an absent field short-circuits at the plane proxy)
    const amount = input?.amount ?? 1;
    const source: FocusSource = input?.source ?? 'system';
    const halfLife = input?.halfLife ?? DEFAULT_FOCUS_HALF_LIFE;
    const at = input?.at ?? env.t;
    // remember the richest identity we've seen for this id (for the reading / event / write-back address).
    if (typeof target !== 'string' && (identity.namespace || identity.kind || identity.host)) focusIdentities.set(id, identity);
    let perSource = focusLedger.get(id);
    if (!perSource) focusLedger.set(id, (perSource = new Map()));
    const prev = perSource.get(source);
    // decay-then-add accumulation: age the running mass to `at`, then add this deposit.
    const decayedPrev = prev ? prev.mass * freshness(prev.at, at, prev.halfLife) : 0;
    const mass = decayedPrev + amount;
    perSource.set(source, { mass, at, halfLife });
    busEmit('focus', {
      target: id,
      identity: focusIdentities.get(id) ?? identity,
      source,
      amount,
      salience: ledgerSalienceAt(id, at),
      sourceSalience: mass > 1 ? 1 : mass,
      frame: frameN,
      time: at,
    });
  }
  function focusStateImpl(readOpts?: FocusReadOptions): FocusState {
    const now = env.t;
    const limit = readOpts?.limit ?? DEFAULT_FOCUS_LIMIT;
    const threshold = readOpts?.threshold ?? DEFAULT_FOCUS_THRESHOLD;
    const srcFilter = readOpts?.source;
    const weightIn = (sources: FocusSourceShare[]): number => sources.find((s) => s.source === srcFilter)?.weight ?? 0;
    const entries: FocusEntry[] = [];
    for (const [id, perSource] of focusLedger) {
      const sources: FocusSourceShare[] = [];
      let salience = 0;
      let updatedAt = 0;
      for (const [src, c] of perSource) {
        const w = c.mass * freshness(c.at, now, c.halfLife);
        if (w <= 0) continue;
        salience += w;
        if (c.at > updatedAt) updatedAt = c.at;
        sources.push({ source: src, weight: w > 1 ? 1 : w, updatedAt: c.at });
      }
      if (salience > 1) salience = 1;
      if ((srcFilter ? weightIn(sources) : salience) < threshold) continue;
      sources.sort((a, b) => b.weight - a.weight);
      entries.push({ target: id, identity: focusIdentities.get(id) ?? { id }, salience, sources, updatedAt });
    }
    entries.sort((a, b) => (srcFilter ? weightIn(b.sources) - weightIn(a.sources) : b.salience - a.salience));
    return { frame: frameN, time: now, entries: entries.slice(0, limit) };
  }
  // Per-frame: decay + GC the ledger, then join it to present bodies (salience + the focus-well
  // multiplier). Runs before step() so the integrator reads this frame's focusMul. O(bodies) only when
  // the ledger is non-empty; an empty ledger is a no-op (the fast path preserving mul === 1).
  function applyFocus(): void {
    if (focusLedger.size === 0) return;
    const now = env.t;
    for (const [id, perSource] of focusLedger) {
      for (const [src, c] of perSource) {
        if (c.mass * freshness(c.at, now, c.halfLife) < FOCUS_FLOOR) perSource.delete(src);
      }
      if (perSource.size === 0) {
        focusLedger.delete(id);
        focusIdentities.delete(id);
      }
    }
    for (const b of bodies) {
      const sal = ledgerSalienceAt(bodyId(b), now);
      if (sal > FOCUS_FLOOR) {
        b.salience = sal;
        // the focus well — dormant while FOCUS_GAIN is 0 (fm === 1 ⇒ focusMul undefined ⇒ integrator fast path).
        const fm = 1 + FOCUS_GAIN * sal;
        b.focusMul = fm > 1 ? Math.min(FOCUS_MUL_MAX, fm) : undefined;
        if (b.identity && !focusIdentities.has(b.identity.id)) focusIdentities.set(b.identity.id, b.identity);
      } else {
        if (b.salience !== undefined) b.salience = undefined;
        if (b.focusMul !== undefined) b.focusMul = undefined;
      }
    }
  }

  // Shared metric/dimension reading for query() and snapshot(), so both compute identically (diff
  // compares snapshot metrics — they must agree with what query() reports).
  const readBodyMetrics = (b: Body): { metrics: Record<string, number>; dimensions: Record<string, number> } => {
    const metrics: Record<string, number> = { density: b.d, count: b.count, engaged: b.on ? 1 : 0 };
    if (b.attn !== undefined) metrics.attention = b.attn;
    if (b.salience !== undefined) metrics.salience = b.salience; // EXPERIMENTAL: net decayed directed focus (base-grant read)
    if (b.capacity > 0) metrics.load = b.accreted / b.capacity;
    const dimensions: Record<string, number> = b.metrics
      ? { entropy: b.metrics.entropy, coherence: b.metrics.coherence, temperature: b.metrics.temperature }
      : {};
    return { metrics, dimensions };
  };
  let snapSeq = 0; // per-field snapshot id counter

  // Projection registry (substrate doc 04 §05): named maps from field STATE to an output surface.
  // Read/output only — registering a projection never changes how matter moves. Stored here; query()/
  // snapshot() report the metadata, and `apply` is invoked by the caller (write-phase auto-apply is a
  // later step).
  const projectionMap = new Map<string, FieldProjection>();
  const projectionInfo = (p: FieldProjection): FieldProjectionInfo => ({
    id: p.id,
    label: p.label,
    channels: p.channels.slice(),
    surfaces: p.surfaces.slice(),
    ...(p.reducedMotionEquivalent !== undefined ? { reducedMotionEquivalent: p.reducedMotionEquivalent } : {}),
    ...(p.accessibilityEquivalent !== undefined ? { accessibilityEquivalent: p.accessibilityEquivalent } : {}),
  });
  const projectionList = (): FieldProjectionInfo[] => [...projectionMap.values()].map(projectionInfo);
  // Write-phase auto-apply (substrate doc 05): a binding ties a projection id to a target + a live
  // reading source. After feedback each frame, applyBoundProjections() invokes the projection's writer.
  // Read-only w.r.t. the field — a projection never moves matter.
  const projectionBindings: Array<{ id: string; target: FieldProjectionTarget; source: ProjectionSource }> = [];
  function applyBoundProjections(): void {
    for (const bnd of projectionBindings) projectionMap.get(bnd.id)?.apply?.(bnd.source(), bnd.target);
  }
  const projectionRegistry: ProjectionRegistry = {
    register(p) {
      projectionMap.set(p.id, p);
      return () => {
        if (projectionMap.get(p.id) === p) projectionMap.delete(p.id);
      };
    },
    unregister(id) {
      projectionMap.delete(id);
    },
    get(id) {
      return projectionMap.get(id);
    },
    list: projectionList,
    apply(id, reading, target) {
      projectionMap.get(id)?.apply?.(reading, target);
    },
    bind(id, target, source) {
      const binding = { id, target, source };
      projectionBindings.push(binding);
      return () => {
        const i = projectionBindings.indexOf(binding);
        if (i >= 0) projectionBindings.splice(i, 1);
      };
    },
    lint: () => lintProjections(projectionList()),
  };

  // Dynamic bodies (substrate doc 04 §Step 5 — recoil): a body with authority:'dynamic' has its
  // position OWNED by the engine, not the DOM. Each frame it integrates under the net field the other
  // bodies create at its centre (`a = F/M`, lightly damped + speed-capped) and writes the result back
  // to cx/cy — so the source moves in response to the field (the reciprocity thesis). Anchored and
  // kinematic bodies are never touched, so with no dynamic bodies this loop is a no-op.
  const BODY_FRICTION = 0.9; // heavier than particle FRICTION so dynamic bodies settle, not drift forever
  const MAX_BODY_SPEED = 8; // px/frame cap — keeps a dynamic body from flinging off under a strong well
  const MASS_REF_AREA = 4800; // px² reference (~120×40 body) → inertia 1; sqrt+clamp keeps the range sane (#872)
  const REACTION_COEFF = 0.02; // scales own-emission recoil (summed over matter in range); capped by MAX_BODY_SPEED (#873)
  function moveDynamicBodies(): void {
    for (const b of bodies) {
      if (b.authority !== 'dynamic' || !b.vis) continue;
      // lazily adopt the measured centre as the engine-owned position on first touch.
      if (b.bx === undefined) {
        b.bx = b.cx;
        b.by = b.cy;
        b.bvx = 0;
        b.bvy = 0;
      }
      const bx = b.bx ?? b.cx;
      const by = b.by ?? b.cy;
      // the net field from every OTHER visible body at this body's centre (exclude self so a body
      // doesn't recoil from its own singular centre).
      const others = bodies.filter((o) => o !== b && o.vis && o.tokens.length > 0);
      const { fx, fy } = forceAt(others, reg.forces, env, bx, by);
      // INERTIAL mass (#872): under first-class `mass`, a body's resistance to motion ∝ rendered area
      // (sqrt, clamped) — a big heading settles slowly, a small tag snaps. Otherwise inertia stays
      // undefined and recoil falls back to the source mass M (today's behavior, byte-identical). a = F/inertia.
      if (cfg.mass) {
        const area = b.hw * 2 * (b.hh * 2);
        b.inertia = Math.min(4, Math.max(0.4, Math.sqrt(area / MASS_REF_AREA)));
      }
      const invM = 1 / Math.max(b.inertia ?? b.M, 1e-4);
      // Newtonian own-emission reaction (#873): B feels the equal-and-opposite of the net impulse it
      // imparts to nearby matter — a directional emitter recoils like a rocket, closing reciprocity
      // through *motion*, not just feedback. Off by default (byte-identical). Best paired with `mass`.
      let reFx = 0, reFy = 0;
      if (cfg.reaction && b.tokens.length > 0) {
        const r2 = b.range * b.range;
        const self = [b];
        for (const p of store.particles) {
          if (p.cap) continue;
          const ddx = p.x - bx, ddy = p.y - by;
          if (ddx * ddx + ddy * ddy > r2) continue; // only matter B can actually push
          const bf = forceAt(self, reg.forces, env, p.x, p.y);
          reFx -= bf.fx; // third law: the body gets the opposite of what it pushes
          reFy -= bf.fy;
        }
      }
      let vx = (b.bvx ?? 0) + (fx + reFx * REACTION_COEFF) * invM * env.dt;
      let vy = (b.bvy ?? 0) + (fy + reFy * REACTION_COEFF) * invM * env.dt;
      vx *= BODY_FRICTION;
      vy *= BODY_FRICTION;
      const sp = Math.hypot(vx, vy);
      if (sp > MAX_BODY_SPEED) {
        const k = MAX_BODY_SPEED / sp;
        vx *= k;
        vy *= k;
      }
      b.bvx = vx;
      b.bvy = vy;
      b.bx = bx + vx * env.dt;
      b.by = by + vy * env.dt;
      b.cx = b.bx; // the owned position becomes authoritative (overrides measureBodies' rect write)
      b.cy = b.by;
    }
  }
  // Capture body.data BY VALUE at snapshot time — a snapshot is a portable capture, so later mutation
  // of the original record must not change older snapshots (or make diffs/exports nondeterministic).
  const sclone = (globalThis as { structuredClone?: (v: unknown) => unknown }).structuredClone;
  const cloneData = (d: unknown): unknown => {
    if (d === undefined || d === null) return d;
    try {
      return sclone ? sclone(d) : JSON.parse(JSON.stringify(d));
    } catch {
      try {
        return JSON.parse(JSON.stringify(d));
      } catch {
        return d; // non-serializable (functions, cycles) — fall back to the reference
      }
    }
  };
  let waves: Wave[] = [];
  let bound: BoundParticle[] = [];
  let boundTarget = 0;
  let resolvedWaveCenter: { x: number; y: number } | null = null;
  // the injected sources (#371): every random draw and wall-clock read in the engine flows
  // through these two, so a seeded rng + fixed clock make a run reproducible end to end.
  const rng = opts.rng ?? Math.random;
  const wallNow = opts.now ?? ((): number => performance.now());
  let boot = reduceMotion ? 1 : 0;
  let lastNow = NaN; // previous frame timestamp — drives the frame-rate-independent dt (#434)
  let mball: Float32Array | null = null; // scratch density grid for the metaballs render mode
  let vor: Int32Array | null = null; // scratch owner grid for the voronoi render mode
  let depthIdx: number[] | null = null; // scratch draw-order index for the depth render mode (far → near)
  // EMA (exponential moving average) of the per-frame peak magnitude for each arrow renderer.
  // Normalizing to the raw frame max caused the entire arrow field to rescale in one step when
  // maxMag shifted (body drag, animated strength, density ramp) — visible as a pulsing flash.
  // The EMA tracks the true level but smooths transients: fast to rise (alpha=0.3 on peaks above
  // the smoothed value), slow to fall (alpha=0.1 when the field weakens), so arrows converge
  // quickly when a strong body is added but don't snap back on a single quiet frame.
  // Each renderer keeps independent state so underlay and overlay don't cross-influence.
  let slMaxSmoothed = 0; // underlay streamlines
  let olMaxSmoothed = 0; // overlay arrows (streamlines / force-vectors / field-lines)
  // Cached force-field samples for the underlay streamlines / 'flow' arrows. The sampled field is
  // driven by body positions, which only update on the measureBodies cadence (every 6th frame), so
  // re-sampling the whole grid every frame is wasted work that surfaces as scroll jank. We resample
  // on a cadence and DRAW from this cache every frame (so the arrows never flicker or step).
  let slSamples: { gx: number; gy: number; ux: number; uy: number; mag: number }[] | null = null;
  let slQuiescent: { gx: number; gy: number }[] = [];
  // LIC (#671): the seed lattice depends only on the viewport, the traced hairs on the field. Both
  // are cached; `licSeedsFor` is the W×H the lattice was built for, so a resize rebuilds it and a
  // scroll does not.
  let licSeedCache: LicSeed[] | null = null;
  let licSeedsFor = '';
  let licHairs: { pts: number[]; n: number }[] | null = null;
  // Same cadence cache for the OVERLAY arrows (drawOverlayArrows) — the in-front Field-Surfaces
  // reading. Its grid is the same body-induced force field, so it had the same per-frame regrid
  // waste the underlay shed in #406; resample on the cadence, draw from this cache every frame.
  let olSamples: { gx: number; gy: number; ux: number; uy: number; mag: number }[] | null = null;
  // Tag-tint cache (#515): the parsed RGB + reach² of each coloured body, rebuilt only on the
  // measure cadence (colour/range change there, not per frame). The body ref is kept so the
  // per-particle loop reads cx/cy FRESH each frame — those are scroll-compensated every frame
  // (#508), so caching positions would re-introduce the swarm-pause-on-scroll lag for the tint.
  let tintCache: { b: Body; r2: number; rgb: RGB }[] | null = null;
  // hard pool ceiling for class-[S] sources (§20.1) — generous above the ~130·density
  // base field so emission is never starved, but bounded so the sim can't grow forever.
  const spawnCeiling = Math.round(130 * cfg.density) * 4;
  const pull: WavePull = { x: 0, y: 0, k: 0 }; // the "spine" — waves bend to the engaged body
  let flow: FlowFocus | null = null; // a movable flow focus the field bends toward (field.flowTo)
  // the pointer (#666): a transient BODY at the cursor plus the wake its motion leaves. The body is
  // a real programmatic body (so `query()` sees the cursor like anything else); the wake is a
  // per-particle velocity nudge, applied beside the flow focus below.
  let pointerState: PointerState | null = null;
  let pointerBody: BodyHandle | null = null;
  let pointerRect = { left: 0, top: 0, width: 1, height: 1 };
  let lastPointerFrame = -1; // wall time of the previous frame, for the pointer's idle decay
  let lastPointerAt = -1; // wall time of the previous `pointer()` call, for the velocity sample
  let focusP: Particle | null = null; // the hover-focused particle (field.focusAt): held still + lit
  let focusX = 0;
  let focusY = 0;
  let JOURNEY: RGB[] = resolvePalette(opts.palette).map(hexToRgb); // the accent journey (§9)
  let curAccent: RGB = hexToRgb(cfg.accent);
  let hoverAccent: string | null = null;
  // The [data-hot] element whose engagement set the hover state (accent, thread links, tab cue), and
  // the handler that clears it. A removed element fires no pointerleave or focusout, so the state is
  // released by checking this element instead (see releaseStaleHover).
  let hoverEl: HTMLElement | null = null;
  let hoverLeave: (() => void) | null = null;
  let threadLinks: { a: Element; b: Element; c: RGB; seed: number }[] = [];
  let movers: {
    el: HTMLElement;
    o: ElementOffset;
    /** the translation last written to the element, or null before the first write. Its measured box
     *  includes this, so the layout slot is the measured centre minus it. */
    shift: Vec2 | null;
    mEl: number;
    layout: boolean;
    /** opted into element capture via `data-dock` (§22.3). */
    dockable: boolean;
    /** collapse progress while docking/released. */
    dock: DockState;
    /** the sink body currently holding this element, or null. */
    docked: Body | null;
    /** opted into element relocate via `data-warp` (§22.3): teleport on entering a warp throat. */
    warpable: boolean;
    /** frames until this element may relocate again (anti-thrash cooldown). */
    warpCool: number;
  }[] = [];
  // element emit (§22.3): bodies that clone a decorative template into the DOM, budgeted by data-max.
  let emitters: { el: HTMLElement; tmpl: HTMLElement | null; cap: number; emitted: HTMLElement[] }[] = [];
  let sparks: { x: number; y: number; vx: number; vy: number; life: number; c: RGB }[] = [];
  let eventEls: { el: HTMLElement; body: Body | null; bindings: EventBinding[] }[] = [];
  // element trigger class-toggle (§22.3, FACM #687): `data-class="dense:lit, captured:full"` adds a
  // class while a trigger holds and removes it when the trigger releases — the declarative, no-JS
  // counterpart of the `data-on` CustomEvent binding (same trigger vocabulary, parsed identically).
  let classEls: { el: HTMLElement; body: Body | null; bindings: EventBinding[] }[] = [];
  let engaged: { el: HTMLElement; enter: () => void; leave: () => void }[] = []; // [data-hot] listeners, for teardown
  // Tab-order current (#943): the element focus is on, and the one Tab reaches next. Both are
  // ELEMENTS rather than indices, because the body list is rebuilt on every rescan and an index
  // would silently point at a different card afterwards.
  let tabFocused: HTMLElement | null = null;
  let tabNext: HTMLElement | null = null;
  const _tabC = { x: 0, y: 0 };

  // shadow-DOM participation (docs/engine-reference/shadow-dom.md): encapsulated components dispatch composed
  // register/unregister/update events; the field registers the HOST and never inspects the
  // shadow tree. The events bubble (composed) to the document, so we listen there.
  const shadow = new ShadowRegistry();
  // Coalesce a burst of registration events (N components mounting at once) into ONE rescan on
  // the next microtask, instead of a full-document scan per event.
  let scanQueued = false;
  const scheduleScan = (): void => {
    if (scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => {
      scanQueued = false;
      scan();
    });
  };
  // clear the field's CSS write-back when a still-connected host leaves the field, so it
  // doesn't keep a frozen `--d` glow (a removed light-DOM element is gone, so it needs no clear).
  const clearWriteback = (el: HTMLElement): void => {
    for (const v of ['--d', '--field-density', '--load', '--entropy', '--coherence', '--temperature'])
      el.style.removeProperty(v);
  };
  const onRegister = (e: Event): void => {
    const d = (e as CustomEvent<RegisterBodyDetail>).detail;
    if (d?.element) {
      shadow.register(d);
      scheduleScan();
    }
  };
  const onUnregister = (e: Event): void => {
    const d = (e as CustomEvent<RegisterBodyDetail>).detail;
    if (d?.element) {
      shadow.unregister(d.element);
      clearWriteback(d.writeTarget ?? d.element);
      scheduleScan();
    }
  };
  const onUpdateBody = scheduleScan; // attrs/geometry changed → re-scan (coalesced)
  const probe: Particle = { x: 0, y: 0, vx: 0, vy: 0, m: 1, heat: 0, size: 1, cap: null };
  const t0 = wallNow();
  // Simulation phase starts at the first frame, independently of construction wall time (#1207).
  // Keep t0 for input-idle tracking, which deliberately uses the host's wall clock.
  let simT0: number | undefined;
  /** Real seconds elapsed since the previous frame, capped at 1s. The pulse decay reads this
   *  rather than `env.dt`: `env.dt` folds the motion budget, and a reduced-motion field would
   *  otherwise hold a flare lit forever (#567). Capped so a tab-switch stall resolves flares to
   *  rest in one step instead of leaving the decay to a huge exponent. */
  let frameSeconds = 1 / 60;
  /** `[data-formation]` sections, cached between scans (null = look them up on the next scroll). */
  let formationEls: HTMLElement[] | null = null;
  // The clock the animated DRAW paths read (thread pulses, wave travel, bound-matter twinkle). It is
  // `env.t` while the field may move and holds its last value while the motion budget is 0, so a
  // reduced-motion field draws a still scene. `env.t` itself keeps running: focus decay and query
  // timestamps read it, and those are not motion. On resume the draw clock rejoins `env.t`, the same
  // clock the integrator reads for wave attraction, so drawn waves and the matter riding them agree.
  // Matter torn off a wave by burst()/supernova is placed with this clock too: those run while the
  // field is held, and the freed matter has to start where the wave is drawn.
  let animT = 0;

  const env: Env = {
    dx: 0,
    dy: 0,
    dz: 0,
    dist: 1,
    form: { ...ambientForm },
    W: 0,
    H: 0,
    D: cfg.depth, // the optional z volume (z-axis.md); 0 = the flat field
    integrator: cfg.integrator, // 'legacy' (default) | 'fixed' (doc 04 §Step 3) | 'velocity-verlet' (#659)
    t: 0,
    frameN: 0,
    dt: reduceMotion ? 0 : 1,
    c: 12,
    G: 1,
    scrollV: 0,
    rng,
    spark: (x, y, power, color) => spawnSpark(x, y, power, color),
    supernova: (b) => {
      // release exactly what was captured — radial, from the core (§6.9, accretion.ts). Held matter
      // is conserved: released particles stay in the pool. `releaseCaptured` resets b.accreted to 0.
      const released = releaseCaptured(store.particles, b, rng);
      const justReleased = new Set(released);
      // High-energy incandescent spark shower scaling with accreted energy
      if (released.length > 0) {
        const sparkPower = Math.min(3.5, 1 + released.length * 0.12);
        const sparkColor = b.tint || (b.el?.dataset?.color ? b.el.dataset.color : undefined);
        spawnSpark(b.cx, b.cy, sparkPower, sparkColor);
      }
      // the blast shoves nearby *free* matter outward (but not the matter it just released).
      for (const q of store.particles) {
        if (justReleased.has(q)) continue;
        const dx = q.x - b.cx;
        const dy = q.y - b.cy;
        const d = Math.hypot(dx, dy) || 1;
        if (d < 320) {
          const f = (1 - d / 320) * 4;
          q.vx += (dx / d) * f;
          q.vy += (dy / d) * f;
          q.heat = Math.max(q.heat, 0.8);
        }
      }
      // the blast also tears nearby bound matter off the Currents (§6.9, §2.4).
      tearBoundNear(bound, waves, b.cx, b.cy, 320, W, H, animT, (p) => void store.add(newParticle(p)));
      // release docks any DOM elements this sink had captured (§22.3, element capture).
      undockFrom(b);
      // saturation is the threshold transition for field:saturated (§22.5, FACM #686): the sink
      // reached its capacity this frame (that is what triggered the supernova). The force pass resets
      // accreted to 0 immediately, so the load metric is never observable at ≈1 after the fact — the
      // honest place to announce saturation is here, the moment it happens. field:released (below) is
      // the paired down-edge, so a consumer gets both ends of the cycle.
      fireThreshold(b.el, 'field:saturated', { peak: released.length });
      // and fires field:released on the falling edge of accreting (capture/release events, §22.5).
      if (b.el.dataset.fxCap === '1') {
        b.el.dataset.fxCap = '0';
        fireCaptureEvent(b.el, 'released', { accreted: 0, load: 0 });
        if (busHas('released')) busEmit('released', { body: b, count: released.length });
        sinkPeak.delete(b);
      }
    },
    // class-[S] sources emit through here, capped by a hard pool ceiling (the
    // conservation backstop, §20.1): even a source with no lifespan can't grow the
    // count without bound. The ceiling is generous above the base field so normal
    // emission is never starved.
    spawn: (p) => {
      if (store.size >= spawnCeiling) return;
      store.add(newParticle(p));
    },
    neighbors: (p, r) => store.neighbors(p, r),
    // scalar field-buffer service (§20.1 class [C]): created on demand, so a page
    // with no diffuse/propagate body allocates nothing. Grids named "wave…" use the
    // wave scheme, "memory…" the slow-decay scheme, "potential:…" the HELD raster of a
    // declared potential (#443 — it never steps); everything else diffuses.
    //
    // THE ONE NON-BYTE-IDENTICAL CHANGE in #443, stated rather than buried: a host that was
    // already calling `grid('potential:…')` got a DIFFUSING grid before this change and gets a
    // held one after. No shipped code, recipe or doc opens such a name; it is called out here and
    // in the CHANGELOG because it is the only way any existing field could move.
    grid: (name) => {
      let g = grids.get(name);
      if (!g) {
        const mode = name.startsWith('wave')
          ? 'wave'
          : name.startsWith('memory')
            ? 'memory'
            : name.startsWith('potential:')
              ? 'held'
              : 'diffuse';
        g = new ScalarGridImpl(W, H, mode);
        grids.set(name, g);
      }
      return g;
    },
  };

  function spawnSpark(x: number, y: number, power: number, color?: string): void {
    // read live, like the timestep: reduced motion can be turned on long after boot
    if (effectiveMotion() <= 0 || sparks.length > 260) return;
    const c: RGB = color ? hexToRgb(color) : [255, 122, 69]; // WARM default (§20.8)
    const n = sparkCount(power, rng); // count through the injected rng too (#371) — directions already are
    for (let k = 0; k < n; k++) {
      const a = rng() * 6.28318;
      const s = 0.8 + rng() * (power > 0 ? power : 1) * 1.7;
      sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, c });
    }
  }

  function newParticle(seed: Partial<Particle> = {}): Particle {
    const size = seed.size ?? 0.7 + rng() * 1.8;
    return {
      id: seed.id ?? nextParticleId++,
      x: seed.x ?? rng() * W,
      y: seed.y ?? rng() * H,
      vx: seed.vx ?? (rng() - 0.5) * 0.25,
      vy: seed.vy ?? (rng() - 0.5) * 0.18,
      // the optional z lane (z-axis.md): seeded through the volume in a depth > 0
      // field, pinned to the plane (0) in the flat default — through the injectable rng (#371).
      z: seed.z ?? (cfg.depth > 0 ? rng() * cfg.depth : 0),
      vz: seed.vz ?? (cfg.depth > 0 ? (rng() - 0.5) * 0.18 : 0),
      m: seed.m ?? (cfg.mass ? size : 1), // mass ∝ size when first-class mass is on
      heat: seed.heat ?? 0,
      size,
      gx: seed.gx ?? rng(),
      gy: seed.gy ?? rng(),
      gz: seed.gz ?? rng(),
      cap: null,
      ...(seed.age != null ? { age: seed.age } : {}), // mortal matter (a [S] source)
      ...(seed.color != null ? { color: seed.color } : {}),
      ...(seed.species != null ? { species: seed.species } : {}), // matter tagging (#444)
    };
  }

  // optional per-particle data records (FieldHandle.seed) — round-robined onto the base pool, with
  // each record's weight scaling that particle's mass + size. Re-applied on every build (resize/density).
  let seeded: readonly AtomPayload[] = [];
  function applySeed(): void {
    if (!seeded.length) return;
    const ps = store.particles;
    for (let i = 0; i < ps.length; i++) {
      const a = seeded[i % seeded.length]!;
      ps[i]!.atom = a;
      const w = typeof a.weight === 'number' ? Math.max(0, Math.min(1, a.weight)) : 0.5;
      ps[i]!.size *= 0.6 + w * 0.9; // richer record → bigger dot
      ps[i]!.m *= 0.6 + w * 1.2; // richer record → heavier (more central)
    }
  }

  function build(): void {
    store.clear();
    const n = Math.round(130 * cfg.density);
    for (let i = 0; i < n; i++) store.add(newParticle());
    applySeed();
    // the Currents (§24) are OPT-IN (#979): by default the field is just the free particles.
    waves = cfg.waves ? buildWaves(cfg.waveBaseline) : [];
    bound = cfg.waves ? buildBound(waves.length, cfg.density, rng) : [];
    boundTarget = bound.length;
  }

  // A DOM body whose element has left the document (SPA swap, framework unmount, el.remove()) without
  // a rescan: measureBodies skips it (a detached element's rect is all-zero, which used to pin a live
  // force at the top-left corner) and reports it; drop it here so the old node isn't retained until
  // the next rescan. Matter the body had captured is released (not stranded on a ghost Body). A body
  // with a custom rect provider (addBody / shadow `rect`) has no element to check and is never pruned.
  // (Same predicate as scanner.ts's measure-time skip — kept module-private there, not public API.)
  function isDetachedBody(b: Body): boolean {
    return !b.rect && b.el.isConnected === false;
  }
  function pruneDetachedBodies(): void {
    const gone = bodies.filter(isDetachedBody);
    if (gone.length === 0) return;
    bodies = bodies.filter((b) => !isDetachedBody(b));
    for (const b of gone) if (b.accreted > 0) releaseCaptured(store.particles, b, rng);
    syncBodyObservation(); // stop observing the removed elements
  }

  function scan(): void {
    // after destroy() a scan would re-bind [data-hot] listeners that nothing ever releases.
    if (destroyed) return;
    formationEls = null; // the page may have changed; the next scroll looks the sections up again
    // capture the outgoing generation FIRST — the rebuild below replaces every DOM-scanned Body
    // object wholesale, and the reconciliation pass after the rebuild carries runtime state across.
    const prevGen = bodies;
    const scanned = scanBodies(host.root);
    // merge event-registered shadow-DOM hosts (deduped — a light-DOM host that also fires
    // a registration event is counted once). Registration is the canonical discovery path;
    // light-DOM scanning is the compatibility fallback (shadow-dom.md §16). The scan root is
    // passed so a host registered with `scope: 'nearest'` / a `field` target (§17–§19) is built
    // only by the field that owns it; a detail without those keys is built as before.
    if (shadow.size > 0) {
      const seen = new Set(scanned.map((b) => b.el));
      bodies = scanned.concat(shadow.bodies(bodyFromElement, host.root).filter((b) => !seen.has(b.el)));
    } else {
      bodies = scanned;
    }
    // programmatic bodies (addBody) aren't discoverable by the scan — carry them across the rebuild.
    if (programmaticBodies.length > 0) bodies = bodies.concat(programmaticBodies);
    // ——— Rescan reconciliation (#966): carry body feedback state + remap captures. ———
    // makeBody zeroes runtime state (`d: 0`, `accreted: 0`, …), which made ANY rescan a visible
    // discontinuity: every data-feedback body's --d hard-dropped (measured 1.000 → 0.080) and eased
    // back over ~1s, while matter a sink had captured stayed pinned to the OLD (ghost) Body — frozen,
    // never released — as the rebuilt sink re-captured a second full capacity. Mirror the
    // prevMovers/prevEmitters reconciliation: key the outgoing generation by (element, per-element
    // body index) — a data-preset element expands to several virtual bodies in a stable order, so
    // the index tells them apart — and carry each persisting body's runtime feedback state
    // (`d`, `attn`, `accreted`, `count`, `wasOn`) onto its replacement. Programmatic (addBody)
    // bodies persist by object identity (ob === nb) and skip naturally. Removed elements are simply
    // absent from the new generation, so their state drops with the old Body (no leak).
    //
    // Body-keyed side tables — per-map carry/reset decisions:
    //   sinkPeak         CARRY — the armed flag lives on el.dataset.fxCap (which survives the
    //                    rescan) and `accreted` is carried, so a filling sink is still mid-cycle;
    //                    dropping the peak would make the eventual `release` bus event report 0.
    //   bodyThresholds   CARRY — `d`/`attn` are carried, so keeping the hysteresis + debounce state
    //                    avoids a duplicate rising-edge `field:*` event on the first post-rescan
    //                    frame. (Entries for removed bodies drop with the Body — WeakMap keys.)
    //   insideOf/metWith RESET (by design) — proximity membership re-derives from live geometry on
    //                    the next detection pass; carrying it would need old→new remaps of both
    //                    keys and set members for marginal benefit.
    //   emitAcc/thermo/metrics RESET (by design) — the fractional-emission remainder and the
    //                    windowed thermodynamic measurements re-accumulate within a frame or two.
    let bodyRemap: Map<Body, Body> | null = null; // old → new, for the capture remaps below
    let remapCaptures = false; // some persisting body held matter → run the O(P) cap-remap pass
    if (prevGen.length > 0) {
      const prevByEl = new Map<HTMLElement, Body[]>();
      for (const ob of prevGen) {
        const list = prevByEl.get(ob.el);
        if (list) list.push(ob);
        else prevByEl.set(ob.el, [ob]);
      }
      const nextIdx = new Map<HTMLElement, number>();
      for (const nb of bodies) {
        const list = prevByEl.get(nb.el);
        if (!list) continue;
        const i = nextIdx.get(nb.el) ?? 0;
        nextIdx.set(nb.el, i + 1);
        const ob = list[i];
        if (!ob || ob === nb) continue; // index outgrew the old expansion, or same object (addBody)
        // IDENTITY (#970): carry the resolved identity so an anonymous body keeps its synthetic
        // `body-N` across rescans. Without this the rebuilt Body has `identity: undefined` and
        // bodyIdentity() mints a FRESH `body-${bodyIdSeq++}` — the same element's id churned on
        // every rescan, breaking snapshot/diff/replay continuity for anonymous bodies (state carry,
        // captures, and relationship edges all key on identity.id). Keyed by the same (element,
        // per-element index) as the state carry, so a preset's virtual bodies keep their ids too.
        if (ob.identity !== undefined) nb.identity = ob.identity;
        // DYNAMIC MOTION (#970): a `data-authority="dynamic"` body's position + velocity are
        // engine-owned (bx/by/bvx/bvy), not DOM-derived. makeBody leaves them undefined, so on
        // rescan moveDynamicBodies() re-adopts the freshly-measured DOM centre and zeroes velocity
        // — a drifting body teleported back to its authored slot when ANY body was added/removed.
        // Carry the kinematic state so the body keeps moving through a rescan (the motion analog of
        // the feedback-state carry above). Only meaningful for dynamic bodies; undefined otherwise.
        if (ob.bx !== undefined) {
          nb.bx = ob.bx;
          nb.by = ob.by;
          nb.bvx = ob.bvx;
          nb.bvy = ob.bvy;
          // measureBodies (below) overwrites cx/cy from the rect, but the next moveDynamicBodies()
          // re-asserts the carried bx/by as authoritative — so the body resumes from where it was.
        }
        nb.d = ob.d;
        if (ob.attn !== undefined) nb.attn = ob.attn;
        nb.accreted = ob.accreted;
        nb.count = ob.count;
        if (ob.wasOn !== undefined) nb.wasOn = ob.wasOn;
        const th = bodyThresholds.get(ob);
        if (th) bodyThresholds.set(nb, th);
        const peak = sinkPeak.get(ob);
        if (peak !== undefined) sinkPeak.set(nb, peak);
        (bodyRemap ??= new Map()).set(ob, nb);
        if (ob.accreted > 0) remapCaptures = true;
      }
      // Remap captured matter onto the replacement Body (the ghost-body strand: `p.cap` kept
      // lerping to the old object's frozen centre — integrator.ts holds captured matter via
      // `p.cap.cx/cy` — and `releaseCaptured` on the new body never matched it). One O(P) pass,
      // and only when some persisting body actually held matter.
      if (remapCaptures) {
        for (const p of store.particles) {
          if (!p.cap) continue;
          const nb = bodyRemap!.get(p.cap);
          if (nb) p.cap = nb;
        }
      }
    }
    if (measureBodies(bodies, W, H, originX, originY, (host as FieldHost & MorphTargetHost).resolveMorphTarget)) pruneDetachedBodies();
    syncBodyObservation();
    bindEngagement();
    // Reconcile movers: carry forward offset + dock state for elements that persist across
    // rescans (shadow-DOM re-register, Astro nav re-mounts, explicit rescan()). An element that
    // was docked under the old record but is absent from the new scan has already left the DOM;
    // nothing to restore (the isConnected guard in updateMovers already cleared its dock state).
    // An element that is present in both scans keeps its in-flight offset and dock progress so a
    // rescan during a live dock animation doesn't reset the element to its layout slot.
    const prevMovers = new Map(movers.map((mv) => [mv.el, mv]));
    movers = [...host.root.querySelectorAll('[data-move]')].map((node) => {
      const el = node as HTMLElement;
      const r = el.getBoundingClientRect();
      const seeded = Number.parseFloat(el.dataset.mass ?? '');
      const mEl = Number.isFinite(seeded) ? seeded : elementMass(r.width * r.height);
      // `data-move="layout"` opts into the self-laying-out forces (Concept 3): mutual
      // repulsion + density pressure. Plain `data-move` just drifts with the field.
      const layout = (el.dataset.move ?? '').trim() === 'layout';
      // `data-dock` opts into element capture (§22.3): the element docks when it falls into a sink.
      const dockable = el.hasAttribute('data-dock');
      // `data-warp` opts into element relocate (§22.3): teleport on entering a warp throat.
      const warpable = el.hasAttribute('data-warp');
      const prev = prevMovers.get(el);
      if (prev) {
        // Persist the in-flight state: the element was already known, keep its offset + dock
        // progress. Re-check dockable/warpable/layout in case attributes changed. mEl re-measured.
        // A docked element's sink reference is remapped to the sink's replacement Body (#966) —
        // otherwise it would hold the OLD generation's object and `undockFrom` (supernova release)
        // on the new body would never release it.
        const docked = prev.docked ? (bodyRemap?.get(prev.docked) ?? prev.docked) : null;
        return { el, o: prev.o, shift: prev.shift, mEl, layout, dockable, dock: prev.dock, docked, warpable, warpCool: prev.warpCool };
      }
      return { el, o: { x: 0, y: 0, vx: 0, vy: 0 } as ElementOffset, shift: null, mEl, layout, dockable, dock: { dock: 0 }, docked: null, warpable, warpCool: 0 };
    });
    eventEls = [...host.root.querySelectorAll('[data-on]')].map((node) => {
      const el = node as HTMLElement;
      return {
        el,
        body: bodies.find((b) => b.el === el) ?? null,
        bindings: parseEventBindings(el.dataset.on ?? ''),
      };
    });
    // element trigger class-toggle (§22.3, FACM #687): same trigger:value grammar as data-on, but the
    // value is a class name toggled on the element instead of an event name dispatched.
    classEls = [...host.root.querySelectorAll('[data-class]')].map((node) => {
      const el = node as HTMLElement;
      return {
        el,
        body: bodies.find((b) => b.el === el) ?? null,
        bindings: parseEventBindings(el.dataset.class ?? ''),
      };
    });
    // resolve `warp` pairings (§22.3 relocate): a body's data-pair selector → the paired body, whose
    // live centre becomes the relocate target each frame (updateWarpTargets).
    for (const b of bodies) {
      if (!b.pair) continue;
      let target: Element | null = null;
      try {
        target = host.root.querySelector(b.pair);
      } catch {
        target = null; // invalid selector → unpaired, the force no-ops
      }
      b.pairBody = target ? bodies.find((o) => o.el === target) : undefined;
    }
    // element emit (§22.3): bodies with data-emit clone a referenced template, capped by data-max.
    // Reconcile across rescans: emitter elements that persist carry their existing clones forward
    // (cap × rescans accumulation is the regression from #260). Clones that have been disconnected
    // from the DOM (e.g. the emitter's subtree was replaced during an Astro nav) are pruned here
    // before re-use. Emitter elements that have left the DOM have their clones removed.
    const prevEmitters = new Map(emitters.map((em) => [em.el, em]));
    // clean up clones belonging to emitter elements that are no longer in the scan root.
    for (const [el, em] of prevEmitters) {
      if (!host.root.contains(el)) {
        for (const clone of em.emitted) clone.remove();
      }
    }
    emitters = [...host.root.querySelectorAll('[data-emit]')].map((node) => {
      const el = node as HTMLElement;
      const sel = el.dataset.emit ?? '';
      let tmpl: HTMLElement | null = null;
      try {
        tmpl = sel ? (host.root.querySelector(sel) as HTMLElement | null) : null;
      } catch {
        tmpl = null;
      }
      const cap = Math.max(0, Math.round(Number.parseFloat(el.dataset.max ?? '') || 8));
      const prev = prevEmitters.get(el);
      if (prev) {
        // Carry the existing clones forward, but prune any that were disconnected while the
        // emitter element itself persisted (partial subtree replacement). Cap may have changed.
        const live = prev.emitted.filter((c) => c.isConnected);
        // Remove clones that exceed the (possibly changed) cap.
        while (live.length > cap) live.pop()!.remove();
        return { el, tmpl, cap, emitted: live };
      }
      return { el, tmpl, cap, emitted: [] as HTMLElement[] };
    });
  }

  // refresh each warp body's relocate target from its paired body's live centre (§22.3 relocate).
  function updateWarpTargets(): void {
    for (const b of bodies) {
      if (b.pairBody) {
        // If the paired element has left the DOM, sever the warp link so the wormhole closes
        // rather than relocating matter to a ghost node. A later rescan re-resolves naturally
        // when (or if) the element returns. The isConnected check is cheap — only reached when
        // pairBody is set, so the common zero-pair case pays nothing.
        if (!b.pairBody.el.isConnected) {
          b.warpHas = false;
          b.pairBody = undefined;
          continue;
        }
        if (b.pairBody.vis) {
          b.warpX = b.pairBody.cx;
          b.warpY = b.pairBody.cy;
          b.warpHas = true;
        } else {
          b.warpHas = false;
        }
      } else if (b.pair) {
        b.warpHas = false;
      }
    }
  }

  // element emit (§22.3): clone the decorative template into the emit element, budgeted by cap. Clones
  // are aria-hidden + inert (decorative, not meaningful; focusable descendants must not reach tab
  // order) and id-stripped (no duplicate ids); removed on destroy.
  function updateEmitters(): void {
    if (emitters.length === 0 || env.frameN % 30 !== 0) return;
    for (const em of emitters) {
      if (!em.tmpl || em.emitted.length >= em.cap) continue;
      const clone = em.tmpl.cloneNode(true) as HTMLElement;
      clone.removeAttribute('id');
      clone.setAttribute('aria-hidden', 'true');
      clone.setAttribute('inert', '');
      clone.dataset.fieldEmitted = '';
      em.el.appendChild(clone);
      em.emitted.push(clone);
    }
  }

  function updateEvents(): void {
    if (eventEls.length === 0) return;
    for (const ev of eventEls) {
      const s = ev.body
        ? { d: ev.body.d, on: ev.body.on, accreted: ev.body.accreted }
        : { d: 0, on: ev.el.dataset.active === '1', accreted: 0 };
      for (const bind of ev.bindings) {
        const active = triggerActive(bind.trigger, s);
        if (active && !bind.armed) {
          bind.armed = true;
          ev.el.dispatchEvent(
            new CustomEvent(bind.event, {
              bubbles: true,
              detail: { trigger: bind.trigger, d: s.d, on: s.on, accreted: s.accreted },
            })
          );
        } else if (!active) {
          bind.armed = false;
        }
      }
    }
  }

  // element trigger class-toggle (§22.3, FACM #687): the declarative element-trigger consumer. While a
  // trigger holds (the same dense/sparse/engaged/captured vocabulary data-on uses), add its class to
  // the element; remove it when the trigger releases. Idempotent via classList + the per-binding armed
  // flag, so a held trigger toggles exactly once. Opt-in by `data-class`, so it never touches existing
  // content — the no-JS counterpart of doing `el.classList.toggle()` inside a data-on handler.
  function updateClassToggles(): void {
    if (classEls.length === 0) return;
    for (const ce of classEls) {
      const s = ce.body
        ? { d: ce.body.d, on: ce.body.on, accreted: ce.body.accreted }
        : { d: 0, on: ce.el.dataset.active === '1', accreted: 0 };
      for (const bind of ce.bindings) {
        const active = triggerActive(bind.trigger, s);
        if (active && !bind.armed) {
          bind.armed = true;
          ce.el.classList.add(bind.event); // `event` carries the class name for a data-class binding
        } else if (!active && bind.armed) {
          bind.armed = false;
          ce.el.classList.remove(bind.event);
        }
      }
    }
  }

  // dispatch a discrete field event on an element.
  function fireCaptureEvent(el: HTMLElement, name: 'captured' | 'released' | 'relocated', detail: Record<string, unknown>): void {
    el.dispatchEvent(new CustomEvent('field:' + name, { bubbles: true, composed: true, detail }));
  }

  // capture/release events for sink BODIES (particle accretion): fire field:captured on the rising
  // edge of accreting and field:released on the falling edge (§22.5). Release is also fired directly
  // from supernova so a same-frame fill+release never drops it.
  function updateCaptureEvents(): void {
    for (const b of bodies) {
      if (!b.vis || b.tokens.indexOf('sink') < 0) continue;
      const armed = b.el.dataset.fxCap === '1';
      const edge = captureEdge(armed, b.accreted > 0);
      if (edge.fire === 'captured') {
        b.el.dataset.fxCap = '1';
        fireCaptureEvent(b.el, 'captured', { accreted: b.accreted, load: sinkLoad(b) });
        if (busHas('captured')) busEmit('captured', { body: b, count: b.accreted });
        sinkPeak.set(b, b.accreted);
      } else if (edge.fire === 'released') {
        b.el.dataset.fxCap = '0';
        fireCaptureEvent(b.el, 'released', { accreted: 0, load: 0 });
        if (busHas('released')) busEmit('released', { body: b, count: sinkPeak.get(b) ?? 0 });
        sinkPeak.delete(b);
      }
    }
  }

  // Reserved agent-threshold events (§22.5): turn each body's continuous metrics into debounced,
  // hysteretic `field:*` CustomEvents on the element as it crosses a level. Mirrors the lit/dim
  // contract (rising edge fires once, falls re-arm), but routed through the shared Thresholder so the
  // enter/exit levels + debounce are uniform. Every event is paired (a "warning"/"shifted" rising
  // edge and an `*-cleared` falling edge) so a consumer can react both ways. Lazy & cheap: a body
  // only allocates a Thresholder for a metric the first frame that metric has a value to test, and
  // the per-frame loop is a few comparisons. `field:entered`/`field:exited` here are the body's own
  // density crossing (distinct from `field:lit`/`field:dim`, which carry the neighbour-spillover lit
  // channel). See FIELD_EVENTS in agents/event-agent.ts and docs/canonical/agent-consumption-model.md.
  // density / attention / entropy are continuous channels sampled per frame → hysteretic Thresholder.
  // saturation is a discrete transition (the sink hitting capacity), so field:saturated is fired from
  // the supernova callback above, not here (the load metric is reset to 0 before this loop runs).
  const THRESHOLD_EVENTS: { metric: string; enter: number; exit: number; rise: string; fall: string }[] = [
    { metric: 'density', enter: 0.6, exit: 0.2, rise: 'field:entered', fall: 'field:exited' },
    { metric: 'attention', enter: 1.5, exit: 1.1, rise: 'field:attention-shifted', fall: 'field:attention-settled' },
    { metric: 'entropy', enter: 0.7, exit: 0.4, rise: 'field:entropy-warning', fall: 'field:entropy-cleared' },
  ];
  const THRESHOLD_DEBOUNCE_MS = 120;
  function fireThreshold(el: HTMLElement, name: string, detail: Record<string, unknown>): void {
    el.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }
  function dispatchBodyThreshold(
    store: WeakMap<object, Map<string, Thresholder>>,
    key: object,
    el: HTMLElement,
    spec: { metric: string; enter: number; exit: number; rise: string; fall: string },
    value: number,
    now: number,
  ): void {
    let metrics = store.get(key);
    if (!metrics) store.set(key, (metrics = new Map()));
    let th = metrics.get(spec.metric);
    if (!th) metrics.set(spec.metric, (th = new Thresholder({ enter: spec.enter, exit: spec.exit, debounceMs: THRESHOLD_DEBOUNCE_MS })));
    const edge = th.update(value, now);
    if (edge === 'entered') fireThreshold(el, spec.rise, { metric: spec.metric, value });
    else if (edge === 'exited') fireThreshold(el, spec.fall, { metric: spec.metric, value });
  }
  function updateThresholdEvents(now: number): void {
    for (const b of bodies) {
      if (!b.vis || b.tokens.length === 0) continue;
      for (const spec of THRESHOLD_EVENTS) {
        let value: number | undefined;
        switch (spec.metric) {
          case 'density':
            value = b.d;
            break;
          case 'attention':
            // conserved-attention multiplier (1 = neutral); only meaningful while attention is on.
            if (cfg.attention) value = b.attn ?? 1;
            break;
          case 'entropy':
            value = b.metrics?.entropy;
            break;
        }
        if (value === undefined) continue;
        dispatchBodyThreshold(bodyThresholds, b, b.el, spec, value, now);
      }
    }
    // relationship memory (addEdge agents, §2.7): a remembered edge crosses its memory threshold.
    // The event dispatches on the source body's element so an app can react to "this relationship is
    // now durably remembered" / "…has faded". (For programmatic addBody bodies the element is the
    // internal synthetic stub; a DOM-backed edge surfaces it on a real node.)
    for (const e of programmaticEdges) {
      dispatchBodyThreshold(
        edgeThresholds,
        e.agent,
        e.from.el,
        { metric: 'memory', enter: 0.6, exit: 0.3, rise: 'field:memory-threshold', fall: 'field:memory-faded' },
        e.agent.memory,
        now,
      );
    }
  }

  // release any DOM elements a sink had docked (§22.3) — restore their transform + a11y, fire
  // field:released. Called from supernova so element capture is conserved like particle capture.
  function undockFrom(b: Body): void {
    for (const mv of movers) {
      if (mv.docked !== b) continue;
      mv.docked = null;
      mv.dock.dock = 0;
      if (mv.el.getAttribute('aria-hidden') === 'true') mv.el.removeAttribute('aria-hidden');
      mv.el.removeAttribute('inert');
      mv.el.style.opacity = '';
      fireCaptureEvent(mv.el, 'released', {});
    }
  }

  function updateMovers(): void {
    if (movers.length === 0) return;
    // current screen centres (the rect already reflects each element's transform), so the
    // self-laying-out repulsion (Concept 3) sees where everything actually sits this frame.
    const centers = movers.map((mv) => {
      const r = mv.el.getBoundingClientRect();
      return { x: r.left - originX + r.width / 2, y: r.top - originY + r.height / 2 }; // container-local (#540)
    });
    for (let i = 0; i < movers.length; i++) {
      const mv = movers[i]!;
      // If this element has been removed from the DOM while docked, drop the dock reference so
      // the sink no longer believes it holds the element. Restore is moot for a detached node;
      // we just clear state so no per-frame work runs for it going forward. Consistent with how
      // the rescan reconciliation (scan()) drops stale bodies: absent nodes are simply gone.
      if (!mv.el.isConnected) {
        if (mv.docked) {
          mv.docked = null;
          mv.dock.dock = 0;
        }
        continue;
      }
      const cx = centers[i]!.x;
      const cy = centers[i]!.y;
      // the layout-slot centre (home).
      const home = { x: cx - (mv.shift?.x ?? 0), y: cy - (mv.shift?.y ?? 0) };
      // docked: collapse toward the sink core and hold there, skipping force integration (§22.3).
      if (mv.docked) {
        mv.dock.dock = stepDock(mv.dock.dock, 1);
        const tf = dockTransform(home, mv.o, { x: mv.docked.cx, y: mv.docked.cy }, mv.dock.dock);
        mv.el.style.transform = `translate(${tf.tx.toFixed(2)}px, ${tf.ty.toFixed(2)}px) scale(${tf.scale.toFixed(3)})`;
        mv.shift = { x: tf.tx, y: tf.ty };
        mv.el.style.opacity = tf.opacity.toFixed(3);
        if (mv.dock.dock >= 1 && mv.el.getAttribute('aria-hidden') !== 'true') {
          mv.el.setAttribute('aria-hidden', 'true');
          mv.el.setAttribute('inert', '');
        }
        continue;
      }
      probe.x = cx;
      probe.y = cy;
      probe.vx = 0;
      probe.vy = 0;
      probe.heat = 0;
      probe.cap = null;
      // probe the net field force at the element's centre (reuse the force modules)
      for (const b of bodies) {
        if (!b.vis || b.tokens.length === 0 || b.el === mv.el) continue;
        const dx = b.cx - cx;
        const dy = b.cy - cy;
        const d = Math.hypot(dx, dy);
        env.dx = dx;
        env.dy = dy;
        env.dist = d < 1 ? 1 : d;
        for (const tok of b.tokens) reg.forces[tok]?.apply(b, probe, env);
      }
      probe.cap = null; // never let a mover get captured
      const a = anchorForce(mv.o);
      let fx = probe.vx + a.x;
      let fy = probe.vy + a.y;
      // Concept 3 — self-laying-out: this element pushes off the others and drifts off
      // dense field regions, so a cluster spreads and re-settles (e.g. on resize).
      if (mv.layout) {
        // #530: pass the shared centers + this index instead of allocating `centers.filter(j !== i)`
        // every frame per mover (was O(movers²) arrays/frame on a self-laying-out cluster).
        const rep = repelForce({ x: cx, y: cy }, centers, i);
        const press = densityPush((sx, sy) => store.near(sx, sy, 40).length, cx, cy, 16, 6);
        fx += rep.x + press.x;
        fy += rep.y + press.y;
      }
      integrateOffset(mv.o, fx, fy, mv.mEl, 0.9);
      mv.el.style.transform = `translate(${mv.o.x.toFixed(2)}px, ${mv.o.y.toFixed(2)}px)`;
      mv.shift = { x: mv.o.x, y: mv.o.y };
      // element capture (§22.3): a [data-dock] mover that lands inside a sink's radius docks. Test
      // against the post-integration centre (home + new offset); never let a body dock into itself.
      if (mv.dockable) {
        const here = { x: home.x + mv.o.x, y: home.y + mv.o.y };
        const sink = bodies.find(
          (b) => b.vis && b.el !== mv.el && b.tokens.indexOf('sink') >= 0 && withinCapture(here, b)
        );
        if (sink) {
          mv.docked = sink;
          fireCaptureEvent(mv.el, 'captured', { sink: sink.el });
        }
      }
      // element relocate (§22.3): a [data-warp] mover entering a warp throat teleports its offset so
      // its screen position jumps to the throat's pair. A cooldown prevents immediate re-triggering.
      if (mv.warpCool > 0) mv.warpCool -= 1;
      if (mv.warpable && mv.warpCool === 0) {
        const here = { x: home.x + mv.o.x, y: home.y + mv.o.y };
        const throat = bodies.find(
          (b) => b.vis && b.el !== mv.el && b.warpHas && b.tokens.indexOf('warp') >= 0 && withinCapture(here, b)
        );
        if (throat) {
          // place the element's centre at the paired throat: offset = pairCentre − home.
          mv.o.x = throat.warpX! - home.x;
          mv.o.y = throat.warpY! - home.y;
          mv.o.vx = 0;
          mv.o.vy = 0;
          mv.el.style.transform = `translate(${mv.o.x.toFixed(2)}px, ${mv.o.y.toFixed(2)}px)`;
          mv.shift = { x: mv.o.x, y: mv.o.y };
          mv.warpCool = 45;
          fireCaptureEvent(mv.el, 'relocated', { from: throat.el });
        }
      }
    }
  }

  // engagement: hover/focus a [data-hot] element → it activates (b.on, lighting
  // the spine + on-state forces) and overrides the accent with its data-color (§9).
  // Keyboard parity (a11y, #665): a [data-hot] body is often a container (card, row, <li>,
  // <aside>) whose focusable content is a CHILD (<a>/<button>). Pointer engagement uses
  // `pointerenter`, which fires when the cursor enters the container's box — so a mouse user
  // engages it. But focus does NOT bubble, so `focus`/`blur` on the container would never fire
  // when a keyboard user tabbed to a descendant, and the body stayed dark for keyboard-only
  // users. We bind the bubbling `focusin`/`focusout` instead, so tabbing into (or out of) any
  // focusable descendant engages the body exactly the way hover does — the RC-8 principle that
  // keyboard users get the same field reactions as the mouse.
  /**
   * Resolve where Tab goes next from `el` (#943). The sequence is computed over the ENGAGED bodies —
   * the same set `focusin` fires for — because those are exactly the stops a keyboard user lands on.
   *
   * `pointerenter` calls this too, which is deliberate: a mouse user hovering a card sees the same
   * cue a keyboard user gets on focus, which is the RC-8 parity principle read in the other
   * direction. It costs one sequence build per engagement, over a handful of elements.
   */
  function setTabFocus(el: HTMLElement | null): void {
    tabFocused = el;
    tabNext = null;
    if (!el) return;
    const els = engaged.map((e) => e.el);
    const at = els.indexOf(el);
    if (at < 0) return;
    const seq = tabSequence(
      els.map((e) => {
        // A [data-hot] card is usually a plain container — `tabIndex` -1 — whose <a> takes the
        // focus. Its place in the sequence is therefore the CHILD's, not its own: reading the
        // container's -1 would drop every such card out of the order entirely, which is most of
        // them. Only a body that is focusable in its own right speaks for itself.
        const own = e.tabIndex ?? -1;
        if (own >= 0) return { tabIndex: own, focusable: true };
        const child = e.querySelector?.(FOCUSABLE) as HTMLElement | null;
        return { tabIndex: child?.tabIndex ?? 0, focusable: child != null };
      }),
    );
    const next = tabSuccessor(seq, at);
    if (next >= 0) tabNext = els[next] ?? null;
  }

  /** A hovered or focused [data-hot] element that has left the DOM never fires its leave event. Run
   *  the leave for it, so the accent, the thread links and the tab cue do not stay on a detached
   *  node. `=== false` so a host element with no `isConnected` at all is treated as present. */
  function releaseStaleHover(): void {
    if (hoverEl && hoverEl.isConnected === false) hoverLeave?.();
  }

  function bindEngagement(): void {
    releaseStaleHover(); // before the prune below drops the listeners that would have cleared it
    // Reconcile across rescans (mirrors the emitter prune above): a persistent field outlives the
    // [data-hot] elements swapped under it (Astro nav, dynamic content), so drop engagements whose
    // element has left the DOM — release their listeners + the strong ref the `engaged` array holds,
    // so a long-lived field can't accumulate detached nodes. New elements are bound below; the
    // `fxEngaged` guard keeps live ones from double-binding.
    if (engaged.length) {
      engaged = engaged.filter((e) => {
        if (e.el.isConnected) return true;
        e.el.removeEventListener('pointerenter', e.enter);
        e.el.removeEventListener('pointerleave', e.leave);
        e.el.removeEventListener('focusin', e.enter);
        e.el.removeEventListener('focusout', e.leave);
        delete e.el.dataset.fxEngaged;
        return false;
      });
    }
    host.root.querySelectorAll('[data-hot]').forEach((node) => {
      const el = node as HTMLElement;
      if (el.dataset.fxEngaged === '1') return;
      el.dataset.fxEngaged = '1';
      const enter = (): void => {
        el.dataset.active = '1';
        hoverAccent = el.dataset.color ?? null;
        hoverEl = el;
        hoverLeave = leave;
        setTabFocus(el); // #943 — where Tab would take them from here
        const group = el.closest('[data-index][data-threads]');
        if (group) {
          const sibs = [...group.querySelectorAll('[data-hot]')].filter((s) => s !== el);
          setThreads(sibs.map((s) => ({ a: el, b: s, color: el.dataset.color ?? undefined })));
        }
      };
      const leave = (): void => {
        el.dataset.active = '0';
        hoverAccent = null;
        if (hoverEl === el) {
          hoverEl = null;
          hoverLeave = null;
        }
        setThreads(null);
        if (tabFocused === el) setTabFocus(null); // focus left this body; the cue goes with it
      };
      el.addEventListener('pointerenter', enter);
      el.addEventListener('pointerleave', leave);
      // focusin/focusout (not focus/blur) so focus on a focusable DESCENDANT of a [data-hot]
      // container engages the body — keyboard parity with pointerenter (#665). These bubble;
      // focus/blur do not.
      el.addEventListener('focusin', enter);
      el.addEventListener('focusout', leave);
      engaged.push({ el, enter, leave });
    });
  }

  function setThreads(list: import('./types.ts').ThreadLink[] | null): void {
    threadLinks = (list ?? []).map((t) => ({
      a: t.a,
      b: t.b,
      c: hexToRgb(t.color ?? cfg.accent),
      seed: rng() * 6.28,
    }));
  }

  function drawThreads(): void {
    if (threadLinks.length === 0) return;
    const time = animT;
    ctx!.globalCompositeOperation = 'lighter';
    for (const th of threadLinks) {
      // an endpoint that has left the DOM measures as an empty box at the origin, which would draw
      // the thread to the corner; skip it (it draws again if the element returns)
      if (th.a.isConnected === false || th.b.isConnected === false) continue;
      const ra = th.a.getBoundingClientRect();
      const rb = th.b.getBoundingClientRect();
      const ax = ra.left - originX + ra.width / 2; // container-local (#540)
      const ay = ra.top - originY + ra.height / 2;
      const bx = rb.left - originX + rb.width / 2;
      const by = rb.top - originY + rb.height / 2;
      const [cr, cg, cb] = th.c;
      ctx!.strokeStyle = `rgba(${cr},${cg},${cb},0.22)`;
      ctx!.lineWidth = 1;
      ctx!.beginPath();
      ctx!.moveTo(ax, ay);
      ctx!.lineTo(bx, by);
      ctx!.stroke();
      for (let k = 0; k < 3; k++) {
        const tt = (time * 0.6 + th.seed + k / 3) % 1;
        const px = ax + (bx - ax) * tt;
        const py = ay + (by - ay) * tt;
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${(1 - tt) * 0.9})`;
        ctx!.beginPath();
        ctx!.arc(px, py, 2.2, 0, 6.28318);
        ctx!.fill();
      }
    }
    ctx!.globalCompositeOperation = 'source-over';
  }

  // Size the drawing surfaces' backing stores to the current W×H (dpr-scaled). Split out of
  // resize() so the lazy `setRender('none' → drawing)` path can run exactly this once. With no
  // context (a field created with `render: 'none'`, §13.7 / #297) it is a no-op: the canvas
  // adaptive quality tier (#413): the QualityGovernor's 0–3 signal, applied to the engine's own
  // levers. A tier caps the backing-store DPR (the dominant fill lever) and, at 2+, skips the heaviest
  // ambient layer (the heatmap glow). Reversible — tier 0 restores the configured quality. Driven by
  // `setQualityTier`; the platform runtime forwards the governor's tier.
  let qualityTier = 0;
  const TIER_DPR = [Infinity, 1.5, 1.25, 1]; // effective DPR ceiling per tier, capping cfg.dprCap further

  // With no underlay context (a field created with `render: 'none'`) the main backing store stays
  // 0×0 while W/H — the simulation space — keep tracking the viewport.
  /**
   * The device-pixel ratio the field actually renders at: the host's, capped by the configured
   * `dprCap` and again by the adaptive quality tier's ceiling. Every path that sizes a backing store
   * goes through here — the underlay in `sizeSurfaces`, and the overlay's lazy first sizing in
   * `ensureOverlaySurface` — so the two surfaces can never disagree about how many pixels a CSS
   * pixel is worth (C-25).
   */
  function effectiveDpr(dprRaw: number): number {
    return Math.min(dprRaw || 1, cfg.dprCap, TIER_DPR[qualityTier] ?? Infinity);
  }

  function sizeSurfaces(dprRaw: number): void {
    const dpr = effectiveDpr(dprRaw);
    if (ctx && canvas) {
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // size the overlay surface's backing store to match (same dpr transform → same CSS coords).
    // Independent of `ctx`: a signals-only field can carry a reading, and its surface must still
    // track the viewport (§13.7 amended). With no overlay surface this is a null check.
    overlayBackend?.size(W, H, dpr);
    invalidateOverlayFrame();
  }

  // The viewport the swarm was last BUILT for. A mobile browser's URL bar showing/hiding as the
  // page scrolls fires `resize` with a height-only change of ~50–140px, continuously — rebuilding
  // the swarm (and dropping captured matter) on each one resets the field mid-scroll. A height-only
  // change within SOFT_RESIZE_PX of the built height keeps the swarm and only re-measures bodies;
  // any width change, or a larger height change, rebuilds exactly as before.
  let builtW = -1;
  let builtH = -1;
  // A window drag fires `resize` on every step with a new width, and a rebuild reseeds the whole
  // swarm and re-scans the DOM, so the field flashed and re-scanned for the length of the drag. A
  // resize that comes from the host event (`defer`) sizes everything at once but keeps the swarm,
  // and the rebuild runs once, RESIZE_REBUILD_MS after the last event.
  // A field built for an empty viewport (a 0x0 mount) has no swarm to keep, so its first real size
  // rebuilds at once.
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  const cancelRebuild = (): void => {
    if (rebuildTimer !== null) clearTimeout(rebuildTimer);
    rebuildTimer = null;
  };

  function resize(defer = false): void {
    const vp = host.viewport();
    W = vp.width;
    H = vp.height;
    originX = vp.originX ?? 0;
    originY = vp.originY ?? 0;
    contained = vp.originX != null || vp.originY != null;
    sizeSurfaces(vp.dpr);
    env.W = W;
    env.H = H;
    maxScroll = (host.scrollHeight?.() ?? H) - H || 1;
    for (const g of grids.values()) g.resize(W, H); // keep field buffers viewport-sized
    // resize() rebuilds the buffers and preserves NOTHING — every held raster is now all zeros, i.e.
    // a flat potential. Invalidate so the next force pass refills it; `relief` would otherwise read a
    // zero gradient (no transport at all) rather than stale data. The refill happens on the next PULL,
    // which is necessarily after the scan() below has re-detected the bodies.
    invalidatePotentials();
    if (cfg.heatmap) {
      if (!heatmap) heatmap = new Heatmap(W, H);
      else heatmap.resize(W, H);
    }
    const soft = H > 0 && W === builtW && builtH >= 0 && Math.abs(H - builtH) <= SOFT_RESIZE_PX;
    if (soft || (defer && builtW > 0 && builtH > 0 && W > 0 && H > 0)) {
      // soft or deferred resize: keep the swarm. Fold matter a shrink left outside the field back
      // into it now (the integrator's own wrap only runs while the field moves — never under reduced
      // motion); agents clamp, matching the integrator's bounce. Bodies keep their elements, so
      // re-measure instead of re-scanning the DOM.
      for (const p of store.particles) {
        if (p.y > H) p.y = p.report === undefined ? p.y % H : H;
        if (p.x > W) p.x = p.report === undefined ? p.x % W : W;
      }
      if (bodies.length && measureBodies(bodies, W, H, originX, originY, (host as FieldHost & MorphTargetHost).resolveMorphTarget)) pruneDetachedBodies();
      cancelRebuild(); // back inside the built viewport, or a newer event restarts the wait
      if (!soft) {
        rebuildTimer = setTimeout(() => {
          rebuildTimer = null;
          if (!destroyed) resize();
        }, RESIZE_REBUILD_MS);
        (rebuildTimer as { unref?: () => void }).unref?.(); // never hold a Node process open
      }
      return;
    }
    cancelRebuild();
    builtW = W;
    builtH = H;
    build();
    scan();
  }

  function drawWaves(): void {
    const time = animT;
    const STEP = 16;
    if (cfg.waveStyle === 'circular') {
      const c = resolvedWaveCenter || { x: W / 2, y: H / 2 };
      const maxRadius = Math.min(W, H) * 0.48;
      for (const w of waves) {
        const [cr, cg, cb] = w.color;
        ctx!.beginPath();
        const dTheta = 0.08;
        let first = true;
        for (let theta = 0; theta <= 2 * Math.PI + 0.01; theta += dTheta) {
          const r = waveRAt(w, theta, time, maxRadius);
          const x = c.x + Math.cos(theta) * r;
          const y = c.y + Math.sin(theta) * r;
          if (first) {
            ctx!.moveTo(x, y);
            first = false;
          } else {
            ctx!.lineTo(x, y);
          }
        }
        ctx!.closePath();

        const baseR = w.baseFrac * maxRadius + w.offsetY;
        const grad = ctx!.createRadialGradient(c.x, c.y, Math.max(0, baseR - w.amp), c.x, c.y, baseR + w.amp + 80);
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},${(0.08 + w.depth * 0.04) * boot})`);
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        ctx!.fillStyle = grad;
        ctx!.fill();
      }

      ctx!.globalCompositeOperation = 'lighter';
      for (const w of waves) {
        const [cr, cg, cb] = w.color;
        ctx!.beginPath();
        const dTheta = 0.08;
        let first = true;
        for (let theta = 0; theta <= 2 * Math.PI + 0.01; theta += dTheta) {
          const r = waveRAt(w, theta, time, maxRadius);
          const x = c.x + Math.cos(theta) * r;
          const y = c.y + Math.sin(theta) * r;
          if (first) {
            ctx!.moveTo(x, y);
            first = false;
          } else {
            ctx!.lineTo(x, y);
          }
        }
        ctx!.closePath();
        ctx!.lineWidth = 5;
        ctx!.strokeStyle = `rgba(${cr},${cg},${cb},${(0.05 + w.depth * 0.04) * boot})`;
        ctx!.stroke();
        ctx!.lineWidth = 1.2;
        ctx!.strokeStyle = `rgba(${cr},${cg},${cb},${(0.3 + w.depth * 0.22) * boot})`;
        ctx!.stroke();
      }
      ctx!.globalCompositeOperation = 'source-over';
    } else {
      for (const w of waves) {
        const [cr, cg, cb] = w.color;
        ctx!.beginPath();
        ctx!.moveTo(0, waveYat(w, 0, time, H, 1, 1, pull));
        for (let x = 0; x <= W; x += STEP) ctx!.lineTo(x, waveYat(w, x, time, H, 1, 1, pull));
        ctx!.lineTo(W, H);
        ctx!.lineTo(0, H);
        ctx!.closePath();
        const ty = w.baseFrac * H + w.offsetY - w.amp;
        const grad = ctx!.createLinearGradient(0, ty, 0, ty + 320);
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},${(0.11 + w.depth * 0.05) * boot})`);
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        ctx!.fillStyle = grad;
        ctx!.fill();
      }
      ctx!.globalCompositeOperation = 'lighter';
      for (const w of waves) {
        const [cr, cg, cb] = w.color;
        ctx!.beginPath();
        ctx!.moveTo(0, waveYat(w, 0, time, H, 1, 1, pull));
        for (let x = 0; x <= W; x += STEP) ctx!.lineTo(x, waveYat(w, x, time, H, 1, 1, pull));
        ctx!.lineWidth = 5;
        ctx!.strokeStyle = `rgba(${cr},${cg},${cb},${(0.05 + w.depth * 0.04) * boot})`;
        ctx!.stroke();
        ctx!.lineWidth = 1.2;
        ctx!.strokeStyle = `rgba(${cr},${cg},${cb},${(0.3 + w.depth * 0.22) * boot})`;
        ctx!.stroke();
      }
      ctx!.globalCompositeOperation = 'source-over';
    }
  }

  function drawBound(): void {
    ctx!.globalCompositeOperation = 'lighter';
    const time = animT;
    let i = 0;
    if (cfg.waveStyle === 'circular') {
      const c = resolvedWaveCenter || { x: W / 2, y: H / 2 };
      const maxRadius = Math.min(W, H) * 0.48;
      for (const p of bound) {
        const w = waves[p.wi];
        if (!w) {
          i++;
          continue;
        }
        if (env.dt) {
          p.progress += p.speed;
          if (p.progress > 1) p.progress -= 1;
          else if (p.progress < 0) p.progress += 1;
        }
        const theta = p.progress * 2 * Math.PI;
        const r = waveRAt(w, theta, time, maxRadius) + p.phase * 32;
        const x = c.x + Math.cos(theta) * r;
        const y = c.y + Math.sin(theta) * r;
        const [cr, cg, cb] = w.color;
        const tw = p.glow ? 0.6 + 0.4 * Math.sin(time * 2.2 + i) : 0.85;
        if (p.glow) {
          ctx!.fillStyle = `rgba(${cr},${cg},${cb},${0.16 * tw * boot})`;
          ctx!.beginPath();
          ctx!.arc(x, y, p.size + 2.5, 0, 6.28318);
          ctx!.fill();
        }
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${tw * boot})`;
        ctx!.beginPath();
        ctx!.arc(x, y, p.size, 0, 6.28318);
        ctx!.fill();
        i++;
      }
    } else {
      for (const p of bound) {
        const w = waves[p.wi];
        if (!w) {
          i++;
          continue;
        }
        if (env.dt) {
          p.progress += p.speed;
          if (p.progress > 1) p.progress -= 1;
          else if (p.progress < 0) p.progress += 1;
        }
        const x = p.progress * W;
        const y = waveYat(w, x, time, H, 1, 1, pull) + p.phase * 32;
        const [cr, cg, cb] = w.color;
        const tw = p.glow ? 0.6 + 0.4 * Math.sin(time * 2.2 + i) : 0.85;
        if (p.glow) {
          ctx!.fillStyle = `rgba(${cr},${cg},${cb},${0.16 * tw * boot})`;
          ctx!.beginPath();
          ctx!.arc(x, y, p.size + 2.5, 0, 6.28318);
          ctx!.fill();
        }
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${tw * boot})`;
        ctx!.beginPath();
        ctx!.arc(x, y, p.size, 0, 6.28318);
        ctx!.fill();
        i++;
      }
    }
    ctx!.globalCompositeOperation = 'source-over';
  }

  // conserved attention (§2.4): redistribute one finite strength budget across the
  // visible bodies by demand (strength × engagement). Rest-neutral and total-
  // conserving, so the live field is unchanged until a body is engaged. Runs before
  // step() so the integrator reads this frame's `attn`.
  function applyAttention(): void {
    if (!cfg.attention) return;
    for (const b of bodies) b.attn = 1;
    const vis = bodies.filter((b) => b.vis && b.tokens.length > 0);
    if (vis.length === 0) return;
    const muls = attentionMuls(vis);
    for (let i = 0; i < vis.length; i++) vis[i]!.attn = muls[i]!;
  }

  // cross-boundary causality (Concept 4): a saturated body's density spills to its
  // neighbours, so engaging one lights its siblings. Writes `--lit` and fires a
  // debounced field:lit / field:dim on each element as it crosses the threshold.
  function applyCausality(): void {
    if (!cfg.causality) return;
    const vis = bodies.filter((b) => b.vis && b.tokens.length > 0);
    if (vis.length === 0) return;
    if (vis.length === 1) {
      writeLit(vis[0]!, vis[0]!.d);
      return;
    }
    const delta = spillover(vis.map((b) => ({ d: b.d, cx: b.cx, cy: b.cy })));
    for (let i = 0; i < vis.length; i++) {
      writeLit(vis[i]!, clamp(vis[i]!.d + delta[i]!, 0, 1));
    }
  }

  function writeLit(b: Body, lit: number): void {
    // the lit channel goes through the sink (#228): the platform's writes --lit + fires
    // field:lit/dim with hysteresis via FeedbackRegistry (D3); the internal default sink writes
    // --lit and fires the same hysteretic events directly (byte-identical to the legacy path).
    cfg.feedbackSink(b.el, { lit });
  }

  /**
   * How long the geometry pass may go unmeasured when nothing has been observed (#689). 30 frames is
   * half a second at 60fps — long enough to be worth 5x fewer forced layouts, short enough that an
   * un-observable move (a reflow above the body, a transform) self-corrects before a reader could
   * attribute it to the field being wrong. The gate only runs on the every-6th-frame cadence, so the
   * real choice is between measuring every 6 frames and every 30.
   */
  const GEOMETRY_SAFETY_FRAMES = 30;

  /**
   * Should the geometry pass run this tick? With no observing host this is unconditionally `true`,
   * which is byte-identical to the historical poll — that equivalence is what keeps the conformance
   * golden and every existing host untouched by this change.
   */
  function geometryDue(): boolean {
    if (!bodyObserver) return true;
    if (geometryDirty) return true;
    // A body measured through a host-supplied `rect()` — a programmatic `addBody`, a Three.js mesh,
    // a shadow-DOM body with a custom box — is neither observable nor cacheable: its provider can
    // return something new on any frame and no browser observer will ever say so. One such body
    // holds the whole geometry pass at the hot cadence. That is the correct trade: the alternative
    // is a mesh lagging its own field by up to half a second.
    for (const b of bodies) if (b.rect) return true;
    return frameN - lastGeometryFrame >= GEOMETRY_SAFETY_FRAMES;
  }

  /** Bring the observed set in line with the live bodies — called after every scan/rescan. */
  function syncBodyObservation(): void {
    if (!bodyObserver) return;
    const live = new Set<Element>();
    // only DOM-scanned bodies. A body with a custom `rect` provider is backed by a synthetic element
    // (`addBody`'s stub) or a box the DOM does not own, so handing it to a real ResizeObserver would
    // throw — and observing it would be meaningless anyway (see `geometryDue`).
    for (const b of bodies) if (b.el && !b.rect) live.add(b.el);
    for (const el of live) if (!observedEls.has(el)) bodyObserver.observe(el);
    for (const el of observedEls) if (!live.has(el)) bodyObserver.unobserve(el);
    observedEls.clear();
    for (const el of live) observedEls.add(el);
    // a body set that just changed has geometry nobody has measured yet.
    geometryDirty = true;
  }

  function writeFeedback(): void {
    for (const b of bodies) {
      if (!b.feedback) continue;
      const target = feedbackTarget(b.count, b.on);
      b.d += (target - b.d) * 0.08;
      // write to the host, or a separate write target for shadow-DOM bodies (§11).
      const writeEl = b.writeTarget ?? b.el;

      // font-variation weight is a typographic render effect (not a CSS custom property), so it is
      // applied in-engine on both paths, idempotently via lastWeight.
      if (b.fmax) {
        const w = feedbackWeight(b.fmin, b.fmax, b.d);
        if (lastWeight.get(writeEl) !== w) {
          lastWeight.set(writeEl, w);
          writeEl.style.fontVariationSettings = `"wght" ${w}` + (b.opsz ? `, "opsz" ${b.opsz}` : '');
        }
      }

      // the heatmap's local density at the body (distinct from `--d`, the body's own gathered
      // density); the accretion load is the sink fill fraction ∈ [0,1].
      const heatmapDensity = heatmap ? heatmap.norm(b.cx, b.cy) : undefined;
      const load = b.tokens.indexOf('sink') >= 0 && b.capacity > 0 ? sinkLoad(b) : undefined;

      // measured thermodynamics (workover v0.3 §"Metrics"): entropy / coherence / temperature
      // from the local sample the integrator accumulated this frame (b.thermo — the same
      // range/2 window as the density count), eased like `d` so the signals stay calm.
      const t = thermoMetrics(b.thermo);
      const m = (b.metrics ??= { entropy: 0, coherence: 1, temperature: 0 });
      m.entropy += (t.entropy - m.entropy) * 0.08;
      m.coherence += (t.coherence - m.coherence) * 0.08;
      m.temperature += (t.temperature - m.temperature) * 0.08;

      // ONE write path (#228): the CSS-var channels always go to the sink — the platform's
      // FeedbackRegistry route (D3) when configured, otherwise the internal default sink
      // (feedback-sink.ts), which performs the same direct writes the engine always made:
      // `--d`/`--field-density`, `--field-heatmap-density`, `--load`,
      // plus the measured `--entropy`/`--coherence`/`--temperature`.
      // the tab-order cue (#943): 1 on the body Tab reaches next, 0 on the body that just stopped
      // being it (so the sink can REMOVE the property), and absent for every body that is neither.
      const isNext = tabNext !== null && (b.el === tabNext || b.writeTarget === tabNext);
      const next = isNext ? 1 : b.wasNext ? 0 : undefined;
      b.wasNext = isNext;
      // the transient flare (#567). Emitted at full energy on the frame after `pulse()` — the
      // flare starts hot, it does not ease in like `d` — then decayed on wall time. `pulse === 0`
      // is the one final exact-rest write; the frame after that the body leaves the pulse path.
      let pulse: number | undefined;
      if (b.pulse !== undefined) {
        pulse = b.pulse;
        const decayed = pulseDecay(b.pulse, frameSeconds);
        b.pulse = pulse === 0 ? undefined : decayed < PULSE_FLOOR ? 0 : decayed;
      }

      const channels = {
        density: b.d,
        heatmapDensity,
        load,
        entropy: m.entropy,
        coherence: m.coherence,
        temperature: m.temperature,
        next,
        pulse,
      };
      cfg.feedbackSink(writeEl, channels);
      // per-body feedback (addBody): demux this body's channels to its own callback.
      b.onFeedback?.(channels);
    }
  }

  function drawSparks(): void {
    if (sparks.length === 0) return;
    ctx!.globalCompositeOperation = 'lighter';
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      if (!s) continue;
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.9;
      s.vy *= 0.9;
      s.life *= 0.85;
      if (s.life < 0.05) {
        sparks.splice(i, 1);
        continue;
      }
      const [r, g, b] = s.c;
      // additive halo + core (no shadowBlur) — sparks can burst in bulk on impact.
      ctx!.fillStyle = `rgba(${r},${g},${b},${0.18 * s.life})`;
      ctx!.beginPath();
      ctx!.arc(s.x, s.y, 2 + s.life * 4, 0, 6.28318);
      ctx!.fill();
      ctx!.fillStyle = `rgba(${r},${g},${b},${s.life})`;
      ctx!.beginPath();
      ctx!.arc(s.x, s.y, 0.6 + s.life * 1.5, 0, 6.28318);
      ctx!.fill();
    }
    ctx!.globalCompositeOperation = 'source-over';
  }

  // density heatmap (H1) — a 'glow' underlay. Rasterize the normalized field to a tiny
  // offscreen buffer (one texel per grid cell), then upscale it over the canvas with bilinear
  // smoothing: a smooth glow for the cost of a small image, no blocky per-cell blobs.
  let hmCanvas: HTMLCanvasElement | null = null;
  let hmCtx: CanvasRenderingContext2D | null = null;
  let hmImg: ImageData | null = null; // reused buffer — no per-frame allocation
  function drawHeatmap(): void {
    if (!heatmap) return;
    // Fade the ambient glow out as the page scrolls past the hero (≈ the first viewport). Unlike the
    // earlier velocity-based suppression (which popped in/out and read as choppy), this is a smooth,
    // MONOTONIC function of scroll POSITION — full through the top of the page, gone by ~1.15 viewports
    // — so it never flickers; and below the hero the whole layer is skipped (the #409 at-rest upscale
    // cost the heatmap is otherwise paying every frame for a glow you can't focus on mid-page).
    // DECLARED scroll-fade curve (#975): full above start·H, gone by (start+span)·H — formerly the
    // hardcoded (1.15 - scrollY/H)/0.85 (start=0.3, span=0.85 reproduce it, so it stays byte-identical).
    const hmFade = H > 0 ? clamp((cfg.heatmapFadeStart + cfg.heatmapFadeSpan - lastScrollY / H) / cfg.heatmapFadeSpan, 0, 1) : 1;
    if (hmFade <= 0.01) return;
    const cell = heatmap.cell;
    const cols = Math.max(1, Math.ceil(W / cell));
    const rows = Math.max(1, Math.ceil(H / cell));
    if (!hmCanvas) {
      if (!host.createCanvas) {
        // a drawing mode reached the heatmap buffer but the host has no canvas capability; a
        // signals-first (render:'none') field never gets here. Fail loud rather than draw nothing.
        throw new Error(
          "Fundamental: this FieldHost provides no createCanvas() — the heatmap layer needs one. Use render:'none' (signals-first) or supply a host with a createCanvas capability.",
        );
      }
      hmCanvas = host.createCanvas();
      hmCtx = hmCanvas.getContext('2d');
    }
    if (!hmCtx) return;
    if (hmCanvas.width !== cols || hmCanvas.height !== rows) {
      hmCanvas.width = cols;
      hmCanvas.height = rows;
      hmImg = null; // dims changed → rebuild the buffer
    }
    // RECOMPUTE the density texel grid on a cadence, not every frame: the heatmap is a smooth,
    // slow-moving glow (and the field it samples only shifts on the measureBodies cadence), so a
    // ~20 Hz refresh is imperceptible — and it keeps the per-frame heatmap cost to just the upscale.
    if (hmImg === null || frameN % 3 === 0) {
      if (hmImg === null) hmImg = hmCtx.createImageData(cols, rows);
      const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
      const data = hmImg.data;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = heatmap.norm(c * cell + cell / 2, r * cell + cell / 2);
          const i = (r * cols + c) * 4;
          data[i] = acc[0];
          data[i + 1] = acc[1];
          data[i + 2] = acc[2];
          data[i + 3] = Math.round(clamp(v * 0.5 * boot, 0, 1) * 255);
        }
      }
      hmCtx.putImageData(hmImg, 0, 0);
    }
    ctx!.globalCompositeOperation = 'lighter';
    ctx!.imageSmoothingEnabled = true;
    ctx!.globalAlpha = hmFade; // fade with scroll position (computed above)
    ctx!.drawImage(hmCanvas, 0, 0, W, H); // bilinear upscale → smooth glow
    ctx!.globalAlpha = 1;
    ctx!.globalCompositeOperation = 'source-over';
  }

  function render(): void {
    // substrate clear — 'trails' uses a faded clear so motion light-paints (§20.6).
    if (cfg.background === 'transparent') {
      // clear to TRANSPARENT so the underlay composites over light content without blanking it.
      if (cfg.render === 'trails') {
        // light-paint that fades to transparent (not to black): remove ~22% of existing alpha
        // each frame via destination-out, instead of laying an opaque near-black veil over it.
        ctx!.globalCompositeOperation = 'destination-out';
        ctx!.fillStyle = 'rgba(0,0,0,0.22)';
        ctx!.fillRect(0, 0, W, H);
        ctx!.globalCompositeOperation = 'source-over';
      } else {
        ctx!.clearRect(0, 0, W, H);
      }
    } else {
      if (cfg.render === 'trails') {
        ctx!.fillStyle = 'rgba(5,6,11,0.22)';
      } else {
        ctx!.fillStyle = 'rgb(5,6,11)';
      }
      ctx!.fillRect(0, 0, W, H);
    }
    drawWaves();
    // The heatmap is an ambient layer that fades out with scroll POSITION (the DECLARED `heatmapFade`
    // curve above), not with scroll SPEED. An earlier speed-based suppression made it pop/fade in/out
    // while scrolling, which read as choppy; the position fade is monotonic so it never flickers, and
    // the per-frame cost is just the cached bilinear upscale (the texel grid recomputes every 3rd
    // frame). Below the fade window the whole layer is skipped.
    if (heatmap && qualityTier < 2) drawHeatmap(); // #413: drop the heaviest ambient layer at tier 2+
    drawBound();

    // free particles — cool centre → warm edge, blended toward accent (§20.8).
    // metaballs (a molten iso-surface skin), streamlines (the bare force field) and lic (the same
    // field as texture, #671) REPLACE the matter per §20.6, so suppress the dot swarm for those;
    // dots/trails/links/voronoi keep it (their overlays read against the particles). The four
    // matter-swap modes (knockout / redshift / blackbody / depth, #667–#670) draw their own
    // particle pass below — same suppression, different material.
    const showMatter =
      cfg.render !== 'metaballs' &&
      cfg.render !== 'streamlines' &&
      cfg.render !== 'lic' &&
      cfg.render !== 'knockout' &&
      cfg.render !== 'redshift' &&
      cfg.render !== 'blackbody' &&
      cfg.render !== 'depth';
    ctx!.globalCompositeOperation = 'lighter';
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    // DECLARED heat-vignette center (#975): viewport fractions → px, formerly the hardcoded (W/2, H·0.4).
    const cx = W * cfg.heatCenterX;
    const cy = H * cfg.heatCenterY;
    const maxD = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) || 1;
    // Tag-tint: every body carrying a colour stains the swarm toward its tint by proximity — a
    // pervasive, render-time companion to the overlap-only `pigment` force, so a particle near a
    // tagged body wears its tag's hue even on a sparse field. Few coloured bodies, precomputed once
    // here; nearest-strongest wins per particle so the hues don't muddy. Reach is a touch past the
    // force range so the colour reads before matter actually arrives.
    // Rebuild the RGB cache only on the measure cadence (every 6th frame) or first frame — hexToRgb is
    // the churn (#515). Positions are NOT cached: the loop below reads each body's live cx/cy.
    if (tintCache === null || frameN % 6 === 0) {
      tintCache = [];
      for (const tb of bodies) {
        if (!tb.tint) continue;
        const reach = (tb.range || 200) * 1.4;
        tintCache.push({ b: tb, r2: reach * reach, rgb: hexToRgb(tb.tint) });
      }
    }
    const tintBodies = tintCache;
    if (showMatter) for (const p of store.particles) {
      // Captured matter is absorbed inside the sink body — held out of sight while
      // accumulating load, eliminating any clustering or circling. Released in full on supernova.
      if (p.cap) continue;
      const d = Math.min(1, Math.hypot(p.x - cx, p.y - cy) / maxD);
      const rs = d * d;
      const h = p.heat;
      particleRGBInto(_rgb, rs, h, acc, cfg.gradientCool, cfg.gradientWarm);
      let r = _rgb[0];
      let g = _rgb[1];
      let b = _rgb[2];
      if (tintBodies.length) {
        let bw = 0;
        let brgb: RGB | null = null;
        for (const tb of tintBodies) {
          const dx = p.x - tb.b.cx; // live position — scroll-compensated every frame (#508)
          const dy = p.y - tb.b.cy;
          const dd2 = dx * dx + dy * dy;
          if (dd2 >= tb.r2) continue;
          const w = 1 - Math.sqrt(dd2 / tb.r2); // linear falloff, 1 at centre → 0 at reach
          if (w > bw) {
            bw = w;
            brgb = tb.rgb;
          }
        }
        if (brgb) {
          const k = bw * 0.7; // tint strength at the body centre
          r += (brgb[0] - r) * k;
          g += (brgb[1] - g) * k;
          b += (brgb[2] - b) * k;
        }
      }
      if (p.color) {
        // carried pigment (§20.8): a stained particle reads mostly as its own tint.
        const [pr, pg, pb] = hexToRgb(p.color);
        r += (pr - r) * 0.75;
        g += (pg - g) * 0.75;
        b += (pb - b) * 0.75;
      }
      // depth recession (z-axis.md): in a depth > 0 field, matter deeper in the volume
      // draws smaller and fainter — the flat field's factor is exactly 1.
      const zk = cfg.depth > 0 ? 1 - Math.min(Math.abs(p.z ?? 0) / cfg.depth, 1) * 0.55 : 1;
      const size = (p.size * (1 - 0.4 * rs) + h * 2) * zk;
      const alpha = clamp((0.82 - 0.22 * rs + h * 0.45) * boot * zk, 0, 1);
      const cr = r | 0;
      const cg = g | 0;
      const cb = b | 0;
      // A single tight, faint bloom under the crisp core (additive, 'lighter' composite) — just
      // enough to soften the point into a star. NOT the old wide, heat-scaled halo (`size+3+6*h`):
      // near an accretion sink every particle heats to h≈1, so that halo bloomed the whole cluster
      // into big overlapping rings (the repeatedly-flagged "glow" — #434 follow-up). Heat now reads
      // only through the brighter, slightly larger core (the `+ h*2` size and `+ h*0.45` alpha above),
      // never a growing aura. Radius is fixed (size + ~1px), so points stay crisp at any heat.
      ctx!.fillStyle = `rgba(${cr},${cg},${cb},${0.12 * alpha})`;
      ctx!.beginPath();
      ctx!.arc(p.x, p.y, size + 1.2, 0, 6.28318);
      ctx!.fill();
      ctx!.fillStyle = `rgba(${cr},${cg},${cb},${alpha})`;
      ctx!.beginPath();
      ctx!.arc(p.x, p.y, size, 0, 6.28318);
      ctx!.fill();
    }
    drawSparks();
    drawThreads();
    ctx!.globalCompositeOperation = 'source-over';

    if (cfg.render === 'links') {
      ctx!.globalCompositeOperation = 'lighter';
      const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
      const R = 90;
      ctx!.lineWidth = 0.6;
      for (const p of store.particles) {
        if (p.cap) continue;
        for (const q of store.neighbors(p, R)) {
          // draw each undirected pair once
          if (q.x < p.x || (q.x === p.x && q.y < p.y)) continue;
          const a = linkAlpha(Math.hypot(q.x - p.x, q.y - p.y), R);
          if (a <= 0) continue;
          ctx!.strokeStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${a})`;
          ctx!.beginPath();
          ctx!.moveTo(p.x, p.y);
          ctx!.lineTo(q.x, q.y);
          ctx!.stroke();
        }
      }
      ctx!.globalCompositeOperation = 'source-over';
    }

    // metaballs: trace a single iso-contour of the particle density field, so the swarm
    // reads as one liquid skin rather than discrete dots (§20.6). Particles splat a smooth
    // kernel onto a coarse grid; marching squares walks the threshold cell by cell.
    if (cfg.render === 'metaballs') {
      const STEP = 16; // grid resolution (px)
      const RAD = 34; // kernel radius (px)
      const LEVEL = 0.9; // iso threshold → the blob skin
      const cols = Math.ceil(W / STEP) + 1;
      const rows = Math.ceil(H / STEP) + 1;
      if (!mball || mball.length !== cols * rows) mball = new Float32Array(cols * rows);
      else mball.fill(0);
      for (const p of store.particles) {
        if (p.cap) continue;
        splatDensity(mball, cols, rows, STEP, p.x, p.y, RAD, 1);
      }
      const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
      ctx!.globalCompositeOperation = 'lighter';
      ctx!.strokeStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${0.5 * boot})`;
      ctx!.lineWidth = 1.4;
      ctx!.lineCap = 'round';
      ctx!.beginPath();
      for (let gy = 0; gy < rows - 1; gy++) {
        for (let gx = 0; gx < cols - 1; gx++) {
          const tl = mball[gy * cols + gx]!;
          const tr = mball[gy * cols + gx + 1]!;
          const br = mball[(gy + 1) * cols + gx + 1]!;
          const bl = mball[(gy + 1) * cols + gx]!;
          const segs = marchingCell(tl, tr, br, bl, LEVEL);
          if (!segs.length) continue;
          const ox = gx * STEP;
          const oy = gy * STEP;
          for (const s of segs) {
            ctx!.moveTo(ox + s.x1 * STEP, oy + s.y1 * STEP);
            ctx!.lineTo(ox + s.x2 * STEP, oy + s.y2 * STEP);
          }
        }
      }
      ctx!.stroke();
      ctx!.globalCompositeOperation = 'source-over';
    }

    // voronoi: assign each grid node its nearest particle, then stroke the walls where
    // adjacent nodes belong to different cells — the shattered-glass look (§20.6).
    if (cfg.render === 'voronoi') {
      const STEP = 18; // grid resolution (px)
      const SEARCH = STEP * 3; // candidate radius for the nearest-site query
      const cols = Math.ceil(W / STEP) + 1;
      const rows = Math.ceil(H / STEP) + 1;
      if (!vor || vor.length !== cols * rows) vor = new Int32Array(cols * rows);
      // a stable owner id per particle (its index in the pool) so adjacent nodes compare.
      const parts = store.particles;
      const idOf = new Map<(typeof parts)[number], number>();
      for (let i = 0; i < parts.length; i++) idOf.set(parts[i]!, i);
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const nx = gx * STEP;
          const ny = gy * STEP;
          const cands = store.near(nx, ny, SEARCH);
          let owner = -1;
          if (cands.length) {
            const k = nearestSite(nx, ny, cands);
            if (k >= 0) owner = idOf.get(cands[k]!) ?? -1;
          }
          vor[gy * cols + gx] = owner;
        }
      }
      const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
      ctx!.globalCompositeOperation = 'lighter';
      ctx!.strokeStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${0.32 * boot})`;
      ctx!.lineWidth = 1;
      ctx!.beginPath();
      for (const s of voronoiWalls(vor, cols, rows)) {
        ctx!.moveTo(s.x1 * STEP, s.y1 * STEP);
        ctx!.lineTo(s.x2 * STEP, s.y2 * STEP);
      }
      ctx!.stroke();
      ctx!.globalCompositeOperation = 'source-over';
    }

    // knockout (#667): figure-ground inversion — the field is a solid accent sheet and matter
    // is NEGATIVE space: each particle erases a feathered hole through everything beneath it
    // (waves, heatmap, sparks — a true print knockout). §11-safe by construction: matter never
    // assembles into letterforms; for the "field visible only inside letters" treatment the
    // host clips this canvas to real type with a CSS mask/clip-path — the type stays type and
    // the field shows through it. One full-canvas wash (the clear's cost class) + two arcs per
    // particle (the dots-mode cost envelope); no extra surface, no mix-blend.
    if (cfg.render === 'knockout') {
      const wash = curAccent;
      ctx!.fillStyle = `rgba(${wash[0]},${wash[1]},${wash[2]},${0.22 * boot})`;
      ctx!.fillRect(0, 0, W, H);
      ctx!.globalCompositeOperation = 'destination-out';
      for (const p of store.particles) {
        if (p.cap) continue;
        const zk = cfg.depth > 0 ? 1 - Math.min(Math.abs(p.z ?? 0) / cfg.depth, 1) * 0.55 : 1;
        const hole = knockoutHoleRadius(p.size, p.heat, zk);
        // feathered punch: a soft rim then a hard core (destination-out reads only the alpha)
        ctx!.fillStyle = `rgba(0,0,0,${0.38 * boot})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, hole + 2.2, 0, 6.28318);
        ctx!.fill();
        ctx!.fillStyle = `rgba(0,0,0,${boot})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, hole, 0, 6.28318);
        ctx!.fill();
      }
      ctx!.globalCompositeOperation = 'source-over';
    }

    // redshift (#668): the dots geometry tinted by SPECTRAL SHIFT instead of the heat ramp —
    // the Doppler term reads each particle's radial velocity against an observer at the
    // viewport centre (receding reds, approaching blues, normalized by the unit system's
    // velocity cap env.c), and the gravitational term reads proximity to body wells (light
    // climbing out loses energy, so a well only reddens). The §20.6 "relativistic
    // accretion-disk" look: matter falling around a sink wears its infall.
    if (cfg.render === 'redshift') {
      ctx!.globalCompositeOperation = 'lighter';
      // DECLARED observer (#975): viewport fractions → px, formerly the hardcoded (W/2, H/2).
      const ox = W * cfg.redshiftObserverX;
      const oy = H * cfg.redshiftObserverY;
      for (const p of store.particles) {
        if (p.cap) continue;
        let well = 0;
        for (const b of bodies) {
          const reach = b.range || 200;
          const dx = p.x - b.cx;
          const dy = p.y - b.cy;
          const w = wellWeight(dx * dx + dy * dy, reach * reach);
          if (w > well) well = w;
        }
        const s = redshiftShift(dopplerShift(radialVelocity(p.x, p.y, p.vx, p.vy, ox, oy), env.c), well);
        redshiftRGBInto(_rgb, s);
        const zk = cfg.depth > 0 ? 1 - Math.min(Math.abs(p.z ?? 0) / cfg.depth, 1) * 0.55 : 1;
        const mag = s < 0 ? -s : s;
        const size = (p.size + mag * 1.6) * zk;
        const alpha = clamp((0.4 + 0.45 * mag) * boot * zk, 0, 1);
        ctx!.fillStyle = `rgba(${_rgb[0] | 0},${_rgb[1] | 0},${_rgb[2] | 0},${alpha})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, size, 0, 6.28318);
        ctx!.fill();
      }
      ctx!.globalCompositeOperation = 'source-over';
    }

    // blackbody (#669): thermal truth — each particle tinted by its ENERGY on a Planckian-ish
    // ramp (near-black ember → deep red → orange → warm white → blue-white), brightness rising
    // with temperature so cold matter barely glows and hot matter reads white (§20.6). Energy =
    // carried heat + kinetic (|v|² against a 0.3·env.c reference). Caveat canon: a reading of
    // the designed unit system, not radiometry.
    if (cfg.render === 'blackbody') {
      ctx!.globalCompositeOperation = 'lighter';
      for (const p of store.particles) {
        if (p.cap) continue;
        const t = blackbodyT(p.vx, p.vy, p.heat, env.c);
        blackbodyRGBInto(_rgb, t);
        const zk = cfg.depth > 0 ? 1 - Math.min(Math.abs(p.z ?? 0) / cfg.depth, 1) * 0.55 : 1;
        const size = (p.size + t * 2.2) * zk;
        const alpha = clamp((0.16 + 0.84 * t) * boot * zk, 0, 1);
        const cr = _rgb[0] | 0;
        const cg = _rgb[1] | 0;
        const cb = _rgb[2] | 0;
        // hot matter blooms: a soft halo under the crisp core, scaled by temperature
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${0.14 * alpha})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, size + 1.4 + t * 2, 0, 6.28318);
        ctx!.fill();
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${alpha})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, size, 0, 6.28318);
        ctx!.fill();
      }
      ctx!.globalCompositeOperation = 'source-over';
    }

    // depth (#670): the z lane made visible — true 2.5D. Particles are sorted far-to-near
    // (painter's algorithm, drawn source-over so near matter OCCLUDES far — additive 'lighter'
    // would make the order meaningless), projected toward the viewport centre by a perspective
    // scale (motion parallax emerges as z integrates), and defocused with distance: a wider
    // soft halo + a faded core, the cheap draw-time stand-in for blur (no ctx.filter, which
    // costs a composited surface per particle). In a flat field (depth: 0, z ≡ 0) every factor
    // is exactly 1 and this is the dots pass in painter's order. The index array is a persistent
    // scratch (reallocated only when the count changes) — no per-frame allocation.
    if (cfg.render === 'depth') {
      const parts = store.particles;
      const n = parts.length;
      if (!depthIdx || depthIdx.length !== n) depthIdx = new Array<number>(n);
      for (let i = 0; i < n; i++) depthIdx[i] = i;
      depthIdx.sort((a, b) => Math.abs(parts[b]!.z ?? 0) - Math.abs(parts[a]!.z ?? 0)); // far first
      const FOCAL = cfg.depthFocal; // DECLARED (#975): px focal length, formerly hardcoded 480.
      const ox = W / 2; // projection center = viewport center (perspective principal point).
      const oy = H / 2;
      for (let i = 0; i < n; i++) {
        const p = parts[depthIdx[i]!]!;
        if (p.cap) continue;
        const z = p.z ?? 0;
        const zn = cfg.depth > 0 ? Math.min(Math.abs(z) / cfg.depth, 1) : 0;
        const scale = depthScale(z, FOCAL);
        const px = depthProject(p.x, ox, scale);
        const py = depthProject(p.y, oy, scale);
        const d = Math.min(1, Math.hypot(px - cx, py - cy) / maxD);
        const rs = d * d;
        const h = p.heat;
        particleRGBInto(_rgb, rs, h, acc, cfg.gradientCool, cfg.gradientWarm);
        const size = (p.size * (1 - 0.4 * rs) + h * 2) * scale;
        const alpha = clamp((0.82 - 0.22 * rs + h * 0.45) * boot * depthAlpha(zn), 0, 1);
        const cr = _rgb[0] | 0;
        const cg = _rgb[1] | 0;
        const cb = _rgb[2] | 0;
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${0.12 * alpha})`;
        ctx!.beginPath();
        ctx!.arc(px, py, size + 1.2 + depthBlurRadius(zn), 0, 6.28318);
        ctx!.fill();
        ctx!.fillStyle = `rgba(${cr},${cg},${cb},${alpha})`;
        ctx!.beginPath();
        ctx!.arc(px, py, size, 0, 6.28318);
        ctx!.fill();
      }
    }

    // streamlines: draw the force field itself — a grid of arrows along the net push a still test
    // particle would feel (§20.6 diagnostic). 'streamlines' draws them ALONE (showMatter suppressed
    // the dots above); 'flow' draws the SAME arrows additively over the dots already painted — the
    // particles plus the flow they ride, in this one underlay canvas (no second surface, no blend).
    if (cfg.render === 'streamlines' || cfg.render === 'flow') {
      const GRID = 46;
      const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
      ctx!.lineWidth = 1;
      ctx!.lineCap = 'round';
      // RESAMPLE the field on a cadence, not every frame. The arrows trace the body-induced force
      // field, which only changes when bodies are re-measured (every 6th frame) or a flow focus is
      // live — so a per-frame regrid (≈grid×bodies force evals) was wasted work that surfaced as
      // scroll choppiness. Resample every 3rd frame (or when the cache is empty, or while a flow
      // focus is animating); DRAW from the cache every frame so the arrows never flicker or step.
      if (slSamples === null || flow || frameN % 3 === 0) {
        // Sample the field on the grid, then scale arrows RELATIVE to the strongest sample, so a
        // weak field (a magnetic/electric dipole, magnitudes ~1e-5) reads as clearly as a strong
        // one (an attractor). Absolute scaling drowned the dipole below the visibility cutoff.
        const samples: { gx: number; gy: number; ux: number; uy: number; mag: number }[] = [];
        const quiescent: { gx: number; gy: number }[] = [];
        let frameMax = 0;
        for (let gx = GRID / 2; gx < W; gx += GRID) {
          for (let gy = GRID / 2; gy < H; gy += GRID) {
            let { fx, fy } = forceAt(bodies, reg.forces, env, gx, gy);
            // a live flow focus bends the rendered field lines toward the target (field.flowTo).
            if (flow) {
              const b = flowBiasInto(_flowB, gx, gy, flow, 0.04);
              fx += b.x;
              fy += b.y;
            }
            const mag = Math.hypot(fx, fy);
            // Skip only true dead zones / NaN (a tiny epsilon, not an absolute magnitude floor) —
            // a weak dipole's outer field is still a real pattern and must survive to be scaled.
            if (!(mag > 1e-9)) {
              quiescent.push({ gx, gy }); // quiescent → a faint dot, drawn from cache below
              continue;
            }
            samples.push({ gx, gy, ux: fx / mag, uy: fy / mag, mag });
            if (mag > frameMax) frameMax = mag;
          }
        }
        // Ease the normalization reference: rise quickly when the field strengthens, decay slowly
        // when it weakens — prevents a single strong frame from spiking the scale, and a single
        // quiet frame from collapsing it. Seed on first frame (slMaxSmoothed === 0).
        if (slMaxSmoothed === 0) slMaxSmoothed = frameMax;
        else slMaxSmoothed = frameMax > slMaxSmoothed
          ? slMaxSmoothed * 0.7 + frameMax * 0.3   // track rises promptly
          : slMaxSmoothed * 0.9 + frameMax * 0.1;  // decay slowly so quiet frames don't flash
        slSamples = samples;
        slQuiescent = quiescent;
      }
      // DRAW from the cache every frame (the canvas is cleared each frame, so quiescent dots and
      // arrows must both be re-laid even on the frames we don't resample).
      if (slQuiescent.length) {
        ctx!.fillStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},0.05)`;
        for (const q of slQuiescent) ctx!.fillRect(q.gx - 0.5, q.gy - 0.5, 1, 1);
      }
      if (slMaxSmoothed > 0 && slSamples) {
        for (const s of slSamples) {
          const rel = Math.sqrt(s.mag / slMaxSmoothed); // sqrt compresses the range so weak vectors still read
          const len = GRID * 0.46 * (0.28 + 0.72 * rel);
          const ex = s.gx + s.ux * len;
          const ey = s.gy + s.uy * len;
          ctx!.strokeStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${clamp(0.1 + rel * 0.5, 0, 0.72)})`;
          ctx!.beginPath();
          ctx!.moveTo(s.gx, s.gy);
          ctx!.lineTo(ex, ey);
          const ah = 3.4;
          ctx!.moveTo(ex, ey);
          ctx!.lineTo(ex - s.ux * ah - s.uy * ah * 0.6, ey - s.uy * ah + s.ux * ah * 0.6);
          ctx!.moveTo(ex, ey);
          ctx!.lineTo(ex - s.ux * ah + s.uy * ah * 0.6, ey - s.uy * ah - s.ux * ah * 0.6);
          ctx!.stroke();
        }
      }
    }

    // ── LIC: the field as texture (#671) ────────────────────────────────────────────────────────
    // Where `streamlines` draws one arrow per lattice cell, this traces a few hundred short
    // streamlines and strokes each at a brightness drawn from a noise field. You stop reading
    // individual vectors and start seeing the flow — iron filings rather than a list of gradients.
    if (cfg.render === 'lic') {
      const acc = curAccent;
      const key = `${W}x${H}`;
      if (licSeedCache === null || licSeedsFor !== key) {
        licSeedCache = licSeeds(W, H);
        licSeedsFor = key;
        licHairs = null; // the lattice moved; every traced hair is stale
      }
      // RETRACE on the BODY cadence, not every frame, and not the streamlines' every-3rd. A hair is
      // ~14 force evaluations against every body, so a full retrace is an order of magnitude dearer
      // than the arrow lattice — and it buys nothing more often, because the field it traces only
      // moves when the bodies are re-measured (every 6th frame) or a flow focus is live.
      if (licHairs === null || flow || frameN % 6 === 0) {
        const hairs: { pts: number[]; n: number }[] = [];
        for (const seed of licSeedCache) {
          const pts: number[] = [seed.x, seed.y];
          let x = seed.x;
          let y = seed.y;
          for (let i = 1; i < LIC_STEPS; i++) {
            let { fx, fy } = forceAt(bodies, reg.forces, env, x, y);
            if (flow) {
              const b = flowBiasInto(_flowB, x, y, flow, 0.04);
              fx += b.x;
              fy += b.y;
            }
            const next = licStep(x, y, fx, fy, LIC_STEP_PX);
            if (!next.moved) break; // a dead zone ends the hair rather than drawing a straight lie
            x = next.x;
            y = next.y;
            pts.push(x, y);
          }
          if (pts.length >= 4) hairs.push({ pts, n: seed.n });
        }
        licHairs = hairs;
      }
      // DRAW from the cache every frame — the canvas is cleared each frame, and the texture must not
      // flicker on the five frames in six that do not retrace.
      ctx!.lineCap = 'round';
      ctx!.lineWidth = 1.15;
      for (const hair of licHairs) {
        const steps = hair.pts.length / 2;
        // stroke segment by segment: the alpha taper along the hair is what makes it dissolve into
        // the field instead of ending in a hard dash, and one stroke per hair cannot express it.
        for (let i = 1; i < steps; i++) {
          const a = licAlpha(hair.n, i, steps) * 0.55;
          if (a <= 0.004) continue;
          ctx!.strokeStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${a.toFixed(3)})`;
          ctx!.beginPath();
          ctx!.moveTo(hair.pts[(i - 1) * 2]!, hair.pts[(i - 1) * 2 + 1]!);
          ctx!.lineTo(hair.pts[i * 2]!, hair.pts[i * 2 + 1]!);
          ctx!.stroke();
        }
      }
    }
  }

  // Field Surfaces — the overlay readings. `setOverlay` accepts one reading or an additive stack;
  // the stack is drawn in order onto the one front surface (cleared once per frame), so several
  // quantities — flow, deformation, heat, energy, traced paths, per-body measurements — compose over
  // any underlay matter mode. Every reading is a line/text diagnostic by design: the overlay sits in
  // front of page content and must reveal, never occlude (visualization-methods taxonomy, Surfaces &
  // Placement). All are tinted with the travelling accent, so setAccent recolors the overlay too.

  /** Normalize an OverlayInput to the drawable stack — `'off'` anywhere or an empty list = nothing. */
  function overlayStack(input: OverlayInput | undefined): OverlayMode[] {
    const list = input === undefined ? [] : Array.isArray(input) ? input : [input];
    return list.filter((m): m is Exclude<OverlayMode, 'off'> => m !== 'off');
  }

  // arrows along the sampled felt force field — `streamlines` (sqrt-compressed) and `force-vectors`
  // (absolute magnitude). `field-lines` no longer routes here: it traces the real field-structure
  // curves (drawOverlayFieldLines). The `structure` arm is retained for the backend contract but is
  // unused by the current dispatch (both arrow modes read the felt field).
  function drawOverlayArrows(out: RenderBackend, structure: boolean, absolute: boolean): void {
    const GRID = 44;
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    // RESAMPLE the field on a cadence, not every frame (mirrors the underlay slSamples cache, #406).
    // The overlay grid is the same body-induced force field — it only shifts on the measure cadence
    // (every 6th frame) or while a flow focus animates — so a per-frame regrid (≈grid×bodies force
    // evals) was the same wasted work the underlay shed, surfacing as scroll jank when a Field-
    // Surfaces reading is live. Resample every 3rd frame (or empty cache / live flow); the EMA scale
    // updates with it. DRAW from the cache every frame below, so the arrows never flicker or step.
    if (olSamples === null || flow || frameN % 3 === 0) {
      const samples: { gx: number; gy: number; ux: number; uy: number; mag: number }[] = [];
      let frameMax = 0;
      for (let gx = GRID / 2; gx < W; gx += GRID) {
        for (let gy = GRID / 2; gy < H; gy += GRID) {
          let { fx, fy } = forceAt(bodies, reg.forces, env, gx, gy);
          if (flow) {
            const b = flowBiasInto(_flowB, gx, gy, flow, 0.04);
            fx += b.x;
            fy += b.y;
          }
          const mag = Math.hypot(fx, fy);
          if (!(mag > 1e-9)) continue; // skip dead zones / NaN
          samples.push({ gx, gy, ux: fx / mag, uy: fy / mag, mag });
          if (mag > frameMax) frameMax = mag;
        }
      }
      // Same EMA approach as the underlay streamlines (see slMaxSmoothed) — independent state so
      // the overlay scale never couples to the underlay's field strength. Updated with the resample.
      if (olMaxSmoothed === 0) olMaxSmoothed = frameMax;
      else olMaxSmoothed = frameMax > olMaxSmoothed
        ? olMaxSmoothed * 0.7 + frameMax * 0.3   // track rises promptly
        : olMaxSmoothed * 0.9 + frameMax * 0.1;  // decay slowly so quiet frames don't flash
      olSamples = samples;
    }
    if (olMaxSmoothed <= 0) return;
    // one backend call per arrow: shaft + two head strokes packed as three segments. Alpha varies
    // per arrow (it encodes magnitude), so arrows can't share one batch without quantizing — the
    // call count matches the previous per-arrow beginPath/stroke exactly. `acc` is read every frame
    // (outside the resample) so a live setAccent recolors the cached arrows immediately.
    const stroke: Stroke = { r: acc[0]!, g: acc[1]!, b: acc[2]!, alpha: 0, width: 1.2 };
    const seg = new Float64Array(12);
    for (const s of olSamples!) {
      const rel = absolute ? clamp(s.mag / olMaxSmoothed, 0, 1) : Math.sqrt(s.mag / olMaxSmoothed);
      const len = GRID * 0.5 * (0.25 + 0.75 * rel);
      const ex = s.gx + s.ux * len;
      const ey = s.gy + s.uy * len;
      const ah = 3.6;
      seg[0] = s.gx; seg[1] = s.gy; seg[2] = ex; seg[3] = ey;
      seg[4] = ex; seg[5] = ey; seg[6] = ex - s.ux * ah - s.uy * ah * 0.6; seg[7] = ey - s.uy * ah + s.ux * ah * 0.6;
      seg[8] = ex; seg[9] = ey; seg[10] = ex - s.ux * ah + s.uy * ah * 0.6; seg[11] = ey - s.uy * ah - s.ux * ah * 0.6;
      stroke.alpha = clamp(0.12 + rel * 0.55, 0, 0.8);
      out.segments(seg, stroke);
    }
  }

  // `field-lines` — the field STRUCTURE traced as real curves. Each field-bearing body is seeded
  // by its own geometry (a dipole's perpendicular bisector for a magnet, a core ring for a
  // monopole charge/gravity well; fieldline-seeds.ts), then `traceFieldLines` follows the NET
  // field through every seed — so the bar-magnet loops, the radial spokes, and the linkage
  // between two bodies all emerge from the math, never drawn by hand. Bodies that radiate nothing
  // (attract/sink/…) get no seeds, so the diagram stays the real structure, not a starburst.
  function drawOverlayFieldLines(out: RenderBackend): void {
    const seeds = fieldLineSeeds(bodies);
    if (!seeds.length) return;
    const lines = traceFieldLines((x, y) => netField(bodies, reg.forces, x, y), seeds, {
      step: 6,
      maxSteps: 200,
      bounds: { w: W, h: H },
      loopDist: 8,
    });
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    // one polyline per traced curve through the backend seam (#373) — same shared stroke style.
    const stroke: Stroke = { r: acc[0]!, g: acc[1]!, b: acc[2]!, alpha: 0.42, width: 1.1 };
    for (const line of lines) {
      if (line.length < 2) continue;
      const pts = new Float32Array(line.length * 2);
      for (let i = 0; i < line.length; i++) {
        pts[i * 2] = line[i]!.x;
        pts[i * 2 + 1] = line[i]!.y;
      }
      out.polyline(pts, stroke);
    }
  }

  // `grid` — a reference lattice whose vertices are displaced along the felt field; the page's
  // space itself made visible, bending where the field is strong. Reads deformation.
  function drawOverlayGrid(out: RenderBackend): void {
    const STEP = 48; // roomy cells so each mass can dimple the lattice into a deep, legible bowl; the
    // CLAMP below keeps even a deep bowl foldless (denser than the field-line default still reads fine).
    const MAXD = 22 * cfg.gridWarp; // px displacement the field asks for at the strongest sample; the
    // CLAMP below is what actually keeps it legible, so gridWarp drives how fast that ceiling is reached.
    const CLAMP = STEP * 0.46; // a vertex can move at most ~half a cell, so adjacent lines bend hard but
    // can NEVER cross — the displaced grid always reads as deep curved space, never a tangle.
    const cols = Math.floor(W / STEP) + 2;
    const rows = Math.floor(H / STEP) + 2;
    const dx = new Float32Array(cols * rows);
    const dy = new Float32Array(cols * rows);
    let maxMag = 0;
    const mags = new Float32Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const { fx, fy } = forceAt(bodies, reg.forces, env, gx * STEP, gy * STEP);
        const mag = Math.hypot(fx, fy);
        const i = gy * cols + gx;
        if (mag > 1e-9) {
          dx[i] = fx / mag;
          dy[i] = fy / mag;
          mags[i] = mag;
          if (mag > maxMag) maxMag = mag;
        }
      }
    }
    // Heatmap-coloured lattice: each segment is tinted by how hard the field warps it there — cool
    // accent where space is flat, through warm orange, to white-hot at the strongest deflection (the
    // mass wells). Opacity rises with the deflection too, so flat space is a faint base lattice and the
    // warped regions blaze — the spacetime-curvature image made literal. Consecutive same-band segments
    // are merged into one polyline, so the colouring costs a handful of extra strokes, not one per cell.
    // neon ramp: accent blue (flat space) → electric violet → neon magenta → hot neon pink (the wells).
    // curAccent (#530) is the cached accent RGB — the cool stop the warped regions heat away from.
    const HEAT: RGB[] = [curAccent, [120, 110, 255], [240, 70, 255], [255, 50, 130]];
    const BANDS = 8;
    const relAt = (i: number): number => (maxMag > 0 ? Math.sqrt(mags[i]! / maxMag) : 0);
    const bandAt = (i: number): number => Math.round(relAt(i) * BANDS);
    const strokeFor = (b: number): Stroke => {
      const rel = b / BANDS;
      const c = sampleStops(HEAT, rel);
      // cool flat space sits at ~30% of the configured intensity; the hottest cells reach it in full.
      return { r: c[0]!, g: c[1]!, b: c[2]!, alpha: Math.min(1, cfg.gridIntensity * (0.3 + 0.85 * rel)), width: rel > 0.55 ? 1.4 : 1 };
    };
    // Build the raw displacement vector per vertex (direction × normalized strength × throw), then box-
    // blur it once so neighbouring vertices move together — a rubber sheet dimpling, not per-vertex
    // jitter. Blurring the displacement (not the field) is what turns the knot at each mass into a smooth
    // bowl: the inward pull is averaged with its calmer neighbours, so nothing collapses to a point.
    const wx = new Float32Array(cols * rows);
    const wy = new Float32Array(cols * rows);
    for (let i = 0; i < cols * rows; i++) {
      const rel = relAt(i);
      wx[i] = dx[i]! * rel * MAXD;
      wy[i] = dy[i]! * rel * MAXD;
    }
    const bx = new Float32Array(cols * rows);
    const by = new Float32Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        let sx = 0, sy = 0, n = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const x = gx + ox, y = gy + oy;
            if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
            const j = y * cols + x;
            sx += wx[j]!; sy += wy[j]!; n++;
          }
        }
        const i = gy * cols + gx;
        bx[i] = sx / n; by[i] = sy / n;
      }
    }
    const FADE = STEP * 1.5; // taper the warp to zero within ~1.5 cells of each viewport edge, so the
    // lattice always frames the screen instead of pulling away from the edges under a strong inward warp.
    const px = (gx: number, gy: number): [number, number] => {
      const i = gy * cols + gx;
      let ux = bx[i]!, uy = by[i]!;
      const m = Math.hypot(ux, uy);
      if (m > CLAMP) { ux = (ux / m) * CLAMP; uy = (uy / m) * CLAMP; } // half-cell ceiling: never fold.
      const px0 = gx * STEP, py0 = gy * STEP;
      const e = Math.min(px0, W - px0, py0, H - py0); // distance to the nearest viewport edge
      const k = e <= 0 ? 0 : e < FADE ? e / FADE : 1; // pin the boundary (k=0), ease to full warp inward
      return [px0 + ux * k, py0 + uy * k];
    };
    // Smooth the warped lines into curves: Catmull-Rom through the displaced vertices (the curve passes
    // through every original point, so the warp magnitude is preserved) — the lattice reads as bent
    // space, not faceted segments. Single-segment runs (n < 3) are already straight, returned as-is.
    const SUB = 4;
    const smooth = (p: number[]): number[] => {
      const n = p.length >> 1;
      if (n < 3) return p;
      const o: number[] = [p[0]!, p[1]!];
      for (let i = 0; i < n - 1; i++) {
        const a = (i > 0 ? i - 1 : 0) << 1;
        const b = i << 1;
        const c = (i + 1) << 1;
        const e = (i + 2 < n ? i + 2 : n - 1) << 1;
        const x0 = p[a]!, y0 = p[a + 1]!, x1 = p[b]!, y1 = p[b + 1]!, x2 = p[c]!, y2 = p[c + 1]!, x3 = p[e]!, y3 = p[e + 1]!;
        for (let s = 1; s <= SUB; s++) {
          const t = s / SUB, t2 = t * t, t3 = t2 * t;
          o.push(
            0.5 * (2 * x1 + (-x0 + x2) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (-x0 + 3 * x1 - 3 * x2 + x3) * t3),
            0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3),
          );
        }
      }
      return o;
    };
    // a segment is as hot as its hottest endpoint, so a line passing a well lights up across the well.
    const hSeg = (gy: number, gx: number): number => Math.max(bandAt(gy * cols + gx), bandAt(gy * cols + gx + 1));
    const vSeg = (gx: number, gy: number): number => Math.max(bandAt(gy * cols + gx), bandAt((gy + 1) * cols + gx));
    for (let gy = 0; gy < rows; gy++) {
      let band = hSeg(gy, 0);
      let pts: number[] = [...px(0, gy), ...px(1, gy)];
      for (let gx = 1; gx < cols - 1; gx++) {
        const sb = hSeg(gy, gx);
        if (sb === band) pts.push(...px(gx + 1, gy));
        else {
          out.polyline(smooth(pts), strokeFor(band));
          pts = [...px(gx, gy), ...px(gx + 1, gy)];
          band = sb;
        }
      }
      out.polyline(smooth(pts), strokeFor(band));
    }
    for (let gx = 0; gx < cols; gx++) {
      let band = vSeg(gx, 0);
      let pts: number[] = [...px(gx, 0), ...px(gx, 1)];
      for (let gy = 1; gy < rows - 1; gy++) {
        const sb = vSeg(gx, gy);
        if (sb === band) pts.push(...px(gx, gy + 1));
        else {
          out.polyline(smooth(pts), strokeFor(band));
          pts = [...px(gx, gy), ...px(gx, gy + 1)];
          band = sb;
        }
      }
      out.polyline(smooth(pts), strokeFor(band));
    }
  }

  // shared scalar-contour pass for `temperature` and `energy` — splat a per-particle scalar onto a
  // coarse grid, then trace marching-squares iso-lines at fractions of the frame's max. Contours,
  // not washes: the overlay must never paint area over content.
  let oscalar: Float32Array | null = null;
  function drawOverlayContours(out: RenderBackend, weigh: (p: Particle) => number, alphaBase: number): void {
    const STEP = 24;
    const RAD = 42;
    const cols = Math.ceil(W / STEP) + 1;
    const rows = Math.ceil(H / STEP) + 1;
    if (!oscalar || oscalar.length !== cols * rows) oscalar = new Float32Array(cols * rows);
    else oscalar.fill(0);
    let any = false;
    for (const p of store.particles) {
      if (p.cap) continue;
      const w = weigh(p);
      if (w <= 0) continue;
      any = true;
      splatDensity(oscalar, cols, rows, STEP, p.x, p.y, RAD, w);
    }
    if (!any) return;
    let max = 0;
    for (let i = 0; i < oscalar.length; i++) if (oscalar[i]! > max) max = oscalar[i]!;
    if (max <= 0) return;
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    const LEVELS = [0.25, 0.5, 0.78]; // nested iso-rings: faint outer shell → bright core
    const packed: number[] = [];
    for (let li = 0; li < LEVELS.length; li++) {
      const level = LEVELS[li]! * max;
      packed.length = 0;
      for (let gy = 0; gy < rows - 1; gy++) {
        for (let gx = 0; gx < cols - 1; gx++) {
          const tl = oscalar[gy * cols + gx]!;
          const tr = oscalar[gy * cols + gx + 1]!;
          const br = oscalar[(gy + 1) * cols + gx + 1]!;
          const bl = oscalar[(gy + 1) * cols + gx]!;
          const segs = marchingCell(tl, tr, br, bl, level);
          if (!segs.length) continue;
          const ox = gx * STEP;
          const oy = gy * STEP;
          for (const sg of segs) packed.push(ox + sg.x1 * STEP, oy + sg.y1 * STEP, ox + sg.x2 * STEP, oy + sg.y2 * STEP);
        }
      }
      if (packed.length)
        out.segments(packed, {
          r: acc[0]!,
          g: acc[1]!,
          b: acc[2]!,
          alpha: alphaBase * (0.45 + 0.55 * (li / (LEVELS.length - 1))),
          width: 1 + li * 0.3,
        });
    }
  }

  // `path` — true streamlines: from a coarse lattice of seeds, integrate the felt field direction
  // step by step and draw each traced curve, fading toward the tail. Where `streamlines` shows the
  // instantaneous push per cell, `path` shows where that push CARRIES a probe over distance.
  function drawOverlayPaths(out: RenderBackend): void {
    const SEED = 104; // seed lattice spacing (px)
    const STEPPX = 9; // integration step (px)
    const STEPS = 24; // max steps per path
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    const stroke: Stroke = { r: acc[0]!, g: acc[1]!, b: acc[2]!, alpha: 0, width: 1.1 };
    const seg = new Float64Array(4);
    for (let sx = SEED / 2; sx < W; sx += SEED) {
      for (let sy = SEED / 2; sy < H; sy += SEED) {
        let x = sx;
        let y = sy;
        for (let i = 0; i < STEPS; i++) {
          let { fx, fy } = forceAt(bodies, reg.forces, env, x, y);
          if (flow) {
            const b = flowBiasInto(_flowB, x, y, flow, 0.04);
            fx += b.x;
            fy += b.y;
          }
          const mag = Math.hypot(fx, fy);
          if (!(mag > 1e-9)) break; // dead zone — the path ends
          const nx = x + (fx / mag) * STEPPX;
          const ny = y + (fy / mag) * STEPPX;
          if (nx < 0 || ny < 0 || nx > W || ny > H) break;
          // per-step segment: the alpha fades toward the tail, so each step is its own stroke
          seg[0] = x; seg[1] = y; seg[2] = nx; seg[3] = ny;
          stroke.alpha = 0.34 * (1 - i / STEPS);
          out.segments(seg, stroke);
          x = nx;
          y = ny;
        }
      }
    }
  }

  // `data` — the measurement made legible: each measuring body's eased local density d ∈ [0,1]
  // (§8, the same number the platform mirrors to `--d`) printed beside the body. Feedback bodies
  // lead (they asked to be measured); non-feedback bodies are skipped — no reading, no chip.
  function drawOverlayData(out: RenderBackend): void {
    const acc = curAccent; // #530: the cached live accent RGB (was hexToRgb(cfg.accent) — a per-frame parse)
    for (const b of bodies) {
      if (!b.vis || !b.feedback) continue;
      const label = `d ${b.d.toFixed(2)}`;
      const tx = b.cx + b.hw + 8;
      const ty = b.cy;
      out.rect(tx - 3, ty - 7, out.measureText(label) + 6, 14, acc[0]!, acc[1]!, acc[2]!, clamp(0.3 + b.d * 0.55, 0, 0.85));
      out.text(label, tx, ty + 0.5, 5, 6, 11, 0.92);
    }
  }

  function renderOverlay(out: RenderBackend, stack: readonly OverlayMode[]): void {
    // a custom overlay is arbitrary user code (it may animate on its own clock), so a stack that
    // contains one always draws directly.
    if (overlayOwned && !stack.some((m) => customOverlays.has(m))) {
      const rec = overlayRec;
      rec.reset(out);
      drawOverlayStack(rec, stack);
      if (overlaySurfaceIntact() && rec.equals(overlayPrev)) return; // the surface already shows this frame
      out.clear();
      rec.replay(out);
      overlayRec = overlayPrev;
      overlayPrev = rec;
      overlayPrevValid = true;
      overlayDrawnW = overlayCanvas?.width ?? -1;
      overlayDrawnH = overlayCanvas?.height ?? -1;
      return;
    }
    overlayPrevValid = false;
    out.clear();
    drawOverlayStack(out, stack);
  }

  function drawOverlayStack(out: RenderBackend, stack: readonly OverlayMode[]): void {
    if (!stack.length || W === 0 || H === 0) return;
    for (const mode of stack) {
      if (mode === 'streamlines') drawOverlayArrows(out, false, false);
      else if (mode === 'force-vectors') drawOverlayArrows(out, false, true);
      else if (mode === 'field-lines') drawOverlayFieldLines(out);
      else if (mode === 'grid') drawOverlayGrid(out);
      else if (mode === 'temperature') drawOverlayContours(out, (p) => p.heat, 0.5);
      else if (mode === 'energy') drawOverlayContours(out, (p) => 0.5 * p.m * (p.vx * p.vx + p.vy * p.vy), 0.42);
      else if (mode === 'path') drawOverlayPaths(out);
      else if (mode === 'data') drawOverlayData(out);
      // custom overlays registered via registerOverlay()
      const customFn = customOverlays.get(mode);
      if (customFn) customFn(out, env, W, H);
    }
  }

  function frame(now: number): void {
    if (destroyed) return; // a host whose cancelRaf can't reach an already-queued callback
    frameN++;
    if (simT0 === undefined) simT0 = now;
    env.t = (now - simT0) / 1000;
    env.frameN = frameN;
    // Frame-rate-independent timestep (#434): dt is the real frame interval normalized to a
    // 60fps baseline (≈1 at 60fps, ≈0.5 at 120fps, ≈2 at 30fps), clamped so a long stall
    // (tab switch, GC pause) can't teleport matter. Previously dt was a flat 1 regardless of
    // FPS, so when the perf work lifted the homepage to 60–120fps the same per-frame physics
    // ran 2–4× faster on screen. Position alone is dt-scaled (forces/friction are per-frame by
    // design, §applyForce) — that's enough to make displacement-per-second FPS-independent.
    // Still 0 under reduce-motion: the integrator and the `if (env.dt)` gates read it as the
    // "is the field animating" flag, so it must stay falsy when still and >0 when moving.
    const dtRaw = Number.isFinite(lastNow) ? (now - lastNow) / 16.6667 : 1;
    frameSeconds = Number.isFinite(lastNow) ? Math.min((now - lastNow) / 1000, 1) : 1 / 60;
    lastNow = now;
    // Effective motion budget (0..1) folds reduced-motion + policy (+ perf pressure). At 0 the field is
    // frozen exactly as reduced-motion (`dt = 0` — the "is animating" flag stays falsy); a partial
    // budget scales displacement-per-second proportionally, so a `maxMotionBudget: 0.5` field drifts at
    // half speed. Reduced-motion always forces this to 0 (see `effectiveMotion`).
    const motion = effectiveMotion();
    env.dt = motion <= 0 ? 0 : clamp(dtRaw, 0.2, 2) * motion;
    if (motion > 0) animT = env.t;
    // sparks already in flight when motion is switched off would keep travelling in the draw pass
    if (motion <= 0 && sparks.length) sparks.length = 0;
    if (boot < 1) boot = Math.min(1, boot + 0.012);
    easeFormation(env.form, formTarget, 0.03); // glide between formations (§7)

    // a contained field re-reads its origin each frame (the container's viewport position shifts as the
    // page scrolls); cheap — one getBoundingClientRect for the container, only when contained.
    if (contained) {
      const vp = host.viewport();
      originX = vp.originX ?? 0;
      originY = vp.originY ?? 0;
    }
    const scrollY = host.scrollY?.() ?? 0;
    const dScroll = scrollY - lastScrollY;
    // eased page-scroll speed for the `scrolling` data-when gate (§5).
    env.scrollV = (env.scrollV ?? 0) * 0.7 + Math.abs(dScroll) * 0.3;
    lastScrollY = scrollY;
    // Scroll-compensate the cached body centres between the every-6th-frame re-measures. The page
    // scrolls continuously under the fixed field, so each body's viewport position shifts every frame
    // even though getBoundingClientRect only runs on the measure cadence — without this the attractors
    // snap in 6-frame steps during scroll and the swarm reads as "pausing". Cheap and drift-free: the
    // elements don't move in the document between measures, so the only delta is scroll, and
    // measureBodies refreshes from the real rects on its own cadence. cy carries the shaped box too
    // (it is centred on cy ± hh). Window fields only: a contained field's local positions are
    // scroll-invariant (container + contents move together), so this shift would corrupt them (#540).
    if (dScroll !== 0 && !contained) for (const b of bodies) b.cy -= dScroll;
    for (const w of waves) {
      const target = scrollY * (0.025 + w.depth * 0.08); // wave parallax (§24)
      w.offsetY += (target - w.offsetY) * 0.04;
    }
    // A body whose element left the document is dropped on the frame that sees it, not on the next
    // measure: between measures it would keep acting from its last rect (an SPA swap left the old
    // page's bodies pulling for up to five frames). `isConnected` is a property read, no layout.
    if (bodies.some(isDetachedBody)) pruneDetachedBodies();
    if (bodies.length && frameN % 6 === 0) {
      // the two halves of a measure run on different clocks now (#689). Attributes are cheap and
      // keep the fixed cadence — `data-strength` & co. are documented as live-within-a-frame, and
      // slowing them to the geometry cadence would quietly make that a half-second. Geometry is the
      // half that forces layout, so it runs when something was observed to change (or on the safety
      // floor). With no observing host `geometryDue()` is always true and this is the old poll.
      // Detachment is checked on BOTH halves (isConnected does not force layout), so a removed
      // element is pruned on the attribute cadence rather than waiting for the geometry pass.
      let detached = refreshBodyAttrs(bodies);
      if (geometryDue()) {
        if (measureBodyGeometry(bodies, W, H, originX, originY, (host as FieldHost & MorphTargetHost).resolveMorphTarget)) detached = true;
        geometryDirty = false;
        lastGeometryFrame = frameN;
      }
      if (detached) pruneDetachedBodies();
      detectProximityEvents(bodies); // #441 enter/exit/met — on the measure cadence, lazy
      // attention-gated discharge (#365): an engagement-gated sink releases on the falling
      // edge of engagement — the same conserved supernova ritual as saturation.
      dischargeDisengaged(bodies, env.supernova);
    }
    // Dynamic bodies (substrate doc 04 §Step 5 — recoil): the engine owns a `dynamic` body's position.
    // Each frame it integrates under the net field the OTHER bodies create at its centre (the
    // reciprocity thesis — the field bends the source back) and writes the result to cx/cy, overriding
    // the DOM rect. Opt-in via authority:'dynamic'; with none present this whole pass is skipped.
    if (env.dt !== 0) moveDynamicBodies();
    // Step programmatic edges (addEdge): a relationship is "active" while its source body is salient
    // (gathering matter, d > 0.08) — it then strengthens + accumulates memory, and decays while idle.
    // env.dt is frame-normalized (≈1 at 60fps); the dynamics rates are per-second, so convert (÷60).
    if (programmaticEdges.length && env.dt) {
      const dtS = env.dt / 60;
      for (const e of programmaticEdges) updateRelationship(e.agent, e.from.d > 0.08, 0, dtS);
    }

    // spine: ease the wave-bend toward the flow focus (if set) or the engaged element (§24). A live
    // flow focus (field.flowTo) takes priority, so the streamline spine curves to the moving target.
    let engaged: Body | null = null;
    for (const b of bodies) {
      if (b.on && b.vis) {
        engaged = b;
        break;
      }
    }
    const spineTo = flow ?? engaged;
    pull.k += ((spineTo ? 1 : 0) - pull.k) * 0.07;
    if (spineTo) {
      const tx = flow ? flow.x : (engaged as Body).cx;
      const ty = flow ? flow.y : (engaged as Body).cy;
      pull.x = pull.x ? pull.x + (tx - pull.x) * 0.16 : tx;
      pull.y = pull.y ? pull.y + (ty - pull.y) * 0.16 : ty;
    }

    // accent journey (§9): scroll travels the palette; a hovered element overrides.
    // maxScroll is cached (scrollHeight forces a reflow); resample it twice a second.
    if (frameN % 30 === 0) maxScroll = (host.scrollHeight?.() ?? H) - H || 1;
    releaseStaleHover();
    const targetAcc = hoverAccent ? hexToRgb(hoverAccent) : sampleStops(JOURNEY, scrollY / maxScroll);
    curAccent = [
      curAccent[0] + (targetAcc[0] - curAccent[0]) * 0.08,
      curAccent[1] + (targetAcc[1] - curAccent[1]) * 0.08,
      curAccent[2] + (targetAcc[2] - curAccent[2]) * 0.08,
    ];
    cfg.accent = rgbToHex(curAccent);

    store.reindex();
    applyAttention();
    applyFocus(); // EXPERIMENTAL: decay + GC the focus ledger, join it to bodies (salience + focus well) before step()
    if (env.dt) induceCharges(bodies, store.particles); // polarize neutral matter near charge/magnetism bodies (§20.10)
    // flow focus (field.flowTo): nudge free matter toward the moving target before integration, so
    // it visibly streams in. The streamline render bends toward it too (see drawField).
    if (flow && env.dt) {
      for (const p of store.particles) {
        if (p.cap) continue;
        const b = flowBiasInto(_flowB, p.x, p.y, flow, 0.6);
        p.vx += b.x;
        p.vy += b.y;
      }
    }
    // Tab-order current (#943): the field leans from the focused body toward the one Tab reaches
    // next, so a keyboard user can SEE where they are about to go. Gated on `env.dt`, so a
    // reduced-motion field contributes exactly nothing here and the cue falls back to the
    // `--field-next` channel — a value, which is the static equivalent governance asks for.
    if (env.dt && tabFocused && tabNext) {
      const a = bodies.find((bd) => bd.el === tabFocused);
      const z = bodies.find((bd) => bd.el === tabNext);
      if (a && z) {
        for (const p of store.particles) {
          if (p.cap) continue;
          const c = tabCurrentInto(_tabC, p.x, p.y, a.cx, a.cy, z.cx, z.cy);
          p.vx += c.x;
          p.vy += c.y;
        }
      }
    }
    // pointer wake (field.pointer, #666): matter near a MOVING cursor inherits its motion. Beside
    // the flow focus deliberately — they compose, and the shapes match (linear falloff to the
    // radius) so a host running both gets a predictable sum rather than two fighting influences.
    // `agePointer` runs whether or not the field is animating: a cursor that stopped being reported
    // must fade its wake out even on a frozen field, or it latches matter in one direction forever.
    if (pointerState) {
      // NB: a dedicated wall clock rather than a shared per-frame one. If #1210 (which adds a
      // general `frameSeconds` to this loop for its own decay) lands first, this should use that
      // instead of keeping a second timer — they measure exactly the same quantity.
      const pSeconds = lastPointerFrame >= 0 ? Math.min((now - lastPointerFrame) / 1000, 1) : 1 / 60;
      lastPointerFrame = now;
      agePointer(pointerState, pSeconds);
      if (env.dt && (pointerState.vx !== 0 || pointerState.vy !== 0)) {
        for (const p of store.particles) {
          if (p.cap) continue;
          const w = pointerWakeInto(_pointerW, p.x, p.y, pointerState, POINTER_WAKE_GAIN);
          p.vx += w.x;
          p.vy += w.y;
        }
      }
    }
    if (cfg.waveStyle === 'circular') {
      if (cfg.waveCenter) {
        resolvedWaveCenter = typeof cfg.waveCenter === 'function' ? cfg.waveCenter() : cfg.waveCenter;
      } else {
        const star = bodies.find((b) => b.tokens.includes('star') || b.tokens.includes('vortex'));
        if (star) {
          resolvedWaveCenter = { x: star.cx, y: star.cy };
        } else {
          resolvedWaveCenter = { x: W / 2, y: H / 2 };
        }
      }
    } else {
      resolvedWaveCenter = null;
    }

    updateWarpTargets(); // refresh warp relocate targets from paired bodies (§22.3) before the step
    // `Env.potential` follows the `fieldAt?` / `accum?` precedent: an opt-in service, present only
    // while some body actually declares `relief`. A field that never declares one — INCLUDING every
    // field whose host called `addField` — carries no such property, so `applyForce` never sees it and
    // the default hot path is byte-identical. This is the "registration does not couple" guarantee the
    // shipped docs make, enforced structurally rather than by a flag. Decided from the live body list
    // each frame rather than at scan time, because `addBody` appends a programmatic body without a
    // rescan — deciding in `scan()` would leave a programmatic `relief` body permanently uncoupled.
    if (bodies.some((b) => b.tokens.includes('relief'))) env.potential = potentialAt;
    else if (env.potential) delete env.potential;
    step({ store, bodies, env, forces: reg.forces, conditions: reg.conditions, waves, waveStyle: cfg.waveStyle, waveCenter: resolvedWaveCenter, separation: cfg.separation, restingMotion: cfg.restingMotion });
    // hover-focus (field.focusAt): hold the focused particle still and light it up — the dwell
    // affordance ("it stops and does something") before a click opens its record.
    if (focusP) {
      focusP.x = focusX;
      focusP.y = focusY;
      focusP.vx = 0;
      focusP.vy = 0;
      focusP.heat = Math.min(1, focusP.heat + 0.2);
    }
    if (env.dt) {
      for (const g of grids.values()) g.step(); // advance field buffers (§20.1 [C])
      if (heatmap) heatmap.update(store.particles); // density heatmap buffer (H1)
      healWaves(store, bound, boundTarget, waves, W, H, env.t, rng);
      tearBoundByForces(bound, waves, bodies, reg.forces, W, H, env.t, (p) => void store.add(newParticle(p)));
      updateMovers();
      updateEmitters(); // element emit (§22.3): clone decorative templates, budgeted by data-max
    }
    writeFeedback();
    applyBoundProjections(); // write phase: auto-apply bound projections (read-only; never moves matter)
    applyCausality();
    updateEvents();
    updateClassToggles(); // element trigger class-toggle (§22.3, FACM #687): toggle data-class on crossings
    updateCaptureEvents();
    updateThresholdEvents(now); // reserved agent-threshold events (§22.5): debounced field:* on crossings
    flushBusEvents(); // #684: deliver the frame's coalesced discrete events — one per (source, type)
    // Draw only when there is a surface to draw to AND the canvas can be seen. Under reduced motion
    // the scene is static (dt = 0), so a quarter-rate redraw is visually identical at a quarter of
    // the cost. The two surfaces are gated SEPARATELY (§13.7 amended — Field Surfaces Q-3): the
    // underlay needs a drawing render mode and a context; the overlay needs only a resolved surface
    // and an active reading. `render: 'none'` therefore stops MATTER, not readings. A field that
    // declares no reading never resolves a surface, so `overlayBackend` is null and this costs one
    // null check — the default path is unchanged.
    if (canvasVisible && (motion > 0 || frameN % 4 === 0)) {
      if (ctx && cfg.render !== 'none') render();
      if (overlayBackend) {
        const stack = overlayStack(cfg.overlay);
        if (stack.length) renderOverlay(overlayBackend, stack);
      }
    }
    if (!destroyed) raf = host.raf(frame); // a callback above may have destroyed the field
  }

  function setFormation(name: string): void {
    const f = FORMATION_BY[name as FormationId];
    if (f) {
      // `ambient` carries the two DECLARED dials (#978); other formations keep their authored presets.
      formTarget = name === 'ambient' ? { ...ambientForm } : { ...f.preset };
      formationName = name;
    }
  }

  // conductor (§7.1): as a section crosses mid-viewport, ease to its formation
  // (declare with `data-formation="wells"`); after ~6 s of no input, drift back
  // to calm `ambient`. Inert on pages with no `[data-formation]` sections.
  let activeForm = '';
  let lastInput = t0;
  function onScroll(): void {
    // The formation sections are looked up once and kept until the next scan(), like bodies: this
    // runs on every scroll event, and a page with none (most pages) should pay nothing for it.
    // (written without a type argument: gen-parity-matrix reads this selector to list the attribute)
    formationEls ??= Array.from(host.root.querySelectorAll('[data-formation]')) as HTMLElement[];
    if (formationEls.length === 0) return;
    const mid = host.viewport().height * 0.5;
    let next = '';
    for (const node of formationEls) {
      const r = node.getBoundingClientRect();
      if (r.top <= mid && r.bottom >= mid) next = node.dataset.formation ?? '';
    }
    if (next && next !== activeForm) {
      activeForm = next;
      setFormation(next);
    }
  }
  const markInput = (): void => void (lastInput = wallNow());
  const scrollHandler = (): void => {
    markInput();
    onScroll();
  };
  // The idle check runs only while the page is visible: a hidden tab has no reader to go idle on,
  // and a timer there wakes the tab every 1.2 s for nothing. onVisibility stops and restarts it.
  let idleTimer: ReturnType<typeof setInterval> | null = null;
  const stopIdleTimer = (): void => {
    if (idleTimer !== null) clearInterval(idleTimer);
    idleTimer = null;
  };
  const startIdleTimer = (): void => {
    if (idleTimer !== null || destroyed) return;
    idleTimer = setInterval(() => {
      if (wallNow() - lastInput > 6000 && activeForm !== 'ambient') {
        activeForm = 'ambient';
        setFormation('ambient');
      }
    }, 1200);
    // Never let this ambient idle-detection timer pin the host alive on its own: Node keeps the
    // process running while an un-unref'd interval is pending (browsers ignore unref). destroy()
    // still clears it for prompt teardown — this just guarantees a field that outlives its destroy()
    // (e.g. a headless test that forgets to tear down) can't hang process exit.
    (idleTimer as { unref?: () => void }).unref?.();
  };
  if (!(host.hidden?.() ?? false)) startIdleTimer();

  const onResize = (): void => resize(true);
  resize();
  // A field created with an overlay reading ALREADY set (`overlay: 'grid'`, or `<field-root overlay=…>`
  // at mount) resolves its overlay surface now, so the lazily-provided canvas is created at boot rather
  // than only on a later setOverlay (#676). `overlay: 'off'` (the default) resolves nothing.
  if (overlayStack(cfg.overlay).length) ensureOverlaySurface();
  // pause all work while the tab is backgrounded — stop the loop and the idle timer,
  // resume cleanly when it returns (browsers throttle rAF in the background, but this
  // guarantees zero work and avoids drift on return).
  const onVisibility = (): void => {
    if (host.hidden?.() ?? false) {
      host.cancelRaf(raf);
      raf = 0;
      stopIdleTimer();
    } else {
      startIdleTimer();
      if (!raf && !destroyed) raf = host.raf(frame);
    }
  };
  // Optional subscription capabilities — a MinimalFieldHost supplies none of these; the field then
  // never re-reads on resize, never scroll-drives, never auto-pauses, and takes no DOM body events
  // (programmatic bodies via addBody still work). Each is wired only when the host offers it.
  if (host.onResize) teardowns.push(host.onResize(onResize));
  if (host.onScroll) teardowns.push(host.onScroll(scrollHandler));
  if (host.onVisibility) teardowns.push(host.onVisibility(onVisibility));
  if (host.onInput) teardowns.push(host.onInput(markInput));
  // body-geometry observation (#689). Subscribed once; the callback is a pure dirty flag, so a
  // storm of observer entries costs one boolean write and never a measure per entry.
  if (host.observeBodies) {
    bodyObserver = host.observeBodies(() => void (geometryDirty = true));
    syncBodyObservation(); // bodies scanned before this point are observed from here
  }
  // shadow-DOM body events: a body inside a shadow root announces itself with the field:* body
  // events (shadow.ts), the only event namespace; the handlers are idempotent.
  if (host.onBodyEvent) {
    teardowns.push(host.onBodyEvent(REGISTER_BODY, onRegister as (e: Event) => void));
    teardowns.push(host.onBodyEvent(UNREGISTER_BODY, onUnregister as (e: Event) => void));
    teardowns.push(host.onBodyEvent(UPDATE_BODY, onUpdateBody as (e: Event) => void));
  }
  onScroll();
  raf = host.raf(frame);

  const handle: FieldHandle = {
    projections: projectionRegistry,
    scan,
    rescan: scan,
    setAccent: (hex) => {
      cfg.accent = hex;
      curAccent = hexToRgb(hex);
    },
    setPalette: (p) => {
      // swap the travelling-accent stops (§9) and snap the accent to the first.
      const stops = resolvePalette(p);
      JOURNEY = stops.map(hexToRgb);
      const first = stops[0];
      if (first) {
        cfg.accent = first;
        curAccent = hexToRgb(first);
      }
    },
    setFormation,
    setWaveStyle: (style) => {
      cfg.waveStyle = style;
    },
    setWaveCenter: (center) => {
      cfg.waveCenter = center;
    },
    setSeparation: (strength) => {
      cfg.separation = strength >= 0 ? strength : 0;
    },
    setAttention: (on) => {
      cfg.attention = on;
      if (!on) for (const b of bodies) b.attn = 1; // release the budget → neutral
    },
    setCausality: (on) => {
      cfg.causality = on;
      if (!on)
        for (const b of bodies) {
          b.el.style.removeProperty('--lit');
          b.el.dataset.fxLit = '0';
        }
    },
    setRender: (mode) => {
      // Signals-only mode (§13.7 / #297). Switching FROM 'none' on a field created with
      // `render: 'none'` acquires the 2d context lazily and sizes the backing store NOW — the
      // first and only allocation. Switching TO 'none' at runtime just stops drawing from the
      // next frame: an already-acquired context and backing store are kept (the no-allocation
      // guarantee belongs to fields created with 'none'), and the last drawn frame stays on the
      // canvas — hide or clear it with CSS if it is on screen, exactly as with setVisible(false).
      if (mode !== 'none' && !ctx) {
        if (!canvas) {
          console.warn(`Fundamental: setRender('${mode}') needs a canvas and this field was created without one; staying in render 'none'`);
          return;
        }
        ctx = canvas.getContext('2d');
        if (!ctx) {
          // context acquisition can genuinely fail (lost GPU process, too many contexts) —
          // warn and stay signals-only rather than crash the live simulation.
          console.warn(`Fundamental: setRender('${mode}') could not acquire a 2d context; staying in render 'none'`);
          return;
        }
        // an overlay reading is already active → its surface is already up (a reading no longer waits
        // for the underlay, §13.7 amended); this stays for the case where the provider declined
        // earlier, and is idempotent when it did not (#676).
        if (overlayStack(cfg.overlay).length) ensureOverlaySurface();
        sizeSurfaces(host.viewport().dpr); // the one deferred resize the lazy path needs
      }
      cfg.render = mode;
    },
    setOverlay: (mode) => {
      cfg.overlay = mode;
      // A non-empty reading stack resolves the overlay surface on demand (#676) — the first non-off
      // setOverlay is where a lazily-provided canvas is created + bound. 'off'/empty just clears any
      // surface that already exists and never forces one into being.
      if (overlayStack(mode).length) ensureOverlaySurface();
      else {
        overlayBackend?.clear(); // empty stack → clear the front surface
        invalidateOverlayFrame();
      }
    },
    setHeatmap: (on) => {
      cfg.heatmap = on;
      if (on) {
        // Re-enabling always starts with a fresh buffer so mid-accumulation state from a prior
        // active period (or a paused field frozen mid-frame) never bleeds into the new session.
        if (!heatmap && W > 0) heatmap = new Heatmap(W, H);
      } else if (heatmap) {
        // Clear accumulated data before releasing the buffer — a paused field can hold a
        // non-zero grid that would persist visually if the buffer were recycled. Explicit clear
        // makes the exit symmetrical with the fresh-start re-enable above.
        heatmap.clear();
        heatmap = null;
        for (const b of bodies) {
          const el = b.writeTarget ?? b.el;
          el.style.removeProperty('--field-heatmap-density');
        }
      }
    },
    setDprCap: (cap) => {
      cfg.dprCap = cap > 0 ? cap : 2;
      // re-size the backing stores to the new ceiling now. `overlayBackend` is checked too: a
      // signals-only field can carry a reading, and its surface obeys the same ceiling (§13.7 amended).
      if (ctx || overlayBackend) sizeSurfaces(host.viewport().dpr);
    },
    setQualityTier: (tier) => {
      const next = Math.max(0, Math.min(3, Math.floor(tier || 0)));
      if (next === qualityTier) return;
      qualityTier = next;
      if (ctx || overlayBackend) sizeSurfaces(host.viewport().dpr); // re-apply the tier's DPR ceiling now
    },
    get policy() {
      return clonePolicy(policy); // frozen copy — callers can't mutate the live policy
    },
    setPolicy: (next) => {
      // REPLACE (not merge): the field runs exactly the policy handed in. Deep-cloned so a later
      // mutation of the caller's object can't reach in. Takes effect next frame (motion) / next call
      // (privacy). Reduced-motion still wins in `effectiveMotion`, so this can't raise motion above it.
      policy = clonePolicy(next);
    },
    forAgent: (viewOpts: AgentViewOptions): AgentFieldView => {
      const caps = new Set<AgentCapability>(viewOpts.capabilities ?? []);
      const redactions = (viewOpts.redactions ?? []).slice();
      const has = (c: AgentCapability): boolean => caps.has(c);

      // `budgets.agentRead` is a CONSERVATION LAW on the agent surface (#915): `b` is the SHARE of the
      // field's readable body population this view may consume. `b == null` or `b >= 1` is the whole
      // field; `b <= 0` closes the surface entirely (ids + shape only); `0 < b < 1` grants a partial read.
      const agentReadOpen = (): boolean => {
        const b = policy.budgets?.agentRead;
        return b == null || b > 0;
      };
      const agentReadShare = (): number => {
        const b = policy.budgets?.agentRead;
        return b == null ? 1 : b;
      };

      // Which bodies a partial read admits. The selection is DETERMINISTIC, STABLE PER BODY ID, and
      // NOT POSITIONAL — each property is load-bearing, and the obvious implementations fail one:
      //   · deterministic, because a random draw makes an agent read unreplayable, and record/replay
      //     is a contract this engine keeps everywhere else (it threads a seeded `rng` for exactly this);
      //   · stable, because a subset RESAMPLED each frame leaks the whole field to a patient reader —
      //     the union of enough independent 10% samples is 100%. A budget that can be defeated by
      //     calling `query()` in a loop is not a budget. This is the security core of the gate;
      //   · not positional, because `take the first ceil(n·b)` leaks scan order, hands every agent the
      //     same prefix, and makes the withheld tail identical for everyone.
      // FNV-1a over the body id gives a fixed [0,1) coordinate per body; admit those under the share.
      // The expected admitted count is n·b, not exactly n·b — that is inherent to a per-body stable
      // rule, and the alternative (an exact count) is necessarily positional or unstable.
      /**
       * Narrow a reading to the admitted share. Edges are filtered to SURVIVING ENDPOINTS: a
       * relationship or influence naming a withheld body is itself a disclosure of that body's id and
       * existence, so an edge survives only when every body it names does. Field-wide `metrics` are
       * aggregates over the whole field, not per-body readings, and are left to `read:metrics`.
       */
      const sampleBodies = <T extends {
        bodies: Array<{ id: string }>;
        relationships?: Array<{ from: string; to: string }>;
        influences?: Array<{ source: string; target?: string }>;
      }>(res: T, share: number): T => {
        if (!(share < 1)) return res;
        const kept = new Set<string>();
        for (const b of res.bodies) if (admitsShare(b.id, share)) kept.add(b.id);
        res.bodies = res.bodies.filter((b) => kept.has(b.id));
        if (res.relationships) res.relationships = res.relationships.filter((r) => kept.has(r.from) && kept.has(r.to));
        if (res.influences) {
          res.influences = res.influences.filter((i) => kept.has(i.source) && (i.target == null || kept.has(i.target)));
        }
        return res;
      };

      const scopeQuery = (q: FieldQuery = {}): FieldQueryResult => {
        if (!agentReadOpen()) {
          // closed budget → most-restricted reading: shape only, no metrics/relationships/influences.
          const empty = handle.query({ ...q, include: ['bodies'] });
          empty.metrics = {};
          empty.relationships = [];
          empty.influences = [];
          if (!has('read:projections')) empty.projections = [];
          return applyRedactions(empty as unknown as Record<string, unknown>, redactions) as unknown as FieldQueryResult;
        }
        // Capability scoping: intersect any requested `include` with what the caps grant, so a reading
        // can only ever narrow. Bodies (ids + shape) are always readable — identity is the base grant.
        const grantable = new Set<FieldQueryInclude>(['bodies']);
        if (has('read:metrics')) grantable.add('metrics');
        if (has('read:relationships')) grantable.add('relationships');
        if (has('read:influences')) grantable.add('influences');
        const requested = q.include ? new Set(q.include) : null;
        const include = [...grantable].filter((i) => !requested || requested.has(i));
        const res = handle.query({ ...q, include });
        // Belt-and-braces: strip any dimension the caps don't grant even if query populated it.
        if (!has('read:metrics')) res.metrics = {};
        if (!has('read:relationships')) res.relationships = [];
        if (!has('read:influences')) res.influences = [];
        if (!has('read:projections')) res.projections = [];
        // #915: the fractional budget narrows the population AFTER capability scoping — tighten-only,
        // and it composes with the caps rather than replacing them.
        sampleBodies(res, agentReadShare());
        return applyRedactions(res as unknown as Record<string, unknown>, redactions) as unknown as FieldQueryResult;
      };

      const scopeSnapshot = (snapOpts: FieldSnapshotOptions = {}): FieldSnapshot => {
        if (!agentReadOpen()) {
          const snap = handle.snapshot({ profile: 'public' });
          return applyRedactions(snap as unknown as Record<string, unknown>, redactions) as unknown as FieldSnapshot;
        }
        // read:body-data is the gate for opaque `data`: without it, force `includeData` off (tightens,
        // never widens — even if a profile or explicit flag asked for it). read:diagnostics is the gate
        // for the RAW PARTICLE POOL — the engine's own internal state, not a modelled reading of bodies /
        // relationships / metrics — so without it `includeParticles` is forced off even under `profile:
        // 'debug'`. Everything else composes with resolveSnapshotInclusion's TIGHTEST-wins rule + the
        // field's own privacy policy downstream.
        const scoped: FieldSnapshotOptions = { ...snapOpts };
        if (!has('read:body-data')) scoped.includeData = false;
        if (!has('read:relationships')) scoped.includeRelationships = false;
        if (!has('read:influences')) scoped.includeInfluences = false;
        if (!has('read:diagnostics')) scoped.includeParticles = false;
        const snap = handle.snapshot(scoped);
        if (!has('read:projections')) snap.projections = [];
        // #915: the same share applies to a capture, or `snapshot()` would hand back the whole field
        // that `query()` just withheld. The raw particle pool carries no body identity, so it has no
        // stable key to sample by; it stays gated by `read:diagnostics` alone (documented boundary).
        sampleBodies(snap, agentReadShare());
        return applyRedactions(snap as unknown as Record<string, unknown>, redactions) as unknown as FieldSnapshot;
      };

      const view: AgentFieldView = {
        get capabilities() { return Object.freeze([...caps]); },
        get redactions() { return Object.freeze([...redactions]); },
        query: scopeQuery,
      };
      // `snapshot` is present ONLY when granted — the facade's shape reflects the grant, exactly as
      // `replay`/`focusState` do. read:snapshots gates the CAPTURE SURFACE, not a lane within a reading:
      // the per-lane caps (body-data / relationships / influences / projections / diagnostics) narrow what
      // a capture contains, this one decides whether a capture may be taken at all. Withholding it closes
      // the call rather than returning an empty shell — an empty capture is indistinguishable from an
      // empty field, and a silent-but-permissive-looking reading is the failure this gate exists to stop.
      // `query()` stays available under the base grant, so a denied agent is never blinded, only barred
      // from the portable, serializable, replayable artifact.
      if (has('read:snapshots')) {
        view.snapshot = scopeSnapshot;
      }
      // `replay` is present ONLY when granted — the facade's shape reflects the capability.
      if (has('read:replay')) {
        view.replay = (a, b, replayOpts) => handle.replay(a, b, replayOpts);
      }
      // `focusState` is present ONLY when `read:focus` is granted — the ranked tip + the per-source
      // provenance split (WHO is focused, the sensitive dimension). The aggregate per-body `salience`
      // still rides query()/snapshot() metrics under the always-on base grant (that's the feature — an
      // agent should see WHERE attention is). The view stays read-only: no focus() mutator (host-relay).
      if (has('read:focus')) {
        view.focusState = (focusOpts) => {
          const s = handle.focusState(focusOpts);
          return agentReadOpen() ? s : { frame: s.frame, time: s.time, entries: [] };
        };
      }
      return Object.freeze(view);
    },
    threads: setThreads,
    burst: (x, y, hex) => {
      // discrete one-shot: shove + heat nearby matter, optionally tint it (§11).
      const R = BURST_RADIUS;
      for (const q of store.particles) {
        // the blast point sits on the page plane (z = 0): matter off-plane is shoved
        // deeper as well as outward — the 3D leg is 0 in a flat field (z-axis.md).
        const imp = burstImpulse(q.x - x, q.y - y, R, 6, q.z ?? 0);
        if (imp.heat === 0) continue;
        q.vx += imp.vx;
        q.vy += imp.vy;
        if (imp.vz) q.vz = (q.vz ?? 0) + imp.vz;
        q.heat = Math.max(q.heat, imp.heat);
        if (hex) q.color = hex; // carried pigment (§20.8)
      }
      // detach nearby bound matter so the shock is actually felt (§2.4, like supernova)
      tearBoundNear(bound, waves, x, y, R, W, H, animT, (p) => void store.add(newParticle(p)));
      spawnSpark(x, y, 2, hex); // a visible pop at the blast point (§23)
    },
    pulse: (target, energy = 1) => {
      // A transient flare on ONE body (#567). All this does is deposit energy; the frame loop
      // decays it and the feedback sink publishes it as `--field-pulse`. Nothing here touches
      // matter, which is the whole distinction from `burst` directly above.
      const body = handleToBody.get(target as BodyHandle) ?? bodies.find((b) => b.el === target || b.writeTarget === target);
      if (!body) return; // an element that is not a body of this field — the same silent no-op
      // the rest of the handle gives an unknown target.
      body.pulse = pulseAdd(body.pulse ?? 0, energy);
    },
    flowTo: (x: number, y: number, opts?: FlowOptions) => {
      // place/move the flow focus; the frame loop eases the spine + pulls matter toward it, and the
      // streamline render bends to it. Called repeatedly (e.g. on pointermove) for dynamic targeting.
      flow = makeFlowFocus(x, y, opts);
    },
    clearFlow: () => {
      flow = null;
    },
    pointer: (x: number, y: number, opts?: PointerOptions) => {
      // The cursor is a real body. Building it through `addBody` is not a shortcut — it is what
      // makes the claim true: the pointer goes through the same classification, measurement and
      // reporting path as a `[data-body]`, so `query()` sees it, `data-affects` species filtering
      // applies to it, and there is no second code path to keep in step with the first.
      // The sample clock is the HOST's, not the simulation's. A field constructed with `now` pins
      // `wallNow()` to one instant, so without `at` every interval would measure zero, the velocity
      // estimate would never leave zero, and the wake would be silently dead — on exactly the fields
      // a caller pinned the clock to make reproducible (#666).
      const now = opts?.at ?? wallNow();
      const half = 0.5; // the cursor's own box is a point; its REACH is data-range, not its size
      pointerRect = { left: x - half, top: y - half, width: half * 2, height: half * 2 };
      if (!pointerState) {
        pointerState = makePointer(x, y, opts);
        lastPointerAt = now;
      } else {
        if (opts?.radius && opts.radius > 0) pointerState.radius = opts.radius;
        if (opts?.strength !== undefined) pointerState.strength = opts.strength;
        trackPointer(pointerState, x, y, (now - lastPointerAt) / 1000);
        lastPointerAt = now;
      }
      if (!pointerBody) {
        pointerBody = handle.addBody({
          tokens: opts?.tokens ?? 'repel',
          strength: opts?.bodyStrength ?? 1,
          range: opts?.bodyRange ?? 160,
          identity: 'pointer',
          rect: () => pointerRect,
        });
      } else if (opts) {
        // a host may re-dial the cursor mid-gesture (press harder, switch to a gathering cursor).
        // `tokens` is NOT reactive — classification happens once — so it is deliberately not here.
        pointerBody.set({ strength: opts.bodyStrength, range: opts.bodyRange });
      }
    },
    clearPointer: () => {
      pointerBody?.remove();
      pointerBody = null;
      pointerState = null;
      lastPointerAt = -1;
      lastPointerFrame = -1;
    },
    fling: (el: HTMLElement, vx: number, vy: number) => {
      const mv = movers.find((m) => m.el === el);
      if (!mv) return; // not a [data-move] mover on this field — the same silent no-op as elsewhere
      if (mv.docked) return; // a docked element is held by a sink; a throw does not tear it loose
      // px/second in, px/frame out. The element keeps its anchor spring and friction, so the throw
      // arcs and settles into the layout slot instead of being animated somewhere and left there.
      const v = flingVelocity(vx, vy);
      mv.o.vx = v.x;
      mv.o.vy = v.y;
    },
    navigate: (opts: { goal: { x: number; y: number }; obstacles?: readonly NavObstacle[]; cell?: number }) => {
      // Rebuild rather than patch: the sweep is the cheap part (one BFS over a few thousand cells)
      // and a grid that is partly stale routes agents into geometry that has moved, which is worse
      // than any cost this saves.
      env.nav = navFlowField(navGrid(W, H, opts.obstacles ?? [], opts.cell), opts.goal.x, opts.goal.y);
    },
    clearNavigation: () => {
      env.nav = null;
    },
    seed: (atoms) => {
      seeded = atoms;
      build(); // respawn fresh, then re-bind + re-scale (no compounding)
    },
    atomAt: (x, y) => {
      let best: AtomPayload | null = null;
      let bd = Infinity;
      // the pointer lives on the page plane: depth counts against pickability, so a
      // dot deep in the volume is harder to pick than one at the surface (z-axis.md).
      for (const p of store.near(x, y, 24)) {
        if (p.atom == null) continue;
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z ?? 0) ** 2;
        if (d < bd) {
          bd = d;
          best = p.atom;
        }
      }
      return best;
    },
    focusAt: (x, y) => {
      let best: Particle | null = null;
      let bd = Infinity;
      for (const p of store.near(x, y, 24)) {
        if (p.atom == null) continue;
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z ?? 0) ** 2;
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      focusP = best;
      if (best) {
        focusX = best.x;
        focusY = best.y;
        return best.atom ?? null;
      }
      return null;
    },
    clearFocus: () => {
      focusP = null;
    },
    particleCount: () => store.size,
    readParticles: (out) => {
      const ps = store.particles;
      const capN = Math.floor(out.length / 5); // stride 5
      let w = 0;
      for (let i = 0; i < ps.length && w < capN; i++) {
        const p = ps[i]!;
        if (p.report !== undefined) continue; // agents draw as their own object, not a swarm dot
        const o = w * 5;
        out[o] = p.x;
        out[o + 1] = p.y;
        out[o + 2] = p.z ?? 0; // optional z lane (z-axis.md); 0 in a flat field
        out[o + 3] = p.heat;
        out[o + 4] = p.size;
        w++;
      }
      return w;
    },
    readParticleIds: (out) => {
      // parallel to readParticles (same pool order, same agent skip), so out[i] is the stable id of
      // the particle written at stride offset i*5 there — the host maps id → its own opaque payload.
      const ps = store.particles;
      let w = 0;
      for (let i = 0; i < ps.length && w < out.length; i++) {
        const p = ps[i]!;
        if (p.report !== undefined) continue; // agents excluded, exactly like readParticles
        out[w++] = p.id ?? 0;
      }
      return w;
    },
    readParticleChannels: (channels, out) => {
      const ps = store.particles;
      let written = 0;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i]!;
        if ('report' in p && p.report !== undefined) continue;
        if (written >= Math.min(...out.map(b => b.length))) break;
        for (let ci = 0; ci < channels.length; ci++) {
          if (ci >= out.length) break;
          const ch = channels[ci]!;
          out[ci]![written] =
            ch === 'x' ? p.x : ch === 'y' ? p.y : ch === 'z' ? (p.z ?? 0) :
            ch === 'vx' ? p.vx : ch === 'vy' ? p.vy :
            ch === 'heat' ? p.heat : ch === 'size' ? p.size :
            ch === 'm' ? p.m : ch === 'id' ? (p.id ?? 0) :
            ch === 'age' ? (p.age ?? 0) : ch === 'charge' ? (p.charge ?? 0) : 0;
        }
        written++;
      }
      return written;
    },
    registerOverlay: (name, drawFn) => {
      customOverlays.set(name, drawFn);
      return () => { customOverlays.delete(name); };
    },
    addAgent: (spec) => {
      const p = newParticle({ x: spec.x, y: spec.y, z: spec.z, species: spec.species });
      p.vx = 0;
      p.vy = 0;
      if (spec.z === undefined && cfg.depth <= 0) p.z = 0;
      if (spec.mass !== undefined) p.m = spec.mass;
      p.maxSpeed = spec.maxSpeed;
      p.report = spec.report;
      // navigation opt-in (#439): `true` takes the default gain, a number tunes it. Left undefined
      // when absent, so the integrator skips the whole path for a force-only agent.
      if (spec.navigate) p.navGain = spec.navigate === true ? NAV_AGENT_GAIN : spec.navigate;
      store.add(p);
      return { particle: p, remove: () => store.remove(p) };
    },
    addBody: (spec) => {
      // A programmatic body has no DOM. A minimal rect-backed element answers the body contract the
      // measurer + reactive-param refresh read (getAttribute / dataset / getBoundingClientRect), so we
      // reuse the exact bodyFromElement path the scan uses — no fake document, no querySelectorAll root.
      const attrs: Record<string, string> = {
        'data-body': Array.isArray(spec.tokens) ? spec.tokens.join(' ') : String(spec.tokens),
      };
      if (spec.strength != null) attrs['data-strength'] = String(spec.strength);
      if (spec.range != null) attrs['data-range'] = String(spec.range);
      if (spec.spin != null) attrs['data-spin'] = String(spec.spin);
      if (spec.angle != null) attrs['data-angle'] = String(spec.angle);
      if (spec.color != null) attrs['data-color'] = spec.color;
      // the declared-potential channel (#443) — the programmatic mirror of data-potential, so a
      // non-DOM host (a game, an agent runtime) can declare terrain-coupled matter through addBody.
      if (spec.potential != null) attrs['data-potential'] = spec.potential;
      // the capture horizon (#1177) — the programmatic mirror of data-absorb, so a non-DOM host can
      // size a sink's or a warp throat's radius without reaching past the public API.
      if (spec.absorbR != null) attrs['data-absorb'] = String(spec.absorbR);
      const toRect = (): DOMRect => {
        const r = spec.rect();
        return {
          left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height,
          width: r.width, height: r.height, x: r.left, y: r.top, toJSON: () => ({}),
        } as DOMRect;
      };
      const el = {
        tagName: 'DIV', id: '', className: '',
        dataset: spec.color != null ? { color: spec.color } : ({} as Record<string, string>),
        getAttribute: (n: string) => attrs[n] ?? null,
        hasAttribute: (n: string) => n in attrs,
        getBoundingClientRect: toRect,
        dispatchEvent: () => true,
        setAttribute: () => {},
        removeAttribute: () => {},
        // the feedback sink writes CSS vars here; a no-op style absorbs them (the value is delivered
        // to onFeedback / the handle's channels, not the DOM).
        style: { setProperty: () => {}, removeProperty: () => {}, getPropertyValue: () => '' } as unknown as CSSStyleDeclaration,
      } as unknown as HTMLElement;
      const body = bodyFromElement(el);
      body.rect = toRect;
      body.data = spec.data;
      // first-class identity: a supplied identity pins the stable id (a bare string is shorthand for
      // { id }); omitted ⇒ the engine derives a synthetic `body-N` on first keying. A programmatic body
      // has no DOM id, so a supplied identity is the only way to reference it stably across snapshots.
      if (spec.identity != null) {
        body.identity = typeof spec.identity === 'string' ? { id: spec.identity } : spec.identity;
      }
      if (spec.authority) body.authority = spec.authority; // body-authority (doc 04); default anchored
      body.feedback = true; // programmatic bodies always compute channels (the CSS write hits the
      // harmless stub element; the value flows to onFeedback + the handle's live channels).
      const channels: FeedbackChannels = {};
      body.onFeedback = (ch) => { Object.assign(channels, ch); spec.onFeedback?.(ch); };
      programmaticBodies.push(body);
      bodies = bodies.concat(body); // live this frame, before the next scan re-merges it
      measureBodies([body], W, H, originX, originY); // init cx/cy so the first sample/force is correct
      const handle: BodyHandle = {
        data: spec.data,
        get channels() { return channels; },
        set: (params) => {
          // mutate the attrs the synthetic element exposes; refreshBodyParams (measure cadence) picks
          // up strength/range/spin/angle next frame — the same reactive path DOM + three bodies use.
          if (params.strength != null) attrs['data-strength'] = String(params.strength);
          if (params.range != null) attrs['data-range'] = String(params.range);
          if (params.spin != null) attrs['data-spin'] = String(params.spin);
          if (params.angle != null) attrs['data-angle'] = String(params.angle);
          // color/tint isn't on the refresh path — set it directly (the scanner reads tint once).
          if (params.color != null) {
            attrs['data-color'] = params.color;
            (el.dataset as Record<string, string>).color = params.color;
            body.tint = params.color;
          }
        },
        remove: () => {
          const i = programmaticBodies.indexOf(body);
          if (i >= 0) programmaticBodies.splice(i, 1);
          bodies = bodies.filter((x) => x !== body);
          // drop any programmatic edges that touched this body (#601).
          for (let k = programmaticEdges.length - 1; k >= 0; k--) {
            const pe = programmaticEdges[k]!;
            if (pe.from === body || pe.to === body) programmaticEdges.splice(k, 1);
          }
        },
      };
      handleToBody.set(handle, body);
      return handle;
    },
    addEdge: (a, b, opts) => {
      // a relationship between two programmatic bodies (the addBody handles). No DOM — the edge keys on
      // the body identities; it feeds the same pure RelationshipAgent dynamics the DOM graph uses.
      const from = handleToBody.get(a);
      const to = handleToBody.get(b);
      if (!from || !to) throw new Error('addEdge: both arguments must be handles returned by addBody on this field.');
      const agent: RelationshipAgent = {
        id: `e${edgeSeq++}`,
        from: '', // body ids are internal; readEdges exposes the carried data instead
        to: '',
        type: opts?.type ?? 'related',
        strength: opts?.strength ?? 0.5,
        tension: 0,
        memory: 0,
        active: false,
      };
      const edge: ProgEdge = { agent, from, to, fromData: a.data, toData: b.data };
      programmaticEdges.push(edge);
      return {
        set: (params) => {
          if (params.strength != null) agent.strength = params.strength < 0 ? 0 : params.strength > 1 ? 1 : params.strength;
          if (params.type != null) agent.type = params.type;
        },
        remove: () => {
          const i = programmaticEdges.indexOf(edge);
          if (i >= 0) programmaticEdges.splice(i, 1);
        },
      };
    },
    readEdges: () =>
      programmaticEdges.map((e) => ({
        from: e.fromData,
        to: e.toData,
        type: e.agent.type,
        strength: e.agent.strength,
        memory: e.agent.memory,
        active: e.agent.active,
      })),
    query: (q: FieldQuery = {}): FieldQueryResult => {
      // Resolve the region: a point (+radius), a rect, or the whole field. Read-only throughout.
      const at = q.at;
      let region: FieldRect | undefined;
      let cx = 0;
      let cy = 0;
      let radius = 0;
      let local = false;
      if (at) {
        if ('width' in at) {
          region = { x: at.x, y: at.y, width: at.width, height: at.height };
          cx = at.x + at.width / 2;
          cy = at.y + at.height / 2;
          radius = Math.max(at.width, at.height) / 2;
        } else {
          radius = q.radius ?? 240;
          cx = at.x;
          cy = at.y;
          region = { x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 };
        }
        local = true;
      }

      // Default include set: bodies + metrics + relationships, plus influences for a local query.
      const want = new Set<FieldQueryInclude>(
        q.include ?? (local ? ['bodies', 'metrics', 'relationships', 'influences'] : ['bodies', 'metrics', 'relationships']),
      );

      const inRegion = (b: Body): boolean => {
        if (!b.vis) return false;
        if (!local) return true;
        if ("width" in (at as FieldRect)) {
          const r = region!;
          return b.cx >= r.x && b.cx <= r.x + r.width && b.cy >= r.y && b.cy <= r.y + r.height;
        }
        return Math.hypot(b.cx - cx, b.cy - cy) <= radius;
      };

      const matched = bodies.filter(inRegion);

      const bodyReadings: FieldBodyReading[] = want.has('bodies')
        ? matched.map((b): FieldBodyReading => {
            const { metrics, dimensions } = readBodyMetrics(b);
            const identity = bodyIdentity(b);
            return {
              id: identity.id,
              identity,
              rect: { x: b.cx - b.hw, y: b.cy - b.hh, width: b.hw * 2, height: b.hh * 2 },
              tokens: b.tokens.slice(),
              metrics,
              dimensions,
              activeFormations: [formationName],
              authority: b.authority ?? 'anchored',
            };
          })
        : [];

      const metrics: Record<string, number> = {};
      if (want.has('metrics')) {
        metrics.particles = store.size;
        metrics.bodies = matched.length;
        if (matched.length > 0) {
          let sumD = 0;
          for (const b of matched) sumD += b.d;
          metrics.meanDensity = sumD / matched.length;
        }
      }

      const relationships: FieldRelationshipReading[] = want.has('relationships')
        ? programmaticEdges
            .filter((e) => !local || inRegion(e.from) || inRegion(e.to))
            .map((e): FieldRelationshipReading => ({
              from: bodyId(e.from),
              to: bodyId(e.to),
              type: e.agent.type,
              strength: e.agent.strength,
              memory: e.agent.memory,
              active: e.agent.active,
              causal: e.agent.active,
            }))
        : [];

      // Influences: only meaningful for a local query (a point to attribute force to). For the query
      // centre, ask each in-region body which of its forces contributed Δv there (impulse accumulator).
      const influences: FieldInfluenceReading[] = [];
      if (want.has('influences') && local) {
        for (const b of matched) {
          if (b.tokens.length === 0) continue;
          const acc = accumulateAt(reg.forces, b.tokens, b, cx, cy);
          for (const a of acc.attribution) {
            influences.push({
              source: bodyId(b),
              force: a.force,
              channel: a.channel,
              contribution: a.contribution as number | Vec2 | Vec3,
            });
          }
        }
      }

      const result: FieldQueryResult = { query: q, frame: env.frameN, time: env.t, region, bodies: bodyReadings, metrics, relationships, influences, projections: projectionList() };
      return q.lens ? applyLens(result, q.lens) : result;
    },
    snapshot: (opts: FieldSnapshotOptions = {}): FieldSnapshot => {
      const inc = resolveSnapshotInclusion(opts);
      const includeRelationships = inc.includeRelationships;
      const visible = bodies.filter((b) => b.vis);
      const snapBodies: FieldBodySnapshot[] = visible.map((b): FieldBodySnapshot => {
        const { metrics, dimensions } = readBodyMetrics(b);
        const identity = bodyIdentity(b);
        const reading: FieldBodySnapshot = {
          id: identity.id,
          identity,
          authority: b.authority ?? 'anchored',
          rect: { x: b.cx - b.hw, y: b.cy - b.hh, width: b.hw * 2, height: b.hh * 2 },
          position: { x: b.cx, y: b.cy, z: 0 },
          tokens: b.tokens.slice(),
          metrics,
          dimensions,
        };
        // Privacy gate: the caller must ask for data AND the policy must permit it. Policy tightens —
        // `allowBodyDataInSnapshots === false` (or a privacy budget below threshold) withholds body
        // `data` even when the call opts in. A policy can restrict, never widen, the call-site default.
        if (inc.includeData && policyPermitsBodyData()) reading.data = cloneData(b.data);
        return reading;
      });
      const relationships: FieldRelationshipReading[] = includeRelationships
        ? programmaticEdges.map((e) => ({
            from: bodyId(e.from),
            to: bodyId(e.to),
            type: e.agent.type,
            strength: e.agent.strength,
            memory: e.agent.memory,
            active: e.agent.active,
            causal: e.agent.active,
          }))
        : [];
      const fieldMetrics: Record<string, number> = { particles: store.size, bodies: visible.length };
      if (visible.length > 0) {
        let sumD = 0;
        for (const b of visible) sumD += b.d;
        fieldMetrics.meanDensity = sumD / visible.length;
      }
      const snap: FieldSnapshot = {
        id: `snap-${env.frameN}-${snapSeq++}`,
        createdAt: env.t,
        frame: env.frameN,
        version: FIELD_VERSION,
        formations: [formationName],
        bodies: snapBodies,
        relationships,
        metrics: fieldMetrics,
        projections: projectionList(),
      };
      if (inc.includeParticles) {
        const out: FieldParticleSnapshot[] = [];
        for (const p of store.particles) {
          if (p.cap) continue; // captured matter is held, not free — skip
          out.push({ x: p.x, y: p.y, z: p.z ?? 0, heat: p.heat, size: p.size });
        }
        snap.particles = out;
      }
      if (inc.includeInfluences) {
        // per-body force attribution: each body's own forces at its centre, by channel (linear Δv,
        // thermal heat, …). A later replay() derives `cause: 'force'` steps from how these shift.
        const inf: FieldInfluenceReading[] = [];
        for (const b of visible) {
          if (b.tokens.length === 0) continue;
          // sample just off the centre, not AT it: a body's directional forces (attract/repel/…) have
          // zero direction exactly at their own centre, so the centre reads no linear contribution.
          const acc = accumulateAt(reg.forces, b.tokens, b, b.cx + 8, b.cy);
          for (const a of acc.attribution) {
            inf.push({ source: bodyId(b), force: a.force, channel: a.channel, contribution: a.contribution as number | Vec2 | Vec3 });
          }
        }
        snap.influences = inf;
      }
      return snap;
    },
    diff: (a: FieldSnapshot, b: FieldSnapshot): FieldDiff => diffFieldSnapshots(a, b),
    replay: (a: FieldSnapshot, b: FieldSnapshot, opts?: ReplayOptions): CausalReplay => replayFieldSnapshots(a, b, opts),
    addField: (name, sampler) => {
      fieldChannels.set(name, sampler);
      invalidatePotentials(); // a channel registered AFTER a `relief` body was declared must couple
      return {
        name,
        set: (next) => {
          fieldChannels.set(name, next);
          invalidatePotentials(); // the swap is live: the next force pass reads the NEW surface
        },
        remove: () => {
          fieldChannels.delete(name);
          // Drop the raster with the channel. Without this the held cells would outlive the channel
          // and `relief` would keep transporting matter down a terrain the host has withdrawn.
          grids.delete(potentialKey(name));
          potentialStamp.delete(potentialKey(name));
          invalidatePotentials();
        },
      };
    },
    sampleField: (name, x, y) => {
      const s = fieldChannels.get(name);
      return s ? s(x, y) : 0;
    },
    energy: () => energyReport(store.particles),
    sample: (x, y) => {
      const { fx, fy } = forceAt(bodies, reg.forces, env, x, y);
      return { x: fx, y: fy };
    },
    sampleScalar: (x, y) => {
      if (heatmap) return heatmap.norm(x, y);
      devWarnNoOp('NOOP_NO_HEATMAP', 'sampleScalar() returned 0 because the heatmap layer is off — construct with { heatmap: true } or call setHeatmap(true).');
      return 0;
    },
    sampleGradient: (x, y) => {
      if (heatmap) return heatmap.gradient(x, y);
      devWarnNoOp('NOOP_NO_HEATMAP', 'sampleGradient() returned { x: 0, y: 0 } because the heatmap layer is off — construct with { heatmap: true } or call setHeatmap(true).');
      return { x: 0, y: 0 };
    },
    grid: (name) => env.grid(name),
    focus: (target, input) => depositFocus(target, input),
    focusState: (readOpts) => focusStateImpl(readOpts),
    on: <K extends FieldEventType>(type: K, cb: (e: FieldEventMap[K]) => void) => {
      let set = busListeners.get(type);
      if (!set) { set = new Set(); busListeners.set(type, set); }
      set.add(cb as (e: never) => void);
      return () => void set!.delete(cb as (e: never) => void);
    },
    version: FIELD_VERSION,
    // Published rather than inferred. The values mirror what the runtime actually does: the RNG and
    // clock are injectable (pin them and runs repeat), while host geometry and body ordering are not
    // under the runtime's control — which is exactly why the classification is conditional.
    guarantees: {
      determinism: 'conditionally-deterministic',
      controlledInputs: ['injected-rng', 'clock'],
      uncontrolledInputs: ['host-geometry', 'body-ordering'],
      requirements: ['inject the rng', 'dt === 1 for cross-run equivalence', 'identical host geometry'],
      crossPlaneTolerance: 1e-6,
    },
    scrollV: () => env.scrollV ?? 0,
    setVisible: (on) => {
      canvasVisible = on;
    },
    setBackground: (mode) => {
      cfg.background = mode;
      // a one-time clear on the way INTO transparent wipes the last opaque substrate frame, so
      // the surface goes clear immediately rather than holding the old near-black until redrawn.
      if (mode === 'transparent' && ctx) ctx.clearRect(0, 0, W, H);
    },
    destroy: () => {
      if (destroyed) return; // idempotent: a second destroy() must not re-run host.detach() etc.
      destroyed = true;
      host.cancelRaf(raf);
      raf = 0;
      stopIdleTimer();
      cancelRebuild();
      for (const off of teardowns) off(); // release every host event subscription
      bodyObserver?.disconnect(); // and the geometry observers (#689)
      bodyObserver = null;
      observedEls.clear();
      pointerState = null; // drop the cursor's transient body + wake (#666)
      pointerBody = null;
      // release the per-element [data-hot] engagement listeners, so repeated create/destroy
      // on the same DOM doesn't accumulate handlers (§18 teardown).
      for (const e of engaged) {
        e.el.removeEventListener('pointerenter', e.enter);
        e.el.removeEventListener('pointerleave', e.leave);
        e.el.removeEventListener('focusin', e.enter);
        e.el.removeEventListener('focusout', e.leave);
        delete e.el.dataset.fxEngaged;
      }
      engaged = [];
      // restore any docked elements so teardown never leaves content collapsed / aria-hidden / inert.
      for (const mv of movers) {
        if (mv.docked || mv.dock.dock > 0) {
          mv.docked = null;
          mv.dock.dock = 0;
          mv.el.style.opacity = '';
          if (mv.el.getAttribute('aria-hidden') === 'true') mv.el.removeAttribute('aria-hidden');
          mv.el.removeAttribute('inert');
        }
        // hand every moved element back to its layout slot; a later field measures from there.
        if (mv.shift) {
          mv.shift = null;
          mv.el.style.transform = '';
        }
      }
      // remove any DOM nodes emitted by element-emit bodies (§22.3), so teardown leaves no clones.
      for (const em of emitters) for (const clone of em.emitted) clone.remove();
      emitters = [];
      store.clear();
      // release host-side state last (e.g. a contained host's data-field-boundary marker, #980)
      // so an outer field re-adopts this field's bodies on its next rescan.
      host.detach?.();
    },
  };

  return handle;
}
