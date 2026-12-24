#if canImport(QuartzCore)
import Foundation
import QuartzCore
import simd
import FundamentalCore

// MARK: - FieldSurfaceLayer

/// The render surface — a CALayer the engine draws each frame, the analogue of the
/// managed full-viewport `<canvas>`. Decorative: never animates implicitly.
public final class FieldSurfaceLayer: CALayer {
    var frameData: RenderFrame?

    /// EMA of the arrow-field normalization peak (overlay streamlines/force-vectors), so the
    /// arrow scale tracks real change while a quiet frame never flashes the whole lattice.
    private var arrowMaxSmoothed: Float = 0
    /// The traced LIC hairs, the viewport they were traced for, and how many frames they have been drawn.
    private var licHairs: [(points: [SIMD2<Float>], brightness: Float)]?
    private var licSize = SIMD2<Float>.zero
    private var licAge = 0

    /// Hybrid composition flags (HybridFieldRenderer): when the Metal layer beneath
    /// covers a pass, the CG layer skips it so nothing draws twice.
    /// `skipAmbient` — waves, the bound shimmer, and sparks.
    public var skipAmbient = false
    /// `skipMatter` — the particle layer (dots/trails/links).
    public var skipMatter = false

    public override init() {
        super.init()
        isOpaque = false
        drawsAsynchronously = true // CA executes the CG command stream off the main thread
        actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
    }

    public override init(layer: Any) {
        super.init(layer: layer)
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
    }

    public override func draw(in ctx: CGContext) {
        guard let frame = frameData else { return }
        // Knockout erases the layer beneath it, so it is composited alone before it meets the backdrop.
        let knockout = frame.mode == .knockout && !skipMatter
        if knockout { ctx.beginTransparencyLayer(auxiliaryInfo: nil) }
        // underlay stack: heatmap glow → waves + bound shimmer → matter → sparks
        if let hm = frame.heatmap { drawHeatmap(hm, frame, in: ctx) }
        if !skipAmbient, !frame.waves.isEmpty { drawWaves(frame, in: ctx) }
        if !skipMatter { // the hybrid sets this exactly when Metal owns dots/trails/links
            switch frame.mode {
            case .dots:        drawDots(frame, in: ctx)
            case .trails:      drawTrails(frame, in: ctx)
            case .links:       drawLinks(frame, in: ctx); drawDots(frame, in: ctx)
            case .metaballs:   drawMetaballs(frame, in: ctx)
            case .voronoi:     drawVoronoi(frame, in: ctx); drawDots(frame, in: ctx)
            case .streamlines: drawStreamlineArrows(frame, in: ctx, raw: false)
            case .flow:        drawDots(frame, in: ctx); drawStreamlineArrows(frame, in: ctx, raw: false)
            case .lic:         drawLIC(frame, in: ctx)
            case .depth:       drawDepth(frame, in: ctx)
            case .blackbody:   drawBlackbody(frame, in: ctx)
            case .redshift:    drawRedshift(frame, in: ctx)
            case .knockout:    break // drawn below, over the sparks and threads
            case .none_:       break
            }
        }
        if !skipAmbient, !frame.sparks.isEmpty { drawSparks(frame, in: ctx) }
        if !frame.threads.isEmpty { drawThreads(frame, in: ctx) }
        if knockout {
            drawKnockout(frame, in: ctx) // last, so it punches through the sparks and threads too
            ctx.endTransparencyLayer()
        }
        // overlay readings, additive, in declared order
        for overlay in frame.overlays { drawOverlay(overlay, frame, in: ctx) }
    }

    /// Glowing connectors (§10): each resolved thread is a soft line with three pulses
    /// travelling along it (phase from sim time), tinted by the link color or the accent.
    private func drawThreads(_ frame: RenderFrame, in ctx: CGContext) {
        ctx.setLineCap(.round)
        for seg in frame.threads {
            let (ax, ay) = frame.projection.project(seg.a)
            let (bx, by) = frame.projection.project(seg.b)
            let rgb = seg.color.map(hexToRgb) ?? frame.accent
            // the connector itself — a faint glowing line.
            stroke(ctx, rgb, 0.28, width: 1.5)
            ctx.move(to: CGPoint(x: CGFloat(ax), y: CGFloat(ay)))
            ctx.addLine(to: CGPoint(x: CGFloat(bx), y: CGFloat(by)))
            ctx.strokePath()
            // three pulses riding A→B, evenly spaced, looping on sim time.
            for k in 0..<3 {
                let t = ((frame.time * 0.6 + Float(k) / 3).truncatingRemainder(dividingBy: 1))
                let px = ax + (bx - ax) * t
                let py = ay + (by - ay) * t
                let r: CGFloat = 2.2
                fill(ctx, rgb, 0.7 * (1 - t))
                ctx.fillEllipse(in: CGRect(x: CGFloat(px) - r, y: CGFloat(py) - r, width: r * 2, height: r * 2))
            }
        }
    }

    // MARK: shared
    // setFillColor(red:green:blue:alpha:) writes components straight into graphics state —
    // no CGColor object per call. At ~500 fills/frame the CGColor allocation churn of the
    // old path was a measurable slice of draw time.

    private func fill(_ ctx: CGContext, _ rgb: RGB, _ alpha: Float) {
        ctx.setFillColor(red: CGFloat(rgb.x / 255), green: CGFloat(rgb.y / 255),
                         blue: CGFloat(rgb.z / 255), alpha: CGFloat(clamp(alpha, 0, 1)))
    }

    private func stroke(_ ctx: CGContext, _ rgb: RGB, _ alpha: Float, width: CGFloat = 1) {
        ctx.setStrokeColor(red: CGFloat(rgb.x / 255), green: CGFloat(rgb.y / 255),
                           blue: CGFloat(rgb.z / 255), alpha: CGFloat(clamp(alpha, 0, 1)))
        ctx.setLineWidth(width)
    }

    private func particleColor(_ p: Particle, _ frame: RenderFrame, rs: Float) -> RGB {
        particleTint(rs: rs, heat: p.heat, accent: frame.accent, stain: p.color.map(hexToRgb),
                     cool: frame.style.cool, warm: frame.style.warm)
    }

    /// The `rs` of a projected particle — normalized dist² from the swarm's thermal
    /// anchor (W/2, 0.4·H), shared with the sprite math (core `particleRS`).
    private func particleRS(_ x: Float, _ y: Float, _ frame: RenderFrame) -> Float {
        FundamentalCore.particleRS(x: x, y: y, width: frame.volume.width, height: frame.volume.height,
                                   center: frame.style.heatCenter)
    }

    // MARK: matter modes (§20.6)

    /// The soft-glow dots treatment (field.ts render(), #417): every FREE particle is a
    /// wide faint bloom under a crisp core (core `particleSprite`), composited
    /// ADDITIVELY (.plusLighter = canvas 'lighter') so overlapping glows sum instead of
    /// occlude; CAPTURED matter (p.cap, §6.9) draws as the dim orbital cloud — small
    /// fixed accent dots, visibly held by the sink, distinct from the free swarm.
    ///
    /// Each sprite is its own fill. One path per colour looks cheaper and is far dearer: CG resolves the
    /// intersections of every overlapping disc in it, and a cluster at a well overlaps heavily.
    private func drawDots(_ frame: RenderFrame, in ctx: CGContext) {
        ctx.setBlendMode(.plusLighter) // the JS matter pass runs under 'lighter'
        defer { ctx.setBlendMode(.normal) }
        // .dot keeps the fast ellipse; a custom shape stamps its unit polygon scaled by the radius.
        let shape = frame.particleShape.vertices
        let glow = frame.particleGlow   // scales how much heat inflates + brightens each particle
        func push(_ x: Float, _ y: Float, _ radius: Float, _ rgb: RGB, _ alpha: Float, dot: Bool = false) {
            guard !dot, let verts = shape, verts.count >= 3 else { return disc(ctx, x, y, radius, rgb, alpha) }
            fill(ctx, rgb, alpha)
            ctx.addLines(between: verts.map { CGPoint(x: CGFloat(x + $0.x * radius), y: CGFloat(y + $0.y * radius)) })
            ctx.closePath()
            ctx.fillPath()
        }
        for p in frame.particles {
            let (x, y) = frame.projection.project(p.position)
            if p.cap != nil {
                // captured matter is held in orbit by the sink — the dim orbital cloud,
                // always a plain dot (the cloud reads as accretion, not as shaped matter).
                push(x, y, CapturedCloud.radius, frame.accent, CapturedCloud.alpha, dot: true)
                continue
            }
            let rs = particleRS(x, y, frame)
            let sprite = particleSprite(size: p.size, heat: p.heat, rs: rs,
                                        depthHint: frame.projection.depthHint(p.position), glow: glow)
            let rgb = particleColor(p, frame, rs: rs)
            push(x, y, sprite.bloomSize, rgb, sprite.bloomAlpha) // the wide, faint aura
            push(x, y, sprite.size, rgb, sprite.alpha)           // the crisp bright core
        }
    }

    /// Light-painting: each particle drawn as a velocity-stretched streak. Captured
    /// matter never streaks — it is held, so it draws as the same dim orbital cloud the
    /// dots treatment uses (JS trails reuses the dot pass; the streak is this backend's
    /// stand-in for the canvas faded-clear accumulation CG layers don't have).
    private func drawTrails(_ frame: RenderFrame, in ctx: CGContext) {
        ctx.setLineCap(.round)
        for p in frame.particles {
            let (x, y) = frame.projection.project(p.position)
            if p.cap != nil {
                let r = CGFloat(CapturedCloud.radius)
                fill(ctx, frame.accent, CapturedCloud.alpha)
                ctx.fillEllipse(in: CGRect(x: CGFloat(x) - r, y: CGFloat(y) - r, width: r * 2, height: r * 2))
                continue
            }
            let tail = p.position - p.velocity * 6
            let (tx, ty) = frame.projection.project(tail)
            stroke(ctx, particleColor(p, frame, rs: particleRS(x, y, frame)), 0.4 + p.heat * 0.5, width: CGFloat(p.size))
            ctx.move(to: CGPoint(x: CGFloat(tx), y: CGFloat(ty)))
            ctx.addLine(to: CGPoint(x: CGFloat(x), y: CGFloat(y)))
            ctx.strokePath()
        }
    }

    /// Constellation: short lines between close pairs, alpha by separation (linkAlpha).
    /// Bucketed by a cell grid of the link radius — O(n·k) instead of the all-pairs O(n²)
    /// that dominated this mode's frame time at high densities.
    private func drawLinks(_ frame: RenderFrame, in ctx: CGContext) {
        let r: Float = 90 // match the JS connection radius (field.ts links R)
        let ps = frame.particles
        @inline(__always) func key(_ cx: Int32, _ cy: Int32) -> Int64 {
            (Int64(cx) << 32) | (Int64(cy) & 0xFFFF_FFFF)
        }
        var buckets: [Int64: [Int]] = [:]
        buckets.reserveCapacity(ps.count)
        for (i, p) in ps.enumerated() where p.cap == nil { // captured matter is held, not free — never linked (JS parity)
            buckets[key(Int32(p.position.x / r), Int32(p.position.y / r)), default: []].append(i)
        }
        // Collect segments grouped by quantized alpha, then stroke each segment as its
        // OWN tiny path with the color set once per group. Two truths shape this:
        // per-pair state changes are expensive (the original 46ms), AND many crossing
        // segments union'd into one stroke path explode CG's AA intersection pass (the
        // batched version was worse). A 2-point path cannot self-intersect — per-segment
        // strokes inside per-alpha groups dodge both costs.
        var groups: [[(CGFloat, CGFloat, CGFloat, CGFloat)]] = Array(repeating: [], count: 12)
        for (i, p) in ps.enumerated() where p.cap == nil {
            let cx = Int32(p.position.x / r)
            let cy = Int32(p.position.y / r)
            for dx: Int32 in -1...1 {
                for dy: Int32 in -1...1 {
                    guard let bin = buckets[key(cx + dx, cy + dy)] else { continue }
                    for j in bin where j > i { // each undirected pair once
                        let a = linkAlpha(d: simd_distance(p.position, ps[j].position), r: r)
                        if a <= 0 { continue }
                        let (x1, y1) = frame.projection.project(p.position)
                        let (x2, y2) = frame.projection.project(ps[j].position)
                        let q = min(11, Int(a / 0.12 * 12))
                        groups[q].append((CGFloat(x1), CGFloat(y1), CGFloat(x2), CGFloat(y2)))
                    }
                }
            }
        }
        for (q, segs) in groups.enumerated() where !segs.isEmpty {
            stroke(ctx, frame.accent, (Float(q) + 0.5) / 12 * 0.12)
            for s in segs {
                ctx.move(to: CGPoint(x: s.0, y: s.1))
                ctx.addLine(to: CGPoint(x: s.2, y: s.3))
                ctx.strokePath()
            }
        }
    }

    /// A liquid iso-surface: splat density to a grid, trace one contour with marching squares.
    private func drawMetaballs(_ frame: RenderFrame, in ctx: CGContext) {
        let step: Float = 16 // JS STEP
        let cols = Int(frame.volume.width / step) + 2
        let rows = Int(frame.volume.height / step) + 2
        var grid = [Float](repeating: 0, count: cols * rows)
        for p in frame.particles where p.cap == nil { // captured matter is out of the blob skin (JS parity)
            splatDensity(grid: &grid, cols: cols, rows: rows, step: step,
                         px: p.position.x, py: p.position.y, radius: 34) // JS RAD (fixed, not size-scaled)
        }
        let level: Float = 0.9 // JS LEVEL
        stroke(ctx, frame.accent, 0.7, width: 1.5)
        for gy in 0..<(rows - 1) {
            for gx in 0..<(cols - 1) {
                let segs = marchingCell(
                    tl: grid[gy * cols + gx],       tr: grid[gy * cols + gx + 1],
                    br: grid[(gy + 1) * cols + gx + 1], bl: grid[(gy + 1) * cols + gx],
                    level: level
                )
                for s in segs {
                    ctx.move(to: CGPoint(x: CGFloat((Float(gx) + s.x1) * step), y: CGFloat((Float(gy) + s.y1) * step)))
                    ctx.addLine(to: CGPoint(x: CGFloat((Float(gx) + s.x2) * step), y: CGFloat((Float(gy) + s.y2) * step)))
                }
            }
        }
        ctx.strokePath()
    }

    /// Shattered glass: nearest-site cells, walls between owner changes.
    private func drawVoronoi(_ frame: RenderFrame, in ctx: CGContext) {
        let step: Float = 18 // JS STEP — match wall density
        let cols = Int(frame.volume.width / step) + 1
        let rows = Int(frame.volume.height / step) + 1
        let sites = frame.particles.map { SIMD2<Float>($0.position.x, $0.position.y) }
        var owners = [Int](repeating: -1, count: cols * rows)
        for gy in 0..<rows {
            for gx in 0..<cols {
                owners[gy * cols + gx] = nearestSite(Float(gx) * step, Float(gy) * step, sites: sites)
            }
        }
        stroke(ctx, frame.accent, 0.25)
        for w in voronoiWalls(owners: owners, cols: cols, rows: rows) {
            ctx.move(to: CGPoint(x: CGFloat(w.x1 * step), y: CGFloat(w.y1 * step)))
            ctx.addLine(to: CGPoint(x: CGFloat(w.x2 * step), y: CGFloat(w.y2 * step)))
        }
        ctx.strokePath()
    }

    private func disc(_ ctx: CGContext, _ x: Float, _ y: Float, _ radius: Float, _ rgb: RGB, _ alpha: Float) {
        fill(ctx, rgb, alpha)
        ctx.fillEllipse(in: CGRect(x: CGFloat(x - radius), y: CGFloat(y - radius),
                                   width: CGFloat(radius * 2), height: CGFloat(radius * 2)))
    }

    /// The factor deep matter shrinks and fades by. 1 in a flat field.
    private func recession(_ p: Particle, _ frame: RenderFrame) -> Float {
        depthAlpha(frame.projection.depthHint(p.position))
    }

    /// The field as an accent sheet, with a feathered hole wherever there is matter. For a field that
    /// shows only inside letters, mask the view with real type.
    private func drawKnockout(_ frame: RenderFrame, in ctx: CGContext) {
        fill(ctx, frame.accent, 0.22)
        ctx.fill(CGRect(x: 0, y: 0, width: CGFloat(frame.volume.width), height: CGFloat(frame.volume.height)))
        ctx.setBlendMode(.destinationOut)
        defer { ctx.setBlendMode(.normal) }
        for p in frame.particles where p.cap == nil {
            let (x, y) = frame.projection.project(p.position)
            let hole = knockoutHoleRadius(size: p.size, heat: p.heat, zk: recession(p, frame))
            disc(ctx, x, y, hole + 2.2, .zero, 0.38)
            disc(ctx, x, y, hole, .zero, 1)
        }
    }

    /// Dots coloured by spectral shift: their speed from the observer, and their depth in a body's well.
    private func drawRedshift(_ frame: RenderFrame, in ctx: CGContext) {
        ctx.setBlendMode(.plusLighter)
        defer { ctx.setBlendMode(.normal) }
        let observer = frame.style.redshiftObserver * SIMD2(frame.volume.width, frame.volume.height)
        for p in frame.particles where p.cap == nil {
            let at = SIMD2(p.position.x, p.position.y)
            var well: Float = 0
            for b in frame.bodies {
                let reach = b.range > 0 ? b.range : 200
                well = max(well, wellWeight(d2: simd_length_squared(at - SIMD2(b.center.x, b.center.y)), r2: reach * reach))
            }
            let radial = radialVelocity(position: at, velocity: SIMD2(p.velocity.x, p.velocity.y), observer: observer)
            let s = redshiftShift(doppler: dopplerShift(radial, c: frame.style.velocityCap), well: well)
            let zk = recession(p, frame), (x, y) = frame.projection.project(p.position)
            let mag: Float = abs(s)
            let size: Float = (p.size + mag * 1.6) * zk
            let alpha: Float = (0.4 + 0.45 * mag) * zk
            disc(ctx, x, y, size, redshiftRGB(s), alpha)
        }
    }

    /// Dots coloured and brightened by energy. A reading of the field's own units, not radiometry.
    private func drawBlackbody(_ frame: RenderFrame, in ctx: CGContext) {
        ctx.setBlendMode(.plusLighter)
        defer { ctx.setBlendMode(.normal) }
        for p in frame.particles where p.cap == nil {
            let t = blackbodyT(velocity: SIMD2(p.velocity.x, p.velocity.y), heat: p.heat, c: frame.style.velocityCap)
            let zk = recession(p, frame), (x, y) = frame.projection.project(p.position)
            let rgb = blackbodyRGB(t)
            let size: Float = (p.size + t * 2.2) * zk
            let alpha: Float = (0.16 + 0.84 * t) * zk
            disc(ctx, x, y, size + 1.4 + t * 2, rgb, 0.14 * alpha)
            disc(ctx, x, y, size, rgb, alpha)
        }
    }

    /// The z lane in perspective. Drawn far to near without adding light, so near matter covers far.
    /// This mode is its own projection, so the host's is not applied.
    private func drawDepth(_ frame: RenderFrame, in ctx: CGContext) {
        let cx: Float = frame.volume.width / 2, cy: Float = frame.volume.height / 2, depth = frame.volume.depth
        for p in frame.particles.filter({ $0.cap == nil }).sorted(by: { abs($0.position.z) > abs($1.position.z) }) {
            let z = p.position.z, zn = depth > 0 ? min(abs(z) / depth, 1) : 0
            let scale = depthScale(z: z, focal: frame.style.depthFocal)
            let x: Float = cx + (p.position.x - cx) * scale
            let y: Float = cy + (p.position.y - cy) * scale
            let rs = particleRS(x, y, frame), rgb = particleColor(p, frame, rs: rs)
            let shrink: Float = 1 - 0.4 * rs
            let size: Float = (p.size * shrink + p.heat * 2) * scale
            let opacity: Float = 0.82 - 0.22 * rs + p.heat * 0.45
            let alpha: Float = clamp(opacity * depthAlpha(zn), 0, 1)
            disc(ctx, x, y, size + 1.2 + depthBlurRadius(zn), rgb, 0.12 * alpha)
            disc(ctx, x, y, size, rgb, alpha)
        }
    }

    /// The force field as texture (core `licHair`). Tracing is the cost, and the field only changes when
    /// bodies are measured, so hairs are kept for six frames unless a flow focus is moving them.
    private func drawLIC(_ frame: RenderFrame, in ctx: CGContext) {
        let size = SIMD2(frame.volume.width, frame.volume.height)
        if licHairs == nil || licSize != size || frame.flow != nil || licAge >= 6 {
            licHairs = licSeeds(width: size.x, height: size.y).compactMap { seed in
                let pts = licHair(seed) { p in
                    let f = frame.forceSampler(p)
                    return frame.flow.map { f + flowBias(at: p, focus: $0, gain: 0.04) } ?? f
                }
                return pts.count > 1 ? (pts, seed.brightness) : nil
            }
            licSize = size
            licAge = 0
        }
        licAge += 1
        // A hair is stroked in runs of equal opacity. One path across hairs would be fewer calls and
        // slower: CG resolves the intersections of everything in a path, and hairs meet at each well.
        let levels: Float = 8
        for (pts, brightness) in licHairs ?? [] {
            func level(_ i: Int) -> Float { (licAlpha(brightness, step: i, of: pts.count) * levels).rounded() }
            var i = 1
            while i < pts.count {
                let q = level(i), from = i - 1
                while i < pts.count, level(i) == q { i += 1 }
                guard q > 0 else { continue }
                stroke(ctx, frame.accent, q / levels * 0.55, width: 1.15)
                ctx.addLines(between: pts[from..<i].map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) })
                ctx.strokePath()
            }
        }
    }

    // MARK: waves + bound shimmer (§2.3/§2.4)

    private func drawWaves(_ frame: RenderFrame, in ctx: CGContext) {
        let W = frame.volume.width
        let H = frame.volume.height
        if frame.waveStyle == .circular {
            let center = frame.waveCenter ?? Vec3(W / 2, H / 2, 0)
            let maxRadius = min(W, H) * 0.48
            let c = CGPoint(x: CGFloat(center.x), y: CGFloat(center.y))
            let rings = frame.waves.map { ring($0, center: center, time: frame.time, maxRadius: maxRadius) }
            drawRingGlow(frame, rings, center: center, maxRadius: maxRadius, in: ctx)
            ctx.setBlendMode(.plusLighter)
            defer { ctx.setBlendMode(.normal) }
            for (w, path) in zip(frame.waves, rings) {
                stroke(ctx, w.color, 0.05 + w.depth * 0.04, width: 5)
                ctx.addPath(path)
                ctx.strokePath()
                stroke(ctx, w.color, 0.3 + w.depth * 0.22, width: 1.2)
                ctx.addPath(path)
                ctx.strokePath()
            }

            // the bound shimmer riding the circular lines
            for (i, b) in frame.bound.enumerated() {
                guard frame.waves.indices.contains(b.wi) else { continue }
                let w = frame.waves[b.wi]
                let theta = b.progress * 2 * .pi
                let r = waveRAt(w, theta: theta, time: frame.time, maxRadius: maxRadius) + b.phase * 32
                let x = CGFloat(center.x + cos(theta) * r), y = CGFloat(center.y + sin(theta) * r)
                let twinkle: Float = b.glow ? 0.6 + 0.4 * sin(frame.time * 2.2 + Float(i)) : 0.85
                if b.glow {
                    let halo = CGFloat(b.size) + 2.5
                    fill(ctx, w.color, 0.16 * twinkle)
                    ctx.fillEllipse(in: CGRect(x: x - halo, y: y - halo, width: halo * 2, height: halo * 2))
                }
                let radius = CGFloat(b.size)
                fill(ctx, w.color, twinkle)
                ctx.fillEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
            }
        } else {
            for w in frame.waves {
                stroke(ctx, w.color, 0.05 + w.depth * 0.1)
                var first = true
                var x: Float = 0
                while x <= W {
                    let y = waveYat(w, x: x, time: frame.time, H: H)
                    if first {
                        ctx.move(to: CGPoint(x: CGFloat(x), y: CGFloat(y)))
                        first = false
                    } else {
                        ctx.addLine(to: CGPoint(x: CGFloat(x), y: CGFloat(y)))
                    }
                    x += 14
                }
                ctx.strokePath()
            }

            // the bound shimmer riding the linear lines
            for b in frame.bound {
                guard frame.waves.indices.contains(b.wi) else { continue }
                let w = frame.waves[b.wi]
                let x = b.progress * W
                let y = waveYat(w, x: x, time: frame.time, H: H) + b.phase * 32
                fill(ctx, w.color, b.glow ? 0.5 : 0.25)
                let r = CGFloat(b.size)
                ctx.fillEllipse(in: CGRect(x: CGFloat(x) - r, y: CGFloat(y) - r, width: r * 2, height: r * 2))
            }
        }
    }

    /// One circular wave as a closed curve. 360 points keep the front wave's eleven ripples smooth.
    private func ring(_ w: Wave, center: Vec3, time: Float, maxRadius: Float) -> CGPath {
        let path = CGMutablePath()
        path.addLines(between: (0..<360).map { i in
            let theta = Float(i) / 360 * 2 * .pi
            let r = waveRAt(w, theta: theta, time: time, maxRadius: maxRadius)
            return CGPoint(x: CGFloat(center.x + cos(theta) * r), y: CGFloat(center.y + sin(theta) * r))
        })
        path.closeSubpath()
        return path
    }

    /// Each ring's glow, fading past its line. Five clipped gradients at full resolution cost more than the
    /// rest of the frame, so they are drawn at half a pixel per point and scaled up once. The soft edge
    /// that leaves sits under the ring's own stroke.
    private func drawRingGlow(_ frame: RenderFrame, _ rings: [CGPath], center: Vec3, maxRadius: Float, in ctx: CGContext) {
        let bounds = CGRect(x: 0, y: 0, width: CGFloat(frame.volume.width), height: CGFloat(frame.volume.height))
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let w = Int((bounds.width / 2).rounded(.up)), h = Int((bounds.height / 2).rounded(.up))
        guard w > 0, h > 0,
              let small = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
        small.clear(CGRect(x: 0, y: 0, width: w, height: h))
        small.scaleBy(x: CGFloat(w) / bounds.width, y: CGFloat(h) / bounds.height)
        let c = CGPoint(x: CGFloat(center.x), y: CGFloat(center.y))
        for (wave, path) in zip(frame.waves, rings) {
            let line = wave.baseFrac * maxRadius + wave.offsetY
            let rgb = [CGFloat(wave.color.x / 255), CGFloat(wave.color.y / 255), CGFloat(wave.color.z / 255)]
            guard let glow = CGGradient(colorSpace: space,
                                        colorComponents: rgb + [CGFloat(0.08 + wave.depth * 0.04)] + rgb + [0],
                                        locations: [0, 1], count: 2) else { continue }
            small.saveGState()
            small.addPath(path)
            small.clip()
            small.drawRadialGradient(glow, startCenter: c, startRadius: CGFloat(max(0, line - wave.amp)),
                                     endCenter: c, endRadius: CGFloat(max(0, line + wave.amp + 80)),
                                     options: .drawsBeforeStartLocation)
            small.restoreGState()
        }
        if let image = small.makeImage() { ctx.draw(image, in: bounds) }
    }

    // MARK: sparks (§23)

    private func drawSparks(_ frame: RenderFrame, in ctx: CGContext) {
        for s in frame.sparks {
            let (x, y) = frame.projection.project(s.position)
            let r = CGFloat(0.8 + s.life * 1.6)
            fill(ctx, s.color, s.life * 0.9)
            ctx.fillEllipse(in: CGRect(x: CGFloat(x) - r, y: CGFloat(y) - r, width: r * 2, height: r * 2))
        }
    }

    // MARK: heatmap glow (H1)

    private func drawHeatmap(_ hm: Heatmap, _ frame: RenderFrame, in ctx: CGContext) {
        let opacity = frame.style.heatmapOpacity
        guard opacity > 0.01 else { return }
        let cell = hm.cell
        var y: Float = 0
        while y <= frame.volume.height {
            var x: Float = 0
            while x <= frame.volume.width {
                let v = hm.norm(at: Vec3(x, y, 0))
                if v > 0.04 {
                    fill(ctx, frame.accent, v * 0.16 * opacity)
                    ctx.fill(CGRect(x: CGFloat(x - cell / 2), y: CGFloat(y - cell / 2),
                                    width: CGFloat(cell), height: CGFloat(cell)))
                }
                x += cell
            }
            y += cell
        }
    }

    // MARK: overlay readings (Field Surfaces)

    private func drawOverlay(_ mode: FundamentalCore.OverlayMode, _ frame: RenderFrame, in ctx: CGContext) {
        switch mode {
        case .off:           break
        case .streamlines:   drawStreamlineArrows(frame, in: ctx, raw: false)
        case .forceVectors:  drawStreamlineArrows(frame, in: ctx, raw: true)
        case .fieldLines:    drawFieldLines(frame, in: ctx)
        case .grid:          drawDeformedGrid(frame, in: ctx)
        case .temperature:   drawContours(frame, in: ctx) { $0.heat }
        case .energy:        drawContours(frame, in: ctx) { 0.5 * $0.mass * simd_length_squared($0.velocity) }
        case .path:          drawPaths(frame, in: ctx)
        case .data:          drawDataReadouts(frame, in: ctx)
        }
    }

    /// Short arrows along the net felt force at a probe lattice, bent toward the flow focus.
    /// `raw` scales length+alpha by absolute magnitude (force-vectors); otherwise by the
    /// sqrt-compressed magnitude (streamlines), so weak vectors still read. Both normalize to an
    /// EMA-smoothed frame peak (rise 0.3 / decay 0.1) so a quiet frame never flashes the field —
    /// matching the JS source (field.ts), which Swift previously didn't (fixed lengths, no bend).
    private func drawStreamlineArrows(_ frame: RenderFrame, in ctx: CGContext, raw: Bool) {
        let GRID: Float = 44 // match the JS overlay arrow lattice
        let acc = frame.accent
        // pass 1: sample the felt field (+ flow bend) at the lattice and find the frame peak.
        var samples: [(x: Float, y: Float, ux: Float, uy: Float, mag: Float)] = []
        var frameMax: Float = 0
        var y = GRID / 2
        while y < frame.volume.height {
            var x = GRID / 2
            while x < frame.volume.width {
                var f = frame.forceSampler(Vec3(x, y, 0))
                if let flow = frame.flow { f += flowBias(at: Vec3(x, y, 0), focus: flow, gain: 0.04) }
                let mag = simd_length(f)
                if mag > 1e-6 {
                    samples.append((x, y, f.x / mag, f.y / mag, mag))
                    if mag > frameMax { frameMax = mag }
                }
                x += GRID
            }
            y += GRID
        }
        // EMA-smooth the normalization reference so transient frames don't rescale the whole field.
        if arrowMaxSmoothed == 0 { arrowMaxSmoothed = frameMax }
        else { arrowMaxSmoothed = frameMax > arrowMaxSmoothed
            ? arrowMaxSmoothed * 0.7 + frameMax * 0.3   // track rises promptly
            : arrowMaxSmoothed * 0.9 + frameMax * 0.1 } // decay slowly so quiet frames don't flash
        guard arrowMaxSmoothed > 0 else { return }
        // pass 2: draw each arrow, length + alpha scaled by the (compressed) relative magnitude.
        for s in samples {
            let rel = raw ? clamp(s.mag / arrowMaxSmoothed, 0, 1) : (s.mag / arrowMaxSmoothed).squareRoot()
            let len = GRID * 0.5 * (0.25 + 0.75 * rel)
            let tip = CGPoint(x: CGFloat(s.x + s.ux * len), y: CGFloat(s.y + s.uy * len))
            stroke(ctx, acc, clamp(0.12 + rel * 0.55, 0, 0.8))
            ctx.move(to: CGPoint(x: CGFloat(s.x), y: CGFloat(s.y)))
            ctx.addLine(to: tip)
            let side = simd_cross(Vec3(s.ux, s.uy, 0), Vec3(0, 0, 1))
            ctx.move(to: tip)
            ctx.addLine(to: CGPoint(x: tip.x - CGFloat((s.ux * 0.6 + side.x * 0.4) * 5),
                                    y: tip.y - CGFloat((s.uy * 0.6 + side.y * 0.4) * 5)))
            ctx.move(to: tip)
            ctx.addLine(to: CGPoint(x: tip.x - CGFloat((s.ux * 0.6 - side.x * 0.4) * 5),
                                    y: tip.y - CGFloat((s.uy * 0.6 - side.y * 0.4) * 5)))
            ctx.strokePath()
        }
    }

    /// Structure-field lines traced through the NET field, seeded by each body's actual
    /// field geometry — the site's algorithm (apps/site field-probe traceDipole), made
    /// multi-body:
    ///
    ///   · DIPOLE bodies (magnetism): seed along the perpendicular bisector of the
    ///     heading axis — the centre plus ring offsets either side. Each offset lies on
    ///     a distinct nested field line, so tracing both directions closes one clean
    ///     N→S loop per seed: the bar-magnet diagram.
    ///   · MONOPOLE bodies (charge, gravity): seed a tight ring around the core — the
    ///     radial-spokes diagram (out of +, into −; inward for gravity).
    ///   · other field()-bearing bodies: a ring fallback.
    ///
    /// Tracing samples the superposition (frame.fieldSampler), so lines between two
    /// magnets link them — the geometry between bodies emerges, never drawn by hand.
    ///
    /// One stroke PER polyline, never one giant path: CG's antialiaser computes segment
    /// intersections, and accumulated self-crossing loops drove `aa_intersection_event`
    /// superlinear (~3 s/frame). Per-line strokes keep the cost linear; the turn budget
    /// stops genuine orbits in combined fields without truncating a closed loop (which
    /// turns exactly one revolution).
    private func drawFieldLines(_ frame: RenderFrame, in ctx: CGContext) {
        var opts = FieldLineOpts()
        opts.bounds = (frame.volume.width, frame.volume.height)
        opts.step = 5
        opts.maxSteps = 500
        opts.maxTurns = 2.25

        // seeds from each body's actual field geometry (core fieldLineSeeds): dipole
        // bisector for magnetism, monopole ring for charge/gravity, NONE for bodies that
        // radiate nothing — so an attract-only card no longer starbursts a neighbour's well.
        let seeds = fieldLineSeeds(bodies: frame.bodies)

        stroke(ctx, frame.accent, 0.35)
        for line in traceFieldLines(frame.fieldSampler, seeds: seeds, opts: opts) {
            ctx.move(to: CGPoint(x: CGFloat(line[0].x), y: CGFloat(line[0].y)))
            for pt in line.dropFirst() {
                ctx.addLine(to: CGPoint(x: CGFloat(pt.x), y: CGFloat(pt.y)))
            }
            ctx.strokePath() // stroke THIS line; do not accumulate
        }
    }

    /// A reference lattice bent along the felt field (core `DeformedGrid`). Each run is coloured by how
    /// hard the field bends it: the accent where space is flat, through violet to pink at a well.
    private func drawDeformedGrid(_ frame: RenderFrame, in ctx: CGContext) {
        let grid = DeformedGrid(width: frame.volume.width, height: frame.volume.height,
                                warp: frame.style.gridWarp, force: frame.forceSampler)
        let ramp = [frame.accent, RGB(120, 110, 255), RGB(240, 70, 255), RGB(255, 50, 130)]
        for line in grid.lines() {
            let rel = Float(line.band) / Float(DeformedGrid.bands)
            stroke(ctx, sampleStops(ramp, frac: rel), frame.style.gridIntensity * (0.3 + 0.85 * rel),
                   width: rel > 0.55 ? 1.4 : 1)
            ctx.addLines(between: line.points.map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) })
            ctx.strokePath()
        }
    }

    /// Iso-contour lines of a per-particle scalar (temperature / energy readings).
    /// Splat-based: each particle deposits its weighted kernel into the node grid ONCE —
    /// O(particles × kernel nodes) instead of the O(nodes × particles) sweep that made
    /// these the most expensive readings by an order of magnitude.
    private func drawContours(_ frame: RenderFrame, in ctx: CGContext, weight: (Particle) -> Float) {
        let step: Float = 36
        let cols = Int(frame.volume.width / step) + 2
        let rows = Int(frame.volume.height / step) + 2
        var grid = [Float](repeating: 0, count: cols * rows)
        for q in frame.particles where q.cap == nil { // held matter doesn't read as free temperature/energy (JS parity)
            let w = weight(q)
            if w > 1e-5 {
                splatDensity(grid: &grid, cols: cols, rows: rows, step: step,
                             px: q.position.x, py: q.position.y, radius: 60, weight: w)
            }
        }
        var peak: Float = 1e-6
        for v in grid where v > peak { peak = v }
        stroke(ctx, frame.accent, 0.4)
        for level in [0.25, 0.5, 0.75] {
            let iso = Float(level) * peak
            for gy in 0..<(rows - 1) {
                for gx in 0..<(cols - 1) {
                    for s in marchingCell(
                        tl: grid[gy * cols + gx],       tr: grid[gy * cols + gx + 1],
                        br: grid[(gy + 1) * cols + gx + 1], bl: grid[(gy + 1) * cols + gx],
                        level: iso
                    ) {
                        ctx.move(to: CGPoint(x: CGFloat((Float(gx) + s.x1) * step), y: CGFloat((Float(gy) + s.y1) * step)))
                        ctx.addLine(to: CGPoint(x: CGFloat((Float(gx) + s.x2) * step), y: CGFloat((Float(gy) + s.y2) * step)))
                    }
                }
            }
        }
        ctx.strokePath()
    }

    /// Streamline curves integrated from seeded probes — vector flow traced over distance.
    private func drawPaths(_ frame: RenderFrame, in ctx: CGContext) {
        var opts = FieldLineOpts()
        opts.bounds = (frame.volume.width, frame.volume.height)
        opts.maxSteps = 120
        opts.maxTurns = 1.5  // orbital paths circle a well forever otherwise (same AA explosion)
        var seeds: [Vec3] = []
        let n = 6
        for i in 0..<n {
            for j in 0..<n {
                seeds.append(Vec3((Float(i) + 0.5) / Float(n) * frame.volume.width,
                                  (Float(j) + 0.5) / Float(n) * frame.volume.height, 0))
            }
        }
        stroke(ctx, frame.accent, 0.3)
        for line in traceFieldLines(frame.forceSampler, seeds: seeds, opts: opts) {
            ctx.move(to: CGPoint(x: CGFloat(line[0].x), y: CGFloat(line[0].y)))
            for pt in line.dropFirst() {
                ctx.addLine(to: CGPoint(x: CGFloat(pt.x), y: CGFloat(pt.y)))
            }
            ctx.strokePath() // per-line stroke — same AA-intersection fix as field-lines
        }
    }

    /// Per-body density readout: a ring whose fill arc reads the eased density d.
    private func drawDataReadouts(_ frame: RenderFrame, in ctx: CGContext) {
        for b in frame.bodies where b.isVisible && b.feedback {
            let c = CGPoint(x: CGFloat(b.center.x), y: CGFloat(b.center.y))
            let r: CGFloat = 14
            stroke(ctx, frame.accent, 0.3, width: 2)
            ctx.addEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
            ctx.strokePath()
            stroke(ctx, frame.accent, 0.9, width: 2)
            ctx.addArc(center: c, radius: r, startAngle: -.pi / 2,
                       endAngle: -.pi / 2 + CGFloat(b.d) * 2 * .pi, clockwise: false)
            ctx.strokePath()
        }
    }
}

// MARK: - CoreGraphicsFieldRenderer

/// The CALayer-backed render backend for iOS and macOS.
public final class CoreGraphicsFieldRenderer: FieldRenderer {
    public let surface: FieldSurfaceLayer

    public init(scale: CGFloat) {
        self.surface = FieldSurfaceLayer()
        surface.contentsScale = scale
    }

    /// The backing-store scale. Settable so a `dprCap` or quality-tier change reaches a live surface.
    public var scale: CGFloat {
        get { surface.contentsScale }
        set {
            guard surface.contentsScale != newValue else { return }
            surface.contentsScale = newValue
            surface.setNeedsDisplay()
        }
    }

    public func render(frame: RenderFrame) {
        surface.frameData = frame
        let size = CGSize(width: CGFloat(frame.volume.width), height: CGFloat(frame.volume.height))
        if surface.bounds.size != size {
            surface.frame = CGRect(origin: .zero, size: size)
        }
        surface.setNeedsDisplay()
    }
}
#endif
