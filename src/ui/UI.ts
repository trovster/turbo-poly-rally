import type { EnvKind, Game, GameOptions, Hud } from '../game/Game'
import type { Input } from '../game/Input'
import { VEHICLES, type VehicleKind } from '../game/Vehicles'
import { circuitSamples } from '../world/Circuit'
import { Designer } from './Designer'

type State = 'menu' | 'race' | 'paused' | 'design'

const ASSETS = import.meta.env.BASE_URL + 'assets/'

const WORLDS: Record<EnvKind, { name: string; place: string; img: string }> = {
  city: { name: 'City', place: 'Grimsby & Cleethorpes', img: ASSETS + 'postcard-grimsby.jpg' },
  countryside: { name: 'Countryside', place: 'Laceby', img: ASSETS + 'postcard-laceby.jpg' },
}

const STORE = 'endless-racer'
const MPH = 2.237
const MILE = 1609.34

/** Seconds -> m:ss.s */
const lapText = (t: number) => {
  const n = Math.floor(t * 10)
  return `${Math.floor(n / 600)}:${String(Math.floor((n % 600) / 10)).padStart(2, '0')}.${n % 10}`
}

const chevrons = (flip: boolean) =>
  `<svg viewBox="0 0 48 48" ${flip ? 'style="transform:scaleX(-1)"' : ''}><path d="M10 12l12 12-12 12M26 12l12 12-12 12" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const stripes = (n: number) =>
  `<svg viewBox="0 0 48 48"><g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round">${Array.from({ length: n }, (_, i) => `<path d="M${10} ${14 + i * 10}L${38} ${8 + i * 10}"/>`).join('')}</g></svg>`

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T

/** DOM overlay: start menu, HUD, touch controls, pause. Drives Game start/stop/pause. */
export class UI {
  private state: State = 'menu'
  private env: EnvKind = 'city'
  private vehicle: VehicleKind = 'sports'
  private crazy = false
  private designer: Designer
  private hudEl: HTMLElement
  private lap: HTMLElement
  private lapTime: HTMLElement
  private best: HTMLElement
  private boosting = false
  private root = document.createElement('div')
  private mph: HTMLElement
  private mi: HTMLElement
  private shown = ''

  private game: Game
  private input: Input

  constructor(game: Game, input: Input) {
    this.game = game
    this.input = input
    const saved = (() => {
      try {
        return JSON.parse(localStorage.getItem(STORE) ?? '{}')
      } catch {
        return {}
      }
    })()
    if (saved.env in WORLDS) this.env = saved.env
    if (saved.vehicle in VEHICLES) this.vehicle = saved.vehicle
    this.crazy = saved.crazy === true

    this.root.id = 'ui'
    this.root.innerHTML = this.template()
    document.body.append(this.root)
    this.mph = $(this.root, '.mph')
    this.mi = $(this.root, '.mi')
    this.hudEl = $(this.root, '.hud')
    this.lap = $(this.root, '.lap')
    this.lapTime = $(this.root, '.lt')
    this.best = $(this.root, '.best')
    this.designer = new Designer(this.root, {
      crazy: () => this.crazy,
      back: () => this.setState('menu'),
      race: (path) => this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, circuit: circuitSamples(path) }),
    })
    this.game.onPickup = () => this.pop()

    this.wire()
    this.syncChoices()
    this.setState('menu')
    this.attract()
  }

  private template() {
    const worlds = (Object.keys(WORLDS) as EnvKind[])
      .map((k, i) => {
        const w = WORLDS[k]
        return `<button class="card ${i ? 'tilt-r' : 'tilt-l'}" data-env="${k}" aria-pressed="false">
          <img src="${w.img}" alt="" draggable="false" />
          <span class="cap"><b>${w.name}</b><small>${w.place}</small></span>
          <span class="tick">&#10003;</span>
        </button>`
      })
      .join('')
    const vehicles = (Object.keys(VEHICLES) as VehicleKind[])
      .map((k) => {
        const v = VEHICLES[k]
        return `<button class="veh" data-vehicle="${k}" aria-pressed="false">
          <i style="background:${v.color}"></i><span><b>${v.name}</b><small>${v.blurb}</small></span>
        </button>`
      })
      .join('')
    return `
      <section class="menu">
        <h1>Endless Racer</h1>
        <div class="cards">${worlds}</div>
        <div class="extras">
          <button class="toggle crazy" aria-pressed="false"><span class="bolt">&#9889;</span><span><b>Crazy mode</b><small>Boosts, power-ups &amp; loops</small></span><span class="sw"><i></i></span></button>
          <button class="toggle design"><span class="bolt">&#127937;</span><span><b>Design a track</b><small>Draw your own circuit</small></span></button>
        </div>
        <div class="bottom">
          <div class="vehicles">${vehicles}</div>
          <button class="start">Start</button>
        </div>
        <p class="hint">Keyboard: arrows or WASD to drive &middot; Esc or P to pause</p>
      </section>
      <div class="hud"><div class="lapbox"><b class="lap">Lap 1</b><span class="lt">0:00.0</span><small class="best"></small></div>
        <div class="boost">BOOST!</div><div class="wrong">Wrong way! &#8634;</div><div class="pop">&#9889;</div>
        <div class="pill"><b class="mph">0</b><small>mph</small><span class="sep"></span><span class="mi">0.00</span><small>mi</small></div>
        <button class="round pause-btn" aria-label="Pause"><svg viewBox="0 0 48 48"><path d="M16 11v26M32 11v26" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg></button></div>
      <div class="touch">
        <div class="steer"><button class="pad round" data-c="left" aria-label="Steer left">${chevrons(true)}</button><button class="pad round" data-c="right" aria-label="Steer right">${chevrons(false)}</button></div>
        <div class="pedals"><button class="pad pedal brake" data-c="brake" aria-label="Brake">${stripes(2)}</button><button class="pad pedal gas" data-c="throttle" aria-label="Accelerator">${stripes(4)}</button></div>
      </div>
      <section class="pause"><div class="panel"><h2>Paused</h2>
        <button class="big resume">Resume</button>
        <div class="row"><button class="alt restart">Restart</button><button class="alt tomenu">Menu</button></div>
      </div></section>
      <section class="rotate"><div class="panel"><div class="phone">&#128241;</div><h2>Turn your iPad sideways</h2><p>Endless Racer is played in landscape.</p></div></section>`
  }

  private wire() {
    const on = (sel: string, fn: () => void) => $(this.root, sel).addEventListener('click', fn)
    this.root.querySelectorAll<HTMLElement>('[data-env]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ env: b.dataset.env as EnvKind })),
    )
    this.root.querySelectorAll<HTMLElement>('[data-vehicle]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ vehicle: b.dataset.vehicle as VehicleKind })),
    )
    this.root.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => this.input.bind(b, b.dataset.c as never))
    on('.start', () => this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy }))
    on('.crazy', () => this.choose({ crazy: !this.crazy }))
    on('.design', () => {
      this.setState('design')
      this.designer.open()
    })
    on('.pause-btn', () => this.pause())
    on('.resume', () => this.resume())
    on('.restart', () => this.startRace(this.game.options!))
    on('.tomenu', () => this.toMenu())

    this.input.onPause = () => (this.state === 'race' ? this.pause() : this.state === 'paused' && this.resume())
    document.addEventListener('visibilitychange', () => document.hidden && this.pause())
    matchMedia('(orientation: portrait)').addEventListener('change', (e) => e.matches && this.pause())
    addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && this.state === 'menu' && !(e.target as HTMLElement).closest('button'))
        this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy })
    })

    // Touch controls: coarse pointers, any real touch, or ?touch=1 for testing.
    const show = () => document.body.classList.add('touch')
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) show()
    addEventListener('touchstart', show, { once: true, passive: true })
    // Stop iOS pinch / gesture zoom and double-tap zoom.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(t, (e) => e.preventDefault())
    addEventListener('dblclick', (e) => e.preventDefault())
  }

  private choose(c: { env?: EnvKind; vehicle?: VehicleKind; crazy?: boolean }) {
    this.env = c.env ?? this.env
    this.vehicle = c.vehicle ?? this.vehicle
    this.crazy = c.crazy ?? this.crazy
    try {
      localStorage.setItem(STORE, JSON.stringify({ env: this.env, vehicle: this.vehicle, crazy: this.crazy }))
    } catch {
      /* private mode: just don't remember */
    }
    this.syncChoices()
    this.attract()
  }

  private syncChoices() {
    $(this.root, '.crazy').setAttribute('aria-pressed', String(this.crazy))
    this.root.querySelectorAll<HTMLElement>('[data-env]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.env === this.env)))
    this.root.querySelectorAll<HTMLElement>('[data-vehicle]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vehicle === this.vehicle)))
  }

  private setState(s: State) {
    this.state = s
    document.body.dataset.state = s
    this.input.clear()
  }

  private attract() {
    this.game.start({ env: this.env, vehicle: this.vehicle, auto: true })
  }

  /** Begin a real race (also the ?env= dev shortcut). */
  startRace(opts: GameOptions) {
    this.game.start(opts)
    this.shown = ''
    this.boosting = false
    this.hudEl.classList.remove('boosting', 'flash', 'popping', 'lost', 'circuit')
    this.setState('race')
  }

  private pause() {
    if (this.state !== 'race') return
    this.game.setPaused(true)
    this.setState('paused')
  }

  private resume() {
    this.game.setPaused(false)
    this.setState('race')
  }

  private toMenu() {
    this.setState('menu')
    this.attract()
  }

  private pop() {
    this.retrigger('popping')
  }

  /** Restart a one-shot CSS animation class on the HUD. */
  private retrigger(cls: string) {
    this.hudEl.classList.remove(cls)
    void this.hudEl.offsetWidth
    this.hudEl.classList.add(cls)
  }

  /** Wired to game.onHud; only touches the DOM when the displayed text changes. */
  hud = ({ speed, distance, boosting, lap, lapTime, bestLap, wrongWay }: Hud) => {
    const m = String(Math.round(speed * MPH))
    const d = (distance / MILE).toFixed(2)
    const lt = lapTime === undefined ? '' : lapText(lapTime)
    const key = `${m}|${d}|${lap ?? ''}|${lt}|${bestLap ?? ''}|${boosting}|${!!wrongWay}`
    if (key === this.shown) return
    this.shown = key
    this.mph.textContent = m
    this.mi.textContent = d
    const circuit = lap !== undefined
    this.hudEl.classList.toggle('circuit', circuit)
    if (circuit) {
      this.lap.textContent = `Lap ${lap}`
      this.lapTime.textContent = lt
      this.best.textContent = bestLap === undefined ? '' : `Best ${lapText(bestLap)}`
    }
    if (boosting !== this.boosting) {
      this.boosting = boosting
      this.hudEl.classList.toggle('boosting', boosting)
      if (boosting) this.retrigger('flash')
    }
    this.hudEl.classList.toggle('lost', !!wrongWay)
  }
}
