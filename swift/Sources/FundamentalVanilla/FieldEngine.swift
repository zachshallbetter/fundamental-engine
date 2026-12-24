import Foundation
import simd
import FundamentalCore
import FundamentalPlatform

/// Eased target density for a body from its per-frame `count` (§8) — feedback.ts port.
func feedbackTarget(count: Float, engaged: Bool) -> Float {
    clamp(count / 20 + (engaged ? 0.45 : 0), 0, 1)
}

/// The concrete FieldHandle implementation — the running engine instance: the Swift
/// counterpart of the field closure `createField` builds in @fundamental-engine/core.
///
/// Owns the particle pool, the carrier waves + bound reservoir, the spark pool, the
/// scalar grids, the per-frame step, feedback easing, attention/causality, and the
/// display loop. Rendering is delegated through the FieldRenderer seam.
final class FieldEngine: FieldHandle {

    private let host: any FieldHost
    private var options: FieldOptions
    private let registry: Registry

    // The substrate PROJECTION REGISTRY (JS critical-path 05) — register named projections that reveal
    // field state on an output surface (agent-json / callback / web). READ-ONLY w.r.t. the field: bound
    // projections auto-apply once per write phase (see the `tick` after-force phase), never moving matter.
    let projections = ProjectionRegistry()

    // Runtime FIELD POLICY (substrate — JS #892): what THIS host/session/user/app PERMITS (runtime),
    // distinct from governance (static lint). Replaced live via `setPolicy`. Default: no policy →
    // unbounded, byte-identical to the pre-policy engine.
    private var fieldPolicy = FieldPolicy()

    /// Snapshot privacy threshold — a privacy budget below this withholds body `data` (mirrors JS's
    /// `PRIVACY_DATA_THRESHOLD`). Read by ``policyPermitsBodyData`` once the snapshot surface lands.
    private static let privacyDataThreshold: Float = 0.5

    /// The effective MOTION budget (0..1) — the single value the render/easing/integrator path reads.
    /// Unifies reduced-motion + host policy (folded via `min`). Reduced-motion ALWAYS wins (accessibility
    /// can only lower motion, never raise it): when it's on, this is 0. Mirrors the JS `effectiveMotion`.
    private func effectiveMotion() -> Float {
        if host.prefersReducedMotion { return 0 } // accessibility clamp — beats any policy
        if fieldPolicy.allowMotionProjection == false { return 0 } // policy pins motion off
        var m: Float = 1
        if let mb = fieldPolicy.maxMotionBudget { m = min(m, mb) }
        if let bm = fieldPolicy.budgets?.motion { m = min(m, bm) }
        return max(0, min(1, m))
    }

    /// Whether the policy permits body `data` in a snapshot. Mirrors the JS privacy gate. Read by
    /// ``snapshot(_:)`` as the second half of the TIGHTEST-wins privacy gate (opts opt in, policy permits).
    private func policyPermitsBodyData() -> Bool {
        if fieldPolicy.allowBodyDataInSnapshots == false { return false } // explicit deny wins
        if let pv = fieldPolicy.budgets?.privacy, pv < Self.privacyDataThreshold { return false }
        return true
    }
    private let store: FieldStore
    private let env: Env
    /// The engine's random source (the JS `opts.rng ?? Math.random` composition, #371 / #974):
    /// `options.rng` when supplied (a seeded generator → a reproducible run), else the platform
    /// generator. Shared with the force pass via `Env.rng`.
    private let rng: () -> Float
    private var loopToken: AnyObject?

    // Loop lifecycle (#605). Two independent pause lanes, both gating the SAME display link:
    //   userPaused — an explicit pause()/resume() pair, sticky (a visibility resume never overrides it);
    //   hostPaused — presentation-driven (the host reported hidden through the visibility seam).
    // The loop runs only while BOTH are false; syncLoop() is the single reconciliation point, so
    // double-pause / double-resume are no-ops by construction. Simulation state is never touched.
    private var userPaused = false
    private var hostPaused = false
    /// Set by destroy() — a late resume() can never resurrect a torn-down field's loop.
    private var destroyed = false

    // Resize (mirrors the JS SOFT_RESIZE_PX / RESIZE_REBUILD_MS in field.ts).
    /// A height change this small at the built width keeps the swarm for good.
    private static let softResizeBand: Float = 160
    /// How long after the last resize event the pool is rebuilt, in seconds of frame time.
    private static let resizeRebuildWait: TimeInterval = 0.15
    /// The volume the current pool was built for.
    private var builtVolume: FieldVolume?
    private var rebuildPending = false
    /// The frame time the pending rebuild runs at; nil until the first frame after the last event.
    private var rebuildDeadline: TimeInterval?

    /// The render backend, if the mount provides one (signals-only when nil).
    var renderer: (any FieldRenderer)?

    // Simulation state
    private var bodies: [Body] = []
    private var programmaticBodies: [Body] = [] // addBody() sources — re-merged after every scan()
    /// The scanned bodies that had a view when they were scanned — the only ones that can detach.
    private var viewBacked: Set<ObjectIdentifier> = []

    // The engine `Body` has no `data` slot (the carried record lives on the returned `BodyHandle`), so a
    // programmatic body's opaque `data` is kept here, keyed by object identity, and read back by
    // ``snapshot(_:)`` under the privacy gate. Mirrors the Kotlin port's `FieldController.bodyData` +
    // `dataOf`. Populated at `addBody`; a removed body's entry is left to be reclaimed with the body.
    private var bodyData: [ObjectIdentifier: (any Sendable)] = [:]
    /// The opaque `data` carried for a programmatic body, or `nil`. Mirrors the Kotlin port's `dataOf`.
    private func dataOf(_ body: Body) -> (any Sendable)? { bodyData[ObjectIdentifier(body)] }

    /// Per-field snapshot id sequence — feeds `snap-<frame>-<n>`. Mirrors the Kotlin port's `snapSeq`.
    private var snapSeq = 0

    // FIRST-CLASS IDENTITY (substrate critical path — JS #884). Every body resolves to a stable,
    // structured `FieldBodyIdentity`, cached on `body.identity` the first time it is keyed. Precedence:
    // a supplied identity → the `identify` field-option resolver → a monotonic `body-N` synthetic.
    // Deterministic (never random); stable for the body's life, so relationship endpoints, snapshots,
    // and diff/replay all agree on `identity.id`. Mirrors the JS `bodyIdentity` closure in `field.ts`.
    private var bodyIdSeq = 0
    /// Resolve (and cache) a body's first-class identity. Idempotent — a body keyed twice returns the
    /// same identity. Order: an already-cached/supplied identity → the `identify` resolver (given the
    /// body's view) → a deterministic `body-N` synthetic.
    @discardableResult
    private func resolveIdentity(_ body: Body) -> FieldBodyIdentity {
        if let ident = body.identity { return ident }
        var ident: FieldBodyIdentity?
        if let identify = options.identify, let view = body.view {
            ident = identify(view)
        }
        let resolved = ident ?? FieldBodyIdentity(id: "body-\(bodyIdSeq)")
        if ident == nil { bodyIdSeq += 1 }
        body.identity = resolved
        return resolved
    }
    private var formTarget: Formation
    /// The resting `ambient` formation with its two DECLARED dials applied (JS #978). Everything that
    /// targets `ambient` — the initial `formTarget`, `env.form`, and the conductor's idle drift-back —
    /// resolves through this so the override is consistent. Defaults reproduce the ambient preset.
    private let ambientForm: Formation
    /// The active formation's id — reported as each body's `activeFormations` by `query()`. Tracks the
    /// name passed to `setFormation`; defaults to `"ambient"` (the initial preset). Mirrors the JS
    /// `formationName` local in `field.ts` and the Kotlin port's `controller.formationName`.
    private var formationName = "ambient"
    private var accent: RGB
    /// The travelling-accent journey (§9): palette stops the accent traverses with scroll.
    private var journey: [RGB] = []
    /// A hover-driven override (the app sets it from a focused element's tint); wins over scroll.
    private var hoverAccent: RGB?
    private var visible = true
    private var startTime: TimeInterval?
    private var lastTimestamp: TimeInterval? // previous frame time — drives the frame-rate-independent dt (#434)
    private var lastScrollY: Float = 0
    private var scrollVel: Float = 0
    private var focused: Particle?
    private var seeded: [AtomPayload] = []
    private let spawnCeiling: Int
    private var unsubscribers: [() -> Void] = []

    // Currents (§2.3) + the bound↔free reservoir (§2.4)
    private var waves: [Wave] = []
    private var bound: [BoundParticle] = []
    /// The clock the animated DRAW paths read (thread pulses, wave travel, bound riders). It follows
    /// `env.t` while the field may move and holds its last value while the motion budget is 0, so a
    /// reduced-motion field draws a still scene. `env.t` itself keeps running: query timestamps read
    /// it, and those are not motion. Matter torn off a wave by burst()/supernova is placed with this
    /// clock too, so it starts where the wave is drawn. Mirrors the JS `animT` (field.ts).
    private var animT: Float = 0
    private var boundTarget: Int = 0

    // Sparks (§23), flow focus, grids (§20.1 [C]), heatmap (H1)
    private var sparks: [Spark] = []
    private var flow: FlowFocus?
    private var threadLinks: [ThreadLink] = []
    private var grids: [String: ScalarGridImpl] = [:]
    private var heatmap: Heatmap?
    private var fieldChannels: [String: (Float, Float) -> Float] = [:] // addField() open inputs
    // ── declared potentials (#443) ────────────────────────────────────────────────────────────
    // A host channel admitted as a scalar potential Φ, rasterised into a HELD grid that `relief`
    // reads as −∇Φ. This raster is the ONE place a channel sampler is cached (the amended
    // `addField` contract), so its invalidation set is the whole correctness story: addField, set,
    // remove (which also DROPS the grid) and resize. There is deliberately NO frame cadence, so
    // held state can never be frame-phase dependent or outlive its channel.
    private var channelEpoch = 0
    private var potentialStamp: [String: Int] = [:] // grid key → the epoch its cells were filled at

    // MARK: - Relationship edges (addEdge / readEdges)

    private final class RelationshipEdge {
        weak var from: Body?
        weak var to: Body?
        let fromData: (any Sendable)?   // body's spec.data, captured at addEdge time
        let toData: (any Sendable)?
        var type: String
        var direction: EdgeDirection
        var strength: Float
        var memory: Float
        var active: Bool = false

        init(from: Body, fromData: (any Sendable)?, to: Body, toData: (any Sendable)?,
             type: String, strength: Float, direction: EdgeDirection) {
            self.from = from; self.fromData = fromData
            self.to = to; self.toData = toData
            self.type = type; self.strength = strength; self.direction = direction
            self.memory = 0
        }
    }

    private var edges: [RelationshipEdge] = []

    // Map from BodyHandle identity to Body — needed for addEdge to resolve handles to bodies.
    private var bodyHandleMap: [ObjectIdentifier: WeakBody] = [:]
    private struct WeakBody { weak var body: Body? }

    // MARK: - Event bus (on / fire)

    private var listeners: [FieldEvent: [(id: UUID, fn: (FieldEventPayload) -> Void)]] = [:]
    /// Capture-edge state per `sink` body (JS `dataset.fxCap` + `sinkPeak`): present while armed,
    /// holding the matter count at the rising edge — the `released` count on the falling edge.
    private var sinkArmed: [ObjectIdentifier: Float] = [:]

    private func fire(_ payload: FieldEventPayload) {
        listeners[payload.event]?.forEach { $0.fn(payload) }
    }

    private func listening(_ event: FieldEvent) -> Bool { !(listeners[event]?.isEmpty ?? true) }

    /// Events held for the end of the frame, at most one per key: the last deposit from one source on
    /// one target is the one delivered (JS #684). Not buffered at all when nobody is listening.
    private var held: [(key: String, payload: FieldEventPayload)] = []

    private func hold(_ payload: FieldEventPayload, key: String) {
        guard listening(payload.event) else { return }
        if let i = held.firstIndex(where: { $0.key == key && $0.payload.event == payload.event }) {
            held[i].payload = payload
        } else {
            held.append((key, payload))
        }
    }

    private func flushHeld() {
        let due = held
        held.removeAll()
        for e in due { fire(e.payload) }
    }

    // MARK: Proximity events (JS #441)

    private struct BodyPair: Hashable { let a: ObjectIdentifier; let b: ObjectIdentifier }
    private var inRange: Set<BodyPair> = []   // directed: b is inside a's range
    private var touching: Set<BodyPair> = []  // a comes before b in `bodies`

    /// `enter` / `exit` on a body's range, `met` on box contact. Costs nothing without a listener.
    private func detectProximity() {
        let wantRange = listening(.enter) || listening(.exit), wantMet = listening(.met)
        guard wantRange || wantMet else {
            inRange.removeAll()
            touching.removeAll()
            return
        }
        var nowInRange: Set<BodyPair> = [], nowTouching: Set<BodyPair> = []
        for (i, a) in bodies.enumerated() {
            for (j, b) in bodies.enumerated() where i != j {
                let pair = BodyPair(a: ObjectIdentifier(a), b: ObjectIdentifier(b))
                let dx = b.center.x - a.center.x, dy = b.center.y - a.center.y
                if wantRange {
                    let inside = dx * dx + dy * dy < a.range * a.range
                    if inside { nowInRange.insert(pair) }
                    if inside != inRange.contains(pair) {
                        hold(FieldEventPayload(event: inside ? .enter : .exit, body: a, other: b), key: "\(pair)")
                    }
                }
                if wantMet, i < j, abs(dx) < a.box.hw + b.box.hw, abs(dy) < a.box.hh + b.box.hh {
                    nowTouching.insert(pair)
                    if !touching.contains(pair) {
                        hold(FieldEventPayload(event: .met, body: a, other: b), key: "\(pair)")
                    }
                }
            }
        }
        // rebuilt each frame, so a pair with a removed body leaves without an event, as in JS
        inRange = nowInRange
        touching = nowTouching
    }

    // MARK: Element motion (JS `updateMovers`, §22.3 and §22.4)

    /// Frames before a view that went through a throat may go through another.
    private static let warpCooldown = 45

    private func moveViews() {
        let movers = bodies.filter { $0.move != nil }
        guard !movers.isEmpty else { return }
        let centers = movers.map(\.center)
        for (i, m) in movers.enumerated() {
            if m.isDocked {
                guard let sink = m.dockedIn, bodies.contains(where: { $0 === sink }) else {
                    undock(m) // the sink left: give the view back
                    continue
                }
                m.dockProgress = stepDock(m.dockProgress)
                let k = m.dockProgress
                let slot = centers[i] - Vec3(m.motion.x, m.motion.y, 0)
                draw(m, ElementMotion(x: m.offset.x + (sink.center.x - slot.x - m.offset.x) * k,
                                      y: m.offset.y + (sink.center.y - slot.y - m.offset.y) * k,
                                      scale: 1 - k, opacity: 1 - k))
                continue
            }
            let at = centers[i]
            let slot = at - Vec3(m.motion.x, m.motion.y, 0)
            let others = bodies.filter { b in
                b !== m && b.isVisible && !b.tokens.isEmpty && (m.view == nil || b.view !== m.view)
            }
            let push = forceAt(bodies: others, forces: registry.forces, env: env, at: at)
            let spring = anchorForce(m.offset)
            var fx = push.x + spring.x, fy = push.y + spring.y
            if m.move == .layout {
                let apart = repelForce(centers, at: i)
                let thin = densityPush(x: at.x, y: at.y, scale: 6) { x, y in
                    Float(store.near(Vec3(x, y, at.z), r: 40).count)
                }
                fx += apart.x + thin.x
                fy += apart.y + thin.y
            }
            integrateOffset(&m.offset, fx: fx, fy: fy, mass: m.elementInertia)
            func within(_ b: Body) -> Bool {
                hypot(b.center.x - slot.x - m.offset.x, b.center.y - slot.y - m.offset.y) < b.absorbR
            }
            if m.warpCooldown > 0 { m.warpCooldown -= 1 }
            if m.dock, let sink = others.first(where: { $0.tokens.contains("sink") && within($0) }) {
                m.isDocked = true
                m.dockedIn = sink
                fire(FieldEventPayload(event: .docked, body: m, other: sink))
            } else if m.warp, m.warpCooldown == 0,
                      let throat = others.first(where: { $0.warpHas && $0.tokens.contains("warp") && within($0) }),
                      let exit = throat.warpTarget {
                m.offset = ElementOffset()
                m.offset.x = exit.x - slot.x
                m.offset.y = exit.y - slot.y
                m.warpCooldown = Self.warpCooldown
                fire(FieldEventPayload(event: .relocated, body: m, other: throat))
            }
            draw(m, ElementMotion(x: m.offset.x, y: m.offset.y))
        }
    }

    private func draw(_ m: Body, _ motion: ElementMotion) {
        m.box.center.x += motion.x - m.motion.x
        m.box.center.y += motion.y - m.motion.y
        m.motion = motion
        if let view = m.view { host.move(view, motion) }
        m.onMove?(motion)
    }

    private func undock(_ m: Body) {
        let sink = m.dockedIn
        m.isDocked = false
        m.dockedIn = nil
        m.dockProgress = 0
        draw(m, ElementMotion(x: m.offset.x, y: m.offset.y))
        fire(FieldEventPayload(event: .undocked, body: m, other: sink))
    }

    /// Put a view back in its slot: its body, or the field, is going away.
    private func settle(_ m: Body) {
        guard m.move != nil else { return }
        m.isDocked = false
        m.dockedIn = nil
        m.dockProgress = 0
        m.offset = ElementOffset()
        m.motion = ElementMotion()
        if let view = m.view { host.move(view, nil) }
        m.onMove?(m.motion)
    }

    // MARK: Section formations (JS `data-formation`, §7.1)

    /// Seconds without a scroll before a section's formation gives way to `ambient`.
    private static let sectionIdle: TimeInterval = 6
    private var sectionForm: String?
    private var sectionScroll: Float?
    private var lastSectionScroll: TimeInterval = 0

    /// Ease to the formation of the section spanning mid-viewport as it changes with the scroll. A field
    /// with no sections never touches the formation the app set.
    private func followSections(at now: TimeInterval) {
        guard bodies.contains(where: { $0.formation != nil }) else { return }
        if sectionScroll != host.scrollY {
            sectionScroll = host.scrollY
            lastSectionScroll = now
            let mid = host.volume.height / 2
            let section = bodies.last { $0.formation != nil && abs($0.center.y - mid) <= $0.box.hh }
            if let name = section?.formation, name != sectionForm {
                sectionForm = name
                setFormation(name)
            }
        } else if let form = sectionForm, form != "ambient", now - lastSectionScroll > Self.sectionIdle {
            sectionForm = "ambient"
            setFormation("ambient")
        }
    }

    // MARK: Focus, pointer, pulse and tab order

    private var focusLedger = FocusLedger()
    private var pointerState: PointerState?
    private var pointerBody: BodyHandle?
    private var pointerBox = Box(center: .zero, halfExtents: .zero)
    private var lastPointerAt: TimeInterval = 0
    private var tabCurrentBody: Body?
    private var tabNextBody: Body?
    /// The body that carried `next` last frame, so it gets one 0 when it stops being the next one.
    private weak var lastTabNext: Body?

    /// Fade the ledger and join it to the live bodies, before the step reads `focusMul`.
    private func applyFocus() {
        guard !focusLedger.isEmpty else { return }
        focusLedger.prune(now: env.t)
        for b in bodies {
            let identity = resolveIdentity(b)
            let s = focusLedger.salience(identity.id, at: env.t)
            b.salience = s > FOCUS_FLOOR ? s : nil
            b.focusMul = s > FOCUS_FLOOR ? min(FOCUS_MUL_MAX, 1 + FOCUS_GAIN * s) : nil
            if s > FOCUS_FLOOR { focusLedger.adopt(identity) }
        }
    }

    /// Velocity the pointer's wake and the tab-order current add to free matter. Both are motion, so a
    /// held field gets neither, but the wake still ages.
    private func applyInteraction(seconds: Float) {
        let views = bodies.compactMap(\.view)
        let tab = views.isEmpty ? nil : host.tabFocus(among: views)
        tabCurrentBody = tab.flatMap { t in bodies.first { $0.view === t.current } }
        tabNextBody = tab?.next.flatMap { next in bodies.first { $0.view === next } }
        pointerState?.age(seconds: seconds)
        guard env.dt != 0 else { return }
        if let from = tabCurrentBody, let to = tabNextBody {
            for p in store.particles where p.cap == nil {
                p.velocity += tabCurrent(at: p.position, from: from.center, to: to.center)
            }
        }
        if let pointerState, pointerState.vx != 0 || pointerState.vy != 0 {
            for p in store.particles where p.cap == nil {
                let w = pointerState.wake(x: p.position.x, y: p.position.y, gain: POINTER_WAKE_GAIN)
                p.velocity.x += w.x
                p.velocity.y += w.y
            }
        }
    }

    /// The per-body readings `query()` and `snapshot()` share.
    private func bodyMetrics(_ b: Body) -> [String: Float] {
        var metrics: [String: Float] = ["density": b.d, "count": b.count, "engaged": b.isEngaged ? 1 : 0]
        if let attn = b.attn { metrics["attention"] = attn }
        if let salience = b.salience { metrics["salience"] = salience }
        if b.capacity > 0 { metrics["load"] = min(max(b.accreted / b.capacity, 0), 1) }
        return metrics
    }

    // MARK: - Overlay registry

    private var _overlayRegistry: [String: any OverlayRenderer] = [:]

    // MARK: - Agent entries

    private var agentEntries: [(id: UUID, spec: AgentSpec)] = []

    private func tickAgents() {
        for entry in agentEntries {
            let pos = entry.spec.position()
            let force = forceAt(bodies: bodies, forces: registry.forces, env: env, at: pos)
            entry.spec.onInfluence?(force)
        }
    }

    init(host: any FieldHost, options: FieldOptions, registry: Registry = .standard()) {
        self.host = host
        self.options = options
        self.registry = registry
        self.store = FieldStore()
        self.env = Env()
        // the injected random source (#371 / #974): every random draw in the engine — pool seeding,
        // spark counts + angles, wave-bound riders, force jitter, the integrator's wander — flows
        // through this one closure, so a seeded generator (`seededRng`) makes a run reproducible.
        self.rng = options.rng ?? { Float.random(in: 0..<1) }
        self.accent = hexToRgb(options.accent ?? "#4da3ff")
        // DECLARED ambient bias (Wallpaper Rule, JS #978): the resting swirl (`orbit`) and drift
        // (`wander`), formerly hardcoded (0.1 / 1.0) in the ambient preset. Defaulting to those values
        // keeps the resting field byte-identical; the two options let a host zero/derive them.
        var resolvedAmbient = formation(named: "ambient")!.preset
        resolvedAmbient.orbit = options.ambientOrbit
        resolvedAmbient.wander = options.ambientWander
        self.ambientForm = resolvedAmbient
        self.formTarget = resolvedAmbient
        self.journey = Self.buildJourney(palette: options.palette, accent: accent)
        let density = max(options.density ?? 1, 0)
        self.spawnCeiling = Int((130 * density).rounded()) * 4

        self.fieldPolicy = options.policy ?? FieldPolicy()

        env.form = formTarget
        env.dt = effectiveMotion() <= 0 ? 0 : 1
        env.rng = rng // the determinism seam (#974) — forces + integrator draw from the same source
        // the integration scheme (doc 04 §Step 3 / #659) — the JS `FieldOptions.integrator` mirror.
        env.integrator = options.integrator
        wireEnvServices()
        build()
        // Seed the presentation lane from the host's CURRENT state — a field born hidden (created
        // before its surface attaches, or while it is off screen) never schedules an idle loop;
        // the first visibility resume starts it. Back-port of the Kotlin FieldController.attach
        // seeding (#957/#960); before this, init started the display link unconditionally and
        // relied on the per-tick guard to skip hidden frames.
        hostPaused = host.isHidden
        syncLoop()

        unsubscribers.append(host.onResize { [weak self] in self?.resized() })
        unsubscribers.append(host.onScroll { [weak self] in self?.sampleScroll() })
        // Presentation-aware auto-pause (#605): when the host reports a visibility change, stop the
        // display link entirely while hidden and restart it on return — the Swift counterpart of the
        // JS field's Page Visibility handler (`host.hidden()` → rAF cancelled). The per-tick
        // `!host.isHidden` guard stays as the fallback for hosts that report hidden without firing.
        unsubscribers.append(host.onVisibility { [weak self] in self?.visibilityChanged() })
    }

    // MARK: Env services (the closures the JS env carries)

    private func wireEnvServices() {
        env.spawn = { [weak self] p in
            guard let self, self.store.size < self.spawnCeiling else { return }
            self.store.add(p)
        }
        env.neighbors = { [weak self] p, r in
            self?.store.neighbors(p, r: r) ?? []
        }
        env.spark = { [weak self] at, power, color in
            self?.spawnSpark(at: at, power: power, color: color)
        }
        // scalar field-buffer service (§20.1 class [C]): created on demand, so a field
        // with no diffuse/propagate body allocates nothing. Grids named "wave…" use the
        // wave scheme, "memory…" the slow-decay scheme; everything else diffuses.
        env.grid = { [weak self] name in
            guard let self else { return NoopGrid() }
            if let g = self.grids[name] { return g }
            let vol = self.host.volume
            let mode: GridMode = name.hasPrefix("wave") ? .wave : name.hasPrefix("memory") ? .memory : name.hasPrefix("potential:") ? .held : .diffuse
            let g = ScalarGridImpl(width: vol.width, height: vol.height, mode: mode)
            self.grids[name] = g
            return g
        }
        env.supernova = { [weak self] b in
            guard let self else { return }
            // release exactly what was captured — radial, from the core (§6.9). Held matter
            // is conserved: released particles stay in the pool.
            let ejected = releaseCaptured(self.store.particles, from: b, rng: self.rng)
            let released = Set(ejected.map(ObjectIdentifier.init))
            // the blast shoves nearby *free* matter outward (but not what it just released).
            for q in self.store.particles where !released.contains(ObjectIdentifier(q)) {
                let d3 = q.position - b.center
                let d = max(simd_length(d3), 1)
                if d < 320 {
                    let f = (1 - d / 320) * 4
                    q.velocity += (d3 / d) * f
                    q.heat = max(q.heat, 0.8)
                }
            }
            // `.released` fires here, at the supernova itself (JS: the supernova callback), so a
            // same-frame fill+release never drops it; the count is the matter ejected.
            if self.sinkArmed.removeValue(forKey: ObjectIdentifier(b)) != nil {
                self.fire(FieldEventPayload(event: .released, body: b, count: Float(ejected.count)))
            }
            for m in self.bodies where m.dockedIn === b { self.undock(m) }
            // the blast also tears nearby bound matter off the Currents (§6.9, §2.4).
            let vol = self.host.volume
            tearBoundNear(bound: &self.bound, waves: self.waves, center: b.center, radius: 320,
                          W: vol.width, H: vol.height, time: self.animT) { self.env.spawn($0) }
        }
    }

    /// Spark pool (§23) — capped, skipped under reduced motion.
    private func spawnSpark(at: Vec3, power: Float, color: String?) {
        if effectiveMotion() <= 0 || sparks.count > 260 { return }
        let c: RGB = color.map(hexToRgb) ?? WARM
        let n = sparkCount(power: power, rand: rng)
        for _ in 0..<n {
            let a = rng() * 6.28318
            let s = 0.8 + rng() * (power > 0 ? power : 1) * 1.7
            sparks.append(Spark(position: at, velocity: Vec3(cos(a) * s, sin(a) * s, 0), life: 1, color: c))
        }
    }

    // MARK: Pool build (§2.5)

    /// (Re)build the base pool — 130×density free particles, the waves, and the bound
    /// shimmer (16×density riders per wave), exactly the JS counts.
    private func build() {
        rebuildPending = false
        rebuildDeadline = nil
        builtVolume = host.volume
        let density = max(options.density ?? 1, 0)
        let agents = store.particles.filter { $0.report != nil } // the app's, not the swarm's: keep them
        store.clear()
        for _ in 0..<Int((130 * density).rounded()) {
            store.add(newParticle())
        }
        applySeed()
        for a in agents { store.add(a) }

        if options.waves {
            waves = buildWaves(palette: options.waveColors(accent: accent))
            bound = buildBound(waveCount: waves.count, density: density, rand: rng)
            boundTarget = bound.count
        } else {
            waves = []
            bound = []
            boundTarget = 0
        }

        sizeBuffers()
    }

    /// Size the volume-sized buffers (field grids, heatmap) to the host's current volume.
    private func sizeBuffers() {
        let vol = host.volume
        for g in grids.values { g.resize(width: vol.width, height: vol.height) }
        // resize() preserves NOTHING, so every held raster is now all zeros — a flat potential.
        // Invalidate so the next force pass refills it; `relief` would otherwise read a zero gradient.
        invalidatePotentials()
        heatmap?.resize(width: vol.width, height: vol.height)
    }

    /// The host's resize seam fired. A frame change sends one event per step of a window drag or a
    /// rotation, and rebuilding the pool on each reseeded the whole swarm for the length of the
    /// gesture. Mirrors the JS `resize(defer)` (field.ts): size the buffers now, keep the swarm and
    /// fold matter a shrink left outside the volume back in, and rebuild once after the events stop.
    /// A height change within `softResizeBand` at the built width never rebuilds. The JS core waits
    /// on a timer; this port has no timer seam, so the wait is counted on the frame clock (see
    /// `tick`), and a paused or hidden field rebuilds on its first frame back.
    private func resized() {
        guard !destroyed else { return }
        let vol = host.volume
        guard let built = builtVolume, built.width > 0, built.height > 0, vol.width > 0, vol.height > 0 else {
            build() // nothing usable was built yet: the first real size builds at once
            return
        }
        sizeBuffers()
        for p in store.particles {
            if p.report != nil { // an agent clamps, matching the step's bounce
                p.position.x = min(p.position.x, vol.width)
                p.position.y = min(p.position.y, vol.height)
                continue
            }
            if p.position.x > vol.width { p.position.x = p.position.x.truncatingRemainder(dividingBy: vol.width) }
            if p.position.y > vol.height { p.position.y = p.position.y.truncatingRemainder(dividingBy: vol.height) }
            if vol.depth > 0, p.position.z > vol.depth { p.position.z = p.position.z.truncatingRemainder(dividingBy: vol.depth) }
        }
        let soft = vol.width == built.width && vol.depth == built.depth
            && abs(vol.height - built.height) <= Self.softResizeBand
        rebuildPending = !soft // back inside the built volume cancels the wait
        rebuildDeadline = nil  // a newer event restarts it, from the next frame
    }

    private func newParticle(at position: Vec3? = nil) -> Particle {
        let vol = host.volume
        let size = (0.7 + rng() * 1.8) * options.particleSize
        let p = Particle(
            position: position ?? Vec3(
                rng() * vol.width,
                rng() * vol.height,
                vol.depth > 0 ? rng() * vol.depth : 0
            ),
            velocity: Vec3(
                (rng() - 0.5) * 0.25,
                (rng() - 0.5) * 0.18,
                vol.depth > 0 ? (rng() - 0.5) * 0.18 : 0
            ),
            mass: 1,
            heat: 0,
            size: size,
            gx: rng(),
            gy: rng(),
            gz: rng()
        )
        if options.firstClassMass { p.mass = size }
        return p
    }

    /// Round-robin the seeded records onto the base pool; weight scales mass + size.
    private func applySeed() {
        guard !seeded.isEmpty else { return }
        for (i, p) in store.particles.enumerated() {
            let atom = seeded[i % seeded.count]
            p.atom = atom
            if let w = atom.weight {
                let k = 0.6 + clamp(w, 0, 1) * 1.4
                p.size = (0.7 + 1.8 * 0.5) * k * options.particleSize
                if options.firstClassMass { p.mass = p.size }
            }
        }
    }

    // MARK: Loop

    private func start() {
        loopToken = host.scheduleFrame { [weak self] timestamp in
            self?.tick(at: timestamp)
        }
    }

    // MARK: Loop lifecycle (pause / resume — #605)

    /// Explicit pause — stop the display link, keep every bit of simulation state. Sticky: a
    /// host visibility resume never overrides it; only `resume()` does. Idempotent.
    func pause() {
        userPaused = true
        syncLoop()
    }

    /// Explicit resume — restart a paused loop (unless the host still reports hidden). Idempotent.
    func resume() {
        userPaused = false
        syncLoop()
    }

    /// The host's visibility seam fired — mirror `host.isHidden` into the presentation pause lane.
    private func visibilityChanged() {
        hostPaused = host.isHidden
        syncLoop()
    }

    /// The single loop reconciliation point: run ⟺ not destroyed ∧ not user-paused ∧ not host-paused.
    /// Idempotence lives here — a redundant pause/resume finds the loop already in the right state.
    private func syncLoop() {
        let shouldRun = !destroyed && !userPaused && !hostPaused
        if shouldRun {
            guard loopToken == nil else { return } // already running
            // No time-jump on resume: forget the pre-pause frame time so the first resumed frame
            // integrates at dt = 1 (the `?? 1` seed in tick), exactly like the field's first-ever
            // frame. (The 0.2…2 dt clamp would cap a stale gap anyway; this removes it entirely.)
            lastTimestamp = nil
            start()
        } else if let token = loopToken {
            host.cancelFrame(token)
            loopToken = nil
        }
    }

    private func tick(at timestamp: TimeInterval) {
        guard !host.isHidden else { return }
        if rebuildPending {
            if let deadline = rebuildDeadline {
                if timestamp >= deadline { build() }
            } else {
                rebuildDeadline = timestamp + Self.resizeRebuildWait
            }
        }
        if startTime == nil { startTime = timestamp }
        let vol = host.volume

        // env frame state
        env.volume = vol.size3
        env.t = Float(timestamp - startTime!)
        env.frameN += 1
        // Frame-rate-independent timestep (#434): the real frame interval normalized to a 60fps
        // baseline (≈1 at 60fps, ≈0.5 at 120fps), clamped so a long stall can't teleport matter.
        // Mirrors the JS core (field.ts). Still 0 under reduced motion — the integrator and the
        // `env.dt` gates read it as the "is the field animating" flag. Position alone is dt-scaled;
        // forces and friction stay per-frame by design (see applyForce / the integrator).
        let dtRaw = lastTimestamp.map { Float((timestamp - $0) * 60.0) } ?? 1
        let frameSeconds = clamp(dtRaw / 60, 0, 1) // wall time, for what decays even while motion is held
        lastTimestamp = timestamp
        // Effective motion budget (0..1) folds reduced-motion + policy. At 0 the field is frozen exactly
        // as reduced-motion; a partial budget scales displacement-per-second proportionally (a
        // maxMotionBudget: 0.5 field drifts at half speed). Reduced-motion always forces this to 0.
        let motion = effectiveMotion()
        env.dt = motion <= 0 ? 0 : clamp(dtRaw, 0.2, 2) * motion
        if motion > 0 {
            animT = env.t
        } else if !sparks.isEmpty {
            sparks.removeAll() // sparks in flight are motion: a held field shows none
        }
        scrollVel = scrollVel * 0.7 + abs(host.scrollY - lastScrollY) * 0.3
        lastScrollY = host.scrollY
        env.scrollV = scrollVel

        // travelling accent (§9): a hovered element's tint wins; otherwise, when mounted in a
        // scroll view, the accent traverses the palette journey by scroll position. With no scroll
        // range (the static native default) the journey is inert and `setAccent` holds.
        if let hoverAccent {
            accent += (hoverAccent - accent) * 0.08
        } else if host.scrollHeight > 0, !journey.isEmpty {
            let frac = clamp(host.scrollY / host.scrollHeight, 0, 1)
            accent += (sampleStops(journey, frac: frac) - accent) * 0.08
        }

        // formation easing (§7)
        easeFormation(&env.form, toward: formTarget)

        // refresh body geometry + visibility from the host (the read phase), and resolve
        // warp pairings (§22.3) into live relocate targets.
        //
        // Scroll body-centre tracking (JS #508, native audit #509): geometry is re-read from the
        // host EVERY frame, so a body's force-centre tracks a scroll/pan with zero staleness by
        // construction. The JS core measures only every 6th frame (getBoundingClientRect can force
        // synchronous layout — a DOM-only hazard) and therefore translates the cached centres by
        // the per-frame scroll delta between measures (`b.cy -= dScroll`, field.ts); native
        // worldBox reads don't force layout, so the per-frame read IS the fix here and a delta
        // shift would double-count the scroll already present in the fresh measure. If a measure
        // cadence/throttle is ever introduced, port the JS compensation with its contained guard
        // (scroll-invariant mounts must not be shifted). Pinned by ScrollTrackingTests.
        pruneDetachedBodies()
        for b in bodies {
            if let view = b.view, let box = host.worldBox(of: view) {
                b.box = box
                b.isVisible = boxVisible(box, in: vol)
            } else if let rect = b.rect { // programmatic body (addBody): sample its position closure
                let box = rect()
                b.box = box
                b.isVisible = boxVisible(box, in: vol)
            }
            if b.rect != nil { // `rect` reports the layout slot; the field's own offset goes on top
                b.box.center.x += b.motion.x
                b.box.center.y += b.motion.y
            }
            if b.authority == .dynamic {
                if let owned = b.owned { b.box.center = owned.position }
            } else {
                b.owned = nil
            }
            if let tag = b.pairTag { b.pairBody = bodies.first { $0 !== b && $0.identity?.id == tag } }
            if let pair = b.pairBody {
                b.warpTarget = pair.center
                b.warpHas = true
            } else {
                b.warpHas = false
            }
        }

        if env.dt != 0 {
            moveDynamicBodies(bodies, forces: registry.forces, env: env, particles: store.particles,
                              inertial: options.firstClassMass, reaction: options.reaction)
        }
        followSections(at: timestamp)

        // conserved attention (§2.4): one finite strength budget across the live bodies.
        if options.attention {
            let muls = attentionMuls(bodies.map { AttnInput(strength: $0.strength, on: $0.isEngaged) })
            for (i, b) in bodies.enumerated() { b.attn = muls[i] }
        } else {
            for b in bodies { b.attn = nil }
        }

        detectProximity()
        applyFocus()
        applyInteraction(seconds: frameSeconds)

        // charge induction (§20.10): charge/magnetism bodies polarize neutral matter.
        induceCharges(bodies: bodies, particles: store.particles)

        // resolve waveCenter:
        var resolvedCenter: Vec3? = nil
        if options.waveStyle == .circular {
            if let centerOption = options.waveCenter {
                switch centerOption {
                case .coordinate(let coord):
                    resolvedCenter = coord
                case .provider(let provider):
                    resolvedCenter = provider()
                }
            } else {
                if let starBody = bodies.first(where: { $0.tokens.contains("star") || $0.tokens.contains("vortex") }) {
                    resolvedCenter = starBody.center
                } else {
                    resolvedCenter = Vec3(vol.width / 2, vol.height / 2, 0)
                }
            }
        }

        // simulate
        store.reindex()
        // `Env.potential` is an OPT-IN service (the `fieldAt` precedent): present only while a body
        // actually declares `relief`, so registering a channel never couples it and the default path
        // is byte-identical. Decided from the live body list each frame.
        env.potential = bodies.contains { $0.tokens.contains("relief") }
            ? { [weak self] name in self?.potentialAt(name) ?? nil }
            : nil
        step(StepInput(store: store, bodies: bodies, env: env,
                       forces: registry.forces, conditions: registry.conditions,
                       waves: waves.isEmpty ? nil : waves,
                       waveStyle: options.waveStyle, waveCenter: resolvedCenter,
                       separation: options.separation, restingMotion: options.restingMotion))

        // capture / release edges for sink bodies (JS `updateCaptureEvents`, §22.5).
        updateCaptureEvents()

        flushHeld()

        // fire tick event + evaluate agent consumers after the force step.
        fire(FieldEventPayload(event: .tick))
        tickAgents()

        // write phase: auto-apply every bound projection (JS `applyBoundProjections`). READ-ONLY — it reads
        // the bound sources and writes to their targets; it never moves matter (the no-mutation guarantee).
        projections.applyBoundProjections()

        // flow focus: pull free matter toward the target (gain 0.6, the JS particle gain).
        if let flow {
            for p in store.particles where p.cap == nil {
                p.velocity += flowBias(at: p.position, focus: flow)
            }
        }

        // the bound↔free reservoir (§2.4): forces tear bound matter loose; calm free
        // matter heals back onto the lines, up to the build target.
        if !waves.isEmpty && env.dt != 0 {
            tearBoundByForces(bound: &bound, waves: waves, bodies: bodies, forces: registry.forces,
                              W: vol.width, H: vol.height, time: env.t) { self.env.spawn($0) }
            healWaves(store: store, bound: &bound, boundTarget: boundTarget, waves: waves,
                      W: vol.width, H: vol.height, time: env.t, rand: rng)
        }
        // bound riders drift along their wave, one step a frame, while the field may move
        // (the JS draw pass does the same: `p.progress += p.speed`, wrapped to 0…1).
        if env.dt != 0 {
            for i in bound.indices {
                var progress = bound[i].progress + bound[i].speed
                if progress > 1 { progress -= 1 } else if progress < 0 { progress += 1 }
                bound[i].progress = progress
            }
        }

        if env.dt != 0 { moveViews() }

        // advance the scalar grids (diffuse blur / wave leapfrog / memory decay).
        for g in grids.values { g.step() }

        // density heatmap (H1), when enabled.
        if options.heatmap {
            if heatmap == nil { heatmap = Heatmap(width: vol.width, height: vol.height) }
            heatmap!.update(particles: store.particles)
        }

        // spark decay (§23) — drift, damp, fade, drop.
        if !sparks.isEmpty {
            for i in sparks.indices {
                sparks[i].position += sparks[i].velocity
                sparks[i].velocity *= 0.92
                sparks[i].life -= 0.04
            }
            sparks.removeAll { $0.life <= 0 }
        }

        // feedback easing (§8) + measured thermodynamics + cross-boundary causality.
        for b in bodies where b.feedback {
            let target = feedbackTarget(count: b.count, engaged: b.isEngaged)
            b.d += (target - b.d) * 0.08
            if b.thermo != nil { b.metrics = thermoMetrics(b.thermo) }
        }
        if options.causality {
            let feedbackBodies = bodies.filter { $0.feedback }
            let deltas = spillover(feedbackBodies.map { SpillBody(d: $0.d, center: $0.center) })
            for (i, b) in feedbackBodies.enumerated() {
                emitFeedback(b, lit: clamp(b.d + deltas[i], 0, 1))
            }
        } else {
            for b in bodies where b.feedback { emitFeedback(b, lit: nil) }
        }
        lastTabNext = tabNextBody
        // a flare is published at full energy first, then decays; at the floor it gets one final 0.
        for b in bodies where b.feedback {
            guard let level = b.pulse else { continue }
            let next = pulseDecay(level, seconds: frameSeconds)
            b.pulse = level == 0 ? nil : next < PULSE_FLOOR ? 0 : next
        }

        for b in bodies { b.runTriggers() }

        // edge dynamics — strength rises while source is salient, decays idle; memory accretes.
        if !edges.isEmpty {
            let dt = Float(env.dt)
            for e in edges {
                guard let src = e.from else { continue }
                e.active = src.d > 0.08
                if e.active {
                    e.strength = min(1, e.strength + 1.5 * dt)
                    e.memory   = min(1, e.memory   + 0.2 * dt)
                } else {
                    e.strength = max(0, e.strength - 0.3 * dt)
                    // memory holds — no decay on idle
                }
            }
        }

        // hold the focused particle still (the dwell affordance).
        if let focused {
            focused.velocity = .zero
            focused.heat = 1
        }

        // Render — skipped while invisible; the sim stays live either way. The two surfaces gate
        // SEPARATELY (§13.7 as amended by Field Surfaces): `render: .none_` is signals-only for
        // MATTER, and the renderer's own `case .none_: break` already draws none of it, but a
        // declared overlay READING still draws. A field with no reading declared and `.none_` has
        // no renderer attached at all (FieldField), so this frame does nothing, exactly as before.
        if visible, options.render != .none_ || options.overlay.isActive, let renderer {
            let bodiesRef = bodies
            let forcesRef = registry.forces
            let envRef = env
            var frame = RenderFrame(
                particles: store.particles, bodies: bodies, accent: accent,
                mode: options.render, projection: host.projection, volume: vol,
                time: animT, waves: waves, waveStyle: options.waveStyle, waveCenter: resolvedCenter,
                bound: bound, sparks: sparks,
                heatmap: options.heatmap ? heatmap : nil,
                overlays: activeOverlays(),
                forceSampler: { forceAt(bodies: bodiesRef, forces: forcesRef, env: envRef, at: $0) },
                fieldSampler: { netField(bodies: bodiesRef, forces: forcesRef, at: $0) },
                flow: flow, threads: resolvedThreads(),
                particleShape: options.particleShape,
                particleGlow: options.particleGlow
            )
            frame.style = options.renderStyle(scrollY: host.scrollY, height: vol.height, velocityCap: env.c)
            renderer.render(frame: frame)
        }
    }

    /// Route a body's per-frame channels to the configured sink (Phase D3 seam) — the
    /// Swift counterpart of the CSS-variable write-back.
    private func emitFeedback(_ b: Body, lit: Float?) {
        var ch = FeedbackChannels()
        ch.density = b.d
        ch.load = sinkLoad(b)
        ch.lit = lit
        if let m = b.metrics {
            ch.entropy = m.entropy
            ch.coherence = m.coherence
            ch.temperature = m.temperature
        }
        if options.heatmap, let hm = heatmap {
            ch.heatmapDensity = hm.norm(at: b.center)
        }
        ch.pulse = b.pulse
        if b === tabNextBody { ch.next = 1 } else if b === lastTabNext { ch.next = 0 }
        b.channels = ch
        if let sink = options.feedbackSink, let view = b.view { sink(view, ch) }
        b.feedbackCallback?(ch)
    }

    private func activeOverlays() -> [OverlayMode] { options.overlay.activeModes }

    private func boxVisible(_ box: Box, in vol: FieldVolume) -> Bool {
        let mn = box.center - box.halfExtents
        let mx = box.center + box.halfExtents
        return mx.x > 0 && mn.x < vol.width && mx.y > 0 && mn.y < vol.height
    }

    private func sampleScroll() {
        // scroll velocity is sampled per-frame in tick(); the event keeps the loop honest.
    }

    // MARK: FieldHandle

    func scan() {
        let scanned = host.scanBodies()
        viewBacked = Set(scanned.filter { $0.view != nil }.map(ObjectIdentifier.init))
        bodies = scanned + programmaticBodies // view-less programmatic bodies survive a rescan
        for body in bodies {
            resolveIdentity(body) // key every body to a stable first-class identity
            guardSourceBudget(body)
        }
    }

    func rescan() { scan() }

    /// A scanned body is detached once its view has been deallocated or has left the hierarchy the
    /// host scans. Bodies with no view (programmatic `addBody`, authored boxes) never are.
    private func isDetached(_ b: Body) -> Bool {
        guard viewBacked.contains(ObjectIdentifier(b)) else { return false }
        guard let view = b.view else { return true }
        return !host.isAttached(view)
    }

    /// Drop detached bodies on the frame that sees them, so a removed view stops acting at once
    /// instead of pulling from its last box until the next `scan()`. Matter a dropped sink held is
    /// released, and edges and thread links to it go with it (a thread resolves its endpoints
    /// through `bodies`). Mirrors the JS `pruneDetachedBodies` (field.ts).
    private func pruneDetachedBodies() {
        let gone = bodies.filter(isDetached)
        guard !gone.isEmpty else { return }
        bodies.removeAll(where: isDetached)
        for b in gone {
            let key = ObjectIdentifier(b)
            viewBacked.remove(key)
            if b.accreted > 0 { _ = releaseCaptured(store.particles, from: b, rng: rng) }
            bodyData.removeValue(forKey: key)
            sinkArmed.removeValue(forKey: key)
            edges.removeAll { $0.from === b || $0.to === b }
            fire(FieldEventPayload(event: .bodyRemove, body: b))
        }
    }

    func readParticles(into out: inout [Float]) -> Int {
        let capN = out.count / 5 // stride 5: x, y, z, heat, size
        var w = 0
        for p in store.particles {
            if p.report != nil { continue } // an agent draws as its own object, not a swarm dot
            if w >= capN { break }
            let o = w * 5
            out[o]     = p.position.x
            out[o + 1] = p.position.y
            out[o + 2] = p.position.z // optional z lane; 0 in a flat field
            out[o + 3] = p.heat
            out[o + 4] = p.size
            w += 1
        }
        return w
    }

    func sampleScalar(at p: Vec3) -> Float { heatmap?.norm(at: p) ?? 0 }

    func sampleGradient(at p: Vec3) -> Vec3 { heatmap?.gradient(at: p) ?? .zero }

    func addField(_ name: String, _ sampler: @escaping (Float, Float) -> Float) -> FieldChannelHandle {
        fieldChannels[name] = sampler
        invalidatePotentials() // a channel registered AFTER a `relief` body was declared must couple
        return FieldChannelHandle(
            name: name,
            set: { [weak self] next in
                self?.fieldChannels[name] = next
                self?.invalidatePotentials() // the swap is live on the next force pass
            },
            remove: { [weak self] in
                guard let self else { return }
                self.fieldChannels[name] = nil
                // Drop the raster with the channel. Without this the held cells outlive the channel
                // and `relief` keeps transporting matter down terrain the host has withdrawn.
                self.grids[self.potentialKey(name)] = nil
                self.potentialStamp[self.potentialKey(name)] = nil
                self.invalidatePotentials()
            }
        )
    }

    // MARK: - Declared potentials (#443)

    private func potentialKey(_ name: String) -> String { "potential:\(name)" }
    private func invalidatePotentials() { channelEpoch += 1 }

    /// The held raster of a declared potential, refilled when the channel it came from has changed.
    /// nil for a channel that was never registered or has been removed — which is what makes `relief`
    /// a pure no-op rather than a reader of stale state.
    func potentialAt(_ name: String) -> (any ScalarGrid)? {
        guard let sampler = fieldChannels[name] else { return nil }
        let key = potentialKey(name)
        let g: ScalarGridImpl
        if let existing = grids[key] {
            g = existing
        } else {
            let vol = host.volume
            g = ScalarGridImpl(width: vol.width, height: vol.height, mode: .held)
            grids[key] = g
            potentialStamp[key] = -1
        }
        if potentialStamp[key] != channelEpoch {
            g.fillFrom(sampler) // non-finite samples are clamped to 0 inside fillFrom, at the boundary
            potentialStamp[key] = channelEpoch
        }
        return g
    }

    func sampleField(_ name: String, _ x: Float, _ y: Float) -> Float {
        fieldChannels[name]?(x, y) ?? 0
    }

    func addBody(_ spec: BodySpec) -> BodyHandle {
        let body = spec.makeBody()
        body.isVisible = boxVisible(body.box, in: host.volume)
        resolveIdentity(body) // a supplied identity wins; else derives body-N
        guardSourceBudget(body)
        if let data = spec.data { bodyData[ObjectIdentifier(body)] = data } // for snapshot(_:) readback
        programmaticBodies.append(body)
        bodies.append(body) // live this frame, before the next scan() re-merges it
        fire(FieldEventPayload(event: .bodyAdd, body: body))
        return BodyHandle(
            data: spec.data,
            set: { [weak body] p in
                guard let body else { return }
                if let s = p.strength { body.strength = s }
                if let r = p.range { body.range = r }
                if let sp = p.spin { body.spin = sp }
                if let a = p.angle { let r = a * .pi / 180; body.heading = Vec3(cos(r), sin(r), 0) }
                if let c = p.color { body.tint = c }
                if let on = p.engaged { body.isEngaged = on }
            },
            remove: { [weak self, weak body] in
                guard let self, let body else { return }
                self.programmaticBodies.removeAll { $0 === body }
                self.settle(body)
                self.bodies.removeAll { $0 === body }
                self.bodyData.removeValue(forKey: ObjectIdentifier(body)) // release the carried data slot
                self.sinkArmed.removeValue(forKey: ObjectIdentifier(body)) // and its capture-edge state
                // drop any edges whose endpoint was this body
                self.edges.removeAll { $0.from === body || $0.to === body }
                self.fire(FieldEventPayload(event: .bodyRemove, body: body))
            },
            bodyRef: { [weak body] in body },
            load: { [weak body] in guard let body else { return 0 }; return sinkLoad(body) },
            drain: { [weak body] in
                guard let body else { return 0 }
                let v = body.accreted; body.accreted = 0; return v
            }
        )
    }

    func addEdge(_ from: BodyHandle, _ to: BodyHandle,
                 type: String, strength: Float, direction: EdgeDirection) -> EdgeHandle {
        guard let fromBody = from.bodyRef() as? Body,
              let toBody = to.bodyRef() as? Body else { return EdgeHandle(set: { _, _ in }, remove: {}) }
        let edge = RelationshipEdge(from: fromBody, fromData: from.data,
                                    to: toBody, toData: to.data,
                                    type: type, strength: strength, direction: direction)
        edges.append(edge)
        return EdgeHandle(
            set: { [weak edge] newStrength, newType in
                guard let edge else { return }
                if let s = newStrength { edge.strength = s }
                if let t = newType { edge.type = t }
            },
            remove: { [weak self, weak edge] in
                guard let self, let edge else { return }
                self.edges.removeAll { $0 === edge }
            }
        )
    }

    func readEdges() -> [EdgeRecord] {
        // purge stale edges (either endpoint was removed)
        edges.removeAll { $0.from == nil || $0.to == nil }
        return edges.map { e in
            EdgeRecord(from: e.fromData, to: e.toData,
                       type: e.type, strength: e.strength,
                       memory: e.memory, active: e.active, direction: e.direction)
        }
    }

    func setAccent(_ hex: String) {
        options.accent = hex
        accent = hexToRgb(hex)
    }

    func setPalette(_ palette: [String]) {
        options.palette = palette
        journey = Self.buildJourney(palette: palette, accent: accent)
        if let first = journey.first { accent = first } // adopt the new journey's first stop (JS parity)
    }

    /// The hover-driven accent override (§9): pass a hex to pin the travelling accent to a focused
    /// element's tint, or `nil` to release it back to the scroll journey.
    func setHoverAccent(_ hex: String?) { hoverAccent = hex.map(hexToRgb) }

    /// The palette stops the travelling accent traverses — the named/explicit palette, or the
    /// default cool→warm sweep seeded from the base accent.
    private static func buildJourney(palette: [String]?, accent: RGB) -> [RGB] {
        if let palette, !palette.isEmpty { return palette.map(hexToRgb) }
        return [accent, COOL, WARM]
    }
    func setRender(_ mode: RenderMode)   { options.render = mode }

    func setOverlay(_ input: OverlayInput) {
        options.overlay = input
    }

    func setFormation(_ name: String) {
        if let def = formation(named: name) {
            // `ambient` carries the two DECLARED dials (JS #978); other formations keep authored presets.
            formTarget = name == "ambient" ? ambientForm : def.preset
            formationName = name // query() reports this as each body's activeFormations
        }
    }

    func setWaveStyle(_ style: WaveStyle) { options.waveStyle = style }
    func setWaveCenter(_ center: WaveCenter?) { options.waveCenter = center }
    func setSeparation(_ strength: Float) { options.separation = strength }

    func setAttention(_ on: Bool) { options.attention = on }
    func setCausality(_ on: Bool) { options.causality = on }
    func setHeatmap(_ on: Bool)   { options.heatmap = on }

    /// Glowing connectors (§10): store the links; they're resolved to live body positions and
    /// drawn (with travelling pulses) each frame. `nil` clears them.
    func threads(_ list: [ThreadLink]?) { threadLinks = list ?? [] }

    /// Resolve each link's view endpoints to the current centers of their bodies — the segments
    /// the renderer draws. A link whose endpoints aren't both live bodies this frame is dropped.
    private func resolvedThreads() -> [ThreadSegment] {
        guard !threadLinks.isEmpty else { return [] }
        return threadLinks.compactMap { link in
            guard let a = bodies.first(where: { $0.view === link.a })?.center,
                  let b = bodies.first(where: { $0.view === link.b })?.center else { return nil }
            return ThreadSegment(a: a, b: b, color: link.color)
        }
    }

    /// Discrete one-shot: shove + heat nearby matter, optionally tint it (§11).
    func burst(at position: Vec3, color: String? = nil) {
        let R: Float = 160
        for q in store.particles {
            let (dv, heat) = burstImpulse(delta: q.position - position, r: R)
            if heat == 0 { continue }
            q.velocity += dv
            q.heat = max(q.heat, heat)
            if let color { q.color = color } // carried pigment (§20.8)
        }
        // detach nearby bound matter so the shock is actually felt (§2.4)
        let vol = host.volume
        tearBoundNear(bound: &bound, waves: waves, center: position, radius: R,
                      W: vol.width, H: vol.height, time: animT) { self.env.spawn($0) }
        spawnSpark(at: position, power: 2, color: color) // a visible pop at the blast (§23)
    }

    /// Place or move the flow focus (§flowTo) — retarget every frame to follow a path.
    func flowTo(_ position: Vec3, strength: Float? = nil) {
        flow = makeFlowFocus(at: position, strength: strength)
    }

    func pointer(_ position: Vec3, _ options: PointerOptions?) {
        // The sample clock is the event's, not the simulation's: a wake needs a real interval.
        let now = options?.at ?? self.options.now?() ?? ProcessInfo.processInfo.systemUptime
        pointerBox = Box(center: position, halfExtents: Vec3(0.5, 0.5, 0)) // its reach is `range`, not its size
        if pointerState == nil {
            pointerState = PointerState(x: position.x, y: position.y,
                                        radius: options?.radius, strength: options?.strength)
        } else {
            if let r = options?.radius, r > 0 { pointerState?.radius = r }
            if let s = options?.strength { pointerState?.strength = s }
            pointerState?.track(x: position.x, y: position.y, seconds: Float(now - lastPointerAt))
        }
        lastPointerAt = now
        if let pointerBody {
            pointerBody.set(strength: options?.bodyStrength, range: options?.bodyRange)
        } else {
            pointerBody = addBody(BodySpec(
                tokens: options?.tokens ?? ["repel"], strength: options?.bodyStrength ?? 1,
                range: options?.bodyRange ?? 160, identity: FieldBodyIdentity(id: "pointer"),
                rect: { [weak self] in self?.pointerBox ?? Box(center: .zero, halfExtents: .zero) }))
        }
    }

    func clearPointer() {
        pointerBody?.remove()
        pointerBody = nil
        pointerState = nil
    }

    func pulse(_ body: BodyHandle, energy: Float) {
        guard let b = body.bodyRef() as? Body, bodies.contains(where: { $0 === b }) else { return }
        b.pulse = pulseAdd(b.pulse ?? 0, energy)
    }

    func pulse(view: AnyObject, energy: Float) {
        for b in bodies where b.view === view { b.pulse = pulseAdd(b.pulse ?? 0, energy) }
    }

    func fling(_ body: BodyHandle, velocity: Vec3) {
        guard let b = body.bodyRef() as? Body, bodies.contains(where: { $0 === b }) else { return }
        fling(b, velocity)
    }

    func fling(view: AnyObject, velocity: Vec3) {
        for b in bodies where b.view === view { fling(b, velocity) }
    }

    private func fling(_ b: Body, _ velocity: Vec3) {
        guard b.move != nil, !b.isDocked else { return }
        (b.offset.vx, b.offset.vy) = flingVelocity(velocity.x, velocity.y)
    }

    func navigate(to goal: Vec3, obstacles: [NavObstacle], cell: Float?) {
        let vol = host.volume
        var grid = NavGrid(width: vol.width, height: vol.height, obstacles: obstacles, cell: cell)
        grid.setGoal(x: goal.x, y: goal.y)
        env.nav = grid
    }

    func clearNavigation() { env.nav = nil }

    func focus(_ target: FieldBodyIdentity, _ input: FocusInput) {
        guard let e = focusLedger.deposit(target, input, now: env.t, frame: env.frameN) else { return }
        hold(FieldEventPayload(event: .focus, focus: e), key: "\(e.target)\u{0}\(e.source.rawValue)")
    }

    func focusState(_ options: FocusReadOptions) -> FocusState {
        focusLedger.state(options, now: env.t, frame: env.frameN)
    }

    func clearFlow() {
        flow = nil
    }

    func seed(_ atoms: [AtomPayload]) {
        seeded = atoms
        applySeed()
    }

    func atomAt(_ position: Vec3) -> AtomPayload? {
        nearestSeeded(to: position)?.atom
    }

    func focusAt(_ position: Vec3) -> AtomPayload? {
        guard let p = nearestSeeded(to: position) else {
            clearFocus()
            return nil
        }
        focused = p
        p.velocity = .zero
        p.heat = 1
        return p.atom
    }

    func clearFocus() {
        focused = nil
    }

    private func nearestSeeded(to position: Vec3) -> Particle? {
        var best: Particle?
        var bestD: Float = 24 * 24
        for p in store.particles where p.atom != nil {
            let d2 = simd_length_squared(p.position - position)
            if d2 < bestD {
                bestD = d2
                best = p
            }
        }
        return best
    }

    func particleCount() -> Int { store.size }

    func energy() -> EnergyReport { energyReport(store.particles) }

    func scrollV() -> Float { scrollVel }

    func readParticleIds(into out: inout [Int]) -> Int {
        let parts = store.particles.filter { $0.report == nil } // agents excluded, as in readParticles
        let n = min(parts.count, out.count)
        for i in 0..<n { out[i] = parts[i].id }
        return parts.count
    }

    func readParticleChannels(_ names: [String], into out: inout [Float]) -> Int {
        let parts = store.particles.filter { $0.report == nil } // agents excluded, as in readParticles
        let stride = names.count
        for i in 0..<parts.count {
            let base = i * stride
            guard base + stride <= out.count else { return parts.count }
            for (j, name) in names.enumerated() {
                out[base + j] = grid(name).sample(at: parts[i].position)
            }
        }
        return parts.count
    }

    func sample(x: Float, y: Float) -> Vec3 {
        forceAt(bodies: bodies, forces: registry.forces, env: env, at: Vec3(x, y, 0))
    }

    /// The `captured` / `released` bus events for `sink` bodies — the JS `updateCaptureEvents` mirror.
    /// `captured` fires on the rising edge of accreting (count = what is held now, remembered as the
    /// peak); `released` fires on the falling edge (count = that peak). A supernova fires `released`
    /// directly from the release callback with the ejected count, and disarms the edge.
    private func updateCaptureEvents() {
        for b in bodies where b.isVisible && b.tokens.contains("sink") {
            let key = ObjectIdentifier(b)
            let edge = captureEdge(prevArmed: sinkArmed[key] != nil, accreting: b.accreted > 0)
            switch edge.fire {
            case .captured?:
                sinkArmed[key] = b.accreted
                fire(FieldEventPayload(event: .captured, body: b, count: b.accreted))
            case .released?:
                let peak = sinkArmed.removeValue(forKey: key) ?? 0
                fire(FieldEventPayload(event: .released, body: b, count: peak))
            case nil:
                break
            }
        }
    }

    @discardableResult
    func on(_ event: FieldEvent, _ handler: @escaping (FieldEventPayload) -> Void) -> Subscription {
        let id = UUID()
        listeners[event, default: []].append((id: id, fn: handler))
        return Subscription { [weak self] in
            self?.listeners[event]?.removeAll { $0.id == id }
        }
    }

    func registerOverlay(_ key: String, _ renderer: any OverlayRenderer) { _overlayRegistry[key] = renderer }
    func removeOverlay(_ key: String) { _overlayRegistry.removeValue(forKey: key) }
    var overlayRegistry: [String: any OverlayRenderer] { _overlayRegistry }

    @discardableResult
    func addAgent(_ spec: AgentSpec) -> AgentHandle {
        if let p = spec.particle { // driven: it lives in the pool and the step moves it
            store.add(p)
            return AgentHandle(spec: spec) { [weak self] in self?.store.remove(p) }
        }
        let id = UUID()
        agentEntries.append((id: id, spec: spec))
        return AgentHandle(spec: spec) { [weak self] in
            self?.agentEntries.removeAll { $0.id == id }
        }
    }

    // ── scalar grid ───────────────────────────────────────────────────────────────────

    func grid(_ name: String) -> any ScalarGrid {
        if let g = grids[name] { return g }
        let vol = host.volume
        let mode: GridMode = name.hasPrefix("wave") ? .wave : name.hasPrefix("memory") ? .memory : name.hasPrefix("potential:") ? .held : .diffuse
        let g = ScalarGridImpl(width: vol.width, height: vol.height, mode: mode)
        grids[name] = g
        return g
    }

    // ── visual tuning ─────────────────────────────────────────────────────────────────

    func setBackground(_ hex: String?) { options.background = hex }
    func setDprCap(_ cap: Float) { options.dprCap = cap }
    func setQualityTier(_ tier: Int) { options.qualityTier = tier }

    func setVisible(_ on: Bool) { visible = on }

    // ── policy (substrate — JS #892) ────────────────────────────────────────
    var policy: FieldPolicy { fieldPolicy }

    func setPolicy(_ policy: FieldPolicy) {
        // REPLACE (not merge): the field runs exactly the policy handed in. Reduced-motion still wins in
        // effectiveMotion(), so this can never raise motion above the accessibility clamp.
        fieldPolicy = policy
    }

    // ── agent permissions (substrate — JS #894) ─────────────────────────────
    func forAgent(_ options: AgentViewOptions) -> any AgentFieldView {
        // A read-only, capability-scoped facade over THIS live field. Agent-readable is not
        // agent-writable — the returned view exposes no mutators. Whether the future agentRead budget is
        // 0 closes the surface entirely; the 0 boundary is wired, the fractional gradient is declared.
        let budgetOpen: Bool = {
            if let b = fieldPolicy.budgets?.agentRead { return b > 0 }
            return true
        }()
        // #915: the fractional gradient. `nil` reads as the whole field (1).
        let share: Float = fieldPolicy.budgets?.agentRead ?? 1
        return ScopedAgentView(engine: self,
                               capabilities: options.capabilities,
                               redactions: options.redactions,
                               budgetOpen: budgetOpen,
                               agentReadShare: share)
    }

    // ── substrate READ API: query (JS #837 / critical-path 02) ───────────────
    func query(_ q: FieldQuery? = nil) -> FieldQueryResult {
        let query = q ?? FieldQuery()
        let at = query.at
        let local = at != nil

        // Resolve the region + local test (mirror of the JS/Kotlin point/rect/global branches).
        let region: FieldRect?
        let inRegion: (Body) -> Bool
        switch at {
        case let .rect(x, y, width, height):
            region = FieldRect(x: x, y: y, width: width, height: height)
            inRegion = { b in
                let c = b.center
                return c.x >= x && c.x <= x + width && c.y >= y && c.y <= y + height
            }
        case let .point(x, y, radius):
            region = FieldRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2)
            inRegion = { b in
                let c = b.center
                return hypot(c.x - x, c.y - y) <= radius
            }
        case nil:
            region = nil
            inRegion = { _ in true }
        }

        // Default include set: bodies + metrics + relationships, plus influences for a local query.
        let want: Set<FieldQueryInclude> = query.include ?? (local
            ? [.bodies, .metrics, .relationships, .influences]
            : [.bodies, .metrics, .relationships])

        let matched = bodies.filter(inRegion)

        let bodyReadings: [FieldBodyReading] = want.contains(.bodies) ? matched.map { b in
            let identity = resolveIdentity(b)
            let c = b.center
            return FieldBodyReading(
                id: identity.id,
                identity: identity,
                rect: FieldRect(x: c.x - b.box.hw, y: c.y - b.box.hh, width: b.box.hw * 2, height: b.box.hh * 2),
                tokens: b.tokens,
                metrics: bodyMetrics(b),
                // The port has no measured field-dimension lane yet — empty, matching the JS field name.
                dimensions: [:],
                activeFormations: [formationName],
                authority: b.authority.rawValue
            )
        } : []

        var metrics: [String: Float] = [:]
        if want.contains(.metrics) {
            metrics["particles"] = Float(particleCount())
            metrics["bodies"] = Float(matched.count)
            if !matched.isEmpty {
                let sumD = matched.reduce(Float(0)) { $0 + $1.d }
                metrics["meanDensity"] = sumD / Float(matched.count)
            }
        }

        let relationships: [FieldRelationshipReading] = want.contains(.relationships) ? edges.compactMap { e in
            guard let from = e.from, let to = e.to else { return nil } // skip edges whose endpoint was removed
            // A local query keeps only edges touching the region (JS: `inRegion(from) || inRegion(to)`).
            if local, !(inRegion(from) || inRegion(to)) { return nil }
            return FieldRelationshipReading(
                from: resolveIdentity(from).id,
                to: resolveIdentity(to).id,
                type: e.type,
                strength: e.strength,
                memory: e.memory,
                active: e.active,
                causal: e.active
            )
        } : []

        // Influences: per-force attribution at the query point. The port has no impulse accumulator yet,
        // so this is empty-for-now (the field name mirrors JS `influences` so the shape stays identical).
        let influences: [FieldInfluenceReading] = []

        return FieldQueryResult(
            query: query,
            frame: env.frameN,
            time: env.t,
            region: region,
            bodies: bodyReadings,
            metrics: metrics,
            relationships: relationships,
            influences: influences,
            // The projections registered on the field (metadata only) — JS `query().projections`.
            projections: projections.list(),
            lens: nil
        )
    }

    // MARK: Substrate READ API — snapshot (JS critical-path 03)

    func snapshot(_ opts: FieldSnapshotOptions? = nil) -> FieldSnapshot {
        let flags = resolveSnapshotFlags(opts ?? FieldSnapshotOptions())
        // Privacy gate (TIGHTEST-wins): caller opted in AND the runtime policy permits body data.
        let includeData = flags.includeData && policyPermitsBodyData()

        let bodySnaps: [FieldBodySnapshot] = bodies.map { b in
            let identity = resolveIdentity(b)
            let c = b.center
            return FieldBodySnapshot(
                id: identity.id,
                identity: identity,
                authority: b.authority.rawValue,
                rect: FieldRect(x: c.x - b.box.hw, y: c.y - b.box.hh, width: b.box.hw * 2, height: b.box.hh * 2),
                position: Vec3(c.x, c.y, 0),
                tokens: b.tokens,
                metrics: bodyMetrics(b),
                // The port has no measured field-dimension lane yet — empty, matching the JS field name.
                dimensions: [:],
                // Withheld by default: included only when the caller opted in AND the policy permits.
                data: includeData ? dataOf(b) : nil
            )
        }

        let relationships: [FieldRelationshipReading] = flags.includeRelationships ? edges.compactMap { e in
            guard let from = e.from, let to = e.to else { return nil } // skip edges whose endpoint was removed
            return FieldRelationshipReading(
                from: resolveIdentity(from).id,
                to: resolveIdentity(to).id,
                type: e.type,
                strength: e.strength,
                memory: e.memory,
                active: e.active,
                causal: e.active
            )
        } : []

        var metrics: [String: Float] = [
            "particles": Float(particleCount()),
            "bodies": Float(bodies.count),
        ]
        if !bodies.isEmpty {
            let sumD = bodies.reduce(Float(0)) { $0 + $1.d }
            metrics["meanDensity"] = sumD / Float(bodies.count)
        }

        let snap = FieldSnapshot(
            id: "snap-\(env.frameN)-\(snapSeq)",
            createdAt: env.t,           // the FIELD clock, not wall time — deterministic
            frame: env.frameN,
            version: FIELD_VERSION,
            formations: [formationName],
            bodies: bodySnaps,
            relationships: relationships,
            metrics: metrics,
            // influences: no impulse accumulator in the port yet — empty, matching the JS field name.
            influences: [],
            // The projections registered on the field at capture (metadata only) — JS `snapshot().projections`.
            projections: projections.list()
        )
        snapSeq += 1
        return snap
    }

    // Substrate READ API — diff (JS critical-path 03). PURE comparison of two snapshots; needs no field
    // state, so it just delegates to the free function (which owns the per-lane comparison semantics).
    func diff(_ a: FieldSnapshot, _ b: FieldSnapshot) -> FieldDiff { diffFieldSnapshots(a, b) }

    // Substrate READ API — replay (JS critical-path 03 phase 2). PURE narration of the diff; needs no field
    // state, so it just delegates to the free function (which owns the step ordering + phrasing).
    func replay(_ a: FieldSnapshot, _ b: FieldSnapshot, _ opts: ReplayOptions) -> CausalReplay {
        replayFieldSnapshots(a, b, opts)
    }

    func destroy() {
        destroyed = true // a late resume() must never resurrect the loop
        rebuildPending = false
        if let token = loopToken { host.cancelFrame(token) }
        loopToken = nil
        for unsub in unsubscribers { unsub() }
        for b in bodies where b.move != nil { settle(b) }
        unsubscribers.removeAll()
        store.clear()
        sparks.removeAll()
        bound.removeAll()
        grids.removeAll()
        host.release()
    }
}

// MARK: - ScopedAgentView (substrate — JS #894)

/// The concrete read-only, capability-scoped facade returned by `FieldEngine.forAgent`. Holds a weak
/// reference to the live engine and tightens each reading to the granted ``AgentCapability`` set. It has
/// no mutation surface — *agent-readable is not agent-writable*. Mirrors the shape of the JS agent view;
/// the query/snapshot/replay members grow onto it when those Swift read surfaces land (see
/// `AgentFieldView`).
final class ScopedAgentView: AgentFieldView {
    private weak var engine: FieldEngine?
    let capabilities: Set<AgentCapability>
    let redactions: [String]
    private let budgetOpen: Bool

    /// #915 — the share of the body population this view may consume (1 = the whole field).
    let agentReadShare: Float

    init(engine: FieldEngine, capabilities: Set<AgentCapability>, redactions: [String], budgetOpen: Bool,
         agentReadShare: Float = 1) {
        self.engine = engine
        self.capabilities = capabilities
        self.redactions = redactions
        self.budgetOpen = budgetOpen
        self.agentReadShare = agentReadShare
    }

    // Shape is the base grant — always readable.
    func particleCount() -> Int { engine?.particleCount() ?? 0 }
    func energy() -> EnergyReport { engine?.energy() ?? EnergyReport(kinetic: 0, thermal: 0, total: 0, count: 0) }

    // The relationship graph is stripped unless `read:relationships` is granted (and the agentRead
    // budget isn't pinned to 0). Tighten-only: caps can narrow this reading, never widen it.
    func readEdges() -> [EdgeRecord] {
        guard budgetOpen, capabilities.contains(.relationships) else { return [] }
        // #915: an `EdgeRecord` names its endpoints by the body's opaque `data`, not by identity, so a
        // partial read has NO KEY to filter it on — there is no honest way to return "the share of the
        // edges whose endpoints you may see". Tighten-only therefore closes the lane outright under a
        // fractional budget; the endpoint-filtered graph is still available through `snapshot()`, whose
        // relationship readings are keyed by id. Giving EdgeRecord real ids would lift this.
        guard !(agentReadShare < 1) else { return [] }
        return engine?.readEdges() ?? []
    }

    // `read:snapshots` gates the CAPTURE SURFACE itself — not a lane within a reading. Without it there is
    // nothing to tighten: the call is CLOSED (nil), not emptied, because an empty capture is
    // indistinguishable from an empty field. With it, the per-lane caps still narrow what the capture
    // holds, and a closed agentRead budget pins it to the most-restricted profile (mirrors JS).
    func snapshot(_ opts: FieldSnapshotOptions? = nil) -> FieldSnapshot? {
        guard capabilities.contains(.snapshots), let engine else { return nil }
        guard budgetOpen else { return engine.snapshot(FieldSnapshotOptions(profile: .public_)) }
        var snap = engine.snapshot(scopeSnapshotOptions(opts, capabilities: capabilities))
        // #915: narrow the capture to the admitted share. Edges survive only when EVERY body they name
        // does — a relationship or influence naming a withheld body is itself a disclosure of that body.
        if agentReadShare < 1 {
            var kept = Set<String>()
            for b in snap.bodies where AgentReadShare.admits(b.id, share: agentReadShare) { kept.insert(b.id) }
            snap.bodies = snap.bodies.filter { kept.contains($0.id) }
            snap.relationships = snap.relationships.filter { kept.contains($0.from) && kept.contains($0.to) }
            snap.influences = snap.influences.filter {
                kept.contains($0.source) && ($0.target == nil || kept.contains($0.target!))
            }
        }
        return snap
    }

    // `read:focus` gates the digest: it names who is attending. Closed without the grant, empty when the
    // agentRead budget is 0.
    func focusState(_ options: FocusReadOptions) -> FocusState? {
        guard capabilities.contains(.focus), let engine else { return nil }
        let state = engine.focusState(options)
        return budgetOpen ? state : FocusState(frame: state.frame, time: state.time, entries: [])
    }
}
