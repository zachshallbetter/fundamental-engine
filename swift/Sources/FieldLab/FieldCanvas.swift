#if os(macOS)
import AppKit
import simd
import FundamentalCore
import FundamentalVanilla
import FieldLabKit

// MARK: - BodyCardView
//
// A real piece of UI that is also a field body: it exerts the forces its tokens declare,
// and the field writes back — the card glows with its gathered density (`d`), brightens
// when neighbours spill light into it (`lit`), and fills as it accretes (`load`).
// Hovering engages it, exactly like hover/focus engages a DOM body.

final class BodyCardView: NSView, NSFieldBodyProvider {
    let fieldBody: Body
    private let titleField = NSTextField(labelWithString: "")
    private let tokenField = NSTextField(labelWithString: "")
    private let readoutField = NSTextField(labelWithString: "")
    private var tracking: NSTrackingArea?
    private let pinnedEngaged: Bool
    private let isSink: Bool

    /// The card's identity color — its primary force token's canon/lab color. Every
    /// surface that names this force (sidebar, chip, this card) shares it.
    private let identity: NSColor
    private let identityRGB: RGB

    // feedback sublayers
    private let stripe = CALayer()      // identity stripe (left edge)
    private let loadFill = CALayer()    // sink accretion rising from the bottom
    private let meter = CALayer()       // the d meter track
    private let meterFill = CALayer()   // the d meter fill — literally --d
    private let nextRing = CAShapeLayer() // dashed while Tab would land here next

    var name: String { titleField.stringValue }
    /// Takes key focus, so Tab moves through the cards.
    var isFocusable = false

    init(spec: CardSpec, body: Body) {
        self.pinnedEngaged = spec.engaged
        self.isSink = spec.tokens.contains("sink")
        self.fieldBody = body
        let rgb = hexToRgb(cardColor(tokens: spec.tokens))
        self.identityRGB = rgb
        self.identity = NSColor(calibratedRed: CGFloat(rgb.x / 255), green: CGFloat(rgb.y / 255),
                                blue: CGFloat(rgb.z / 255), alpha: 1)
        super.init(frame: .zero)
        body.view = self

        wantsLayer = true
        layer?.cornerRadius = 12
        layer?.cornerCurve = .continuous // the Apple squircle, not a plain round-rect
        layer?.borderWidth = 1
        layer?.backgroundColor = NSColor(calibratedWhite: 0.09, alpha: 0.92).cgColor
        layer?.borderColor = identity.withAlphaComponent(0.22).cgColor
        layer?.shadowColor = identity.cgColor // the glow is the force's own color
        layer?.shadowOffset = .zero
        layer?.shadowRadius = 18
        layer?.shadowOpacity = 0
        layer?.masksToBounds = false

        // identity stripe — the force's color as a constant mark on the element
        stripe.backgroundColor = identity.withAlphaComponent(0.85).cgColor
        stripe.cornerRadius = 1.5
        // sink load — the capture ledger rising behind the content
        loadFill.backgroundColor = identity.withAlphaComponent(0.16).cgColor
        loadFill.cornerRadius = 12
        loadFill.cornerCurve = .continuous
        // the d meter — the --d measurement, drawn as data
        meter.backgroundColor = NSColor(calibratedWhite: 1, alpha: 0.08).cgColor
        meter.cornerRadius = 1.5
        meterFill.backgroundColor = identity.cgColor
        meterFill.cornerRadius = 1.5
        for l in [loadFill, stripe, meter, meterFill] {
            l.actions = ["bounds": NSNull(), "position": NSNull(), "backgroundColor": NSNull(), "opacity": NSNull()]
            layer?.addSublayer(l)
        }

        titleField.stringValue = spec.label
        titleField.font = .preferredFont(forTextStyle: .headline)
        titleField.textColor = .labelColor
        tokenField.stringValue = spec.tokens.joined(separator: " · ")
        tokenField.font = .monospacedSystemFont(ofSize: NSFont.preferredFont(forTextStyle: .caption2).pointSize, weight: .regular)
        tokenField.textColor = identity.withAlphaComponent(0.75)
        readoutField.stringValue = isSink ? "load 0%" : "d 0.00"
        readoutField.font = .monospacedSystemFont(ofSize: 9, weight: .medium)
        readoutField.textColor = .tertiaryLabelColor
        readoutField.alignment = .right
        for f in [titleField, tokenField, readoutField] {
            f.translatesAutoresizingMaskIntoConstraints = false
            addSubview(f)
        }
        NSLayoutConstraint.activate([
            titleField.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            titleField.topAnchor.constraint(equalTo: topAnchor, constant: 11),
            tokenField.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            tokenField.topAnchor.constraint(equalTo: titleField.bottomAnchor, constant: 2),
            readoutField.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            readoutField.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            titleField.trailingAnchor.constraint(lessThanOrEqualTo: readoutField.leadingAnchor, constant: -6),
        ])
        titleField.lineBreakMode = .byTruncatingTail
        titleField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        nextRing.fillColor = nil
        nextRing.strokeColor = NSColor.white.withAlphaComponent(0.7).cgColor
        nextRing.lineWidth = 1.5
        nextRing.lineDashPattern = [5, 4]
        nextRing.isHidden = true
        layer?.addSublayer(nextRing)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        stripe.frame = CGRect(x: 6, y: 10, width: 3, height: bounds.height - 20)
        meter.frame = CGRect(x: 16, y: bounds.height - 10, width: bounds.width - 32, height: 3)
        nextRing.path = CGPath(roundedRect: bounds.insetBy(dx: -5, dy: -5), cornerWidth: 16, cornerHeight: 16, transform: nil)
        // fills update in apply(); keep their tracks in place on resize
        meterFill.frame = CGRect(x: 16, y: bounds.height - 10, width: meterFill.frame.width, height: 3)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow],
                               owner: self, userInfo: nil)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseEntered(with event: NSEvent) {
        fieldBody.isEngaged = true
    }

    override func mouseExited(with event: NSEvent) {
        fieldBody.isEngaged = pinnedEngaged // pinned cards stay engaged (sources, demos)
    }

    // MARK: key focus

    override var acceptsFirstResponder: Bool { isFocusable }
    override var canBecomeKeyView: Bool { isFocusable && super.canBecomeKeyView }
    var onFocus: (() -> Void)?
    /// AppKit focuses a clicked view before it delivers the click; this keeps the click from counting twice.
    private var focusedByThisClick = false

    /// Focus the card, or count again if it already has focus.
    func click() {
        defer { focusedByThisClick = false }
        if focusedByThisClick { return }
        if window?.firstResponder === self { onFocus?() } else { window?.makeFirstResponder(self) }
    }

    override func becomeFirstResponder() -> Bool {
        fieldBody.isEngaged = true
        focusedByThisClick = NSApp.currentEvent?.type == .leftMouseDown
        onFocus?()
        return super.becomeFirstResponder()
    }

    override func resignFirstResponder() -> Bool {
        fieldBody.isEngaged = pinnedEngaged
        return super.resignFirstResponder()
    }

    override func keyDown(with event: NSEvent) {
        if isFocusable, event.charactersIgnoringModifiers == "\t" { window?.selectNextKeyView(self) }
        else if isFocusable, event.specialKey == .backTab { window?.selectPreviousKeyView(self) }
        else { super.keyDown(with: event) }
    }

    /// The reciprocal write-back: the field's per-frame channels become appearance, each
    /// channel to its own honest surface —
    ///   d (gathered density)      → the meter fill + the glow, in the force's color
    ///   load (sink accretion)     → a fill rising through the card
    ///   lit (causality spill)     → border + title brightness
    ///   temperature (measured)    → the background warms
    ///   engaged                   → the ring sharpens
    ///   pulse (an injected event) → the ring flares white
    ///   next (Tab lands here)     → a dashed outline
    /// Nothing here is decoration: every change is one of the engine's numbers.
    func apply(_ ch: FeedbackChannels) {
        let d = CGFloat(ch.density ?? 0)
        let lit = CGFloat(ch.lit ?? ch.density ?? 0)
        let load = CGFloat(ch.load ?? 0)
        let temp = CGFloat(ch.temperature ?? 0)
        let engaged = fieldBody.isEngaged
        let pulse = CGFloat(ch.pulse ?? 0)

        CATransaction.begin()
        CATransaction.setDisableActions(true)

        // glow: gathered density, in the force's own color
        layer?.shadowOpacity = Float(min(0.85, d * 0.8 + lit * 0.25))
        // ring: spill brightness + engagement sharpness
        layer?.borderWidth = (engaged ? 1.5 : 1) + pulse * 4
        let ring = identity.withAlphaComponent(0.22 + lit * 0.55 + (engaged ? 0.15 : 0))
        layer?.borderColor = (pulse > 0 ? ring.blended(withFraction: pulse, of: .white) ?? ring : ring).cgColor
        if let next = ch.next { nextRing.isHidden = next == 0 } // sent only when it changes
        // background: warms with measured temperature, deepens with density
        layer?.backgroundColor = NSColor(
            calibratedRed: 0.06 + d * 0.03 + temp * 0.10,
            green: 0.07 + d * 0.05 + temp * 0.03,
            blue: 0.10 + d * 0.09 - temp * 0.02,
            alpha: 0.92
        ).cgColor
        // the meter IS --d (or the sink's load — its more telling number)
        let meterValue = isSink ? load : d
        let trackWidth = max(bounds.width - 32, 0)
        meterFill.frame = CGRect(x: 16, y: bounds.height - 10,
                                 width: trackWidth * min(meterValue, 1), height: 3)
        // sink accretion: the capture ledger rising through the card
        if isSink {
            let h = bounds.height * min(load, 1)
            loadFill.frame = CGRect(x: 0, y: bounds.height - h, width: bounds.width, height: h)
        }
        CATransaction.commit()

        // the numeric readout — the measurement, printed (cheap: only on visible change)
        let label = isSink ? "load \(Int(load * 100))%" : String(format: "d %.2f", d)
        if readoutField.stringValue != label {
            readoutField.stringValue = label
            readoutField.textColor = identity.withAlphaComponent(0.5 + meterValue * 0.5)
        }
    }
}

// MARK: - FieldCanvasView
//
// The lab bench: hosts the card views, runs the field behind them, and forwards
// pointer gestures — click = burst, drag = flow focus, hover = engage.

final class FieldCanvasView: NSView {
    private(set) var field: FieldField?
    private var cards: [BodyCardView] = []
    private var scene: LabScene
    private var built = false
    /// First-class mass (§21.3) — a creation-time truth; the representable rebuilds on change.
    var firstClassMass = false

    /// Effective main-thread frame time (EMA of display-tick gaps) — the number the
    /// inspector's Live panel shows. Gaps above ~16.7ms are dropped frames.
    private(set) var lastFrameMs: Double = 0
    private var statsLink: CADisplayLink?
    private var lastTick: CFTimeInterval = 0
    private var ticks = 0

    private var subscriptions: [Subscription] = []
    private var agents: [AgentHandle] = []
    private var markers: [CALayer] = []
    private let goalMark = CALayer()
    private let logField = NSTextField(wrappingLabelWithString: "")
    private var log: [String] = []
    private var held: (card: BodyCardView, path: [(at: TimeInterval, point: NSPoint)])?

    init(scene: LabScene, firstClassMass: Bool = false) {
        self.scene = scene
        self.firstClassMass = firstClassMass
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(calibratedRed: 0.043, green: 0.055, blue: 0.078, alpha: 1).cgColor
        logField.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        logField.textColor = .secondaryLabelColor
        logField.maximumNumberOfLines = 0
        addSubview(logField)
        logField.layer?.zPosition = 20
        goalMark.borderColor = NSColor.white.cgColor
        goalMark.borderWidth = 2
        goalMark.cornerRadius = 9
        goalMark.bounds = CGRect(x: 0, y: 0, width: 18, height: 18)
        goalMark.zPosition = 15
        goalMark.isHidden = true
        layer?.addSublayer(goalMark)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                                       owner: self, userInfo: nil))
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        statsLink?.invalidate()
        guard window != nil else { return }
        let link = displayLink(target: self, selector: #selector(statsTick(_:)))
        link.add(to: .main, forMode: .common)
        statsLink = link
    }

    @objc private func statsTick(_ link: CADisplayLink) {
        if lastTick > 0 {
            let gap = (link.timestamp - lastTick) * 1000
            lastFrameMs = lastFrameMs == 0 ? gap : lastFrameMs * 0.9 + gap * 0.1
        }
        lastTick = link.timestamp
        ticks += 1
        if ticks % 12 == 0, scene.input == .focus { showSalience() }
    }

    // MARK: live body manipulation (the formula panel's sliders)

    /// Push the sliders to the bodies live: the integrator reads them next frame, with no rebuild.
    func setBodyParams(strength: Float, range: Float, spin: Float) {
        for (card, p) in zip(cards, scene.tuned(strength: strength, range: range, spin: spin)) {
            card.fieldBody.strength = p.strength
            card.fieldBody.range = p.range
            card.fieldBody.spin = p.spin
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true } // engine coords: origin top-left, y down

    // MARK: scene lifecycle

    /// Full rebuild — a fresh engine + pool. Use only when a creation-time option
    /// (density / waves / first-class mass / depth) changes, since those size the pool,
    /// build the waves, or set mass-at-seeding.
    func show(_ newScene: LabScene) {
        scene = newScene
        rebuild()
    }

    /// Persistent swap — keep the SAME running field and its particle pool; only replace
    /// the bodies. The matter that was orbiting the old scene's bodies keeps flowing and
    /// responds to the new ones, so switching scenes is a continuous transition, not a
    /// blink. Used whenever the creation-time options are unchanged.
    func swapScene(_ newScene: LabScene) {
        guard let f = field, scene.sharesField(with: newScene) else { show(newScene); return }
        endInput()
        scene = newScene
        placeCards()
        f.rescan()                       // re-discover bodies from the new card views
        f.setFormation(newScene.formation)
        beginInput()
    }

    override func layout() {
        super.layout()
        positionCards()
        if !built && bounds.width > 10 && bounds.height > 10 {
            built = true
            rebuild()
        }
    }

    /// Replace the card views with the scene's.
    private func placeCards() {
        cards.forEach { $0.removeFromSuperview() }
        let bodies = scene.makeBodies(width: Float(bounds.width), height: Float(bounds.height), authoredMass: false)
        cards = zip(scene.cards, bodies).map(BodyCardView.init(spec:body:))
        cards.forEach {
            addSubview($0)
            $0.layer?.zPosition = 10 // above the render surface
        }
        positionCards()
    }

    private func positionCards() {
        logField.frame = CGRect(x: 20, y: 16, width: 360, height: 150)
        let w = Float(bounds.width)
        let h = Float(bounds.height)
        for (card, spec) in zip(cards, scene.cards) {
            card.frame = CGRect(
                x: CGFloat(spec.x * w - spec.w / 2),
                y: CGFloat(spec.y * h - spec.h / 2),
                width: CGFloat(spec.w),
                height: CGFloat(spec.h)
            )
            if spec.morphRing { card.fieldBody.targets = spec.morphTargets(width: w, height: h) }
        }
    }

    private func rebuild() {
        endInput()
        subscriptions.forEach { $0.cancel() }
        subscriptions = []
        field?.destroy()
        field = nil
        placeCards()

        var options = scene.options()
        options.firstClassMass = firstClassMass // a = F/m once mass ∝ size (§21.3)
        options.feedbackSink = { view, channels in
            (view as? BodyCardView)?.apply(channels)
        }
        let f = FieldField(in: self, options: options, depth: scene.depth)
        f.scan()
        f.setFormation(scene.formation)
        field = f
        subscribe(f)
        beginInput()
    }

    // MARK: the event log — what the field reports while cards move

    private func subscribe(_ f: FieldField) {
        func name(_ b: Body?) -> String { (b?.view as? BodyCardView)?.name ?? b?.identity?.id ?? "?" }
        let lines: [(FieldEvent, (FieldEventPayload) -> String)] = [
            (.enter, { "\(name($0.other)) entered \(name($0.body))'s range" }),
            (.exit, { "\(name($0.other)) left \(name($0.body))'s range" }),
            (.met, { "\(name($0.body)) met \(name($0.other))" }),
            (.docked, { "\(name($0.body)) docked in \(name($0.other))" }),
            (.undocked, { "\(name($0.body)) came back out" }),
            (.relocated, { "\(name($0.body)) went through \(name($0.other))" }),
        ]
        subscriptions = lines.map { event, line in
            f.on(event) { [weak self] payload in self?.note(line(payload)) }
        }
    }

    private func note(_ line: String) {
        guard let input = scene.input, input != .focus else { return } // focus shows its salience there
        log = (log + [line]).suffix(8)
        logField.stringValue = log.joined(separator: "\n")
    }

    private func showSalience() {
        guard let state = field?.focusState() else { return }
        logField.stringValue = "salience\n" + state.entries.map { e in
            let name = cards.first { $0.fieldBody.identity?.id == e.target }?.name ?? e.target
            return String(format: "%.2f  ", e.salience) + name
        }.joined(separator: "\n")
    }

    // MARK: input — what the pointer does in this scene

    private func beginInput() {
        guard let field else { return }
        if scene.input == .focus {
            for (i, card) in cards.enumerated() {
                card.isFocusable = true
                card.nextKeyView = cards[(i + 1) % cards.count]
                card.onFocus = { [weak self, weak card] in
                    guard let id = card?.fieldBody.identity else { return }
                    self?.field?.focus(id, FocusInput(amount: 0.6, source: .operator, halfLife: 6))
                }
            }
        }
        if scene.input == .toss {
            for card in cards {
                card.fieldBody.on = TriggerCondition.allCases.filter { $0 != .engaged && $0 != .sparse }.map { state in
                    BodyTrigger(state) { [weak self, weak card] holds in
                        guard let card else { return }
                        self?.note("\(card.name) is \(holds ? "" : "no longer ")\(state.rawValue)")
                    }
                }
            }
        }
        if scene.input == .navigate {
            for i in 0..<5 {
                let mark = CALayer()
                mark.bounds = CGRect(x: 0, y: 0, width: 12, height: 12)
                mark.cornerRadius = 6
                mark.backgroundColor = NSColor.systemOrange.cgColor
                mark.zPosition = 15
                mark.actions = ["position": NSNull()]
                layer?.addSublayer(mark)
                markers.append(mark)
                let start = Vec3(40, 60 + Float(i) * 34, 0)
                agents.append(field.addAgent(AgentSpec(at: start, maxSpeed: 2.2 + Float(i) * 0.3, navigate: NAV_AGENT_GAIN) { [weak mark] p in
                    mark?.position = CGPoint(x: CGFloat(p.position.x), y: CGFloat(p.position.y))
                }))
            }
        }
    }

    private func endInput() {
        agents.forEach { $0.remove() }
        agents = []
        markers.forEach { $0.removeFromSuperlayer() }
        markers = []
        goalMark.isHidden = true
        field?.clearNavigation()
        field?.clearPointer()
        held = nil
        log = []
        logField.stringValue = ""
    }

    /// The card drawn at a point, wherever the field has moved it. A transform does not move hit testing.
    private func card(at p: NSPoint) -> BodyCardView? {
        cards.last { card in
            let m = card.fieldBody.motion
            return !m.isGone && card.frame.offsetBy(dx: CGFloat(m.x), dy: CGFloat(m.y)).contains(p)
        }
    }

    // MARK: gestures

    private func vec(_ p: NSPoint) -> Vec3 { Vec3(Float(p.x), Float(p.y), 0) }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        let hit = card(at: p)
        switch scene.input {
        case .toss where hit != nil:
            held = (hit!, [(ProcessInfo.processInfo.systemUptime, p)])
        case .pulse where hit != nil:
            field?.pulse(view: hit!)
            note("pulse → \(hit!.name)")
        case .focus where hit != nil:
            hit!.click()
        case .navigate:
            let walls = cards.map { c in
                NavObstacle(x: Float(c.frame.minX), y: Float(c.frame.minY), width: Float(c.frame.width), height: Float(c.frame.height))
            }
            field?.navigate(to: vec(p), obstacles: walls)
            goalMark.position = p
            goalMark.isHidden = false
        default:
            field?.burst(at: vec(p))
        }
    }

    override func mouseDragged(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if held != nil {
            held!.path.append((ProcessInfo.processInfo.systemUptime, p))
        } else if scene.input == .pointer {
            field?.pointer(vec(p))
        } else {
            field?.flowTo(vec(p))
        }
    }

    override func mouseUp(with event: NSEvent) {
        if let h = held {
            // the motion of the last tenth of a second, so a card held still is put down, not thrown
            let now = ProcessInfo.processInfo.systemUptime
            let recent = h.path.filter { now - $0.at < 0.1 }
            if let first = recent.first, let last = recent.last, h.card.fieldBody.move != nil {
                let v = (vec(last.point) - vec(first.point)) / Float(max(last.at - first.at, 1.0 / 60))
                let speed = hypot(v.x, v.y)
                if speed > 0 {
                    field?.fling(view: h.card, velocity: v)
                    note("\(h.card.name) tossed at \(Int(min(speed, FLING_MAX_SPEED))) pt/s")
                }
            }
            held = nil
        }
        field?.clearFlow()
    }

    override func mouseMoved(with event: NSEvent) {
        guard scene.input == .pointer else { return }
        field?.pointer(vec(convert(event.locationInWindow, from: nil)))
    }

    override func mouseExited(with event: NSEvent) {
        if scene.input == .pointer { field?.clearPointer() }
    }

    deinit {
        statsLink?.invalidate()
        field?.destroy()
    }
}
#endif
