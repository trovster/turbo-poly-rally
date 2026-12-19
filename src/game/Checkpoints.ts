import { Color3, DynamicTexture, InstancedMesh, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3 } from '@babylonjs/core'
import { box, makeProp } from '../world/Environment'
import type { Road } from '../world/Road'
import type { Car } from './Car'
import type { CheckpointHud, CheckpointResult } from './Game'

const SPACING = 1000 // metres between gates
const COUNTDOWN = 3
const PER_LEVEL = 3 // gates per level
const WALL = 1.1 // as Car: the roadside wall is this far beyond roadsideLimit
const CLEAR = 24 // metres a gate keeps from a boost pad, ramp or loop (a loop's circle reaches ~15 m either side of its mouth)

/** Level 1, 2, 3...: a new one every PER_LEVEL gates. */
const levelOf = (passed: number) => 1 + Math.floor(passed / PER_LEVEL)

/**
 * Seconds a gate is worth: the time to drive SPACING at 55% of top speed, 3s less each level, never below the time
 * at 92% of top speed (101% in crazy mode, where boost pads and power-ups carry you past top speed). That floor is
 * only reachable with a near-perfect run (flat out, clean lines, boosts), so everyone else runs out eventually.
 */
const bonus = (car: Car, passed: number, crazy: boolean) =>
  Math.max(Math.round(SPACING / (car.topSpeed * (crazy ? 1.01 : 0.92))), Math.round(SPACING / (car.topSpeed * 0.55)) - 3 * (levelOf(passed) - 1))

/** Checkpoint mode: race the clock down an endless road; each gate you drive through adds time. */
export class Checkpoints {
  /** a gate was passed and `bonus` seconds were added */
  onPass?: (bonus: number) => void
  /** a new level started */
  onLevel?: (level: number) => void
  /** the clock has just run out */
  onTimeUp?: () => void
  /** set once, when the clock has run out and the car has rolled to a stop */
  result?: CheckpointResult
  private road: Road
  private car: Car
  private clock = 0
  private time: number
  private passed = 0
  private start: number
  private gates: { s: number; mesh: InstancedMesh }[] = []
  private signs: InstancedMesh[] = []
  private overFor = 0

  constructor(scene: Scene, road: Road, car: Car, roadsideLimit: number) {
    this.road = road
    this.car = car
    this.start = car.s
    this.time = bonus(car, 0, road.crazy) + 5
    const half = roadsideLimit + WALL + 0.5
    const source = gateMesh(scene, half)
    const sign = signMesh(scene, Math.min(13, half * 2 - 3))
    let s = this.start
    for (let i = 0; i < 2; i++) {
      s = this.clear(s + SPACING)
      const mesh = source.createInstance('gate')
      // The sign reads the right way round from both sides.
      for (const face of [0, Math.PI]) {
        const board = sign.createInstance('gateSign')
        board.parent = mesh
        board.position.set(0, 7, face ? 0.3 : -0.3)
        board.rotation.y = face
        this.signs.push(board)
      }
      this.gates.push({ s, mesh })
      this.put(this.gates[i])
    }
  }

  /** True during the countdown: the car must stay put. */
  get frozen() {
    return this.clock < COUNTDOWN
  }

  get over() {
    return this.time <= 0
  }

  /** The first s at or after `s` where a gate can stand: CLEAR metres either way from any boost pad, ramp or loop. */
  private clear(s: number) {
    for (;;) {
      // Gates sit beyond the rendered sections; frameAt alone extrapolates past generated samples.
      this.road.generateTo(s + CLEAR)
      let hit = false
      for (let o = -CLEAR; o <= CLEAR && !hit; o += 6) hit = !!this.road.frameAt(s + o).feature
      if (!hit) return s
      s += 6
    }
  }

  private put(g: { s: number; mesh: InstancedMesh }) {
    const f = this.road.frameAt(g.s)
    g.mesh.position.copyFrom(f.pos)
    g.mesh.rotation.y = Math.atan2(f.tangent.x, f.tangent.z)
  }

  /** Call after the car has moved. */
  update(dt: number): CheckpointHud {
    this.clock += dt
    if (!this.frozen && !this.over) {
      this.time = Math.max(0, this.time - dt)
      if (this.over) this.onTimeUp?.()
      const next = this.gates[0]
      if (this.car.s >= next.s && !this.over) {
        const level = levelOf(this.passed)
        this.passed++
        // Measured after counting the gate, so the one that starts a new level already pays that level's bonus.
        const add = bonus(this.car, this.passed, this.road.crazy)
        this.time += add
        if (levelOf(this.passed) > level) this.onLevel?.(levelOf(this.passed))
        // The passed gate leapfrogs to become the one after next.
        next.s = this.clear(this.gates[1].s + SPACING)
        this.put(next)
        this.gates.push(this.gates.shift()!)
        this.onPass?.(add)
      }
    }
    if (this.over && !this.result) {
      this.overFor += dt
      if (this.overFor > 2.5 || (this.overFor > 0.5 && this.car.speed < 1)) {
        this.result = { distance: Math.max(0, this.car.s - this.start), checkpoints: this.passed, time: this.clock - COUNTDOWN }
      }
    }
    return {
      time: this.time,
      passed: this.passed,
      next: Math.max(0, this.gates[0].s - this.car.s),
      countdown: this.clock < COUNTDOWN ? COUNTDOWN - Math.floor(this.clock) : this.clock < COUNTDOWN + 1 ? 0 : null,
      over: this.over,
      level: levelOf(this.passed),
    }
  }

  dispose() {
    for (const b of this.signs) b.dispose()
    for (const g of this.gates) g.mesh.dispose()
  }
}

/** An arcade checkpoint arch: striped posts either side and a chequered banner across the road. */
function gateMesh(scene: Scene, half: number) {
  const parts: Parameters<typeof makeProp>[2] = []
  for (const side of [-1, 1]) {
    const x = side * half
    parts.push([box(0.9, 8.6, 0.9, x, 0, 0), '#ffd23f'])
    for (const y of [1.2, 3.2]) parts.push([box(0.96, 0.8, 0.96, x, y, 0), '#ff4f8b'])
    parts.push([MeshBuilder.CreateSphere('knob', { diameter: 1.4, segments: 4 }), '#ff7a1a'])
    parts[parts.length - 1][0].position.set(x, 9.1, 0)
    parts[parts.length - 1][0].bakeCurrentTransformIntoVertices()
  }
  // Banner: orange trim round two rows of chequers.
  parts.push([box(half * 2 + 0.9, 0.4, 0.5, 0, 8.2, 0), '#ff7a1a'])
  parts.push([box(half * 2 + 0.9, 0.4, 0.5, 0, 5.4, 0), '#ff7a1a'])
  const n = Math.round((half * 2) / 1.4)
  const w = (half * 2) / n
  for (let i = 0; i < n; i++) {
    for (let row = 0; row < 2; row++) {
      parts.push([box(w, 1.2, 0.4, -half + w * (i + 0.5), 5.8 + row * 1.2, 0), (i + row) % 2 ? '#fff6ea' : '#2b2540'])
    }
  }
  // Chequered line across the road, two squares deep.
  for (let i = 0; i < 14; i++) {
    for (const row of [-0.5, 0.5]) parts.push([box(1, 0.05, 1, -6.5 + i, 0.02, row), (i + (row > 0 ? 1 : 0)) % 2 ? '#fff6ea' : '#2b2540'])
  }
  const mesh = makeProp(scene, 'checkpointGate', parts)
  mesh.position = Vector3.Zero()
  return mesh
}

/** "CHECKPOINT" board for the banner: a glowing sign, one face (instanced twice, back to back). */
function signMesh(scene: Scene, width: number): Mesh {
  const tex = new DynamicTexture('checkpointText', { width: 1024, height: 160 }, scene, true)
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D
  ctx.fillStyle = '#e8343c'
  ctx.fillRect(0, 0, 1024, 160)
  ctx.lineWidth = 14
  ctx.strokeStyle = '#ffd23f'
  ctx.strokeRect(7, 7, 1010, 146)
  ctx.font = '900 112px system-ui, -apple-system, Segoe UI, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 10
  ctx.strokeStyle = '#2b2540'
  ctx.strokeText('CHECKPOINT', 512, 86)
  ctx.fillStyle = '#fff6ea'
  ctx.fillText('CHECKPOINT', 512, 86)
  tex.update()
  const mat = new StandardMaterial('checkpointSign', scene)
  mat.diffuseTexture = tex
  mat.emissiveColor = new Color3(0.75, 0.75, 0.75)
  mat.specularColor = Color3.Black()
  mat.freeze()
  const board = MeshBuilder.CreatePlane('checkpointSign', { width, height: width * (160 / 1024) }, scene)
  board.material = mat
  board.isPickable = false
  board.isVisible = false
  return board
}
