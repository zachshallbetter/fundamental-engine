import Foundation
import FundamentalCore

// MARK: - Phases

/// The six-phase frame loop — discover→read→compute→state→write→render.
/// Phase order is a hard invariant: handlers always run in this sequence.
public enum Phase: Int, CaseIterable, CustomStringConvertible, Sendable {
    case discover, read, compute, state, write, render

    public var description: String {
        switch self {
        case .discover: "discover"
        case .read:     "read"
        case .compute:  "compute"
        case .state:    "state"
        case .write:    "write"
        case .render:   "render"
        }
    }
}

/// Phases in which reading geometry is legal.
public let readPhases: Set<Phase> = [.discover, .read]

// MARK: - Frame context

public struct FrameContext {
    public let now: TimeInterval
    public let volume: FieldVolume
    public let phase: Phase
    public let frame: Int
}

public typealias PhaseHandler = (FrameContext) -> Void

// MARK: - Violations

public struct PhaseViolation {
    public let phase: Phase
    public let op: String
    public let allowed: [Phase]
    public let frame: Int
    public var message: String {
        "\"\(op)\" ran in the \(phase) phase; allowed only in: \(allowed.map(\.description).joined(separator: ", "))"
    }
}

public struct FrameReport {
    public let frame: Int
    public let now: TimeInterval
    public let ran: [Phase]
    public let violations: [PhaseViolation]
}

// MARK: - FrameScheduler

/// One shared loop with explicit, ordered phases so the registries never fight each other.
///
/// Every frame walks the same six phases in the same order:
///   discover → read → compute → state → write → render
///
/// The scheduler enforces the discipline: a geometry read requested during the write phase
/// is a violation. In strict mode it **traps** — `fatalError`, an unrecoverable abort — surfacing the
/// offending op fast in development; otherwise it records the violation and continues.
///
/// Per-plane divergence (intentional, noted for parity honesty): the Kotlin port
/// (`FrameScheduler.kt`) uses `error(...)`, which raises a *catchable* `IllegalStateException`; Swift's
/// `fatalError` cannot be caught. Both are non-recoverable in practice — strict mode is a
/// development-only fail-fast, never wired on in production — but the mechanism differs, so a test can
/// assert-throws on Kotlin while Swift must use death-test tooling. If strict mode ever needs to be
/// recoverable on Swift, switch this to a thrown Swift `Error` and update this note.
public final class FrameScheduler {
    /// A registered handler tagged with a stable token, so an unsubscribe identifies the original
    /// handler even after earlier removals shift the array (a captured index would go stale).
    private struct Subscription { let id: Int; let handler: PhaseHandler }
    private var handlers: [Phase: [Subscription]] = {
        var d = [Phase: [Subscription]]()
        for p in Phase.allCases { d[p] = [] }
        return d
    }()
    private var nextToken = 0

    private let strict: Bool
    /// How many violations are kept across frames. A host that reads out of phase every frame and
    /// never calls `clearViolations()` would otherwise grow the log for the life of the view. Past
    /// this, the oldest are dropped; each frame's own report is unaffected. Matches schedule.ts.
    private static let maxRecordedViolations = 256
    private var recorded: [PhaseViolation] = []
    private var frameViolations: [PhaseViolation] = []
    private(set) var current: Phase? = nil
    private(set) var frame: Int = 0

    public init(strict: Bool = false) {
        self.strict = strict
    }

    // MARK: Registration

    /// Register a handler for a phase. Returns an unsubscribe closure.
    @discardableResult
    public func on(_ phase: Phase, _ handler: @escaping PhaseHandler) -> () -> Void {
        let id = nextToken
        nextToken += 1
        handlers[phase]!.append(Subscription(id: id, handler: handler))
        return { [weak self] in
            self?.handlers[phase]?.removeAll { $0.id == id }
        }
    }

    // MARK: Phase guard

    /// Called by registries before reading geometry. Off-phase reads are violations.
    public func assertReadPhase(op: String) {
        guard let phase = current else { return } // outside a frame — allowed
        guard readPhases.contains(phase) else {
            let v = PhaseViolation(phase: phase, op: op, allowed: Array(readPhases), frame: frame)
            // strict mode traps (unrecoverable) — see the type doc for the Swift-vs-Kotlin divergence.
            if strict { fatalError("[Fundamental/Platform] \(v.message)") }
            frameViolations.append(v)
            recorded.append(v)
            if recorded.count > Self.maxRecordedViolations { recorded.removeFirst() }
            return
        }
    }

    public func readGuard() -> (String) -> Void {
        { [weak self] op in self?.assertReadPhase(op: op) }
    }

    // MARK: Violations

    public func violations() -> [PhaseViolation] { recorded }
    public func clearViolations() { recorded.removeAll() }

    // MARK: Frame execution

    /// Run one full six-phase frame. Returns the per-frame report.
    @discardableResult
    public func runFrame(now: TimeInterval = 0, volume: FieldVolume = FieldVolume(width: 0, height: 0)) -> FrameReport {
        frameViolations.removeAll()
        var ran: [Phase] = []

        for phase in Phase.allCases {
            let list = handlers[phase] ?? []
            guard !list.isEmpty else { continue }
            current = phase
            ran.append(phase)
            let ctx = FrameContext(now: now, volume: volume, phase: phase, frame: frame)
            for sub in list { sub.handler(ctx) }
        }

        current = nil
        let report = FrameReport(
            frame: frame,
            now: now,
            ran: ran,
            violations: frameViolations
        )
        frame += 1
        return report
    }
}
