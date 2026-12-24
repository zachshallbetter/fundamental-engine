import Foundation
#if canImport(simd)
import simd
#endif
import Testing
@testable import FundamentalCore

// Mirrors packages/core/src/engine/render-modes.test.ts and lic.test.ts.

private func near(_ a: Float, _ b: Float, _ tolerance: Float = 1e-4) -> Bool { abs(a - b) < tolerance }

@Suite("Render mode maths")
struct RenderStyleTests {
    @Test("knockout holes grow with size and heat, recede with depth, and never vanish")
    func knockout() {
        #expect(near(knockoutHoleRadius(size: 2, heat: 0), 5.2))
        #expect(near(knockoutHoleRadius(size: 2, heat: 1), 7.7))
        #expect(near(knockoutHoleRadius(size: 2, heat: 0, zk: 0.5), 2.6))
        #expect(knockoutHoleRadius(size: 0.1, heat: 0) == 2)
    }

    @Test("redshift: receding is red, approaching is blue, a well only reddens")
    func redshift() {
        let o = SIMD2<Float>.zero, p = SIMD2<Float>(10, 0)
        #expect(radialVelocity(position: p, velocity: SIMD2(3, 9), observer: o) == 3)
        #expect(radialVelocity(position: p, velocity: SIMD2(-3, 0), observer: o) == -3)
        #expect(radialVelocity(position: o, velocity: SIMD2(5, 5), observer: o) == 0)
        #expect(near(dopplerShift(2.1, c: 12), 0.5) && dopplerShift(-100, c: 12) == -1 && dopplerShift(1, c: 0) == 0)
        #expect(wellWeight(d2: 0, r2: 100) == 1 && wellWeight(d2: 25, r2: 100) == 0.5)
        #expect(wellWeight(d2: 100, r2: 100) == 0 && wellWeight(d2: 1, r2: 0) == 0)
        #expect(near(redshiftShift(doppler: 0.2, well: 0.5), 0.5) && redshiftShift(doppler: 1, well: 1) == 1)
        #expect(redshiftRGB(-1) == RGB(96, 160, 255) && redshiftRGB(0) == RGB(226, 230, 240) && redshiftRGB(2) == RGB(255, 72, 48))
        #expect(redshiftRGB(-0.5) == RGB(161, 195, 247.5))
    }

    @Test("blackbody: heat and speed add, and the ramp hits its stops")
    func blackbody() {
        #expect(blackbodyT(velocity: .zero, heat: 0, c: 12) == 0)
        #expect(near(blackbodyT(velocity: .zero, heat: 1, c: 12), 0.55))
        #expect(near(blackbodyT(velocity: SIMD2(3.6, 0), heat: 0, c: 12), 0.55))
        #expect(blackbodyT(velocity: SIMD2(50, 0), heat: 1, c: 12) == 1)
        #expect(blackbodyRGB(0) == RGB(12, 2, 0) && blackbodyRGB(1) == RGB(201, 218, 255))
        #expect(simd_distance(blackbodyRGB(0.4), RGB(235, 100, 10)) < 0.01)
    }

    @Test("depth: 1 on the page plane, and symmetric about it")
    func depth() {
        #expect(depthScale(z: 0, focal: 480) == 1 && depthScale(z: 480, focal: 480) == 0.5)
        #expect(depthScale(z: -120, focal: 480) == depthScale(z: 120, focal: 480))
        #expect(depthAlpha(0) == 1 && near(depthAlpha(1), 0.45) && near(depthAlpha(9), 0.45))
        #expect(depthBlurRadius(0) == 0 && near(depthBlurRadius(0.5), 2.25) && depthBlurRadius(3) == 4.5)
    }

    @Test("LIC noise matches the JS hash, is even, and is uncorrelated between neighbours")
    func noise() {
        // values printed by licNoise in packages/core/src/engine/lic.ts
        for (x, y, seed, want) in LIC_GOLDEN { #expect(near(licNoise(x, y, seed: seed), want, 1e-6)) }
        var sum: Float = 0, product: Float = 0
        for i in 0..<100 { for j in 0..<100 {
            sum += licNoise(i, j)
            product += (licNoise(i, j) - 0.5) * (licNoise(i + 1, j) - 0.5)
        } }
        #expect(near(sum / 10_000, 0.5, 0.02) && near(product / 10_000, 0, 0.005))
    }

    @Test("LIC seeds are deterministic, bounded and re-seedable")
    func seeds() {
        let a = licSeeds(width: 800, height: 600)
        #expect(!a.isEmpty && a == licSeeds(width: 800, height: 600) && a != licSeeds(width: 800, height: 600, seed: 7))
        #expect(a.allSatisfy { $0.brightness >= LIC_NOISE_FLOOR })
        #expect(licSeeds(width: 9000, height: 9000).count == LIC_MAX_SEEDS)
        #expect(licSeeds(width: 0, height: 10).isEmpty && licSeeds(width: 10, height: 10, spacing: 0).isEmpty)
    }

    @Test("a hair follows the field, stops in a dead zone, and fades to nothing at both ends")
    func hair() {
        let seed = LicSeed(position: SIMD2(10, 10), brightness: 1)
        let pts = licHair(seed) { _ in Vec3(0, 3, 0) }
        #expect(pts.count == LIC_STEPS && pts.last == SIMD2(10, 10 + Float(LIC_STEPS - 1) * LIC_STEP_PX))
        #expect(licHair(seed) { _ in .zero } == [seed.position])
        #expect(licHair(seed) { _ in Vec3(.nan, 0, 0) } == [seed.position])
        #expect(licAlpha(1, step: 0) == 0 && licAlpha(1, step: LIC_STEPS - 1) == 0)
        #expect(licAlpha(1, step: 6) > 0.9 && licAlpha(LIC_NOISE_FLOOR, step: 6) == 0 && licAlpha(1, step: 0, of: 1) == 0)
    }

    @Test("the grid bends toward a well, stays pinned at the edges, never folds, and is flat at warp 0")
    func grid() {
        let well = Vec3(480, 288, 0)
        func force(_ p: Vec3) -> Vec3 {
            let d = well - p, len = simd_length(d)
            return len < 1 ? .zero : d / len * (100 / (len + 20))
        }
        let flat = DeformedGrid(width: 960, height: 576, warp: 0, force: force)
        let bent = DeformedGrid(width: 960, height: 576, warp: 1, force: force)
        let wild = DeformedGrid(width: 960, height: 576, warp: 50, force: force)
        func at(_ g: DeformedGrid, _ x: Int, _ y: Int) -> SIMD2<Float> { g.points[y * g.cols + x] }
        #expect(at(flat, 8, 6) == SIMD2(384, 288))
        #expect(at(bent, 8, 6).x > 385)
        #expect(at(wild, 0, 6) == SIMD2(0, 288) && at(wild, 8, 0) == SIMD2(384, 0))
        for y in 0..<wild.rows { for x in 1..<wild.cols { #expect(at(wild, x, y).x > at(wild, x - 1, y).x) } }
        #expect(bent.heat[6 * bent.cols + 9] > bent.heat[1 * bent.cols + 1])
        // every lattice segment is drawn once, whatever the bands
        let segments = bent.lines().reduce(0) { $0 + ($1.points.count == 2 ? 1 : ($1.points.count - 1) / 4) }
        #expect(segments == bent.rows * (bent.cols - 1) + bent.cols * (bent.rows - 1))
    }

    @Test("a smoothed line still passes through its points")
    func smoothing() {
        let p = [SIMD2<Float>(0, 0), SIMD2(10, 5), SIMD2(20, -5), SIMD2(30, 0)]
        let s = smoothed(p)
        for (i, q) in p.enumerated() { #expect(simd_distance(s[i * 4], q) < 1e-3) }
        #expect(smoothed([p[0], p[1]]) == [p[0], p[1]])
    }

    @Test("the glow fades with scroll, and options that cannot be drawn keep the default")
    func style() {
        var o = FieldOptions()
        func made(_ y: Float = 0) -> RenderStyle { o.renderStyle(scrollY: y, height: 100, velocityCap: 12) }
        #expect(made().heatmapOpacity == 1 && near(made(72.5).heatmapOpacity, 0.5) && made(115).heatmapOpacity < 1e-6)
        o.heatmapFade = HeatmapFade(start: 1, span: 1)
        #expect(made(100).heatmapOpacity == 1 && made(150).heatmapOpacity == 0.5)
        o.heatmapFade = HeatmapFade(start: 0, span: 0); o.depthFocal = -1; o.gridWarp = .nan; o.gridIntensity = 4
        o.heatCenter = SIMD2(.nan, 0.9); o.gradientCool = "#010203"
        let s = made()
        #expect(s.heatmapOpacity == 1 && s.depthFocal == 480 && s.gridWarp == 1 && s.gridIntensity == 1)
        #expect(s.heatCenter == SIMD2(0.5, 0.9) && s.cool == RGB(1, 2, 3) && s.warm == WARM)
        #expect(particleRS(x: 50, y: 90, width: 100, height: 100, center: s.heatCenter) < 1e-6)
    }
}

private let LIC_GOLDEN: [(Int, Int, Int, Float)] = [
    (0, 0, 0, 0.00000000),
    (1, 0, 0, 0.06982021),
    (0, 1, 0, 0.73811485),
    (7, 13, 0, 0.78205368),
    (40, 25, 101, 0.21178392),
    (99, 3, 211, 0.02457343),
]
