import Foundation

// MARK: - Body triggers  (JS events.ts: `data-on`, `data-class`)

/// The body states a trigger can wait for.
public enum TriggerCondition: String, Sendable, CaseIterable {
    /// Density above 0.6.
    case dense
    /// Density below 0.2.
    case sparse
    /// Hovered, focused or pressed.
    case engaged
    /// Holding matter.
    case captured

    func holds(_ b: Body) -> Bool {
        switch self {
        case .dense: return b.d > 0.6
        case .sparse: return b.d < 0.2
        case .engaged: return b.isEngaged
        case .captured: return b.accreted > 0
        }
    }
}

/// Run something when a body enters a state, and again when it leaves. `action` gets true on the rising
/// edge and false on the falling one, so one trigger covers both JS attributes: `data-on` (an event on
/// the rise) and `data-class` (a style held for as long as the state is).
public struct BodyTrigger {
    public let condition: TriggerCondition
    public let action: (Bool) -> Void
    public private(set) var isActive = false

    public init(_ condition: TriggerCondition, _ action: @escaping (Bool) -> Void) {
        self.condition = condition
        self.action = action
    }

    /// The action to run now, if the state just changed.
    mutating func update(_ b: Body) -> (() -> Void)? {
        let holds = condition.holds(b)
        guard holds != isActive else { return nil }
        isActive = holds
        return { [action] in action(holds) }
    }
}

public extension Body {
    /// Run the triggers whose state changed since the last call. The engine calls this once a frame.
    func runTriggers() {
        guard !on.isEmpty else { return }
        for run in on.indices.compactMap({ on[$0].update(self) }) { run() }
    }
}
