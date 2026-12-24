import Foundation

// MARK: - Pointer dynamics (pointer.ts, JS #666)
//
// `FieldHandle.pointer` puts the cursor or finger in the field as a real body, and matter near a
// MOVING pointer inherits its motion. Pure math; the engine owns the state and the frame loop.

public let POINTER_DEFAULT_RADIUS: Float = 120
public let POINTER_DEFAULT_STRENGTH: Float = 1
/// Speed (pt/s) at which the wake reaches full magnitude.
public let POINTER_REFERENCE_SPEED: Float = 1200
/// Weight of each new velocity sample.
public let POINTER_VELOCITY_SMOOTHING: Float = 0.35
/// How long a pointer may go unreported before its wake starts to fade.
public let POINTER_IDLE_SECONDS: Float = 0.12
/// Clamp on one velocity sample (pt/s), so a teleport is not an impulse.
public let POINTER_MAX_SPEED: Float = 4000
/// Per-frame velocity a full-strength wake adds at the pointer.
public let POINTER_WAKE_GAIN: Float = 0.5 / 60

/// Options for ``FieldHandle/pointer(_:_:)``. A nil field keeps its default, or its current value on a
/// pointer that is already down.
public struct PointerOptions {
    /// Wake reach in points (default 120).
    public var radius: Float?
    /// Wake magnitude (default 1).
    public var strength: Float?
    /// The force tokens the pointer's own body carries (default `["repel"]`). Read once, when the
    /// pointer enters the field.
    public var tokens: [String]?
    /// The pointer body's force strength (default 1).
    public var bodyStrength: Float?
    /// The pointer body's force range (default 160).
    public var bodyRange: Float?
    /// Sample time in SECONDS, for the velocity estimate. Defaults to the system clock. Pass an event's
    /// own timestamp to replay a gesture, or to drive the field from a test.
    public var at: TimeInterval?

    public init(radius: Float? = nil, strength: Float? = nil, tokens: [String]? = nil,
                bodyStrength: Float? = nil, bodyRange: Float? = nil, at: TimeInterval? = nil) {
        self.radius = radius; self.strength = strength; self.tokens = tokens
        self.bodyStrength = bodyStrength; self.bodyRange = bodyRange; self.at = at
    }
}

/// A live pointer: where it is, how fast it is going, and how long since anyone reported it.
public struct PointerState: Sendable {
    public var x: Float
    public var y: Float
    /// Smoothed velocity, points per second.
    public var vx: Float = 0
    public var vy: Float = 0
    /// Seconds since the last ``track(x:y:seconds:)``.
    public var idle: Float = 0
    public var radius: Float
    public var strength: Float

    public init(x: Float, y: Float, radius: Float? = nil, strength: Float? = nil) {
        self.x = x
        self.y = y
        self.radius = (radius ?? 0) > 0 ? radius! : POINTER_DEFAULT_RADIUS
        self.strength = strength ?? POINTER_DEFAULT_STRENGTH
    }

    /// Record a new sample taken `seconds` after the last one.
    public mutating func track(x nx: Float, y ny: Float, seconds: Float) {
        defer { x = nx; y = ny; idle = 0 }
        guard seconds > 0 else { return }
        var sx = (nx - x) / seconds, sy = (ny - y) / seconds
        let speed = (sx * sx + sy * sy).squareRoot()
        if speed > POINTER_MAX_SPEED {
            sx = sx / speed * POINTER_MAX_SPEED
            sy = sy / speed * POINTER_MAX_SPEED
        }
        vx += (sx - vx) * POINTER_VELOCITY_SMOOTHING
        vy += (sy - vy) * POINTER_VELOCITY_SMOOTHING
    }

    /// Fade the wake of a pointer nobody reports any more.
    public mutating func age(seconds: Float) {
        guard seconds > 0 else { return }
        idle += seconds
        if idle > POINTER_IDLE_SECONDS {
            let keep = max(0, 1 - (idle - POINTER_IDLE_SECONDS) / POINTER_IDLE_SECONDS)
            vx *= keep
            vy *= keep
        }
    }

    /// The velocity the wake adds to matter at a point. Zero for a still pointer.
    public func wake(x px: Float, y py: Float, gain: Float = 1) -> (x: Float, y: Float) {
        let speed = (vx * vx + vy * vy).squareRoot()
        guard speed > 0 else { return (0, 0) }
        let dx = px - x, dy = py - y
        let d = (dx * dx + dy * dy).squareRoot()
        guard d < radius else { return (0, 0) }
        let fall = 1 - d / radius
        let k = fall * min(1, speed / POINTER_REFERENCE_SPEED) * strength * gain / speed
        return (vx * k, vy * k)
    }
}
