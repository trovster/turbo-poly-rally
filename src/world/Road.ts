import { Color3, InstancedMesh, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from '@babylonjs/core'
import { type Environment, box, hex, makeProp, place } from './Environment'

export const HALF_WIDTH = 7
export const STEP = 3
export const JUMP_HEIGHT = 3.6
export const JUMP_LENGTH = 18
export const PER_SECTION = 40 // 120 m per section
const AHEAD = 6
const BEHIND = 2
const STUB = 4 // sections built down a side road you haven't taken (yet)
const MOUTH = 2 // samples either side of a junction's centre left open
const KEEP = 450 // metres: sections of roads you've left are kept this close to the car
const MAX_BACK = 3000 // samples (9 km) of the road behind you that you can still drive back along
const DEPTH = 3 // roads you can retrace back through (each joined to the one before at a junction)
const GRID = 32 // metres: cell size of the sample index used for clearance checks
const cellKey = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768)

/** mulberry32: small seeded PRNG so a road can be reproduced from its seed. */
export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Sample {
  s: number
  pos: Vector3
  tangent: Vector3
  right: Vector3
  up: Vector3
  /** horizontal curvature, positive = bending right */
  curvature: number
  /** optional marker for special pieces: 'boost', 'jump', 'loop', 'junction' */
  feature?: string
  /** Height of a take-off ramp above the ordinary road surface. */
  ramp?: number
  /** boost pads: the lane with the chevrons, -1 left (default) or 1 right */
  lane?: -1 | 1
  /** junction mouth on this side of the road: -1 left, 1 right, 2 both */
  junction?: -1 | 1 | 2
  /** for loop samples: the ground-level stand-in that scenery decorates around */
  flat?: Sample
}

export interface Pickup {
  node: InstancedMesh
  taken: boolean
  kind: 'boost' | 'repair' | 'ghost'
}

export interface Section {
  index: number
  samples: Sample[]
  root: TransformNode
  rand: () => number
  /** the road this section belongs to: sample(), samples, seed, isClear() */
  road: Path
  pickups: Pickup[]
}

/** A side road leaving `path` at distance s, on one side. */
export interface Junction {
  s: number
  index: number
  side: -1 | 1
  child?: Path
}

export interface RoadOptions {
  /** boost pads, power-ups and loop-the-loops */
  crazy?: boolean
  damage?: boolean
  /** a closed, pre-built circuit (from the track designer) instead of the endless road */
  circuit?: Sample[]
  /** side roads at junctions (endless road only; default true) */
  junctions?: boolean
  /** the road also carries on behind the start, so you can turn round and drive the other way */
  behind?: boolean
}

/** Where a road's start joins another road: a side road's junction on its parent, or the start of the road behind you. */
export interface Link {
  path: Path
  /** global sample index on `path` */
  index: number
}

interface Step {
  yaw: number
  pitch: number
  curvature: number
  lateral: number
  feature?: string
  ramp?: number
  lane?: -1 | 1
  junction?: -1 | 1 | 2
  centre?: boolean
}

const LOOP_STEPS = 32 // ≈ 96 m around, radius ≈ 15 m
const LOOP_SHIFT = 16 // sideways drift so the exit clears the entry

/** Steps for a loop-the-loop on a straight heading `yaw`. */
export function loopSteps(yaw: number): Step[] {
  const L = (t: number) => LOOP_SHIFT * (t - Math.sin(2 * Math.PI * t) / (2 * Math.PI))
  const steps: Step[] = []
  for (let i = 1; i <= LOOP_STEPS; i++) {
    const t = i / LOOP_STEPS
    steps.push({ yaw, pitch: 2 * Math.PI * t, curvature: 0, lateral: L(t) - L(t - 1 / LOOP_STEPS), feature: i < LOOP_STEPS ? 'loop' : undefined })
  }
  return steps
}

/**
 * Endless gentle bends. The heading wanders within ±~50° of `base` so a road never folds back on itself;
 * side roads start at right angles with their own base, so neighbouring roads head apart.
 */
export class RandomTrack {
  yaw: number
  base: number
  k = 0
  target = 0
  left = 150
  rand: () => number
  crazy: boolean
  junctions: boolean
  /** which junction sides the scenery allows here: returns the subset of -1 / 1 */
  allow: (sides: (-1 | 1)[]) => (-1 | 1)[] = (sides) => sides
  private script: Step[] = []
  private untilFeature = 240
  private untilJunction: number

  constructor(rand: () => number, crazy = false, yaw = 0, junctions = false, firstJunction = 350) {
    this.rand = rand
    this.crazy = crazy
    this.yaw = this.base = yaw
    this.junctions = junctions
    this.untilJunction = firstJunction
  }

  next(): Step {
    const scripted = this.script.shift()
    if (scripted) return scripted
    if (this.crazy) this.untilFeature -= STEP
    if (this.junctions) this.untilJunction -= STEP
    const junction = this.junctions && this.untilJunction <= 0
    if (junction || (this.crazy && this.untilFeature <= 0)) {
      // Straighten out first, then lay the junction / boost pad / loop.
      this.target = 0
      this.left = Infinity
      if (this.k === 0) {
        if (junction) {
          this.queueJunction()
          this.untilJunction = 450 + this.rand() * 450
        } else {
          this.queueFeature()
          this.untilFeature = 300 + this.rand() * 400
        }
        this.left = 0
        return this.script.shift()!
      }
    }
    this.left -= STEP
    const rel = this.yaw - this.base
    if (this.left <= 0) {
      const r = this.rand
      this.left = 40 + r() * 140
      const sign = rel > 0.45 ? -1 : rel < -0.45 ? 1 : r() < 0.5 ? -1 : 1
      this.target = r() < 0.3 && Math.abs(rel) < 0.45 ? 0 : sign * (1 / 260 + r() * (1 / 85 - 1 / 260))
    }
    if (Math.abs(rel) > 0.85) this.target = -Math.sign(rel) / 90
    const maxDk = STEP / 3200
    this.k += Math.max(-maxDk, Math.min(maxDk, this.target - this.k))
    this.yaw += this.k * STEP
    return { yaw: this.yaw, pitch: 0, curvature: this.k, lateral: 0 }
  }

  private straight(n: number, extra: Partial<Step> = {}) {
    for (let i = 0; i < n; i++) this.script.push({ yaw: this.yaw, pitch: 0, curvature: 0, lateral: 0, ...extra })
  }

  private queueFeature() {
    this.straight(6)
    this.straight(5, { feature: 'boost', lane: this.rand() < 0.5 ? -1 : 1 })
    this.straight(5)
    const stunt = this.rand()
    if (stunt < 0.45) {
      this.script.push(...loopSteps(this.yaw))
      this.straight(10)
    } else if (stunt < 0.9) {
      for (let i = 0; i <= JUMP_LENGTH / STEP; i++) this.straight(1, { feature: 'jump', ramp: JUMP_HEIGHT * i * STEP / JUMP_LENGTH })
      this.straight(24, { feature: 'jump' }) // reserve the landing zone before the next bend, junction or gate
    }
  }

  /** A T-junction to the left or right, or a crossroads. */
  private queueJunction() {
    const r = this.rand()
    const sides = this.allow(r < 0.38 ? [-1] : r < 0.76 ? [1] : [-1, 1])
    this.straight(6)
    if (!sides.length) return
    const junction: -1 | 1 | 2 = sides.length === 2 ? 2 : sides[0]
    for (let i = -MOUTH; i <= MOUTH; i++) this.straight(1, { feature: 'junction', junction, centre: i === 0 })
    this.straight(6)
  }
}

/** Builds one vertex-coloured mesh out of strips laid along a section's samples. */
export class Strips {
  samples: Sample[]
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  indices: number[] = []
  private ramps: boolean
  constructor(samples: Sample[], ramps = false) {
    this.samples = samples
    this.ramps = ramps
  }

  point(i: number, d: number, h: number): Vector3 {
    const p = this.samples[i]
    return p.pos.add(p.right.scale(d)).addInPlace(p.up.scale(h + (this.ramps ? p.ramp ?? 0 : 0)))
  }

  quad(a: Vector3, b: Vector3, c: Vector3, e: Vector3, n: Vector3, color: Color3) {
    const base = this.positions.length / 3
    for (const v of [a, b, c, e]) {
      this.positions.push(v.x, v.y, v.z)
      this.normals.push(n.x, n.y, n.z)
      this.colors.push(color.r, color.g, color.b, 1)
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  /** Flat band from lateral offset d0 to d1 at height h. dash = [on, period] in samples. */
  flat(d0: number, d1: number, h: number, color: Color3, dash?: [number, number], skip?: (i: number) => boolean) {
    for (let i = 0; i < this.samples.length - 1; i++) {
      if (dash && Math.round(this.samples[i].s / STEP) % dash[1] >= dash[0]) continue
      if (skip?.(i)) continue
      // Loops are lit as if flat so the underside of the curl doesn't go black.
      const n = this.samples[i].feature === 'loop' ? Vector3.UpReadOnly : this.samples[i].up
      this.quad(this.point(i, d0, h), this.point(i + 1, d0, h), this.point(i + 1, d1, h), this.point(i, d1, h), n, color)
    }
  }

  /** Vertical face at lateral offset d, facing outward (+1 = towards +right). */
  wall(d: number, h0: number, h1: number, color: Color3, facing: 1 | -1) {
    for (let i = 0; i < this.samples.length - 1; i++) {
      const n = this.samples[i].right.scale(facing)
      this.quad(this.point(i, d, h0), this.point(i + 1, d, h0), this.point(i + 1, d, h1), this.point(i, d, h1), n, color)
    }
  }

  /** Raised box strip (kerb, wall, pavement edge): top plus both sides. */
  box(d0: number, d1: number, h0: number, h1: number, color: Color3, sideColor = color) {
    this.flat(d0, d1, h1, color)
    this.wall(d0, h0, h1, sideColor, -1)
    this.wall(d1, h0, h1, sideColor, 1)
  }

  build(name: string, scene: Scene, material: StandardMaterial, parent: TransformNode): Mesh {
    const mesh = new Mesh(name, scene)
    const vd = new VertexData()
    vd.positions = this.positions
    vd.normals = this.normals
    vd.colors = this.colors
    vd.indices = this.indices
    vd.applyToMesh(mesh)
    mesh.material = material
    mesh.parent = parent
    mesh.isPickable = false
    mesh.freezeWorldMatrix()
    return mesh
  }
}

/** One road: the endless road, a side road, or a closed circuit. Sections hang off it. */
export class Path {
  road: Road
  seed: number
  source?: RandomTrack
  samples: Sample[] = []
  base = 0 // global index of samples[0]
  /** sample count of a closed circuit (0 for an endless road) */
  closed = 0
  step = STEP
  sections = new Map<number, Section>()
  junctions: Junction[] = []
  /** true for side roads (they start with give-way lines) */
  branch = false
  /** where this road's start joins another, so you can drive back onto it */
  link?: Link
  private pos: Vector3
  private yaw0: number
  private loopRun: Sample[] = []

  constructor(road: Road, seed: number, start: Vector3, yaw: number, options: { circuit?: Sample[]; crazy?: boolean; junctions?: boolean; firstJunction?: number }) {
    this.road = road
    this.seed = seed
    this.pos = start.clone()
    this.yaw0 = yaw
    if (options.circuit) {
      this.samples = options.circuit
      this.closed = options.circuit.length
      this.step = options.circuit[1].s - options.circuit[0].s
    } else {
      this.source = new RandomTrack(rng(seed), options.crazy, yaw, options.junctions, options.firstJunction)
      // The centre of a queued junction will be 6 + MOUTH samples on from here.
      this.source.allow = (sides) => sides.filter((side) => road.env.allowJunction?.(this, this.end + 6 + MOUTH, side) ?? true)
    }
  }

  /** Total length of a closed circuit (Infinity for an endless road). */
  get length() {
    return this.closed ? this.closed * this.step : Infinity
  }

  get minS() {
    return this.closed ? -Infinity : this.samples[0].s
  }

  /** Global index one past the last generated sample. */
  get end() {
    return this.base + this.samples.length
  }

  generate(count: number) {
    for (let n = 0; n < count; n++) {
      const g: Step = this.samples.length ? this.source!.next() : { yaw: this.yaw0, pitch: 0, curvature: 0, lateral: 0 }
      const cp = Math.cos(g.pitch)
      const tangent = new Vector3(Math.sin(g.yaw) * cp, Math.sin(g.pitch), Math.cos(g.yaw) * cp)
      const right = new Vector3(Math.cos(g.yaw), 0, -Math.sin(g.yaw))
      const up = Vector3.Cross(tangent, right).normalize()
      const last = this.samples[this.samples.length - 1]
      if (last) this.pos.addInPlace(last.tangent.add(tangent).scale(STEP / 2)).addInPlace(right.scale(g.lateral))
      const s = last ? last.s + STEP : 0
      const sample: Sample = { s, pos: this.pos.clone(), tangent, right, up, curvature: g.curvature, feature: g.feature, ramp: g.ramp, lane: g.lane, junction: g.junction }
      if (g.centre && g.junction) {
        for (const side of g.junction === 2 ? ([-1, 1] as const) : [g.junction]) this.junctions.push({ s, index: this.end, side })
      }
      if (g.feature === 'loop') this.loopRun.push(sample)
      else if (this.loopRun.length) {
        flattenLoop(this.samples[this.samples.length - this.loopRun.length - 1], this.loopRun, sample)
        this.loopRun = []
      }
      this.samples.push(sample)
      this.road.index(sample, true)
    }
  }

  /** First section index whose samples all still exist. */
  get firstSection() {
    return this.closed ? -Infinity : Math.ceil(this.base / PER_SECTION)
  }

  sample(globalIndex: number): Sample {
    if (this.closed) return this.samples[((globalIndex % this.closed) + this.closed) % this.closed]
    return this.samples[Math.max(0, Math.min(this.samples.length - 1, globalIndex - this.base))]
  }

  /** Interpolated road frame at distance s along the centre line (carried on straight past the ends). */
  frameAt(s: number) {
    const f = s / this.step
    const i = Math.floor(f)
    const a = this.sample(i)
    const b = this.sample(i + 1)
    const t = Math.max(0, Math.min(1, f - i))
    const tangent = Vector3.Lerp(a.tangent, b.tangent, t).normalize()
    const right = Vector3.Lerp(a.right, b.right, t).normalize()
    const pos = Vector3.Lerp(a.pos, b.pos, t)
    if (a === b) pos.addInPlace(a.tangent.scale(s - a.s))
    return {
      pos,
      tangent,
      right,
      up: Vector3.Cross(tangent, right).normalize(),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      feature: t < 0.5 ? a.feature : b.feature,
      lane: t < 0.5 ? a.lane : b.lane,
      rampHeight: (a.ramp ?? 0) + ((b.ramp ?? 0) - (a.ramp ?? 0)) * t,
    }
  }

  /** Clear of every live road (not just this one). */
  isClear(x: number, z: number, radius: number, margin = 1.5) {
    return this.road.isClear(x, z, radius, margin)
  }

  /** Dispose sections, optionally only those `keep` says no to. */
  prune(keep: (k: number, section: Section) => boolean = () => false) {
    for (const [k, section] of this.sections) {
      if (keep(k, section)) continue
      section.root.dispose()
      this.sections.delete(k)
    }
  }
}

/**
 * The road network: the road you're on (`active`), side roads, and the roads you came along. Roads keep
 * their shape (samples) while you might drive back along them; their sections (meshes) are only built near you.
 */
export class Road {
  scene: Scene
  env: Environment
  seed: number
  crazy: boolean
  damage: boolean
  material: StandardMaterial
  paths: Path[] = []
  active: Path
  private pickupSource?: Mesh
  private repairSource?: Mesh
  private ghostSource?: Mesh
  /** which way along the active road the car is travelling, and where it was last frame */
  private dir = 1
  private lastS = 0
  /** samples of every live road by GRID cell, for clearance checks */
  private grid = new Map<number, Sample[]>()

  constructor(scene: Scene, env: Environment, seed: number, options: RoadOptions = {}) {
    this.scene = scene
    this.env = env
    this.seed = seed
    this.crazy = !!options.crazy
    this.damage = !!options.damage
    this.material = new StandardMaterial('roadMat', scene)
    this.material.specularColor = Color3.Black()
    this.material.backFaceCulling = false
    this.material.freeze()
    const junctions = !options.circuit && options.junctions !== false
    this.active = new Path(this, seed, Vector3.Zero(), 0, { circuit: options.circuit, crazy: this.crazy, junctions })
    this.paths.push(this.active)
    if (options.circuit) for (const p of options.circuit) this.index(p, true)
    else {
      this.active.generate(PER_SECTION * (AHEAD + 2))
      if (options.behind) {
        // The road behind the start: another road heading the other way, joined start to start.
        const back = new Path(this, (Math.imul(seed ^ 0x5bd1e995, 2654435761) >>> 0) % 1e9, Vector3.Zero(), Math.PI, { crazy: this.crazy, junctions })
        back.generate((STUB + 1) * PER_SECTION + 1)
        back.link = { path: this.active, index: 0 }
        this.active.link = { path: back, index: 0 }
        this.paths.push(back)
      }
    }
    this.update(0, undefined, Infinity)
  }

  // The car and traffic drive on the active road.
  get closed() {
    return this.active.closed
  }
  get length() {
    return this.active.length
  }
  get step() {
    return this.active.step
  }
  /** Where the active road stops: nowhere if its start joins another road. */
  get minS() {
    return this.active.link ? -Infinity : this.active.minS
  }
  get samples() {
    return this.active.samples
  }
  sample(i: number) {
    return this.active.sample(i)
  }
  frameAt(s: number) {
    return this.active.frameAt(s)
  }

  /** Generate the real road through s before placing distant objects on it. */
  generateTo(s: number) {
    const path = this.active
    if (path.closed) return
    const end = Math.ceil(s / path.step) + 2
    if (path.end < end) path.generate(end - path.end)
  }

  /** Add (or remove) a sample in the clearance index. */
  index(p: Sample, add: boolean) {
    const k = cellKey(Math.floor(p.pos.x / GRID), Math.floor(p.pos.z / GRID))
    const cell = this.grid.get(k)
    if (add) {
      if (cell) cell.push(p)
      else this.grid.set(k, [p])
    } else if (cell) {
      const i = cell.indexOf(p)
      if (i >= 0) cell.splice(i, 1)
      if (!cell.length) this.grid.delete(k)
    }
  }

  /** True if a circle of `radius` at world (x, z) stays clear of every road surface (plus margin). */
  isClear(x: number, z: number, radius: number, margin = 1.5) {
    const limit = HALF_WIDTH + margin + radius
    const l2 = limit * limit
    const r = Math.ceil(limit / GRID)
    const ci = Math.floor(x / GRID)
    const cj = Math.floor(z / GRID)
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        for (const p of this.grid.get(cellKey(i, j)) ?? []) {
          const dx = p.pos.x - x
          const dz = p.pos.z - z
          if (dx * dx + dz * dz < l2) return false
        }
      }
    }
    return true
  }

  /** Every live power-up, for collision checks. */
  *pickups() {
    for (const path of this.paths) for (const section of path.sections.values()) yield* section.pickups
  }

  /** Side of the active road that is open into a side road at s: -1, 1, 2 (both) or 0. */
  mouth(s: number) {
    let open = 0
    for (const j of this.active.junctions) {
      if (j.child && Math.abs(j.s - s) < HALF_WIDTH - 0.8) open = open && open !== j.side ? 2 : j.side
    }
    return open
  }

  /**
   * Move the car onto `to`, re-expressing its position and heading in that road's coordinates.
   * `pos` is the car's world position and q a sample of `to` near it.
   */
  private carry(car: CarLike, to: Path, q: Sample, pos: Vector3) {
    const old = this.active.frameAt(car.s)
    const vel = old.tangent.scale(Math.cos(car.psi)).addInPlace(old.right.scale(Math.sin(car.psi)))
    const rel = pos.subtract(q.pos)
    const s = q.s + Vector3.Dot(rel, q.tangent)
    const f = to.frameAt(s)
    car.phi = Math.atan2(Vector3.Dot(car.forward, f.right), Vector3.Dot(car.forward, f.tangent))
    car.psi = Math.atan2(Vector3.Dot(vel, f.right), Vector3.Dot(vel, f.tangent))
    car.s = s
    car.d = Vector3.Dot(pos.subtract(f.pos), f.right)
    this.active = to
    this.lastS = s
  }

  /** If the car has driven into a side road's mouth, carry it over onto that road. Returns true if it switched. */
  branch(car: CarLike) {
    for (const j of this.active.junctions) {
      const c = j.child
      if (!c || Math.abs(j.s - car.s) > HALF_WIDTH + 4) continue
      const p0 = c.sample(0)
      const rel = car.position.subtract(p0.pos)
      if (Vector3.Dot(rel, p0.tangent) < 0.3 || Math.abs(Vector3.Dot(rel, p0.right)) > HALF_WIDTH) continue
      this.carry(car, c, p0, car.position)
      this.dir = 1
      return true
    }
    return false
  }

  /** If the car has driven back off the start of the active road onto the road it joins, carry it over. */
  relink(car: CarLike) {
    const path = this.active
    const link = path.link
    if (!link || path.closed || car.s >= path.minS) return false
    this.carry(car, link.path, link.path.sample(link.index), path.frameAt(car.s).pos.addInPlace(path.frameAt(car.s).right.scale(car.d)))
    return true
  }

  /** Create the side road for a junction (samples only; sections are built as the car approaches). */
  private ensureChild(path: Path, j: Junction) {
    if (j.child) return
    const p = path.sample(j.index)
    const start = p.pos.add(p.right.scale(j.side * HALF_WIDTH))
    const yaw = Math.atan2(p.tangent.x, p.tangent.z) + (j.side * Math.PI) / 2
    // Seeded from the junction, so the same side road comes back if you return to it later.
    const seed = (Math.imul(path.seed ^ Math.imul(j.index + 1, 0x9e3779b1) ^ (j.side + 2), 2654435761) >>> 0) % 1e9
    const child = new Path(this, seed, start, yaw, { crazy: this.crazy, junctions: true, firstJunction: STUB * PER_SECTION * STEP + 150 })
    child.branch = true
    child.link = { path, index: j.index }
    child.generate((STUB + 1) * PER_SECTION + 1)
    j.child = child
    this.paths.push(child)
  }

  /** Forget a road: its sections, its samples, and every reference to it. */
  private drop(path: Path) {
    path.prune()
    for (const p of path.samples) this.index(p, false)
    this.paths = this.paths.filter((p) => p !== path)
    for (const other of this.paths) {
      if (other.link?.path === path) other.link = undefined
      for (const j of other.junctions) if (j.child === path) j.child = undefined
    }
  }

  /** Is a junction's mouth inside a built section of its road? */
  private live(path: Path, j: Junction) {
    return [j.index - 10, j.index + 10].some((i) => path.sections.has(Math.floor(i / PER_SECTION)))
  }

  /**
   * Keep sections around the car on the active road (more of them the way it's heading), build side roads
   * and the road its start joins as the car nears them, and forget roads it can no longer get back to.
   */
  update(s: number, focus?: Vector3, budget = 1) {
    const path = this.active
    const ds = s - this.lastS
    this.lastS = s
    if (Math.abs(ds) > 0.05) this.dir = Math.sign(ds)
    const span = path.step * PER_SECTION
    const current = Math.floor(s / span)
    const count = path.closed ? Math.ceil(path.closed / PER_SECTION) : Infinity
    const wrap = (k: number) => (path.closed ? ((k % count) + count) % count : k)
    if (!path.closed) {
      const need = (current + AHEAD + 2) * PER_SECTION + 1
      if (path.end < need) path.generate(need - path.end)
    }
    const lo = current - (this.dir > 0 ? BEHIND : AHEAD)
    const hi = current + (this.dir > 0 ? AHEAD : BEHIND)
    const first = path.firstSection
    // Nearest first; the car's own section and its neighbours can't wait.
    for (let o = 0; o <= AHEAD; o++) {
      for (const k of o ? [current + o, current - o] : [current]) {
        if (k < lo || k > hi || k < first || path.sections.has(wrap(k))) continue
        if (o > 1 && budget <= 0) continue
        if (o > 1) budget--
        this.build(path, wrap(k))
      }
    }
    const keep = new Set<number>()
    for (let k = Math.max(lo, first); k <= hi; k++) keep.add(wrap(k))
    path.prune((k) => keep.has(k))

    if (!path.closed) {
      // Far behind (in samples, whichever way you're going) the road is forgotten and becomes a dead end.
      const keepFrom = Math.floor((Math.floor(s / path.step) - MAX_BACK) / PER_SECTION) * PER_SECTION
      if (keepFrom > path.base) {
        for (const p of path.samples.splice(0, keepFrom - path.base)) this.index(p, false)
        path.base = keepFrom
        path.link = undefined
        path.junctions = path.junctions.filter((j) => j.index >= keepFrom)
      }
    }

    // Side roads: build their first sections as you approach.
    const children = new Set<Path>()
    for (const j of path.junctions) {
      if (!j.child || !this.live(path, j)) continue
      children.add(j.child)
      for (let k = 0; k < STUB && budget > 0; k++) {
        if (!j.child.sections.has(k)) {
          this.build(j.child, k)
          budget--
        }
      }
    }

    // Heading back towards the start of a road that joins another: build that road on from where they meet,
    // as far as the fog (start to start, straight on; at a junction, both ways along the road you'll come out on).
    const link = path.link
    const linked = new Set<number>()
    const back = (s - path.minS) / span
    if (link && !path.closed && (back < 1 || (this.dir < 0 && back < AHEAD))) {
      const kl = Math.floor(link.index / PER_SECTION)
      const n = this.dir < 0 ? AHEAD - 1 - Math.floor(back) : 1
      const ks = link.path.link?.path === path ? [...Array(n + 1).keys()] : [0, 1, -1, 2, -2].filter((o) => Math.abs(o) <= n).map((o) => kl + o)
      for (const k of ks) {
        if (k < link.path.firstSection) continue
        linked.add(k)
        if (budget > 0 && !link.path.sections.has(k)) {
          this.build(link.path, k)
          budget--
        }
      }
    }

    // Roads you can still drive onto: this one, live side roads, and back along the roads you came by.
    const kept = new Set<Path>()
    const visit = (p: Path) => {
      if (kept.has(p)) return
      kept.add(p)
      for (const j of p.junctions) if (j.child && this.live(p, j)) visit(j.child)
    }
    visit(path)
    for (let a = path, depth = 0; a.link && !kept.has(a.link.path); a = a.link.path) {
      if (depth++ >= DEPTH) {
        a.link = undefined
        break
      }
      visit(a.link.path)
    }
    for (const other of [...this.paths]) if (!kept.has(other)) this.drop(other)

    // Sections of other roads: keep only what's still near the car.
    if (!focus) return
    for (const other of this.paths) {
      if (other === path) continue
      other.prune((k, section) => {
        if ((children.has(other) && k < STUB) || (other === link?.path && linked.has(k))) return true
        const ss = section.samples
        return [ss[0], ss[ss.length >> 1], ss[ss.length - 1]].some((p) => Vector3.DistanceSquared(p.pos, focus) < KEEP * KEEP)
      })
    }
  }

  private build(path: Path, k: number) {
    const start = k * PER_SECTION
    const end = path.closed ? Math.min(start + PER_SECTION, path.closed) : start + PER_SECTION
    const samples: Sample[] = []
    for (let i = start; i <= end; i++) samples.push(path.sample(i))
    // Side roads must exist before scenery is placed, so nothing is put down on them.
    for (const j of path.junctions) if (j.index >= start - 10 && j.index <= end + 10) this.ensureChild(path, j)
    const ground = samples.map((p) => p.flat ?? p)
    const root = new TransformNode('section' + k, this.scene)
    const section: Section = { index: k, samples: ground, root, rand: rng(path.seed * 7919 + k), road: path, pickups: [] }
    const strips = new Strips(samples, true)
    const { asphalt, lines } = this.env.road
    const hw = HALF_WIDTH
    const open = (side: -1 | 1) => (i: number) => [samples[i].junction, samples[i + 1].junction].some((j) => j === side || j === 2)
    strips.flat(-hw, hw, 0, asphalt)
    strips.flat(-hw + 0.4, -hw + 0.7, 0.03, lines, undefined, open(-1))
    strips.flat(hw - 0.7, hw - 0.4, 0.03, lines, undefined, open(1))
    strips.flat(-0.15, 0.15, 0.03, lines, [1, 3])
    if (path.branch && k === 0) {
      // Give-way dashes across the lane that leads back out to the main road.
      const p = (t: number, d: number) => Vector3.Lerp(strips.point(0, d, 0.04), strips.point(1, d, 0.04), t)
      for (let d = 0.6; d < hw - 0.5; d += 1.2) strips.quad(p(0.1, d), p(0.25, d), p(0.25, d + 0.7), p(0.1, d + 0.7), samples[0].up, lines)
    }
    this.features(path, samples, strips, section)
    const elevated = ground.some((p, i) => p !== samples[i] || p.ramp !== undefined)
    const envStrips = elevated ? new Strips(ground) : strips
    this.env.decorate(section, envStrips)
    strips.build('road' + k, this.scene, this.material, root)
    if (elevated) envStrips.build('verge' + k, this.scene, this.material, root)
    path.sections.set(k, section)
  }

  /** Boost-pad stripes, marked take-off ramps, loop walls and floating power-ups. */
  private features(path: Path, samples: Sample[], strips: Strips, section: Section) {
    const yellow = hex('#ffd23f')
    const orange = hex('#ff7a1a')
    const pink = hex('#ff4f8b')
    const white = hex('#fff6ea')
    const hw = HALF_WIDTH
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i]
      const b = samples[i + 1]
      if (a.ramp !== undefined || b.ramp !== undefined) {
        for (const side of [-1, 1]) {
          const d = side * hw
          const topA = strips.point(i, d, 0)
          const topB = strips.point(i + 1, d, 0)
          strips.quad(topA.subtract(a.up.scale(a.ramp ?? 0)), topB.subtract(b.up.scale(b.ramp ?? 0)), topB, topA, a.right.scale(side), orange)
          strips.quad(strips.point(i, d, 0.045), strips.point(i + 1, d, 0.045), strips.point(i + 1, d - side * 0.5, 0.045), strips.point(i, d - side * 0.5, 0.045), a.up, Math.round(a.s / path.step) % 2 ? pink : white)
        }
      }
      if (a.feature === 'boost') {
        // one forward-pointing chevron per sample, alternating colours, in the pad's lane
        const m = -(a.lane ?? -1)
        const p = (t: number, d: number) => Vector3.Lerp(strips.point(i, d * m, 0.04), strips.point(i + 1, d * m, 0.04), t)
        const c = Math.round(a.s / path.step) % 2 ? orange : yellow
        strips.quad(p(-0.3, -6.2), p(0.2, -6.2), p(0.9, -3.5), p(0.4, -3.5), a.up, c)
        strips.quad(p(0.4, -3.5), p(0.9, -3.5), p(0.2, -0.8), p(-0.3, -0.8), a.up, c)
      }
      if (a.feature === 'loop' || b.feature === 'loop') {
        const c = Math.round(a.s / path.step) % 2 ? pink : white
        for (const side of [-1, 1] as const) {
          const d = side * hw
          strips.quad(strips.point(i, d, 0), strips.point(i + 1, d, 0), strips.point(i + 1, d, 1.4), strips.point(i, d, 1.4), a.right.scale(-side), c)
        }
      }
    }
    if (path.closed && section.index === 0) {
      // Chequered start/finish line.
      for (let j = 0; j < 14; j++) {
        for (let row = 0; row < 2; row++) {
          const d0 = -hw + j
          const p = (t: number, d: number) => Vector3.Lerp(strips.point(0, d, 0.05), strips.point(1, d, 0.05), t)
          strips.quad(p(row * 0.33, d0), p(row * 0.33 + 0.33, d0), p(row * 0.33 + 0.33, d0 + 1), p(row * 0.33, d0 + 1), samples[0].up, (j + row) % 2 ? white : hex('#2b2540'))
        }
      }
    }
    // (A circuit's last section can be only a few samples long: no power-ups there.)
    if ((!this.crazy && !this.damage) || section.index === 0 || samples.length < 12) return
    // At most one pickup per section, and most sections have none (previously two every 120 m).
    if (section.rand() > (this.damage ? 0.38 : 0.24)) return
    const i = 4 + Math.floor(section.rand() * (samples.length - 8))
    const p = samples[i]
    if (p.feature) return
    const roll = section.rand()
    const kind: Pickup['kind'] = !this.crazy || (this.damage && roll < 0.45) ? 'repair' : roll < (this.damage ? 0.72 : 0.55) ? 'boost' : 'ghost'
    const d = [-3.5, 3.5][Math.floor(section.rand() * 2)]
    const node = place(this.pickupMesh(kind), section.root, p.pos.add(p.right.scale(d)).addInPlace(p.up.scale(1.3)))
    node.unfreezeWorldMatrix()
    section.pickups.push({ node, taken: false, kind })
  }

  private pickupMesh(kind: Pickup['kind']) {
    if (kind === 'ghost') {
      if (!this.ghostSource) {
        const head = MeshBuilder.CreateSphere('ghostHead', { diameter: 1.3, segments: 8 }, this.scene)
        head.position.y = 0.4
        const body = MeshBuilder.CreateCylinder('ghostBody', { height: 0.9, diameterTop: 1.25, diameterBottom: 1.5, tessellation: 8 }, this.scene)
        body.position.y = -0.15
        this.ghostSource = makeProp(this.scene, 'ghostPickup', [
          [head, '#8eeeff'], [body, '#8eeeff'],
          [box(0.15, 0.2, 0.12, -0.23, 0.35, -0.58), '#2b2540'],
          [box(0.15, 0.2, 0.12, 0.23, 0.35, -0.58), '#2b2540'],
        ])
        const mat = new StandardMaterial('ghostPickupMat', this.scene)
        mat.emissiveColor.set(0.45, 0.8, 0.9)
        this.ghostSource.material = mat
      }
      return this.ghostSource
    }
    if (kind === 'repair') {
      if (!this.repairSource) {
        this.repairSource = makeProp(this.scene, 'repairPickup', [
          [MeshBuilder.CreateBox('repairV', { width: 0.55, height: 1.8, depth: 0.55 }, this.scene), '#58edac'],
          [MeshBuilder.CreateBox('repairH', { width: 1.8, height: 0.55, depth: 0.55 }, this.scene), '#58edac'],
        ])
        const mat = new StandardMaterial('repairMat', this.scene)
        mat.emissiveColor.set(0.3, 0.75, 0.5)
        this.repairSource.material = mat
      }
      return this.repairSource
    }
    if (!this.pickupSource) {
      // A yellow lightning bolt with an orange edge: a bigger, thinner orange bolt behind it.
      this.pickupSource = makeProp(this.scene, 'pickup', [
        ...bolt(1, 0.45).map((m) => [m, '#ffd23f'] as [Mesh, string]),
        ...bolt(1.18, 0.3).map((m) => [m, '#ff7a1a'] as [Mesh, string]),
      ])
      const glow = new StandardMaterial('pickupMat', this.scene)
      glow.disableLighting = true
      glow.emissiveColor = Color3.White()
      this.pickupSource.material = glow
    }
    return this.pickupSource
  }

  dispose() {
    for (const path of this.paths) path.prune()
    this.paths = []
    this.grid.clear()
    this.material.dispose()
  }
}

/** A lightning bolt facing ±z, `t` thick: two overlapping blades, one pointing up-right and one down-left. */
function bolt(scale: number, t: number): Mesh[] {
  return [1, -1].map((k) => {
    const blade = [[0.42, 1.05], [-0.6, -0.12], [0.26, -0.12]].map(([x, y]) => [x * k * scale, y * k * scale])
    const vertex = [...blade.map(([x, y]) => [x, y, t / 2]), ...blade.map(([x, y]) => [x, y, -t / 2])]
    return MeshBuilder.CreatePolyhedron('bolt', { custom: { vertex, face: [[0, 1, 2], [5, 4, 3], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]] } })
  })
}

/** What Road needs to move a car from one road onto another. */
interface CarLike {
  s: number
  d: number
  phi: number
  psi: number
  position: Vector3
  forward: Vector3
}

/** Give each loop sample a ground-level stand-in on the straight line from entry to exit. */
export function flattenLoop(entry: Sample, run: Sample[], exit: Sample) {
  run.forEach((p, j) => {
    const u = (j + 1) / (run.length + 1)
    p.flat = { ...entry, s: p.s, pos: Vector3.Lerp(entry.pos, exit.pos, u), feature: undefined }
  })
}
