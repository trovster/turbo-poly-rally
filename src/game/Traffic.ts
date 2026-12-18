import { Color3, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial } from '@babylonjs/core'
import type { Road } from '../world/Road'
import type { Car } from './Car'
import { buildVehicle, type TrafficKind, type VehicleKind, type VehicleModel } from './Vehicles'

const LANE = 3.5 // UK: same direction on the left (-d), oncoming on the right (+d)
const PER_LANE = 6
const AHEAD_MIN = 350 // spawn in the fog...
const AHEAD_MAX = 560 // ...but within the generated road
const RECYCLE_BEHIND = 530 // keep nearby vehicles visible when changing direction

const POOL: [VehicleKind | TrafficKind, string][] = [
  ['hatch', '#ff5a5f'], ['hatch', '#2fd0c8'], ['hatch', '#ffd23f'], ['hatch', '#7a4bff'], ['hatch', '#f4f1ff'], ['hatch', '#3ad15a'],
  ['van', '#f4f1ff'], ['van', '#2f5be0'], ['van', '#ff8615'],
  ['bus', '#e8343c'], ['bus', '#2a9d8f'],
  ['sports', '#1fa3ff'], ['pickup', '#ff4f8b'], ['bike', '#3ad15a'],
]
const CRUISE: Partial<Record<VehicleKind | TrafficKind, [number, number]>> = { bus: [12, 16], van: [15, 20] }

interface Vehicle {
  model: VehicleModel
  kind: VehicleKind | TrafficKind
  active: boolean
  s: number
  d: number
  v: number // speed along its own direction of travel
  cruise: number
  dir: 1 | -1
  len: number // half length
  wid: number // half width
  /** sideways shove from a bump, decays */
  shove: number
  /** cooldown before another bump from the same vehicle counts as a knock */
  cooldown: number
}

export interface TrafficOptions {
  night?: boolean
  /** every car that can hit traffic (the player first); defaults to just the player */
  cars?: Car[]
}

/** A vehicle as other code sees it (race AI treats them as slow cars to pass). */
export interface TrafficVehicle {
  s: number
  d: number
  /** speed along +s */
  readonly vs: number
  wid: number
}

/** Everyday traffic: kinematic vehicles in both lanes around the player, recycled from a fixed pool. */
export class Traffic {
  /** public so junction code can swap in a new road before reset() */
  road: Road
  private player: Car
  private cars: Car[]
  private pool: Vehicle[] = []
  private lanes: { dir: 1 | -1; d: number }[]
  /** which way along the road the player is heading: traffic appears ahead of them */
  private way: 1 | -1 = 1

  constructor(scene: Scene, road: Road, player: Car, opts: TrafficOptions = {}) {
    this.road = road
    this.player = player
    this.cars = opts.cars ?? [player]
    this.lanes = [{ dir: 1, d: -LANE }, { dir: -1, d: LANE }]
    const shadow = MeshBuilder.CreateDisc('trafficShadow', { radius: 1, tessellation: 16 }, scene)
    shadow.rotation.x = Math.PI / 2
    shadow.bakeCurrentTransformIntoVertices()
    const mat = new StandardMaterial('trafficShadowMat', scene)
    mat.diffuseColor = mat.specularColor = Color3.Black()
    mat.alpha = 0.35
    mat.disableLighting = true
    mat.freeze()
    shadow.material = mat
    shadow.isPickable = false
    shadow.isVisible = false
    for (const [kind, paint] of POOL) this.pool.push(this.build(scene, kind, paint, shadow))
    for (const v of this.pool) v.model.setHeadlights(!!opts.night)
    this.fill(60)
  }

  /** Active vehicles, for the race AI. */
  get vehicles(): TrafficVehicle[] {
    return this.pool.filter((v) => v.active).map((v) => ({ s: v.s, d: v.d + v.shove, vs: v.v * v.dir, wid: v.wid }))
  }

  private build(scene: Scene, kind: VehicleKind | TrafficKind, paint: string, shadow: Mesh): Vehicle {
    const model = buildVehicle(scene, kind, paint)
    model.root.rotationQuaternion = new Quaternion()
    const { min, max } = model.root.getHierarchyBoundingVectors(true)
    const len = Math.max(max.z, -min.z)
    const wid = Math.max(max.x, -min.x)
    const blob = shadow.createInstance('trafficShadow_i')
    blob.parent = model.root
    blob.position.y = 0.05
    blob.scaling.set(wid * 1.15, 1, len * 0.95)
    blob.isPickable = false
    model.root.setEnabled(false)
    return { model, kind, active: false, s: 0, d: 0, v: 0, cruise: 0, dir: 1, len, wid, shove: 0, cooldown: 0 }
  }

  /** Is any sample between s0 and s1 (plus a margin) part of a loop-the-loop? */
  private onLoop(s0: number, s1: number) {
    const step = this.road.step
    for (let i = Math.floor((s0 - 6) / step); i <= Math.ceil((s1 + 6) / step); i++) {
      if (this.road.sample(i).feature === 'loop') return true
    }
    return false
  }

  /** Bring idle vehicles into play ahead of the player (whichever way they're going) until each lane has its share. */
  private fill(near: number, max = Infinity) {
    const p = this.player
    const w = this.way
    const last = this.road.samples[this.road.samples.length - 1].s - 30
    const first = this.road.samples[0].s + 30
    for (const lane of this.lanes) {
      let count = this.pool.filter((v) => v.active && v.d === lane.d).length
      for (let tries = 0; count < PER_LANE && tries < PER_LANE * 3 && max > 0; tries++) {
        const idle = this.pool.filter((v) => !v.active)
        if (!idle.length) return
        const v = idle[Math.floor(Math.random() * idle.length)]
        let s = p.s + w * (near + Math.random() * (AHEAD_MAX - near))
        if (!this.road.closed) s = Math.max(first, Math.min(last, s))
        // Keep circuit traffic near the player's current lap, including vehicles across the finish line.
        if (this.road.closed) s = p.s + this.gap(p.s, s)
        if ((s - p.s) * w < near) continue
        // Not on a loop, nor where one would make it vanish in view: oncoming must not cross one on the way
        // to the player, and ones going our way shouldn't reach one before the player passes them.
        const toward = lane.dir !== w
        if (toward ? this.onLoop(Math.min(p.s, s) - v.len, Math.max(p.s, s) + v.len) : this.onLoop(s - 150, s + 150)) continue
        if (this.pool.some((o) => o.active && o.d === lane.d && Math.abs(this.gap(o.s, s)) < o.len + v.len + 25)) continue
        const [lo, hi] = CRUISE[v.kind] ?? [16, 24]
        Object.assign(v, { active: true, s, dir: lane.dir, d: lane.d, cruise: lo + Math.random() * (hi - lo), shove: 0, cooldown: 0 })
        v.v = v.cruise
        v.model.root.setEnabled(true)
        count++
        max--
      }
    }
  }

  /** Call after the cars have moved. */
  update(dt: number) {
    const p = this.player
    const road = this.road
    // Heading: from the player's actual travel, held while they're nearly stopped.
    const along = p.v * Math.cos(p.psi)
    if (Math.abs(along) > 3) {
      const w = along > 0 ? 1 : -1
      this.way = w
    }
    for (const v of this.pool) {
      if (!v.active) continue
      const delta = this.gap(p.s, v.s)
      if (road.closed) v.s = p.s + delta
      // Preserve nearby vehicles when reversing; recycle only beyond the visible fog in either direction.
      if (Math.abs(delta) > AHEAD_MAX + 60 || delta * this.way < -RECYCLE_BEHIND || (!road.closed && v.s < road.minS + 10) || this.onLoop(v.s - v.len, v.s + v.len)) {
        v.active = false
        v.model.root.setEnabled(false)
        continue
      }
      this.drive(v, dt)
      for (const c of this.cars) this.bump(v, c, dt)
      this.place(v, dt)
    }
    this.fill(AHEAD_MIN, 1)
  }

  private gap(a: number, b: number) {
    const length = this.road.length
    return this.road.closed ? ((b - a + length * 1.5) % length + length) % length - length / 2 : b - a
  }

  /** Cruise, but brake for whatever is ahead in the lane (another vehicle, or a car). */
  private drive(v: Vehicle, dt: number) {
    let gap = Infinity
    let leadV = 0
    for (const o of this.pool) {
      if (o === v || !o.active || o.d !== v.d) continue
      const g = this.gap(v.s, o.s) * v.dir - o.len - v.len
      if (g > -v.len && g < gap) {
        gap = g
        leadV = o.v
      }
    }
    for (const c of this.cars) {
      if (Math.abs(c.d - v.d) >= v.wid + c.extentD + 0.3) continue
      const g = this.gap(v.s, c.s) * v.dir - v.len - c.extentS
      if (g > -v.len && g < gap) {
        gap = g
        leadV = Math.max(0, c.v * Math.cos(c.psi) * v.dir)
      }
    }
    const target = Math.max(0, Math.min(v.cruise, leadV + (gap - 8) * 0.6))
    const rate = target > v.v ? 3 : gap < 10 ? 16 : 7
    v.model.setBraking(target < v.v - 0.5)
    v.v += Math.max(-rate * dt, Math.min(rate * dt, target - v.v))
    v.s += v.v * v.dir * dt
    v.shove -= v.shove * Math.min(1, 3 * dt)
    v.cooldown -= dt
  }

  /** Contact with a car: push the car out of the box (sideways, or back to the bumper), cut its speed, shove the vehicle. */
  private bump(v: Vehicle, p: Car, dt: number) {
    if (p.ghost > 0) return
    if (Math.abs(p.position.y - v.model.root.position.y) > 2.5) return
    const ds = this.gap(v.s, p.s)
    const dd = p.d - (v.d + v.shove)
    const ps = v.len + p.extentS - Math.abs(ds)
    const pd = v.wid + p.extentD - Math.abs(dd)
    if (ps <= 0 || pd <= 0) return
    const side = dd >= 0 ? 1 : -1
    const vs = v.v * v.dir // vehicle speed along +s
    const endOn = ps < pd
    const knock = endOn ? Math.abs(p.v - vs) : 3 + Math.abs(p.v * Math.sin(p.psi))
    if (endOn) {
      // Nose to tail (or head on): stay at the bumper (stopped, never shoved backwards) and slide off sideways.
      p.s = p.s - ds + Math.sign(ds) * (v.len + p.extentS)
      p.v = ds < 0 ? Math.min(p.v, Math.max(vs, 0)) : Math.max(p.v, vs)
      p.d += side * Math.min(pd, 5 * dt)
    } else p.d += side * pd
    p.refresh(this.road)
    if (v.cooldown > 0) return
    v.cooldown = 0.7
    if (!endOn) p.v *= 0.75
    v.shove -= side * 0.6
    if (endOn) v.v *= v.dir * Math.sign(ds) > 0 ? 0.3 : 1 // hit head on: it stops; hit from behind: it carries on
    p.hit = Math.max(p.hit, knock)
  }

  private place(v: Vehicle, dt: number) {
    const f = this.road.frameAt(v.s)
    const root = v.model.root
    root.position.copyFrom(f.pos).addInPlace(f.right.scale(v.d + v.shove)).addInPlace(f.up.scale(f.rampHeight))
    if (v.dir < 0) {
      f.tangent.scaleInPlace(-1)
      f.right.scaleInPlace(-1)
    }
    Quaternion.RotationQuaternionFromAxisToRef(f.right, f.up, f.tangent, root.rotationQuaternion!)
    for (const w of v.model.wheels) w.node.rotation.x += (v.v / w.radius) * dt
  }

  /** The player turned onto a different road at a junction: clear and respawn on the new road. */
  reset() {
    for (const v of this.pool) {
      v.active = false
      v.model.root.setEnabled(false)
    }
    this.fill(150)
  }

  dispose() {
    for (const v of this.pool) v.model.root.dispose()
  }
}
