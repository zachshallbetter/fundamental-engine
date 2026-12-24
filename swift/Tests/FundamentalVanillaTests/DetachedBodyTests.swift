import Foundation
import Testing
@testable import FundamentalVanilla
import FundamentalCore
#if canImport(AppKit) && os(macOS)
import AppKit
#endif

// MARK: - Detached bodies
//
// A scanned body whose view has left the hierarchy, or has been deallocated, is dropped on the
// frame that sees it. Before, it kept acting from its last box until the next scan(), and a thread
// to it kept drawing. Mirrors the JS `pruneDetachedBodies` (field.ts).

@Suite("Detached bodies")
struct DetachedBodyTests {

    final class RecordingRenderer: FieldRenderer {
        var frames: [RenderFrame] = []
        func render(frame: RenderFrame) { frames.append(frame) }
    }

    private func body(on host: HeadlessFieldHost, view: AnyObject, x: Float) -> Body {
        let b = Body(tokens: ["attract"], strength: 2, range: 300,
                     box: Box(center: Vec3(x, 406, 0), halfExtents: Vec3(20, 20, 0)))
        b.view = view
        host.bodies.append(b)
        host.boxes[ObjectIdentifier(view)] = b.box
        return b
    }

    @Test("a body whose view leaves the hierarchy is dropped on the next frame, once")
    func removedViewIsDropped() {
        let host = HeadlessFieldHost()
        let renderer = RecordingRenderer()
        let viewA = NSObject(), viewB = NSObject()
        let a = body(on: host, view: viewA, x: 100)
        let b = body(on: host, view: viewB, x: 250)
        let field = FieldField(host: host, options: .init(render: .dots), renderer: renderer)
        field.scan()
        var removed: [Body] = []
        field.on(.bodyRemove) { if let body = $0.body { removed.append(body) } }

        host.fire(at: 0)
        #expect(renderer.frames.last!.bodies.count == 2)

        host.detached.insert(ObjectIdentifier(viewA)) // removed, still retained by the test
        host.fire(at: 1.0 / 60)
        #expect(renderer.frames.last!.bodies.count == 1)
        #expect(renderer.frames.last!.bodies.first === b)
        #expect(removed.count == 1 && removed.first === a)

        host.fire(at: 2.0 / 60)
        #expect(removed.count == 1, "the removal was reported twice")
        field.destroy()
    }

    @Test("a body whose view was deallocated is dropped")
    func deallocatedViewIsDropped() {
        let host = HeadlessFieldHost()
        let renderer = RecordingRenderer()
        var view: NSObject? = NSObject()
        _ = body(on: host, view: view!, x: 100)
        let field = FieldField(host: host, options: .init(render: .dots), renderer: renderer)
        field.scan()
        host.fire(at: 0)
        #expect(renderer.frames.last!.bodies.count == 1)

        view = nil // Body.view is weak
        host.fire(at: 1.0 / 60)
        #expect(renderer.frames.last!.bodies.isEmpty)
        field.destroy()
    }

    @Test("a thread to a removed view stops drawing")
    func threadIsDropped() {
        let host = HeadlessFieldHost()
        let renderer = RecordingRenderer()
        let viewA = NSObject(), viewB = NSObject()
        _ = body(on: host, view: viewA, x: 100)
        _ = body(on: host, view: viewB, x: 250)
        let field = FieldField(host: host, options: .init(render: .dots), renderer: renderer)
        field.scan()
        field.threads([ThreadLink(a: viewA, b: viewB)])
        host.fire(at: 0)
        #expect(renderer.frames.last!.threads.count == 1)

        host.detached.insert(ObjectIdentifier(viewB))
        host.fire(at: 1.0 / 60)
        #expect(renderer.frames.last!.threads.isEmpty)
        field.destroy()
    }

    @Test("bodies with no view are never dropped")
    func viewlessBodiesStay() {
        let host = HeadlessFieldHost()
        let renderer = RecordingRenderer()
        // a scanned body with an authored box and no view (the ManualFieldHost shape)
        host.bodies.append(Body(tokens: ["attract"], strength: 1, range: 200,
                                box: Box(center: Vec3(100, 400, 0), halfExtents: Vec3(20, 20, 0))))
        let field = FieldField(host: host, options: .init(render: .dots), renderer: renderer)
        field.scan()
        _ = field.addBody(BodySpec(tokens: ["repel"], rect: {
            Box(center: Vec3(250, 400, 0), halfExtents: Vec3(20, 20, 0))
        }))
        for frame in 0...5 { host.fire(at: TimeInterval(frame) / 60) }
        #expect(renderer.frames.last!.bodies.count == 2)
        field.destroy()
    }

    #if canImport(AppKit) && os(macOS)
    @Test("the AppKit host reports a view attached only while it is under the root")
    @MainActor
    func appKitAttachment() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 200))
        let child = NSView(frame: NSRect(x: 10, y: 10, width: 20, height: 20))
        root.addSubview(child)
        let host = AppKitFieldHost(rootView: root)
        #expect(host.isAttached(root))
        #expect(host.isAttached(child))
        child.removeFromSuperview() // still retained here
        #expect(!host.isAttached(child))
        #expect(host.worldBox(of: child) != nil, "a removed, retained view still reports a box")
    }
    #endif
}
