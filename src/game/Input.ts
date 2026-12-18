export type Control = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake' | 'horn' | 'flash'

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
}

/** Keyboard + multi-touch controls. Each control is held while any key or pointer is holding it. */
export class Input {
  private held = new Map<Control, Set<string>>()
  /** Smoothed steering, -1 (left) .. 1 (right). */
  steer = 0
  onPause?: () => void

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause?.()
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

  /** Ramp digital steering so taps feel smooth rather than twitchy. */
  update(dt: number) {
    const target = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0)
    const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 8 : 4
    const delta = target - this.steer
    this.steer += Math.sign(delta) * Math.min(Math.abs(delta), rate * dt)
  }
}
