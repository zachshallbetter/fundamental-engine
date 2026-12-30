// The reference the router is compared with: one plain graph with a node per open cell of every
// floor, four-connected unit edges and one directed edge per usable link. It rasterises obstacles
// itself and uses nothing from the library. Cell-aligned boxes only.
export function referenceCost({ floors, links }, { from, to, width = 1 }) {
  const byId = new Map(floors.map((f) => [f.id, f]));
  const node = (p) => {
    const f = byId.get(p.floor);
    const gx = Math.floor(p.x / f.cell);
    const gy = Math.floor(p.y / f.cell);
    if (gx < 0 || gy < 0 || gx >= f.width / f.cell || gy >= f.height / f.cell) return null;
    const solid = f.obstacles.some((o) => {
      const x = (gx + 0.5) * f.cell;
      const y = (gy + 0.5) * f.cell;
      return x > o.x && x < o.x + o.width && y > o.y && y < o.y + o.height;
    });
    return solid ? null : `${p.floor},${gx},${gy}`;
  };
  const edges = (key) => {
    const [floor, gx, gy] = key.split(',');
    const c = byId.get(floor).cell;
    const out = [];
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const n = node({ floor, x: (+gx + dx + 0.5) * c, y: (+gy + dy + 0.5) * c });
      if (n) out.push([n, 1]);
    }
    for (const l of links)
      if ((l.open ?? true) && l.clearance >= width && node(l.from) === key && node(l.to)) out.push([node(l.to), l.cost]);
    return out;
  };
  const start = node(from);
  const goal = node(to);
  if (!start || !goal) return -1;
  const dist = new Map([[start, 0]]);
  const open = new Set([start]);
  while (open.size) {
    let at = null;
    for (const k of open) if (at === null || dist.get(k) < dist.get(at)) at = k;
    if (at === goal) return dist.get(at);
    open.delete(at);
    for (const [n, cost] of edges(at)) {
      const d = dist.get(at) + cost;
      if (!dist.has(n) || d < dist.get(n)) {
        dist.set(n, d);
        open.add(n);
      }
    }
  }
  return -1;
}
