import Testing
@testable import FundamentalCore

@Suite("Body contract")
struct BodyContractTests {
    static let origin: () -> Box = { Box(center: .zero, halfExtents: .zero) }

    @Test("source mass follows strength until it is set")
    func massFollowsStrength() {
        let b = Body(tokens: ["gravity"], strength: 3)
        #expect(b.M == 3)
        b.strength = 5
        #expect(b.M == 5)
        b.M = 40
        b.strength = 1
        #expect(b.M == 40)
        #expect(Body(tokens: ["gravity"], strength: 3, M: 7).M == 7)
    }

    @Test("an unbudgeted source gets the default budget; a declared one is left alone")
    func sourceBudget() {
        let bare = Body(tokens: ["spawn"])
        #expect(guardSourceBudget(bare))
        #expect(bare.life == 300 && bare.sourceCap == 120)

        let lived = Body(tokens: ["spawn"]); lived.life = 90
        #expect(!guardSourceBudget(lived))
        #expect(lived.life == 90 && lived.sourceCap == nil)

        let declared = Body(tokens: ["spawn"], budgeted: true)
        #expect(!guardSourceBudget(declared))
        #expect(declared.life == nil && declared.sourceCap == nil)

        #expect(!guardSourceBudget(Body(tokens: ["attract"])))
    }

    @Test("every authored parameter of a spec reaches the body")
    func specReachesBody() {
        var s = BodySpec(tokens: ["warp"], strength: 2, range: 50, spin: -1, angle: 90, color: "#ff0000",
                         absorbR: 40, rect: Self.origin)
        s.capacity = 9; s.when = "hot"; s.shaped = true; s.potential = "slope"; s.pair = "b"
        s.twist = 180; s.warpScale = 2; s.life = 10; s.sourceCap = 11; s.budgeted = true
        s.screenMin = 0.2; s.targets = [Vec3(1, 2, 0)]; s.species = 3; s.affects = [1, 3]; s.chargeGated = true
        let b = s.makeBody()
        #expect(b.strength == 2 && b.range == 50 && b.spin == -1 && b.tint == "#ff0000")
        #expect(abs(b.heading.y - 1) < 1e-5)
        #expect(b.absorbR == 40 && b.capacity == 9 && b.when == "hot" && b.shaped)
        #expect(b.potential == "slope" && b.pairTag == "b" && abs(b.twist! - .pi) < 1e-5 && b.warpScale == 2)
        #expect(b.life == 10 && b.sourceCap == 11 && b.budgeted && b.screenMin == 0.2)
        #expect(b.targets == [Vec3(1, 2, 0)] && b.species == 3 && b.affects == [1, 3] && b.chargeGated)
    }

    @Test("intents compile to the JS composition, and an unknown one is nil")
    func intents() {
        let focus = compileIntent("draw-focus", rect: Self.origin)!
        #expect(focus.tokens == ["attract"] && focus.strength == 0.5 && focus.range == 280)
        let risky = compileIntent("clear-space", intensity: 2, risk: .high, rect: Self.origin)!
        #expect(risky.tokens == ["repel", "thermal"] && risky.strength == 2 && risky.range == 240)
        #expect(compileIntent("warn", risk: .high, rect: Self.origin)!.tokens == ["repel", "thermal"])
        #expect(compileIntent("no-such-intent", rect: Self.origin) == nil)
    }

    @Test("roles carry their default force")
    func roles() {
        #expect(FieldRole.allCases.map { $0.spec(rect: Self.origin).tokens }
            == [["jet"], ["sink"], ["tether"], ["wall"], [], []])
    }

    @Test("presets use the JS defaults and every token is a registered force")
    func presets() {
        let hole = expandPreset("blackhole", rect: Self.origin)
        #expect(hole.map(\.tokens) == [["attract"], ["swirl"], ["sink"], ["lens"]])
        #expect(hole[2].strength == 0.5 && hole[2].range == 280 && hole[2].absorbR == 42 && hole[2].capacity == 60)
        #expect(hole[0].absorbR == 64)
        #expect(expandPreset("no-such-preset", rect: Self.origin).isEmpty)
        #expect(expandPreset("wormhole", rect: Self.origin)[1].pair == nil)
        #expect(expandPreset("wormhole", pair: "exit", rect: Self.origin).map(\.pair) == [nil, "exit", nil])
        let known = Set((coreForces() + naturalForces() + extendedForces()).map(\.token))
        let used = Set(PRESETS.values.joined().map(\.token) + INTENT_PRESETS.values.flatMap(\.tokens)
            + FieldRole.allCases.flatMap(\.tokens))
        #expect(used.subtracting(known).isEmpty)
    }
}
