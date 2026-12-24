#if canImport(simd)
import simd
#else
import Foundation
#endif

// MARK: - FieldOptions

/// Wave current layout style.
public enum WaveStyle: String {
    case linear, circular
}

/// Wave center options for circular style waves.
public enum WaveCenter {
    case coordinate(Vec3)
    case provider(() -> Vec3)
}

/// Render modes for the field underlay (§20.6).
public enum RenderMode: String {
    case dots, trails, links, metaballs, voronoi, streamlines, none_
    /// Dots with the streamline arrows over them.
    case flow
    /// The force field as texture: short hairs along it, banded by noise.
    case lic
    /// The field as an accent sheet, with matter punched out of it.
    case knockout
    /// Dots in perspective by `z`, far matter behind near, smaller, fainter and softer.
    case depth
    /// Dots coloured by energy, from ember to blue-white.
    case blackbody
    /// Dots coloured by motion toward or away from an observer, and by depth in a well.
    case redshift
}

/// Overlay reading modes — additive (§Field Surfaces).
public enum OverlayMode: String {
    case off, streamlines, forceVectors, fieldLines, grid, temperature, energy, path, data
}

/// One or more additive overlay readings.
public enum OverlayInput {
    case single(OverlayMode)
    case stack([OverlayMode])

    /// The readings that would actually draw — `.off` filtered out, order preserved. The ONE
    /// definition of "is a reading active", so the host's surface attach and the engine's draw
    /// gate can never disagree about it (mirrors JS `overlayStack`).
    public var activeModes: [OverlayMode] {
        switch self {
        case .single(let m): return m == .off ? [] : [m]
        case .stack(let ms): return ms.filter { $0 != .off }
        }
    }

    /// `true` when at least one reading would draw.
    public var isActive: Bool { !activeModes.isEmpty }
}

/// Per-frame energy snapshot.
public struct EnergyReport {
    public var kinetic: Float
    public var thermal: Float
    public var total: Float
    public var count: Int

    public init(kinetic: Float, thermal: Float, total: Float, count: Int) {
        self.kinetic = kinetic; self.thermal = thermal; self.total = total; self.count = count
    }
}

/// Per-element feedback the engine produces each frame (Phase D3 seam).
public struct FeedbackChannels {
    public var density: Float?
    public var heatmapDensity: Float?
    public var load: Float?
    public var lit: Float?
    public var entropy: Float?
    public var coherence: Float?
    public var temperature: Float?
    /// 1 on the body Tab reaches next, one 0 on the body that just stopped being it, nil otherwise.
    /// Read from the platform's own key order; see ``FieldHost/tabFocus(among:)``.
    public var next: Float?
    /// The transient flare from ``FieldHandle/pulse(_:energy:)``: present only while one is live, then
    /// one final 0. An occurrence the app injected, not a measurement like ``density``.
    public var pulse: Float?

    public init() {}
}

/// Receives a body's feedback in place of direct attribute writes.
public typealias FeedbackSink = (_ view: AnyObject, _ channels: FeedbackChannels) -> Void

public struct FieldOptions {
    public var accent: String?
    public var palette: [String]?
    public var density: Float?
    /// Build the background Currents (carrier waves + the bound shimmer reservoir). Default `false`
    /// (opt-in, JS #979 parity) — a bare field has no carrier waves.
    public var waves: Bool
    public var waveStyle: WaveStyle
    public var waveCenter: WaveCenter?
    /// Underlay render mode. Default `.none_` (signals-first, JS #538 parity): the sim + feedback run
    /// but nothing is drawn. Pass `.dots` for the particle surface.
    public var render: RenderMode
    /// Particle mass follows size, and a `dynamic` body resists by area. JS `mass`.
    public var firstClassMass: Bool
    /// A `dynamic` body feels the opposite of the push it gives nearby matter, so a directional emitter
    /// recoils. Pairs with `firstClassMass`. Default false. Mirrors JS `reaction`.
    public var reaction: Bool = false
    /// The clock for input the engine times itself, in seconds: ``FieldHandle/pointer(_:_:)`` samples
    /// with no `at`. nil is the system uptime. Frames are timed by the host. Mirrors JS `now`.
    public var now: (() -> Double)?
    /// The ambient palette: `"warm"`, `"cool"` or `"mono"` (``THEMES``), for the particle heat ramp and
    /// the resting waves. nil keeps this port's own waves, which follow the accent; an unknown name is
    /// `"warm"`. Mirrors JS `theme`.
    public var theme: String?
    /// The resting and energized ends of the heat ramp, as hex. Each overrides the theme's.
    public var gradientCool: String?
    public var gradientWarm: String?
    /// The resting wave colours, as hex stops. Overrides the theme's.
    public var waveBaseline: [String]?
    /// Where the cool-to-warm vignette is centred, as fractions of the viewport. Default (0.5, 0.4).
    public var heatCenter: SIMD2<Float> = SIMD2(0.5, 0.4)
    /// Where the `.redshift` observer stands, as fractions of the viewport. Default the centre.
    public var redshiftObserver: SIMD2<Float> = SIMD2(0.5, 0.5)
    /// Focal length of the `.depth` projection, in points. Default 480.
    public var depthFocal: Float = 480
    /// How the density glow fades as the host scrolls.
    public var heatmapFade: HeatmapFade = HeatmapFade()
    /// How far the `.grid` reading bends: 0 is flat, 1 the default, 2 to 3 exaggerated.
    public var gridWarp: Float = 1
    /// Stroke opacity of the `.grid` reading, 0 to 1. Default 0.16.
    public var gridIntensity: Float = 0.16
    public var attention: Bool
    public var causality: Bool
    public var heatmap: Bool
    public var overlay: OverlayInput
    public var separation: Float
    /// DECLARED ambient bias (Wallpaper Rule, JS #978): the resting `ambient` formation's tangential
    /// swirl injected into `attract` bodies — the gentle spiral free matter traces around a well at
    /// rest. Formerly a hardcoded `0.1` in the ambient formation preset (a content-independent "gray
    /// debt"); now a documented dial defaulting to that value, so the resting field is byte-identical.
    /// Set `0` for a purely radial resting attract. Applies to the `ambient` formation only.
    public var ambientOrbit: Float
    /// DECLARED ambient bias (Wallpaper Rule, JS #978): the resting `ambient` formation's `wander`
    /// drift — the per-particle jitter that keeps resting matter alive rather than frozen. Formerly a
    /// hardcoded `1.0` in the ambient preset; now a documented dial defaulting to that value (behavior
    /// unchanged). Lower for a calmer rest, `0` to still it. Applies to the `ambient` formation only.
    public var ambientWander: Float
    /// How matter is drawn — `.dot` (default), `.star(...)`, `.polygon(...)`, or `.custom(...)`. The
    /// shape rides the physics: each particle's size + heat scale it. Only affects the matter render
    /// modes (`dots` / `trails` / `links`).
    public var particleShape: ParticleShape
    /// Global size multiplier applied at spawn time (default 1.0 = unchanged). Use values > 1 for
    /// celebration / win screens where you want clearly visible, large stars rather than ambient dust.
    public var particleSize: Float
    /// Scales how much a particle's *heat* (proximity to an engaged body) inflates and brightens it at
    /// draw time (default 1.0 = full). Lower it (e.g. 0.4) to keep matter calm and uniform near
    /// attractors — particles still respond physically, they just don't bloom. 0 = no heat glow at all.
    public var particleGlow: Float
    public var feedbackSink: FeedbackSink?
    /// Canvas background clear colour (hex) — the renderer clears to it each frame. `nil` = transparent.
    /// Mirrors JS `setBackground`. Only affects Metal/CG renderers that honour this option.
    public var background: String?
    /// Device-pixel-ratio cap: a ceiling on the scale of the managed render surfaces. Default `nil` =
    /// no cap. Mirrors JS `setDprCap`. See ``effectiveSurfaceScale(hostScale:dprCap:qualityTier:)``.
    public var dprCap: Float?
    /// Quality tier 0–3 (0 = full). Each tier above 0 lowers the surface-scale ceiling further.
    /// Mirrors JS `setQualityTier`.
    public var qualityTier: Int
    /// FIRST-CLASS IDENTITY resolver (JS #884): derive a ``FieldBodyIdentity`` for a scanned body from its
    /// backing view. Return `nil` to fall through to the deterministic default (a monotonic `body-N`).
    /// Runs at scan time; the resolved identity is cached on the body for its life. Mirrors JS
    /// `FieldOptions.identify`.
    public var identify: ((AnyObject) -> FieldBodyIdentity?)?
    /// Initial runtime ``FieldPolicy`` — what this host/session/user/app PERMITS (runtime rules). Change
    /// it live with `FieldHandle.setPolicy`. `nil` = no policy (unbounded, byte-identical to a pre-policy
    /// field). Mirrors JS `FieldOptions.policy`.
    public var policy: FieldPolicy?
    /// The integration scheme (doc 04 §Step 3 / #659) — mirrors JS `FieldOptions.integrator`. Opt-in:
    /// `.legacy` (the default) is the shipped engine, byte-identical. See ``IntegratorMode``.
    public var integrator: IntegratorMode
    /// The resting-motion floor (declared, default OFF) — mirrors JS `FieldOptions.restingMotion`. See ``RestingMotion``.
    public var restingMotion: RestingMotion?
    /// The random source for ALL engine randomness — particle seeding, spawn scatter, jitter, spark
    /// counts + directions, release angles (the JS `FieldOptions.rng` / #371 mirror — the determinism
    /// seam, #974). `nil` (the default) = the platform generator, today's nondeterministic behavior;
    /// supply a seeded generator (``seededRng(_:)``) and a run becomes fully reproducible.
    public var rng: (() -> Float)?

    public init(
        accent: String? = nil,
        palette: [String]? = nil,
        density: Float? = nil,
        waves: Bool = false,
        waveStyle: WaveStyle = .linear,
        waveCenter: WaveCenter? = nil,
        render: RenderMode = .none_,
        firstClassMass: Bool = false,
        attention: Bool = false,
        causality: Bool = false,
        heatmap: Bool = false,
        overlay: OverlayInput = .single(.off),
        ambientOrbit: Float = 0.1,
        ambientWander: Float = 1.0,
        particleShape: ParticleShape = .dot,
        particleSize: Float = 1.0,
        particleGlow: Float = 1.0,
        separation: Float = 0.0,
        background: String? = nil,
        dprCap: Float? = nil,
        qualityTier: Int = 0,
        feedbackSink: FeedbackSink? = nil,
        identify: ((AnyObject) -> FieldBodyIdentity?)? = nil,
        policy: FieldPolicy? = nil,
        integrator: IntegratorMode = .legacy,
        restingMotion: RestingMotion? = nil,
        rng: (() -> Float)? = nil
    ) {
        self.accent = accent
        self.density = density
        self.waves = waves
        self.waveStyle = waveStyle
        self.waveCenter = waveCenter
        self.render = render
        self.firstClassMass = firstClassMass
        self.palette = palette
        self.attention = attention
        self.causality = causality
        self.heatmap = heatmap
        self.overlay = overlay
        self.ambientOrbit = ambientOrbit
        self.ambientWander = ambientWander
        self.restingMotion = restingMotion
        self.particleShape = particleShape
        self.particleSize = particleSize
        self.particleGlow = particleGlow
        self.separation = separation
        self.background = background
        self.dprCap = dprCap
        self.qualityTier = qualityTier
        self.feedbackSink = feedbackSink
        self.identify = identify
        self.policy = policy
        self.integrator = integrator
        self.rng = rng
    }
}

// MARK: - FieldHandle  (§13)

/// Spec for a **programmatic** body (`FieldHandle.addBody`) — a force source with no backing view.
/// Mirrors the JS `BodySpec`. `rect` is the position source, sampled each frame (a non-DOM host
/// projects its mesh/view position through here); `angle` is in degrees.
///
/// `onFeedback` receives the per-body `FeedbackChannels` snapshot each simulation frame —
/// the Swift counterpart of the JS `addBody` `onFeedback` callback (#headless-host). When omitted,
/// use `sampleScalar(at:)` / `sampleGradient(at:)` to pull per-position readings instead.
public struct BodySpec {
    public var tokens: [String]
    public var strength: Float
    public var range: Float
    public var spin: Float
    public var angle: Float?
    public var color: String?
    public var data: (any Sendable)?
    public var rect: () -> Box
    /// Capture radius in px — the horizon `sink` absorbs within, and the throat `warp`
    /// transports through. `nil` keeps the `Body` default (10). See #1177.
    public var absorbR: Float?
    /// FIRST-CLASS IDENTITY for this programmatic body (see ``FieldBodyIdentity``, JS #884). Supply a
    /// stable identity so snapshots/diff/replay/relationships agree on `identity.id`; when omitted the
    /// engine derives a deterministic `body-N`. Mirrors JS `BodySpec.identity`.
    public var identity: FieldBodyIdentity?
    /// Called each frame with this body's field readings. Mirrors JS `BodySpec.onFeedback`.
    public var onFeedback: ((FeedbackChannels) -> Void)?

    // ── the rest of the body contract ───────────────────────────────────────
    // Each mirrors the `Body` property of the same name; nil keeps the `Body` default. Set them on the
    // spec after `init`, or through the `configure` closure of SwiftUI's `.fieldBody`.
    /// Load at which a `sink` releases what it holds.
    public var capacity: Float?
    /// The condition that gates this body's forces (`data-when`), e.g. `"hot"`.
    public var when: String?
    /// Forces reference the nearest point on the body's box, not its centre.
    public var shaped: Bool = false
    /// The `addField` channel `relief` reads as a potential. nil is `"height"`.
    public var potential: String?
    /// The `identity.id` of the partner `warp` throat.
    public var pair: String?
    /// Rotation applied to matter crossing a `warp` throat, in degrees.
    public var twist: Float?
    /// Scale applied to the offset of matter crossing a `warp` throat.
    public var warpScale: Float?
    /// Lifespan, in frames, of the matter a source emits.
    public var life: Float?
    /// About how many emitted particles a source keeps alive.
    public var sourceCap: Int?
    /// Declares that this source is bounded elsewhere. See ``Body/budgeted``.
    public var budgeted: Bool = false
    /// The attenuation floor of a `screen` quiet zone, 0 to 1.
    public var screenMin: Float?
    /// Where `morph` sends matter, in field space.
    public var targets: [Vec3]?
    /// The species stamped on matter this body emits.
    public var species: Int?
    /// The species this body acts on. nil acts on all matter.
    public var affects: Set<Int>?
    /// `fieldflow` moves only charged matter.
    public var chargeGated: Bool = false
    /// Let the field move this body's view. Report the result with `onMove`.
    public var move: BodyMove?
    public var dock: Bool = false
    public var warp: Bool = false
    /// Who owns the position. See ``BodyAuthority``.
    public var authority: BodyAuthority = .anchored
    /// Called when the field moves the view: draw it with this translation, scale and opacity. `rect`
    /// must keep reporting the layout slot, without them. SwiftUI's `.fieldBody` does both for you.
    public var onMove: ((ElementMotion) -> Void)?
    /// Actions to run as the body enters and leaves a state.
    public var on: [BodyTrigger] = []
    /// The formation the field eases to while this body spans mid-viewport.
    public var formation: String?

    public init(tokens: [String], strength: Float = 1, range: Float = 100, spin: Float = 1,
                angle: Float? = nil, color: String? = nil, data: (any Sendable)? = nil,
                absorbR: Float? = nil, identity: FieldBodyIdentity? = nil,
                rect: @escaping () -> Box,
                onFeedback: ((FeedbackChannels) -> Void)? = nil) {
        self.tokens = tokens; self.strength = strength; self.range = range; self.spin = spin
        self.angle = angle; self.color = color; self.data = data; self.rect = rect
        self.absorbR = absorbR
        self.identity = identity
        self.onFeedback = onFeedback
    }

    /// Build the `Body` this spec describes: every authored parameter, no runtime state.
    public func makeBody() -> Body {
        let heading: Vec3 = angle.map { let r = $0 * .pi / 180; return Vec3(cos(r), sin(r), 0) }
            ?? Vec3(0, -1, 0)
        let body = Body(tokens: tokens, strength: strength, range: range, spin: spin, heading: heading,
                        when: when ?? "", feedback: true, shaped: shaped, budgeted: budgeted, box: rect())
        if let absorbR { body.absorbR = absorbR }
        if let capacity { body.capacity = capacity }
        body.potential = potential
        body.pairTag = pair
        body.twist = twist.map { $0 * .pi / 180 }
        body.warpScale = warpScale
        body.life = life
        body.sourceCap = sourceCap
        body.screenMin = screenMin
        body.targets = targets
        body.species = species
        body.affects = affects
        body.chargeGated = chargeGated
        body.move = move
        body.dock = dock
        body.warp = warp
        body.authority = authority
        body.onMove = onMove
        body.on = on
        body.formation = formation
        body.tint = color
        body.rect = rect
        body.feedbackCallback = onFeedback
        body.identity = identity
        return body
    }
}

/// Live force params a `BodyHandle.set` can mutate (only the keys you pass change). `angle` in degrees.
public struct BodyParams {
    public var strength: Float?, range: Float?, angle: Float?, spin: Float?, color: String?
    /// Hover, focus or press: the `data-active` flag.
    public var engaged: Bool?
}

/// Handle to a programmatic body (`FieldHandle.addBody`). Mutate its params live (on the measure
/// cadence, no rescan) or remove it. Mirrors JS `BodyHandle`. Value type over the engine's mutate
/// closures (no retain cycle / no core→vanilla layering break).
public struct BodyHandle {
    /// The carried record (`BodySpec.data`).
    public let data: (any Sendable)?
    private let setImpl: (BodyParams) -> Void
    private let removeImpl: () -> Void
    /// Engine-internal: lets the engine resolve this handle back to its backing body for
    /// `addEdge`. Returns `AnyObject?` so external callers can't cast it to the private
    /// `Body` type — effectively opaque to consumers outside the engine.
    public let bodyRef: () -> AnyObject?
    private let loadImpl: () -> Float
    private let drainImpl: () -> Float
    public init(data: (any Sendable)?, set: @escaping (BodyParams) -> Void,
                remove: @escaping () -> Void, bodyRef: @escaping () -> AnyObject? = { nil },
                load: @escaping () -> Float = { 0 },
                drain: @escaping () -> Float = { 0 }) {
        self.data = data; self.setImpl = set; self.removeImpl = remove
        self.bodyRef = bodyRef
        self.loadImpl = load; self.drainImpl = drain
    }
    /// Mutate this body's force params live; a *structural* change (different `tokens`) still needs
    /// remove + `addBody`. `color` re-tints the carried pigment.
    public func set(strength: Float? = nil, range: Float? = nil, angle: Float? = nil,
                    spin: Float? = nil, color: String? = nil, engaged: Bool? = nil) {
        setImpl(BodyParams(strength: strength, range: range, angle: angle, spin: spin, color: color,
                           engaged: engaged))
    }
    /// Remove the body from the field.
    public func remove() { removeImpl() }
    /// This body's readings, as of the last frame. Mirrors JS `BodyHandle.channels`.
    public var channels: FeedbackChannels { (bodyRef() as? Body)?.channels ?? FeedbackChannels() }
    /// Where the body is now, including any motion the field has given it. nil once it is removed.
    public var center: Vec3? { (bodyRef() as? Body)?.center }
    /// Current sink load: absorbed particles / capacity, ∈ [0, 1]. Zero if the body has no `sink` token.
    public var load: Float { loadImpl() }
    /// Drain all stored accretion and return the raw absorbed count (0–capacity). The body begins
    /// accumulating again immediately. Use the count to scale a burst: `max(1, Int(drain() * 0.2) + 1)`.
    @discardableResult
    public func drain() -> Float { drainImpl() }
}

/// Direction of a declared relationship edge (`FieldHandle.addEdge`).
public enum EdgeDirection: Sendable {
    case fromTo
    case toFrom
    case bidirectional
}

/// A snapshot of a relationship edge at the moment `readEdges()` is called.
/// Mirrors JS `readEdges()` record. All values are immutable snapshots.
public struct EdgeRecord: Sendable {
    public let from: (any Sendable)?    // source body's `data` field, verbatim
    public let to: (any Sendable)?      // target body's `data` field, verbatim
    public let type: String
    public let strength: Float          // 0..1; climbs ~1.5/s while active, decays ~0.3/s idle
    public let memory: Float            // 0..1; slow longitudinal accretion, holds while idle
    public let active: Bool             // source body density > 0.08 this tick
    public let direction: EdgeDirection
    public init(from: (any Sendable)?, to: (any Sendable)?, type: String,
                strength: Float, memory: Float, active: Bool, direction: EdgeDirection) {
        self.from = from; self.to = to; self.type = type
        self.strength = strength; self.memory = memory; self.active = active
        self.direction = direction
    }
}

/// Live handle to a registered relationship edge. Mirrors JS `EdgeHandle`.
public struct EdgeHandle: Sendable {
    private let setImpl: @Sendable (Float?, String?) -> Void
    private let removeImpl: @Sendable () -> Void
    public init(set: @escaping @Sendable (Float?, String?) -> Void,
                remove: @escaping @Sendable () -> Void) {
        self.setImpl = set; self.removeImpl = remove
    }
    public func set(strength: Float? = nil, type: String? = nil) { setImpl(strength, type) }
    public func remove() { removeImpl() }
}

/// Handle to a registered field channel (`FieldHandle.addField`). Swap the sampler live or remove it.
/// Mirrors the JS `FieldChannelHandle`. Value type wrapping the engine's mutate closures (no retain
/// cycle): the engine hands it weak-self closures over its channel map.
public struct FieldChannelHandle {
    /// The channel name (the key passed to `addField`).
    public let name: String
    private let setImpl: (@escaping (Float, Float) -> Float) -> Void
    private let removeImpl: () -> Void
    public init(name: String,
                set: @escaping (@escaping (Float, Float) -> Float) -> Void,
                remove: @escaping () -> Void) {
        self.name = name; self.setImpl = set; self.removeImpl = remove
    }
    /// Swap the sampler live (e.g. a season changes the moisture map).
    public func set(_ sampler: @escaping (Float, Float) -> Float) { setImpl(sampler) }
    /// Unregister the channel; `sampleField(name, …)` returns 0 afterward.
    public func remove() { removeImpl() }
}

// MARK: - Event bus types

/// Field lifecycle events — the typed event bus vocabulary. `captured` / `released` mirror the JS
/// `field.on()` keys exactly (#1020): a `sink` body captured matter (the rising edge of accreting)
/// / released what it held (the falling edge, or a supernova). `enter` / `exit` / `met` / `focus` mirror
/// the JS keys too, and like JS they are delivered at the end of the frame, at most once per pair (or
/// per target and source, for `focus`). `tick` / `bodyAdd` / `bodyRemove` are native additions: JS hosts
/// have their own frame callback and DOM mutation events, a native host does not.
public enum FieldEvent: Hashable {
    case tick
    case bodyAdd
    case bodyRemove
    case captured
    case released
    /// Another body's centre crossed into this body's `range`. `body` is the ranged one, `other` crossed.
    case enter
    /// The other body crossed back out.
    case exit
    /// Two bodies' boxes came into contact: `body` and `other`.
    case met
    /// A ``FieldHandle/focus(_:_:)`` deposit landed; see ``FieldEventPayload/focus``.
    case focus
    /// A moving view (`body`) docked into a sink (`other`), or came back out of it. JS dispatches these
    /// as DOM events on the element (`field:captured`, `field:released`).
    case docked
    case undocked
    /// A moving view (`body`) went through a warp throat (`other`). JS: `field:relocated`.
    case relocated
}

/// The payload delivered to an `on` subscriber.
public struct FieldEventPayload {
    public let event: FieldEvent
    public let body: Body?
    public let particle: Particle?
    /// `captured`: the matter held at the rising edge; `released`: what was held at the rising edge
    /// (the falling edge) or the number of particles ejected (a supernova). Mirrors the JS `count`.
    public let count: Float
    /// `enter` / `exit` / `met`: the second body.
    public let other: Body?
    /// `focus`: the deposit's receipt.
    public let focus: FocusEvent?
    public init(event: FieldEvent, body: Body? = nil, particle: Particle? = nil, count: Float = 0,
                other: Body? = nil, focus: FocusEvent? = nil) {
        self.event = event; self.body = body; self.particle = particle; self.count = count
        self.other = other; self.focus = focus
    }
}

/// A live subscription returned by `FieldHandle.on`. Call `cancel()` to unsubscribe.
public final class Subscription {
    private let _cancel: () -> Void
    public init(_ cancel: @escaping () -> Void) { _cancel = cancel }
    public func cancel() { _cancel() }
}

// MARK: - Overlay renderer type

/// A named overlay renderer registered via `FieldHandle.registerOverlay`. The host's draw loop
/// calls `render(in:)` each frame after the underlay draw. Mirrors JS `registerOverlay`.
public protocol OverlayRenderer: AnyObject {
    func render(in handle: any FieldHandle)
}

// MARK: - Agent types

/// Spec for an agent. Two forms:
///
/// - **Sampled**: the app moves the agent. `position` reports where it is each tick and `onInfluence`
///   receives the net force the field exerts there.
/// - **Driven**, ``init(at:mass:maxSpeed:species:navigate:report:)``: the field moves the agent. It is a
///   particle that feels every body, and `report` follows it. This is the JS `AgentSpec`, and the form
///   that can navigate.
public struct AgentSpec {
    public var position: () -> Vec3
    public var range: Float
    public var tokens: [String]
    public var onInfluence: ((Vec3) -> Void)?
    public init(position: @escaping () -> Vec3, range: Float = 120, tokens: [String] = [],
                onInfluence: ((Vec3) -> Void)? = nil) {
        self.position = position; self.range = range; self.tokens = tokens; self.onInfluence = onInfluence
    }

    /// The live particle of a driven agent; nil on a sampled one.
    public private(set) var particle: Particle?

    /// An agent the field moves, starting at `at`. `maxSpeed` is in points per frame. `navigate` is the
    /// steering gain along the route from ``FieldHandle/navigate(to:obstacles:cell:)``
    /// (``NAV_AGENT_GAIN`` is the usual value); nil follows forces alone, and with no route set it has
    /// no effect. `report` runs after every step.
    public init(at start: Vec3, mass: Float = 1, maxSpeed: Float? = nil, species: Int? = nil,
                navigate: Float? = nil, report: @escaping (Particle) -> Void = { _ in }) {
        let p = Particle(position: start, mass: mass)
        p.maxSpeed = maxSpeed
        p.species = species
        p.navGain = navigate
        p.report = report
        self.init(position: { p.position })
        particle = p
    }
}

/// Handle returned by `FieldHandle.addAgent`. Call `remove()` to deregister. Mirrors JS `AgentHandle`.
public final class AgentHandle {
    public let spec: AgentSpec
    /// The live particle of a driven agent: set its position to teleport, its velocity to nudge.
    public var particle: Particle? { spec.particle }
    private let _remove: () -> Void
    public init(spec: AgentSpec, remove: @escaping () -> Void) { self.spec = spec; _remove = remove }
    public func remove() { _remove() }
}

// MARK: - FieldHandle protocol

/// The public field API — the handle returned by `createField`.
/// All spatial parameters are 3D; on 2D platforms pass z = 0.
public protocol FieldHandle: AnyObject {
    // ── scanning ──────────────────────────────────────────────────────────
    func scan()
    func rescan()   // alias

    // ── appearance ────────────────────────────────────────────────────────
    func setAccent(_ hex: String)
    func setPalette(_ palette: [String])
    func setRender(_ mode: RenderMode)
    func setOverlay(_ input: OverlayInput)
    func setWaveStyle(_ style: WaveStyle)
    func setWaveCenter(_ center: WaveCenter?)
    func setSeparation(_ strength: Float)

    // ── simulation toggles ────────────────────────────────────────────────
    func setFormation(_ name: String)
    func setAttention(_ on: Bool)
    func setCausality(_ on: Bool)
    func setHeatmap(_ on: Bool)

    // ── threads  (§10) ────────────────────────────────────────────────────
    func threads(_ list: [ThreadLink]?)

    // ── imperative interactions ────────────────────────────────────────────
    /// One-shot: shove + heat matter near `position` (§11).
    func burst(at position: Vec3, color: String?)
    /// Place / move a dynamic flow focus (§flowTo).
    func flowTo(_ position: Vec3, strength: Float?)
    func clearFlow()
    /// Put the cursor or finger in the field as a body with the identity `pointer`, and report where it
    /// is. Matter near a MOVING pointer inherits its motion. Call it on every move, and
    /// ``clearPointer()`` when the pointer leaves or lifts. Mirrors JS `pointer`.
    func pointer(_ position: Vec3, _ options: PointerOptions?)
    func clearPointer()
    /// Flare one body on its `pulse` channel. Additive up to 1, halving every ``PULSE_HALF_LIFE``
    /// seconds, and it moves no matter. A body that is not in this field, or has feedback off, is a
    /// no-op. Mirrors JS `pulse`.
    func pulse(_ body: BodyHandle, energy: Float)
    /// The same, for the body or bodies hosted by a native view.
    func pulse(view: AnyObject, energy: Float)

    /// Throw a moving view (`move` set) at a velocity in points per second, as a drag gesture's end
    /// reports it. Its spring brings it back. A body that does not move, or is docked, is a no-op.
    /// Mirrors JS `fling`.
    func fling(_ body: BodyHandle, velocity: Vec3)
    /// The same, for the body hosted by a native view.
    func fling(view: AnyObject, velocity: Vec3)

    // ── navigation  (JS #439) ─────────────────────────────────────────────
    /// Route every navigating agent to a goal around impassable boxes. Sweeps the whole field once, so
    /// call it when the goal or the geometry changes. Mirrors JS `navigate`.
    func navigate(to goal: Vec3, obstacles: [NavObstacle], cell: Float?)
    func clearNavigation()

    // ── focus  (experimental, JS #1063) ───────────────────────────────────
    /// Record that someone directed attention at a body, by identity. The deposit decays, deepens the
    /// body's forces while it lasts, and shows as `salience` in ``query(_:)`` and ``snapshot(_:)``. It
    /// may name a body that is not in the field yet. An empty id is a no-op. Mirrors JS `focus`.
    func focus(_ target: FieldBodyIdentity, _ input: FocusInput)
    /// The bodies being attended to now, ranked. Mirrors JS `focusState`.
    func focusState(_ options: FocusReadOptions) -> FocusState

    // ── atoms  (§seed) ────────────────────────────────────────────────────
    func seed(_ atoms: [AtomPayload])
    func atomAt(_ position: Vec3) -> AtomPayload?
    func focusAt(_ position: Vec3) -> AtomPayload?
    func clearFocus()

    // ── observability ─────────────────────────────────────────────────────
    func particleCount() -> Int
    func energy() -> EnergyReport
    func scrollV() -> Float
    /// Copy live particle state into a caller-owned buffer (stride 5: `x, y, z, heat, size`); returns
    /// the count written = `min(particleCount(), out.count / 5)`. Zero-alloc read-out an alternative
    /// renderer (a SceneKit / Metal swarm) draws from — mirrors JS `FieldHandle.readParticles`.
    func readParticles(into out: inout [Float]) -> Int
    /// The smooth diffused density scalar ∈ [0,1] at a point — the heatmap grid bilinearly sampled,
    /// or 0 when the heatmap layer is off. Mirrors JS `sampleScalar`.
    func sampleScalar(at p: Vec3) -> Float
    /// The gradient of that density field at a point (points up-slope, toward denser matter), or
    /// `.zero` when the heatmap is off — the forage-by-gradient read-out. Mirrors JS `sampleGradient`.
    func sampleGradient(at p: Vec3) -> Vec3

    // ── open inputs (field channels) ──────────────────────────────────────
    /// Register an external scalar field channel — the open *input* analog of the render surfaces
    /// (a moisture map, a season, a heat source). Returns a handle to swap the sampler live or remove
    /// it. Mirrors JS `addField`.
    func addField(_ name: String, _ sampler: @escaping (Float, Float) -> Float) -> FieldChannelHandle
    /// Sample a registered channel at `(x, y)`; `0` if no channel by that name. Mirrors JS `sampleField`.
    func sampleField(_ name: String, _ x: Float, _ y: Float) -> Float

    // ── programmatic bodies ───────────────────────────────────────────────
    /// Add a force source with no backing view — a body driven by code, positioned each frame by the
    /// spec's `rect` closure (a non-DOM host projects its mesh position through it). Survives `scan()`.
    /// Returns a handle to mutate its params live or remove it. Mirrors JS `addBody`.
    func addBody(_ spec: BodySpec) -> BodyHandle

    // ── relationship edges  (§addEdge) ────────────────────────────────────
    /// Declare a directed relationship between two programmatic bodies. The edge's `strength`
    /// rises while the source body is salient (density > 0.08) and decays while idle; `memory`
    /// accumulates longitudinally. Neither body needs a view. Mirrors JS `addEdge` (#603).
    /// Removing either endpoint body automatically removes the edge.
    @discardableResult
    func addEdge(_ from: BodyHandle, _ to: BodyHandle,
                 type: String, strength: Float, direction: EdgeDirection) -> EdgeHandle
    /// Snapshot all live edges. Mirrors JS `readEdges()`.
    func readEdges() -> [EdgeRecord]

    // ── scalar grid ───────────────────────────────────────────────────────
    /// Get or create a named `ScalarGrid` — the field-buffer substrate backing `diffuse`/`propagate`
    /// forces. Grids are lazily created and shared with the force system. Mirrors JS `grid(name)`.
    func grid(_ name: String) -> any ScalarGrid

    // ── visual tuning ─────────────────────────────────────────────────────
    /// Background / canvas clear colour (hex string) — the renderer clears to it each frame.
    /// `nil` = transparent. Mirrors JS `setBackground`.
    func setBackground(_ hex: String?)
    /// Device-pixel-ratio cap — the platform host clamps its backing-scale to this value.
    /// Mirrors JS `setDprCap`.
    func setDprCap(_ cap: Float)
    /// Quality tier 0–3 (0 = full, 3 = paused). The platform host adapts its draw complexity.
    /// Mirrors JS `setQualityTier`.
    func setQualityTier(_ tier: Int)

    // ── particle ids ──────────────────────────────────────────────────────
    /// Fill `out` with the stable integer ID of each live particle; return the particle count.
    /// IDs are assigned at pool creation and survive re-binding. Mirrors JS `readParticleIds`.
    func readParticleIds(into out: inout [Int]) -> Int

    // ── particle channel readout ──────────────────────────────────────────
    /// Sample each named scalar grid at every live particle's position and pack the results into
    /// `out` (stride = `names.count`). Returns the particle count. Mirrors JS `readParticleChannels`.
    func readParticleChannels(_ names: [String], into out: inout [Float]) -> Int

    // ── force probe ───────────────────────────────────────────────────────
    /// Net force vector a particle at (x, y) would experience from all active bodies.
    /// Mirrors JS `sample(x, y)`.
    func sample(x: Float, y: Float) -> Vec3

    // ── event bus ─────────────────────────────────────────────────────────
    /// Subscribe to a field event. Returns a `Subscription`; call `.cancel()` to unsubscribe.
    /// The `tick` event fires after each simulation frame. Mirrors JS `on(event, handler)`.
    @discardableResult
    func on(_ event: FieldEvent, _ handler: @escaping (FieldEventPayload) -> Void) -> Subscription

    // ── overlay registry ──────────────────────────────────────────────────
    /// Register a named overlay renderer — called by the host frame loop after underlay draw.
    func registerOverlay(_ key: String, _ renderer: any OverlayRenderer)
    /// Remove a registered overlay renderer.
    func removeOverlay(_ key: String)
    /// The live overlay registry — read by the host frame loop.
    var overlayRegistry: [String: any OverlayRenderer] { get }

    // ── agents ────────────────────────────────────────────────────────────
    /// Register an autonomous agent consumer. Each tick the engine evaluates the net force
    /// at the agent's `position()` and delivers it via `onInfluence`. Mirrors JS `addAgent`.
    @discardableResult
    func addAgent(_ spec: AgentSpec) -> AgentHandle

    // ── policy  (substrate — JS #892) ──────────────────────────────────────
    /// The field's current runtime ``FieldPolicy`` (a value copy). An empty policy when none was set.
    /// Mirrors JS `FieldHandle.policy`.
    var policy: FieldPolicy { get }
    /// Replace the runtime ``FieldPolicy`` live — what this host/session/user/app PERMITS. REPLACE (not
    /// merge): the field runs exactly the policy handed in. Reduced-motion still wins over it (a policy
    /// can lower motion but never raise it above what reduced-motion allows). Mirrors JS `setPolicy`.
    func setPolicy(_ policy: FieldPolicy)

    // ── projection registry  (substrate — JS critical-path 05) ─────────────
    /// The field's PROJECTION REGISTRY (JS `FieldHandle.projections`) — register named ``FieldProjection``s
    /// that map field STATE onto an output surface, and read their metadata back through `query()` /
    /// `snapshot()`. GOVERNANCE: a projection reveals state; it MAY NOT mutate the field (no forces, no body
    /// or metric writes) — enforced by the registry only ever calling `apply(reading, target)`, never the
    /// field. Bound projections auto-apply once per write phase (after feedback) via the after-tick hook.
    ///
    /// Portable surfaces on this native plane: `agent-json` (``agentJsonProjection(id:channels:label:accessibilityEquivalent:)``
    /// / ``agentJsonTarget()``) and a generic host `callback` (``callbackProjection(id:channels:label:accessibilityEquivalent:)``
    /// / ``callbackTarget(_:)``). The web surfaces (css / dom-attribute / svg) are web-first and live in
    /// `@fundamental-engine/dom`. Mirrors the JS `ProjectionRegistry` + the Kotlin `:fundamental-core` port.
    var projections: ProjectionRegistry { get }

    // ── agent permissions  (substrate — JS #894) ───────────────────────────
    /// Derive a READ-ONLY ``AgentFieldView`` scoped to a set of ``AgentCapability``s — the safe surface a
    /// Software Agent reads the field through. The returned view has NO mutation methods (enforced by its
    /// shape) and tightens every reading to the granted caps. It reads the same live field; it does not
    /// fork or copy it. Mirrors JS `forAgent`.
    func forAgent(_ options: AgentViewOptions) -> any AgentFieldView

    // ── substrate READ API: query  (JS #837 / critical-path 02) ─────────────
    /// Ask the live field a structured, READ-ONLY question — which bodies are here, what they're doing,
    /// how the field measures right now — without a render surface. Mirror of the JS
    /// `@fundamental-engine/core` `query()` (and the Kotlin `:fundamental-core` port); the returned
    /// ``FieldQueryResult`` has the same field names + shape, so a reading is identical across planes.
    ///
    /// A `nil` query is a global query (whole field, default include set). A
    /// ``FieldQueryAt/point(x:y:radius:)`` (radius default 240) or
    /// ``FieldQueryAt/rect(x:y:width:height:)`` scopes to a region — only bodies whose centre falls in
    /// the region are returned, and `influences` becomes meaningful (though empty in this port until the
    /// impulse accumulator lands). The `include` set filters which sections are computed; omitted ⇒
    /// bodies + metrics + relationships (plus influences for a local query).
    ///
    /// Read-only throughout: `query()` never mutates field state. Mirrors JS `FieldHandle.query`.
    func query(_ q: FieldQuery?) -> FieldQueryResult

    // ── substrate READ API: snapshot  (JS critical-path 03) ─────────────────
    /// Capture the field's STATE at this frame — a portable, serializable ``FieldSnapshot`` (bodies, their
    /// metrics + identity, the active formation, field-level metrics, relationships). This is *what the
    /// field was doing*, the basis for `diff`/`replay` (later follow-ups); DISTINCT from the perf-metrics
    /// snapshot. Mirror of the JS `@fundamental-engine/core` `snapshot()` (and the Kotlin
    /// `:fundamental-core` port) — same field names + shape so a capture is identical across planes.
    ///
    /// PRIVACY: each body's opaque `data` is WITHHELD by default — it is included only when `opts`
    /// (`includeData` / a permissive `profile`) opts in AND the runtime ``FieldPolicy`` permits body data.
    /// Relationships default in; `influences` / `projections` are present-but-empty in this port (no
    /// impulse accumulator / projection registry yet — the field names mirror JS so the shape stays
    /// identical).
    ///
    /// `createdAt` is the FIELD clock (`env.t`), not wall time — deterministic. `id` is `snap-<frame>-<n>`
    /// with a per-field sequence. Read-only throughout: `snapshot()` never mutates field state.
    func snapshot(_ opts: FieldSnapshotOptions?) -> FieldSnapshot

    // ── substrate READ API: diff  (JS critical-path 03) ─────────────────────
    /// Compare two ``FieldSnapshot``s and report what changed, by lane (bodies, relationships, metrics,
    /// formations). PURE — reads only the two snapshot objects, never the live field, and mutates nothing;
    /// delegates to the free function ``diffFieldSnapshots(_:_:)``. Because it takes both snapshots as
    /// arguments it needs no field access at all — it lives on the handle only for API symmetry with
    /// `snapshot()`. Mirror of the JS `@fundamental-engine/core` `field.diff(a, b)` (and the Kotlin
    /// `:fundamental-core` port) — same ``FieldDiff`` shape + field names + comparison semantics so a diff
    /// is identical across planes. Order-independent within each lane. See ``diffFieldSnapshots(_:_:)`` for
    /// the per-lane rules.
    func diff(_ a: FieldSnapshot, _ b: FieldSnapshot) -> FieldDiff

    // ── substrate READ API: replay  (JS critical-path 03 phase 2) ───────────
    /// Explain HOW the field changed from snapshot `a` to snapshot `b` — an ordered, narrated sequence of
    /// causes (formation activations → relationship shifts → body measurements → metric moves → force
    /// attributions), the substrate READ-API `replay` primitive. PURE: like ``diff(_:_:)`` it reads only the
    /// two snapshot objects, never touches this field's live state, and mutates nothing (pass any two
    /// captures); delegates to the free function ``replayFieldSnapshots(_:_:_:)``, which composes
    /// ``diffFieldSnapshots(_:_:)``. ``ReplayOptions/focus`` scopes the replay to one body id. Mirror of the
    /// JS `@fundamental-engine/core` `field.replay(a, b, opts)` (and the Kotlin `:fundamental-core` port) —
    /// same ``CausalReplay`` shape + field names + step ordering + phrasing so a replay is identical across
    /// planes. The `force` lane derives from each snapshot's `influences`; those are empty in this port (no
    /// impulse accumulator yet), so that lane is dormant while the structural lanes are fully live.
    func replay(_ a: FieldSnapshot, _ b: FieldSnapshot, _ opts: ReplayOptions) -> CausalReplay

    // ── lifecycle ─────────────────────────────────────────────────────────
    /// Pause the frame loop — the host's display link is cancelled and every bit of simulation state
    /// (pool, waves, grids, feedback, edges) is retained, ready to resume. Idempotent: pausing a
    /// paused field is a no-op. DISTINCT from `setVisible(false)` (which skips *drawing* while the
    /// sim keeps ticking) and from `destroy()` (teardown). An explicit `pause()` is *sticky*: the
    /// presentation-aware hosts auto-pause/resume through the visibility seam (app background,
    /// window occlusion), but a visibility resume never overrides an explicit pause. This is the
    /// caller-facing control for presentations the host cannot observe — SwiftUI does NOT set
    /// `isHidden` on views covered by `.sheet` / `.fullScreenCover`, so the presenter pauses the
    /// field itself (#605). The web analog is the automatic Page Visibility pause (`browserHost`'s
    /// `hidden()` + `onVisibility` → rAF cancelled).
    func pause()
    /// Resume a paused frame loop. Idempotent: resuming a running field is a no-op. The engine
    /// re-bases its frame clock so the first resumed frame runs at `dt = 1` — a long pause can
    /// never integrate as elapsed time (no teleporting matter).
    func resume()
    func setVisible(_ on: Bool)
    func destroy()

    /// The engine version, ``FIELD_VERSION``. Mirrors JS `version`.
    var version: String { get }
    /// What this runtime promises about determinism. Mirrors JS `guarantees`.
    var guarantees: FieldGuarantees { get }
}

/// Published, not inferred: the inputs a host can pin to make runs repeat, and the ones it cannot.
public struct FieldGuarantees: Sendable, Equatable {
    public let determinism = "conditionally-deterministic"
    public let controlledInputs = ["injected-rng", "clock"]
    public let uncontrolledInputs = ["host-geometry", "body-ordering"]
    public let requirements = ["inject the rng", "dt === 1 for cross-run equivalence", "identical host geometry"]
    public let crossPlaneTolerance = 1e-6
    public init() {}
}

public extension FieldHandle {
    var version: String { FIELD_VERSION }
    var guarantees: FieldGuarantees { FieldGuarantees() }
    func pointer(_ position: Vec3) { pointer(position, nil) }
    func pulse(_ body: BodyHandle) { pulse(body, energy: 1) }
    func pulse(view: AnyObject) { pulse(view: view, energy: 1) }
    func navigate(to goal: Vec3, obstacles: [NavObstacle] = []) { navigate(to: goal, obstacles: obstacles, cell: nil) }
    func focus(_ id: String, _ input: FocusInput = FocusInput()) { focus(FieldBodyIdentity(id: id), input) }
    func focus(_ target: FieldBodyIdentity) { focus(target, FocusInput()) }
    func focusState() -> FocusState { focusState(FocusReadOptions()) }
}
