import { Vector3 } from '@babylonjs/core'
import { JUMP_HEIGHT, JUMP_LENGTH, STEP, type Sample, flattenLoop } from './Road'

/** A designed track is a closed path of grid cells; each next cell is a neighbour of the last. */
export interface Cell {
  x: number // column
  y: number // row (down the screen = towards the player = world -Z)
  loop?: boolean // loop-the-loop on a straight cell
  jump?: boolean // take-off ramp on a straight cell
}

export const CELL = 80 // metres per grid cell
const H = CELL / 2
const LOOP_R = 14
const LOOP_SHIFT = 16

type Piece = { length: number; at(u: number): { pos: Vector3; right: Vector3; feature?: string; ramp?: number; lane?: -1 | 1 } }

const dirOf = (a: Cell, b: Cell) => new Vector3(b.x - a.x, 0, -(b.y - a.y))
const rightOf = (t: Vector3) => new Vector3(t.z, 0, -t.x).normalize()
const centre = (c: Cell) => new Vector3(c.x * CELL, 0, -c.y * CELL)

export function adjacent(a: Cell, b: Cell) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
}

/** At least 4 cells, all distinct, each a neighbour of the next, and the last back next to the first. */
export function isClosed(path: Cell[]) {
  if (path.length < 4) return false
  const keys = new Set(path.map((c) => c.x + ',' + c.y))
  return keys.size === path.length && path.every((c, i) => adjacent(c, path[(i + 1) % path.length]))
}

/** Is cell i of a closed path a straight (so it can hold a loop)? */
export function isStraight(path: Cell[], i: number) {
  const n = path.length
  return dirOf(path[(i - 1 + n) % n], path[i]).equals(dirOf(path[i], path[(i + 1) % n]))
}

function straight(from: Vector3, dir: Vector3, length: number, lat0 = 0, lat1 = 0, feature?: (u: number) => string | undefined): Piece {
  const right = rightOf(dir)
  return {
    length,
    at: (u) => {
      const e = u * u * (3 - 2 * u)
      return { pos: from.add(dir.scale(length * u)).addInPlace(right.scale(lat0 + (lat1 - lat0) * e)), right, feature: feature?.(u) }
    },
  }
}

function pieces(path: Cell[]): Piece[] {
  const n = path.length
  const out: Piece[] = []
  path.forEach((cell, i) => {
    const din = dirOf(path[(i - 1 + n) % n], cell)
    const dout = dirOf(cell, path[(i + 1) % n])
    const entry = centre(cell).subtract(din.scale(H))
    if (din.equals(dout)) {
      if (cell.jump) {
        const right = rightOf(din)
        out.push({ length: CELL, at: (u) => {
          const distance = u * CELL - 12
          const onRamp = distance >= 0 && distance <= JUMP_LENGTH
          return { pos: entry.add(din.scale(CELL * u)), right, feature: distance >= -3 && distance <= JUMP_LENGTH + 6 ? 'jump' : undefined, ramp: onRamp ? JUMP_HEIGHT * distance / JUMP_LENGTH : undefined }
        } })
        return
      }
      if (!cell.loop) {
        out.push(straight(entry, din, CELL))
        return
      }
      // Drift left, boost, loop (exiting to the right), drift back to the middle.
      const right = rightOf(din)
      const run = straight(entry, din, 30, 0, -LOOP_SHIFT / 2, (u) => (u > 0.55 ? 'boost' : undefined))
      const lane = (cell.x + cell.y) % 2 ? 1 : -1 // boost pad lane: fixed per cell, so it varies from loop to loop
      out.push({ length: run.length, at: (u) => ({ ...run.at(u), lane }) })
      const base = entry.add(din.scale(30))
      out.push({
        length: 2 * Math.PI * LOOP_R,
        at: (u) => {
          const a = 2 * Math.PI * u
          const lateral = -LOOP_SHIFT / 2 + LOOP_SHIFT * (u - Math.sin(a) / (2 * Math.PI))
          const pos = base.add(din.scale(LOOP_R * Math.sin(a))).addInPlace(new Vector3(0, LOOP_R * (1 - Math.cos(a)), 0)).addInPlace(right.scale(lateral))
          return { pos, right, feature: 'loop' }
        },
      })
      out.push(straight(base, din, CELL - 30, LOOP_SHIFT / 2, 0))
      return
    }
    // Quarter turn around the cell corner.
    const o = entry.add(dout.scale(H))
    out.push({
      length: (Math.PI / 2) * H,
      at: (u) => {
        const a = (u * Math.PI) / 2
        const tangent = dout.scale(Math.sin(a)).addInPlace(din.scale(Math.cos(a)))
        return { pos: o.subtract(dout.scale(H * Math.cos(a))).addInPlace(din.scale(H * Math.sin(a))), right: rightOf(tangent) }
      },
    })
  })
  return out
}

/** Turn a closed grid path into evenly spaced road samples (s, pos, frame, curvature, features). */
export function circuitSamples(path: Cell[]): Sample[] {
  // Start (and put the start line) on the first straight cell.
  const r = Math.max(0, path.findIndex((_, i) => isStraight(path, i) && !path[i].loop && !path[i].jump))
  path = [...path.slice(r), ...path.slice(0, r)]
  // Dense polyline first, then resample at an even spacing that divides the lap exactly.
  const dense: { pos: Vector3; right: Vector3; feature?: string; ramp?: number; lane?: -1 | 1; s: number }[] = []
  let s = 0
  for (const piece of pieces(path)) {
    const count = Math.ceil(piece.length / 0.5)
    for (let j = 0; j < count; j++) {
      const p = piece.at(j / count)
      const last = dense[dense.length - 1]
      if (last) s += p.pos.subtract(last.pos).length()
      dense.push({ ...p, s })
    }
  }
  const total = s + dense[0].pos.subtract(dense[dense.length - 1].pos).length()
  const count = Math.round(total / STEP)
  const step = total / count
  const out: Sample[] = []
  let j = 0
  for (let i = 0; i < count; i++) {
    const target = i * step
    while (j < dense.length - 2 && dense[j + 1].s < target) j++
    const a = dense[j]
    const b = dense[j + 1]
    const t = Math.max(0, Math.min(1, (target - a.s) / (b.s - a.s)))
    out.push({
      s: target,
      pos: Vector3.Lerp(a.pos, b.pos, t),
      right: (t < 0.5 ? a.right : b.right).clone(),
      tangent: Vector3.Zero(),
      up: Vector3.Up(),
      curvature: 0,
      feature: t < 0.5 ? a.feature : b.feature,
      lane: t < 0.5 ? a.lane : b.lane,
      ramp: a.ramp !== undefined || b.ramp !== undefined ? (a.ramp ?? 0) + ((b.ramp ?? 0) - (a.ramp ?? 0)) * t : undefined,
    })
  }
  // Frames from neighbours (wrapping), and signed horizontal curvature from the change in heading.
  const yaw = (v: Vector3) => Math.atan2(v.x, v.z)
  out.forEach((p, i) => {
    const prev = out[(i - 1 + count) % count]
    const next = out[(i + 1) % count]
    p.tangent = next.pos.subtract(prev.pos).normalize()
    p.up = Vector3.Cross(p.tangent, p.right).normalize()
    p.right = Vector3.Cross(p.up, p.tangent).normalize()
    if (p.feature !== 'loop' && prev.feature !== 'loop' && next.feature !== 'loop') {
      const d = yaw(next.pos.subtract(p.pos)) - yaw(p.pos.subtract(prev.pos))
      p.curvature = Math.atan2(Math.sin(d), Math.cos(d)) / step
    }
  })
  // Scenery decorates a ground-level stand-in under each loop.
  for (let i = 0; i < count; i++) {
    if (out[i].feature !== 'loop' || out[(i - 1 + count) % count].feature === 'loop') continue
    let k = i
    while (out[(k + 1) % count].feature === 'loop') k++
    const run = []
    for (let m = i; m <= k; m++) run.push(out[m % count])
    flattenLoop(out[(i - 1 + count) % count], run, out[(k + 1) % count])
  }
  return out
}

/** A simple oval-ish demo circuit for testing: 6 × 3 cells with a loop on the back straight. */
export const DEMO: Cell[] = [
  { x: 0, y: 2 }, { x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0, loop: true }, { x: 3, y: 0 }, { x: 4, y: 0 },
  { x: 5, y: 0 }, { x: 5, y: 1 }, { x: 5, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 2, jump: true }, { x: 2, y: 2 }, { x: 1, y: 2 },
]
