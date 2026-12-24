import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore

// MARK: - Resize rebuild
//
// The host's resize seam fires once per step of a window drag or a rotation. The engine keeps the
// swarm through the gesture and rebuilds once, 0.15 s of frame time after the last event (the JS
// core's `resize(defer)`, field.ts). Reduced motion holds matter still (dt = 0), so an unchanged
// readback means the swarm was kept and a changed one means the pool was rebuilt.

@Suite("Resize rebuild")
struct ResizeRebuildTests {

    private func positions(_ field: FieldField) -> [Float] {
        var out = [Float](repeating: 0, count: 130 * 5)
        let n = field.readParticles(into: &out)
        return Array(out[0..<(n * 5)])
    }

    private func still() -> HeadlessFieldHost {
        let host = HeadlessFieldHost()
        host.prefersReducedMotion = true
        return host
    }

    @Test("a drag rebuilds once, after the events stop")
    func oneRebuildPerDrag() {
        let host = still()
        let field = FieldField(host: host)
        let before = positions(field)

        for frame in 0...6 {
            if frame % 3 == 0 { // three resize events, at frames 0, 3 and 6
                host.width += 40
                host.fireResize()
                #expect((positions(field) == before) as Bool, "a resize event must not rebuild the pool")
            }
            host.fire(at: TimeInterval(frame) / 60)
        }
        // the wait starts on the frame after the last event (frame 6) and ends 0.15 s later, at frame 15
        for frame in 7...14 { host.fire(at: TimeInterval(frame) / 60) }
        #expect((positions(field) == before) as Bool, "the pool was rebuilt before the wait ended")

        for frame in 15...16 { host.fire(at: TimeInterval(frame) / 60) }
        let rebuilt = positions(field)
        #expect((rebuilt != before) as Bool, "the pool was never rebuilt for the new size")
        #expect(field.particleCount() == 130)

        for frame in 17...60 { host.fire(at: TimeInterval(frame) / 60) }
        #expect((positions(field) == rebuilt) as Bool, "the pool was rebuilt a second time")
        field.destroy()
    }

    @Test("a shrink folds matter back into the volume at once")
    func shrinkFoldsAtOnce() {
        let host = still()
        let field = FieldField(host: host)
        host.width = 200
        host.height = 400
        host.fireResize() // no frame runs
        let p = positions(field)
        for i in stride(from: 0, to: p.count, by: 5) {
            #expect(p[i] <= 200)
            #expect(p[i + 1] <= 400)
        }
        #expect(field.particleCount() == 130)
        field.destroy()
    }

    @Test("returning to the built size cancels the rebuild")
    func returnCancels() {
        let host = still()
        let field = FieldField(host: host)
        let before = positions(field)
        host.width = 500
        host.fireResize()
        host.fire(at: 0)
        host.width = 375
        host.fireResize()
        for frame in 1...60 { host.fire(at: TimeInterval(frame) / 60) }
        #expect((positions(field) == before) as Bool)
        field.destroy()
    }

    @Test("a small height change at the built width never rebuilds")
    func softHeightChange() {
        let host = still()
        let field = FieldField(host: host)
        let before = positions(field)
        host.height = 900 // within the 160-point band
        host.fireResize()
        for frame in 0...60 { host.fire(at: TimeInterval(frame) / 60) }
        #expect((positions(field) == before) as Bool)
        field.destroy()
    }

    @Test("a field mounted at zero size builds at once for its first real size")
    func zeroMountBuildsAtOnce() {
        let host = still()
        host.width = 0
        host.height = 0
        let field = FieldField(host: host)
        host.width = 375
        host.height = 812
        host.fireResize() // no frame runs
        let p = positions(field)
        var spread = false
        for i in stride(from: 0, to: p.count, by: 5) where p[i] > 1 && p[i + 1] > 1 { spread = true }
        #expect(spread, "the pool is still the one seeded into a zero volume")
        field.destroy()
    }

    @Test("destroy drops a pending rebuild")
    func destroyCancels() {
        let host = still()
        let field = FieldField(host: host)
        host.width = 500
        host.fireResize()
        field.destroy()
        host.fireResize()
        host.fire(at: 1)
        #expect(field.particleCount() == 0)
    }
}
