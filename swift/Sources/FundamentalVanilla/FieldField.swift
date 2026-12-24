import Foundation
import FundamentalCore
import FundamentalPlatform
#if canImport(UIKit)
import UIKit
#endif
#if canImport(AppKit) && !targetEnvironment(macCatalyst)
import AppKit
#endif
#if canImport(RealityKit) && os(visionOS)
import RealityKit
#endif

// MARK: - MountPoint

/// Anything that can host a field render surface.
/// Extend your own view types to conform — the engine never imports UIKit/AppKit directly.
public protocol FieldMountPoint: AnyObject {
    /// The frame of this mount point in screen coordinates, used to size the field.
    var fieldFrame: CGRect { get }
    /// Add a sublayer / subview / child entity that the field renders into.
    func addFieldSurface(_ surface: AnyObject)
    /// Remove a previously-added field surface.
    func removeFieldSurface(_ surface: AnyObject)
}

// MARK: - FieldField

/// The universal imperative field — the Swift equivalent of `FieldField` in @fundamental-engine/vanilla.
///
/// ```swift
/// import FundamentalVanilla
///
/// // Attach to any FieldMountPoint (UIView, NSView, or RealityKit Entity)
/// let field = FieldField(in: myView)
/// field.scan()
/// field.burst(at: .init(200, 300, 0))
/// field.setFormation("wells")
/// // …
/// field.destroy()
/// ```
///
/// The platform host is selected internally at compile time — callers never reference
/// UIKit, AppKit, or RealityKit directly through this API.
public final class FieldField: FieldHandle {

    private let handle: any FieldHandle
    /// True when FieldField created the render surface (and must remove it on destroy).
    private let managed: Bool
    /// The managed engine (concrete) — so `setRender` can attach a surface lazily when a
    /// signals-only field (render `none`) starts drawing. nil for the unmanaged form.
    private let managedEngine: FieldEngine?
    /// The host's display scale captured at mount. Surfaces are sized through `managedScale`,
    /// which applies the `dprCap` and quality-tier ceilings to it.
    private let hostScale: Float
    private var dprCap: Float?
    private var qualityTier: Int
    /// The scale every managed surface takes: one ceiling for all of them.
    private var managedScale: CGFloat {
        CGFloat(effectiveSurfaceScale(hostScale: hostScale, dprCap: dprCap, qualityTier: qualityTier))
    }
    /// The mount point this field was attached to.
    private weak var mountPoint: (any FieldMountPoint)?
    /// The managed render surfaces added to the mount (Metal layer + CG readings layer
    /// in the hybrid, or the single CG layer), in mount order.
    private var surfaces: [AnyObject] = []

    // MARK: Init

    /// Attach a field to `mountPoint`. A render surface is created and added automatically.
    ///
    /// `depth` gives a flat mount's field a shallow z volume (pt): 0 — the default — is the
    /// flat field, byte-identical to the JS engine; > 0 lets matter drift in z, rendered
    /// through a perspective projection (size/opacity recede with depth). The simulation is
    /// 3D either way — depth only opens the third axis of the *volume*, never the math.
    /// A RealityKit mount ignores it (a volumetric host defines its own extent).
    public init(in mountPoint: any FieldMountPoint, options: FieldOptions = .init(), depth: Float = 0) {
        let host = FieldField.makeHost(for: mountPoint, depth: depth)
        let engine = FieldEngine(host: host, options: options)
        self.handle = engine
        self.managed = true
        self.managedEngine = engine
        self.hostScale = host.volume.scale
        self.dprCap = options.dprCap
        self.qualityTier = options.qualityTier
        self.mountPoint = mountPoint

        // Managed render surfaces — skipped entirely in signals-only mode (render "none") with no
        // reading declared, matching the JS no-allocation guarantee (§13.7). `setRender` out of
        // "none", or a `setOverlay` that turns a reading on, attaches them lazily (so a signals-only
        // field can start drawing later, like the JS engine). A signals-only field that declares a
        // READING gets its surface now: §13.7 as amended by Field Surfaces gates matter and readings
        // separately, and on this plane they share one surface stack.
        if options.render != .none_ || options.overlay.isActive { attachManagedSurfaces() }
    }

    /// Drive a field on a host you supply — the unmanaged form.
    /// Use this when you want full control of the render surface lifecycle.
    public init(host: any FieldHost, options: FieldOptions = .init(), renderer: (any FieldRenderer)? = nil) {
        let engine = FieldEngine(host: host, options: options)
        engine.renderer = renderer
        self.handle = engine
        self.managed = false
        self.managedEngine = nil   // unmanaged: the caller owns the render surface lifecycle
        self.hostScale = 1
        self.dprCap = options.dprCap
        self.qualityTier = options.qualityTier
    }

    /// Attach the managed render surface(s) to the mount and wire them into the engine — the init
    /// path, reused by `setRender` to create a surface lazily when leaving signals-only mode.
    /// A no-op when unmanaged, when surfaces already exist, or with no QuartzCore.
    private func attachManagedSurfaces() {
        #if canImport(QuartzCore)
        guard managed, surfaces.isEmpty, let engine = managedEngine, let mountPoint else { return }
        #if canImport(Metal)
        if let hybrid = HybridFieldRenderer(scale: managedScale) {
            engine.renderer = hybrid
            mountPoint.addFieldSurface(hybrid.metal.metalLayer) // beneath
            mountPoint.addFieldSurface(hybrid.cg.surface)       // readings above
            self.surfaces = [hybrid.metal.metalLayer, hybrid.cg.surface]
            return
        }
        #endif
        let renderer = CoreGraphicsFieldRenderer(scale: managedScale)
        engine.renderer = renderer
        mountPoint.addFieldSurface(renderer.surface)
        self.surfaces = [renderer.surface]
        #endif
    }

    // MARK: FieldHandle forwarding

    public func scan()    { handle.scan() }
    public func rescan()  { handle.rescan() }

    public func setAccent(_ hex: String)                  { handle.setAccent(hex) }
    public func setPalette(_ palette: [String])           { handle.setPalette(palette) }
    public func setRender(_ mode: RenderMode) {
        handle.setRender(mode)
        // leaving signals-only: a managed field built with render "none" has no surface yet —
        // attach one now so it actually draws (idempotent once surfaces exist).
        if mode != .none_ { attachManagedSurfaces() }
    }
    public func setOverlay(_ input: OverlayInput) {
        handle.setOverlay(input)
        // a reading going active on a signals-only field needs a surface to draw on — the Swift
        // counterpart of core's lazy `ensureOverlaySurface` (idempotent once surfaces exist).
        if input.isActive { attachManagedSurfaces() }
    }
    public func setWaveStyle(_ style: WaveStyle)          { handle.setWaveStyle(style) }
    public func setWaveCenter(_ center: WaveCenter?)      { handle.setWaveCenter(center) }
    public func setSeparation(_ strength: Float)          { handle.setSeparation(strength) }
    public func setFormation(_ name: String)              { handle.setFormation(name) }
    public func setAttention(_ on: Bool)                  { handle.setAttention(on) }
    public func setCausality(_ on: Bool)                  { handle.setCausality(on) }
    public func setHeatmap(_ on: Bool)                    { handle.setHeatmap(on) }

    public func threads(_ list: [ThreadLink]?)            { handle.threads(list) }

    public func burst(at position: Vec3, color: String? = nil) { handle.burst(at: position, color: color) }
    public func flowTo(_ position: Vec3, strength: Float? = nil) { handle.flowTo(position, strength: strength) }
    public func clearFlow()                               { handle.clearFlow() }

    public func pointer(_ position: Vec3, _ options: PointerOptions? = nil) { handle.pointer(position, options) }
    public func clearPointer()                            { handle.clearPointer() }
    public func pulse(_ body: BodyHandle, energy: Float = 1) { handle.pulse(body, energy: energy) }
    public func pulse(view: AnyObject, energy: Float = 1) { handle.pulse(view: view, energy: energy) }
    public func navigate(to goal: Vec3, obstacles: [NavObstacle] = [], cell: Float? = nil) {
        handle.navigate(to: goal, obstacles: obstacles, cell: cell)
    }
    public var version: String                            { handle.version }
    public var guarantees: FieldGuarantees                { handle.guarantees }
    public func fling(_ body: BodyHandle, velocity: Vec3) { handle.fling(body, velocity: velocity) }
    public func fling(view: AnyObject, velocity: Vec3)    { handle.fling(view: view, velocity: velocity) }
    public func clearNavigation()                         { handle.clearNavigation() }
    public func focus(_ target: FieldBodyIdentity, _ input: FocusInput = FocusInput()) { handle.focus(target, input) }
    public func focusState(_ options: FocusReadOptions = FocusReadOptions()) -> FocusState { handle.focusState(options) }

    public func seed(_ atoms: [AtomPayload])              { handle.seed(atoms) }
    public func atomAt(_ position: Vec3) -> AtomPayload?  { handle.atomAt(position) }
    public func focusAt(_ position: Vec3) -> AtomPayload? { handle.focusAt(position) }
    public func clearFocus()                              { handle.clearFocus() }

    public func particleCount() -> Int                    { handle.particleCount() }
    public func readParticles(into out: inout [Float]) -> Int { handle.readParticles(into: &out) }
    public func readParticleIds(into out: inout [Int]) -> Int { handle.readParticleIds(into: &out) }
    public func readParticleChannels(_ names: [String], into out: inout [Float]) -> Int { handle.readParticleChannels(names, into: &out) }
    public func sample(x: Float, y: Float) -> Vec3        { handle.sample(x: x, y: y) }
    @discardableResult
    public func on(_ event: FieldEvent, _ handler: @escaping (FieldEventPayload) -> Void) -> Subscription { handle.on(event, handler) }
    public func registerOverlay(_ key: String, _ renderer: any OverlayRenderer) { handle.registerOverlay(key, renderer) }
    public func removeOverlay(_ key: String) { handle.removeOverlay(key) }
    public var overlayRegistry: [String: any OverlayRenderer] { handle.overlayRegistry }
    @discardableResult
    public func addAgent(_ spec: AgentSpec) -> AgentHandle { handle.addAgent(spec) }
    public func sampleScalar(at p: Vec3) -> Float         { handle.sampleScalar(at: p) }
    public func sampleGradient(at p: Vec3) -> Vec3        { handle.sampleGradient(at: p) }
    public func addField(_ name: String, _ sampler: @escaping (Float, Float) -> Float) -> FieldChannelHandle { handle.addField(name, sampler) }
    public func sampleField(_ name: String, _ x: Float, _ y: Float) -> Float { handle.sampleField(name, x, y) }
    public func addBody(_ spec: BodySpec) -> BodyHandle { handle.addBody(spec) }
    @discardableResult
    public func addEdge(_ from: BodyHandle, _ to: BodyHandle,
                        type: String, strength: Float = 0.5,
                        direction: EdgeDirection = .bidirectional) -> EdgeHandle {
        handle.addEdge(from, to, type: type, strength: strength, direction: direction)
    }
    public func readEdges() -> [EdgeRecord]               { handle.readEdges() }
    public func energy() -> EnergyReport                  { handle.energy() }
    public func scrollV() -> Float                        { handle.scrollV() }

    public func grid(_ name: String) -> any ScalarGrid    { handle.grid(name) }
    public func setBackground(_ hex: String?)             { handle.setBackground(hex) }
    public func setDprCap(_ cap: Float) {
        handle.setDprCap(cap)
        dprCap = cap
        applyManagedScale()
    }
    public func setQualityTier(_ tier: Int) {
        handle.setQualityTier(tier)
        qualityTier = tier
        applyManagedScale()
    }

    /// Push the current ceiling to the live managed surfaces. A no-op when unmanaged (the caller
    /// owns the surface) or before a surface exists (it is created at the current scale).
    private func applyManagedScale() {
        #if canImport(QuartzCore)
        guard managed, let renderer = managedEngine?.renderer else { return }
        #if canImport(Metal)
        if let hybrid = renderer as? HybridFieldRenderer { hybrid.scale = managedScale; return }
        #endif
        (renderer as? CoreGraphicsFieldRenderer)?.scale = managedScale
        #endif
    }

    /// Pause the frame loop — display link stopped, all simulation state retained. Sticky across
    /// host visibility changes; idempotent. See ``FieldHandle/pause()`` (#605).
    public func pause()                                   { handle.pause() }
    /// Resume a paused frame loop — idempotent; the first resumed frame runs at `dt = 1`.
    /// See ``FieldHandle/resume()``.
    public func resume()                                  { handle.resume() }
    public func setVisible(_ on: Bool)                    { handle.setVisible(on) }

    /// The field's PROJECTION REGISTRY (substrate — JS critical-path 05). Register named projections that
    /// reveal field state on an output surface (agent-json / callback / web). See ``FieldHandle/projections``.
    public var projections: ProjectionRegistry            { handle.projections }

    /// The field's current runtime ``FieldPolicy`` (substrate — JS #892).
    public var policy: FieldPolicy                        { handle.policy }
    /// Replace the runtime ``FieldPolicy`` live (substrate — JS #892).
    public func setPolicy(_ policy: FieldPolicy)          { handle.setPolicy(policy) }

    /// Derive a READ-ONLY, capability-scoped ``AgentFieldView`` (substrate — JS #894).
    public func forAgent(_ options: AgentViewOptions) -> any AgentFieldView { handle.forAgent(options) }

    /// Ask the live field a structured, READ-ONLY question (substrate READ API — JS #837). See
    /// ``FieldHandle/query(_:)``.
    public func query(_ q: FieldQuery? = nil) -> FieldQueryResult { handle.query(q) }

    /// Capture the field's STATE at this frame (substrate READ API — JS critical-path 03). See
    /// ``FieldHandle/snapshot(_:)``.
    public func snapshot(_ opts: FieldSnapshotOptions? = nil) -> FieldSnapshot { handle.snapshot(opts) }

    /// Compare two field snapshots — a PURE diff, by lane (substrate READ API — JS critical-path 03). See
    /// ``FieldHandle/diff(_:_:)``.
    public func diff(_ a: FieldSnapshot, _ b: FieldSnapshot) -> FieldDiff { handle.diff(a, b) }

    /// Explain HOW the field changed between two snapshots — a PURE, ordered causal replay (substrate READ
    /// API — JS critical-path 03 phase 2). See ``FieldHandle/replay(_:_:_:)``.
    public func replay(_ a: FieldSnapshot, _ b: FieldSnapshot,
                       _ opts: ReplayOptions = ReplayOptions()) -> CausalReplay { handle.replay(a, b, opts) }

    public func destroy() {
        handle.destroy()
        // remove the managed render surfaces, mirroring `destroy()` removing the managed canvas.
        if managed, let mountPoint {
            for s in surfaces { mountPoint.removeFieldSurface(s) }
        }
        surfaces = []
    }

    // MARK: Platform host factory

    private static func makeHost(for mountPoint: any FieldMountPoint, depth: Float) -> any FieldHost {
        #if canImport(RealityKit) && os(visionOS)
        if let mount = mountPoint as? RealityKitMountPoint,
           let entity = mount.fieldEntity as? Entity {
            return RealityFieldHost(root: entity) // volumetric by construction; depth n/a
        }
        #endif
        #if canImport(AppKit) && !targetEnvironment(macCatalyst)
        if let nsView = mountPoint as? NSView {
            return AppKitFieldHost(rootView: nsView, depth: depth)
        }
        #endif
        #if canImport(UIKit)
        if let uiView = mountPoint as? UIView {
            return UIKitFieldHost(rootView: uiView, depth: depth)
        }
        #endif
        // Fallback — callers can also pass a fully custom host via init(host:options:).
        fatalError("FieldField: unsupported mount point type \(type(of: mountPoint)). Use init(host:options:) for custom platforms.")
    }
}

// MARK: - mountField

/// Create and start a field attached to `mountPoint` — the free-function form.
/// Mirrors `mountField` from @fundamental-engine/vanilla. `depth` as in `FieldField.init(in:options:depth:)`.
///
/// ```swift
/// let handle = mountField(in: myView)
/// handle.scan()
/// ```
public func mountField(in mountPoint: any FieldMountPoint, options: FieldOptions = .init(), depth: Float = 0) -> any FieldHandle {
    FieldField(in: mountPoint, options: options, depth: depth)
}

// MARK: - RealityKitMountPoint (visionOS)

/// Adopt this on types that wrap a RealityKit Entity as a field mount point.
public protocol RealityKitMountPoint: FieldMountPoint {
    var fieldEntity: AnyObject { get }   // typed as AnyObject to avoid unconditional RealityKit import
}
