import Foundation
#if canImport(simd)
import simd
#endif

// MARK: - LIC: the field as texture  (JS engine/lic.ts, #671)
//
// Not textbook line-integral convolution, which integrates a streamline through every pixel. This
// traces a few hundred short hairs from a jittered lattice and gives each a brightness from a noise
// field, so neighbouring hairs band into smoke and do not comb into a grid.

/// Integration steps per hair, and the points advanced at each.
public let LIC_STEPS = 14
public let LIC_STEP_PX: Float = 5
/// Spacing between seeds before jitter, and the most seeds in a frame.
public let LIC_SEED_SPACING: Float = 26
public let LIC_MAX_SEEDS = 1400
/// Seeds dimmer than this are not traced.
public let LIC_NOISE_FLOOR: Float = 0.34

/// Deterministic noise in [0, 1) at a lattice point. The murmur3 finalizer: a weaker hash leaves
/// neighbours correlated, and the hairs line up in rows.
public func licNoise(_ x: Int, _ y: Int, seed: Int = 0) -> Float {
    let ux = UInt32(truncatingIfNeeded: x) &* 0x27d4_eb2d
    let uy = UInt32(truncatingIfNeeded: y) &* 0x1656_67b1
    var h = ux ^ uy ^ UInt32(truncatingIfNeeded: seed)
    h ^= h >> 16
    h = h &* 0x85eb_ca6b
    h ^= h >> 13
    h = h &* 0xc2b2_ae35
    h ^= h >> 16
    return Float(Double(h) / 4_294_967_296)
}

/// One hair's origin, and the brightness the noise gave it.
public struct LicSeed: Equatable, Sendable {
    public var position: SIMD2<Float>
    public var brightness: Float
}

/// The jittered seed lattice for a viewport: a pure function of its arguments.
public func licSeeds(width W: Float, height H: Float, spacing: Float = LIC_SEED_SPACING, seed: Int = 0) -> [LicSeed] {
    guard W > 0, H > 0, spacing > 0 else { return [] }
    var out: [LicSeed] = []
    for i in 0..<Int((W / spacing).rounded(.up)) {
        for j in 0..<Int((H / spacing).rounded(.up)) {
            if out.count >= LIC_MAX_SEEDS { return out }
            let n = licNoise(i, j, seed: seed)
            if n < LIC_NOISE_FLOOR { continue }
            let jitter = SIMD2(licNoise(i, j, seed: seed + 101), licNoise(i, j, seed: seed + 211))
            out.append(LicSeed(position: (SIMD2(Float(i), Float(j)) + jitter) * spacing, brightness: n))
        }
    }
    return out
}

/// Opacity at step `i` of a hair: its seed's brightness, tapered to exactly 0 at both ends.
public func licAlpha(_ brightness: Float, step i: Int, of steps: Int = LIC_STEPS) -> Float {
    guard steps > 1, i > 0, i < steps - 1 else { return 0 }
    let taper = sin(Float.pi * Float(i) / Float(steps - 1))
    return clamp((brightness - LIC_NOISE_FLOOR) / (1 - LIC_NOISE_FLOOR) * taper, 0, 1)
}

/// The next point along the field, or nil where there is no field to follow.
public func licStep(_ p: SIMD2<Float>, force: SIMD2<Float>, by step: Float = LIC_STEP_PX) -> SIMD2<Float>? {
    let mag = simd_length(force)
    return mag > 1e-9 ? p + force / mag * step : nil
}

/// Trace one hair through the field. Fewer than two points means the seed sits in a dead zone.
public func licHair(_ seed: LicSeed, force: (Vec3) -> Vec3) -> [SIMD2<Float>] {
    var pts = [seed.position]
    for _ in 1..<LIC_STEPS {
        let p = pts[pts.count - 1], f = force(Vec3(p.x, p.y, 0))
        guard let next = licStep(p, force: SIMD2(f.x, f.y)) else { break }
        pts.append(next)
    }
    return pts
}
