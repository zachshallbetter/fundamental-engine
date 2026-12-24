import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore
#if canImport(AppKit) && os(macOS)
import AppKit
#endif

@Suite("Element motion, body authority, triggers and sections")
struct MotionTests {
    private static func box(_ x: Float, _ y: Float, half: Float = 20) -> Box {
        Box(center: Vec3(x, y, 0), halfExtents: Vec3(half, half, 0))
    }

    private final class Rig {
        let host = HeadlessFieldHost()
        let field: FieldField
        private var frame = 0
        init(_ configure: (inout FieldOptions) -> Void = { _ in }) {
            host.width = 600
            host.height = 400
            var o = FieldOptions(density: 1, rng: seededRng(4))
            configure(&o)
            field = FieldField(host: host, options: o)
        }
        func step(_ n: Int = 1) {
            for _ in 0..<n { host.fire(at: Double(frame) / 60); frame += 1 }
        }
        func body(_ tokens: [String], at x: Float, _ y: Float = 200, _ configure: (inout BodySpec) -> Void = { _ in }) -> BodyHandle {
            var s = BodySpec(tokens: tokens, strength: 2, range: 500, rect: { MotionTests.box(x, y) })
            configure(&s)
            return field.addBody(s)
        }
        deinit { field.destroy() }
    }

    // MARK: authority

    @Test("a dynamic body moves toward an attractor; an anchored one stays at its rect")
    func dynamic() {
        let rig = Rig()
        let a = rig.body(["attract"], at: 400)
        let d = rig.body(["attract"], at: 120) { $0.strength = 0.5; $0.range = 120; $0.authority = .dynamic }
        rig.step(60)
        #expect(d.center!.x > 121)
        #expect(a.center!.x == 400)
        #expect(Set(rig.field.query().bodies.map(\.authority)) == ["anchored", "dynamic"])
        #expect(rig.field.snapshot().bodies.contains { $0.authority == "dynamic" })
    }

    @Test("with reaction on, a one-way emitter recoils against its own stream")
    func reaction() {
        func dx(_ on: Bool) -> Float {
            let rig = Rig { $0.density = 3; $0.firstClassMass = true; $0.reaction = on }
            let jet = rig.body(["stream"], at: 300) { $0.angle = 0; $0.authority = .dynamic }
            rig.step(60)
            return jet.center!.x - 300
        }
        #expect(dx(true) < -1)
        #expect(abs(dx(false)) < 0.5)
    }

    // MARK: move

    @Test("a moving view leans toward a well on a leash, and springs home when the well goes")
    func drift() {
        let rig = Rig()
        var seen = ElementMotion()
        let m = rig.body([], at: 200) { $0.move = .drift; $0.onMove = { seen = $0 } }
        let still = rig.body([], at: 200)
        let well = rig.body(["attract"], at: 330)
        rig.step(90)
        #expect(seen.x > 1 && hypot(seen.x, seen.y) <= ELEMENT_MAX_OFFSET + 0.01)
        #expect(abs(m.center!.x - (200 + seen.x)) < 0.01)
        #expect(still.center!.x == 200)
        well.remove()
        rig.step(400)
        #expect(abs(seen.x) < 0.5)
    }

    @Test("layout motion spreads a cluster that drift alone leaves together")
    func layout() {
        func gap(_ move: BodyMove) -> Float {
            let rig = Rig { $0.density = 0 }
            let a = rig.body([], at: 290) { $0.move = move }, b = rig.body([], at: 310) { $0.move = move }
            rig.step(120)
            return b.center!.x - a.center!.x
        }
        #expect(gap(.drift) == 20)
        #expect(gap(.layout) > 40)
    }

    @Test("a throw arcs out and comes back; a body that does not move ignores it")
    func fling() {
        let rig = Rig()
        let m = rig.body([], at: 300) { $0.move = .drift }, still = rig.body([], at: 100)
        rig.field.fling(m, velocity: Vec3(600, 0, 0))
        rig.field.fling(still, velocity: Vec3(600, 0, 0))
        rig.step(5)
        #expect(m.center!.x > 320 && still.center!.x == 100)
        rig.step(400)
        #expect(abs(m.center!.x - 300) < 1)
        #expect(flingVelocity(.nan, 1) == (0, 0))
        #expect(abs(flingVelocity(1e6, 0).x - FLING_MAX_SPEED / 60) < 0.01)
    }

    @Test("motion is held under reduced motion")
    func reduced() {
        let rig = Rig()
        rig.host.prefersReducedMotion = true
        let m = rig.body([], at: 200) { $0.move = .drift }
        let d = rig.body(["attract"], at: 100) { $0.authority = .dynamic }
        _ = rig.body(["attract"], at: 330)
        rig.step(60)
        #expect(m.center!.x == 200 && d.center!.x == 100)
    }

    // MARK: dock and warp

    @Test("a dockable view collapses into the sink and returns when the sink leaves")
    func dock() {
        let rig = Rig { $0.density = 0 }
        var seen = ElementMotion(), log: [String] = []
        for e in [FieldEvent.docked, .undocked] { _ = rig.field.on(e) { log.append("\($0.event)") } }
        let m = rig.body([], at: 300) { $0.move = .drift; $0.dock = true; $0.onMove = { seen = $0 } }
        let free = rig.body([], at: 300) { $0.move = .drift }
        let sink = rig.body(["sink"], at: 340) { $0.absorbR = 60 }
        rig.step(80)
        #expect(seen.isGone && seen.opacity == 0)
        #expect(abs(seen.x - 40) < 0.01) // it went to the sink's core, and stayed
        #expect(!(free.bodyRef() as! Body).motion.isGone)
        #expect(log == ["docked"])
        rig.field.fling(m, velocity: Vec3(9000, 0, 0))
        sink.remove()
        rig.step(1)
        #expect(seen.scale == 1 && seen.opacity == 1)
        #expect(log == ["docked", "undocked"])
    }

    @Test("a sink that fills and goes supernova gives the view back")
    func supernovaUndocks() {
        let rig = Rig { $0.density = 4 }
        var log: [FieldEvent] = []
        for e in [FieldEvent.docked, .undocked] { _ = rig.field.on(e) { log.append($0.event) } }
        _ = rig.body([], at: 300) { $0.move = .drift; $0.dock = true }
        _ = rig.body(["attract", "sink"], at: 310) { $0.absorbR = 60; $0.capacity = 5 }
        rig.step(300)
        #expect(log.first == .docked && log.contains(.undocked))
    }

    @Test("a view entering a throat jumps to the other end and walks home without a snap")
    func warp() {
        let rig = Rig { $0.density = 0 }
        var trail: [Float] = [], hops = 0
        _ = rig.field.on(.relocated) { _ in hops += 1 }
        _ = rig.body([], at: 100) { $0.move = .drift; $0.warp = true; $0.onMove = { trail.append($0.x) } }
        _ = rig.body(["warp"], at: 105) { $0.pair = "far"; $0.absorbR = 40 }
        _ = rig.body(["warp"], at: 400) { $0.identity = FieldBodyIdentity(id: "far") }
        rig.step(30)
        #expect(hops == 1)
        #expect(trail[0] == 300)
        #expect(trail[1] > 250) // past the 80 pt leash, and not pulled back to it
        #expect(trail.last! < 300)
    }

    @Test("removing a moving body, or the field, puts the view back")
    func settle() {
        var seen = ElementMotion()
        let rig = Rig()
        let m = rig.body([], at: 200) { $0.move = .drift; $0.onMove = { seen = $0 } }
        _ = rig.body(["attract"], at: 330)
        rig.step(30)
        #expect(seen != ElementMotion())
        m.remove()
        #expect(seen == ElementMotion())
        _ = rig.body([], at: 200) { $0.move = .drift; $0.onMove = { seen = $0 } }
        rig.step(30)
        #expect(seen != ElementMotion())
        rig.field.destroy()
        #expect(seen == ElementMotion())
    }

    // MARK: triggers and sections

    @Test("a trigger runs once on each edge of its state")
    func triggers() {
        let rig = Rig()
        var log: [Bool] = []
        let b = rig.body(["attract"], at: 300) { $0.on = [BodyTrigger(.engaged) { log.append($0) }] }
        rig.step(3)
        #expect(log.isEmpty)
        b.set(engaged: true); rig.step(3)
        b.set(engaged: false); rig.step(3)
        #expect(log == [true, false])

        let body = Body(tokens: [])
        for (condition, setUp) in [(TriggerCondition.dense, { body.d = 0.61 }), (.sparse, { body.d = 0.19 }),
                                   (.captured, { body.accreted = 1 })] {
            body.d = 0.4; body.accreted = 0
            var fired = false
            body.on = [BodyTrigger(condition) { fired = $0 }]
            body.runTriggers()
            #expect(!fired)
            setUp()
            body.runTriggers()
            #expect(fired)
        }
    }

    @Test("the section at mid-viewport sets the formation, and idling returns to ambient")
    func sections() {
        let rig = Rig()
        for (name, slot) in [("wells", Float(200)), ("lanes", 600)] {
            _ = rig.field.addBody(BodySpec(tokens: [], rect: { [host = rig.host] in
                Self.box(300, slot - host.scrollY, half: 200)
            }).with { $0.formation = name })
        }
        func formation() -> [String] { rig.field.query().bodies[0].activeFormations }
        rig.step(1)
        #expect(formation() == ["wells"])
        rig.host.scrollY = 400; rig.step(1)
        #expect(formation() == ["lanes"])
        rig.step(350)
        #expect(formation() == ["lanes"])
        rig.step(20)
        #expect(formation() == ["ambient"])

        let plain = Rig() // no sections: the app's own choice stands
        plain.field.setFormation("wells")
        _ = plain.body([], at: 100)
        plain.step(400)
        #expect(plain.field.query().bodies[0].activeFormations == ["wells"])
    }

    // MARK: members and options

    @Test("version, guarantees and live channels are readable")
    func members() {
        let rig = Rig()
        #expect(rig.field.version == FIELD_VERSION)
        #expect(rig.field.guarantees.controlledInputs == ["injected-rng", "clock"])
        let b = rig.body(["attract"], at: 300)
        rig.step(30)
        #expect((b.channels.density ?? 0) > 0)
    }

    @Test("the injected clock times pointer samples")
    func clock() {
        func nudged(_ interval: Double) -> Float {
            var now = 0.0
            let rig = Rig { $0.now = { now } }
            for i in 0..<20 {
                rig.field.pointer(Vec3(100 + Float(i) * 10, 200, 0), PointerOptions(bodyStrength: 0))
                now += interval
                rig.step()
            }
            var out = [Float](repeating: 0, count: rig.field.particleCount() * 5)
            _ = rig.field.readParticles(into: &out)
            return stride(from: 0, to: out.count, by: 5).reduce(0) { $0 + out[$1] }
        }
        #expect(nudged(1.0 / 60) > nudged(10)) // the same path, reported as slow, leaves less wake
    }

    @Test("a theme sets the ramp and waves, a lane overrides it, and no theme changes nothing")
    func themes() {
        var o = FieldOptions()
        let accent = RGB(1, 2, 3)
        #expect(o.coolColor == COOL && o.warmColor == WARM && o.waveColors(accent: accent) == [accent, COOL, WARM])
        o.theme = "cool"
        #expect(o.warmColor == RGB(74, 132, 255) && o.waveColors(accent: accent)[0] == hexToRgb("#5c8aff"))
        o.gradientWarm = "#010203"
        o.waveBaseline = ["#ffffff"]
        #expect(o.warmColor == RGB(1, 2, 3) && o.waveColors(accent: accent) == [RGB(255, 255, 255)])
        o.theme = "nope"
        #expect(o.coolColor == COOL)
    }

    // MARK: the AppKit host

    #if canImport(AppKit) && os(macOS)
    private final class Flipped: NSView { override var isFlipped: Bool { true } }

    @Test("AppKit draws the motion with a transform, reports where the view is, and puts it back",
          arguments: [true, false])
    @MainActor
    func appKit(flipped: Bool) throws {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 400),
                              styleMask: .borderless, backing: .buffered, defer: true)
        let root = flipped ? Flipped(frame: NSRect(x: 0, y: 0, width: 400, height: 400))
            : NSView(frame: NSRect(x: 0, y: 0, width: 400, height: 400))
        root.wantsLayer = true
        window.contentView!.addSubview(root)
        let view = NSView(frame: NSRect(x: 100, y: 100, width: 40, height: 20))
        view.alphaValue = 0.8
        root.addSubview(view)
        window.contentView!.layoutSubtreeIfNeeded()
        let host = AppKitFieldHost(rootView: root)
        let frame = view.frame
        func drawn() throws -> CGPoint {
            let layer = try #require(view.layer), top = try #require(root.layer)
            return layer.convert(CGPoint(x: layer.bounds.midX, y: layer.bounds.midY), to: top)
        }
        host.move(view, ElementMotion())
        let rest = try drawn()
        host.move(view, ElementMotion(x: 30, y: 10, scale: 0.5, opacity: 0.5))
        let moved = try drawn()
        #expect(abs(moved.x - rest.x - 30) < 0.01 && abs(moved.y - rest.y - 10) < 0.01)
        #expect(view.frame == frame && abs(view.alphaValue - 0.4) < 0.001)
        #expect(host.worldBox(of: view)?.center == Vec3(150, 120, 0))
        host.move(view, ElementMotion(scale: 0, opacity: 0))
        #expect(view.isHidden)
        host.release()
        #expect(!view.isHidden && abs(view.alphaValue - 0.8) < 0.001 && view.layer!.affineTransform() == .identity)
    }
    #endif
}

private extension BodySpec {
    func with(_ configure: (inout BodySpec) -> Void) -> BodySpec {
        var s = self
        configure(&s)
        return s
    }
}
