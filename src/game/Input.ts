export type Control = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake' | 'horn' | 'flash' | 'lights'

const KEYS: Record<string, Control> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'throttle',
  KeyW: 'throttle',
  ArrowDown: 'brake',
  KeyS: 'brake',
  Space: 'handbrake',
  KeyH: 'horn',
  KeyF: 'flash',
  KeyL: 'lights',
}

/** Tilt steering tuning: degrees ignored around level, and degrees for full lock. */
const TILT_DEAD = 5
const TILT_LOCK = 50

/** How far a landscape device is turned like a steering wheel, -1 (left) .. 1 (right). */
function tiltSteer(beta: number, gamma: number) {
  const r = Math.PI / 180
  // Gravity in device axes (W3C beta/gamma), then in screen axes for the current rotation.
  const gx = Math.cos(beta * r) * Math.sin(gamma * r)
  const gy = -Math.sin(beta * r)
  const a = (screen.orientation?.angle ?? Number((window as { orientation?: number }).orientation ?? 0)) * r
  const right = gx * Math.cos(a) - gy * Math.sin(a)
  const up = gx * Math.sin(a) + gy * Math.cos(a)
  const deg = Math.atan2(right, -up) / r
  return Math.sign(deg) * Math.min(1, Math.max(0, (Math.abs(deg) - TILT_DEAD) / (TILT_LOCK - TILT_DEAD)))
}

/** Keyboard + multi-touch controls. Each control is held while any key or pointer is holding it. */
export class Input {
  private held = new Map<Control, Set<string>>()
  /** Smoothed steering, -1 (left) .. 1 (right). */
  steer = 0
  private tilt = false
  private tiltTarget = 0
  private tiltReq = 0

  constructor() {
    addEventListener('deviceorientation', (e) => {
      if (this.tilt && e.beta !== null && e.gamma !== null) this.tiltTarget = tiltSteer(e.beta, e.gamma)
    })
    addEventListener('keydown', (e) => {
      const c = KEYS[e.code]
      if (!c) return
      e.preventDefault()
      this.press(c, 'key:' + e.code)
    })
    addEventListener('keyup', (e) => {
      const c = KEYS[e.code]
      if (!c) return
      e.preventDefault() // stops Space "clicking" a focused menu button mid-race
      this.release(c, 'key:' + e.code)
    })
    addEventListener('blur', () => this.clear())
    document.addEventListener('visibilitychange', () => document.hidden && this.clear())
  }

  /** Wire an on-screen button to a control using Pointer Events (supports simultaneous touches). */
  bind(el: HTMLElement, control: Control) {
    el.style.touchAction = 'none'
    const up = (e: PointerEvent) => {
      this.release(control, 'ptr:' + e.pointerId)
      el.classList.toggle('pressed', this.isHeld(control))
    }
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      this.press(control, 'ptr:' + e.pointerId)
      el.classList.add('pressed')
    })
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('lostpointercapture', up)
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  press(c: Control, source: string) {
    let set = this.held.get(c)
    if (!set) this.held.set(c, (set = new Set()))
    set.add(source)
  }

  release(c: Control, source: string) {
    this.held.get(c)?.delete(source)
  }

  isHeld(c: Control) {
    return (this.held.get(c)?.size ?? 0) > 0
  }

  clear() {
    this.held.clear()
    this.steer = 0
    document.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'))
  }

  get throttle() {
    return this.isHeld('throttle') ? 1 : 0
  }

  get brake() {
    return this.isHeld('brake') ? 1 : 0
  }

  get handbrake() {
    return this.isHeld('handbrake') ? 1 : 0
  }

  get horn() {
    return this.isHeld('horn')
  }

  get flash() {
    return this.isHeld('flash')
  }

  /** Tilt steering on or off. Call from a tap (iOS asks for permission then). Resolves whether tilt is now on (null if superseded). */
  async setTilt(on: boolean): Promise<boolean | null> {
    const req = ++this.tiltReq
    this.tilt = false
    this.tiltTarget = 0
    const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined
    if (!on || !D) return false
    const allowed = !D.requestPermission || (await D.requestPermission().catch(() => 'denied')) === 'granted'
    // No sensor (e.g. a desktop): no real reading arrives.
    const ok = allowed && await new Promise<boolean>((resolve) => {
      const done = (v: boolean) => {
        clearTimeout(timer)
        removeEventListener('deviceorientation', read)
        resolve(v)
      }
      const read = (e: DeviceOrientationEvent) => e.beta !== null && done(true)
      const timer = setTimeout(() => done(false), 1500)
      addEventListener('deviceorientation', read)
    })
    if (req !== this.tiltReq) return null // superseded by a later call
    this.tilt = ok
    return ok
  }

  /** Ramp digital steering so taps feel smooth rather than twitchy; tilt eases to the wheel angle when no key or pad is held. */
  update(dt: number) {
    const target = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0)
    if (this.tilt && target === 0) {
      this.steer += (this.tiltTarget - this.steer) * Math.min(1, dt * 12)
      return
    }
    const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 8 : 4
    const delta = target - this.steer
    this.steer += Math.sign(delta) * Math.min(Math.abs(delta), rate * dt)
  }
}
