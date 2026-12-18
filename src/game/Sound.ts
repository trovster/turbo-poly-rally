/** Tiny synthesised engine, wind and pickup sounds: no audio files to load. */
export class Sound {
  ctx: AudioContext
  private master: GainNode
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
    this.master.gain.value = 0
    this.master.connect(ctx.destination)

    this.filter = ctx.createBiquadFilter()
    this.filter.type = 'lowpass'
    this.filter.frequency.value = 700
    this.engineGain = ctx.createGain()
    this.engineGain.gain.value = 0.06
    this.filter.connect(this.engineGain).connect(this.master)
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
    noise.buffer = buf
    noise.loop = true
    const windFilter = ctx.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 900
    windFilter.Q.value = 0.6
    this.wind = ctx.createGain()
    this.wind.gain.value = 0
    noise.connect(windFilter).connect(this.wind).connect(this.master)
    const rumbleFilter = ctx.createBiquadFilter()
    rumbleFilter.type = 'lowpass'
    rumbleFilter.frequency.value = 180
    this.rumble = ctx.createGain()
    this.rumble.gain.value = 0
    noise.connect(rumbleFilter).connect(this.rumble).connect(this.master)
    const squealFilter = ctx.createBiquadFilter()
    squealFilter.type = 'bandpass'
    squealFilter.frequency.value = 2300
    squealFilter.Q.value = 9
    this.squeal = ctx.createGain()
    this.squeal.gain.value = 0
    noise.connect(squealFilter).connect(this.squeal).connect(this.master)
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

  /** Fade everything in (racing) or out (menu / paused). */
  setActive(on: boolean) {
    this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.15)
    if (on) this.ctx.resume()
  }

  /** Dull thump for a bump into another vehicle or a wall; strength 0–1. */
  bump(strength = 0.7) {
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
