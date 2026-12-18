import { Color4, DynamicTexture, Engine, ParticleSystem, Scene, Vector3 } from '@babylonjs/core'
import type { Environment } from '../world/Environment'
import { City } from '../world/City'
import { Countryside } from '../world/Countryside'
import { HALF_WIDTH, Road, type Pickup, type Sample } from '../world/Road'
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
import { VEHICLES, type VehicleKind } from './Vehicles'
import { Weather, type WeatherKind } from '../world/Weather'
import { Explosion } from './Explosion'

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
  /** everyday cars, vans and buses in both directions, including race circuits */
  traffic?: boolean
  /** knocks add damage; too much and the run ends (onWrecked) */
  damage?: boolean
  weather?: WeatherKind
  night?: boolean
}

export interface Hud {
  speed: number // m/s
  distance: number // m
  boosting: boolean
  boostSeconds: number
  ghostSeconds: number
  lights: boolean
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
  muted = false
  race?: Race
  traffic?: Traffic
  checkpoints?: Checkpoints
  skids?: SkidMarks
  /** fires once when the player crosses the finish line */
  onRaceEnd?: (results: RaceResult[]) => void
  private raceEnded = false
  private checkpointEnded = false
  /** after unpausing: seconds left holding still, then how long "GO!" stays up */
  private holding = 0
  private goFor = 0
  /** last countdown number shown (for the beeps) and last race lap (for the ding) */
  private lastCount: number | null = null
  private lastLap = 1
  /** seconds since the car was wrecked (0 = it's fine) */
  private wrecked = 0
  private wreckSent = false
  /** seconds since the start */
  private clock = 0
  private lastDistance = 0
  private honking = false
  lightsOn = false
  private lightHeld = false
  private weather?: Weather
  private explosion?: Explosion
  private lastHud?: Hud
  private smoke?: ParticleSystem
  private smokeAt = new Vector3()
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
    // The canvas can change size without a window resize (home-screen app, rotation, toolbars): follow the element.
    addEventListener('resize', () => this.engine.resize())
    new ResizeObserver(() => this.engine.resize()).observe(canvas)
    this.engine.runRenderLoop(() => this.frame())
  }

  start(options: GameOptions) {
    this.stop()
    this.options = options
    const scene = new Scene(this.engine)
    scene.skipPointerMovePicking = true
    const env = options.env === 'city' ? new City() : new Countryside()
    env.setup(scene)
    this.weather = new Weather(scene, options.weather ?? 'clear', !!options.night)
    const mode = options.mode ?? 'free'
    const circuit = options.circuit ?? (mode === 'race' ? circuitSamples(DEMO.map(c => ({ ...c, loop: options.crazy && c.loop, jump: options.crazy && c.jump }))) : undefined)
    this.road = new Road(scene, env, options.seed ?? Math.floor(Math.random() * 1e9), {
      crazy: options.crazy,
      damage: options.damage,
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
      this.race = new Race(scene, this.road, this.car, { laps: options.laps ?? 3, opponents: Math.max(1, options.opponents ?? 3), limit: env.roadsideLimit, skids: this.skids })
      for (const car of this.race.cars) car.model.setHeadlights(!!options.night)
    }
    if (options.traffic) {
      this.traffic = new Traffic(scene, this.road, this.car, { night: options.night, cars: this.race?.cars })
      if (this.race) this.race.traffic = this.traffic
    }
    this.checkpointEnded = false
    if (mode === 'checkpoint') {
      const cp = (this.checkpoints = new Checkpoints(scene, this.road, this.car, env.roadsideLimit))
      cp.onPass = (bonus) => {
        if (options.auto) return
        this.sound?.chime()
        this.onCheckpoint?.(bonus)
      }
      cp.onLevel = (level) => {
        if (options.auto) return
        this.sound?.levelUp()
        this.onLevel?.(level)
      }
      cp.onTimeUp = () => { if (!options.auto) this.sound?.buzzer() }
    }
    this.holding = this.goFor = this.wrecked = this.clock = this.lastDistance = 0
    this.wreckSent = this.honking = false
    this.lightsOn = !!options.night
    this.lightHeld = false
    this.lastCount = null
    this.lastLap = 1
    this.lastHud = undefined
    if (options.damage) this.smoke = this.makeSmoke(scene)
    this.chase = new ChaseCamera(scene, this.car)
    this.car.update(0, { steer: 0, throttle: 0, brake: 0 }, this.road, env.roadsideLimit)
    this.chase.update(this.car, 0)
    this.env = env
    this.scene = scene
    this.paused = false
    this.lapInfo = {}
    // Audio may only start from a user gesture; races (not the attract mode) are started by a tap.
    if (!options.auto) this.ensureSound()
    this.sound?.setActive(!options.auto)
  }

  stop() {
    this.stats.save()
    this.sound?.setActive(false)
    this.smoke = undefined
    this.weather = undefined
    this.explosion = undefined
    this.race?.dispose()
    this.traffic?.dispose()
    this.checkpoints?.dispose()
    this.race = this.traffic = this.checkpoints = undefined
    this.scene?.dispose()
    this.scene = this.road = this.car = this.env = this.chase = undefined
  }

  /** The sound engine, created on first use: call from a tap or key press (UI sounds in the menu). */
  ensureSound() {
    const sound = (this.sound ??= new Sound())
    sound.setMuted(this.muted)
    return sound
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.sound?.setMuted(muted)
  }

  /** Pause, or unpause with a 3, 2, 1, GO countdown before the car can move again. */
  setPaused(paused: boolean) {
    if (this.paused && !paused && !this.options?.auto) {
      this.holding = 3
      this.goFor = 0
    }
    this.paused = paused
    this.input.clear()
    this.sound?.setActive(!paused && !this.options?.auto)
    if (paused) {
      this.honking = false
      this.stats.save()
    }
  }

  /** Smoke from a damaged engine (damage option). */
  private makeSmoke(scene: Scene) {
    const tex = new DynamicTexture('smokeTex', 64, scene, false)
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
    tex.hasAlpha = true
    tex.update()
    const ps = new ParticleSystem('smoke', 220, scene)
    ps.particleTexture = tex
    ps.emitter = this.smokeAt
    ps.minEmitBox = new Vector3(-0.3, 0, -0.3)
    ps.maxEmitBox = new Vector3(0.3, 0.2, 0.3)
    ps.color1 = new Color4(0.42, 0.4, 0.45, 0.55)
    ps.color2 = new Color4(0.25, 0.24, 0.27, 0.5)
    ps.colorDead = new Color4(0.2, 0.2, 0.22, 0)
    ps.minSize = 0.7
    ps.maxSize = 1.8
    ps.minLifeTime = 0.7
    ps.maxLifeTime = 1.5
    ps.direction1 = new Vector3(-0.6, 2, -0.6)
    ps.direction2 = new Vector3(0.6, 3.2, 0.6)
    ps.minEmitPower = 0.6
    ps.maxEmitPower = 1.3
    ps.gravity = new Vector3(0, 0.6, 0)
    ps.emitRate = 0
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD
    ps.start()
    return ps
  }

  private controls(): Controls {
    const car = this.car!
    if (this.race?.frozen || this.checkpoints?.frozen) {
      // Countdown: hold everyone on the grid (braking from a standstill would reverse).
      car.v = 0
      return { steer: 0, throttle: 0, brake: 0 }
    }
    if (this.wrecked) return { steer: 0, throttle: 0, brake: car.v > 0.5 ? 1 : 0 }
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
      if (p.taken || this.wrecked) continue
      p.node.rotation.y = this.spin
      if (p.node.position.subtract(car.position).lengthSquared() < 2.6 * 2.6) {
        p.taken = true
        p.node.setEnabled(false)
        if (p.kind === 'repair') car.damage = Math.max(0, car.damage - 0.35)
        else if (p.kind === 'ghost') car.ghost = Math.max(car.ghost, 8)
        else car.boost = Math.max(car.boost, 20)
        if (!this.options?.auto) {
          this.sound?.chime()
          this.stats.add('powerUps')
          this.onPickup?.(p.kind)
        }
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
      if (!this.options?.auto) this.sound?.lap()
      for (const p of road.pickups()) {
        p.taken = false
        p.node.setEnabled(true)
      }
    }
    info.lap = Math.max(info.lap ?? 1, lap)
  }

  onPickup?: (kind: Pickup['kind']) => void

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

  /** One step of the game. Returns the HUD state. */
  private simulate(dt: number, car: Car, road: Road, env: Environment, chase: ChaseCamera): Hud {
    const auto = !!this.options?.auto
    const controls = this.controls()
    const wasBoosting = car.boost > 0
    car.update(dt, controls, road, env.roadsideLimit)
    if (!auto && !wasBoosting && car.boost > 0) this.sound?.chime()
    const wrongWay = this.recover(dt, controls.throttle)
    if (!auto) {
      this.sound?.update(car.speed / car.topSpeed, controls.throttle, Math.abs(car.d) > HALF_WIDTH + 0.3, car.boost > 0, car.kind === 'bike', car.skidding)
    }
    const branched = road.branch(car)
    if (branched && !auto) this.stats.add('sideRoads')
    if (branched || road.relink(car)) this.traffic?.reset()
    road.update(car.s, car.position)
    env.update(car.position)
    this.weather?.update(car.position)
    this.collect(dt)
    this.traffic?.update(dt)
    const race = this.race?.update(dt)
    if (race && race.lap > this.lastLap && !race.finished) {
      this.lastLap = race.lap
      if (!auto) this.sound?.lap()
    }
    if (race?.finished && !this.raceEnded && this.race?.results && !this.wrecked) {
      this.raceEnded = true
      const place = this.race.results.findIndex((r) => r.player) + 1
      if (!auto) {
        this.sound?.fanfare(place === 1)
        this.stats.add('races')
        if (place === 1) this.stats.add('wins')
        if (place <= 3) this.stats.add('podiums')
      }
      this.onRaceEnd?.(this.race.results)
    }

    // Horn and headlight flash.
    const horn = !auto && !this.wrecked && this.input.horn
    if (horn !== this.honking) {
      this.honking = horn
      this.sound?.horn(horn, car.kind === 'bike')
      if (horn) this.stats.add('honks')
    }
    const lightHeld = !auto && this.input.isHeld('lights')
    if (lightHeld && !this.lightHeld) this.lightsOn = !this.lightsOn
    this.lightHeld = lightHeld
    car.model.setHeadlights(this.lightsOn, !auto && !this.wrecked && this.input.flash)

    // Knocks into walls and other vehicles (car.hit is the hardest this frame, in m/s): sound, jolt, damage.
    this.knockCooldown -= dt
    if (car.hit > 3 && this.knockCooldown <= 0) {
      if (!auto) this.sound?.bump(car.hit / 20)
      chase.shake(Math.min(1, car.hit / 15))
      this.knockCooldown = 0.35
      if (!auto && car.hit > 6) this.stats.add('crashes')
      if (this.options?.damage && !this.wrecked) car.takeDamage(car.hit)
    }
    car.hit = 0
    this.clock += dt
    if (this.options?.damage) this.damaged(dt, car)
    this.explosion?.update(dt)

    this.skids!.flush()
    chase.update(car, dt)
    if (!race) this.laps(dt)
    const checkpoint = this.checkpoints?.update(dt)
    if (!auto && checkpoint) this.stats.max('bestCheckpoints', checkpoint.passed)
    if (this.checkpoints?.result && !this.checkpointEnded && !this.wrecked) {
      this.checkpointEnded = true
      this.onCheckpointEnd?.(this.checkpoints.result)
    }

    // Lifetime stats: only real driving counts.
    const moved = car.distance - this.lastDistance
    this.lastDistance = car.distance
    if (!auto && !this.race?.frozen && !this.checkpoints?.frozen) {
      this.stats.add('distance', moved)
      this.stats.add('time', dt)
      this.stats.max('topSpeed', car.speed)
    }
    this.stats.save(true)

    return {
      speed: car.speed,
      distance: car.distance,
      boosting: car.boost > 0,
      boostSeconds: car.boostSeconds,
      ghostSeconds: car.ghost,
      lights: this.lightsOn,
      wrongWay,
      ...this.lapInfo,
      race,
      checkpoint,
      damage: this.options?.damage ? car.damage : undefined,
      resuming: null,
    }
  }

  /** Damage option: smoke as it builds up; at full damage the car is wrecked and the run ends. */
  private damaged(dt: number, car: Car) {
    if (car.damage >= 1 && !this.wrecked) {
      this.wrecked = 1e-3
      if (!this.options?.auto) this.sound?.smash()
      this.explosion = new Explosion(this.scene!, car.position, VEHICLES[car.kind].color)
      car.model.root.setEnabled(false)
      car.v = car.boost = 0
      this.chase?.shake(1)
      if (!this.options?.auto) this.stats.add('wrecks')
    }
    if (this.wrecked) {
      this.wrecked += dt
      if (this.wrecked > 2 && !this.wreckSent) {
        this.wreckSent = true
        this.onWrecked?.({ mode: this.options?.mode ?? 'free', distance: car.distance, time: this.clock })
      }
    }
    if (this.smoke) {
      this.smokeAt.copyFrom(car.position).addInPlace(car.forward.scale(car.halfLen * 0.5)).addInPlace(car.up.scale(0.9))
      this.smoke.emitRate = this.wrecked ? 160 : car.damage > 0.35 ? (car.damage - 0.35) * 140 : 0
    }
  }

  private frame() {
    const { scene, car, road, env, chase } = this
    if (!scene || !car || !road || !env || !chase) return
    const dt = Math.min(this.engine.getDeltaTime() / 1000, 1 / 20)
    if (!this.paused) {
      this.input.update(dt)
      // After unpausing: hold everything still for 3, 2, 1, then GO.
      const held = this.holding > 0
      if (held) {
        this.holding -= dt
        if (this.holding <= 0) this.goFor = 0.8
      } else this.goFor -= dt
      const resuming = this.holding > 0 ? Math.ceil(this.holding) : this.goFor > 0 ? 0 : null
      const hud = held && this.lastHud ? { ...this.lastHud, resuming } : { ...this.simulate(dt, car, road, env, chase), resuming }
      this.lastHud = hud
      // Countdown beeps (race start, checkpoint start, resuming).
      const count = hud.resuming ?? hud.race?.countdown ?? hud.checkpoint?.countdown ?? null
      if (count !== this.lastCount) {
        this.lastCount = count
        if (count !== null && !this.options?.auto) this.sound?.beep(count === 0)
      }
      this.onHud?.(hud)
    }
    scene.render()
    this.afterRender?.()
  }
}
