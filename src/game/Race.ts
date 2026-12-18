import type { Scene } from '@babylonjs/core'
import type { Road } from '../world/Road'
import type { Car } from './Car'
import type { SkidMarks } from './SkidMarks'
import type { VehicleKind } from './Vehicles'

export interface RaceHud {
  position: number // 1-based
  of: number
  lap: number // 1-based, clamped to laps
  laps: number
  /** 3, 2, 1 during the countdown, 0 briefly for "GO!", then null */
  countdown: number | null
  finished: boolean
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

/** Race against AI opponents on a closed circuit. TODO: opponents, grid, countdown, positions, finish. */
export class Race {
  results?: RaceResult[]
  private laps: number

  constructor(_scene: Scene, _road: Road, _player: Car, opts: RaceOptions) {
    this.laps = opts.laps
  }

  /** True during the countdown: the player's car must stay put. */
  get frozen() {
    return false
  }

  /** Call after the player's car has moved. */
  update(_dt: number): RaceHud {
    return { position: 1, of: 1, lap: 1, laps: this.laps, countdown: null, finished: false }
  }

  dispose() {}
}
