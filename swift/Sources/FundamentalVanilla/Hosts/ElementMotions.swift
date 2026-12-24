#if canImport(UIKit) || canImport(AppKit)
import Foundation
import QuartzCore
import FundamentalCore
#if canImport(UIKit)
import UIKit
typealias MotionView = UIView
#else
import AppKit
typealias MotionView = NSView
#endif

/// Draws the field's element motion on native views, with a transform so layout never sees it, and puts
/// each view back the way it was found. A view swallowed by a sink is hidden, which also takes it out of
/// hit testing, the key loop and the accessibility tree.
final class ElementMotions {
    private struct Entry {
        weak var view: MotionView?
        let alpha: CGFloat
        let hidden: Bool
        let transform: CGAffineTransform
        var motion: ElementMotion
    }
    private var entries: [ObjectIdentifier: Entry] = [:]

    func apply(_ motion: ElementMotion?, to view: MotionView, in root: MotionView) {
        let key = ObjectIdentifier(view)
        guard let motion else {
            if let e = entries.removeValue(forKey: key), e.view === view { restore(e) }
            return
        }
        if entries[key]?.view !== view {
            entries[key] = Entry(view: view, alpha: alpha(of: view), hidden: view.isHidden,
                                 transform: transform(of: view), motion: motion)
        }
        entries[key]!.motion = motion
        let e = entries[key]!
        // the offset is in the root's space and the transform acts in the superview's
        let parent = view.superview ?? root
        let zero = parent.convert(CGPoint.zero, from: root)
        let to = parent.convert(CGPoint(x: CGFloat(motion.x), y: CGFloat(motion.y)), from: root)
        // about the centre, wherever the anchor is (AppKit anchors a backing layer at its corner)
        let anchor = anchorPoint(of: view)
        let cx = (0.5 - anchor.x) * view.bounds.width, cy = (0.5 - anchor.y) * view.bounds.height
        let s = CGFloat(max(motion.scale, 0.001)) // a singular matrix has no inverse to convert through
        set(e.transform
            .concatenating(CGAffineTransform(translationX: -cx, y: -cy))
            .concatenating(CGAffineTransform(scaleX: s, y: s))
            .concatenating(CGAffineTransform(translationX: cx + to.x - zero.x, y: cy + to.y - zero.y)),
            on: view)
        setAlpha(e.alpha * CGFloat(motion.opacity), on: view)
        let hide = e.hidden || motion.isGone
        if view.isHidden != hide { view.isHidden = hide }
    }

    func restoreAll() {
        entries.values.forEach(restore)
        entries.removeAll()
    }

    /// The translation of a view and everything above it, for a platform whose own geometry conversion
    /// does not see transforms.
    func translation(of view: MotionView) -> CGPoint {
        guard !entries.isEmpty else { return .zero }
        var sum = CGPoint.zero
        var at: MotionView? = view
        while let v = at {
            if let e = entries[ObjectIdentifier(v)], e.view === v {
                sum.x += CGFloat(e.motion.x)
                sum.y += CGFloat(e.motion.y)
            }
            at = v.superview
        }
        return sum
    }

    private func restore(_ e: Entry) {
        guard let view = e.view else { return }
        set(e.transform, on: view)
        setAlpha(e.alpha, on: view)
        view.isHidden = e.hidden
    }

    #if canImport(UIKit)
    private func alpha(of v: UIView) -> CGFloat { v.alpha }
    private func setAlpha(_ a: CGFloat, on v: UIView) { v.alpha = a }
    private func transform(of v: UIView) -> CGAffineTransform { v.transform }
    private func set(_ t: CGAffineTransform, on v: UIView) { v.transform = t }
    private func anchorPoint(of v: UIView) -> CGPoint { v.layer.anchorPoint }
    #else
    private func alpha(of v: NSView) -> CGFloat { v.alphaValue }
    private func setAlpha(_ a: CGFloat, on v: NSView) { v.alphaValue = a }
    private func transform(of v: NSView) -> CGAffineTransform { v.layer?.affineTransform() ?? .identity }
    private func set(_ t: CGAffineTransform, on v: NSView) {
        v.wantsLayer = true
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        v.layer?.setAffineTransform(t)
        CATransaction.commit()
    }
    private func anchorPoint(of v: NSView) -> CGPoint { v.layer?.anchorPoint ?? .zero }
    #endif
}
#endif
