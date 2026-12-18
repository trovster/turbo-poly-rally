import type { Scene } from '@babylonjs/core'
import { HALF_WIDTH, type Road } from '../world/Road'
import { Car, type Controls } from './Car'
import type { SkidMarks } from './SkidMarks'
import type { Traffic } from './Traffic'
import { VEHICLES, type VehicleKind } from './Vehicles'

export interface RaceHud {
  position: number // 1-based
  of: number
  lap: number // 1-based, clamped to laps
  laps: number
  /** 3, 2, 1 during the countdown, 0 briefly for "GO!", then null */
  countdown: number | null
  finished: boolean
  markers: { x: number; z: number; paint: string; player: boolean }[]
  nearby: { name: string; paint: string; gap: number; position: number }[]
}

export interface RaceResult {
  name: string
  kind: VehicleKind
  paint: string
  /** seconds; null if they hadn't finished when the results were taken */
  time: number | null
  player: boolean
}

export interface RaceOptions {
  laps: number
  opponents: number
  /** env.roadsideLimit */
  limit: number
  skids?: SkidMarks
}

const NAMES = ['Rocket', 'Blaze', 'Comet', 'Turbo', 'Zippy', 'Dash', 'Flash']
const PAINTS = ['#2fd0c8', '#ffd23f', '#7a4bff', '#3ad15a', '#ff5a36', '#f4f1ff', '#1fa3ff']
const KINDS: VehicleKind[] = ['sports', 'f1', 'pickup', 'bike']
const SKILL = [0.95, 0.9, 0.86, 0.93, 0.88, 0.91, 0.87]
const COUNTDOWN = 3 // seconds of 3, 2, 1 before GO
const LINE_MAX = 4.5 // AI lines stay well on the asphalt (half width 7)
const AI_EDGE = 6
const LAT = 36 // AI cornering grip, m/s², scaled by skill
const NEUTRAL: Controls = { steer: 0, throttle: 0, brake: 0 }

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

interface Racer {
  car: Car
  name: string
  paint: string
  player: boolean
  /** grid s, for average-speed estimates */
  start: number
  /** race time when crossing the line */
  finish?: number
  /** AI: preferred lateral line, skill, wobble phase, current target and how long an overtake holds it */
  line: number
  skill: number
  phase: number
  target: number
  passing: number
}

/** Race against AI opponents on a closed circuit. */
export class Race {
  results?: RaceResult[]
  /** everyday traffic on the circuit (traffic option): the AI passes it like a slow car */
  traffic?: Traffic
  private laps: number
  private road: Road
  private limit: number
  private racers: Racer[] = []
  private player: Racer
  private clock = 0

  constructor(scene: Scene, road: Road, player: Car, opts: RaceOptions) {
    this.laps = opts.laps
    this.road = road
    this.limit = opts.limit
    const n = Math.min(opts.opponents, NAMES.length)
    // Two-column grid behind the start line; the player starts on the second row.
    const slot = (k: number) => ({ s: -5 - Math.floor(k / 2) * 8, d: k % 2 ? 3.2 : -3.2 })
    const mine = Math.min(2, n)
    for (let k = 0, ai = 0; k <= n; k++) {
      const { s, d } = slot(k)
      const isPlayer = k === mine
      const kind = isPlayer ? player.kind : KINDS[ai % KINDS.length]
      const paint = isPlayer ? VEHICLES[player.kind].color : PAINTS[ai]
      const car = isPlayer ? player : new Car(scene, kind, paint)
      if (!isPlayer) car.skids = opts.skids
      car.s = s
      car.d = d
      car.phi = car.psi = car.v = 0
      car.update(0, NEUTRAL, road, this.limit)
      const r: Racer = { car, name: isPlayer ? 'You' : NAMES[ai], paint, player: isPlayer, start: s, line: d, skill: SKILL[ai], phase: ai * 2.1, target: d, passing: 0 }
      this.racers.push(r)
      if (!isPlayer) ai++
    }
    this.player = this.racers[mine]
  }

  /** Every car in the race (player included). */
  get cars() {
    return this.racers.map((r) => r.car)
  }

  /** True during the countdown: the player's car must stay put. */
  get frozen() {
    return this.clock < COUNTDOWN
  }

  private get goal() {
    return this.laps * this.road.length
  }

  /** Signed distance from a to b along a lap, wrapped to ±half a lap (for cars on different laps). */
  private gap(a: { s: number }, b: { s: number }) {
    const L = this.road.length
    return ((((b.s - a.s) % L) + 1.5 * L) % L) - L / 2
  }

  /** Call after the player's car has moved. */
  update(dt: number): RaceHud {
    this.clock += dt
    const time = this.clock - COUNTDOWN
    const p = this.player
    if (this.frozen) {
      // Hold the player on the grid (Game brakes, which would otherwise creep backwards).
      p.car.s = p.start
      p.car.d = p.line
      p.car.phi = p.car.psi = p.car.v = 0
      p.car.update(0, NEUTRAL, this.road, this.limit)
    } else {
      for (const r of this.racers) if (!r.player) this.drive(r, dt)
      this.contacts()
      for (const r of this.racers) {
        if (r.finish === undefined && r.car.s >= this.goal) r.finish = time - (r.car.s - this.goal) / Math.max(1, r.car.v)
      }
      if (p.finish !== undefined && !this.results) this.results = this.standings(time)
    }

    const order = [...this.racers].sort((a, b) => b.car.s - a.car.s || this.racers.indexOf(a) - this.racers.indexOf(b))
    const position = this.results
      ? this.results.findIndex((r) => r.player) + 1
      : order.indexOf(p) + 1
    return {
      position,
      of: this.racers.length,
      lap: clamp(Math.floor(p.car.s / this.road.length) + 1, 1, this.laps),
      laps: this.laps,
      countdown: this.clock < COUNTDOWN ? COUNTDOWN - Math.floor(this.clock) : this.clock < COUNTDOWN + 1 ? 0 : null,
      finished: p.finish !== undefined,
      markers: this.racers.map(r => ({ x: r.car.position.x, z: r.car.position.z, paint: r.paint, player: r.player })),
      nearby: this.racers.filter(r => !r.player)
        .sort((a, b) => Math.abs(this.gap(p.car, a.car)) - Math.abs(this.gap(p.car, b.car))).slice(0, 3)
        .map(r => ({ name: r.name, paint: r.paint, gap: this.gap(p.car, r.car), position: order.indexOf(r) + 1 })),
    }
  }

  /** Everyone's time: actual if they've finished, otherwise estimated from their average speed so far. */
  private standings(time: number): RaceResult[] {
    return this.racers
      .map((r) => {
        const avg = Math.max(1, (r.car.s - r.start) / Math.max(time, 1))
        return { name: r.name, kind: r.car.kind, paint: r.paint, player: r.player, time: r.finish ?? time + (this.goal - r.car.s) / avg }
      })
      .sort((a, b) => a.time - b.time)
  }

  private drive(r: Racer, dt: number) {
    const car = r.car
    const st = car.stats
    const road = this.road
    const step = road.step

    // Nearest car (or traffic, with a longer look ahead for it) in (roughly) our line.
    let lead: { s: number; d: number; v: number } | undefined
    let leadGap = 30
    const others = this.racers.filter((o) => o !== r).map((o) => o.car as { s: number; d: number; v: number })
    if (this.traffic) for (const t of this.traffic.vehicles) others.push({ s: t.s - 15, d: t.d, v: t.vs })
    for (const o of others) {
      const g = this.gap(car, o)
      if (g > 0 && g < leadGap && Math.abs(o.d - car.d) < 2.6) {
        lead = o
        leadGap = g
      }
    }

    // Lateral target: own line with a slow wander, or a pass line beside a slower car ahead.
    r.passing -= dt
    if (r.passing <= 0) r.target = r.line + Math.sin(this.clock * 0.25 + r.phase) * 1.2
    if (lead && r.passing <= 0 && (car.v > lead.v + 0.5 || leadGap < 10)) {
      const sides = [lead.d - 3.8, lead.d + 3.8].filter((x) => Math.abs(x) <= LINE_MAX)
      if (sides.length) r.target = sides.reduce((a, b) => (Math.abs(a - car.d) <= Math.abs(b - car.d) ? a : b))
      r.passing = 2.5
    }
    r.target = clamp(r.target, -LINE_MAX, LINE_MAX)

    // Mild rubber-banding: ease off when well ahead of the player, push a little when behind.
    const behind = this.player.finish === undefined ? car.s - this.player.car.s : 0
    const rubber = clamp(1 - (behind - 25) * 0.0025, 0.8, 1.1)

    // Target speed: top speed, capped by every bend we could still brake for. In a bend of curvature k:
    // v_max = sqrt(a_lat / k), and no faster than the car can turn (k·v ≤ 80% of its yaw rate at v).
    const lat = LAT * r.skill * rubber * rubber
    const yaw = 0.8 * st.steer
    const decel = st.brake * 0.75 // plan to brake a little gentler than the car can
    let vt = st.topSpeed * r.skill
    const span = (car.v * car.v) / (2 * decel) + 15
    for (let a = 0; a <= span; a += 6) {
      const k = Math.abs(road.sample(Math.floor((car.s + a) / step)).curvature)
      if (k < 1e-4) continue
      const vk = Math.min(Math.sqrt(lat / k), yaw / (k + (yaw * 0.35) / st.topSpeed))
      vt = Math.min(vt, Math.sqrt(vk * vk + 2 * decel * a))
    }
    vt = vt * rubber + car.boost
    if (lead && leadGap < 9 && Math.abs(lead.d - car.d) < 2.2) vt = Math.min(vt, lead.v + 1)

    // Steering, in two steps. The travel direction psi catches up with the facing phi at the car's grip
    // (psi' = grip·(phi − psi) − turn, where turn is how fast the road bends under us), so pick the facing
    // that swings psi towards the target line, then yaw towards that facing. Look a little ahead for the
    // bend so drifty cars (low grip) start turning in time.
    const k = road.sample(Math.round((car.s + car.v * 0.2) / step)).curvature
    const sf = clamp(car.v / 6, 0, 1) * (1 - 0.35 * clamp(car.v / st.topSpeed, 0, 1))
    const yawMax = st.steer * Math.max(sf, 0.05)
    const turn = (k * car.v * Math.cos(car.psi)) / Math.max(0.3, 1 - k * car.d)
    const want = clamp((-(car.d - r.target) * 1.2) / Math.max(car.v, 8), -0.3, 0.3)
    const grip = st.grip * (Math.abs(car.d) <= HALF_WIDTH ? 1 : 0.6)
    const face = car.psi + (turn + 3 * (want - car.psi)) / grip
    const steer = clamp((turn + 6 * (face - car.phi)) / yawMax, -1, 1)

    // Brake in one go once started (steady tyre marks rather than dashes).
    const brake = car.v > vt + (car.braking ? 0 : 2) ? 1 : 0
    car.update(dt, { steer, throttle: car.v < vt ? 1 : 0, brake }, road, this.limit)
  }

  /**
   * Cars as boxes in road space (sized and angled from each car): push them fully apart along whichever
   * axis overlaps least, so bodies never sink into each other. Side by side: a sideways nudge;
   * nose to tail: the one behind stops at the bumper and they share the speed difference.
   */
  private contacts() {
    const all = this.racers
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i].car
        const b = all[j].car
        if (a.ghost > 0 || b.ghost > 0) continue
        if (Math.abs(a.position.y - b.position.y) > 2.5) continue
        const ds = this.gap(a, b)
        const dd = b.d - a.d
        const ps = a.extentS + b.extentS - Math.abs(ds)
        const pd = a.extentD + b.extentD - Math.abs(dd)
        if (ps <= 0 || pd <= 0) continue
        let knock: number
        if (pd < ps) {
          const side = dd > 0 || (dd === 0 && i % 2) ? 1 : -1
          a.d -= (side * pd) / 2
          b.d += (side * pd) / 2
          knock = Math.abs(a.v * Math.sin(a.psi) - b.v * Math.sin(b.psi))
          a.v *= 0.985
          b.v *= 0.985
        } else {
          const [rear, front] = ds > 0 ? [a, b] : [b, a]
          rear.s -= ps / 2
          front.s += ps / 2
          const dv = rear.v - front.v
          knock = Math.max(0, dv)
          if (dv > 0) {
            rear.v -= dv * 0.6
            front.v += dv * 0.4
          }
        }
        // AI cars are never shoved off the asphalt.
        if (!all[i].player) a.d = clamp(a.d, -AI_EDGE, AI_EDGE)
        if (!all[j].player) b.d = clamp(b.d, -AI_EDGE, AI_EDGE)
        a.refresh(this.road)
        b.refresh(this.road)
        if (all[i].player || all[j].player) this.player.car.hit = Math.max(this.player.car.hit, knock)
      }
    }
  }

  dispose() {
    for (const r of this.racers) if (!r.player) r.car.model.root.dispose()
  }
}
