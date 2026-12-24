import Testing
@testable import FundamentalCore

/// The pure halves of navigation, pointer, pulse, tab current and focus: the JS unit tests' cases.
@Suite("Interaction math")
struct InteractionMathTests {
    private static let fence = [NavObstacle(x: 228, y: 0, width: 24, height: 384)] // gap at the bottom

    private func grid(_ obstacles: [NavObstacle], goal: (Float, Float) = (460, 60)) -> NavGrid {
        var g = NavGrid(width: 480, height: 480, obstacles: obstacles)
        g.setGoal(x: goal.0, y: goal.1)
        return g
    }

    /// Follow the field cell by cell from a point; the number of steps, or nil if it never arrives.
    private func walk(_ g: NavGrid, from start: (Float, Float)) -> Int? {
        var (x, y) = start
        for n in 0..<400 {
            if g.cellIndex(x: x, y: y) == g.goal { return n }
            let d = g.direction(x: x, y: y)
            if d.x == 0, d.y == 0 { return nil }
            x += d.x * 8; y += d.y * 8
            if g.isBlocked(x: x, y: y) { return nil }
        }
        return nil
    }

    @Test("an open field points at the goal; a fence is routed around, by a longer way")
    func navRoutes() throws {
        let open = grid([]), fenced = grid(Self.fence)
        #expect(open.direction(x: 60, y: 60).x == 1 && open.direction(x: 60, y: 60).y == 0)
        #expect(fenced.direction(x: 204, y: 60).y > 0) // south, away from the goal, to the gap
        #expect(try #require(walk(fenced, from: (60, 60))) > (try #require(walk(open, from: (60, 60)))))
    }

    @Test("a sealed region is unreachable, a blocked goal yields no field, bad input is answered")
    func navDegenerate() {
        let sealed = grid([NavObstacle(x: 228, y: 0, width: 24, height: 480)])
        #expect(!sealed.isReachable(x: 60, y: 60) && sealed.isReachable(x: 400, y: 400))
        #expect(sealed.direction(x: 60, y: 60) == (0, 0))
        let buried = grid(Self.fence, goal: (240, 60))
        #expect(buried.goal == -1 && buried.direction(x: 60, y: 60) == (0, 0))
        let g = grid(Self.fence)
        #expect(g.cellIndex(x: -1, y: 5) == -1 && g.cellIndex(x: .nan, y: 5) == -1 && g.cellIndex(x: 1e30, y: 5) == -1)
        #expect(NavGrid(width: 0, height: 0, cell: -4).cols == 1)
        #expect(NavGrid(width: 480, height: 480, cell: -4).cell == NAV_CELL)
        // an obstacle wholly off the grid blocks nothing
        #expect(!NavGrid(width: 100, height: 100, obstacles: [NavObstacle(x: 900, y: 0, width: 9, height: 9)]).blocked.contains(true))
    }

    @Test("every direction lands on a cell strictly nearer the goal, with no squeeze between corners")
    func navDownhill() {
        let g = grid(Self.fence)
        for gy in 0..<g.rows {
            for gx in 0..<g.cols where !g.blocked[gy * g.cols + gx] && gy * g.cols + gx != g.goal {
                let cx = (Float(gx) + 0.5) * g.cell, cy = (Float(gy) + 0.5) * g.cell
                let d = g.direction(x: cx, y: cy)
                let nx = gx + Int(d.x.rounded()), ny = gy + Int(d.y.rounded())
                #expect(g.dist[ny * g.cols + nx] < g.dist[gy * g.cols + gx])
            }
        }
        // two obstacles meeting only at a corner seal the diagonal
        var seam = NavGrid(width: 48, height: 48, obstacles: [
            NavObstacle(x: 24, y: 0, width: 24, height: 24), NavObstacle(x: 0, y: 24, width: 24, height: 24)])
        seam.setGoal(x: 36, y: 36)
        #expect(!seam.isReachable(x: 12, y: 12))
    }

    @Test("pointer velocity is smoothed points per second, and a teleport is clamped")
    func pointerVelocity() {
        var p = PointerState(x: 0, y: 0)
        p.track(x: 10, y: 0, seconds: 0.01)
        #expect(abs(p.vx - 350) < 0.01)
        p.track(x: 10, y: 0, seconds: 0)
        #expect(abs(p.vx - 350) < 0.01)
        var far = PointerState(x: 0, y: 0)
        far.track(x: 100_000, y: 0, seconds: 0.001)
        #expect(abs(far.vx - POINTER_MAX_SPEED * POINTER_VELOCITY_SMOOTHING) < 0.1)
    }

    @Test("the wake needs motion, falls off, stops at the radius and fades once unreported")
    func pointerWake() {
        var p = PointerState(x: 0, y: 0, radius: 100)
        #expect(p.wake(x: 1, y: 0) == (0, 0))
        p.vx = POINTER_REFERENCE_SPEED
        #expect(abs(p.wake(x: 0, y: 0).x - 1) < 1e-5)
        #expect(abs(p.wake(x: 50, y: 0).x - 0.5) < 1e-5)
        #expect(p.wake(x: 100, y: 0).x == 0)
        p.age(seconds: 0.1)
        #expect(p.vx == POINTER_REFERENCE_SPEED)
        p.age(seconds: 0.5)
        #expect(p.vx == 0)
    }

    @Test("a pulse saturates, ignores bad energy and halves at its half-life")
    func pulseMath() {
        #expect(pulseAdd(0.7, 0.7) == 1)
        #expect(pulseAdd(0.7, -1) == 0.7 && pulseAdd(0.7, .nan) == 0.7)
        #expect(abs(pulseDecay(1, seconds: PULSE_HALF_LIFE) - 0.5) < 1e-6)
        #expect(pulseDecay(0.8, seconds: 0) == 0.8)
    }

    @Test("the tab current leans along the line and nowhere else")
    func tabLean() {
        let a = Vec3(0, 0, 0), b = Vec3(100, 0, 0)
        let mid = tabCurrent(at: Vec3(50, 0, 0), from: a, to: b)
        #expect(abs(mid.x - TAB_CURRENT_GAIN) < 1e-6 && mid.y == 0)
        #expect(tabCurrent(at: Vec3(50, TAB_CURRENT_WIDTH, 0), from: a, to: b) == .zero)
        #expect(tabCurrent(at: Vec3(-10, 0, 0), from: a, to: b) == .zero)
        #expect(tabCurrent(at: a, from: a, to: a) == .zero)
    }

    @Test("focus decays by half-life, adds after decay, and keeps its sources apart")
    func focusLedger() {
        var l = FocusLedger()
        _ = l.deposit(FieldBodyIdentity(id: "half"), FocusInput(at: 92), now: 100, frame: 1)
        #expect(abs(l.salience("half", at: 100) - 0.5) < 0.001)
        _ = l.deposit(FieldBodyIdentity(id: "acc"), FocusInput(amount: 0.3, at: 92), now: 100, frame: 1)
        let e = l.deposit(FieldBodyIdentity(id: "acc"), FocusInput(amount: 0.3), now: 100, frame: 1)
        #expect(abs((e?.salience ?? 0) - 0.45) < 0.001)
        _ = l.deposit(FieldBodyIdentity(id: "acc", kind: "card"), FocusInput(amount: 0.1, source: "agent:planner"), now: 100, frame: 1)
        let acc = l.state(FocusReadOptions(threshold: 0), now: 100, frame: 1).entries.first { $0.target == "acc" }
        #expect(acc?.sources.map(\.source) == [.system, "agent:planner"])
        #expect(acc?.identity.kind == "card")
        #expect(l.state(FocusReadOptions(source: "agent:planner"), now: 100, frame: 1).entries.map(\.target) == ["acc"])
        #expect(l.deposit(FieldBodyIdentity(id: ""), FocusInput(), now: 100, frame: 1) == nil)
        l.prune(now: 1000)
        #expect(l.isEmpty)
    }

    @Test("the digest is ranked, thresholded and capped")
    func focusDigest() {
        var l = FocusLedger()
        for i in 0..<12 { _ = l.deposit(FieldBodyIdentity(id: "b\(i)"), FocusInput(amount: Float(i + 1) / 12), now: 0, frame: 0) }
        _ = l.deposit(FieldBodyIdentity(id: "faint"), FocusInput(amount: 0.04), now: 0, frame: 0)
        let s = l.state(FocusReadOptions(), now: 0, frame: 0)
        #expect(s.entries.map(\.target) == (4...11).reversed().map { "b\($0)" })
        #expect(!l.state(FocusReadOptions(limit: 50), now: 0, frame: 0).entries.contains { $0.target == "faint" })
    }
}
