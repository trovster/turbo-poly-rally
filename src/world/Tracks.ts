import { DEMO, type Cell } from './Circuit'

// Race tracks on the designer's 10 × 6 grid (x 0–9, y 0–5).

const key = (c: Cell) => c.x + ',' + c.y

/** Corner points of a closed rectilinear outline -> every grid cell along it. */
function poly(pts: [number, number][]): Cell[] {
  const out: Cell[] = []
  pts.forEach(([x0, y0], i) => {
    const [x1, y1] = pts[(i + 1) % pts.length]
    const dx = Math.sign(x1 - x0)
    const dy = Math.sign(y1 - y0)
    for (let x = x0, y = y0; x !== x1 || y !== y1; x += dx, y += dy) out.push({ x, y })
  })
  return out
}

/** Built-in tracks. `loops` are straight cells that get a loop-the-loop in crazy mode. */
export const PRESETS: { name: string; cells: Cell[]; loops: string[] }[] = [
  { name: 'Oval', cells: poly([[1, 1], [8, 1], [8, 4], [1, 4]]), loops: ['4,1', '5,4'] },
  { name: 'Zig-zag', cells: poly([[1, 2], [1, 1], [3, 1], [3, 2], [5, 2], [5, 1], [7, 1], [7, 2], [8, 2], [8, 4], [1, 4]]), loops: ['4,4'] },
  { name: 'Big L', cells: poly([[1, 0], [3, 0], [3, 3], [8, 3], [8, 5], [1, 5]]), loops: ['5,3', '4,5'] },
]

/** A preset as race cells (loop-the-loops only in crazy mode). */
export const presetCells = (i: number, crazy: boolean): Cell[] =>
  PRESETS[i].cells.map((c) => ({ x: c.x, y: c.y, loop: crazy && PRESETS[i].loops.includes(key(c)) ? true : undefined }))

/**
 * A random closed track for the "Random" race option: a valid closed path on the 10 × 6 grid
 * (passes isClosed, starts somewhere circuitSamples can rotate to a straight), same seed -> same track.
 * In crazy mode one or two straight cells get loops.
 */
export function randomCells(seed: number, crazy: boolean): Cell[] {
  void seed
  void crazy
  return DEMO // placeholder until the generator lands
}
