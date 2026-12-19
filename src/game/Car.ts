import { Color3, MeshBuilder, Quaternion, Scene, StandardMaterial, Vector3, type Mesh } from '@babylonjs/core'
import type { Road } from '../world/Road'
import { HALF_WIDTH } from '../world/Road'
import type { SkidMarks } from './SkidMarks'
import { type VehicleKind, type VehicleModel, buildVehicle } from './Vehicles'

export interface Controls {
  steer: number
  throttle: number
  brake: number
  /** rear wheels lock: slides and turns tighter, leaves skid marks */
  handbrake?: number
}

interface Stats {
  topSpeed: number // m/s
  accel: number // m/s²
  brake: number
  steer: number // max yaw rate, rad/s
  grip: number // how quickly the slide direction catches up with where the car points
  lean: number // visual body roll factor
  strength: number // damage capacity relative to a standard car
}

// Tuned by feel: arcade, forgiving, easy to recover. (64 m/s ≈ 143 mph)
export const STATS: Record<VehicleKind, Stats> = {
  sports: { topSpeed: 64, accel: 21, brake: 34, steer: 1.75, grip: 6, lean: 0.05, strength: 1 },
  pickup: { topSpeed: 54, accel: 16, brake: 28, steer: 1.5, grip: 3.5, lean: 0.09, strength: 1.6 },
  bike: { topSpeed: 59, accel: 23, brake: 32, steer: 2.05, grip: 7, lean: -1, strength: 0.55 },
  f1: { topSpeed: 71, accel: 24, brake: 40, steer: 1.85, grip: 8.5, lean: 0.02, strength: 0.75 },
}

const REVERSE = 8
/** Scenery is placed for a car half-width of about 1.1 m at roadsideLimit: the wall is this far beyond it. */
const WALL = 1.1
const TURN_DRAG = 0.45 // fraction of speed shed per radian turned
const ASSIST = 0.5 // gentle self-straightening when not steering, on the road

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

/**
 * Arcade car driven in road-relative coordinates:
 * s = distance along the centre line, d = lateral offset (+ right),
 * phi = facing relative to the road, psi = travel direction relative to the road.
 */
export class Car {
  kind: VehicleKind
  stats: Stats
  model: VehicleModel
  s = 6
  d = -3.2
  phi = 0
  psi = 0
  v = 0
  steerInput = 0
  /** extra speed from boost pads, decays over time */
  boost = 0
  /** Seconds of passing through other vehicles; roadside barriers still apply. */
  ghost = 0
  private ghosting = false
  distance = 0
  position = new Vector3()
  forward = new Vector3(0, 0, 1)
  up = new Vector3(0, 1, 0)
  braking = false
  skidding = false
  /** shared tyre-mark mesh, if the scene has one */
  skids?: SkidMarks
  /** body half-length and half-width (m), from the model */
  halfLen: number
  halfWid: number
  /** hardest knock this frame (m/s of speed lost into a wall or another car); Game reads and clears it */
  hit = 0
  /** damage option: 0 (fine) .. 1 (wrecked); a damaged car is slower */
  damage = 0
  /** Height above the base road; ramps support the car until it leaves the take-off lip. */
  height = 0
  airborne = false
  private verticalSpeed = 0
  private rampPitch = 0
  private shadow: Mesh
  private roll = 0
  private static ids = 0
  private id = Car.ids++

  constructor(scene: Scene, kind: VehicleKind, paint?: string) {
    this.kind = kind
    this.stats = STATS[kind]
    this.model = buildVehicle(scene, kind, paint)
    this.model.root.rotationQuaternion = new Quaternion()
    const { min, max } = this.model.root.getHierarchyBoundingVectors(true)
    this.halfLen = Math.max(max.z, -min.z)
    this.halfWid = Math.max(max.x, -min.x)

    const shadow = this.shadow = MeshBuilder.CreateDisc('carShadow', { radius: kind === 'bike' ? 0.65 : 1.8, tessellation: 16 }, scene)
    const mat = new StandardMaterial('shadowMat', scene)
    mat.diffuseColor = Color3.Black()
    mat.specularColor = Color3.Black()
    mat.alpha = 0.35
    mat.disableLighting = true
    shadow.material = mat
    shadow.parent = this.model.root
    shadow.rotation.x = Math.PI / 2
    shadow.position.y = 0.05
    shadow.scaling.y = kind === 'bike' ? 2 : 1.4
    shadow.isPickable = false
  }

  get speed() {
    return Math.abs(this.v)
  }

  get topSpeed() {
    return this.stats.topSpeed
  }

  /** Seconds until the extra speed has faded away. */
  get boostSeconds() {
    return this.boost / 6
  }

  takeDamage(impact: number) {
    this.damage = Math.min(1, this.damage + Math.max(0, impact - 4) * 0.011 / this.stats.strength)
  }

  /** Half-size of the car's box across the road (d), allowing for the angle it's at. */
  get extentD() {
    return Math.abs(Math.sin(this.phi)) * this.halfLen + Math.abs(Math.cos(this.phi)) * this.halfWid
  }

  /** Half-size of the car's box along the road (s). */
  get extentS() {
    return Math.abs(Math.cos(this.phi)) * this.halfLen + Math.abs(Math.sin(this.phi)) * this.halfWid
  }

  update(dt: number, c: Controls, road: Road, limit: number) {
    this.ghost = Math.max(0, this.ghost - dt)
    if ((this.ghost > 0) !== this.ghosting) {
      this.ghosting = this.ghost > 0
      for (const mesh of this.model.root.getChildMeshes()) mesh.visibility = this.ghosting ? 0.4 : 1
    }
    const st = this.stats
    const frame = road.frameAt(this.s)
    const lane = this.d * (frame.lane ?? -1) // distance into the boost pad's lane
    if (frame.feature === 'boost' && lane > 0.8 && lane < 6.2 && this.v > 0) this.boost = Math.max(this.boost, 16)
    if (frame.feature === 'loop') {
      // Walls keep you on the loop, and there's always enough speed to get round.
      limit = HALF_WIDTH - 1.2
      this.v = Math.max(this.v, 22)
    }
    // Junction mouths: the barrier opens so you can turn into the side road.
    const mouth = road.mouth(this.s)
    if (mouth === 2 || (mouth && mouth === Math.sign(this.d))) limit = HALF_WIDTH + 40
    const onRoad = Math.abs(this.d) <= HALF_WIDTH + 0.3
    const top = st.topSpeed * (onRoad ? 1 : 0.5) * (1 - 0.3 * this.damage) + this.boost
    this.boost = Math.max(0, this.boost - 6 * dt)
    this.steerInput = c.steer
    const hand = (c.handbrake ?? 0) > 0

    // Throttle, brake, reverse and drag.
    if (c.throttle && this.v >= -0.5) {
      this.v += st.accel * Math.max(0, 1 - this.v / top) * dt * (this.boost > 0 ? 2.5 : 1)
    } else if (c.brake) {
      if (this.v > 0.5) this.v -= st.brake * dt
      else this.v = Math.max(this.v - st.accel * 0.5 * dt, -REVERSE)
    } else if (c.throttle) {
      this.v = Math.min(0, this.v + st.brake * dt) // throttle while reversing acts as a brake
    } else {
      this.v -= Math.sign(this.v) * Math.min(Math.abs(this.v), (onRoad ? 2.5 : 8) * dt)
    }
    if (this.v > top) this.v = Math.max(top, this.v - (onRoad ? 8 : 25) * dt)
    if (hand) this.v -= Math.sign(this.v) * Math.min(Math.abs(this.v), 12 * dt)

    // Steering: none when stationary, a little less at top speed, inverted when reversing.
    // The handbrake swings the tail out: much more turn, much less grip.
    const speedFactor = clamp(Math.abs(this.v) / 6, 0, 1) * (1 - 0.35 * clamp(this.v / st.topSpeed, 0, 1))
    const yawRate = c.steer * st.steer * speedFactor * Math.sign(this.v || 1) * (hand ? 1.3 : 1)
    this.phi = wrap(this.phi + yawRate * dt)
    // Tight turns scrub speed: more steering at more speed sheds more of it.
    this.v -= this.v * Math.min(1, Math.abs(yawRate) * TURN_DRAG * dt)
    if (c.steer === 0 && onRoad && this.v > 3 && !hand) this.phi -= this.phi * ASSIST * dt

    // Sideways grip: travel direction gradually catches up with facing (a gentle drift).
    const grip = (onRoad ? st.grip : st.grip * 0.6) * (hand ? 0.35 : 1)
    this.psi = wrap(this.psi + wrap(this.phi - this.psi) * (1 - Math.exp(-grip * dt)))

    // Move along the road frame.
    const k = frame.curvature
    const ds = (this.v * Math.cos(this.psi) * dt) / Math.max(0.3, 1 - k * this.d)
    this.s += ds
    this.d += this.v * Math.sin(this.psi) * dt
    this.phi = wrap(this.phi - k * ds)
    this.psi = wrap(this.psi - k * ds)
    this.distance += Math.abs(ds)

    // Roadside barrier, against the car's body (not its centre): slide along it, scrub speed, turn back to parallel.
    const edge = limit + WALL - this.extentD
    if (Math.abs(this.d) > edge) {
      this.d = Math.sign(this.d) * edge
      if (Math.sign(Math.sin(this.psi) * this.v) === Math.sign(this.d)) {
        // Lose only the into-the-barrier part of the speed, then carry on parallel to it.
        this.hit = Math.max(this.hit, Math.abs(this.v * Math.sin(this.psi)))
        this.v *= Math.abs(Math.cos(this.psi)) * (1 - 0.8 * dt)
        this.psi = Math.cos(this.psi) >= 0 ? 0 : Math.PI
        this.phi = Math.cos(this.phi) >= 0 ? 0 : Math.PI
      }
    }
    this.braking = (c.brake > 0 && this.v > 0.5) || hand
    this.skidding = Math.abs(this.v) > 6 && (hand || Math.abs(wrap(this.phi - this.psi)) > 0.14 || (c.brake > 0 && this.v > 18))
    this.model.setBraking(this.braking)

    const back = road.minS + 1
    if (this.s < back) {
      this.s = back
      this.v = Math.max(0, this.v)
    }

    const ground = Math.abs(this.d) <= HALF_WIDTH + 0.3 ? road.frameAt(this.s).rampHeight : 0
    const previousGround = onRoad ? frame.rampHeight : 0
    if (!this.airborne && ds > 0 && previousGround > 0.5 && ground < previousGround - 0.01) {
      this.airborne = true
      this.height = Math.max(this.height, previousGround)
      this.verticalSpeed = Math.min(12, this.speed * 0.2)
    }
    if (this.airborne) {
      this.verticalSpeed -= 24 * dt
      this.height += this.verticalSpeed * dt
      if (this.height <= ground && this.verticalSpeed <= 0) {
        this.height = ground
        this.verticalSpeed = 0
        this.airborne = false
      }
    } else this.height = ground
    if (this.airborne) this.rampPitch = -Math.atan2(this.verticalSpeed, Math.max(10, this.speed))
    else if (Math.abs(ds) > 0.001) this.rampPitch = -Math.atan((ground - previousGround) / ds)
    if (this.airborne) this.skidding = false
    this.place(road, dt, yawRate)
  }

  /** Re-place the model after something else moved the car (a collision push). */
  refresh(road: Road) {
    this.place(road, 0, 0)
  }

  private place(road: Road, dt: number, yawRate: number) {
    const f = road.frameAt(this.s)
    this.up.copyFrom(f.up)
    this.position.copyFrom(f.pos).addInPlace(f.right.scale(this.d)).addInPlace(f.up.scale(this.height))
    const fwd = f.tangent.scale(Math.cos(this.phi)).addInPlace(f.right.scale(Math.sin(this.phi)))
    this.forward.copyFrom(fwd)
    const right = Vector3.Cross(f.up, fwd)
    const root = this.model.root
    root.position.copyFrom(this.position)
    this.shadow.position.y = 0.05 + (Math.abs(this.d) <= HALF_WIDTH + 0.3 ? f.rampHeight : 0) - this.height
    Quaternion.RotationQuaternionFromAxisToRef(right, f.up, fwd, root.rotationQuaternion!)

    // Visual body roll (bike leans into turns), pitch under acceleration, wheel spin and steer.
    if (dt === 0) return
    const lateral = this.v * yawRate
    const targetRoll = this.stats.lean < 0 ? clamp(Math.atan(lateral / 9.8), -0.7, 0.7) * -1 : clamp(lateral * this.stats.lean * 0.1, -0.12, 0.12)
    const ease = 1 - Math.exp(-8 * dt)
    this.roll += (targetRoll - this.roll) * ease
    this.model.body.rotation.z = this.roll
    this.model.body.rotation.x += (this.rampPitch + clamp(-this.v * 0.0015, -0.05, 0.05) - this.model.body.rotation.x) * ease
    for (const w of this.model.wheels) {
      w.node.rotation.x += (this.v / w.radius) * dt
      if (w.front) w.node.rotation.y = this.steerInput * 0.4
    }

    // Tyre marks from the rear wheels (one track for the bike).
    if (this.skids) {
      const rear = this.position.subtract(fwd.scale(this.kind === 'bike' ? 0.8 : 1.35))
      const offsets = this.kind === 'bike' ? [0] : [-0.82, 0.82]
      offsets.forEach((o, i) => this.skids!.mark(this.id + ':' + i, rear.add(right.scale(o)), right, f.up, this.skidding))
    }
  }
}
