/// The surface-scale ceiling each quality tier imposes, capping `dprCap` further. Mirrors the JS
/// `TIER_DPR` (field.ts).
private let TIER_SCALE: [Float] = [.infinity, 1.5, 1.25, 1]

/// The scale a managed render surface is given: the host's display scale, capped by `dprCap` and by
/// the quality tier's ceiling. One function for every surface, so two surfaces of one field can never
/// disagree about what a point is worth. Mirrors the JS `effectiveDpr` (field.ts).
///
/// A missing or non-positive host scale counts as 1. A tier outside 0…3 imposes no ceiling.
public func effectiveSurfaceScale(hostScale: Float, dprCap: Float?, qualityTier: Int) -> Float {
    let host = hostScale > 0 ? hostScale : 1
    let tier = TIER_SCALE.indices.contains(qualityTier) ? TIER_SCALE[qualityTier] : .infinity
    return min(host, dprCap ?? .infinity, tier)
}
