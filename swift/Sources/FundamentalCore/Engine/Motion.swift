import Foundation

// MARK: - Element motion  (JS agents.ts §22.4, dock.ts §22.3)
//
// The field can move a VIEW, not only matter. What that means natively: the engine owns an offset from
// the view's layout slot and hands it out as an `ElementMotion`; whoever owns the view draws it. For a
// view the host scanned that is the host (a transform, never the frame, so layout is untouched). For a
// programmatic or SwiftUI body it is `BodySpec.onMove`.

/// How the field moves a body's view (`data-move`).
public enum BodyMove: String, Sendable {
    /// Drift with the net force, on a spring back to the layout slot.
    case drift
    /// Drift, and also push off the other moving views and off crowded matter, so a cluster spreads out.
    case layout
}

/// Who owns a body's position (`data-authority`). Mirrors JS `BodyAuthority`.
public enum BodyAuthority: String, Sendable {
    /// The host's measured box, every frame.
    case anchored
    /// The app or the engine writes a transform while the measured box stays the source. The engine
    /// treats it as `anchored`; the name travels in `query()` and `snapshot()`.
    case kinematic
    /// The engine: the body moves under the net force of the other bodies. The view itself is not
    /// moved. Read the position back from ``BodyHandle/center``.
    case dynamic
}

/// Where the field has put a view, relative to its layout slot.
public struct ElementMotion: Equatable, Sendable {
    public var x: Float = 0
    public var y: Float = 0
    /// 1 at rest, 0 once a sink has swallowed the view. Scale about the centre.
    public var scale: Float = 1
    public var opacity: Float = 1
    public init(x: Float = 0, y: Float = 0, scale: Float = 1, opacity: Float = 1) {
        self.x = x; self.y = y; self.scale = scale; self.opacity = opacity
    }
    /// Fully docked: nothing left to see, press or read out.
    public var isGone: Bool { scale <= 0 }
}

/// The offset integrator's state for one view, in points and points per frame.
public struct ElementOffset {
    public var x: Float = 0, y: Float = 0, vx: Float = 0, vy: Float = 0
    public init() {}
}

/// How far the net force may carry a view from its slot.
public let ELEMENT_MAX_OFFSET: Float = 80

/// One step of a view's offset under a net force. The leash is ``ELEMENT_MAX_OFFSET``, or the present
/// distance when a warp has already put the view farther out: from there the spring walks it home.
public func integrateOffset(_ o: inout ElementOffset, fx: Float, fy: Float, mass: Float, friction: Float = 0.9) {
    let leash = max(ELEMENT_MAX_OFFSET, hypot(o.x, o.y))
    let m = mass > 0 ? mass : 1
    o.vx = (o.vx + fx / m) * friction
    o.vy = (o.vy + fy / m) * friction
    o.x += o.vx
    o.y += o.vy
    let d = hypot(o.x, o.y)
    if d > leash { o.x *= leash / d; o.y *= leash / d }
}

/// The spring toward the slot.
public func anchorForce(_ o: ElementOffset, k: Float = 0.02) -> (x: Float, y: Float) { (-o.x * k, -o.y * k) }

/// A view's inertia from its area: bigger is harder to move.
public func elementMass(area: Float) -> Float { clamp(area / 30000, 0.6, 6) }

/// Every other centre pushes this one away, softened where they coincide.
public func repelForce(_ centers: [Vec3], at index: Int, strength: Float = 1600, soft: Float = 26) -> (x: Float, y: Float) {
    var fx: Float = 0, fy: Float = 0
    for (i, o) in centers.enumerated() where i != index {
        let dx = centers[index].x - o.x, dy = centers[index].y - o.y
        let d2 = dx * dx + dy * dy + soft * soft
        fx += strength * dx / d2
        fy += strength * dy / d2
    }
    return (fx, fy)
}

/// Down the density gradient, toward emptier field, from four taps of `sample`.
public func densityPush(x: Float, y: Float, delta: Float = 16, scale: Float = 1,
                        sample: (Float, Float) -> Float) -> (x: Float, y: Float) {
    let gx = (sample(x + delta, y) - sample(x - delta, y)) / (2 * delta)
    let gy = (sample(x, y + delta) - sample(x, y - delta)) / (2 * delta)
    return (-gx * scale, -gy * scale)
}

/// Ease dock progress toward 1, snapping at the end.
public func stepDock(_ progress: Float, rate: Float = 0.14) -> Float {
    let next = progress + (1 - progress) * rate
    return next > 0.999 ? 1 : next
}

/// The fastest throw ``FieldHandle/fling(_:velocity:)`` accepts, points per second.
public let FLING_MAX_SPEED: Float = 3000

/// A release velocity in points per SECOND, what a drag gesture reports, as the points per FRAME the
/// offset integrator uses. Clamped; a non-finite velocity is no throw.
public func flingVelocity(_ vx: Float, _ vy: Float) -> (x: Float, y: Float) {
    guard vx.isFinite, vy.isFinite else { return (0, 0) }
    let speed = hypot(vx, vy)
    let k = (speed > FLING_MAX_SPEED ? FLING_MAX_SPEED / speed : 1) / 60
    return (vx * k, vy * k)
}

// MARK: - Dynamic bodies  (JS moveDynamicBodies)

let BODY_FRICTION: Float = 0.9
let MAX_BODY_SPEED: Float = 8
let MASS_REF_AREA: Float = 4800
let REACTION_COEFF: Float = 0.02

/// Move every visible `dynamic` body one step under the net force of the others. `inertial` resists by
/// area (the first-class mass option); `reaction` adds the opposite of what the body does to the free
/// matter in its range, so a directional emitter recoils.
public func moveDynamicBodies(_ bodies: [Body], forces: [String: any Force], env: Env, particles: [Particle],
                              inertial: Bool, reaction: Bool) {
    for b in bodies where b.authority == .dynamic && b.isVisible {
        let at = b.owned?.position ?? b.box.center
        let others = bodies.filter { $0 !== b && $0.isVisible && !$0.tokens.isEmpty }
        var f = forceAt(bodies: others, forces: forces, env: env, at: at)
        if reaction, !b.tokens.isEmpty {
            var recoil = Vec3.zero
            for p in particles where p.cap == nil {
                let dx = p.position.x - at.x, dy = p.position.y - at.y
                if dx * dx + dy * dy > b.range * b.range { continue }
                recoil -= forceAt(bodies: [b], forces: forces, env: env, at: p.position)
            }
            f += recoil * REACTION_COEFF
        }
        let inertia = inertial ? clamp((b.box.hw * b.box.hh * 4 / MASS_REF_AREA).squareRoot(), 0.4, 4) : b.M
        var v = ((b.owned?.velocity ?? .zero) + f * (env.dt / max(inertia, 1e-4))) * BODY_FRICTION
        v.z = 0
        let speed = hypot(v.x, v.y)
        if speed > MAX_BODY_SPEED { v *= MAX_BODY_SPEED / speed }
        let next = at + v * env.dt
        b.owned = (next, v)
        b.box.center = next
    }
}
