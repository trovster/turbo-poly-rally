import { Color3, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial } from '@babylonjs/core'
import type { Road } from '../world/Road'
import type { Car } from './Car'
import { buildVehicle, type TrafficKind, type VehicleKind, type VehicleModel } from './Vehicles'

const LANE = 3.5 // UK: same direction on the left (-d), oncoming on the right (+d)
const PER_LANE = 6
const AHEAD_MIN = 350 // spawn in the fog...
const AHEAD_MAX = 560 // ...but within the generated road
const BEHIND = 120 // gone once this far behind the player
const PLAYER_LEN = 2.1
const PLAYER_WID = 1.0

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
}

/** Everyday traffic on the endless road: kinematic vehicles in both lanes, recycled from a fixed pool. */
export class Traffic {
  /** called when the player hits a vehicle (for a sound) */
  onBump?: () => void
  /** public so junction code can swap in a new road before reset() */
  road: Road
  private player: Car
  private pool: Vehicle[] = []
  private cooldown = 0

  constructor(scene: Scene, road: Road, player: Car) {
    this.road = road
    this.player = player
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
    this.fill(60)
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
    return { model, kind, active: false, s: 0, d: 0, v: 0, cruise: 0, dir: 1, len, wid, shove: 0 }
  }

  /** Is any sample between s0 and s1 (plus a margin) part of a loop-the-loop? */
  private onLoop(s0: number, s1: number) {
    const step = this.road.step
    for (let i = Math.floor((s0 - 6) / step); i <= Math.ceil((s1 + 6) / step); i++) {
      if (this.road.sample(i).feature === 'loop') return true
    }
    return false
  }

  /** Bring idle vehicles into play ahead of the player until each lane has its share. */
  private fill(near: number, max = Infinity) {
    const p = this.player
    const end = this.road.closed ? Infinity : this.road.samples[this.road.samples.length - 1].s - 30
    for (const dir of [1, -1] as const) {
      let count = this.pool.filter((v) => v.active && v.dir === dir).length
      for (let tries = 0; count < PER_LANE && tries < PER_LANE * 3 && max > 0; tries++) {
        const idle = this.pool.filter((v) => !v.active)
        if (!idle.length) return
        const v = idle[Math.floor(Math.random() * idle.length)]
        const s = Math.min(end, p.s + near + Math.random() * (AHEAD_MAX - near))
        // Not on a loop, nor where one would make it vanish in view: oncoming must not cross one on the
        // way to the player, and same-direction ones shouldn't reach one before the player passes them.
        if (s < p.s + near || (dir > 0 ? this.onLoop(s - v.len, s + 150) : this.onLoop(p.s, s + v.len))) continue
        if (this.pool.some((o) => o.active && o.dir === dir && Math.abs(o.s - s) < o.len + v.len + 25)) continue
        const [lo, hi] = CRUISE[v.kind] ?? [16, 24]
        Object.assign(v, { active: true, s, dir, d: -dir * LANE, cruise: lo + Math.random() * (hi - lo), shove: 0 })
        v.v = v.cruise
        v.model.root.setEnabled(true)
        count++
        max--
      }
    }
  }

  /** Call after the player's car has moved. */
  update(dt: number) {
    const p = this.player
    const road = this.road
    this.cooldown -= dt
    for (const v of this.pool) {
      if (!v.active) continue
      const rel = v.s - p.s
      if (rel < -BEHIND || rel > AHEAD_MAX + 60 || v.s < road.minS + 10 || this.onLoop(v.s - v.len, v.s + v.len)) {
        v.active = false
        v.model.root.setEnabled(false)
        continue
      }
      this.drive(v, dt)
      this.bump(v, dt)
      this.place(v, dt)
    }
    this.fill(AHEAD_MIN, 1)
  }

  /** Cruise, but brake for whatever is ahead in the lane (another vehicle, or the player). */
  private drive(v: Vehicle, dt: number) {
    const p = this.player
    let gap = Infinity
    let leadV = 0
    for (const o of this.pool) {
      if (o === v || !o.active || o.dir !== v.dir) continue
      const g = (o.s - v.s) * v.dir - o.len - v.len
      if (g > -v.len && g < gap) {
        gap = g
        leadV = o.v
      }
    }
    if (Math.abs(p.d - v.d) < v.wid + PLAYER_WID + 0.3) {
      const g = (p.s - v.s) * v.dir - v.len - PLAYER_LEN
      if (g > -v.len && g < gap) {
        gap = g
        leadV = Math.max(0, p.v * v.dir)
      }
    }
    const target = Math.max(0, Math.min(v.cruise, leadV + (gap - 8) * 0.6))
    const rate = target > v.v ? 3 : gap < 10 ? 16 : 7
    v.model.setBraking(target < v.v - 0.5)
    v.v += Math.max(-rate * dt, Math.min(rate * dt, target - v.v))
    v.s += v.v * v.dir * dt
    v.shove -= v.shove * Math.min(1, 3 * dt)
  }

  /** Player contact: push the player out of the box (sideways, or back to the bumper), cut speed, shove the vehicle. */
  private bump(v: Vehicle, dt: number) {
    const p = this.player
    const ds = p.s - v.s
    const dd = p.d - (v.d + v.shove)
    const ps = v.len + PLAYER_LEN - Math.abs(ds)
    const pd = v.wid + PLAYER_WID - Math.abs(dd)
    if (ps <= 0 || pd <= 0) return
    const side = dd >= 0 ? 1 : -1
    const vs = v.v * v.dir // vehicle speed along +s
    const endOn = ps < pd
    if (endOn) {
      // Nose to tail (or head on): stay at the bumper (stopped, never shoved backwards) and slide off sideways.
      p.s = v.s + Math.sign(ds) * (v.len + PLAYER_LEN)
      p.v = ds < 0 ? Math.min(p.v, Math.max(vs, 0)) : Math.max(p.v, vs)
      p.d += side * Math.min(pd, 5 * dt)
    } else p.d += side * pd
    if (this.cooldown > 0) return
    this.cooldown = 0.7
    if (!endOn) p.v *= 0.75
    v.shove -= side * 0.6
    if (endOn) v.v *= v.dir * Math.sign(ds) > 0 ? 0.3 : 1 // hit head on: it stops; hit from behind: it carries on
    this.onBump?.()
  }

  private place(v: Vehicle, dt: number) {
    const f = this.road.frameAt(v.s)
    const root = v.model.root
    root.position.copyFrom(f.pos).addInPlace(f.right.scale(v.d + v.shove))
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
