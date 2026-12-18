import { FreeCamera, Scene, Vector3 } from '@babylonjs/core'
import type { Car } from './Car'

const DIST = 7.5
const HEIGHT = 2.8

/** Follows from behind and slightly above, with frame-rate independent smoothing. */
export class ChaseCamera {
  camera: FreeCamera
  private pos: Vector3
  /** camera offset from the car: smoothed, so the camera itself never lags behind the car's speed */
  private off = new Vector3()
  private up = new Vector3(0, 1, 0)
  private dir = new Vector3(0, 0, 1)
  private shakeAmount = 0

  constructor(scene: Scene, car: Car) {
    this.camera = new FreeCamera('chase', Vector3.Zero(), scene)
    this.camera.minZ = 0.3
    this.camera.maxZ = 2000
    this.pos = car.position.subtract(car.forward.scale(DIST)).addInPlace(car.up.scale(HEIGHT))
    this.dir.copyFrom(car.forward)
    this.update(car, 0)
  }

  /** A jolt (0–1) from a knock; dies away over about half a second. */
  shake(amount: number) {
    this.shakeAmount = Math.max(this.shakeAmount, amount)
  }

  update(car: Car, dt: number) {
    const ease = (rate: number) => 1 - Math.exp(-rate * dt)
    // Look roughly where the car travels, lagging slightly behind its facing.
    this.dir = Vector3.Lerp(this.dir, car.forward, ease(5)).normalize()
    this.up = Vector3.Lerp(this.up, car.up, ease(6)).normalize()
    const speed = car.speed / car.topSpeed
    const offset = this.dir.scale(-(DIST + speed * 1.2)).addInPlace(this.up.scale(HEIGHT - speed * 0.4))
    if (dt === 0) this.off.copyFrom(offset)
    else Vector3.LerpToRef(this.off, offset, ease(10), this.off)
    this.pos = car.position.add(this.off)
    this.camera.position.copyFrom(this.pos)
    if (this.shakeAmount > 0.01) {
      const a = this.shakeAmount * 0.35
      this.camera.position.addInPlaceFromFloats((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a)
      this.shakeAmount *= Math.exp(-7 * dt)
    }
    this.camera.upVector.copyFrom(this.up)
    this.camera.setTarget(car.position.add(this.up.scale(1.2)).addInPlace(this.dir.scale(4)))
    this.camera.fov += (0.82 + speed * 0.4 + (car.boost > 0 ? 0.14 : 0) - this.camera.fov) * ease(3)
  }
}
