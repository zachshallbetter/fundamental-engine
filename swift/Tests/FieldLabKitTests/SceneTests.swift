#if os(macOS)
import Foundation
import Testing
import FundamentalCore
import FundamentalVanilla
@testable import FieldLabKit

@Suite("Scenes")
struct SceneTests {
    /// Run a scene headlessly, calling `each` after every frame.
    private func run(_ scene: LabScene, frames: Int, setup: (FieldField, [Body]) -> Void = { _, _ in },
                     each: ([Body]) -> Void = { _ in }) {
        let bodies = scene.makeBodies(width: 1280, height: 800, authoredMass: false)
        let host = ManualFieldHost(width: 1280, height: 800, depth: scene.depth, bodies: bodies)
        var options = scene.options()
        options.rng = seededRng(7)
        let field = FieldField(host: host, options: options)
        field.scan()
        field.setFormation(scene.formation)
        setup(field, bodies)
        for i in 0..<frames {
            host.fire(at: TimeInterval(i) / 60)
            each(bodies)
        }
        field.destroy()
    }

    @Test("the sliders keep each card's share of the lead card's values")
    func slidersKeepProportions() {
        let mass = LabScenes.mass
        let same = mass.tuned(strength: mass.cards[0].strength, range: mass.cards[0].range, spin: mass.cards[0].spin)
        for (card, p) in zip(mass.cards, same) {
            #expect(abs(p.strength - card.strength) < 1e-5)
            #expect(abs(p.range - card.range) < 1e-3)
        }
        let doubled = mass.tuned(strength: mass.cards[0].strength * 2, range: mass.cards[0].range, spin: 1)
        #expect(abs(doubled[1].strength - mass.cards[1].strength * 2) < 1e-5)
        // a card with another force keeps its own
        let storm = LabScenes.storm
        #expect(storm.tuned(strength: 3, range: 100, spin: 1)[1].strength == storm.cards[1].strength)
    }

    @Test("a warp scene's throats are paired, and a morph scene has targets")
    func bodiesAreWired() {
        let warp = LabScenes.warp.makeBodies(width: 1280, height: 800)
        #expect(warp[0].pairBody === warp[1] && warp[1].pairBody === warp[0])
        let morph = ForceCatalog.entry(token: "morph")!.scene.makeBodies(width: 1280, height: 800)
        #expect(morph.contains { $0.targets?.count == 48 })
    }

    @Test("a scene with depth or a palette of its own needs a new field")
    func sharesField() {
        #expect(LabScenes.mass.sharesField(with: LabScenes.warp))
        #expect(!LabScenes.mass.sharesField(with: LabScenes.volume))
        #expect(!LabScenes.mass.sharesField(with: LabScenes.ripples))
    }

    @Test("a recipe saved before the motion fields existed still decodes")
    func oldRecipesDecode() throws {
        var json = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(LabScenes.docking)) as? [String: Any])
        json["input"] = nil
        json["cards"] = (json["cards"] as! [[String: Any]]).map { card in
            card.filter { !["move", "dock", "ridesWarp"].contains($0.key) }
        }
        let old = try JSONDecoder().decode(LabScene.self, from: JSONSerialization.data(withJSONObject: json))
        #expect(old.input == nil && old.cards.allSatisfy { $0.move == nil })
    }

    @Test("drift pulls each card toward the well")
    func drift() {
        var offsets: [Float] = []
        run(LabScenes.drift, frames: 300) { offsets = $0.dropFirst().map { hypot($0.motion.x, $0.motion.y) } }
        #expect(offsets.allSatisfy { $0 > 10 && $0 <= ELEMENT_MAX_OFFSET + 0.01 }, "\(offsets)")
    }

    @Test("make room opens the pile")
    func makeRoom() {
        func spread(_ b: [Body]) -> Float { b.map { hypot($0.center.x - 640, $0.center.y - 320) }.reduce(0, +) }
        var first: Float = 0, last: Float = 0
        run(LabScenes.makeRoom, frames: 300, setup: { _, b in first = spread(b) }) { last = spread($0) }
        #expect(last > first * 1.5, "\(first) → \(last)")
    }

    @Test("both cards dock, and come back when the sink overflows")
    func docking() {
        var docked = 0, undocked = 0
        var subs: [Subscription] = []
        run(LabScenes.docking, frames: 1800, setup: { f, _ in
            subs = [f.on(.docked) { _ in docked += 1 }, f.on(.undocked) { _ in undocked += 1 }]
        })
        #expect(docked >= 2 && undocked >= 2, "docked \(docked), undocked \(undocked)")
        _ = subs
    }

    @Test("the traveller goes through, more than once")
    func passage() {
        var trips = 0, far: Float = 0
        var subs: [Subscription] = []
        run(LabScenes.passage, frames: 900, setup: { f, _ in subs = [f.on(.relocated) { _ in trips += 1 }] }) {
            far = max(far, $0[2].motion.x)
        }
        #expect(trips >= 2 && far > 500, "trips \(trips), farthest \(far)")
        _ = subs
    }

    @Test("agents reach the goal without entering a card")
    func wayfinding() {
        let scene = LabScenes.wayfinding
        let walls = scene.cards.map { NavObstacle(x: $0.x * 1280 - $0.w / 2, y: $0.y * 800 - $0.h / 2, width: $0.w, height: $0.h) }
        var agent: AgentHandle?
        var inside = 0, left: Float = .infinity
        run(scene, frames: 1500, setup: { f, _ in
            agent = f.addAgent(AgentSpec(at: Vec3(40, 60, 0), maxSpeed: 3, navigate: NAV_AGENT_GAIN) { p in
                let q = p.position
                if walls.contains(where: { q.x > $0.x && q.x < $0.x + $0.width && q.y > $0.y && q.y < $0.y + $0.height }) { inside += 1 }
                left = min(left, hypot(q.x - 1150, q.y - 400))
            })
            f.navigate(to: Vec3(1150, 400, 0), obstacles: walls)
        })
        #expect(left < 40 && inside == 0, "closest \(left), frames inside a card \(inside)")
        _ = agent
    }
}
#endif
