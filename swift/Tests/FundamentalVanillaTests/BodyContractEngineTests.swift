import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore
#if canImport(AppKit) && os(macOS)
import AppKit
#endif

@Suite("Body contract, in the engine")
struct BodyContractEngineTests {
    private static func box(_ x: Float, _ y: Float) -> Box {
        Box(center: Vec3(x, y, 0), halfExtents: Vec3(10, 10, 0))
    }

    /// One free particle, one body, one integrator step: the velocity the body gave it.
    private func push(_ configure: (inout BodySpec, Particle) -> Void, tokens: [String] = ["attract"],
                      also: [Body] = []) -> Vec3 {
        let store = FieldStore()
        let p = Particle(position: Vec3(150, 100, 0))
        var spec = BodySpec(tokens: tokens, strength: 2, range: 200, rect: { Self.box(100, 100) })
        configure(&spec, p)
        store.add(p)
        store.reindex()
        let body = spec.makeBody()
        body.isVisible = true
        let env = Env()
        env.volume = Vec3(400, 400, 0)
        env.dt = 1
        step(StepInput(store: store, bodies: [body] + also, env: env,
                       forces: Registry.standard().forces))
        return p.velocity
    }

    @Test("affects limits a body to its species, and untagged matter is species 0")
    func affects() {
        #expect(push { _, _ in }.x < 0)
        #expect(push { s, _ in s.affects = [1] }.x == 0)
        #expect(push { s, _ in s.affects = [0] }.x < 0)
        #expect(push { s, p in s.affects = [1]; p.species = 1 }.x < 0)
    }

    @Test("a tagged source stamps its species on what it emits")
    func speciesStamp() {
        let b = Body(tokens: ["spawn"], strength: 1)
        b.life = 60; b.species = 4
        let env = Env()
        var out: [Particle] = []
        env.spawn = { out.append($0) }
        SpawnForce().source(body: b, env: env)
        #expect(!out.isEmpty && out.allSatisfy { $0.species == 4 })
    }

    @Test("a charge-gated fieldflow moves only charged matter")
    func chargeGated() {
        let env = Env()
        env.fieldAt = { _ in Vec3(1, 0, 0) }
        env.dist = 10
        let b = Body(tokens: ["fieldflow"], strength: 1, range: 0)
        b.chargeGated = true
        let neutral = Particle(), charged = Particle()
        charged.charge = 1
        FieldFlowForce().apply(body: b, particle: neutral, env: env)
        FieldFlowForce().apply(body: b, particle: charged, env: env)
        #expect(neutral.velocity == .zero)
        #expect(charged.velocity.x > 0)
    }

    @Test("a pair resolves by identity, even when the partner arrives later or leaves")
    func pairing() {
        let host = HeadlessFieldHost()
        let field = FieldField(host: host)
        var a = BodySpec(tokens: ["warp"], identity: FieldBodyIdentity(id: "a"), rect: { Self.box(80, 200) })
        a.pair = "b"
        let mouth = field.addBody(a).bodyRef() as! Body
        host.fire(at: 0)
        #expect(!mouth.warpHas)
        let exit = field.addBody(BodySpec(tokens: ["warp"], identity: FieldBodyIdentity(id: "b"),
                                          rect: { Self.box(300, 500) }))
        host.fire(at: 1.0 / 60)
        #expect(mouth.warpHas && mouth.warpTarget == Vec3(300, 500, 0))
        exit.remove()
        host.fire(at: 2.0 / 60)
        #expect(!mouth.warpHas)
        field.destroy()
    }

    @Test("addBody applies the default source budget, and set(engaged:) is live")
    func budgetAndEngagement() {
        let field = FieldField(host: HeadlessFieldHost())
        let h = field.addBody(BodySpec(tokens: ["spawn"], rect: { Self.box(100, 100) }))
        let b = h.bodyRef() as! Body
        #expect(b.life == 300 && b.sourceCap == 120)
        h.set(engaged: true)
        #expect(b.isEngaged)
        field.destroy()
    }

    #if canImport(AppKit) && os(macOS)
    final class BodyView: NSView, NSFieldBodyProvider {
        lazy var fieldBody: Body = {
            let b = Body(tokens: ["attract"])
            b.view = self
            return b
        }()
    }

    @Test("a nested field owns the bodies under it, and gives them back when it is destroyed")
    @MainActor
    func nestedOwnership() {
        let frame = NSRect(x: 0, y: 0, width: 200, height: 200)
        let outer = NSView(frame: frame), inner = NSView(frame: frame)
        let outerBody = BodyView(frame: frame), innerBody = BodyView(frame: frame)
        outer.addSubview(outerBody)
        outer.addSubview(inner)
        inner.addSubview(innerBody)
        let outerHost = AppKitFieldHost(rootView: outer)
        #expect(outerHost.scanBodies().count == 2)
        let innerField = FieldField(host: AppKitFieldHost(rootView: inner))
        #expect(outerHost.scanBodies().map(ObjectIdentifier.init) == [ObjectIdentifier(outerBody.fieldBody)])
        #expect(AppKitFieldHost(rootView: inner).scanBodies().count == 1)
        innerField.destroy()
        #expect(outerHost.scanBodies().count == 2)
    }
    #endif
}
