import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore
#if canImport(AppKit) && os(macOS)
import AppKit
#endif

@Suite("Interaction, in the engine")
struct InteractionTests {
    private static func box(_ x: Float, _ y: Float, half: Float = 20) -> Box {
        Box(center: Vec3(x, y, 0), halfExtents: Vec3(half, half, 0))
    }

    private final class Rig {
        let host = HeadlessFieldHost()
        let field: FieldField
        private var frame = 0
        init(reduced: Bool = false, density: Float = 1) {
            host.width = 480
            host.height = 480
            host.prefersReducedMotion = reduced
            field = FieldField(host: host, options: FieldOptions(density: density, rng: seededRng(4)))
        }
        func step(_ n: Int = 1) {
            for _ in 0..<n { host.fire(at: Double(frame) / 60); frame += 1 }
        }
        func pool() -> [Float] {
            var out = [Float](repeating: 0, count: field.particleCount() * 5)
            _ = field.readParticles(into: &out)
            return out
        }
        deinit { field.destroy() }
    }

    // MARK: navigation

    private static let fence = NavObstacle(x: 228, y: 0, width: 24, height: 384)
    private static let goal = Vec3(460, 60, 0)

    private func inFence(_ p: Vec3) -> Bool { p.x >= 228 && p.x <= 252 && p.y >= 0 && p.y <= 384 }

    private func distance(_ a: Vec3, _ b: Vec3) -> Float { hypot(a.x - b.x, a.y - b.y) }

    private func run(navigate: Bool, grid: Bool = true) -> (end: Vec3, trail: [Vec3]) {
        let rig = Rig()
        if grid { rig.field.navigate(to: Self.goal, obstacles: [Self.fence]) }
        var trail: [Vec3] = []
        let a = rig.field.addAgent(AgentSpec(at: Vec3(60, 60, 0), maxSpeed: 4,
                                             navigate: navigate ? NAV_AGENT_GAIN : nil,
                                             report: { trail.append($0.position) }))
        rig.step(600)
        return (a.particle!.position, trail)
    }

    @Test("a navigating agent goes round the fence and arrives; the others do not")
    func agentRoutes() {
        let r = run(navigate: true)
        #expect(distance(r.end, Self.goal) < 60)
        #expect(r.trail.count == 600)
        #expect(!r.trail.contains(where: inFence))
        #expect(r.trail.contains { $0.y > 300 })
        #expect(distance(run(navigate: false).end, Self.goal) > 150)
        #expect(distance(run(navigate: true, grid: false).end, Self.goal) > 150)
    }

    @Test("an agent thrown at geometry stops at its face, and clearNavigation lets it through")
    func impassable() {
        for cleared in [false, true] {
            let rig = Rig()
            rig.field.navigate(to: Self.goal, obstacles: [Self.fence])
            if cleared { rig.field.clearNavigation() }
            var trail: [Vec3] = []
            let a = rig.field.addAgent(AgentSpec(at: Vec3(200, 100, 0), navigate: 0.0001, report: { trail.append($0.position) }))
            a.particle!.velocity.x = 40
            rig.step(60)
            #expect(trail.contains(where: inFence) == cleared)
        }
    }

    @Test("an agent bounces off the edge, is left out of readouts, survives a rebuild and can be retired")
    func agentLifecycle() {
        let rig = Rig()
        let swarm = rig.field.particleCount()
        let a = rig.field.addAgent(AgentSpec(at: Vec3(470, 240, 0)))
        a.particle!.velocity.x = 10
        rig.step(3)
        #expect(a.particle!.position.x <= 480 && a.particle!.velocity.x < 0)
        #expect(rig.field.particleCount() == swarm + 1)
        var buf = [Float](repeating: 0, count: (swarm + 5) * 5)
        #expect(rig.field.readParticles(into: &buf) == swarm)
        var ids = [Int](repeating: 0, count: swarm + 5)
        #expect(rig.field.readParticleIds(into: &ids) == swarm)
        rig.host.width = 300
        rig.host.fireResize()
        #expect(a.particle!.position.x <= 300)
        rig.step(60)
        #expect(rig.field.particleCount() == swarm + 1)
        a.remove()
        #expect(rig.field.particleCount() == swarm)
    }

    // MARK: pointer

    private func sweep(strength: Float) -> [Float] {
        let rig = Rig()
        for i in 0..<30 {
            rig.field.pointer(Vec3(60 + Float(i) * 12, 240, 0),
                              PointerOptions(strength: strength, bodyStrength: 0, at: Double(i) / 60))
            rig.step()
        }
        return rig.pool()
    }

    @Test("the pointer is a body while it is down, and its wake carries matter along")
    func pointer() {
        let rig = Rig()
        rig.field.pointer(Vec3(100, 100, 0), PointerOptions(tokens: ["attract"], at: 0))
        rig.step()
        let b = rig.field.query().bodies.first { $0.id == "pointer" }
        #expect(b?.tokens == ["attract"])
        rig.field.pointer(Vec3(200, 100, 0), PointerOptions(at: 0.1))
        rig.step()
        #expect(rig.field.query().bodies.map(\.id) == ["pointer"])
        #expect(rig.field.query().bodies[0].rect?.x == 199.5)
        rig.field.clearPointer()
        #expect(rig.field.query().bodies.isEmpty)

        func meanX(_ pool: [Float]) -> Float { stride(from: 0, to: pool.count, by: 5).reduce(0) { $0 + pool[$1] } }
        #expect(meanX(sweep(strength: 1)) > meanX(sweep(strength: 0)))
    }

    // MARK: pulse

    @Test("a pulse starts full, halves, settles on one 0, leaves matter alone and works while motion is held")
    func pulse() {
        for reduced in [false, true] {
            let rig = Rig(reduced: reduced), quiet = Rig(reduced: reduced)
            var seen: [Float?] = []
            var spec = BodySpec(tokens: ["attract"], rect: { Self.box(240, 240) })
            _ = quiet.field.addBody(spec)
            spec.onFeedback = { seen.append($0.pulse) }
            let h = rig.field.addBody(spec)
            rig.step(); quiet.step()
            rig.field.pulse(h)
            rig.step(150); quiet.step(150)
            #expect(seen[0] == nil && seen[1] == 1)
            #expect(abs(seen[10]! - 0.5) < 0.01) // 9 frames = one 0.15 s half-life
            let zero = seen.firstIndex { $0 == .some(0) }!
            #expect(seen[(zero + 1)...].allSatisfy { $0 == nil })
            #expect(rig.pool() == quiet.pool())
            h.remove()
            rig.field.pulse(h) // no longer in the field: nothing to flare
        }
    }

    // MARK: events

    @Test("enter and exit follow a body across a range, met fires once per contact")
    func proximity() {
        let rig = Rig()
        var x: Float = 400
        let ranged = rig.field.addBody(BodySpec(tokens: ["attract"], range: 100, rect: { Self.box(100, 100) }))
        let mover = rig.field.addBody(BodySpec(tokens: ["attract"], range: 1, rect: { Self.box(x, 100) }))
        let a = ranged.bodyRef(), b = mover.bodyRef()
        var log: [String] = []
        let subs = [FieldEvent.enter, .exit, .met].map { event in
            rig.field.on(event) { e in
                #expect(e.body === a && e.other === b)
                log.append("\(e.event)")
            }
        }
        rig.step(3)
        #expect(log.isEmpty)
        x = 150; rig.step(3)
        #expect(log == ["enter"])
        x = 130; rig.step(3)
        x = 400; rig.step(3)
        #expect(log == ["enter", "met", "exit"])
        subs.forEach { $0.cancel() }
        x = 130; rig.step(2)
        #expect(log.count == 3)
    }

    // MARK: focus

    @Test("focus waits for its body, shows as salience, and gathers matter harder than an unfocused twin")
    func focusWell() {
        let on = Rig(), off = Rig()
        var receipts: [FocusEvent] = []
        _ = on.field.on(.focus) { receipts.append($0.focus!) }
        on.field.focus("card", FocusInput(source: .operator, halfLife: 1000))
        on.field.focus("card", FocusInput(source: .agent, halfLife: 1000))
        on.field.focus("card", FocusInput(amount: 0.5, source: .agent, halfLife: 1000))
        #expect(receipts.isEmpty) // delivered at the end of the frame
        for rig in [on, off] {
            _ = rig.field.addBody(BodySpec(tokens: ["attract"], strength: 1, range: 400,
                                           identity: FieldBodyIdentity(id: "card", kind: "card"),
                                           rect: { Self.box(240, 240) }))
        }
        on.step(120); off.step(120)
        #expect(receipts.map(\.source) == [.operator, .agent] && receipts[1].amount == 0.5)
        #expect(on.field.query().bodies[0].metrics["salience"] == 1)
        #expect(on.field.snapshot().bodies[0].metrics["salience"] == 1)
        #expect(off.field.query().bodies[0].metrics["salience"] == nil)
        #expect(on.field.focusState().entries.first?.identity.kind == "card")
        func spread(_ pool: [Float]) -> Float {
            stride(from: 0, to: pool.count, by: 5).reduce(0) { $0 + hypot(pool[$1] - 240, pool[$1 + 1] - 240) }
        }
        #expect(spread(on.pool()) < spread(off.pool()))
    }

    @Test("an agent view reads focus only with read:focus, and a closed budget empties it")
    func focusCapability() {
        let rig = Rig()
        rig.field.focus("card")
        #expect(rig.field.forAgent(AgentViewOptions(capabilities: [.metrics])).focusState(FocusReadOptions()) == nil)
        let grant = AgentViewOptions(capabilities: [.focus])
        #expect(rig.field.forAgent(grant).focusState(FocusReadOptions())?.entries.count == 1)
        var policy = FieldPolicy()
        policy.budgets = FieldBudgets(agentRead: 0)
        rig.field.setPolicy(policy)
        #expect(rig.field.forAgent(grant).focusState(FocusReadOptions())?.entries.isEmpty == true)
    }

    // MARK: tab order

    #if canImport(AppKit) && os(macOS)
    private final class Stop: NSView, NSFieldBodyProvider {
        lazy var fieldBody: Body = {
            let b = Body(tokens: ["attract"], feedback: true)
            b.view = self
            return b
        }()
        override var acceptsFirstResponder: Bool { true }
    }

    @Test("the next body in the key loop carries next = 1, then one 0 when focus moves on")
    @MainActor
    func tabOrder() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 300),
                              styleMask: .borderless, backing: .buffered, defer: true)
        let root = window.contentView!
        let a = Stop(frame: NSRect(x: 0, y: 0, width: 50, height: 50))
        let b = Stop(frame: NSRect(x: 100, y: 0, width: 50, height: 50))
        let plain = Stop(frame: NSRect(x: 60, y: 0, width: 20, height: 20)) // a stop that is no candidate
        [a, plain, b].forEach(root.addSubview)
        a.nextKeyView = plain
        plain.nextKeyView = b
        b.nextKeyView = a
        let host = AppKitFieldHost(rootView: root)
        #expect(host.tabFocus(among: [a, b]) == nil)
        window.makeFirstResponder(a)
        #expect(host.tabFocus(among: [a, b])?.current === a)
        #expect(host.tabFocus(among: [a, b])?.next === b)
        window.makeFirstResponder(b)
        #expect(host.tabFocus(among: [a, b])?.next === a)
        #expect(host.tabFocus(among: [b])?.next == nil)
    }
    #endif

    @Test("the engine publishes next from the host's answer and leans matter toward it")
    func nextChannel() {
        func rigged(_ tab: Bool) -> (Rig, [String: [Float?]]) {
            let rig = Rig()
            var seen: [String: [Float?]] = [:]
            let views = ["a": NSObject(), "b": NSObject()]
            for (name, x) in [("a", Float(100)), ("b", Float(380))] {
                let body = Body(tokens: ["wall"], range: 1, feedback: true, box: Self.box(x, 240))
                body.view = views[name]
                body.feedbackCallback = { seen[name, default: []].append($0.next) }
                rig.host.bodies.append(body)
            }
            rig.field.scan()
            if tab { rig.host.tab = (views["a"]!, views["b"]!) }
            rig.step(60)
            rig.host.tab = nil
            rig.step(2)
            return (rig, seen)
        }
        let (on, seen) = rigged(true), (off, _) = rigged(false)
        #expect(seen["a"]!.allSatisfy { $0 == nil })
        #expect(seen["b"]!.prefix(60).allSatisfy { $0 == 1 } && seen["b"]!.suffix(2) == [0, nil])
        func sumX(_ p: [Float]) -> Float { stride(from: 0, to: p.count, by: 5).reduce(0) { $0 + p[$1] } }
        #expect(sumX(on.pool()) > sumX(off.pool()))
    }
}
