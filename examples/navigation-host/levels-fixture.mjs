// Two floors over the same 240 x 120 footprint (10 x 5 cells of 24). `drop` is a narrow one-way
// hatch near the start; the ramp is the wide, accessible way round, declared once per direction.
export const CELL = 24;
export const at = (floor, gx, gy) => ({ floor, x: (gx + 0.5) * CELL, y: (gy + 0.5) * CELL });
/** Cells gx, gy .. gx+w-1, gy+h-1 as an obstacle box. */
export const box = (gx, gy, w, h) => ({ x: gx * CELL, y: gy * CELL, width: w * CELL, height: h * CELL });

export function fixture() {
  const floor = (id, obstacles) => ({ id, width: 10 * CELL, height: 5 * CELL, cell: CELL, obstacles });
  return {
    floors: [floor('upper', [box(4, 0, 1, 4)]), floor('lower', [box(5, 1, 1, 4)])],
    links: [
      { id: 'drop', from: at('upper', 1, 1), to: at('lower', 1, 1), cost: 1, clearance: 1 },
      { id: 'ramp-down', from: at('upper', 8, 3), to: at('lower', 8, 3), cost: 4, clearance: 2 },
      { id: 'ramp-up', from: at('lower', 8, 3), to: at('upper', 8, 3), cost: 4, clearance: 2 },
    ],
  };
}
