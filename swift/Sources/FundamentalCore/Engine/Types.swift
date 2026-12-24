import Foundation
#if canImport(simd)
import simd
#endif

// MARK: - Agent kinds

public enum AgentKind: Sendable {
    case particle
    case element
    case eventSink
}

// MARK: - Particle  (§3.2, §21)

/// A free particle — the lightest agent.
///
/// A reference type, deliberately: the integrator mutates particles through neighbour
/// lists (`collide` exchanges momentum with `q` directly, exactly as the JS engine does),
/// and capture (`cap`) is an identity relationship. All positions/velocities are 3D;
/// on 2D platforms z stays 0.
public final class Particle {
    public var position: Vec3
    public var velocity: Vec3
    /// Inertial mass — 1 = nominal (§21). Under first-class mass ∝ size.
    public var mass: Float
    /// ∈ [0,1]; drives color (toward accent), size, and glow (§2.2).
    public var heat: Float
    /// Render-radius basis.
    public var size: Float
    /// The sink/blackhole body holding this particle, or nil (§6.9).
    public weak var cap: Body?

    /// Stable per-particle scatter target fractions, for the `spread` formation (§7).
    public var gx: Float
    public var gy: Float
    public var gz: Float

    // Extended-force attributes (§20)
    /// Frames-to-live for mortal (spawned) matter; nil = immortal (the conserved base field).
    public var age: Float?
    /// Signed charge q, for `charge` / `magnetism` (§20.10).
    public var charge: Float?
    /// Species tag, for `hunt` (§20.3).
    public var species: Int?
    /// Carried pigment, conserved color transport (§20.8).
    public var color: String?
    /// Opaque data record bound by `FieldHandle.seed`.
    public var atom: AtomPayload?
    /// Stable integer ID assigned at pool creation (assigned by `FieldStore.add`).
    /// Survives re-binding; mirrors JS `readParticleIds`. Default 0 until the store assigns it.
    public var id: Int = 0
    /// Stored acceleration a(t) from the previous step's force pass — the velocity-Verlet lane
    /// (JS `Particle.ax/ay/az`, #659). Nil until the opt-in ``IntegratorMode/velocityVerlet``
    /// integrator materializes it (the same only-when-engaged discipline as the JS optional z
    /// lane); the default engine never touches it.
    public var accel: Vec3?
    /// Set on a driven agent (``AgentSpec/init(at:mass:maxSpeed:species:navigate:report:)``) and called
    /// after each step. Its presence marks an agent: it skips the ambient drift, bounces off the field
    /// edge instead of wrapping, and is left out of the particle readouts. Mirrors JS `Particle.report`.
    public var report: ((Particle) -> Void)?
    /// An agent's top speed, points per frame. nil = uncapped.
    public var maxSpeed: Float?
    /// An agent's steering gain along ``Env/nav``. nil = it does not navigate.
    public var navGain: Float?

    public init(
        position: Vec3 = .zero,
        velocity: Vec3 = .zero,
        mass: Float = 1,
        heat: Float = 0,
        size: Float = 1,
        gx: Float = 0.5,
        gy: Float = 0.5,
        gz: Float = 0.5
    ) {
        self.position = position
        self.velocity = velocity
        self.mass = mass
        self.heat = heat
        self.size = size
        self.gx = gx
        self.gy = gy
        self.gz = gz
    }
}

/// Opaque data record bindable to a particle via `FieldHandle.seed`.
/// `weight` (0..1) scales that particle's mass + size.
public struct AtomPayload: Sendable {
    public var weight: Float?
    public var payload: [String: any Sendable]

    public init(weight: Float? = nil, payload: [String: any Sendable] = [:]) {
        self.weight = weight
        self.payload = payload
    }
}

// MARK: - Body  (§3.1)

/// A registered view acting as a force source.
/// Parsed from platform-specific attribute equivalents; runtime fields refreshed each scan/frame.
public final class Body {
    // ── identity ────────────────────────────────────────────────────────────
    /// FIRST-CLASS IDENTITY (see ``FieldBodyIdentity``, JS #884). Supplied via `addBody`'s spec or the
    /// `identify` field option, else lazily DERIVED and cached the first time the body is keyed. Once
    /// resolved it is stable for the body's life; snapshots/diff/replay/relationships key on `identity.id`.
    public var identity: FieldBodyIdentity?
    /// Opaque platform reference (UIView, NSView, Entity…). Weak to avoid retain cycles.
    public weak var view: AnyObject?
    /// Space-joined force ids (they compose, §4).
    public var tokens: [String]
    /// Memoized token classification (filled lazily by the integrator).
    public var classified: ClassifiedTokens?
    /// Per-frame position source for a view-less **programmatic** body (`FieldHandle.addBody`). When
    /// set, the read phase samples it each frame into `box` (the non-DOM analog of `host.worldBox`).
    public var rect: (() -> Box)?

    // ── field parameters ────────────────────────────────────────────────────
    public var strength: Float
    public var range: Float
    /// Capture radius: the horizon `sink` absorbs within, the throat `warp` transports through.
    /// Defaults to 10 here and on Kotlin; a JS body defaults to 64. The difference is deliberate and
    /// pinned (#1177): moving it would change every native sink that never set one.
    public var absorbR: Float
    /// Load at which a `sink` releases what it holds. Defaults to 30 here; a JS body defaults to 60.
    public var capacity: Float
    public var spin: Float
    /// Heading in 3D — the dipole axis, orbit axis, jet direction.
    public var heading: Vec3
    public var when: String
    public var feedback: Bool
    /// Per-frame callback for view-less programmatic bodies — the Swift counterpart of
    /// JS `BodySpec.onFeedback`. Fires from `emitFeedback` even when `view` is nil.
    public var feedbackCallback: ((FeedbackChannels) -> Void)?
    public var tint: String?
    /// Shaped source: forces reference the nearest point on the box, not its centre.
    public var shaped: Bool
    /// `data-potential` (#443) — the name of the `addField` channel this body admits as a scalar
    /// POTENTIAL Φ, read by `relief` as downhill transport (−∇Φ). nil ⇒ `"height"`. `spin` selects
    /// the sign: ≥ 0 (default) moves matter DOWN the potential, < 0 moves it up. Only read by
    /// `relief`. An optional stored property, so every existing `Body(...)` call site is unchanged.
    public var potential: String?

    // Warp / wormhole (§22.3)
    /// `data-pair`: the `identity.id` of the partner throat. The engine resolves it into `pairBody`
    /// each frame, so the partner may be registered later or replaced. `pairBody` set directly, with
    /// no tag, is left alone.
    public var pairTag: String?
    public var twist: Float?
    public var warpScale: Float?

    // Source budget (§20)
    public var life: Float?
    public var sourceCap: Int?
    /// Declares that this source's emission is bounded by something the engine cannot see (a `sink`
    /// that eats it, an app-side stop). `life` or `sourceCap` declares a budget too. A source body
    /// with none of the three gets the default budget: see ``guardSourceBudget(_:)``.
    public var budgeted: Bool
    public var screenMin: Float?

    // Matter tagging (JS #444) and coupling (JS #711)
    /// `data-species`: stamped on the matter this body emits.
    public var species: Int?
    /// `data-affects`: when set, this body's forces act only on matter of these species (untagged
    /// matter is species 0). nil acts on all matter.
    public var affects: Set<Int>?
    /// `data-charge-gated`: `fieldflow` moves only charged matter.
    public var chargeGated: Bool = false

    // ── 3D geometry (refreshed each scan frame) ─────────────────────────────
    public var box: Box
    /// Source mass M for `gravity`/`charge` (§20.10/§21). Follows `strength` live (`M = strength · k_g`,
    /// k_g = 1, as in JS) until it is set; from then on it keeps the value it was given.
    public var M: Float {
        get { explicitM ?? strength }
        set { explicitM = newValue }
    }
    private var explicitM: Float?

    // ── runtime state ────────────────────────────────────────────────────────
    public var isEngaged: Bool       // hover/focus/tap → active (`b.on` in JS)
    public var isVisible: Bool       // on-screen and exerting force (§2.1)
    public var accreted: Float       // captured load (was `mass`, §21.2)
    public var count: Float          // per-frame density tally
    public var d: Float              // eased density value ∈ [0,1]
    public var attn: Float?          // conserved-attention strength multiplier (§2.4)
    /// Net decayed focus on this body, 0…1. nil when it is not focused. Written by the engine.
    public var salience: Float?
    /// The focus multiplier on this body's forces, 1…``FOCUS_MUL_MAX``. nil = 1.
    public var focusMul: Float?
    /// The live flare from ``FieldHandle/pulse(_:energy:)``, 0…1. nil when there is none.
    public var pulse: Float?
    public var emitAcc: Float?       // fractional-emission accumulator for budgeted [S] sources

    // Resolved warp pairing (set each scan)
    public weak var pairBody: Body?
    public var warpTarget: Vec3?
    public var warpHas: Bool

    // ── motion  (JS §22.3, §22.4) ───────────────────────────────────────────
    /// `data-move`: the field moves this body's view. nil leaves it in its layout slot.
    public var move: BodyMove?
    /// `data-dock`: a moving view that drifts into a `sink`'s capture radius collapses into it, and
    /// comes back when the sink releases.
    public var dock: Bool = false
    /// `data-warp`: a moving view that drifts into a paired `warp` throat jumps to the other end.
    public var warp: Bool = false
    /// `data-authority`.
    public var authority: BodyAuthority = .anchored
    /// Where the field has put the view. A view the host scanned is moved by the host; this callback is
    /// for a body with no view.
    public var onMove: ((ElementMotion) -> Void)?
    /// The offset, dock and warp state behind `move`. Written by the engine.
    public var motion = ElementMotion()
    public var offset = ElementOffset()
    public var dockProgress: Float = 0
    public var isDocked = false
    /// The sink holding the view. nil while `isDocked` means that sink has left the field.
    public weak var dockedIn: Body?
    public var warpCooldown = 0
    /// Position and velocity while `authority` is `dynamic`. nil until the first step adopts the box.
    public var owned: (position: Vec3, velocity: Vec3)?

    // ── triggers ────────────────────────────────────────────────────────────
    /// `data-on` / `data-class`: actions to run as this body enters and leaves a state.
    public var on: [BodyTrigger] = []
    /// `data-formation`: the formation the field eases to while this body's box spans mid-viewport.
    public var formation: String?

    /// The readings published for this body on the last frame.
    public var channels = FeedbackChannels()

    // Thermodynamic accumulators (workover §"Metrics")
    public var thermo: Thermo?
    public var metrics: Metrics?

    // Morph targets (§20.3 [D])
    public var targets: [Vec3]?

    public init(
        tokens: [String],
        strength: Float = 1,
        range: Float = 100,
        absorbR: Float = 10,
        capacity: Float = 30,
        spin: Float = 1,
        heading: Vec3 = Vec3(0, -1, 0),
        when: String = "",
        feedback: Bool = false,
        shaped: Bool = false,
        budgeted: Bool = false,
        box: Box = Box(center: .zero, halfExtents: .zero),
        M: Float? = nil
    ) {
        self.tokens = tokens
        self.strength = strength
        self.range = range
        self.absorbR = absorbR
        self.capacity = capacity
        self.spin = spin
        self.heading = heading
        self.when = when
        self.feedback = feedback
        self.shaped = shaped
        self.budgeted = budgeted
        self.box = box
        self.explicitM = M
        self.isEngaged = false
        self.isVisible = false
        self.accreted = 0
        self.count = 0
        self.d = 0
        self.warpHas = false
    }

    /// How hard the view is to move: the mass it was given, else from its area.
    public var elementInertia: Float { explicitM ?? elementMass(area: box.hw * box.hh * 4) }

    // Convenience geometry accessors (the JS cx/cy/hw/hh)
    @inline(__always) public var center: Vec3 { box.center }

    public struct Thermo {
        public var n: Int = 0
        public var sv: Vec3 = .zero   // Σvelocity
        public var ss: Float = 0      // Σ|v|
        public var ss2: Float = 0     // Σ|v|²
        public var sh: Float = 0      // Σheat
        public init() {}
    }

    public struct Metrics {
        public var entropy: Float = 0       // ∈ [0,1]
        public var coherence: Float = 0     // ∈ [0,1]
        public var temperature: Float = 0   // ∈ [0,1]
        public init() {}
    }
}

/// Token classification — `{ modifiers, forces, sources }` per the modifier contract
/// (workover v0.3). Modifiers carry the formalized order `spotlight → screen → resonate`.
public struct ClassifiedTokens {
    public var modifiers: [String]
    public var forces: [String]

    public init(modifiers: [String], forces: [String]) {
        self.modifiers = modifiers
        self.forces = forces
    }
}

/// The formalized modifier order (workover v0.3): spotlight → screen → resonate.
public let MODIFIER_ORDER: [String] = ["spotlight", "screen", "resonate"]

/// Split a body's tokens into modifiers (in contract order) and forces (in authored order).
public func classifyBodyTokens(_ tokens: [String]) -> ClassifiedTokens {
    var modifiers: [String] = []
    for m in MODIFIER_ORDER where tokens.contains(m) { modifiers.append(m) }
    let forces = tokens.filter { !MODIFIER_ORDER.contains($0) }
    return ClassifiedTokens(modifiers: modifiers, forces: forces)
}

// MARK: - Source budget  (workover v0.3, "Source and sink rules")

/// The forces that create matter (class [S]).
public let SOURCE_TOKENS: Set<String> = ["spawn"]
/// The budget an unbudgeted source is given: emitted matter lives this many frames…
public let SOURCE_DEFAULT_LIFE: Float = 300
/// …and about this many emitted particles are alive at once.
public let SOURCE_DEFAULT_CAP = 120

/// The source-budget guard. A source body must declare a `life`, a `sourceCap` or `budgeted`; one that
/// declares none gets the default budget, so its live emission is bounded at about the cap. Returns true
/// when it applied one. Mirrors JS `guardSourceBudget` (scanner.ts).
@discardableResult
public func guardSourceBudget(_ b: Body) -> Bool {
    guard !b.budgeted, b.life == nil, b.sourceCap == nil,
          b.tokens.contains(where: SOURCE_TOKENS.contains) else { return false }
    b.life = SOURCE_DEFAULT_LIFE
    b.sourceCap = SOURCE_DEFAULT_CAP
    #if DEBUG
    print("[Fundamental:UNBUDGETED_SOURCE] body \"\(b.identity?.id ?? "?")\" runs a source force with no "
        + "life, sourceCap or budgeted. Applying the default budget (life \(Int(SOURCE_DEFAULT_LIFE)), "
        + "sourceCap \(SOURCE_DEFAULT_CAP)). Declare one to make the budget explicit.")
    #endif
    return true
}

// MARK: - Formation  (§7)

/// A global bias on every free particle.
public struct Formation: Sendable {
    public var driftX: Float
    public var wander: Float
    public var orbit: Float
    public var spread: Float
    public var conv: Float

    public init(driftX: Float = 0, wander: Float = 0, orbit: Float = 0, spread: Float = 0, conv: Float = 0) {
        self.driftX = driftX
        self.wander = wander
        self.orbit = orbit
        self.spread = spread
        self.conv = conv
    }

    public static let neutral = Formation()
}

// MARK: - Scalar grid  (§20.1 class [C])

public protocol ScalarGrid: AnyObject {
    func sample(at p: Vec3) -> Float
    func deposit(at p: Vec3, amount: Float)
    func gradient(at p: Vec3) -> Vec3
}

/// A grid that holds nothing — the default until the scalar-grid port lands.
/// Grid-backed forces (`diffuse`, `propagate`, `memory`) no-op against it.
public final class NoopGrid: ScalarGrid {
    public init() {}
    public func sample(at p: Vec3) -> Float { 0 }
    public func deposit(at p: Vec3, amount: Float) {}
    public func gradient(at p: Vec3) -> Vec3 { .zero }
}

// MARK: - Integrator mode  (doc 04 §Step 3 + #659)

/// The integration scheme for the field (the JS `IntegratorMode`).
///
/// `.legacy` (the default) is the shipped engine: semi-implicit Euler — forces update v, then
/// `x += v·dt`, then a per-frame decay. `.fixed` keeps the same order but dt-scales the per-step
/// `FRICTION`/`HEAT_DECAY` decays (`FRICTION^dt`) so they are frame-rate independent.
/// `.velocityVerlet` is the opt-in second-order scheme: the position full-step runs BEFORE the
/// force pass and the velocity takes the half-step average — see the integrator header for the
/// exact math and the documented approximations. Opt-in only: at the defaults the engine is
/// byte-identical to the pre-mode port. Raw values mirror the JS tokens.
/// The resting-motion floor's mode — mirrors JS `RestingMotionMode`.
public enum RestingMotionMode: String, Sendable { case thermal, flow }

/// The resting-motion floor (DECLARED, default OFF) — mirrors JS `FieldOptions.restingMotion`. Signals-first
/// defaults leave a DRAWN field settling into its wells and freezing when idle; this is the global alternative
/// to painting waves: a small per-particle impulse the field MEASURES as temperature, with nothing drawn.
/// `.thermal` is the `thermal` force's Langevin kick applied field-wide (Box–Muller through `Env.rng`, so a
/// seeded run reproduces); `.flow` a divergence-free curl with a slow phase drift. Both scale with dt, so
/// reduced motion (dt = 0) contributes nothing.
public struct RestingMotion: Sendable {
    public var mode: RestingMotionMode
    /// multiplier on the floor's impulse (default 1; 0 is equivalent to off).
    public var strength: Float
    public init(mode: RestingMotionMode, strength: Float = 1) { self.mode = mode; self.strength = strength }
}

public enum IntegratorMode: String, Sendable {
    case legacy
    case fixed
    case velocityVerlet = "velocity-verlet"
}

// MARK: - Env  (§3.3)

/// The shared per-frame environment handed to every force.
///
/// A reference type: the integrator updates `vector`/`dist` per body–particle pair in the
/// hot loop (exactly as the JS engine mutates `env.dx/dy/dist`), and forces read it.
public final class Env {
    /// Vector from particle to body: (body.center − particle.position).
    public var vector: Vec3 = .zero
    /// |vector|, clamped ≥ 1.
    public var dist: Float = 1
    /// The active, eased formation (§7).
    public var form: Formation = .neutral
    /// World volume (width, height, depth). Depth = 0 on 2D platforms.
    public var volume: Vec3 = .zero
    /// Elapsed time in seconds.
    public var t: Float = 0
    /// Frame counter.
    public var frameN: Int = 0
    /// Integration step: 1 a frame, 0 under reduced motion (§2.2/§18).
    public var dt: Float = 1
    /// Velocity cap / "speed of light" (§20.10).
    public var c: Float = 12
    /// Gravitational constant (§20.10).
    public var G: Float = 1
    /// Recent scroll speed (eased, units/frame); 0 when inactive.
    public var scrollV: Float = 0
    /// The integration scheme (doc 04 §Step 3 / #659). `.legacy` = the shipped engine.
    public var integrator: IntegratorMode = .legacy
    /// velocity-Verlet scratch (#659): set true when a kinematic (velocity-REPLACING) force actually
    /// changed the current particle's velocity during this force pass. Reset by the integrator at the
    /// top of each particle's pass; read after it — a marked pass is a kinematic DISCONTINUITY, so the
    /// half-step average is skipped and the stored acceleration resets. Mirrors the JS `Env.kinTouch`.
    public var kinTouch: Bool = false

    /// INTERNAL (diagnostic samplers, #1162 — the Swift mirror of JS `Env.probe`, #1155): this env
    /// belongs to a PROBE pass — a render or overlay sampler measuring the field with a fictitious
    /// test particle, not the integrator moving real matter. Every service that writes is inert on
    /// such an env (`spark`/`supernova`/`spawn` are no-ops, scalar grids read through but drop their
    /// deposits) and `rng` is the probe's own reseeded stream, so drawing a diagnostic can never
    /// perturb the simulation or advance a seeded run. A force that writes ENGINE state *outside the
    /// probe particle* must skip that write when this is set — `sink`'s accretion (`b.accreted`, and
    /// the `supernova` at capacity) is the one such write today. Never set on the integrator's live
    /// env; see ``makeProbeEnv(mirroring:)``.
    public var isProbe: Bool = false

    /// The engine's random source (the JS `Env.rng` / #371 mirror) — forces and the integrator draw
    /// every jitter, emission cone, and Box–Muller uniform from here, so a seeded generator makes a
    /// run reproducible (the determinism seam, #974). Defaults to the platform generator (unseeded =
    /// nondeterministic); the engine injects `FieldOptions.rng` when supplied (see ``seededRng(_:)``).
    public var rng: () -> Float = { Float.random(in: 0..<1) }

    // ── services (closures filled by the engine) ──────────────────────────
    public var spark: (_ at: Vec3, _ power: Float, _ color: String?) -> Void = { _, _, _ in }
    public var supernova: (_ body: Body) -> Void = { _ in }
    public var spawn: (_ p: Particle) -> Void = { _ in }
    public var neighbors: (_ p: Particle, _ r: Float) -> [Particle] = { _, _ in [] }
    public var grid: (_ name: String) -> any ScalarGrid = { _ in NoopGrid() }
    /// Net structure field at a world point (dipoles + monopoles). Set by the integrator.
    public var fieldAt: ((_ p: Vec3) -> Vec3)?
    /// OPT-IN declared-potential accessor (#443) — the JS `Env.potential?` mirror. A host channel
    /// registered with `addField` (terrain height, a cost surface) admitted as a scalar POTENTIAL Φ
    /// and handed to a force as a read-only grid, so the force reads transport as −∇Φ. Returns nil
    /// for a channel that was never registered or has been removed, which is what makes `relief` a
    /// pure no-op rather than a reader of stale state.
    ///
    /// nil on the default path — the `fieldAt` precedent. The engine assigns it only while a body
    /// actually declares `relief`, so registering a channel never couples it. The returned grid is a
    /// HELD raster (``GridMode/held``), refreshed when the channel changes.
    public var potential: ((_ name: String) -> (any ScalarGrid)?)?

    /// The goal flow field navigating agents follow. nil until ``FieldHandle/navigate(to:obstacles:cell:)``.
    public var nav: NavGrid?

    public init() {}
}

// MARK: - Force  (§4)

/// A force module. The engine owns the loop; a force owns only the math.
public protocol Force {
    var token: String { get }
    var label: String { get }
    var targets: [AgentKind] { get }

    /// Apply this force to a free particle (mutates the particle).
    func apply(body: Body, particle: Particle, env: Env)

    /// True if this force replaces velocity (a reflection, rotation, or relaunch) rather
    /// than adding an acceleration — first-class mass must not scale it (§21.3).
    var isKinematic: Bool { get }

    /// Whether this force implements `modify` — the JS engine checks `f.modify` existence;
    /// Swift protocols can't, so modifier forces declare it. Default false.
    var hasModify: Bool { get }

    /// Optional modifier hook — run before the body's other tokens.
    func modify(body: Body, particle: Particle, env: Env) -> ForceModification?

    /// Optional source hook — run once per body per frame to create matter.
    func source(body: Body, env: Env)

    /// Optional visual field hook — the structure field this body projects at a world point.
    func field(body: Body, at p: Vec3) -> Vec3?

    /// Optional scalar field hook — a potential, density, or temperature at a world point.
    func scalarField(body: Body, at p: Vec3) -> Float?
}

public struct ForceModification {
    /// Multiplies sibling forces' strength for this particle.
    public var strength: Float?
    /// When true, skips all sibling forces entirely.
    public var gate: Bool

    public init(strength: Float? = nil, gate: Bool = false) {
        self.strength = strength
        self.gate = gate
    }
}

// Default no-ops so concrete types only implement what they need.
public extension Force {
    var targets: [AgentKind] { [.particle] }
    var isKinematic: Bool { false }
    var hasModify: Bool { false }
    func modify(body: Body, particle: Particle, env: Env) -> ForceModification? { nil }
    func source(body: Body, env: Env) {}
    func field(body: Body, at p: Vec3) -> Vec3? { nil }
    func scalarField(body: Body, at p: Vec3) -> Float? { nil }
}

// MARK: - Thread connector  (§10)

public struct ThreadLink {
    public var a: AnyObject
    public var b: AnyObject
    public var color: String?

    public init(a: AnyObject, b: AnyObject, color: String? = nil) {
        self.a = a
        self.b = b
        self.color = color
    }
}

/// A `ThreadLink` with its endpoints resolved to field positions — what the renderer draws.
public struct ThreadSegment {
    public var a: Vec3
    public var b: Vec3
    public var color: String?

    public init(a: Vec3, b: Vec3, color: String? = nil) {
        self.a = a
        self.b = b
        self.color = color
    }
}

// MARK: - Condition  (§5)

public typealias Condition = (_ body: Body, _ particle: Particle, _ env: Env?) -> Bool

// MARK: - Registries

public typealias ForceRegistry = [String: any Force]
public typealias ConditionRegistry = [String: Condition]
