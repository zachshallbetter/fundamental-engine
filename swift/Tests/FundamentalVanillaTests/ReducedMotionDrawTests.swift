import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore

// MARK: - Reduced motion in the draw path, and rider drift
//
// The integrator already holds matter still under reduced motion (env.dt = 0). The animated draws
// (thread pulses, wave travel, bound riders) read the frame's `time`, so that clock has to hold too,
// and sparks already in flight have to go. While the field may move, bound riders drift along their
// wave. Mirrors the JS `animT` and the bound step in field.ts.

@Suite("Reduced motion in the draw path")
struct ReducedMotionDrawTests {

    final class RecordingRenderer: FieldRenderer {
        var frames: [RenderFrame] = []
        func render(frame: RenderFrame) { frames.append(frame) }
    }

    private func make(_ host: HeadlessFieldHost) -> (FieldField, RecordingRenderer) {
        let renderer = RecordingRenderer()
        let field = FieldField(host: host, options: .init(waves: true, render: .dots), renderer: renderer)
        return (field, renderer)
    }

    @Test("the draw clock holds while reduced motion is on, and rejoins the field clock after")
    func drawClockHolds() {
        let host = HeadlessFieldHost()
        let (field, renderer) = make(host)
        for frame in 0...10 { host.fire(at: TimeInterval(frame) / 60) }
        let moving = renderer.frames.last!.time
        #expect(moving > 0)

        host.prefersReducedMotion = true // turned on after load
        for frame in 11...40 { host.fire(at: TimeInterval(frame) / 60) }
        #expect(renderer.frames.last!.time == moving, "the animated draws kept running")

        host.prefersReducedMotion = false
        host.fire(at: 41.0 / 60)
        #expect(abs(renderer.frames.last!.time - Float(41.0 / 60)) < 1e-4, "the draw clock did not rejoin")
        field.destroy()
    }

    @Test("sparks in flight are cleared when reduced motion turns on")
    func sparksCleared() {
        let host = HeadlessFieldHost()
        let (field, renderer) = make(host)
        host.fire(at: 0)
        field.burst(at: Vec3(187, 406, 0))
        host.fire(at: 1.0 / 60)
        #expect(!renderer.frames.last!.sparks.isEmpty, "the burst spawned no sparks to test with")

        host.prefersReducedMotion = true
        host.fire(at: 2.0 / 60)
        #expect(renderer.frames.last!.sparks.isEmpty)
        field.destroy()
    }

    @Test("bound riders drift along their wave while the field moves, and hold under reduced motion")
    func ridersDrift() {
        let host = HeadlessFieldHost()
        let (field, renderer) = make(host)
        host.fire(at: 0)
        let start = renderer.frames.last!.bound.map(\.progress)
        #expect(!start.isEmpty)
        for frame in 1...30 { host.fire(at: TimeInterval(frame) / 60) }
        let drifted = renderer.frames.last!.bound.map(\.progress)
        #expect(drifted.count == start.count, "the reservoir changed size; the test needs a calm field")
        #expect((drifted != start) as Bool, "no rider moved")
        #expect(drifted.allSatisfy { $0 >= 0 && $0 <= 1 })

        host.prefersReducedMotion = true
        for frame in 31...60 { host.fire(at: TimeInterval(frame) / 60) }
        #expect((renderer.frames.last!.bound.map(\.progress) == drifted) as Bool, "riders moved under reduced motion")
        field.destroy()
    }
}
