import Foundation

// Authoring sugar: three ways to describe a body by what it is for, each compiled to plain
// `BodySpec`s the author can read back. Mirrors JS `recipes/intent.ts`, `config/presets.ts` and the
// `data-field-role` table in `scanner.ts`.
//
// Compiled bodies start from the JS parser's defaults (strength 0.5, range 280, absorb 64, max 60,
// angle 0), not from `BodySpec`'s, so an intent, role or preset is the same arrangement on both planes.

private func authoredSpec(_ tokens: [String], rect: @escaping () -> Box) -> BodySpec {
    var spec = BodySpec(tokens: tokens, strength: 0.5, range: 280, angle: 0, absorbR: 64, rect: rect)
    spec.capacity = 60
    return spec
}

// MARK: - Intent

public struct IntentPreset: Sendable, Equatable {
    /// The force tokens the intent compiles to.
    public let tokens: [String]
    public let range: Float?

    init(_ tokens: [String], range: Float? = nil) {
        self.tokens = tokens
        self.range = range
    }
}

public enum IntentRisk: String, Sendable { case low, medium, high }

/// The intent table (JS `INTENT_PRESETS`). The JS entries also name render layers; in Swift the render
/// mode belongs to the field, not to a body, so those are not carried.
public let INTENT_PRESETS: [String: IntentPreset] = [
    "draw-focus": IntentPreset(["attract"], range: 280),
    "clear-space": IntentPreset(["repel"], range: 240),
    "show-motion": IntentPreset(["stream"]),
    "show-relationship": IntentPreset(["memory"]),
    "contain-energy": IntentPreset(["viscosity", "wall"]),
    "ignite": IntentPreset(["thermal", "fieldflow"]),
    "stabilize": IntentPreset(["viscosity", "cohesion"]),
    "warn": IntentPreset(["repel", "thermal"]),
]

/// Compile an intent to a body. `intensity` sets the strength; a `high` risk adds `thermal` when the
/// intent does not already have it. Returns nil for an unknown intent, so a typo is visible to the author.
public func compileIntent(_ intent: String, intensity: Float? = nil, risk: IntentRisk? = nil,
                          rect: @escaping () -> Box) -> BodySpec? {
    guard let preset = INTENT_PRESETS[intent] else { return nil }
    var tokens = preset.tokens
    if risk == .high, !tokens.contains("thermal") { tokens.append("thermal") }
    var spec = authoredSpec(tokens, rect: rect)
    if let intensity { spec.strength = intensity }
    if let range = preset.range { spec.range = range }
    return spec
}

// MARK: - Role

/// What a view is in the field, when the author does not name forces (JS `data-field-role`).
public enum FieldRole: String, CaseIterable, Sendable {
    case source, sink, anchor, boundary
    /// Reads the field and exerts no force.
    case sensor, display

    /// The default force for the role; empty for a role that only reads.
    public var tokens: [String] {
        switch self {
        case .source: return ["jet"]
        case .sink: return ["sink"]
        case .anchor: return ["tether"]
        case .boundary: return ["wall"]
        case .sensor, .display: return []
        }
    }

    public func spec(rect: @escaping () -> Box) -> BodySpec { authoredSpec(tokens, rect: rect) }
}

// MARK: - Presets

/// One virtual body of a preset: a single primitive with its own parameters. nil keeps the default.
public struct PresetEntry: Sendable, Equatable {
    public let token: String
    public var strength: Float?
    public var range: Float?
    public var spin: Float?
    public var angle: Float?
    public var absorbR: Float?
    public var capacity: Float?
    public var life: Float?
    /// This entry takes the `pair` given to ``expandPreset(_:pair:rect:)`` (the JS `'@pair'` sentinel).
    public var paired = false
    public var twist: Float?
    public var scale: Float?
    public var when: String?

    init(_ token: String, strength: Float? = nil, range: Float? = nil, spin: Float? = nil,
         angle: Float? = nil, absorbR: Float? = nil, capacity: Float? = nil, life: Float? = nil,
         paired: Bool = false, twist: Float? = nil, scale: Float? = nil, when: String? = nil) {
        self.token = token
        self.strength = strength
        self.range = range
        self.spin = spin
        self.angle = angle
        self.absorbR = absorbR
        self.capacity = capacity
        self.life = life
        self.paired = paired
        self.twist = twist
        self.scale = scale
        self.when = when
    }
}

/// Named arrangements of primitives (JS `PRESETS`; the reasoning behind each value is recorded there).
/// A preset is several co-located bodies, so its horizon can be tuned apart from its well.
public let PRESETS: [String: [PresetEntry]] = [
    "blackhole": [
        PresetEntry("attract", strength: 1.4, range: 340),
        PresetEntry("swirl", strength: 1.0, range: 300, spin: 1),
        PresetEntry("sink", absorbR: 42, capacity: 60),
        PresetEntry("lens", strength: 0.5, range: 380),
    ],
    "whitehole": [
        PresetEntry("repel", strength: 1.4, range: 340),
        PresetEntry("stream", strength: 0.6, range: 300, angle: 0),
    ],
    "wormhole": [
        PresetEntry("attract", strength: 0.9, range: 300),
        PresetEntry("warp", absorbR: 40, paired: true, twist: 0, scale: 1),
        PresetEntry("repel", strength: 6, range: 200, when: "hot"),
    ],
    "star": [
        PresetEntry("gravity", strength: 300, range: 320),
        PresetEntry("thermal", strength: 1.0, range: 220),
    ],
    "quasar": [
        PresetEntry("attract", strength: 0.7, range: 340),
        PresetEntry("swirl", strength: 1.2, range: 300, spin: 1),
        PresetEntry("sink", absorbR: 40, capacity: 60),
        PresetEntry("lens", strength: 0.5, range: 380),
        PresetEntry("jet", strength: 2.5, range: 280, angle: -90),
        PresetEntry("jet", strength: 2.5, range: 280, angle: 90),
    ],
    "galaxy": [
        PresetEntry("attract", strength: 0.6, range: 400),
        PresetEntry("swirl", strength: 1.3, range: 380, spin: 1),
        PresetEntry("viscosity", strength: 0.4, range: 400),
        PresetEntry("lens", strength: 0.3, range: 420),
    ],
    "nebula": [
        PresetEntry("thermal", strength: 0.8, range: 320),
        PresetEntry("viscosity", strength: 0.5, range: 320),
        PresetEntry("buoyancy", strength: 0.3, range: 0),
    ],
    "tornado": [
        PresetEntry("swirl", strength: 1.6, range: 300, spin: 1),
        PresetEntry("stream", strength: 0.8, range: 280, angle: -90),
        PresetEntry("viscosity", strength: 0.3, range: 300),
    ],
    "fountain": [
        PresetEntry("spawn", strength: 1.2, angle: -90, life: 90),
        PresetEntry("gravity", strength: 60, range: 0),
    ],
]

/// Expand a preset into the specs of its bodies, all on one `rect`. An unknown name gives `[]`.
/// `pair` is the partner's `identity.id`, used by `wormhole`; without it that preset is a plain well.
public func expandPreset(_ name: String, pair: String? = nil, rect: @escaping () -> Box) -> [BodySpec] {
    (PRESETS[name] ?? []).map { e in
        var spec = authoredSpec([e.token], rect: rect)
        if let v = e.strength { spec.strength = v }
        if let v = e.range { spec.range = v }
        if let v = e.spin { spec.spin = v }
        if let v = e.angle { spec.angle = v }
        if let v = e.absorbR { spec.absorbR = v }
        if let v = e.capacity { spec.capacity = v }
        spec.life = e.life
        spec.twist = e.twist
        spec.warpScale = e.scale
        spec.when = e.when
        if e.paired { spec.pair = pair }
        return spec
    }
}

public extension FieldHandle {
    /// Add every body of a preset on one rect. Remove each handle to take the preset down.
    ///
    /// `identity` names the arrangement: its bodies are `identity`, `identity/1`, `identity/2`, so a
    /// paired `wormhole` can name its partner by the id the partner was given.
    @discardableResult
    func addPreset(_ name: String, identity: String? = nil, pair: String? = nil,
                   rect: @escaping () -> Box) -> [BodyHandle] {
        expandPreset(name, pair: pair, rect: rect).enumerated().map { i, spec in
            var spec = spec
            if let identity { spec.identity = FieldBodyIdentity(id: i == 0 ? identity : "\(identity)/\(i)") }
            return addBody(spec)
        }
    }
}
