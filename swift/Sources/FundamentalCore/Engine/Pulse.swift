import Foundation

// MARK: - Pulse (pulse.ts, JS #567)
//
// A transient flare on ONE body, published on its own `pulse` channel. It touches no matter (that is
// `burst`) and is not `density` (a measurement). An occurrence the host injects, decayed on wall time.

/// Seconds for a flare to halve.
public let PULSE_HALF_LIFE: Float = 0.15
/// Below this a flare is over, and the channel gets one final 0.
public let PULSE_FLOOR: Float = 0.0005

/// Add energy to a live level, saturating at 1. Non-finite or non-positive energy is ignored.
public func pulseAdd(_ level: Float, _ energy: Float) -> Float {
    guard energy.isFinite, energy > 0 else { return level }
    return min(1, level + energy)
}

public func pulseDecay(_ level: Float, seconds: Float, halfLife: Float = PULSE_HALF_LIFE) -> Float {
    guard seconds > 0, halfLife > 0 else { return level }
    return level * pow(2, -seconds / halfLife)
}
