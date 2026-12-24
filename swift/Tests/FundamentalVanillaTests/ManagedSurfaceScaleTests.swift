#if canImport(AppKit) && os(macOS)
import AppKit
import Testing
@testable import FundamentalVanilla
import FundamentalCore

// A managed field sizes its render surfaces through the dprCap / quality-tier ceiling, at mount
// and when either changes on a live field. Driven on a real NSView mount.

@Suite("Managed surface scale")
@MainActor
struct ManagedSurfaceScaleTests {

    private func scales(_ view: NSView) -> [CGFloat] {
        (view.layer?.sublayers ?? []).map(\.contentsScale)
    }

    @Test("dprCap set at mount caps every managed surface")
    func capAtMount() {
        let view = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 100))
        view.wantsLayer = true // the mount adds its surfaces as sublayers
        let field = FieldField(in: view, options: .init(render: .dots, dprCap: 0.5))
        let s = scales(view)
        #expect(!s.isEmpty, "the field attached no surface")
        #expect(s.allSatisfy { $0 == 0.5 }, "surfaces ignore dprCap: \(s)")
        field.destroy()
    }

    @Test("setDprCap and setQualityTier reach live surfaces")
    func liveChange() {
        let view = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 100))
        view.wantsLayer = true // the mount adds its surfaces as sublayers
        let field = FieldField(in: view, options: .init(render: .dots))
        let host = scales(view)
        #expect(!host.isEmpty)

        field.setDprCap(0.5)
        #expect(scales(view).allSatisfy { $0 == 0.5 }, "setDprCap did not reach the surfaces: \(scales(view))")

        field.setDprCap(8) // a cap above the host scale changes nothing
        #expect(scales(view) == host)

        field.setQualityTier(3) // tier 3 ceiling is 1
        #expect(scales(view).allSatisfy { $0 <= 1 })
        field.destroy()
    }
}
#endif
