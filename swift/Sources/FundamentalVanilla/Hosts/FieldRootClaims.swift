import Foundation

/// Which views are currently the root of a field: the native counterpart of the JS engine-set
/// `data-field-boundary` marker (JS #980). A host claims its root when it is created and gives it up
/// when its field is destroyed. A scan stops at another field's root, so the nearest enclosing field
/// owns each body and a nested field does not share its bodies with the fields around it.
enum FieldRootClaims {
    private struct Claim { weak var root: AnyObject? }
    private static let lock = NSLock()
    nonisolated(unsafe) private static var claims: [ObjectIdentifier: Claim] = [:] // by host

    static func claim(_ root: AnyObject, by host: AnyObject) {
        lock.lock(); defer { lock.unlock() }
        claims[ObjectIdentifier(host)] = Claim(root: root)
    }

    static func release(by host: AnyObject) {
        lock.lock(); defer { lock.unlock() }
        claims[ObjectIdentifier(host)] = nil
    }

    /// The live roots a scan of `root` must stop at: every claimed root except its own.
    static func boundaries(from root: AnyObject) -> Set<ObjectIdentifier> {
        lock.lock(); defer { lock.unlock() }
        return Set(claims.values.compactMap { $0.root }.filter { $0 !== root }.map(ObjectIdentifier.init))
    }
}
