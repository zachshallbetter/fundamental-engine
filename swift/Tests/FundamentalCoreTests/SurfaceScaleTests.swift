import Testing
import FundamentalCore

// The one ceiling every managed render surface is sized through. Mirrors the JS `effectiveDpr`
// (field.ts): the host scale, capped by `dprCap` and by the quality tier's own ceiling.

@Suite("Effective surface scale")
struct SurfaceScaleTests {

    @Test("no cap and tier 0 leave the host scale alone")
    func uncapped() {
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: nil, qualityTier: 0) == 3)
    }

    @Test("dprCap lowers the scale and never raises it")
    func cap() {
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: 2, qualityTier: 0) == 2)
        #expect(effectiveSurfaceScale(hostScale: 1, dprCap: 2, qualityTier: 0) == 1)
    }

    @Test("each quality tier imposes its own ceiling: 1.5, 1.25, 1")
    func tiers() {
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: nil, qualityTier: 1) == 1.5)
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: nil, qualityTier: 2) == 1.25)
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: nil, qualityTier: 3) == 1)
    }

    @Test("the lower of the cap and the tier wins")
    func lowerWins() {
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: 2, qualityTier: 1) == 1.5)
        #expect(effectiveSurfaceScale(hostScale: 3, dprCap: 1.2, qualityTier: 1) == 1.2)
    }

    @Test("a missing host scale counts as 1, and an unknown tier imposes no ceiling")
    func edges() {
        #expect(effectiveSurfaceScale(hostScale: 0, dprCap: nil, qualityTier: 0) == 1)
        #expect(effectiveSurfaceScale(hostScale: 2, dprCap: nil, qualityTier: 9) == 2)
        #expect(effectiveSurfaceScale(hostScale: 2, dprCap: nil, qualityTier: -1) == 2)
    }
}
