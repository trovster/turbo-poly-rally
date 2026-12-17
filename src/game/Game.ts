import { Engine, Scene } from '@babylonjs/core'
import type { Environment } from '../world/Environment'
import { City } from '../world/City'
import { Countryside } from '../world/Countryside'
import { Road } from '../world/Road'
import { Car, type Controls } from './Car'
import { ChaseCamera } from './ChaseCamera'
import type { Input } from './Input'
import type { VehicleKind } from './Vehicles'

export type EnvKind = 'city' | 'countryside'

export interface GameOptions {
  env: EnvKind
  vehicle: VehicleKind
  seed?: number
  /** drive itself (attract mode / testing) */
  auto?: boolean
}

export interface Hud {
  speed: number // m/s
  distance: number // m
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
  onHud?: (hud: Hud) => void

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
    this.road = new Road(scene, env, options.seed ?? Math.floor(Math.random() * 1e9))
    this.car = new Car(scene, options.vehicle)
    this.chase = new ChaseCamera(scene, this.car)
    this.car.update(0, { steer: 0, throttle: 0, brake: 0 }, this.road, env.roadsideLimit)
    this.chase.update(this.car, 0)
    this.env = env
    this.scene = scene
    this.paused = false
  }

  stop() {
    this.scene?.dispose()
    this.scene = this.road = this.car = this.env = this.chase = undefined
  }

  setPaused(paused: boolean) {
    this.paused = paused
    this.input.clear()
  }

  private controls(): Controls {
    const car = this.car!
    if (this.options?.auto) {
      // Simple lane-keeping autopilot: aim for the left lane centre (UK roads).
      const steer = Math.max(-1, Math.min(1, -(car.d + 3.2) * 0.25 - car.phi * 2.5))
      return { steer, throttle: car.speed < car.topSpeed * 0.8 ? 1 : 0, brake: 0 }
    }
    return { steer: this.input.steer, throttle: this.input.throttle, brake: this.input.brake }
  }

  private frame() {
    const { scene, car, road, env, chase } = this
    if (!scene || !car || !road || !env || !chase) return
    const dt = Math.min(this.engine.getDeltaTime() / 1000, 1 / 20)
    if (!this.paused) {
      this.input.update(dt)
      car.update(dt, this.controls(), road, env.roadsideLimit)
      road.update(car.s)
      env.update(car.position)
      chase.update(car, dt)
      this.onHud?.({ speed: car.speed, distance: car.distance })
    }
    scene.render()
  }
}
