#if canImport(QuartzCore) && os(macOS)
import CoreGraphics
import FundamentalCore
import QuartzCore
import simd
import Testing
@testable import FundamentalVanilla

/// One hand-placed frame through the real CoreGraphics surface, read back pixel by pixel.
@Suite("Render modes, drawn")
struct RenderModeDrawTests {
    private let W = 240, H = 160

    private struct Image {
        var px: [UInt8], stride: Int
        func rgba(_ x: Int, _ y: Int) -> SIMD4<Float> {
            let o = y * stride + x * 4
            return SIMD4(Float(px[o]), Float(px[o + 1]), Float(px[o + 2]), Float(px[o + 3]))
        }
    }

    private func draw(_ frame: RenderFrame, backdrop: CGFloat? = nil) throws -> Image {
        let layer = FieldSurfaceLayer()
        layer.frameData = frame
        layer.frame = CGRect(x: 0, y: 0, width: W, height: H)
        let ctx = try #require(CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0,
                                         space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                         bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        if let backdrop {
            ctx.setFillColor(CGColor(red: backdrop, green: backdrop, blue: backdrop, alpha: 1))
            ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
        }
        ctx.translateBy(x: 0, y: CGFloat(H))
        ctx.scaleBy(x: 1, y: -1)
        layer.draw(in: ctx)
        let count = ctx.bytesPerRow * H
        return Image(px: Array(UnsafeBufferPointer(start: ctx.data!.assumingMemoryBound(to: UInt8.self), count: count)),
                     stride: ctx.bytesPerRow)
    }

    private func frame(_ mode: RenderMode, _ particles: [Particle], bodies: [Body] = [], depth: Float = 0,
                       overlays: [FundamentalCore.OverlayMode] = [],
                       force: @escaping (Vec3) -> Vec3 = { _ in .zero }) -> RenderFrame {
        RenderFrame(particles: particles, bodies: bodies, accent: RGB(0, 200, 0), mode: mode,
                    projection: FlatProjection(), volume: FieldVolume(width: Float(W), height: Float(H), depth: depth),
                    overlays: overlays, forceSampler: force)
    }

    @Test("knockout is a sheet with holes at matter, and leaves the backdrop alone")
    func knockout() throws {
        let f = frame(.knockout, [Particle(position: Vec3(60, 64, 0), size: 4)])
        let alone = try draw(f)
        #expect(alone.rgba(60, 64).w == 0)
        #expect(abs(alone.rgba(150, 100).w - 0.22 * 255) < 2)
        let over = try draw(f, backdrop: 0.5)
        let bare = try draw(frame(.none_, []), backdrop: 0.5).rgba(60, 64)
        #expect(simd_distance(over.rgba(60, 64), bare) < 2, "\(over.rgba(60, 64)) against \(bare)")
    }

    @Test("redshift: outbound matter is red and inbound matter is blue, from wherever the observer stands")
    func redshift() throws {
        let out = Particle(position: Vec3(180, 80, 0), velocity: Vec3(4, 0, 0), size: 4)
        let into = Particle(position: Vec3(200, 40, 0), velocity: Vec3(-4, 2, 0), size: 4)
        var f = frame(.redshift, [out, into])
        let img = try draw(f)
        #expect(img.rgba(180, 80).x > img.rgba(180, 80).z)
        #expect(img.rgba(200, 40).z > img.rgba(200, 40).x)
        f.style.redshiftObserver = SIMD2(1, 0.5) // now the first one is coming in
        let moved = try draw(f)
        #expect(moved.rgba(180, 80).z > moved.rgba(180, 80).x)
    }

    @Test("blackbody: hot matter is bright and cold matter is an ember")
    func blackbody() throws {
        let img = try draw(frame(.blackbody, [Particle(position: Vec3(60, 64, 0), heat: 1, size: 4),
                                              Particle(position: Vec3(180, 64, 0), heat: 0, size: 4)]))
        #expect(img.rgba(60, 64).x > 100 && img.rgba(180, 64).x < 20 && img.rgba(180, 64).w > 0)
    }

    @Test("depth: far matter moves to the centre by the focal length, and near matter covers it")
    func depth() throws {
        let far = Particle(position: Vec3(220, 80, 120), size: 4)
        var f = frame(.depth, [far], depth: 120)
        #expect(try draw(f).rgba(200, 80).w > 60) // 120 + 100·480/600
        f.style.depthFocal = 120
        #expect(try draw(f).rgba(170, 80).w > 60) // 120 + 100·120/240
        let front = Particle(position: Vec3(120, 80, 0), size: 4), back = Particle(position: Vec3(120, 80, 120), size: 4)
        front.color = "#ff0000"; back.color = "#0000ff"
        for order in [[front, back], [back, front]] {
            let c = try draw(frame(.depth, order, depth: 120)).rgba(120, 80)
            #expect(c.x > c.z)
        }
    }

    @Test("lic draws the field as texture, and nothing where there is no field")
    func lic() throws {
        func lit(_ f: RenderFrame) throws -> Int {
            let img = try draw(f)
            return (0..<H).reduce(0) { n, y in n + (0..<W).filter { img.rgba($0, y).w > 8 }.count }
        }
        #expect(try lit(frame(.lic, [], force: { _ in Vec3(1, 0.4, 0) })) > 400)
        #expect(try lit(frame(.lic, [Particle(position: Vec3(60, 64, 0), size: 4)])) == 0)
    }

    @Test("flow draws the dots and the arrows")
    func flow() throws {
        let p = [Particle(position: Vec3(8, 8, 0), size: 4)]
        let f = try draw(frame(.flow, p, force: { _ in Vec3(1, 0, 0) }))
        let arrows = try draw(frame(.streamlines, p, force: { _ in Vec3(1, 0, 0) }))
        #expect(f.rgba(8, 8).w > 100 && arrows.rgba(8, 8).w == 0)
        #expect(f.rgba(30, 22).w > 0 && arrows.rgba(30, 22).w > 0)
    }

    @Test("a circular wave is one closed curve, drawn on its ripples")
    func ring() throws {
        var wave = buildWaves(palette: [RGB(255, 255, 255)])[4] // the front wave, eleven ripples round
        wave.baseFrac = 0.7
        wave.amp = 14
        var f = RenderFrame(particles: [], bodies: [], accent: RGB(0, 200, 0), mode: .none_, projection: FlatProjection(),
                            volume: FieldVolume(width: Float(W), height: Float(H), depth: 0), waves: [wave])
        f.waveStyle = .circular
        let img = try draw(f)
        // the brightest pixel at each point of the true curve, the seam at θ = 0 included
        let line = (0..<720).map { k -> Float in
            let theta = Float(k) / 720 * 2 * .pi
            let r = waveRAt(wave, theta: theta, time: 0, maxRadius: Float(H) * 0.48)
            let x = Int(Float(W) / 2 + cos(theta) * r), y = Int(Float(H) / 2 + sin(theta) * r)
            return [(0, 0), (1, 0), (0, 1), (-1, 0), (0, -1)].map { img.rgba(x + $0.0, y + $0.1).w }.max()!
        }
        let typical = line.sorted()[360]
        #expect(line.min()! > typical * 0.5, "dimmest \(line.min()!) at step \(line.firstIndex(of: line.min()!)!) of 720, typical \(typical)")
        #expect(typical > 0.3 * 255, "the crisp stroke's own alpha is 0.52")
    }

    @Test("a frame's ramp and vignette centre reach the dots")
    func ramp() throws {
        var f = frame(.dots, [Particle(position: Vec3(120, 64, 0), size: 4)])
        f.style.cool = RGB(255, 0, 0)
        f.style.warm = RGB(0, 0, 255)
        let cool = try draw(f).rgba(120, 64)
        f.style.heatCenter = SIMD2(0, 0)
        let away = try draw(f).rgba(120, 64)
        #expect(cool.x > 150 && cool.z < 5 && away.z > 5)
    }

    @Test("grid intensity sets how strongly the lattice reads")
    func grid() throws {
        func sum(_ intensity: Float) throws -> Float {
            var f = frame(.none_, [], overlays: [.grid], force: { _ in Vec3(1, 0, 0) })
            f.style.gridIntensity = intensity
            let img = try draw(f)
            return (0..<W).reduce(0) { $0 + img.rgba($1, 100).w }
        }
        #expect(try sum(0) == 0)
        #expect(try sum(0.5) > sum(0.16) * 2)
    }

    #if canImport(Metal)
    @Test("the hybrid gives CoreGraphics the waves when it must erase them or bend them into circles")
    func hybrid() throws {
        guard let hybrid = HybridFieldRenderer(scale: 1) else { return }
        for (mode, waves, cg) in [(RenderMode.dots, WaveStyle.linear, false), (.knockout, .linear, true), (.dots, .circular, true)] {
            var f = frame(mode, [])
            f.waveStyle = waves
            hybrid.render(frame: f)
            #expect(hybrid.cg.surface.skipAmbient == !cg && hybrid.metal.skipAmbient == cg)
            #expect(hybrid.cg.surface.skipMatter == (mode == .dots))
        }
    }
    #endif
}
#endif
