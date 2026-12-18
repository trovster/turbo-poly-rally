import { Engine, Scene } from '@babylonjs/core'
import type { Environment } from '../world/Environment'
import { City } from '../world/City'
import { Countryside } from '../world/Countryside'
import { HALF_WIDTH, Road, type Sample } from '../world/Road'
import { Car, type Controls } from './Car'
import { Checkpoints } from './Checkpoints'
import { Stats } from './Stats'
import { ChaseCamera } from './ChaseCamera'
import type { Input } from './Input'
import { Race, type RaceHud, type RaceResult } from './Race'
import { SkidMarks } from './SkidMarks'
import { Sound } from './Sound'
import { Traffic } from './Traffic'
import { DEMO, circuitSamples } from '../world/Circuit'
import type { VehicleKind } from './Vehicles'

export type EnvKind = 'city' | 'countryside'
/**
 * free = endless drive, any direction; race = laps against computer racers on a circuit;
 * checkpoint = beat the clock to each gate, each one adds time (harder each level)
 */
export type Mode = 'free' | 'race' | 'checkpoint'

export interface CheckpointHud {
  /** seconds left on the clock */
  time: number
  /** gates passed so far */
  passed: number
  /** metres to the next gate */
  next: number
  /** 3, 2, 1 before the start, 0 briefly for "GO!", then null */
  countdown: number | null
  /** the clock ran out */
  over: boolean
  /** 1, 2, 3...: every few gates the time each gate gives gets shorter */
  level: number
}

/** Damage option: the car took too much and the run is over. */
export interface WreckResult {
  mode: Mode
  /** metres driven */
  distance: number
  /** seconds since the start */
  time: number
}

export interface CheckpointResult {
  /** metres driven */
  distance: number
  checkpoints: number
  /** seconds survived */
  time: number
}

export interface GameOptions {
  env: EnvKind
  vehicle: VehicleKind
  seed?: number
  /** drive itself (attract mode / testing) */
  auto?: boolean
  /** boost pads, power-ups and loop-the-loops */
  crazy?: boolean
  /** a designed closed circuit instead of the endless road */
  circuit?: Sample[]
  mode?: Mode
  /** race: 2, 3 or 5 */
  laps?: number
  /** race: number of AI opponents (default 3) */
  opponents?: number
  /** everyday cars, vans and buses on the road (any mode; one-way on race circuits) */
  traffic?: boolean
  /** knocks add damage; too much and the run ends (onWrecked) */
  damage?: boolean
}

export interface Hud {
  speed: number // m/s
  distance: number // m
  boosting: boolean
  /** facing backwards; the car is put back automatically after a few seconds */
  wrongWay: boolean
  /** circuits only: current lap (1-based) and lap times in seconds */
  lap?: number
  lapTime?: number
  bestLap?: number
  /** race mode only */
  race?: RaceHud
  /** checkpoint mode only */
  checkpoint?: CheckpointHud
  /** damage option only: 0 (fine) .. 1 (wrecked) */
  damage?: number
  /** after unpausing: 3, 2, 1 while held, 0 briefly for "GO!", otherwise null */
  resuming: number | null
}

/** Owns the Babylon engine, one scene per race, and the update loop. */
export class Game {
  engine: Engine
  input: Input
  scene?: Scene
  road?: Road
  car?: Car
  env?: Environment
  chase?: ChaseCamera
  options?: GameOptions
  paused = false
  sound?: Sound
  race?: Race
  traffic?: Traffic
  checkpoints?: Checkpoints
  skids?: SkidMarks
  /** fires once when the player crosses the finish line */
  onRaceEnd?: (results: RaceResult[]) => void
  private raceEnded = false
  private checkpointEnded = false
  onHud?: (hud: Hud) => void
  /** checkpoint mode: a gate was passed and `bonus` seconds were added */
  onCheckpoint?: (bonus: number) => void
  /** checkpoint mode: fires once when the clock runs out */
  onCheckpointEnd?: (result: CheckpointResult) => void
  /** checkpoint mode: a new level started (2, 3, ...) */
  onLevel?: (level: number) => void
  /** damage option: fires once when the car is wrecked (any mode) */
  onWrecked?: (result: WreckResult) => void
  /** lifetime stats (UI shows and resets them) */
  stats = new Stats()
  /** called every frame after the game scene renders (e.g. a menu overlay scene drawn on top) */
  afterRender?: () => void

  constructor(canvas: HTMLCanvasElement, input: Input) {
    this.input = input
    this.engine = new Engine(canvas, true, { stencil: false, powerPreference: 'high-performance' }, false)
    // Cap render resolution: iPads have DPR 2, rendering at 1.5x keeps it sharp but cheaper.
    this.engine.setHardwareScalingLevel(1 / Math.min(devicePixelRatio, 1.5))
    addEventListener('resize', () => this.engine.resize())
    this.engine.runRenderLoop(() => this.frame())
  }

  start(options: GameOptions) {
    this.stop()
    this.options = options
    const scene = new Scene(this.engine)
    scene.skipPointerMovePicking = true
    const env = options.env === 'city' ? new City() : new Countryside()
    env.setup(scene)
    const mode = options.mode ?? 'free'
    const circuit = options.circuit ?? (mode === 'race' ? circuitSamples(DEMO) : undefined)
    this.road = new Road(scene, env, options.seed ?? Math.floor(Math.random() * 1e9), {
      crazy: options.crazy,
      circuit,
      // Free drive goes anywhere, even back past where you started; checkpoint runs are one long road.
      behind: mode === 'free',
      junctions: mode !== 'checkpoint',
    })
    this.skids = new SkidMarks(scene)
    this.car = new Car(scene, options.vehicle)
    this.car.skids = this.skids
    this.raceEnded = false
    if (mode === 'race') {
      this.race = new Race(scene, this.road, this.car, { laps: options.laps ?? 3, opponents: options.opponents ?? 3, limit: env.roadsideLimit, skids: this.skids })
    }
    if (options.traffic) {
      this.traffic = new Traffic(scene, this.road, this.car)
    }
    this.checkpointEnded = false
    if (mode === 'checkpoint') {
      this.checkpoints = new Checkpoints(scene, this.road, this.car, env.roadsideLimit)
      this.checkpoints.onPass = (bonus) => {
        this.sound?.chime()
        this.onCheckpoint?.(bonus)
      }
    }
    this.chase = new ChaseCamera(scene, this.car)
    this.car.update(0, { steer: 0, throttle: 0, brake: 0 }, this.road, env.roadsideLimit)
    this.chase.update(this.car, 0)
    this.env = env
    this.scene = scene
    this.paused = false
    this.lapInfo = {}
    // Audio may only start from a user gesture; races (not the attract mode) are started by a tap.
    if (!options.auto) this.sound ??= new Sound()
    this.sound?.setActive(!options.auto)
  }

  stop() {
    this.sound?.setActive(false)
    this.race?.dispose()
    this.traffic?.dispose()
    this.checkpoints?.dispose()
    this.race = this.traffic = this.checkpoints = undefined
    this.scene?.dispose()
    this.scene = this.road = this.car = this.env = this.chase = undefined
  }

  /** The sound engine, created on first use: call from a tap or key press (UI sounds in the menu). */
  ensureSound() {
    return (this.sound ??= new Sound())
  }

  setPaused(paused: boolean) {
    this.paused = paused
    this.input.clear()
    this.sound?.setActive(!paused && !this.options?.auto)
  }

  private controls(): Controls {
    const car = this.car!
    if (this.race?.frozen || this.checkpoints?.frozen) {
      // Countdown: hold everyone on the grid (braking from a standstill would reverse).
      car.v = 0
      return { steer: 0, throttle: 0, brake: 0 }
    }
    if (this.checkpoints?.over) return { steer: this.input.steer, throttle: 0, brake: car.v > 0.5 ? 0.6 : 0 }
    if (this.options?.auto || this.raceEnded) {
      // Simple lane-keeping autopilot: aim for the left lane centre (UK roads).
      const steer = Math.max(-1, Math.min(1, -(car.d + 3.2) * 0.25 - car.phi * 2.5))
      const bend = Math.max(Math.abs(this.road!.frameAt(car.s + 25).curvature), Math.abs(this.road!.frameAt(car.s + 50).curvature))
      const safe = Math.min(car.topSpeed * 0.8, Math.sqrt(14 / Math.max(bend, 1e-4)))
      return { steer, throttle: car.speed < safe ? 1 : 0, brake: car.speed > safe + 4 ? 1 : 0 }
    }
    return { steer: this.input.steer, throttle: this.input.throttle, brake: this.input.brake, handbrake: this.input.handbrake }
  }

  private spin = 0
  private lapInfo: { lap?: number; lapTime?: number; bestLap?: number } = {}

  /** Spin power-ups and collect any the car drives through. */
  private collect(dt: number) {
    const car = this.car!
    this.spin += dt * 2.5
    for (const p of this.road!.pickups()) {
      if (p.taken) continue
      p.node.rotation.y = this.spin
      if (p.node.position.subtract(car.position).lengthSquared() < 2.6 * 2.6) {
        p.taken = true
        p.node.setEnabled(false)
        car.boost = Math.max(car.boost, 20)
        this.sound?.chime()
        this.onPickup?.()
      }
    }
  }

  /** Lap counting on closed circuits. */
  private laps(dt: number) {
    const road = this.road!
    if (!road.closed) return
    const info = this.lapInfo
    const lap = Math.max(1, Math.floor(this.car!.s / road.length) + 1)
    info.lapTime = (info.lapTime ?? 0) + dt
    if (info.lap !== undefined && lap > info.lap) {
      info.bestLap = Math.min(info.bestLap ?? Infinity, info.lapTime)
      info.lapTime = 0
      for (const p of road.pickups()) {
        p.taken = false
        p.node.setEnabled(true)
      }
    }
    info.lap = Math.max(info.lap ?? 1, lap)
  }

  onPickup?: () => void

  private stuck = 0
  private knockCooldown = 0

  /** Put the car back in the left lane, facing forward. */
  respawn() {
    const car = this.car!
    car.d = -3.2
    car.phi = car.psi = 0
    car.v = Math.max(car.v, 0) * 0.3
    this.stuck = 0
  }

  /** Small children get lost: recover automatically if wrong way round or stuck for a while (not in free drive). */
  private recover(dt: number, throttle: number) {
    const car = this.car!
    if ((this.options?.mode ?? 'free') === 'free' && !this.options?.auto) return false
    const wrongWay = Math.abs(car.phi) > 2 && car.speed > 1
    const stuck = car.speed < 2 && throttle > 0
    this.stuck = wrongWay || stuck || Math.abs(car.phi) > 2 ? this.stuck + dt : 0
    if (this.stuck > 4) this.respawn()
    return Math.abs(car.phi) > 2
  }

  private frame() {
    const { scene, car, road, env, chase } = this
    if (!scene || !car || !road || !env || !chase) return
    const dt = Math.min(this.engine.getDeltaTime() / 1000, 1 / 20)
    if (!this.paused) {
      this.input.update(dt)
      const controls = this.controls()
      const wasBoosting = car.boost > 0
      car.update(dt, controls, road, env.roadsideLimit)
      if (!wasBoosting && car.boost > 0) this.sound?.chime()
      const wrongWay = this.recover(dt, controls.throttle)
      if (!this.options?.auto) {
        this.sound?.update(car.speed / car.topSpeed, controls.throttle, Math.abs(car.d) > HALF_WIDTH + 0.3, car.boost > 0, car.kind === 'bike', car.skidding)
      }
      if (road.branch(car) || road.relink(car)) this.traffic?.reset()
      road.update(car.s, car.position)
      env.update(car.position)
      this.collect(dt)
      this.traffic?.update(dt)
      const race = this.race?.update(dt)
      if (race?.finished && !this.raceEnded && this.race?.results) {
        this.raceEnded = true
        this.onRaceEnd?.(this.race.results)
      }
      // Knocks into walls and other vehicles (car.hit is the hardest this frame, in m/s).
      this.knockCooldown -= dt
      if (car.hit > 3 && this.knockCooldown <= 0) {
        this.sound?.bump(car.hit / 20)
        chase.shake(Math.min(1, car.hit / 15))
        this.knockCooldown = 0.35
      }
      car.hit = 0
      this.skids!.flush()
      chase.update(car, dt)
      if (!race) this.laps(dt)
      const checkpoint = this.checkpoints?.update(dt)
      if (this.checkpoints?.result && !this.checkpointEnded) {
        this.checkpointEnded = true
        this.onCheckpointEnd?.(this.checkpoints.result)
      }
      this.onHud?.({ speed: car.speed, distance: car.distance, boosting: car.boost > 0, wrongWay, ...this.lapInfo, race, checkpoint, resuming: null })
    }
    scene.render()
    this.afterRender?.()
  }
}
