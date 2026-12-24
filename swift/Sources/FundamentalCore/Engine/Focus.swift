import Foundation

// MARK: - Focus and attention ledger (JS #1063, experimental)
//
// Deposits are keyed by identity and tagged by source, and decay on the simulation clock. A deposit
// for a body that is not in the field yet is kept until the body appears or the deposit fades.

/// Default half-life of a deposit, in simulation seconds.
public let DEFAULT_FOCUS_HALF_LIFE: Float = 8
/// Default cap on the ``FocusState`` entries.
public let DEFAULT_FOCUS_LIMIT = 8
/// Default salience below which an entry is left out.
public let DEFAULT_FOCUS_THRESHOLD: Float = 0.05
/// A deposit below this is dropped, and a body below it is not focused.
public let FOCUS_FLOOR: Float = 0.02
/// Salience 1 multiplies a focused body's forces by `1 + FOCUS_GAIN`.
public let FOCUS_GAIN: Float = 1
/// Hard clamp on that multiplier.
public let FOCUS_MUL_MAX: Float = 2

/// Who directed a deposit. Open, so a multi-agent tag such as `"agent:planner"` is a valid source.
public struct FocusSource: RawRepresentable, Hashable, Sendable, ExpressibleByStringLiteral {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public init(stringLiteral value: String) { rawValue = value }
    public static let `operator` = FocusSource(rawValue: "operator")
    public static let agent = FocusSource(rawValue: "agent")
    public static let system = FocusSource(rawValue: "system")
}

/// One deposit's parameters.
public struct FocusInput: Sendable {
    /// The deposit's weight. Added to the source's running mass after that mass is decayed.
    public var amount: Float
    public var source: FocusSource
    /// How fast this attention goes stale, in simulation seconds.
    public var halfLife: Float
    /// The deposit's time on the simulation clock; nil = now. Set it to backdate a stale focus.
    public var at: Float?
    public init(amount: Float = 1, source: FocusSource = .system,
                halfLife: Float = DEFAULT_FOCUS_HALF_LIFE, at: Float? = nil) {
        self.amount = amount; self.source = source; self.halfLife = halfLife; self.at = at
    }
}

/// One source's decayed contribution to an entry.
public struct FocusSourceShare: Hashable, Sendable {
    public let source: FocusSource
    /// Decayed weight at read time, 0…1.
    public let weight: Float
    /// When this source last deposited.
    public let updatedAt: Float
}

/// A focused entity: who directed the attention, how much there is, and which body it is on.
public struct FocusEntry: Hashable, Sendable {
    public let target: String
    public let identity: FieldBodyIdentity
    /// Net decayed focus, 0…1.
    public let salience: Float
    /// The per-source split, heaviest first.
    public let sources: [FocusSourceShare]
    public let updatedAt: Float
}

/// Bounds on a ``FocusState`` reading.
public struct FocusReadOptions: Sendable {
    public var limit: Int
    public var threshold: Float
    /// Rank and filter by one source's weight instead of net salience.
    public var source: FocusSource?
    public init(limit: Int = DEFAULT_FOCUS_LIMIT, threshold: Float = DEFAULT_FOCUS_THRESHOLD,
                source: FocusSource? = nil) {
        self.limit = limit; self.threshold = threshold; self.source = source
    }
}

/// The current-focus digest: ranked, thresholded and capped.
public struct FocusState: Hashable, Sendable {
    public let frame: Int
    public let time: Float
    public let entries: [FocusEntry]
    public init(frame: Int, time: Float, entries: [FocusEntry]) {
        self.frame = frame; self.time = time; self.entries = entries
    }
}

/// The `focus` event: a deposit landed. Flat, so it serializes as a provenance receipt.
public struct FocusEvent: Hashable, Sendable {
    public let target: String
    public let identity: FieldBodyIdentity
    public let source: FocusSource
    public let amount: Float
    /// The entity's net salience after this deposit, 0…1.
    public let salience: Float
    /// This source's decayed running mass after this deposit, 0…1.
    public let sourceSalience: Float
    public let frame: Int
    public let time: Float
}

/// The ledger itself. The engine owns one and joins it to the live bodies each frame.
public struct FocusLedger {
    private struct Deposit { var mass: Float; var at: Float; var halfLife: Float }
    private var masses: [String: [FocusSource: Deposit]] = [:]
    private var identities: [String: FieldBodyIdentity] = [:]

    public init() {}

    public var isEmpty: Bool { masses.isEmpty }

    private static func weight(_ d: Deposit, at now: Float) -> Float {
        d.mass * Float(freshness(atMs: Double(d.at), nowMs: Double(now), halfLifeMs: Double(d.halfLife)))
    }

    public func salience(_ id: String, at now: Float) -> Float {
        min(1, (masses[id] ?? [:]).values.reduce(0) { $0 + Self.weight($1, at: now) })
    }

    /// Record a deposit. Returns nil, and records nothing, for a target with an empty id.
    public mutating func deposit(_ identity: FieldBodyIdentity, _ input: FocusInput,
                                 now: Float, frame: Int) -> FocusEvent? {
        let id = identity.id
        guard !id.isEmpty else { return nil }
        let at = input.at ?? now
        // keep the richest identity seen for this id
        if identity.namespace != nil || identity.kind != nil || identity.host != nil { identities[id] = identity }
        let prev = masses[id]?[input.source].map { Self.weight($0, at: at) } ?? 0
        let mass = prev + input.amount
        masses[id, default: [:]][input.source] = Deposit(mass: mass, at: at, halfLife: input.halfLife)
        return FocusEvent(target: id, identity: identities[id] ?? identity, source: input.source,
                          amount: input.amount, salience: salience(id, at: at),
                          sourceSalience: min(1, mass), frame: frame, time: at)
    }

    /// Drop faded deposits. Once per frame.
    public mutating func prune(now: Float) {
        for (id, sources) in masses {
            let live = sources.filter { Self.weight($0.value, at: now) >= FOCUS_FLOOR }
            masses[id] = live.isEmpty ? nil : live
            if live.isEmpty { identities[id] = nil }
        }
    }

    /// Remember a live body's own identity when no deposit carried a richer one.
    public mutating func adopt(_ identity: FieldBodyIdentity) {
        if identities[identity.id] == nil { identities[identity.id] = identity }
    }

    public func state(_ options: FocusReadOptions, now: Float, frame: Int) -> FocusState {
        func rank(_ e: FocusEntry) -> Float {
            guard let source = options.source else { return e.salience }
            return e.sources.first { $0.source == source }?.weight ?? 0
        }
        let entries = masses.compactMap { id, sources -> FocusEntry? in
            var total: Float = 0, updatedAt: Float = 0
            var shares: [FocusSourceShare] = []
            for (source, d) in sources {
                let w = Self.weight(d, at: now)
                guard w > 0 else { continue }
                total += w
                updatedAt = max(updatedAt, d.at)
                shares.append(FocusSourceShare(source: source, weight: min(1, w), updatedAt: d.at))
            }
            shares.sort { ($0.weight, $1.source.rawValue) > ($1.weight, $0.source.rawValue) }
            let entry = FocusEntry(target: id, identity: identities[id] ?? FieldBodyIdentity(id: id),
                                   salience: min(1, total), sources: shares, updatedAt: updatedAt)
            return rank(entry) < options.threshold ? nil : entry
        }
        // dictionaries have no order: break ties by id, so a reading is reproducible
        let ranked = entries.sorted { rank($0) != rank($1) ? rank($0) > rank($1) : $0.target < $1.target }
        return FocusState(frame: frame, time: now, entries: Array(ranked.prefix(max(0, options.limit))))
    }
}
