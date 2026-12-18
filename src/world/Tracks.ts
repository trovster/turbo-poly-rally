import { isClosed, isStraight, type Cell } from './Circuit'
import { rng } from './Road'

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
  { name: 'Slithery Snake', cells: poly([[1, 1], [8, 1], [8, 2], [3, 2], [3, 3], [8, 3], [8, 4], [1, 4]]), loops: ['5,1', '5,4'] },
  { name: 'Castle Walls', cells: poly([[0, 5], [0, 1], [1, 1], [1, 0], [3, 0], [3, 1], [5, 1], [5, 0], [7, 0], [7, 1], [9, 1], [9, 5]]), loops: ['3,5', '6,5'] },
  { name: 'Snail Shell', cells: poly([[0, 0], [8, 0], [8, 5], [2, 5], [2, 3], [6, 3], [6, 2], [0, 2]]), loops: ['4,0', '5,5'] },
]

/** Add a jump while preserving a plain straight for the start line and the existing loops. */
function addJump(path: Cell[]): Cell[] {
  const start = path.findIndex((c, i) => isStraight(path, i) && !c.loop)
  const available = path.map((_, i) => i).filter(i => i !== start && !path[i].loop && isStraight(path, i))
  const roomy = available.filter(i => [-1, 1].every(o => {
    const k = (i + o + path.length) % path.length
    return isStraight(path, k) && !path[k].loop
  }))
  const choices = roomy.length ? roomy : available
  const jump = choices[Math.floor(choices.length / 2)]
  return path.map((c, i) => ({ ...c, jump: i === jump ? true : undefined }))
}

/** A preset as race cells; jumps and loops are enabled only in Crazy mode. */
export const presetCells = (i: number, crazy: boolean): Cell[] => {
  const path = PRESETS[i].cells.map((c) => ({ x: c.x, y: c.y, loop: crazy && PRESETS[i].loops.includes(key(c)) ? true : undefined }))
  return crazy ? addJump(path) : path
}

const W = 9 // unit squares across (corners are the 10 × 6 cell centres)
const H = 5

/** Boundary of a set of unit squares as a closed path of cells, or null if it pinches or has a hole. */
function outline(squares: Set<string>): Cell[] | null {
  const has = (i: number, j: number) => squares.has(i + ',' + j)
  const next = new Map<string, Cell[]>()
  const link = (a: Cell, b: Cell) => {
    for (const [p, q] of [[a, b], [b, a]]) next.set(key(p), [...(next.get(key(p)) ?? []), q])
  }
  let edges = 0
  for (let i = 0; i < W; i++)
    for (let j = 0; j < H; j++) {
      if (!has(i, j)) continue
      if (!has(i, j - 1)) link({ x: i, y: j }, { x: i + 1, y: j })
      if (!has(i, j + 1)) link({ x: i, y: j + 1 }, { x: i + 1, y: j + 1 })
      if (!has(i - 1, j)) link({ x: i, y: j }, { x: i, y: j + 1 })
      if (!has(i + 1, j)) link({ x: i + 1, y: j }, { x: i + 1, y: j + 1 })
    }
  next.forEach((v) => (edges += v.length))
  if ([...next.values()].some((v) => v.length !== 2)) return null // pinch
  const start = [...next.values()][0][0]
  const path: Cell[] = [start]
  let prev = key(start)
  let cur = next.get(prev)![0]
  while (key(cur) !== key(start)) {
    path.push(cur)
    const [a, b] = next.get(key(cur))!
    const n = key(a) === prev ? b : a
    prev = key(cur)
    cur = n
  }
  return path.length * 2 === edges ? path : null // a second cycle means a hole
}

/** Longest run of consecutive straight cells (wrapping). */
function longestStraight(path: Cell[]) {
  const n = path.length
  const flags = path.map((_, i) => isStraight(path, i))
  if (flags.every(Boolean)) return n
  const start = flags.indexOf(false)
  let best = 0
  let run = 0
  for (let k = 1; k <= n; k++) {
    run = flags[(start + k) % n] ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

const corners = (path: Cell[]) => path.filter((_, i) => !isStraight(path, i)).length

/** Put loop-the-loops on one or two straight cells that have straight neighbours, keeping a plain straight for the start. */
function addLoops(path: Cell[], rand: () => number): Cell[] {
  const n = path.length
  const ok = path.map((_, i) => [i, (i + 1) % n, (i + n - 1) % n].every((k) => isStraight(path, k)))
  const picks: number[] = []
  const pool = path.map((_, i) => i).filter((i) => ok[i])
  const straights = path.filter((_, i) => isStraight(path, i)).length
  for (let want = Math.min(straights - 2, 1 + Math.floor(rand() * 2)); want > 0 && pool.length; want--) {
    const i = pool.splice(Math.floor(rand() * pool.length), 1)[0]
    picks.push(i)
    for (let k = pool.length - 1; k >= 0; k--) if (Math.abs(pool[k] - i) < 3 || n - Math.abs(pool[k] - i) < 3) pool.splice(k, 1)
  }
  return path.map((c, i) => ({ x: c.x, y: c.y, loop: picks.includes(i) ? true : undefined }))
}

/**
 * A random closed track for the "Random" race option: grow a blob of unit squares on the grid whose
 * corners are cell centres and take its boundary. Same seed -> same track; falls back to a preset.
 * In crazy mode one or two straight cells get loops.
 */
export function randomCells(seed: number, crazy: boolean): Cell[] {
  const rand = rng(seed * 7919 + 17)
  for (let attempt = 0; attempt < 300; attempt++) {
    const squares = new Set<string>([Math.floor(rand() * W) + ',' + Math.floor(rand() * H)])
    for (let target = 8 + Math.floor(rand() * 12); squares.size < target; ) {
      const [i, j] = [...squares][Math.floor(rand() * squares.size)].split(',').map(Number)
      const [di, dj] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand() * 4)]
      const [a, b] = [i + di, j + dj]
      if (a < 0 || a >= W || b < 0 || b >= H) continue
      // Prefer squares that touch the blob on one side only: long arms make long tracks.
      const touching = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([u, v]) => squares.has(a + u + ',' + (b + v))).length
      if (touching === 1 || rand() < 0.15) squares.add(a + ',' + b)
    }
    const path = outline(squares)
    if (!path || path.length < 18 || path.length > 34 || corners(path) < 6 || longestStraight(path) < 3 || !isClosed(path)) continue
    return crazy ? addJump(addLoops(path, rand)) : path
  }
  return presetCells(Math.floor(rand() * PRESETS.length), crazy) // ponytail: ~never hit; fine
}
