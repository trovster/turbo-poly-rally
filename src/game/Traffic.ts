import type { Scene } from '@babylonjs/core'
import type { Road } from '../world/Road'
import type { Car } from './Car'

/** Everyday traffic on the endless road. TODO: spawn, drive, bump. */
export class Traffic {
  /** called when the player hits a vehicle (for a sound) */
  onBump?: () => void

  constructor(_scene: Scene, _road: Road, _player: Car) {}

  /** Call after the player's car has moved. */
  update(_dt: number) {}

  /** The player turned onto a different road at a junction: clear and respawn on the new road. */
  reset() {}

  dispose() {}
}
