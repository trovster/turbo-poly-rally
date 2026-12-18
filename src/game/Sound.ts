/** Tiny synthesised engine, wind and effect sounds: no audio files to load. */
export class Sound {
  private active = false
  ctx: AudioContext
  /** everything; effects play straight into it (so menu clicks work while the engine is quiet) */
  private master: GainNode
  /** engine, wind, rumble and squeal: faded in while driving, out in menus and when paused */
  private drive: GainNode
  private noise: AudioBuffer
  private hornGain?: GainNode
  private engine: OscillatorNode
  private engine2: OscillatorNode
  private engineGain: GainNode
  private filter: BiquadFilterNode
  private wind: GainNode
  private rumble: GainNode
  private squeal: GainNode

  /** Must be called from a user gesture (tap/click/key) so iOS lets audio start. */
  constructor() {
    const ctx = (this.ctx = new AudioContext())
    this.master = ctx.createGain()
    this.master.gain.value = 0.9
    this.master.connect(ctx.destination)
    this.drive = ctx.createGain()
    this.drive.gain.value = 0
    this.drive.connect(this.master)

    this.filter = ctx.createBiquadFilter()
    this.filter.type = 'lowpass'
    this.filter.frequency.value = 700
    this.engineGain = ctx.createGain()
    this.engineGain.gain.value = 0.06
    this.filter.connect(this.engineGain).connect(this.drive)
    this.engine = ctx.createOscillator()
    this.engine.type = 'sawtooth'
    this.engine2 = ctx.createOscillator()
    this.engine2.type = 'square'
    this.engine.connect(this.filter)
    this.engine2.connect(this.filter)
    this.engine.start()
    this.engine2.start()

    const noise = ctx.createBufferSource()
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    noise.buffer = this.noise = buf
    noise.loop = true
    const windFilter = ctx.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 900
    windFilter.Q.value = 0.6
    this.wind = ctx.createGain()
    this.wind.gain.value = 0
    noise.connect(windFilter).connect(this.wind).connect(this.drive)
    const rumbleFilter = ctx.createBiquadFilter()
    rumbleFilter.type = 'lowpass'
    rumbleFilter.frequency.value = 180
    this.rumble = ctx.createGain()
    this.rumble.gain.value = 0
    noise.connect(rumbleFilter).connect(this.rumble).connect(this.drive)
    const squealFilter = ctx.createBiquadFilter()
    squealFilter.type = 'bandpass'
    squealFilter.frequency.value = 2300
    squealFilter.Q.value = 9
    this.squeal = ctx.createGain()
    this.squeal.gain.value = 0
    noise.connect(squealFilter).connect(this.squeal).connect(this.drive)
    noise.start()

    // Browsers may still start suspended (e.g. dev URL shortcut): resume on the first interaction.
    const resume = () => ctx.resume()
    addEventListener('pointerdown', resume, { once: true })
    addEventListener('keydown', resume, { once: true })
  }

  /** speed01: 0..1 of top speed; bike = higher-pitched engine. */
  update(speed01: number, throttle: number, offRoad: boolean, boosting: boolean, bike: boolean, skidding = false) {
    const t = this.ctx.currentTime
    // Fake gearbox: pitch climbs then drops back at each of five "gear changes".
    const gears = 5
    const g = Math.min(speed01, 0.999) * gears
    const inGear = g - Math.floor(g)
    const base = (bike ? 95 : 55) + Math.floor(g) * 12 + inGear * (bike ? 110 : 75)
    this.engine.frequency.setTargetAtTime(base, t, 0.05)
    this.engine2.frequency.setTargetAtTime(base * 0.5, t, 0.05)
    this.filter.frequency.setTargetAtTime(500 + throttle * 900 + (boosting ? 800 : 0), t, 0.1)
    this.engineGain.gain.setTargetAtTime(0.035 + throttle * 0.045, t, 0.1)
    this.wind.gain.setTargetAtTime(speed01 * speed01 * (boosting ? 0.16 : 0.08), t, 0.2)
    this.rumble.gain.setTargetAtTime(offRoad ? speed01 * 0.35 : 0, t, 0.1)
    this.squeal.gain.setTargetAtTime(skidding && !offRoad ? 0.25 + speed01 * 0.35 : 0, t, 0.05)
  }

  /** Fade driving audio and gate gameplay effects. Menu clicks remain available. */
  setActive(on: boolean) {
    this.active = on
    this.drive.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.15)
    if (!on) this.horn(false)
    this.ctx.resume()
  }

  /** Master switch: silences the engine, effects and menu clicks, including sounds already playing. */
  setMuted(muted: boolean) {
    this.master.gain.cancelScheduledValues(this.ctx.currentTime)
    this.master.gain.setValueAtTime(muted ? 0 : 0.9, this.ctx.currentTime)
  }

  /** One note: frequency (Hz), start delay and length (s), waveform, volume, optional slide to another frequency. */
  private tone(freq: number, at: number, len: number, type: OscillatorType = 'triangle', vol = 0.12, to?: number, menu = false) {
    if (!menu && !this.active) return
    const t = this.ctx.currentTime + at
    const o = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len)
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(vol, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.001, t + len)
    o.connect(gain).connect(this.master)
    o.start(t)
    o.stop(t + len + 0.02)
  }

  /** Soft tick for menu taps. */
  click() {
    this.tone(1100, 0, 0.05, 'triangle', 0.07, 700, true)
  }

  /** Countdown: a short beep for 3, 2, 1 and a long high one for GO. */
  beep(go = false) {
    if (go) this.tone(1320, 0, 0.5, 'square', 0.07)
    else this.tone(660, 0, 0.16, 'square', 0.06)
  }

  /** Ding-ding for a completed lap. */
  lap() {
    this.tone(880, 0, 0.18)
    this.tone(1320, 0.12, 0.3)
  }

  /** Little arpeggio for reaching a new level. */
  levelUp() {
    ;[784, 988, 1175, 1568].forEach((f, i) => this.tone(f, i * 0.07, 0.25, 'triangle', 0.1))
  }

  /** Ta-da for finishing a race (bigger if you won). */
  fanfare(won = true) {
    const notes = won ? [523, 659, 784, 1047, 784, 1047] : [523, 659, 784]
    notes.forEach((f, i) => this.tone(f, i * 0.13, i === notes.length - 1 ? 0.7 : 0.16, 'square', 0.06))
  }

  /** Low double buzz: time's up. */
  buzzer() {
    this.tone(220, 0, 0.35, 'sawtooth', 0.09, 180)
    this.tone(196, 0.4, 0.6, 'sawtooth', 0.09, 140)
  }

  /** Crunch: a burst of filtered noise with a thump (wrecked). */
  smash() {
    if (!this.active) return
    const t = this.ctx.currentTime
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(3000, t)
    filter.frequency.exponentialRampToValueAtTime(200, t + 0.6)
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(0.5, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7)
    src.connect(filter).connect(gain).connect(this.master)
    src.start(t, Math.random())
    src.stop(t + 0.75)
    this.bump(1)
  }

  /** Two-tone car horn while held (higher and thinner for the bike). */
  horn(on: boolean, bike = false) {
    if (on && !this.active) return
    if (!on) {
      this.hornGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03)
      return
    }
    if (!this.hornGain) {
      this.hornGain = this.ctx.createGain()
      this.hornGain.gain.value = 0
      const filter = this.ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 2200
      filter.connect(this.hornGain).connect(this.master)
      this.hornOsc = [0, 1].map(() => {
        const o = this.ctx.createOscillator()
        o.type = 'square'
        o.connect(filter)
        o.start()
        return o
      })
    }
    const [a, b] = bike ? [560, 700] : [392, 494]
    this.hornOsc[0].frequency.value = a
    this.hornOsc[1].frequency.value = b
    this.hornGain.gain.setTargetAtTime(0.07, this.ctx.currentTime, 0.02)
  }
  private hornOsc: OscillatorNode[] = []

  /** Dull thump for a bump into another vehicle or a wall; strength 0–1. */
  bump(strength = 0.7) {
    if (!this.active) return
    const t = this.ctx.currentTime
    const o = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    o.type = 'sine'
    o.frequency.setValueAtTime(140, t)
    o.frequency.exponentialRampToValueAtTime(45, t + 0.25)
    gain.gain.setValueAtTime(0.15 + 0.45 * Math.min(1, strength), t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
    o.connect(gain).connect(this.master)
    o.start(t)
    o.stop(t + 0.32)
  }

  /** Bright rising chime for a power-up. */
  chime() {
    if (!this.active) return
    const t = this.ctx.currentTime
    ;[660, 880, 1320].forEach((f, i) => {
      const o = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      o.type = 'triangle'
      o.frequency.value = f
      gain.gain.setValueAtTime(0, t + i * 0.06)
      gain.gain.linearRampToValueAtTime(0.12, t + i * 0.06 + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.06 + 0.35)
      o.connect(gain).connect(this.master)
      o.start(t + i * 0.06)
      o.stop(t + i * 0.06 + 0.4)
    })
  }
}
