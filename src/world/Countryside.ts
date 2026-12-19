import { Color3, Mesh, Scene, Vector3 } from '@babylonjs/core'
import { type Environment, POSTCARD, createBase, hex, place } from './Environment'
import { HALF_WIDTH, type Sample, type Section, type Strips } from './Road'
import { buildProps, type Props } from './CountrysideProps'

// Lincolnshire farmland and villages at golden hour (after the Laceby postcard):
// a hedge / wall / fence line bounds the drivable verge; beyond it a faceted patchwork of
// fields rolls away into gentle hills, with hedgerows, trees, livestock and the odd village.

const PER = 40 // samples per section (Road's PER_SECTION)
const LIMIT = HALF_WIDTH + 4 // furthest the car centre may go
const EDGE = LIMIT + 1.3 // inner face of the roadside hedge / wall / fence
const COLS = [EDGE, 17, 23, 30, 38, 47, 57, 68, 82, 100, 125] // terrain columns (lateral metres)
const LAST = COLS.length - 1
const UP = Vector3.Up()

type Kind = 'grass' | 'crop' | 'hay'
interface Field {
  c: Color3
  stripe: number
  kind: Kind
}
const FIELDS: Field[] = (
  [
    ['#7fab45', 0, 'grass'],
    ['#8cb64e', 0, 'grass'],
    ['#6d9c3e', 0, 'grass'],
    ['#9fc158', 0.03, 'grass'],
    ['#e0b553', 0.07, 'crop'], // wheat
    ['#e9cf7c', 0.06, 'hay'], // cut hay, baled
    ['#f0d43e', 0.04, 'crop'], // rapeseed
    ['#a87753', 0.12, 'crop'], // ploughed
    ['#93bb4b', 0.1, 'crop'], // young crop rows
  ] as const
).map(([c, stripe, kind]) => ({ c: hex(c), stripe, kind }))

const VERGE = hex('#8db552')
const VERGE_EDGE = hex('#a9ad62')
const PAVEMENT = hex('#cdbca6')
const KERB = hex('#e6dccb')
const HEDGE = ['#4c772d', '#5a8b34', '#6d9c3e', '#8ab347'].map(hex)
const STONE = hex('#c2b08e')
const BRICK = hex('#ad5138')
const COPING = hex('#e2d4b6')
const WOOD = hex('#8a6c4e')
const WIRE = hex('#3b3542')
const FLOWERS = ['#f6f1e2', '#d8392e', '#f3cf3c', '#fbf6ea', '#f2a7c3'].map(hex)

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const hash = (i: number, j: number, s: number) => {
  const h = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453
  return h - Math.floor(h)
}
/** Smooth value noise in [0, 1]. */
function noise(x: number, y: number, s: number) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const u = smooth(0, 1, x - i)
  const v = smooth(0, 1, y - j)
  const a = hash(i, j, s)
  const b = hash(i + 1, j, s)
  const c = hash(i, j + 1, s)
  const d = hash(i + 1, j + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** [row][col] world points (rows every 2 samples), with each row's column clamp and, where a neighbouring road takes over, its boundary. */
type Grid = Vector3[][] & { dmax: number[]; edge: number[] }
type Seg = [Vector3, Vector3]
type Prof = [number, number][]
const HEDGE_PROF: Prof = [[0.6, 0], [0.85, 0.45], [0.75, 0.8], [0.35, 1]]
const slab = (w: number): Prof => [[w, 0], [w, 1]]

export class Countryside implements Environment {
  name = 'countryside'
  road = { asphalt: hex('#5e5a6c'), lines: hex('#f4efe2') }
  roadsideLimit = LIMIT
  ground?: Mesh
  props?: Props
  // per-decorate working state
  private st!: Strips
  private sec!: Section
  private r!: () => number
  private rows: number[] = []
  private mine: Seg[] = [] // this road near the section
  private others: Seg[] = [] // other roads near the section, including side roads about to be built
  private lim: Record<number, number[]> = {} // per side, per sample: how far out the ground is still ours
  private mask: boolean[] = [] // per sample: near a loop-the-loop, where the ground stand-ins run sideways across the road

  setup(scene: Scene) {
    this.ground = createBase(scene, { ...POSTCARD, ground: hex('#86a84c'), hemiGround: hex('#7c6c50') })
    this.props = buildProps(scene)
  }

  update(focus: Vector3) {
    if (this.ground) this.ground.position.set(focus.x, -0.08, focus.z)
    this.props?.horizon.position.set(focus.x, 0, focus.z)
  }

  decorate(section: Section, strips: Strips) {
    const props = this.props
    if (!props) return
    this.st = strips
    this.sec = section
    this.r = section.rand
    const r = this.r
    const n = section.samples.length
    const isLoop = (i: number) => section.road.sample(section.index * PER + i).feature === 'loop'
    this.mask = Array.from({ length: n }, (_, i) => [-4, -2, 0, 2, 4].some((k) => isLoop(i + k)))
    this.rows = []
    for (let i = 0; i < n; i += 2) this.rows.push(i)
    if (this.rows[this.rows.length - 1] !== n - 1) this.rows.push(n - 1)
    this.neighbours()

    const seed = section.road.seed
    const cycle = (section.index + (seed % 7)) % 7
    const village = cycle >= 5
    const churchSide = cycle === 5 && Math.floor((section.index + (seed % 7)) / 7) % 2 === 0 ? (r() < 0.5 ? -1 : 1) : 0
    const millSide = cycle === 2 ? (r() < 0.5 ? -1 : 1) : 0

    for (const side of [-1, 1] as const) {
      this.verge(side, village)
      const g = this.grid(side)
      const R = this.rows.length - 1
      const split = R >= 10 && r() < 0.7 ? 4 + Math.floor(r() * (R - 8)) : R
      const blocks: [number, number][] = split < R ? [[0, split], [split, R]] : [[0, R]]
      const bands = [0, 3 + Math.floor(r() * 2), 6 + Math.floor(r() * 2), 8 + Math.floor(r() * 2), LAST]
      const fields = blocks.map(() => bands.slice(1).map(() => FIELDS[Math.floor(r() * FIELDS.length)]))
      if (village) fields.forEach((f) => (f[0] = FIELDS[Math.floor(r() * 4)])) // village gardens / greens
      this.terrain(g, blocks, bands, fields)

      // Field hedgerows: along the first two band edges and across each block start.
      for (const [b0, b1] of blocks) {
        for (const c of [bands[1], bands[2]]) this.fieldHedge(g, side, b0, b1, c)
        this.crossHedge(g, b0)
      }
      this.boundaryHedge(g, side)

      blocks.forEach(([b0, b1], k) => {
        const [s0, s1] = [this.rows[b0], this.rows[b1]]
        const gap = !village && s1 - s0 >= 8 && r() < 0.45 ? s0 + 2 + Math.floor(r() * Math.max(1, s1 - s0 - 6)) : -10
        const furniture = village && s1 - s0 >= 6 && r() < 0.7 ? s0 + 2 + Math.floor(r() * Math.max(1, s1 - s0 - 4)) : -10
        const barrier = this.barrier(side, s0, s1, village, (i) => i === gap || i === gap + 1 || i === furniture)
        if (gap >= 0 && !this.mask[gap + 1]) {
          const smp = section.samples[gap + 1]
          this.putAt(props.gate, smp.pos.add(smp.right.scale(side * (EDGE + barrier / 2))), smp.right, side, 1.15)
        }
        if (furniture >= 0 && !this.mask[furniture]) {
          const item = [props.postbox, props.bench, props.phonebox][Math.floor(r() * 3)]
          const smp = section.samples[furniture]
          const mid = smp.pos.add(section.samples[furniture + 1].pos).scale(0.5)
          this.putAt(item, mid.add(smp.right.scale(side * (EDGE + 0.8))), smp.right, side)
        }

        // Life in the nearer fields.
        for (let band = 0; band < 2; band++) {
          const f = fields[k][band]
          const c0 = bands[band] + 0.35
          const c1 = bands[band + 1] - 0.35
          const rf = () => b0 + 0.6 + r() * (b1 - b0 - 1.2)
          if (f.kind === 'grass' && !village && r() < 0.75) {
            const cows = r() < 0.35
            const [cr, cc] = [rf(), c0 + r() * (c1 - c0)]
            const count = cows ? 2 + Math.floor(r() * 3) : 3 + Math.floor(r() * 5)
            for (let a = 0; a < count; a++) {
              const src = cows ? (r() < 0.5 ? props.cow : props.friesian) : props.sheep
              const p = this.gp(g, Math.max(b0 + 0.3, Math.min(b1 - 0.3, cr + (r() - 0.5) * 3)), Math.max(c0, Math.min(c1, cc + (r() - 0.5) * 0.9)))
              this.drop(src, p, r() * 6.28, 0.9 + r() * 0.25, 1.5)
            }
          } else if (f.kind === 'hay' && r() < 0.8) {
            const cc = c0 + r() * (c1 - c0)
            const start = rf()
            for (let a = 0; a < 3 + Math.floor(r() * 4); a++) {
              const rr = start + a * 0.7
              if (rr > b1 - 0.4) break
              this.drop(props.bale, this.gp(g, rr, cc + (r() - 0.5) * 0.4), this.yaw(rr, side) + Math.PI / 2 + (r() - 0.5) * 0.4, 1, 1.2)
            }
          }
          if (f.kind === 'grass' && r() < 0.5) this.tree(this.gp(g, rf(), c0 + r() * (c1 - c0)), 'oak')
        }
      })

      // Hedgerow trees and the odd copse.
      for (const [b0, b1] of blocks) {
        for (const c of [bands[1], bands[2], bands[3]]) {
          const count = Math.floor(r() * (c === bands[3] ? 4 : 3))
          for (let a = 0; a < count; a++) this.tree(this.gp(g, b0 + r() * (b1 - b0), c))
        }
        for (let a = Math.floor(r() * 3); a > 0; a--) this.tree(this.gp(g, b0, 1 + r() * (LAST - 2)))
      }
      if (r() < 0.45) {
        const [cr, cc] = [2 + r() * (R - 4), 5 + r() * 3.5]
        for (let a = 0; a < 4 + Math.floor(r() * 5); a++) this.tree(this.gp(g, cr + (r() - 0.5) * 4, cc + (r() - 0.5) * 1.2))
      }

      if (village) this.village(g, side, side === churchSide)
      if (side === millSide) this.drop(props.windmill, this.gp(g, R / 2, 8.4), this.yaw(R / 2, side), 1, 9, 0.6)
    }
    this.poles(seed % 2 ? 1 : -1)
  }

  // ---------- geometry helpers (all merged into the section's single strips mesh) ----------

  private jit(c: Color3, a: number) {
    const k = 1 + (this.r() - 0.5) * 2 * a
    return new Color3(c.r * k, c.g * k, c.b * k)
  }

  private face(a: Vector3, b: Vector3, c: Vector3, d: Vector3, col: Color3, ref: Vector3) {
    const n = Vector3.Cross(b.subtract(a), d.subtract(a)).normalize()
    if (Vector3.Dot(n, ref) < 0) n.scaleInPlace(-1)
    this.st.quad(a, b, c, d, n, col)
  }

  private tri(a: Vector3, b: Vector3, c: Vector3, col: Color3, n?: Vector3) {
    if (!n) {
      n = Vector3.Cross(b.subtract(a), c.subtract(a)).normalize()
      if (n.y < 0) n.scaleInPlace(-1)
    }
    const st = this.st
    const base = st.positions.length / 3
    for (const v of [a, b, c]) {
      st.positions.push(v.x, v.y, v.z)
      st.normals.push(n.x, n.y, n.z)
      st.colors.push(col.r, col.g, col.b, 1)
    }
    st.indices.push(base, base + 1, base + 2)
  }

  /**
   * Sweep a cross-section along points. prof lists [half width, height fraction] from bottom to top
   * (mirrored left/right); level k sits at h0 + frac * (top[i] - h0). color(k) colours side band k, the top gets k = last.
   */
  private extrude(pts: Vector3[], lat: Vector3[], prof: Prof, h0: number, top: number[], color: (k: number) => Color3, skip?: (i: number) => boolean) {
    const K = prof.length - 1
    const ring = (i: number, s: number) => prof.map(([w, f]) => pts[i].add(lat[i].scale(s * w)).addInPlaceFromFloats(0, h0 + f * (top[i] - h0), 0))
    const dead = (i: number) => i < 0 || i >= pts.length - 1 || !!skip?.(i) || Vector3.DistanceSquared(pts[i], pts[i + 1]) < 0.01
    for (let i = 0; i < pts.length - 1; i++) {
      if (dead(i)) continue
      const j = i + 1
      const [li, ri, lj, rj] = [ring(i, -1), ring(i, 1), ring(j, -1), ring(j, 1)]
      const fwd = pts[j].subtract(pts[i])
      const startCap = dead(i - 1)
      const endCap = dead(j)
      for (let k = 0; k < K; k++) {
        const c = color(k)
        this.face(ri[k], rj[k], rj[k + 1], ri[k + 1], c, lat[i])
        this.face(li[k], lj[k], lj[k + 1], li[k + 1], c, lat[i].negate())
        if (startCap) this.face(li[k], ri[k], ri[k + 1], li[k + 1], c, fwd.negate())
        if (endCap) this.face(lj[k], rj[k], rj[k + 1], lj[k + 1], c, fwd)
      }
      this.face(li[K], lj[K], rj[K], ri[K], color(K), UP)
    }
  }

  // ---------- the road network ----------

  /** Collect this road and every other road (or side road about to be built) near the section, as segments. */
  private neighbours() {
    const own = this.sec.road
    const mid = this.sec.samples[this.sec.samples.length >> 1].pos
    const near = (p: Vector3) => Vector3.DistanceSquared(p, mid) < 260 * 260
    const segs = (ss: Sample[]) => {
      const out: Seg[] = []
      for (let i = 0; i + 1 < ss.length; i++) {
        const [a, b] = [(ss[i].flat ?? ss[i]).pos, (ss[i + 1].flat ?? ss[i + 1]).pos]
        if (near(a) || near(b)) out.push([a, b])
      }
      return out
    }
    this.mine = segs(own.samples)
    this.others = own.road.paths.filter((p) => p !== own).flatMap((p) => segs(p.samples))
    // Side roads run straight for their first 150 m, so ones not built yet are rays from the mouth.
    for (const j of own.junctions) {
      if (j.child) continue
      const p = own.sample(j.index)
      const a = p.pos.add(p.right.scale(j.side * HALF_WIDTH))
      if (near(a)) this.others.push([a, a.add(p.right.scale(j.side * 160))])
    }
    for (const side of [-1, 1]) this.lim[side] = this.sec.samples.map((p) => this.ownLimit(p, side))
  }

  /** Distance from (x, z) to the nearest of some road segments. */
  private dist(segs: Seg[], x: number, z: number) {
    let m = Infinity
    for (const [a, b] of segs) {
      const abx = b.x - a.x
      const abz = b.z - a.z
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1)))
      const dx = a.x + abx * t - x
      const dz = a.z + abz * t - z
      m = Math.min(m, dx * dx + dz * dz)
    }
    return Math.sqrt(m)
  }

  private otherDist(p: Vector3) {
    return this.dist(this.others, p.x, p.z)
  }

  /** How far out from this sample the ground is closer to this road than any other (neighbouring roads' fields meet on the bisector). */
  private ownLimit(p: Sample, side: number) {
    if (!this.others.length) return Infinity
    const lead = (d: number) => this.dist(this.others, p.pos.x + p.right.x * side * d, p.pos.z + p.right.z * side * d) - d
    let lo = 0
    for (const d of [4, 7, 9.5, ...COLS]) {
      if (lead(d) >= 0) {
        lo = d
        continue
      }
      let hi = d
      for (let k = 0; k < 8; k++) {
        const m = (lo + hi) / 2
        if (lead(m) >= 0) lo = m
        else hi = m
      }
      return lo
    }
    return Infinity
  }

  // ---------- terrain ----------

  /** Ground height: flat near any road, rising into gentle hills further out (world-space, so sections agree). */
  private height(x: number, z: number) {
    const ramp = smooth(24, 85, Math.min(this.dist(this.mine, x, z), this.dist(this.others, x, z)))
    if (ramp === 0) return -0.06
    const s = this.sec.road.road.seed % 1000
    return -0.06 + ramp * (15 * noise(x / 150, z / 150, s) + 6 * noise(x / 60 + 3.7, z / 60 - 8.1, s + 1))
  }

  /** Terrain points for one side; columns are pulled in on the inside of tight bends so they never fold. */
  private grid(side: 1 | -1): Grid {
    const { samples, road, index } = this.sec
    const lift = (index % 4) * 0.004 // keeps overlapping sections (tight bends, circuits) from z-fighting; stays under any road
    const dmax: number[] = []
    const edge: number[] = []
    const g = this.rows.map((i) => {
      const p = samples[i]
      let kIn = 0
      for (let j = -6; j <= 6; j++) kIn = Math.max(kIn, road.sample(index * PER + i + j).curvature * side)
      const bend = kIn > 0 ? Math.max(COLS[1], 0.7 / kIn) : Infinity
      const own = this.lim[side][i]
      dmax.push(Math.min(bend, own))
      edge.push(own < bend && own > EDGE + 2 && own < COLS[LAST] ? own : NaN)
      return COLS.map((d) => {
        const q = p.pos.add(p.right.scale(side * Math.min(d, dmax[dmax.length - 1])))
        q.y += this.height(q.x, q.z) + lift
        return q
      })
    })
    return Object.assign(g, { dmax, edge })
  }

  /** Bilinear point on the grid at fractional row / column; undefined where that ground belongs to another road. */
  private gp(g: Grid, rf: number, cf: number): Vector3 | undefined {
    const r0 = Math.max(0, Math.min(Math.floor(rf), g.length - 2))
    const c0 = Math.max(0, Math.min(Math.floor(cf), LAST - 1))
    const u = Math.min(1, Math.max(0, rf - r0))
    const v = Math.min(1, Math.max(0, cf - c0))
    if (COLS[c0] + (COLS[c0 + 1] - COLS[c0]) * v > Math.min(g.dmax[r0], g.dmax[r0 + 1]) - 1.5) return undefined
    const a = Vector3.Lerp(g[r0][c0], g[r0][c0 + 1], v)
    const b = Vector3.Lerp(g[r0 + 1][c0], g[r0 + 1][c0 + 1], v)
    return Vector3.Lerp(a, b, u)
  }

  /** Yaw that turns a prop's +z towards the road at a grid row. */
  private yaw(rf: number, side: number) {
    const right = this.sec.samples[this.rows[Math.max(0, Math.min(this.rows.length - 1, Math.round(rf)))]].right
    return Math.atan2(-side * right.x, -side * right.z)
  }

  private terrain(g: Grid, blocks: [number, number][], bands: number[], fields: Field[][]) {
    const dmax = g.dmax
    blocks.forEach(([b0, b1], k) => {
      for (let rr = b0; rr < b1; rr++) {
        for (let c = 0; c < LAST; c++) {
          if (COLS[c] >= dmax[rr] && COLS[c] >= dmax[rr + 1]) break // handed over to a neighbouring road
          const band = bands.findIndex((b) => b > c) - 1
          const f = fields[k][band]
          const base = rr % 2 ? f.c.scale(1 - f.stripe) : f.c
          const [a, b, cc, d] = [g[rr][c], g[rr + 1][c], g[rr + 1][c + 1], g[rr][c + 1]]
          if ((rr + c) % 2) {
            this.tri(a, b, cc, this.jit(base, 0.035))
            this.tri(a, cc, d, this.jit(base, 0.035))
          } else {
            this.tri(a, b, d, this.jit(base, 0.035))
            this.tri(b, cc, d, this.jit(base, 0.035))
          }
        }
      }
    })
  }

  private hedgeColor = (k: number) => this.jit(HEDGE[k], 0.1)

  /** Lumpy hedge tops. */
  private hedgeTops(n: number, lo = 1.3) {
    return Array.from({ length: n }, () => lo + this.r() * 0.55)
  }

  /** Hedgerow following a terrain column between two rows. */
  private fieldHedge(g: Grid, side: number, b0: number, b1: number, c: number) {
    const pts: Vector3[] = []
    const lat: Vector3[] = []
    for (let rr = b0; rr <= b1; rr++) {
      lat.push(this.sec.samples[this.rows[rr]].right.scale(side))
      pts.push(g[rr][c].add(lat[lat.length - 1].scale((this.r() - 0.5) * 0.8)))
    }
    const gap = this.r() < 0.4 ? Math.floor(this.r() * (pts.length - 1)) : -1
    const dmax = g.dmax
    const cut = (i: number) => i === gap || COLS[c] > dmax[b0 + i] || COLS[c] > dmax[b0 + i + 1]
    this.extrude(pts, lat, HEDGE_PROF, -0.5, this.hedgeTops(pts.length, 1.5), this.hedgeColor, this.offRoad(pts, cut))
  }

  /** Skip hedge segments that would cross another road or stand on its verge (junctions, tight bends, circuits). */
  private offRoad(pts: Vector3[], skip: (i: number) => boolean = () => false) {
    const road = this.sec.road
    const blocked = pts.map((p) => !road.isClear(p.x, p.z, 1, 1) || this.otherDist(p) < EDGE)
    return (i: number) => skip(i) || blocked[i] || blocked[i + 1]
  }

  /** Hedgerow just inside where a neighbouring road's fields take over (they meet on a diagonal at junctions). */
  private boundaryHedge(g: Grid, side: number) {
    let pts: Vector3[] = []
    const flush = () => {
      if (pts.length > 1) {
        const lat = pts.map((_, i) => {
          const dir = pts[Math.min(i + 1, pts.length - 1)].subtract(pts[Math.max(i - 1, 0)])
          return new Vector3(dir.z, 0, -dir.x).normalize()
        })
        this.extrude(pts, lat, HEDGE_PROF, -0.5, this.hedgeTops(pts.length, 1.5), this.hedgeColor, this.offRoad(pts))
      }
      pts = []
    }
    g.edge.forEach((e, rr) => {
      if (Number.isNaN(e)) return flush()
      const p = this.sec.samples[this.rows[rr]]
      const q = p.pos.add(p.right.scale(side * (e - 1)))
      q.y += this.height(q.x, q.z)
      pts.push(q)
    })
    flush()
  }

  /** Hedgerow running away from the road along a terrain row. */
  private crossHedge(g: Grid, rr: number) {
    const t = this.sec.samples[this.rows[rr]].tangent
    const lat = g[rr].map(() => t)
    this.extrude(g[rr], lat, HEDGE_PROF, -0.5, this.hedgeTops(lat.length, 1.5), this.hedgeColor, this.offRoad(g[rr]))
  }

  // ---------- roadside ----------

  private verge(side: 1 | -1, village: boolean) {
    // Bands with per-segment colour jitter, for a faceted, mown look. Each edge stops where the ground
    // becomes a neighbouring road's, so verges open into a side road's mouth and meet its verges on a mitre.
    const lim = this.lim[side]
    const band = (d0: number, d1: number, h: number, c: Color3, a: number) => {
      for (let i = 0; i < this.sec.samples.length - 1; i++) {
        const [e0, e1] = [Math.max(d0, Math.min(d1, lim[i])), Math.max(d0, Math.min(d1, lim[i + 1]))]
        if (e0 === d0 && e1 === d0) continue
        const st = this.st
        st.quad(st.point(i, side * d0, h), st.point(i + 1, side * d0, h), st.point(i + 1, side * e1, h), st.point(i, side * e0, h), UP, this.jit(c, a))
      }
    }
    if (village) {
      band(HALF_WIDTH, HALF_WIDTH + 0.25, 0.03, KERB, 0.02)
      band(HALF_WIDTH + 0.25, HALF_WIDTH + 2.6, 0.02, PAVEMENT, 0.03)
      band(HALF_WIDTH + 2.6, EDGE, 0.01, VERGE, 0.04)
    } else {
      band(HALF_WIDTH, HALF_WIDTH + 0.7, 0.01, VERGE_EDGE, 0.04)
      band(HALF_WIDTH + 0.7, EDGE, 0.01, VERGE, 0.04)
    }
    // Wildflowers and grass tufts; cow parsley along the hedge foot.
    const { samples } = this.sec
    const r = this.r
    const stem = hex('#5d8a34')
    for (let k = 0; k < 110; k++) {
      const i = Math.floor(r() * (samples.length - 1))
      const p = samples[i]
      const kind = k < 18 ? 'parsley' : k < 60 ? 'flower' : 'tuft'
      const near = village ? HALF_WIDTH + 2.8 : HALF_WIDTH + 0.9
      const d = kind === 'parsley' ? EDGE - 0.2 - r() * 0.5 : near + r() * (EDGE - near - 0.3)
      if (this.mask[i] || d > Math.min(lim[i], lim[i + 1]) - 0.3) continue
      const base = Vector3.Lerp(p.pos, samples[i + 1].pos, r()).addInPlace(p.right.scale(side * d))
      const at = (w: number, h: number) => base.add(p.right.scale(w)).addInPlaceFromFloats(0, h, 0)
      if (kind === 'tuft') {
        const col = this.jit(stem, 0.2)
        for (const x of [-0.1, 0, 0.1]) this.tri(at(x - 0.035, 0), at(x + 0.035, 0), at(x * 2.2 + (r() - 0.5) * 0.1, 0.22 + r() * 0.3), col, UP)
        continue
      }
      const big = kind === 'parsley'
      const h = big ? 0.55 + r() * 0.35 : 0.18 + r() * 0.22
      const col = big ? FLOWERS[0] : FLOWERS[1 + (Math.floor((i + side) / 7) % 4)]
      for (const [x, y] of big ? [[-0.12, -0.06], [0.1, 0], [0, 0.07]] : [[0, 0]]) this.tri(at(x - 0.07, h + y + 0.07), at(x + 0.07, h + y + 0.07), at(x, h + y), col, UP)
      if (big) this.tri(at(-0.02, 0), at(0.02, 0), at(0, h), stem, UP)
    }
  }

  /** Hedge, dry-stone wall, post-and-rail fence or brick garden wall between samples s0..s1. Returns its depth. */
  private barrier(side: 1 | -1, s0: number, s1: number, village: boolean, skip: (i: number) => boolean): number {
    const r = this.r
    const kind = village ? ['brick', 'brick', 'hedge', 'stone'][Math.floor(r() * 4)] : ['hedge', 'hedge', 'stone', 'fence'][Math.floor(r() * 4)]
    const smp = this.sec.samples.slice(s0, s1 + 1)
    const line = (d: number, sub = 1) => {
      const pts: Vector3[] = []
      const lat: Vector3[] = []
      for (let i = 0; i < smp.length - 1; i++) {
        for (let k = 0; k < sub; k++) {
          const t = k / sub
          pts.push(Vector3.Lerp(smp[i].pos, smp[i + 1].pos, t).addInPlace(smp[i].right.scale(side * d)))
          lat.push(smp[i].right.scale(side))
        }
      }
      const last = smp[smp.length - 1]
      pts.push(last.pos.add(last.right.scale(side * d)))
      lat.push(last.right.scale(side))
      return { pts, lat, skip: this.offRoad(pts, (i: number) => skip(s0 + Math.floor(i / sub))) }
    }
    if (kind === 'hedge') {
      const l = line(EDGE + 0.9, 2)
      l.pts.forEach((p, i) => p.addInPlace(l.lat[i].scale(r() * 0.2)))
      this.extrude(l.pts, l.lat, HEDGE_PROF, -0.1, this.hedgeTops(l.pts.length), this.hedgeColor, l.skip)
      // hawthorn and dog-rose flowers on the road-facing side
      for (let k = 0; k < 40; k++) {
        const i = Math.floor(r() * (l.pts.length - 1))
        if (l.skip(i)) continue
        const p = Vector3.Lerp(l.pts[i], l.pts[i + 1], r()).addInPlace(l.lat[i].scale(-0.92)).addInPlaceFromFloats(0, 0.35 + r() * 0.75, 0)
        const t = l.pts[i + 1].subtract(l.pts[i]).normalize().scale(0.09)
        const col = FLOWERS[k % 3 ? 3 : 4]
        this.tri(p.subtract(t), p.add(t), p.addInPlaceFromFloats(0, 0.13, 0), col, l.lat[i].negate())
      }
      return 1.8
    }
    if (kind === 'stone') {
      // Dry-stone wall: rough courses, then a zigzag of upright coping stones.
      const l = line(EDGE + 0.4, 4)
      const tops = l.pts.map((_, i) => (i % 2 ? 0.98 : 0.84) + r() * 0.08)
      this.extrude(l.pts, l.lat, [[0.4, 0], [0.36, 0.45], [0.3, 0.8], [0.22, 1]], -0.05, tops, (k) => this.jit(STONE, 0.16).scale([0.86, 0.97, 1.02, 1.1][k]), l.skip)
      return 0.8
    }
    if (kind === 'brick') {
      const l = line(EDGE + 0.25, 1)
      this.extrude(l.pts, l.lat, slab(0.18), -0.05, l.pts.map(() => 0.8), () => this.jit(BRICK, 0.06), l.skip)
      this.extrude(l.pts, l.lat, [[0.24, 0], [0.22, 1]], 0.8, l.pts.map(() => 0.93), () => this.jit(COPING, 0.04), l.skip)
      return 0.5
    }
    // post-and-rail fence
    const l = line(EDGE + 0.2, 1)
    for (const [h0, h1] of [[0.42, 0.54], [0.86, 0.98]]) this.extrude(l.pts, l.lat, slab(0.035), h0, l.pts.map(() => h1), () => this.jit(WOOD, 0.08), l.skip)
    l.pts.forEach((p, i) => {
      if (l.skip(i) && l.skip(i - 1)) return
      const t = smp[Math.min(i, smp.length - 1)].tangent.scale(0.08)
      this.extrude([p.subtract(t), p.add(t)], [l.lat[i], l.lat[i]], [[0.08, 0], [0.07, 1]], -0.05, [1.15, 1.15], () => this.jit(WOOD, 0.1))
    })
    return 0.4
  }

  /** Telegraph poles on one side every 42 m, with sagging wires between them. */
  private poles(side: 1 | -1) {
    const { samples, road, index } = this.sec
    const d = side * (EDGE + 3.4)
    const foot = (gi: number) => {
      const p = road.sample(gi)
      const q = p.flat ?? p
      const at = q.pos.add(q.right.scale(d))
      return { at, right: q.right, ok: road.isClear(at.x, at.z, 0.5, 1) && this.otherDist(at) > EDGE + 1 }
    }
    for (let i = 0; i < samples.length - 1; i++) {
      const gi = index * PER + i
      if (gi % 14) continue
      const a = foot(gi)
      if (!a.ok) continue
      place(this.props!.pole, this.sec.root, a.at.add(new Vector3(0, -0.05, 0)), Math.atan2(-a.right.z, a.right.x))
      const b = foot(gi + 14)
      if (!b.ok) continue
      for (const x of [-0.75, 0.75]) {
        const p0 = a.at.add(a.right.scale(x)).addInPlaceFromFloats(0, 7.57, 0)
        const p1 = b.at.add(b.right.scale(x)).addInPlaceFromFloats(0, 7.57, 0)
        const mid = Vector3.Lerp(p0, p1, 0.5).addInPlaceFromFloats(0, -0.6, 0)
        this.extrude([p0, mid, p1], [a.right, a.right, a.right], slab(0.02), 0, [0.04, 0.04, 0.04], () => WIRE)
      }
    }
  }

  // ---------- props ----------

  /** Place a prop on the ground at p if it is clear of every road. */
  private drop(src: Mesh, p: Vector3 | undefined, yaw: number, scale: number, radius: number, sink = 0.08) {
    if (!p || !this.sec.road.isClear(p.x, p.z, radius) || this.otherDist(p) < EDGE + radius * 0.6) return
    place(src, this.sec.root, p.add(new Vector3(0, -sink, 0)), yaw, scale)
  }

  private tree(p: Vector3 | undefined, kind?: 'oak') {
    const props = this.props!
    const r = this.r()
    const src = kind || r < 0.38 ? props.oak : r < 0.62 ? props.lime : r < 0.8 ? props.ash : r < 0.9 ? props.poplar : props.conifer
    this.drop(src, p, this.r() * 6.28, 0.8 + this.r() * 0.45, 3, 0.3)
  }

  /** Place facing the road. */
  private putAt(src: Mesh, p: Vector3, right: Vector3, side: number, scale = 1) {
    if (this.otherDist(p) < EDGE + 1) return // would stand on a side road's verge
    place(src, this.sec.root, p, Math.atan2(-side * right.x, -side * right.z), scale)
  }

  /** Cottages behind front gardens, trees behind them, and perhaps the church. */
  private village(g: Grid, side: 1 | -1, church: boolean) {
    const props = this.props!
    const r = this.r
    const R = this.rows.length - 1
    const colOf = (d: number) => {
      const c = COLS.findIndex((x) => x > d) - 1
      return c + (d - COLS[c]) / (COLS[c + 1] - COLS[c])
    }
    if (church) {
      const p = this.gp(g, R / 2, colOf(EDGE + 23))
      this.drop(props.church, p, this.yaw(R / 2, side), 1, 15, 0.4)
      for (const [dr, dc] of [[-4.5, 0.6], [4.6, 0.4], [-3.5, 2], [3, 2.3], [0, 3.2]]) this.tree(this.gp(g, R / 2 + dr, colOf(EDGE + 23) + dc))
      this.drop(props.conifer, this.gp(g, R / 2 - 3, colOf(EDGE + 10)), 0, 0.8, 2)
      this.drop(props.conifer, this.gp(g, R / 2 + 3.4, colOf(EDGE + 10)), 0, 0.75, 2)
    }
    const cottages = [props.cottageA, props.cottageB, props.cottageC]
    for (let rr = 0.8; rr < R - 0.8; ) {
      if (church && Math.abs(rr - R / 2) < 6.5) {
        rr += 1
        continue
      }
      if (r() < 0.82) {
        const d = EDGE + 5.4 + r() * 2.2
        this.drop(cottages[Math.floor(r() * 3)], this.gp(g, rr, colOf(d)), this.yaw(rr, side), 1, 4.5, 0.05)
        if (r() < 0.7) this.drop(r() < 0.5 ? props.shrub : props.bush, this.gp(g, rr + 1.4, colOf(EDGE + 1.6)), r() * 6, 0.8 + r() * 0.4, 1)
        this.tree(this.gp(g, rr + (r() - 0.5) * 2, colOf(d + 9 + r() * 8)))
        rr += 2.4 + r() * 1.2
      } else {
        this.tree(this.gp(g, rr, colOf(EDGE + 5 + r() * 4)))
        rr += 1.6
      }
    }
  }
}
