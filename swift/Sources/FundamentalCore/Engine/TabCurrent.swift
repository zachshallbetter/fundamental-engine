import Foundation

// MARK: - Tab-order current (tab-order.ts, JS #943)
//
// The field leans from the focused body toward the one Tab reaches next. The order itself is the
// platform's: `FieldHost.tabFocus(among:)` answers it, so there is no sequence math here.

/// How far the current reaches from the line between the two bodies.
public let TAB_CURRENT_WIDTH: Float = 90
/// Strength of the per-particle lean along the focused → next direction.
public let TAB_CURRENT_GAIN: Float = 0.045

/// The velocity the current adds at `p`, for a lean from `a` to `b`. Tapers at both ends and stops
/// ``TAB_CURRENT_WIDTH`` from the line. Pure; planar.
public func tabCurrent(at p: Vec3, from a: Vec3, to b: Vec3, gain: Float = TAB_CURRENT_GAIN) -> Vec3 {
    let dx = b.x - a.x, dy = b.y - a.y
    let len = (dx * dx + dy * dy).squareRoot()
    guard len > 1e-9 else { return .zero }
    let ux = dx / len, uy = dy / len
    let t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len // 0 at a, 1 at b
    let on = clamp(t, 0, 1)
    let ox = p.x - (a.x + dx * on), oy = p.y - (a.y + dy * on)
    let d = (ox * ox + oy * oy).squareRoot()
    guard d < TAB_CURRENT_WIDTH else { return .zero }
    let along: Float = t < 0 || t > 1 ? 0 : sin(.pi * on) * 0.5 + 0.5
    let k = (1 - d / TAB_CURRENT_WIDTH) * along * gain
    return Vec3(ux * k, uy * k, 0)
}
