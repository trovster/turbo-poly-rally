import { Color3, InstancedMesh, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from '@babylonjs/core'
import { type Environment, hex, makeProp, place } from './Environment'

export const HALF_WIDTH = 7
export const STEP = 3
export const PER_SECTION = 40 // 120 m per section
const AHEAD = 6
const BEHIND = 2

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
  /** optional marker for special pieces: 'boost' pad or 'loop' */
  feature?: string
  /** for loop samples: the ground-level stand-in that scenery decorates around */
  flat?: Sample
}

export interface Pickup {
  node: InstancedMesh
  taken: boolean
}

export interface Section {
  index: number
  samples: Sample[]
  root: TransformNode
  rand: () => number
  /** for road.isClear() checks when placing props */
  road: Road
  pickups: Pickup[]
}

export interface RoadOptions {
  /** boost pads, power-ups and loop-the-loops */
  crazy?: boolean
  /** a closed, pre-built circuit (from the track designer) instead of the endless road */
  circuit?: Sample[]
}

interface Step {
  yaw: number
  pitch: number
  curvature: number
  lateral: number
  feature?: string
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

/** Endless gentle bends; heading is kept within ±~50° of +Z so the road never folds back on itself. */
export class RandomTrack {
  yaw = 0
  k = 0
  target = 0
  left = 150
  rand: () => number
  crazy: boolean
  private script: Step[] = []
  private untilFeature = 240
  constructor(rand: () => number, crazy = false) {
    this.rand = rand
    this.crazy = crazy
  }
  next(): Step {
    const scripted = this.script.shift()
    if (scripted) return scripted
    if (this.crazy && (this.untilFeature -= STEP) <= 0) {
      // Straighten out, then lay a boost pad and maybe a loop.
      this.target = 0
      this.left = Infinity
      if (this.k === 0) {
        this.queueFeature()
        this.untilFeature = 300 + this.rand() * 400
        this.left = 0
        return this.script.shift()!
      }
    }
    this.left -= STEP
    if (this.left <= 0) {
      const r = this.rand
      this.left = 40 + r() * 140
      const sign = this.yaw > 0.45 ? -1 : this.yaw < -0.45 ? 1 : r() < 0.5 ? -1 : 1
      this.target = r() < 0.3 && Math.abs(this.yaw) < 0.45 ? 0 : sign * (1 / 260 + r() * (1 / 85 - 1 / 260))
    }
    if (Math.abs(this.yaw) > 0.85) this.target = -Math.sign(this.yaw) / 90
    const maxDk = STEP / 3200
    this.k += Math.max(-maxDk, Math.min(maxDk, this.target - this.k))
    this.yaw += this.k * STEP
    return { yaw: this.yaw, pitch: 0, curvature: this.k, lateral: 0 }
  }

  private queueFeature() {
    const straight = (n: number, feature?: string) => {
      for (let i = 0; i < n; i++) this.script.push({ yaw: this.yaw, pitch: 0, curvature: 0, lateral: 0, feature })
    }
    straight(6)
    straight(5, 'boost')
    straight(5)
    if (this.rand() < 0.6) {
      this.script.push(...loopSteps(this.yaw))
      straight(10)
    }
  }
}

/** Builds one vertex-coloured mesh out of strips laid along a section's samples. */
export class Strips {
  samples: Sample[]
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  indices: number[] = []
  constructor(samples: Sample[]) {
    this.samples = samples
  }

  point(i: number, d: number, h: number): Vector3 {
    const p = this.samples[i]
    return p.pos.add(p.right.scale(d)).addInPlace(p.up.scale(h))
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
  flat(d0: number, d1: number, h: number, color: Color3, dash?: [number, number]) {
    for (let i = 0; i < this.samples.length - 1; i++) {
      if (dash && Math.round(this.samples[i].s / STEP) % dash[1] >= dash[0]) continue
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

export class Road {
  scene: Scene
  env: Environment
  source?: RandomTrack
  seed: number
  crazy: boolean
  samples: Sample[] = []
  base = 0 // global index of samples[0]
  /** sample count of a closed circuit (0 for the endless road) */
  closed = 0
  step = STEP
  sections = new Map<number, Section>()
  material: StandardMaterial
  private pos = Vector3.Zero()
  private loopRun: Sample[] = []
  private pickupSource?: Mesh

  constructor(scene: Scene, env: Environment, seed: number, options: RoadOptions = {}) {
    this.scene = scene
    this.env = env
    this.seed = seed
    this.crazy = !!options.crazy
    this.material = new StandardMaterial('roadMat', scene)
    this.material.specularColor = Color3.Black()
    this.material.backFaceCulling = false
    this.material.freeze()
    if (options.circuit) {
      this.samples = options.circuit
      this.closed = options.circuit.length
      this.step = options.circuit[1].s - options.circuit[0].s
    } else {
      this.source = new RandomTrack(rng(seed), this.crazy)
      this.generate(PER_SECTION * (AHEAD + 2))
    }
    this.update(0)
  }

  /** Total length of a closed circuit (Infinity for the endless road). */
  get length() {
    return this.closed ? this.closed * this.step : Infinity
  }

  private generate(count: number) {
    for (let n = 0; n < count; n++) {
      const g: Step = this.samples.length ? this.source!.next() : { yaw: 0, pitch: 0, curvature: 0, lateral: 0 }
      const cp = Math.cos(g.pitch)
      const tangent = new Vector3(Math.sin(g.yaw) * cp, Math.sin(g.pitch), Math.cos(g.yaw) * cp)
      const right = new Vector3(Math.cos(g.yaw), 0, -Math.sin(g.yaw))
      const up = Vector3.Cross(tangent, right).normalize()
      const last = this.samples[this.samples.length - 1]
      if (last) this.pos.addInPlace(last.tangent.add(tangent).scale(STEP / 2)).addInPlace(right.scale(g.lateral))
      const s = last ? last.s + STEP : 0
      const sample: Sample = { s, pos: this.pos.clone(), tangent, right, up, curvature: g.curvature, feature: g.feature }
      if (g.feature === 'loop') this.loopRun.push(sample)
      else if (this.loopRun.length) {
        flattenLoop(this.samples[this.samples.length - this.loopRun.length - 1], this.loopRun, sample)
        this.loopRun = []
      }
      this.samples.push(sample)
    }
  }

  get minS() {
    return this.closed ? -Infinity : this.samples[0].s
  }

  sample(globalIndex: number): Sample {
    if (this.closed) return this.samples[((globalIndex % this.closed) + this.closed) % this.closed]
    return this.samples[Math.max(0, Math.min(this.samples.length - 1, globalIndex - this.base))]
  }

  /** Interpolated road frame at distance s along the centre line. */
  frameAt(s: number) {
    const f = s / this.step
    const i = Math.floor(f)
    const a = this.sample(i)
    const b = this.sample(i + 1)
    const t = Math.max(0, Math.min(1, f - i))
    const tangent = Vector3.Lerp(a.tangent, b.tangent, t).normalize()
    const right = Vector3.Lerp(a.right, b.right, t).normalize()
    return {
      pos: Vector3.Lerp(a.pos, b.pos, t),
      tangent,
      right,
      up: Vector3.Cross(tangent, right).normalize(),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      feature: t < 0.5 ? a.feature : b.feature,
    }
  }

  /** True if a circle of `radius` at world (x, z) stays clear of the road surface (plus margin). */
  isClear(x: number, z: number, radius: number, margin = 1.5) {
    const limit = HALF_WIDTH + margin + radius
    const l2 = limit * limit
    for (const p of this.samples) {
      const dx = p.pos.x - x
      const dz = p.pos.z - z
      if (dx * dx + dz * dz < l2) return false
    }
    return true
  }

  /** Every live power-up, for collision checks. */
  *pickups() {
    for (const section of this.sections.values()) yield* section.pickups
  }

  /** Keep sections around the car's distance s; dispose those well behind. */
  update(s: number) {
    const current = Math.floor(s / (this.step * PER_SECTION))
    const count = this.closed ? Math.ceil(this.closed / PER_SECTION) : Infinity
    if (!this.closed) {
      const needSamples = (current + AHEAD + 2) * PER_SECTION + 1
      if (this.base + this.samples.length < needSamples) this.generate(needSamples - this.base - this.samples.length)
    }
    const wanted = new Set<number>()
    for (let k = current - BEHIND; k <= current + AHEAD; k++) {
      if (this.closed) wanted.add(((k % count) + count) % count)
      else if (k >= 0) wanted.add(k)
    }
    for (const k of wanted) if (!this.sections.has(k)) this.build(k)
    for (const [k, section] of this.sections) {
      if (!wanted.has(k)) {
        section.root.dispose()
        this.sections.delete(k)
      }
    }
    const keepFrom = Math.max(0, current - BEHIND) * PER_SECTION
    if (!this.closed && keepFrom > this.base) {
      this.samples.splice(0, keepFrom - this.base)
      this.base = keepFrom
    }
  }

  private build(k: number) {
    const start = k * PER_SECTION
    const end = this.closed ? Math.min(start + PER_SECTION, this.closed) : start + PER_SECTION
    const samples: Sample[] = []
    for (let i = start; i <= end; i++) samples.push(this.sample(i))
    const ground = samples.map((p) => p.flat ?? p)
    const root = new TransformNode('section' + k, this.scene)
    const section: Section = { index: k, samples: ground, root, rand: rng(this.seed * 7919 + k), road: this, pickups: [] }
    const strips = new Strips(samples)
    const { asphalt, lines } = this.env.road
    const hw = HALF_WIDTH
    strips.flat(-hw, hw, 0, asphalt)
    strips.flat(-hw + 0.4, -hw + 0.7, 0.03, lines)
    strips.flat(hw - 0.7, hw - 0.4, 0.03, lines)
    strips.flat(-0.15, 0.15, 0.03, lines, [1, 3])
    this.features(samples, strips, section)
    const hasLoop = ground.some((p, i) => p !== samples[i])
    const envStrips = hasLoop ? new Strips(ground) : strips
    this.env.decorate(section, envStrips)
    strips.build('road' + k, this.scene, this.material, root)
    if (hasLoop) envStrips.build('verge' + k, this.scene, this.material, root)
    this.sections.set(k, section)
  }

  /** Boost-pad stripes, loop walls and floating power-ups. */
  private features(samples: Sample[], strips: Strips, section: Section) {
    const yellow = hex('#ffd23f')
    const orange = hex('#ff7a1a')
    const pink = hex('#ff4f8b')
    const white = hex('#fff6ea')
    const hw = HALF_WIDTH
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i]
      const b = samples[i + 1]
      if (a.feature === 'boost') {
        // one forward-pointing chevron per sample, alternating colours
        const p = (t: number, d: number) => Vector3.Lerp(strips.point(i, d, 0.04), strips.point(i + 1, d, 0.04), t)
        const c = Math.round(a.s / this.step) % 2 ? orange : yellow
        strips.quad(p(-0.3, -4.5), p(0.2, -4.5), p(0.9, 0), p(0.4, 0), a.up, c)
        strips.quad(p(0.4, 0), p(0.9, 0), p(0.2, 4.5), p(-0.3, 4.5), a.up, c)
      }
      if (a.feature === 'loop' || b.feature === 'loop') {
        const c = Math.round(a.s / this.step) % 2 ? pink : white
        for (const side of [-1, 1] as const) {
          const d = side * hw
          strips.quad(strips.point(i, d, 0), strips.point(i + 1, d, 0), strips.point(i + 1, d, 1.4), strips.point(i, d, 1.4), a.right.scale(-side), c)
        }
      }
    }
    if (this.closed && section.index === 0) {
      // Chequered start/finish line.
      for (let j = 0; j < 14; j++) {
        for (let row = 0; row < 2; row++) {
          const d0 = -hw + j
          const p = (t: number, d: number) => Vector3.Lerp(strips.point(0, d, 0.05), strips.point(1, d, 0.05), t)
          strips.quad(p(row * 0.33, d0), p(row * 0.33 + 0.33, d0), p(row * 0.33 + 0.33, d0 + 1), p(row * 0.33, d0 + 1), samples[0].up, (j + row) % 2 ? white : hex('#2b2540'))
        }
      }
    }
    if (!this.crazy || section.index === 0) return
    for (let n = 0; n < 2; n++) {
      const i = 4 + Math.floor(section.rand() * (samples.length - 8))
      const p = samples[i]
      if (p.feature) continue
      const d = [-3.5, 0, 3.5][Math.floor(section.rand() * 3)]
      const node = place(this.pickupMesh(), section.root, p.pos.add(p.right.scale(d)).addInPlace(p.up.scale(1.3)))
      node.unfreezeWorldMatrix()
      section.pickups.push({ node, taken: false })
    }
  }

  private pickupMesh() {
    if (!this.pickupSource) {
      const gem = MeshBuilder.CreatePolyhedron('gem', { type: 1, size: 0.9 })
      gem.scaling.y = 1.4
      gem.bakeCurrentTransformIntoVertices()
      const ring = MeshBuilder.CreateTorus('ring', { diameter: 2.4, thickness: 0.22, tessellation: 12 })
      ring.rotation.x = Math.PI / 2
      ring.bakeCurrentTransformIntoVertices()
      this.pickupSource = makeProp(this.scene, 'pickup', [
        [gem, '#ffd23f'],
        [ring, '#ff7a1a'],
      ])
      const glow = new StandardMaterial('pickupMat', this.scene)
      glow.disableLighting = true
      glow.emissiveColor = Color3.White()
      this.pickupSource.material = glow
    }
    return this.pickupSource
  }

  dispose() {
    for (const section of this.sections.values()) section.root.dispose()
    this.sections.clear()
    this.material.dispose()
  }
}

/** Give each loop sample a ground-level stand-in on the straight line from entry to exit. */
export function flattenLoop(entry: Sample, run: Sample[], exit: Sample) {
  run.forEach((p, j) => {
    const u = (j + 1) / (run.length + 1)
    p.flat = { ...entry, s: p.s, pos: Vector3.Lerp(entry.pos, exit.pos, u), feature: undefined }
  })
}
