#if canImport(AppKit) && !targetEnvironment(macCatalyst)
import AppKit
import FundamentalCore
import FundamentalPlatform

// MARK: - AppKitFieldHost

/// The FieldHost implementation for AppKit (macOS).
final class AppKitFieldHost: FieldHost {
    private weak var rootView: NSView?
    private var displayLink: CADisplayLink?
    private var frameCallback: ((TimeInterval) -> Void)?
    private var visibilityObservers: [() -> Void] = []
    /// Simulation depth (pt). 0 = flat (the default, byte-identical to the JS field);
    /// > 0 gives the field a shallow volume rendered through a perspective projection.
    private let depth: Float

    public init(rootView: NSView, depth: Float = 0) {
        self.rootView = rootView
        defer { FieldRootClaims.claim(rootView, by: self) }
        self.depth = max(0, depth)
        setupNotifications()
    }

    /// The focused view is the window's first responder, or the control being edited when that is a field
    /// editor. The next one follows `nextValidKeyView` to the first view inside a DIFFERENT candidate.
    public func tabFocus(among views: [AnyObject]) -> (current: AnyObject, next: AnyObject?)? {
        guard let window = rootView?.window, var focused = window.firstResponder as? NSView else { return nil }
        if let editor = focused as? NSText, editor.isFieldEditor, let control = editor.delegate as? NSView {
            focused = control
        }
        let candidates = views.compactMap { $0 as? NSView }
        // the nearest candidate holding a view
        func owner(_ view: NSView) -> NSView? {
            var v: NSView? = view
            while let at = v {
                if let hit = candidates.first(where: { $0 === at }) { return hit }
                v = at.superview
            }
            return nil
        }
        guard let current = owner(focused) else { return nil }
        var seen: Set<ObjectIdentifier> = [ObjectIdentifier(focused)]
        var step = focused.nextValidKeyView
        while let view = step, seen.insert(ObjectIdentifier(view)).inserted {
            if let hit = owner(view), hit !== current { return (current, hit) }
            step = view.nextValidKeyView
        }
        return (current, nil)
    }

    public func release() {
        motions.restoreAll()
        FieldRootClaims.release(by: self)
    }

    private let motions = ElementMotions()

    /// The view is drawn through its layer's transform. AppKit still delivers clicks at the layout slot.
    public func move(_ viewRef: AnyObject, _ motion: ElementMotion?) {
        guard let view = viewRef as? NSView, let root = rootView else { return }
        motions.apply(motion, to: view, in: root)
    }

    deinit {
        FieldRootClaims.release(by: self)
        NotificationCenter.default.removeObserver(self)
        displayLink?.invalidate()
    }

    // MARK: FieldHost — geometry

    public var volume: FieldVolume {
        // the mount IS the field: per-view embeddings size to their own bounds.
        let bounds = rootView?.bounds ?? .zero
        let scale = rootView?.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 1
        return FieldVolume(
            width:  Float(bounds.width),
            height: Float(bounds.height),
            depth:  depth,   // 0 = flat; > 0 = a shallow volume behind the surface
            scale:  Float(scale)
        )
    }

    public var scrollY: Float { Float(rootView?.enclosingScrollView?.documentVisibleRect.origin.y ?? 0) }
    public var scrollHeight: Float {
        guard let sv = rootView?.enclosingScrollView, let doc = sv.documentView else { return 0 }
        return Float(max(0, doc.bounds.height - sv.contentView.bounds.height))
    }

    public var prefersReducedMotion: Bool {
        NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }

    /// Explicit host-level pause SPI (#605), the `UIKitFieldHost` mirror — folded into `isHidden`,
    /// so flipping it drives the engine's auto-pause through the visibility seam. Callers holding
    /// a `FieldHandle` should prefer `pause()` / `resume()` on the handle.
    public var isPaused: Bool = false {
        didSet { if oldValue != isPaused { fireVisibility() } }
    }

    /// The app is hidden (⌘H / `NSApplication` hide) — the macOS analog of `document.hidden`.
    private var appHidden = false
    /// This view's window is fully occluded (covered / minimized / on another Space).
    private var occluded = false

    public var isHidden: Bool {
        guard let view = rootView else { return true }
        return view.isHidden || isPaused || appHidden || occluded
    }

    // MARK: FieldHost — loop (CADisplayLink, macOS 14)
    //
    // NSView.displayLink fires on the MAIN run loop, coalesced by Core Animation — a
    // missed frame is dropped, never queued. (The previous CVDisplayLink + main.async
    // approach enqueued a block per display tick unconditionally: on a 120Hz panel with
    // a busy main thread the backlog grew without bound — the classic lag spiral — and
    // the simulation ran at 2× speed besides.) The 60Hz clamp keeps the sim cadence the
    // engine's constants were tuned for (dt = 1 per frame at 60fps, same as the JS rAF).

    public func scheduleFrame(_ callback: @escaping (TimeInterval) -> Void) -> AnyObject {
        frameCallback = callback
        guard let view = rootView else { return NSObject() }
        let link = view.displayLink(target: self, selector: #selector(displayLinkFired(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        displayLink = link
        return link
    }

    @objc private func displayLinkFired(_ link: CADisplayLink) {
        frameCallback?(link.timestamp)
    }

    public func cancelFrame(_ token: AnyObject) {
        displayLink?.invalidate()
        displayLink = nil
        frameCallback = nil
    }

    // MARK: FieldHost — events

    /// Real resize wiring: reports each change of the mount's frame. The engine keeps the swarm
    /// through the gesture and rebuilds its pool once after the changes stop (as the JS engine does).
    public func onResize(_ callback: @escaping () -> Void) -> () -> Void {
        guard let view = rootView else { return {} }
        view.postsFrameChangedNotifications = true
        let token = NotificationCenter.default.addObserver(
            forName: NSView.frameDidChangeNotification, object: view, queue: .main
        ) { _ in callback() }
        return { NotificationCenter.default.removeObserver(token) }
    }

    public func onScroll(_ callback: @escaping () -> Void) -> () -> Void { { } }
    public func onVisibility(_ callback: @escaping () -> Void) -> () -> Void {
        visibilityObservers.append(callback)
        let idx = visibilityObservers.count - 1
        return { [weak self] in self?.visibilityObservers.remove(at: idx) }
    }
    public func onInput(_ callback: @escaping () -> Void) -> () -> Void { { } }

    // MARK: Notifications — the presentation-aware lifecycle (#605)
    //
    // The macOS analog of the web's Page Visibility pause: while the app is hidden (⌘H) or this
    // view's window is fully occluded (covered / minimized / another Space), `isHidden` reads true
    // and the visibility seam fires, so the engine stops the display link entirely; on return it
    // fires again and the engine restarts. Mirrors `UIKitFieldHost`'s background/foreground pair.

    private func setupNotifications() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(appDidHide),
                       name: NSApplication.didHideNotification, object: nil)
        nc.addObserver(self, selector: #selector(appDidUnhide),
                       name: NSApplication.didUnhideNotification, object: nil)
        // Occlusion fires for every window; filtered to this view's window in the handler.
        nc.addObserver(self, selector: #selector(occlusionChanged(_:)),
                       name: NSWindow.didChangeOcclusionStateNotification, object: nil)
    }

    @objc private func appDidHide() {
        appHidden = true
        fireVisibility()
    }

    @objc private func appDidUnhide() {
        appHidden = false
        fireVisibility()
    }

    @objc private func occlusionChanged(_ note: Notification) {
        guard let window = note.object as? NSWindow, window === rootView?.window else { return }
        occluded = !window.occlusionState.contains(.visible)
        fireVisibility()
    }

    private func fireVisibility() {
        visibilityObservers.forEach { $0() }
    }

    // MARK: FieldHost — projection

    /// Flat at depth 0; a shallow perspective once the field has volume.
    public var projection: any HostProjection {
        depth > 0 ? PerspectiveProjection(focalLength: max(depth * 4, 200)) : FlatProjection()
    }

    // MARK: FieldHost — body scanning

    public func scanBodies() -> [Body] {
        guard let root = rootView else { return [] }
        var bodies: [Body] = []
        walk(view: root, stopAt: FieldRootClaims.boundaries(from: root), into: &bodies)
        return bodies
    }

    /// A nested field owns its root and everything under it, so the walk stops there.
    private func walk(view: NSView, stopAt boundaries: Set<ObjectIdentifier>, into bodies: inout [Body]) {
        if boundaries.contains(ObjectIdentifier(view)) { return }
        if let provider = view as? NSFieldBodyProvider { bodies.append(contentsOf: provider.fieldBodies) }
        for sub in view.subviews { walk(view: sub, stopAt: boundaries, into: &bodies) }
    }

    /// A view is attached while it is the root or one of its descendants.
    public func isAttached(_ viewRef: AnyObject) -> Bool {
        guard let view = viewRef as? NSView, let root = rootView else { return false }
        return view.isDescendant(of: root)
    }

    public func worldBox(of viewRef: AnyObject) -> Box? {
        guard let view = viewRef as? NSView, let root = rootView else { return nil }
        let frame = view.convert(view.bounds, to: root)
        let moved = motions.translation(of: view) // `convert` does not see layer transforms
        return Box(
            center:      Vec3(Float(frame.midX + moved.x), Float(frame.midY + moved.y), 0),
            halfExtents: Vec3(Float(frame.width / 2), Float(frame.height / 2), 0)
        )
    }
}

public protocol NSFieldBodyProvider: NSView {
    var fieldBody: Body { get }
    /// Every body this view contributes. Defaults to `[fieldBody]`; override it to host several
    /// co-located bodies, such as an expanded preset. Give each one `view = self` so it tracks the view.
    var fieldBodies: [Body] { get }
}

public extension NSFieldBodyProvider {
    var fieldBodies: [Body] { [fieldBody] }
}

#endif
