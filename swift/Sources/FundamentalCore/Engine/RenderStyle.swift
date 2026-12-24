#if canImport(simd)
import simd
#endif

// MARK: - Render style  (JS `cfg.gradientCool` … `cfg.gridWarp`, #975)

/// How the density glow fades with scroll: full down to `start` viewports, gone `span` later.
public struct HeatmapFade: Equatable, Sendable {
    public var start: Float
    public var span: Float
    public init(start: Float = 0.3, span: Float = 0.85) { self.start = start; self.span = span }

    /// The opacity at `scrollY` in a viewport `height` tall.
    public func opacity(scrollY: Float, height: Float) -> Float {
        guard height > 0, span > 0 else { return 1 }
        return clamp((start + span - scrollY / height) / span, 0, 1)
    }
}

/// The resolved look of one frame. The defaults are the values every renderer used before they could be set.
public struct RenderStyle: Sendable {
    /// The resting and energized ends of the particle heat ramp.
    public var cool: RGB = COOL
    public var warm: RGB = WARM
    /// The centre of the cool-to-warm vignette, as fractions of the viewport.
    public var heatCenter = SIMD2<Float>(0.5, 0.4)
    /// Where the `redshift` observer stands, as fractions of the viewport.
    public var redshiftObserver = SIMD2<Float>(0.5, 0.5)
    /// Focal length of the `depth` projection, in points.
    public var depthFocal: Float = 480
    /// Opacity of the density glow this frame.
    public var heatmapOpacity: Float = 1
    /// Deflection and stroke opacity of the `grid` reading.
    public var gridWarp: Float = 1
    public var gridIntensity: Float = 0.16
    /// The unit system's velocity cap, which `redshift` and `blackbody` normalize by.
    public var velocityCap: Float = 12
    public init() {}
}

public extension FieldOptions {
    /// The options as a frame's style. A value that cannot be drawn falls back to its default, as in JS.
    func renderStyle(scrollY: Float, height: Float, velocityCap: Float) -> RenderStyle {
        func finite(_ v: SIMD2<Float>, _ fallback: SIMD2<Float>) -> SIMD2<Float> {
            SIMD2(v.x.isFinite ? v.x : fallback.x, v.y.isFinite ? v.y : fallback.y)
        }
        var s = RenderStyle()
        s.cool = coolColor
        s.warm = warmColor
        s.heatCenter = finite(heatCenter, s.heatCenter)
        s.redshiftObserver = finite(redshiftObserver, s.redshiftObserver)
        if depthFocal.isFinite, depthFocal > 0 { s.depthFocal = depthFocal }
        if gridWarp.isFinite, gridWarp >= 0 { s.gridWarp = gridWarp }
        if gridIntensity.isFinite, gridIntensity >= 0 { s.gridIntensity = min(gridIntensity, 1) }
        let usable = heatmapFade.start.isFinite && heatmapFade.span.isFinite && heatmapFade.span > 0
        s.heatmapOpacity = (usable ? heatmapFade : HeatmapFade()).opacity(scrollY: scrollY, height: height)
        s.velocityCap = velocityCap
        return s
    }
}

// MARK: - The deformed grid  (JS drawOverlayGrid)

/// The `grid` reading's geometry: a lattice bent along the field, and how hard each vertex is bent.
public struct DeformedGrid {
    public static let step: Float = 48
    /// A vertex moves less than half a cell, so neighbouring lines never cross.
    public static let maxShift: Float = step * 0.46
    /// Heat bands a segment's colour is quantized to.
    public static let bands = 8

    public let cols: Int
    public let rows: Int
    public private(set) var points: [SIMD2<Float>]
    public private(set) var heat: [Int]

    public init(width W: Float, height H: Float, warp: Float = 1, force: (Vec3) -> Vec3) {
        let step = Self.step
        let cols = Int(max(W, 0) / step) + 2, rows = Int(max(H, 0) / step) + 2
        self.cols = cols
        self.rows = rows
        var f = [SIMD2<Float>](repeating: .zero, count: cols * rows)
        var peak: Float = 0
        for gy in 0..<rows {
            for gx in 0..<cols {
                let v = force(Vec3(Float(gx) * step, Float(gy) * step, 0))
                f[gy * cols + gx] = SIMD2(v.x, v.y)
                peak = max(peak, simd_length(f[gy * cols + gx]))
            }
        }
        heat = [Int](repeating: 0, count: cols * rows)
        var shift = [SIMD2<Float>](repeating: .zero, count: cols * rows)
        for i in f.indices {
            let mag = simd_length(f[i])
            guard mag > 1e-9 else { continue }
            let rel = (mag / peak).squareRoot()
            heat[i] = Int((rel * Float(Self.bands)).rounded())
            shift[i] = f[i] / mag * rel * 22 * warp
        }
        points = [SIMD2<Float>](repeating: .zero, count: cols * rows)
        let fade = step * 1.5
        for gy in 0..<rows {
            for gx in 0..<cols {
                // Average with the neighbours, so a mass makes a bowl and not a knot.
                var sum = SIMD2<Float>.zero, n: Float = 0
                for y in max(0, gy - 1)...min(rows - 1, gy + 1) {
                    for x in max(0, gx - 1)...min(cols - 1, gx + 1) { sum += shift[y * cols + x]; n += 1 }
                }
                var u = sum / n
                let m = simd_length(u)
                if m > Self.maxShift { u *= Self.maxShift / m }
                // Pin the lattice to the viewport's edges.
                let p = SIMD2(Float(gx) * step, Float(gy) * step)
                let edge = min(p.x, W - p.x, p.y, H - p.y)
                points[gy * cols + gx] = p + u * clamp(edge / fade, 0, 1)
            }
        }
    }

    /// The lattice as polylines, each one heat band. A segment is as hot as its hotter end.
    public func lines() -> [(band: Int, points: [SIMD2<Float>])] {
        var out: [(Int, [SIMD2<Float>])] = []
        func run(_ count: Int, _ index: (Int) -> Int) {
            var band = max(heat[index(0)], heat[index(1)])
            var pts = [points[index(0)], points[index(1)]]
            for k in 1..<(count - 1) {
                let next = max(heat[index(k)], heat[index(k + 1)])
                if next != band {
                    out.append((band, smoothed(pts)))
                    pts = [points[index(k)]]
                    band = next
                }
                pts.append(points[index(k + 1)])
            }
            out.append((band, smoothed(pts)))
        }
        for gy in 0..<rows { run(cols) { gy * cols + $0 } }
        for gx in 0..<cols { run(rows) { $0 * cols + gx } }
        return out
    }
}

/// A Catmull-Rom curve through `p`, which it passes through at every point.
public func smoothed(_ p: [SIMD2<Float>], subdivisions: Int = 4) -> [SIMD2<Float>] {
    guard p.count >= 3 else { return p }
    var out = [p[0]]
    for i in 0..<(p.count - 1) {
        let a = p[max(i - 1, 0)], b = p[i], c = p[i + 1], d = p[min(i + 2, p.count - 1)]
        let c1: SIMD2<Float> = c - a
        let ab: SIMD2<Float> = a * 2 - b * 5
        let cd: SIMD2<Float> = c * 4 - d
        let c2: SIMD2<Float> = ab + cd
        let bc: SIMD2<Float> = (b - c) * 3
        let c3: SIMD2<Float> = bc + (d - a)
        for s in 1...subdivisions {
            let t = Float(s) / Float(subdivisions)
            // Horner form over the coefficients, one operator chain each to keep type-checking fast.
            var q: SIMD2<Float> = c3 * t + c2
            q = q * t + c1
            out.append(b + q * (t * 0.5))
        }
    }
    return out
}
