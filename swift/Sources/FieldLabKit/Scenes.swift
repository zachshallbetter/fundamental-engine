import Foundation
import simd
import FundamentalCore

// MARK: - FieldLab scenes
//
// Each scene is one pillar of the engine made tangible: cards are *bodies* — UI elements
// with mass — and the scene declares what the field does around them. The same specs
// drive the live macOS app (cards become real NSViews) and the headless snapshot
// pipeline (cards become authored bodies), so what you see in a snapshot is exactly
// what the app runs.

// MARK: - Codable extensions for FundamentalCore types

// RenderMode and OverlayMode are String-backed enums defined in FundamentalCore.
// Conforming to Codable here (in FieldLabKit) allows scene serialisation without
// touching the core package. The raw String value round-trips naturally.
extension RenderMode: Codable {}
extension OverlayMode: Codable {}
extension BodyMove: Codable {}

/// What the pointer does in a scene, in place of the default click-to-burst and drag-to-lead.
public enum LabInput: String, Codable, Sendable {
    /// Drag a card and let go: the release velocity becomes a `fling`.
    case toss
    /// Moving the pointer drives `pointer(_:_:)`: a wake, plus a repelling body under the cursor.
    case pointer
    /// Clicking sets a `navigate(to:)` goal. The cards are the obstacles.
    case navigate
    /// Clicking a card sends it a `pulse`.
    case pulse
    /// Clicking or tabbing to a card deposits `focus` on it.
    case focus

    public var hint: String {
        switch self {
        case .toss: return "drag a card and let go → toss it · click the background → burst"
        case .pointer: return "move the pointer → wake · click → burst"
        case .navigate: return "click anywhere → send the agents there, around the cards"
        case .pulse: return "click a card → pulse"
        case .focus: return "click a card, or press Tab → focus"
        }
    }
}

/// One card in a scene — a UI element that participates as a field body.
public struct CardSpec: Codable {
    public var label: String
    /// Normalized center (0…1 across the canvas).
    public var x: Float
    public var y: Float
    /// Size in points.
    public var w: Float
    public var h: Float
    public var tokens: [String]
    public var strength: Float
    public var range: Float
    public var spin: Float
    /// Heading angle (radians, screen coords — −π/2 points up).
    public var angle: Float
    public var feedback: Bool
    public var engaged: Bool
    public var tint: String?
    public var absorbR: Float
    public var capacity: Float
    public var life: Float?
    /// Index of the warp-paired card, for `warp` throats.
    public var warpPair: Int?
    /// Give this card's body a ring of morph targets around its centre (`morph` scenes).
    public var morphRing: Bool = false
    // Optional, so recipes saved before these existed still decode.
    /// Let the field move this card.
    public var move: BodyMove?
    /// A moving card that reaches a sink collapses into it.
    public var dock: Bool?
    /// A moving card that reaches a paired throat jumps to the other end.
    public var ridesWarp: Bool?

    public init(
        _ label: String, x: Float, y: Float, w: Float = 150, h: Float = 64,
        tokens: [String], strength: Float = 1, range: Float = 240, spin: Float = 1,
        angle: Float = -.pi / 2, feedback: Bool = true, engaged: Bool = false,
        tint: String? = nil, absorbR: Float = 26, capacity: Float = 40,
        life: Float? = nil, warpPair: Int? = nil,
        move: BodyMove? = nil, dock: Bool? = nil, ridesWarp: Bool? = nil
    ) {
        self.label = label
        self.x = x; self.y = y; self.w = w; self.h = h
        self.tokens = tokens
        self.strength = strength; self.range = range; self.spin = spin; self.angle = angle
        self.feedback = feedback; self.engaged = engaged; self.tint = tint
        self.absorbR = absorbR; self.capacity = capacity; self.life = life
        self.warpPair = warpPair
        self.move = move; self.dock = dock; self.ridesWarp = ridesWarp
    }

    /// The `morph` targets for a canvas of this size: a ring around the card, never words or
    /// letterforms (§11). nil unless `morphRing`.
    public func morphTargets(width: Float, height: Float) -> [Vec3]? {
        guard morphRing else { return nil }
        let r = min(width, height) * 0.28
        return (0..<48).map { k in
            let a = Float(k) / 48 * 2 * .pi
            return Vec3(x * width + cos(a) * r, y * height + sin(a) * r, 0)
        }
    }
}

/// A complete FieldLab scene: cards + field configuration + the story it tells.
public struct LabScene: Codable {
    public var id: String
    public var name: String
    /// The one-sentence claim this scene proves.
    public var blurb: String
    /// The correlation story: how DATA becomes body parameters, becomes field behavior,
    /// becomes feedback — the pipeline this scene demonstrates, stated explicitly.
    public var story: String = ""
    public var cards: [CardSpec]
    public var formation: String = "ambient"
    public var render: RenderMode = .dots
    public var overlay: [FundamentalCore.OverlayMode] = []
    public var attention = false
    public var causality = false
    public var heatmap = false
    /// The carrier waves (§2.3) — ambient resting structure. Off by default in the lab:
    /// they're canon, but decorative here; the inspector's Waves toggle brings them back
    /// with their bound shimmer and the reservoir exchange.
    public var waves = false
    public var depth: Float = 0
    public var accent = "#4da3ff"
    public var density: Float = 2
    // Optional, so recipes saved before these existed still decode.
    public var input: LabInput?
    /// The ambient palette, by `THEMES` name.
    public var theme: String?
    /// Carrier waves ring outward from the centre instead of crossing the canvas.
    public var circularWaves: Bool?

    /// Primary init — scene narrative + cards; field defaults applied as stored-property
    /// initialisers above (formation, render, overlay, …).
    public init(id: String, name: String, blurb: String, story: String = "", cards: [CardSpec]) {
        self.id = id
        self.name = name
        self.blurb = blurb
        self.story = story
        self.cards = cards
    }

    /// Full-field init for RecipeStore round-trips and tests — every field explicit.
    /// `overlay` and `accent` are optional here so callers may pass `nil` for defaults.
    public init(
        id: String, name: String, blurb: String, story: String = "",
        cards: [CardSpec],
        formation: String = "ambient",
        render: RenderMode = .dots,
        overlay: [FundamentalCore.OverlayMode]? = nil,
        density: Float = 2,
        attention: Bool = false,
        causality: Bool = false,
        heatmap: Bool = false,
        waves: Bool = false,
        depth: Float = 0,
        accent: String? = nil
    ) {
        self.id = id
        self.name = name
        self.blurb = blurb
        self.story = story
        self.cards = cards
        self.formation = formation
        self.render = render
        self.overlay = overlay ?? []
        self.density = density
        self.attention = attention
        self.causality = causality
        self.heatmap = heatmap
        self.waves = waves
        self.depth = depth
        self.accent = accent ?? "#4da3ff"
    }

    public func options() -> FieldOptions {
        var o = FieldOptions(
            accent: accent,
            density: density,
            waves: waves,
            render: render,
            attention: attention,
            causality: causality,
            heatmap: heatmap,
            overlay: overlay.isEmpty ? .single(.off) : .stack(overlay)
        )
        o.theme = theme
        if circularWaves == true { o.waveStyle = .circular }
        return o
    }

    /// Whether switching to `other` can keep the running field. Depth, palette and wave shape are fixed
    /// when a field is created.
    public func sharesField(with other: LabScene) -> Bool {
        depth == other.depth && theme == other.theme && (circularWaves ?? false) == (other.circularWaves ?? false)
    }

    /// Each card's parameters once the formula panel's sliders read `strength`, `range` and `spin`. The
    /// sliders show the first card, and cards with the same primary force follow it in proportion, so a
    /// light card stays lighter and opposite poles stay opposite. Other cards keep their own.
    public func tuned(strength: Float, range: Float, spin: Float) -> [(strength: Float, range: Float, spin: Float)] {
        guard let lead = cards.first else { return [] }
        func follow(_ own: Float, _ lead: Float, _ value: Float) -> Float { lead == 0 ? own : own * (value / lead) }
        return cards.enumerated().map { i, c in
            if i == 0 { return (strength, range, spin) }
            guard c.tokens.first == lead.tokens.first else { return (c.strength, c.range, c.spin) }
            return (follow(c.strength, lead.strength, strength), follow(c.range, lead.range, range),
                    follow(c.spin, lead.spin, spin))
        }
    }

    /// The cards as bodies for a canvas of `width × height` points. The app hangs each one on a real view
    /// and the headless path registers them as they are, so both run the same bodies. `authoredMass` gives
    /// a body a source mass of its own; without it the mass follows strength, as in the app.
    public func makeBodies(width: Float, height: Float, authoredMass: Bool = true) -> [Body] {
        let bodies: [Body] = cards.enumerated().map { i, c in
            let b = Body(
                tokens: c.tokens,
                strength: c.strength,
                range: c.range,
                absorbR: c.absorbR,
                capacity: c.capacity,
                spin: c.spin,
                heading: Vec3(cos(c.angle), sin(c.angle), 0),
                feedback: c.feedback,
                box: Box(center: Vec3(c.x * width, c.y * height, 0),
                         halfExtents: Vec3(c.w / 2, c.h / 2, 0)),
                M: authoredMass && c.move == nil ? 20 + c.strength * 40 : nil
            )
            b.identity = FieldBodyIdentity(id: "\(id)/\(i)", kind: "card")
            b.isVisible = true
            b.isEngaged = c.engaged
            b.tint = c.tint
            b.life = c.life
            b.targets = c.morphTargets(width: width, height: height)
            b.move = c.move
            b.dock = c.dock ?? false
            b.warp = c.ridesWarp ?? false
            return b
        }
        // resolve warp pairs after all bodies exist
        for (i, c) in cards.enumerated() {
            if let pair = c.warpPair, bodies.indices.contains(pair) { bodies[i].pairBody = bodies[pair] }
        }
        return bodies
    }
}

// MARK: - The catalog

public enum LabScenes {

    /// Elements have mass: one heavy card outweighs three light ones, and the field shows
    /// the hierarchy — matter pools around weight, and the heavy card charges up (d → glow).
    public static let mass = LabScene(
        id: "mass", name: "Mass",
        blurb: "Importance is physical: the heavy card gathers the field; the light ones barely dent it.",
            story: "The data is each card's importance, written as strength (here 1.8 vs 0.4–0.55 — the 0.4…2.0 weightToStrength contract). attract turns strength into a designed well, gravity into a real 1/d² one; range is the data's reach. Matter pools in proportion, and the card's glow is the measurement coming back: its eased local density d, the same number the web engine writes as --field-density.",
        cards: [
            CardSpec("Ship the keynote", x: 0.38, y: 0.42, w: 220, h: 84,
                     tokens: ["attract", "gravity"], strength: 1.8, range: 340),
            CardSpec("Reply to Dana", x: 0.74, y: 0.28, w: 175, h: 56,
                     tokens: ["attract"], strength: 0.55, range: 170),
            CardSpec("Book travel", x: 0.72, y: 0.62, w: 150, h: 56,
                     tokens: ["attract"], strength: 0.5, range: 160),
            CardSpec("Water plants", x: 0.18, y: 0.74, w: 150, h: 56,
                     tokens: ["attract"], strength: 0.4, range: 150),
        ]
    )

    /// Real electromagnetism: two opposed magnets polarize passing matter (charge
    /// induction), the Lorentz force curls it, fieldflow threads it down the dipole
    /// lines — drawn live by the field-lines reading.
    public static var magnetism: LabScene {
        var s = LabScene(
            id: "magnetism", name: "Magnetism",
            blurb: "A real Lorentz force: matter polarizes, curls, and threads the dipole lines you can see.",
            story: "The data is polarity and orientation: spin (±1) picks the N/S sense, the card's box and angle lay the dipole axis. Neutral matter entering range is polarized by side (charge induction — state written onto particles), then the Lorentz force curls it and fieldflow advects it down the net field. The field-lines reading draws that structure: it IS the data, made geometry.",
            cards: [
                // fieldflow advects ALL matter along the net dipole field — the iron-filings
                // thread. A large range reaches most of the pool (otherwise only matter near
                // the card follows the lines and the rest just drifts); strength is fieldflow's
                // gain. magnetism's Lorentz curl rides on top, on the charge-induced matter.
                CardSpec("N · dipole", x: 0.3, y: 0.5, w: 170, h: 64,
                         tokens: ["magnetism", "fieldflow"], strength: 0.55, range: 640, spin: 1, angle: 0),
                CardSpec("S · dipole", x: 0.7, y: 0.5, w: 170, h: 64,
                         tokens: ["magnetism", "fieldflow"], strength: 0.55, range: 640, spin: -1, angle: .pi),
            ]
        )
        s.overlay = [.fieldLines]
        // scatter keeps matter spread across the whole field (an even-fill pull toward
        // per-particle targets) while gentle fieldflow ALIGNS each particle to the local
        // field tangent — so trails draw an iron-filings field that FILLS the loops
        // rather than collapsing into the poles.
        s.formation = "scatter"
        s.render = .trails
        s.density = 5
        return s
    }

    /// Gravity as a visible, followable natural field: a real 1/d² well that radiates the
    /// monopole structure the field-lines trace, with a light swirl threading infalling matter
    /// into orbit — the iron-filings look, the way a magnet reads, but for gravity.
    public static var gravityField: LabScene {
        var s = LabScene(
            id: "gravity-field", name: "Gravity Field",
            blurb: "Gravity made visible: the field lines you can see, and matter that threads them in orbit.",
            story: "Gravity already owns a field() — the softened 1/d² monopole — so it radiates real structure: the field-lines reading traces its radial spokes straight from the body geometry, never hand-drawn. A light swirl rides on top so infalling matter orbits along the lines instead of dropping straight to the core. That orbital threading is what makes gravity read as a natural FIELD, the way a magnet does, rather than a plain attractor.",
            cards: [
                // one well carries both: gravity is the real law and radiates the structure the
                // lines trace; swirl supplies the tangential component so matter threads the lines.
                CardSpec("Well", x: 0.5, y: 0.5, w: 96, h: 96,
                         tokens: ["gravity", "swirl"], strength: 1.2, range: 520, spin: 1),
            ]
        )
        s.overlay = [.fieldLines]
        // scatter keeps matter spread; swirl threads it into orbit along the radial lines.
        s.formation = "scatter"
        s.render = .trails
        s.density = 5
        return s
    }

    /// Conserved attention: one finite budget. Engage a card and it physically drains
    /// force from every other — the field cannot emphasise two things at once.
    public static var attention: LabScene {
        var s = LabScene(
            id: "attention", name: "Attention",
            blurb: "One budget: engaging a card strengthens it by exactly what the others lose.",
            story: "The data is the budget itself: four equal strengths, summed. Hover writes one bit per card — engaged — and the conserved allocator multiplies each card's effective strength so the TOTAL never changes (Σ strength·mul is invariant). What one card gains in pull is arithmetically what the others lose; the dimming you see is the budget flowing, not a style.",
            cards: [
                CardSpec("Inbox", x: 0.25, y: 0.3, tokens: ["attract"], strength: 1, range: 230),
                CardSpec("Roadmap", x: 0.75, y: 0.3, tokens: ["attract"], strength: 1, range: 230,
                         engaged: true), // the engaged one — hover moves this live in the app
                CardSpec("Metrics", x: 0.25, y: 0.7, tokens: ["attract"], strength: 1, range: 230),
                CardSpec("On-call", x: 0.75, y: 0.7, tokens: ["attract"], strength: 1, range: 230),
            ]
        )
        s.attention = true
        return s
    }

    /// Cross-boundary causality: density spills to neighbours as a conserved transfer —
    /// engage the middle card and the ones beside it light up because matter actually flows.
    public static var causality: LabScene {
        var s = LabScene(
            id: "causality", name: "Causality",
            blurb: "Saturate one card and its neighbours light up — the wiring is matter, not markup.",
            story: "The data is adjacency: spill weights are proximity, 1 − distance/falloff. When a card's measured density d crosses the threshold, the excess transfers to neighbours as a conserved flow (Σ deltas = 0); each card's brightness is d plus what it received minus what it donated — the lit channel. Relationships render because matter moves, not because an edge was drawn.",
            cards: [
                CardSpec("Design", x: 0.22, y: 0.5, tokens: ["attract"], strength: 0.9, range: 220),
                CardSpec("Build", x: 0.5, y: 0.5, tokens: ["attract"], strength: 1.4, range: 260,
                         engaged: true),
                CardSpec("Release", x: 0.78, y: 0.5, tokens: ["attract"], strength: 0.9, range: 220),
            ]
        )
        s.causality = true
        s.formation = "wells"
        return s
    }

    /// The optional third axis: a 420pt-deep volume. Matter drifts behind the surface
    /// (receding as it goes), the well pulls it back to the page plane.
    public static var volume: LabScene {
        var s = LabScene(
            id: "volume", name: "Volume",
            blurb: "The field has depth: matter recedes into a 420pt volume and the page plane pulls it home.",
            story: "The data is depth: a 420pt z-volume opened behind the surface. Matter seeds through z, the perspective projection recedes it (smaller, fainter — the only thing depth changes is the volume, never the force math), and the well on the page plane pulls everything home, because bodies — UI elements — always live at z = 0.",
            cards: [
                CardSpec("Surface", x: 0.5, y: 0.5, w: 190, h: 72,
                         tokens: ["attract", "gravity"], strength: 1.4, range: 380),
            ]
        )
        s.depth = 420
        s.formation = "scatter"
        s.density = 3
        return s
    }

    /// Sources and sinks: a fountain creates budgeted mortal matter; a sink across the
    /// canvas captures it, saturates, and supernovas it back — conservation with drama.
    public static var sourceSink: LabScene {
        var s = LabScene(
            id: "source-sink", name: "Source & Sink",
            blurb: "A budgeted fountain feeds a sink that saturates and supernovas — creation, capture, release.",
            story: "The emitter's life (110 frames/particle) and rate bound its population — every spawned particle is mortal. The collector captures, holds (conserved), and at capacity (24) SUPERNOVAS: the ejected matter rejoins the field as persistent matter — so the source→sink→supernova loop visibly conserves, the transient stream becoming lasting field, bounded by the pool ceiling.",
            cards: [
                CardSpec("Emitter", x: 0.25, y: 0.68, w: 150, h: 60,
                         tokens: ["spawn"], strength: 1.8, range: 200,
                         angle: -.pi / 3, engaged: true, life: 110),
                // a hungry collector with a small capacity → frequent, visible supernovas;
                // each ejection rejoins the field (releaseCaptured clears age).
                CardSpec("Collector", x: 0.72, y: 0.35, w: 170, h: 66,
                         tokens: ["sink", "attract"], strength: 1.8, range: 460,
                         absorbR: 46, capacity: 24),
            ]
        )
        s.formation = "lanes"
        return s
    }

    /// Warp throats: matter entering one card emerges from its pair, momentum carried
    /// through — conserved relocation between two pieces of UI.
    public static var warp: LabScene {
        var s = LabScene(
            id: "warp", name: "Warp",
            blurb: "Two cards, one wormhole: matter that enters here exits there, momentum intact.",
            story: "The data is the pairing: each throat names the other (the data-pair contract). Matter entering within absorbR is relocated — not destroyed — to its pair, momentum rotated through; the trails render shows the conserved hand-off. Two pieces of UI become one topology because the data said they were connected.",
            cards: [
                CardSpec("Here", x: 0.27, y: 0.5, w: 150, h: 64,
                         tokens: ["warp", "attract"], strength: 1.0, range: 260,
                         absorbR: 40, warpPair: 1),
                CardSpec("There", x: 0.73, y: 0.5, w: 150, h: 64,
                         tokens: ["warp", "attract"], strength: 1.0, range: 260,
                         absorbR: 40, warpPair: 0),
            ]
        )
        s.formation = "wells"
        s.render = .trails
        return s
    }

    /// A thermodynamic storm: a hot card agitates (Langevin), the medium collides
    /// elastically, a cold card freezes passing matter onto its lattice — phase change
    /// as UI state, read by the temperature contours.
    public static var storm: LabScene {
        var s = LabScene(
            id: "storm", name: "Storm",
            blurb: "A hot card boils the medium, a cold one crystallizes it — temperature is a real scalar here.",
            story: "The data is temperature: the hot card's strength IS T (Langevin kicks scale as √2T), the cold card's lattice is where cool matter (heat < 0.5) freezes. The temperature reading contours the heat the matter actually carries — measured from particles, never painted on — and collide keeps the exchange momentum-true.",
            cards: [
                CardSpec("Hot path", x: 0.3, y: 0.42, w: 170, h: 66,
                         tokens: ["thermal", "collide"], strength: 1.1, range: 300, engaged: true),
                CardSpec("Cold store", x: 0.72, y: 0.6, w: 170, h: 66,
                         tokens: ["crystallize", "attract"], strength: 0.8, range: 260),
            ]
        )
        s.overlay = [.temperature]
        s.formation = "scatter"
        return s
    }

    /// The canon, runnable: any of the locked 64 recipes compiled into live bodies.
    public static func recipe(_ id: String, width: Float = 1, height: Float = 1) -> LabScene? {
        guard let r = FieldPatterns.recipe(id: id) else { return nil }
        let compiled = compilePattern(r)
        // lay the recipe's bodies out on a ring around the canvas centre
        let n = compiled.bodies.count
        var cards: [CardSpec] = []
        for (i, reg) in compiled.bodies.enumerated() {
            let a = Float(i) / Float(max(n, 1)) * 2 * .pi - .pi / 2
            let cx = 0.5 + (n > 1 ? cos(a) * 0.22 : 0)
            let cy = 0.5 + (n > 1 ? sin(a) * 0.22 : 0)
            cards.append(CardSpec(
                reg.tokens.joined(separator: " "),
                x: cx, y: cy, w: 160, h: 60,
                tokens: reg.tokens,
                strength: reg.strength,
                range: reg.range,
                spin: reg.spin,
                feedback: reg.feedback
            ))
        }
        var s = LabScene(
            id: "recipe-\(r.id)", name: r.name,
            blurb: r.intent,
            cards: cards
        )
        if r.render.contains("trails") { s.render = .trails }
        else if r.render.contains("links") { s.render = .links }
        return s
    }

    /// The curated tour, in narrative order.
    public static let tour: [LabScene] = [
        mass, magnetism, gravityField, attention, causality, volume, sourceSink, warp, storm,
    ]

    // MARK: Motion and input — the field moves the cards, and the pointer reaches into the field

    private static func scene(_ id: String, _ name: String, _ blurb: String, _ story: String,
                              input: LabInput? = nil, cards: [CardSpec]) -> LabScene {
        var s = LabScene(id: id, name: name, blurb: blurb, story: story, cards: cards)
        s.input = input
        return s
    }

    /// Cards on springs, pulled off their slots by a well.
    public static let drift = scene(
        "drift", "Drift",
        "The well pulls the cards themselves, not only the matter. Toss one and it springs home.",
        "Each outer card has a layout slot and an offset the field owns (move: .drift). The net force of the other bodies pushes the offset, a spring pulls it back, and a leash holds it within 80 points. The view is drawn through a transform, so layout never changes.",
        input: .toss,
        cards: [
            CardSpec("Well", x: 0.5, y: 0.42, w: 170, h: 70, tokens: ["attract"], strength: 4, range: 620),
            CardSpec("North", x: 0.5, y: 0.12, w: 130, h: 54, tokens: ["swirl"], strength: 0.3, range: 150, move: .drift),
            CardSpec("West", x: 0.18, y: 0.42, w: 130, h: 54, tokens: ["swirl"], strength: 0.3, range: 150, move: .drift),
            CardSpec("East", x: 0.82, y: 0.42, w: 130, h: 54, tokens: ["swirl"], strength: 0.3, range: 150, move: .drift),
        ])

    /// Cards laid out on top of each other that push themselves apart.
    public static let makeRoom = scene(
        "make-room", "Make Room",
        "Five cards laid out in one pile spread themselves until each has room.",
        "move: .layout adds two pushes to drift: away from every other moving card, and down the density gradient toward emptier field. The spring still holds each card near its slot, so the pile opens without flying apart.",
        input: .toss,
        cards: (0..<5).map { i in
            let a = Float(i) / 5 * 2 * .pi
            return CardSpec("Card \(i + 1)", x: 0.5 + cos(a) * 0.045, y: 0.4 + sin(a) * 0.045, w: 130, h: 54,
                            tokens: ["swirl"], strength: 0.4, range: 170, move: .layout)
        })

    /// Cards that fall into a sink and come back when it lets go.
    public static let docking = scene(
        "docking", "Docking",
        "Finished work falls into the sink and shrinks away. When the sink overflows, it all comes back.",
        "A moving card with dock: true that comes within the sink's capture radius collapses into it, and its view is hidden so it leaves the key loop and VoiceOver. The sink keeps capturing matter; at capacity it releases everything, cards included.",
        input: .toss,
        cards: [
            CardSpec("Done", x: 0.5, y: 0.4, w: 170, h: 70, tokens: ["sink", "attract"], strength: 6,
                     range: 520, absorbR: 110, capacity: 160),
            CardSpec("Draft", x: 0.36, y: 0.4, w: 120, h: 54, tokens: ["swirl"], strength: 0.3, range: 140,
                     move: .drift, dock: true),
            CardSpec("Review", x: 0.64, y: 0.4, w: 120, h: 54, tokens: ["swirl"], strength: 0.3, range: 140,
                     move: .drift, dock: true),
        ])

    /// A card that goes through a wormhole.
    public static let passage = scene(
        "passage", "Passage",
        "The traveller falls into one throat, comes out of the other, and springs home to go again.",
        "The throats are paired, so they relocate matter. The card declares warp: true, so they relocate it too: its offset jumps to the far throat, a cooldown keeps it from bouncing straight back, and the spring walks it home.",
        input: .toss,
        cards: [
            CardSpec("Here", x: 0.32, y: 0.4, w: 130, h: 60, tokens: ["warp", "attract"], strength: 6,
                     range: 420, absorbR: 100, warpPair: 1),
            CardSpec("There", x: 0.84, y: 0.4, w: 130, h: 60, tokens: ["warp"], strength: 1,
                     range: 260, absorbR: 60, warpPair: 0),
            CardSpec("Traveller", x: 0.2, y: 0.4, w: 145, h: 54, tokens: ["swirl"], strength: 0.3, range: 140,
                     move: .drift, ridesWarp: true),
        ])

    /// The pointer as a body with a wake.
    public static var wake: LabScene {
        var s = scene(
            "wake", "Wake",
            "The pointer pushes through the medium and leaves a wake behind it.",
            "pointer(_:_:) does two things with each sample: it drags nearby matter along with the pointer's velocity, and it moves a real repelling body under the cursor. Leaving the canvas removes both.",
            input: .pointer,
            cards: [CardSpec("Still water", x: 0.5, y: 0.4, w: 170, h: 66, tokens: ["swirl"], strength: 1, range: 320)])
        s.density = 5
        s.formation = "scatter"
        return s
    }

    /// Driven agents that route around the interface.
    public static let wayfinding = scene(
        "wayfinding", "Wayfinding",
        "Five agents walk to wherever you click, around the cards and not through them.",
        "navigate(to:obstacles:) solves a route field over the canvas once, with the cards as obstacles. Each agent is a particle with a mass and a top speed that reads its next step from that field, so any number of them share one solution.",
        input: .navigate,
        cards: [
            CardSpec("Toolbar", x: 0.5, y: 0.2, w: 320, h: 60, tokens: ["wall"], strength: 0.6, range: 40),
            CardSpec("Sidebar", x: 0.28, y: 0.48, w: 130, h: 240, tokens: ["wall"], strength: 0.6, range: 40),
            CardSpec("Panel", x: 0.68, y: 0.5, w: 200, h: 140, tokens: ["wall"], strength: 0.6, range: 40),
        ])

    /// An occurrence the app injects.
    public static let pulse = scene(
        "pulse", "Pulse",
        "Something happened here: a click flares one card, and the flare decays by itself.",
        "pulse(_:energy:) is for events the field cannot measure, such as a message arriving or a build finishing. It arrives on its own feedback channel, so a flare never passes for density.",
        input: .pulse,
        cards: [
            CardSpec("Build", x: 0.24, y: 0.34, tokens: ["swirl"], strength: 1, range: 240),
            CardSpec("Messages", x: 0.5, y: 0.34, tokens: ["swirl"], strength: 1, range: 240),
            CardSpec("Deploys", x: 0.76, y: 0.34, tokens: ["swirl"], strength: 1, range: 240),
        ])

    /// Attention with a half-life, and the card Tab reaches next.
    public static let focus = scene(
        "focus", "Focus",
        "Attention builds where you put it and goes stale when you leave.",
        "Each deposit adds to a card's salience, which halves on a fixed half-life and strengthens the card's pull while it lasts. The dashed card is the one Tab reaches next, read from the window's own key order.",
        input: .focus,
        cards: [
            CardSpec("Brief", x: 0.24, y: 0.34, tokens: ["attract", "swirl"], strength: 0.6, range: 240),
            CardSpec("Sources", x: 0.5, y: 0.34, tokens: ["attract", "swirl"], strength: 0.6, range: 240),
            CardSpec("Notes", x: 0.76, y: 0.34, tokens: ["attract", "swirl"], strength: 0.6, range: 240),
        ])

    /// A palette and ringing waves.
    public static var ripples: LabScene {
        var s = scene(
            "ripples", "Ripples",
            "The cool theme, with carrier waves that ring outward from the centre.",
            "theme sets the resting waves and both ends of the heat ramp together. waveStyle: .circular turns the five currents into rings.",
            cards: [CardSpec("Centre", x: 0.5, y: 0.5, w: 150, h: 60, tokens: ["swirl"], strength: 1, range: 320)])
        s.waves = true
        s.circularWaves = true
        s.theme = "cool"
        s.density = 4
        return s
    }

    public static let interaction: [LabScene] = [
        drift, makeRoom, docking, passage, wake, wayfinding, pulse, focus, ripples,
    ]
}
