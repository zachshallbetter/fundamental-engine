import Testing
import CoreGraphics
import FundamentalCore
import FundamentalVanilla
@testable import FundamentalSwiftUI

#if canImport(AppKit)
import AppKit
#endif

/// The `.fieldBody()` → `addBody` bridge: a SwiftUI view's frame, in the field's coordinate space,
/// becomes a live programmatic body whose well tracks the view and is removed on disappear.
@Suite("FieldBody bridge")
struct FieldBodyBridgeTests {

    @Test("frame → Box maps centre + half-extents (the worldBox mirror)")
    func frameToBox() {
        let box = FieldBodyRegistration.box(from: CGRect(x: 100, y: 50, width: 40, height: 20))
        #expect(box.center.x == 120) // midX of x=100,w=40
        #expect(box.center.y == 60)  // midY of y=50,h=20
        #expect(box.center.z == 0)   // flat field
        #expect(box.hw == 20)        // half-width
        #expect(box.hh == 10)        // half-height
    }

    #if canImport(AppKit)
    @Test("registers a real engine body via addBody, tracks position live, and removes")
    @MainActor
    func registersTracksRemoves() {
        // render: .none_ → signals-only, no renderer/Metal needed for a headless test.
        let view = NSView(frame: CGRect(x: 0, y: 0, width: 400, height: 300))
        let field = FieldField(in: view, options: .init(render: .none_))
        let reg = FieldBodyRegistration()
        #expect(!reg.isRegistered)

        // first known frame → one programmatic body, positioned under the view.
        reg.sync(field: field, frame: CGRect(x: 100, y: 50, width: 40, height: 20)) {
            FieldBodyRegistration.specs(tokens: ["attract"], strength: 1, range: 100, rect: $0)
        }
        #expect(reg.isRegistered)
        #expect(reg.currentBox.center.x == 120)
        #expect(reg.currentBox.center.y == 60)

        // a position change moves the box the engine's rect() samples — without re-registering.
        reg.sync(field: field, frame: CGRect(x: 200, y: 120, width: 40, height: 20)) {
            FieldBodyRegistration.specs(tokens: ["attract"], strength: 1, range: 100, rect: $0)
        }
        #expect(reg.isRegistered) // still exactly one body — moved, not re-added
        #expect(reg.currentBox.center.x == 220)

        // empty tokens never register (no body for a tokenless modifier).
        let empty = FieldBodyRegistration()
        empty.sync(field: field, frame: CGRect(x: 0, y: 0, width: 10, height: 10)) {
            FieldBodyRegistration.specs(tokens: [], strength: 1, range: 100, rect: $0)
        }
        #expect(!empty.isRegistered)

        reg.remove()
        #expect(!reg.isRegistered)
        field.destroy()
    }

    @Test("wires onFeedback to the engine and receives callbacks")
    @MainActor
    func wiresOnFeedback() {
        let host = TestFieldHost()
        let field = FieldField(host: host)
        let reg = FieldBodyRegistration()

        var feedbackCount = 0
        var lastDensity: Float? = nil

        reg.sync(field: field, frame: CGRect(x: 100, y: 50, width: 40, height: 20)) {
            FieldBodyRegistration.specs(tokens: ["attract"], strength: 1, range: 100, onFeedback: { channels in
                feedbackCount += 1
                lastDensity = channels.density
            }, rect: $0)
        }

        #expect(reg.isRegistered)

        // tick the engine a few times
        for i in 0..<5 {
            host.fire(at: TimeInterval(i) / 60)
        }

        #expect(feedbackCount > 0)
        #expect(lastDensity != nil)

        reg.remove()
        field.destroy()
    }

    @Test("configure reaches the parameters the modifier does not name")
    func configureReachesSpec() {
        let specs = FieldBodyRegistration.specs(
            tokens: ["sink"], strength: 1, range: 100,
            configure: { $0.capacity = 60; $0.when = "hot"; $0.affects = [2] },
            rect: { Box(center: .zero, halfExtents: .zero) })
        #expect(specs.count == 1)
        #expect(specs[0].capacity == 60 && specs[0].when == "hot" && specs[0].affects == [2])
    }

    @Test("a preset registers all of its bodies, engages them together and removes them together")
    @MainActor
    func presetRegistersAll() {
        let field = FieldField(host: TestFieldHost())
        let reg = FieldBodyRegistration()
        reg.sync(field: field, engaged: true, frame: CGRect(x: 100, y: 50, width: 40, height: 20)) {
            expandPreset("blackhole", rect: $0)
        }
        #expect(field.query().bodies.count == 4)
        reg.remove()
        #expect(field.query().bodies.isEmpty)
        field.destroy()
    }
    #endif
}

#if canImport(AppKit)
final class TestFieldHost: FieldHost {
    var volume = FieldVolume(width: 375, height: 812, depth: 0)
    var scrollY: Float = 0
    var scrollHeight: Float = 0
    var prefersReducedMotion = false
    var isHidden = false
    var projection: any HostProjection = FlatProjection()

    private var frameCallback: ((TimeInterval) -> Void)?

    func scheduleFrame(_ callback: @escaping (TimeInterval) -> Void) -> AnyObject {
        frameCallback = callback
        return NSObject()
    }

    func cancelFrame(_ token: AnyObject) {
        frameCallback = nil
    }

    func onResize(_ cb: @escaping () -> Void) -> () -> Void { { } }
    func onScroll(_ cb: @escaping () -> Void) -> () -> Void { { } }
    func onVisibility(_ cb: @escaping () -> Void) -> () -> Void { { } }
    func onInput(_ cb: @escaping () -> Void) -> () -> Void { { } }

    func scanBodies() -> [Body] { [] }
    func worldBox(of view: AnyObject) -> Box? { nil }

    func fire(at time: TimeInterval) {
        frameCallback?(time)
    }
}
#endif
