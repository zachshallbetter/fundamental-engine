import Foundation

// MARK: - Themes  (JS config/themes.ts, #529)

/// The ambient palette: the two ends of the free-particle heat ramp and the resting wave colours.
public struct FieldTheme: Sendable {
    public var cool: RGB
    public var warm: RGB
    /// Hex stops for the background waves.
    public var wave: [String]
    public init(cool: RGB, warm: RGB, wave: [String]) { self.cool = cool; self.warm = warm; self.wave = wave }
}

/// The named presets. `warm` has the ramp a field with no theme uses.
public let THEMES: [String: FieldTheme] = [
    "warm": FieldTheme(cool: COOL, warm: WARM, wave: ["#ff8a5c", "#f0628e", "#ffc46b"]),
    "cool": FieldTheme(cool: RGB(206, 226, 255), warm: RGB(74, 132, 255), wave: ["#5c8aff", "#62a0f0", "#6bc4ff"]),
    "mono": FieldTheme(cool: RGB(232, 232, 238), warm: RGB(148, 148, 158), wave: ["#8a8a96", "#b0b0bc", "#9a9aa6"]),
]

public extension FieldOptions {
    private var preset: FieldTheme? { theme.map { THEMES[$0] ?? THEMES["warm"]! } }

    /// The resting end of the particle heat ramp.
    var coolColor: RGB { gradientCool.map(hexToRgb) ?? preset?.cool ?? COOL }
    /// The energized end of it.
    var warmColor: RGB { gradientWarm.map(hexToRgb) ?? preset?.warm ?? WARM }
    /// The background waves' colours.
    func waveColors(accent: RGB) -> [RGB] {
        (waveBaseline ?? preset?.wave).map { $0.map(hexToRgb) } ?? [accent, coolColor, warmColor]
    }
}
