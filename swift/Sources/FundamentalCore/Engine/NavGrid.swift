import Foundation

// MARK: - NavGrid (nav-grid.ts, JS #439)
//
// Every force is reactive: it reads the local field and pushes. An agent with somewhere to be needs
// information that is not local (there is a way round, and it starts by going the wrong way). So
// navigation is a separate subsystem: an occupancy grid, one breadth-first sweep from the GOAL, and
// a direction per cell that steps down that distance field. One sweep serves every agent.
//
// Direct port of packages/core/src/engine/nav-grid.ts. Pure and deterministic.

/// Default cell size in field points.
public let NAV_CELL: Float = 24

/// Distance value for a cell the sweep never reached: walled off, or outside the goal's region.
public let NAV_UNREACHABLE: Int32 = -1

/// Velocity an agent gains per frame along the route when it opts in without a gain of its own.
public let NAV_AGENT_GAIN: Float = 0.6

/// An axis-aligned impassable box, in field points.
public struct NavObstacle: Hashable, Sendable {
    public var x: Float
    public var y: Float
    public var width: Float
    public var height: Float
    public init(x: Float, y: Float, width: Float, height: Float) {
        self.x = x; self.y = y; self.width = width; self.height = height
    }
}

public struct NavGrid: Sendable {
    /// Cells across and down, and the size of one cell in points.
    public let cols: Int
    public let rows: Int
    public let cell: Float
    /// `true` where the cell cannot be entered. Row-major.
    public private(set) var blocked: [Bool]
    /// Steps to the goal, or ``NAV_UNREACHABLE``. Filled by ``setGoal(x:y:)``.
    public private(set) var dist: [Int32]
    /// The goal cell index, or -1 when no goal is set or it fell inside an obstacle.
    public private(set) var goal = -1

    /// Mark every cell an obstacle touches. A cell is blocked if the obstacle overlaps it at all: an
    /// agent has a body, so a route that grazes a wall is a route it cannot take.
    public init(width: Float, height: Float, obstacles: [NavObstacle] = [], cell: Float? = nil) {
        let c = (cell ?? 0) > 0 ? cell! : NAV_CELL
        self.cell = c
        cols = max(1, Int((width / c).rounded(.up)))
        rows = max(1, Int((height / c).rounded(.up)))
        blocked = Array(repeating: false, count: cols * rows)
        dist = Array(repeating: NAV_UNREACHABLE, count: cols * rows)
        for o in obstacles where o.width > 0 && o.height > 0 {
            let x0 = max(0, Int((o.x / c).rounded(.down)))
            let y0 = max(0, Int((o.y / c).rounded(.down)))
            let x1 = min(cols - 1, Int(((o.x + o.width) / c).rounded(.up)) - 1)
            let y1 = min(rows - 1, Int(((o.y + o.height) / c).rounded(.up)) - 1)
            guard x0 <= x1, y0 <= y1 else { continue }
            for gy in y0...y1 { for gx in x0...x1 { blocked[gy * cols + gx] = true } }
        }
    }

    /// The cell index containing a point, or -1 when the point is off the grid.
    public func cellIndex(x: Float, y: Float) -> Int {
        guard x.isFinite, y.isFinite else { return -1 }
        let gx = (x / cell).rounded(.down), gy = (y / cell).rounded(.down)
        guard gx >= 0, gy >= 0, gx < Float(cols), gy < Float(rows) else { return -1 }
        return Int(gy) * cols + Int(gx)
    }

    /// Sweep outward from the goal and fill `dist`. Four-connected, because a diagonal step between two
    /// blocked neighbours squeezes through a seam no agent with a body could pass. A goal inside an
    /// obstacle leaves the field empty, so agents hold still.
    public mutating func setGoal(x: Float, y: Float) {
        for i in dist.indices { dist[i] = NAV_UNREACHABLE }
        let start = cellIndex(x: x, y: y)
        goal = start >= 0 && !blocked[start] ? start : -1
        guard goal >= 0 else { return }
        var queue = [goal]
        queue.reserveCapacity(dist.count)
        dist[goal] = 0
        var head = 0
        while head < queue.count {
            let at = queue[head]
            head += 1
            let d = dist[at] + 1
            let gx = at % cols, gy = at / cols
            func visit(_ n: Int) {
                guard !blocked[n], dist[n] == NAV_UNREACHABLE else { return }
                dist[n] = d
                queue.append(n)
            }
            if gx > 0 { visit(at - 1) }
            if gx < cols - 1 { visit(at + 1) }
            if gy > 0 { visit(at - cols) }
            if gy < rows - 1 { visit(at + cols) }
        }
    }

    /// The unit direction toward the goal at a point: the sum of every strictly-downhill neighbour.
    /// Zero when there is no goal, the point is off the grid, or its cell is blocked, unreachable or the
    /// goal itself. A diagonal counts only when both of its straight components are open.
    public func direction(x: Float, y: Float) -> (x: Float, y: Float) {
        guard goal >= 0 else { return (0, 0) }
        let at = cellIndex(x: x, y: y)
        guard at >= 0, !blocked[at], dist[at] != NAV_UNREACHABLE, at != goal else { return (0, 0) }
        let here = dist[at]
        let gx = at % cols, gy = at / cols
        var sx = 0, sy = 0
        for dy in -1...1 {
            for dx in -1...1 where dx != 0 || dy != 0 {
                let nx = gx + dx, ny = gy + dy
                guard nx >= 0, ny >= 0, nx < cols, ny < rows else { continue }
                let n = ny * cols + nx
                guard !blocked[n], dist[n] != NAV_UNREACHABLE, dist[n] < here else { continue }
                if dx != 0, dy != 0, blocked[gy * cols + nx] || blocked[ny * cols + gx] { continue }
                sx += dx
                sy += dy
            }
        }
        guard sx != 0 || sy != 0 else { return (0, 0) }
        let mag = Float(sx * sx + sy * sy).squareRoot()
        return (Float(sx) / mag, Float(sy) / mag)
    }

    /// Is the point inside impassable geometry?
    public func isBlocked(x: Float, y: Float) -> Bool {
        let at = cellIndex(x: x, y: y)
        return at >= 0 && blocked[at]
    }

    /// Can the goal be reached from this point at all? `false` for a sealed region.
    public func isReachable(x: Float, y: Float) -> Bool {
        let at = cellIndex(x: x, y: y)
        return at >= 0 && dist[at] != NAV_UNREACHABLE
    }
}
