import type { CheckpointResult, EnvKind, Game, GameOptions, Hud, Mode } from '../game/Game'
import { STATS } from '../game/Car'
import type { Input } from '../game/Input'
import type { RaceResult } from '../game/Race'
import { VEHICLES, type VehicleKind } from '../game/Vehicles'
import { circuitSamples, type Cell } from '../world/Circuit'
import { PRESETS, presetCells, randomCells } from '../world/Tracks'
import { Designer, savedTrack } from './Designer'
import { Showroom } from './Showroom'

type State = 'menu' | 'race' | 'paused' | 'design' | 'results'
/** Start menu steps, in order. */
export type Step = 'mode' | 'world' | 'vehicle' | 'options'
const STEPS: Step[] = ['mode', 'world', 'vehicle', 'options']
const STEP_NAMES: Record<Step, string> = { mode: 'Mode', world: 'World', vehicle: 'Car', options: 'Options' }

const MODES: Record<Mode, { name: string; blurb: string; icon: string; color: string }> = {
  free: { name: 'Free drive', blurb: 'Go any way you like', icon: '&#128739;&#65039;', color: '#6fc35a' },
  race: { name: 'Race', blurb: 'Laps vs computer racers', icon: '&#127937;', color: '#a27ae6' },
  traffic: { name: 'Traffic', blurb: 'Cars, vans &amp; buses', icon: '&#128678;', color: '#ffb04a' },
  checkpoint: { name: 'Checkpoint', blurb: 'Beat the clock', icon: '&#9201;&#65039;', color: '#5ab0f0' },
}
const LAPS = [2, 3, 5]
const MEDALS = ['&#129351;', '&#129352;', '&#129353;']

const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0] ?? 'th')

/** Small outline of a track for the track picker, drawn like a road and framed on the track (at least 6 x 4 cells). */
const miniMap = (cells: Cell[]) => {
  const xs = cells.map((c) => c.x)
  const ys = cells.map((c) => c.y)
  const w = Math.max(6, Math.max(...xs) - Math.min(...xs) + 1)
  const h = Math.max(4, Math.max(...ys) - Math.min(...ys) + 1)
  const x0 = (Math.max(...xs) + Math.min(...xs) + 1 - w) / 2
  const y0 = (Math.max(...ys) + Math.min(...ys) + 1 - h) / 2
  const pts = cells.map((c) => `${c.x + 0.5},${c.y + 0.5}`).join(' ')
  return `<svg viewBox="${x0} ${y0} ${w} ${h}" aria-hidden="true"><polygon points="${pts}" fill="none" stroke="#fff" stroke-width="0.95" stroke-linejoin="round"/><polygon points="${pts}" fill="none" stroke="currentColor" stroke-width="0.6" stroke-linejoin="round"/></svg>`
}

const ASSETS = import.meta.env.BASE_URL + 'assets/'

const WORLDS: Record<EnvKind, { name: string; place: string; img: string }> = {
  city: { name: 'City', place: 'Grimsby & Cleethorpes', img: ASSETS + 'postcard-grimsby.jpg' },
  countryside: { name: 'Countryside', place: 'Laceby', img: ASSETS + 'postcard-laceby.jpg' },
}

const STORE = 'endless-racer'
const BEST = 'endless-racer-best'
const MPH = 2.237
const MILE = 1609.34

/** Seconds -> m:ss.s */
const lapText = (t: number) => {
  const n = Math.floor(t * 10)
  return `${Math.floor(n / 600)}:${String(Math.floor((n % 600) / 10)).padStart(2, '0')}.${n % 10}`
}
/** Countdown clock: 42.3, or 1:05.2 from a minute up. */
const clockText = (t: number) => (t >= 60 ? lapText(t) : (Math.floor(Math.max(0, t) * 10) / 10).toFixed(1))

/** Vehicle stats as 25–100 % bars, relative to the other vehicles. */
const statBars = (k: VehicleKind) =>
  (
    [
      ['Speed', 'topSpeed'],
      ['Acceleration', 'accel'],
      ['Grip', 'grip'],
    ] as const
  )
    .map(([label, f]) => {
      const all = Object.values(STATS).map((s) => s[f])
      const lo = Math.min(...all)
      const hi = Math.max(...all)
      const pct = Math.round(25 + (75 * (STATS[k][f] - lo)) / (hi - lo || 1))
      return `<span class="stat"><em>${label}</em><span class="bar"><i style="width:${pct}%"></i></span></span>`
    })
    .join('')

const chevrons = (flip: boolean) =>
  `<svg viewBox="0 0 48 48" ${flip ? 'style="transform:scaleX(-1)"' : ''}><path d="M10 12l12 12-12 12M26 12l12 12-12 12" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const stripes = (n: number) =>
  `<svg viewBox="0 0 48 48"><g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round">${Array.from({ length: n }, (_, i) => `<path d="M${10} ${14 + i * 10}L${38} ${8 + i * 10}"/>`).join('')}</g></svg>`

/** The "(P)" handbrake symbol. */
const handbrakeIcon = `<svg viewBox="0 0 48 48"><g fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M13 9a19 19 0 0 0 0 30M35 9a19 19 0 0 1 0 30"/></g><text x="24" y="32" text-anchor="middle" font-size="24" font-weight="900" fill="#fff" font-family="system-ui,sans-serif">P</text></svg>`

const confetti = () => '<div class="confetti">' + Array.from({ length: 28 }, (_, i) => `<i style="--i:${i}"></i>`).join('') + '</div>'

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T

const load = (key: string) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode: just don't remember */
  }
}

/** DOM overlay: step-by-step start menu, HUD, touch controls, pause, results. Drives Game start/stop/pause. */
export class UI {
  private state: State = 'menu'
  private step: Step = 'mode'
  private env: EnvKind = 'city'
  private vehicle: VehicleKind = 'sports'
  private crazy = false
  private mode: Mode = 'free'
  private laps = 3
  /** 'mine' = the saved designer track, 'random' = randomCells(seed), otherwise a preset index */
  private track = '0'
  private seed = Math.floor(Math.random() * 1e9)
  private preview?: { seed: number; cells: Cell[] }
  private designer: Designer
  private showroom: Showroom
  private menu: HTMLElement
  private hudEl: HTMLElement
  private lap: HTMLElement
  private lapTime: HTMLElement
  private best: HTMLElement
  private place: HTMLElement
  private raceLap: HTMLElement
  private count: HTMLElement
  private cpTime: HTMLElement
  private cpGates: HTMLElement
  private cpNext: HTMLElement
  private cheer: HTMLElement
  private results: HTMLElement
  private boosting = false
  private root = document.createElement('div')
  private mph: HTMLElement
  private mi: HTMLElement
  private shown = ''
  private advance = 0

  private game: Game
  private input: Input

  constructor(game: Game, input: Input) {
    this.game = game
    this.input = input
    const saved = load(STORE)
    if (saved.env in WORLDS) this.env = saved.env
    if (saved.vehicle in VEHICLES) this.vehicle = saved.vehicle
    this.crazy = saved.crazy === true
    if (saved.mode in MODES) this.mode = saved.mode
    if (LAPS.includes(saved.laps)) this.laps = saved.laps
    if (saved.track === 'mine' || saved.track === 'random' || PRESETS[saved.track]) this.track = String(saved.track)

    this.root.id = 'ui'
    this.root.innerHTML = this.template()
    document.body.append(this.root)
    this.menu = $(this.root, '.menu')
    this.mph = $(this.root, '.mph')
    this.mi = $(this.root, '.mi')
    this.hudEl = $(this.root, '.hud')
    this.lap = $(this.root, '.lap')
    this.lapTime = $(this.root, '.lt')
    this.best = $(this.root, '.best')
    this.place = $(this.root, '.place')
    this.raceLap = $(this.root, '.rlap')
    this.count = $(this.root, '.count')
    this.cpTime = $(this.root, '.cp-time')
    this.cpGates = $(this.root, '.cp-gates')
    this.cpNext = $(this.root, '.cp-next')
    this.cheer = $(this.root, '.cheer')
    this.results = $(this.root, '.results .panel')
    this.designer = new Designer(this.root, {
      crazy: () => this.crazy,
      env: () => this.env,
      setEnv: (env) => this.choose({ env }),
      back: () => {
        this.setState('menu')
        // Coming back from designing: pick the new track.
        if (savedTrack(this.crazy)) this.choose({ track: 'mine' })
        this.go('options')
      },
      race: (path) => this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, circuit: circuitSamples(path) }),
      raceOpponents: (path) =>
        this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, mode: 'race', laps: this.laps, circuit: circuitSamples(path) }),
    })
    // Before the first game scene exists (see Showroom).
    this.showroom = new Showroom(
      game.engine,
      [...this.root.querySelectorAll<HTMLElement>('.veh')].map((b) => {
        const kind = b.dataset.vehicle as VehicleKind
        return { el: $(b, '.view'), kind, color: VEHICLES[kind].color }
      }),
    )
    this.game.onPickup = () => this.retrigger('popping')
    this.game.onRaceEnd = (r) => this.showResults(r)
    this.game.onCheckpoint = (bonus) => this.checkpoint(bonus)
    this.game.onCheckpointEnd = (r) => this.checkpointEnd(r)

    this.wire()
    this.syncChoices()
    this.setState('menu')
    this.go(this.step)
    this.attract()
  }

  private template() {
    const steps = STEPS.map(
      (s, i) => `${i ? '<i class="dash"></i>' : ''}<button class="stp" data-goto="${s}"><span class="n">${i + 1}</span><span><small>${STEP_NAMES[s]}</small><b data-v="${s}"></b></span></button>`,
    ).join('')
    const modes = (Object.keys(MODES) as Mode[])
      .map(
        (k) => `<button class="mode" data-mode="${k}" aria-pressed="false" style="--c:${MODES[k].color}">
          <span class="ico">${MODES[k].icon}</span><b>${MODES[k].name}</b><small>${MODES[k].blurb}</small><span class="tick">&#10003;</span></button>`,
      )
      .join('')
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
        return `<button class="veh" data-vehicle="${k}" aria-pressed="false" style="--c:${v.color}">
          <span class="view"></span>
          <span class="info"><b>${v.name}</b><small>${v.blurb}</small><span class="stats">${statBars(k)}</span></span>
          <span class="tick">&#10003;</span>
        </button>`
      })
      .join('')
    const laps = LAPS.map((n) => `<button class="chip lapchip" data-laps="${n}" aria-pressed="false">${n}</button>`).join('')
    return `
      <section class="menu">
        <nav class="steps">${steps}</nav>
        <div class="m-body">
          <div class="step s-mode"><h1>Endless Racer</h1><div class="modes">${modes}</div></div>
          <div class="step s-world">${worlds}</div>
          <div class="step s-vehicle">${vehicles}</div>
          <div class="step s-options">
            <div class="opt-row">
              <button class="toggle crazy" aria-pressed="false"><span class="bolt">&#9889;</span><span><b>Crazy mode</b><small>Boosts, power-ups &amp; loops</small></span><span class="sw"><i></i></span></button>
              <div class="laps"><span class="lbl">Laps</span>${laps}</div>
            </div>
            <div class="tracks"></div>
          </div>
        </div>
        <div class="m-foot">
          <button class="alt m-back">&#8249; Back</button>
          <p class="hint">Enter next &middot; Esc back &middot; Arrows or WASD drive &middot; Space handbrake &middot; P pause</p>
          <button class="start m-next">Next &#8250;</button>
        </div>
      </section>
      <div class="hud"><div class="lapbox"><b class="lap">Lap 1</b><span class="lt">0:00.0</span><small class="best"></small></div>
        <div class="racebox"><b class="place">1st</b><span class="rlap">Lap 1 / 3</span></div>
        <div class="cpbox"><b class="cp-time">0.0</b><span class="cp-info"><span class="cp-gates"></span><span class="cp-next"></span></span><b class="cp-bonus"></b></div>
        <div class="badge">&#128678; Traffic</div>
        <div class="count" aria-live="polite"></div>
        <div class="cheer" aria-live="polite"></div>
        <div class="boost">BOOST!</div><div class="wrong">Wrong way! &#8634;</div><div class="pop">&#9889;</div>
        <div class="pill"><b class="mph">0</b><small>mph</small><span class="sep"></span><span class="mi">0.00</span><small>mi</small></div>
        <button class="round pause-btn" aria-label="Pause"><svg viewBox="0 0 48 48"><path d="M16 11v26M32 11v26" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg></button></div>
      <div class="touch">
        <div class="steer"><button class="pad round" data-c="left" aria-label="Steer left">${chevrons(true)}</button><button class="pad round" data-c="right" aria-label="Steer right">${chevrons(false)}</button></div>
        <div class="pedals"><button class="pad round hbrake" data-c="handbrake" aria-label="Handbrake">${handbrakeIcon}</button><button class="pad pedal brake" data-c="brake" aria-label="Brake">${stripes(2)}</button><button class="pad pedal gas" data-c="throttle" aria-label="Accelerator">${stripes(4)}</button></div>
      </div>
      <section class="results"><div class="panel"></div></section>
      <section class="pause"><div class="panel"><h2>Paused</h2>
        <button class="big resume">Resume</button>
        <div class="row"><button class="alt restart">Restart</button><button class="alt tomenu">Menu</button></div>
      </div></section>
      <section class="rotate"><div class="panel"><div class="phone">&#128241;</div><h2>Turn your iPad sideways</h2><p>Endless Racer is played in landscape.</p></div></section>`
  }

  private wire() {
    const on = (sel: string, fn: () => void) => $(this.root, sel).addEventListener('click', fn)
    const each = (attr: string, fn: (v: string) => void) =>
      this.root.querySelectorAll<HTMLElement>(`button[data-${attr}]`).forEach((b) => b.addEventListener('click', () => fn(b.dataset[attr]!)))
    // Picking a mode, world or vehicle moves straight on to the next step.
    each('mode', (v) => this.choose({ mode: v as Mode }, true))
    each('env', (v) => this.choose({ env: v as EnvKind }, true))
    each('vehicle', (v) => this.choose({ vehicle: v as VehicleKind }, true))
    each('laps', (v) => this.choose({ laps: Number(v) }))
    each('goto', (v) => this.go(v as Step))
    $(this.root, '.tracks').addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('.trk')
      if (!t) return
      if (t.dataset.track === undefined) {
        this.setState('design')
        this.designer.open()
      } else {
        // Tapping the chosen Random tile rolls a new track.
        if (t.dataset.track === 'random' && this.track === 'random') this.seed = Math.floor(Math.random() * 1e9)
        this.choose({ track: t.dataset.track })
      }
    })
    this.root.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => this.input.bind(b, b.dataset.c as never))
    on('.m-next', () => this.next())
    on('.m-back', () => this.back())
    on('.crazy', () => this.choose({ crazy: !this.crazy }))
    on('.pause-btn', () => this.pause())
    on('.resume', () => this.resume())
    on('.restart', () => this.startRace(this.game.options!))
    on('.tomenu', () => this.toMenu())
    this.results.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (b?.classList.contains('again')) this.startRace(this.game.options!)
      else if (b) this.toMenu()
    })

    this.input.onPause = () => (this.state === 'race' ? this.pause() : this.state === 'paused' && this.resume())
    document.addEventListener('visibilitychange', () => document.hidden && this.pause())
    matchMedia('(orientation: portrait)').addEventListener('change', (e) => e.matches && this.pause())
    addEventListener('keydown', (e) => {
      if (this.state !== 'menu' || e.repeat) return
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        if ((e.target as HTMLElement).closest('button')) return // a focused button: let Enter press it
        e.preventDefault()
        this.next()
      } else if (e.code === 'Escape') this.back()
    })

    // Touch controls: coarse pointers, any real touch, or ?touch=1 for testing.
    const show = () => document.body.classList.add('touch')
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) show()
    addEventListener('touchstart', show, { once: true, passive: true })
    // Stop iOS pinch / gesture zoom and double-tap zoom.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(t, (e) => e.preventDefault())
    addEventListener('dblclick', (e) => e.preventDefault())
  }

  /** Record a choice. Nothing restarts: the background drive keeps going until Start. */
  private choose(c: { env?: EnvKind; vehicle?: VehicleKind; crazy?: boolean; mode?: Mode; laps?: number; track?: string }, advance = false) {
    this.env = c.env ?? this.env
    this.vehicle = c.vehicle ?? this.vehicle
    this.crazy = c.crazy ?? this.crazy
    this.mode = c.mode ?? this.mode
    this.laps = c.laps ?? this.laps
    this.track = c.track ?? this.track
    store(STORE, { env: this.env, vehicle: this.vehicle, crazy: this.crazy, mode: this.mode, laps: this.laps, track: this.track })
    this.syncChoices()
    if (advance && this.state === 'menu') {
      // A moment to see the tick, then on to the next step.
      const step = this.step
      clearTimeout(this.advance)
      this.advance = window.setTimeout(() => this.step === step && this.state === 'menu' && this.next(), 280)
    }
  }

  /** Show a menu step (also the ?menu=<step> dev shortcut). */
  go(step: Step) {
    if (!STEPS.includes(step)) return
    clearTimeout(this.advance)
    this.step = step
    this.menu.dataset.step = step
    const at = STEPS.indexOf(step)
    this.root.querySelectorAll<HTMLElement>('.stp').forEach((b, i) => {
      b.classList.toggle('done', i < at)
      if (i === at) b.setAttribute('aria-current', 'step')
      else b.removeAttribute('aria-current')
      $(b, '.n').innerHTML = i < at ? '&#10003;' : String(i + 1)
    })
    const last = step === 'options'
    const next = $(this.root, '.m-next')
    next.innerHTML = last ? 'Start!' : 'Next &#8250;'
    next.classList.toggle('go', last)
    this.syncShowroom()
  }

  private next() {
    const i = STEPS.indexOf(this.step)
    if (i < STEPS.length - 1) this.go(STEPS[i + 1])
    else this.begin()
  }

  private back() {
    const i = STEPS.indexOf(this.step)
    if (i > 0) this.go(STEPS[i - 1])
  }

  /** The turning vehicles only draw while the vehicle step is on screen. */
  private syncShowroom() {
    const on = this.state === 'menu' && this.step === 'vehicle'
    this.game.afterRender = on ? () => this.showroom.render() : undefined
  }

  /** The cells for the chosen race track (falls back to the first preset). */
  private trackCells(): Cell[] {
    if (this.track === 'random') return randomCells(this.seed, this.crazy)
    return (this.track === 'mine' ? savedTrack(this.crazy) : null) ?? presetCells(PRESETS[Number(this.track)] ? Number(this.track) : 0, this.crazy)
  }

  private syncChoices() {
    const on = (sel: string, test: (b: HTMLElement) => boolean) =>
      this.root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(test(b))))
    $(this.root, '.crazy').setAttribute('aria-pressed', String(this.crazy))
    on('button[data-env]', (b) => b.dataset.env === this.env)
    on('button[data-vehicle]', (b) => b.dataset.vehicle === this.vehicle)
    on('button[data-mode]', (b) => b.dataset.mode === this.mode)
    on('button[data-laps]', (b) => Number(b.dataset.laps) === this.laps)
    const mine = savedTrack(this.crazy)
    if ((this.track === 'mine' && !mine) || (this.track !== 'mine' && this.track !== 'random' && !PRESETS[Number(this.track)])) this.track = '0'
    if (this.preview?.seed !== this.seed) this.preview = { seed: this.seed, cells: randomCells(this.seed, false) }
    this.menu.dataset.mode = this.mode
    const tiles = (mine ? [{ id: 'mine', name: 'My track', cells: mine }] : [])
      .concat(PRESETS.map((p, i) => ({ id: String(i), name: p.name, cells: p.cells })))
      .concat({ id: 'random', name: 'Random', cells: this.preview.cells })
    const tracks = $(this.root, '.tracks')
    tracks.style.setProperty('--cols', String(Math.ceil((tiles.length + 1) / 2)))
    tracks.innerHTML =
      tiles
        .map(
          (t) =>
            `<button class="trk${t.id === 'random' ? ' rnd' : ''}" data-track="${t.id}" aria-pressed="${t.id === this.track}">${miniMap(t.cells)}<b>${t.name}</b>${t.id === 'random' ? '<span class="dice">&#127922;</span>' : ''}</button>`,
        )
        .join('') + `<button class="trk design"><span class="pen">&#9999;&#65039;</span><b>Design your own</b></button>`
    // What was picked, under each step in the step bar.
    const picked: Record<Step, string> = {
      mode: MODES[this.mode].name,
      world: WORLDS[this.env].name,
      vehicle: VEHICLES[this.vehicle].name,
      options: this.crazy ? '&#9889; Crazy' : this.mode === 'race' ? `${this.laps} laps` : 'Normal',
    }
    this.root.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => (b.innerHTML = picked[b.dataset.v as Step]))
  }

  private setState(s: State) {
    this.state = s
    document.body.dataset.state = s
    this.input.clear()
    this.syncShowroom()
  }

  /** The background drive behind the menu: started on load and when returning to the menu, never by choices. */
  private attract() {
    this.game.start({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, auto: true })
  }

  /** Start from the menu with the chosen mode. */
  private begin() {
    const o: GameOptions = { env: this.env, vehicle: this.vehicle, crazy: this.crazy, mode: this.mode }
    if (this.mode === 'race') Object.assign(o, { laps: this.laps, circuit: circuitSamples(this.trackCells()) })
    this.startRace(o)
  }

  /** Begin a real race (also the ?env= dev shortcut). */
  startRace(opts: GameOptions) {
    this.game.start(opts)
    this.shown = ''
    this.boosting = false
    this.hudEl.classList.remove('boosting', 'flash', 'popping', 'lost', 'circuit', 'racing', 'counting', 'checkpoint', 'hurry', 'bonus')
    this.hudEl.dataset.mode = opts.mode ?? 'free'
    this.count.textContent = ''
    this.setState('race')
  }

  private showResults(results: RaceResult[]) {
    if (this.state !== 'race') return
    const rows = [...results].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))
    const rank = rows.findIndex((r) => r.player) + 1
    const won = rank === 1
    this.results.classList.toggle('won', won)
    this.results.classList.remove('cp')
    this.results.innerHTML = `
      ${won ? confetti() : ''}
      <h2>${won ? 'You won! &#127942;' : rank <= 3 ? `Great race! ${ordinal(rank)} place` : `You finished ${ordinal(rank)}`}</h2>
      <ol>${rows
        .map(
          (r, i) => `<li class="${r.player ? 'you' : ''} p${i + 1}"><span class="medal">${MEDALS[i] ?? i + 1}</span><i class="swatch" style="background:${r.paint}"></i><b>${r.player ? 'You' : r.name}</b><span class="vk">${VEHICLES[r.kind]?.name ?? ''}</span><time>${r.time === null ? '&ndash;' : lapText(r.time)}</time></li>`,
        )
        .join('')}</ol>
      <div class="row"><button class="big again">Race again</button><button class="alt tomenu2">Menu</button></div>`
    this.setState('results')
  }

  /** Checkpoint mode: a gate added `bonus` seconds. */
  private checkpoint(bonus: number) {
    const b = `+${Math.round(bonus)}s`
    $(this.root, '.cp-bonus').textContent = b
    this.cheer.innerHTML = `<b>Checkpoint!</b><span>${b}</span>`
    this.retrigger('bonus')
  }

  /** Checkpoint mode: the clock ran out. Best distance is kept per world. */
  private checkpointEnd(r: CheckpointResult) {
    if (this.state !== 'race') return
    const env = this.game.options?.env ?? this.env
    const bests = load(BEST)
    const prev = bests[env] as CheckpointResult | undefined
    const record = !prev || r.distance > prev.distance
    if (record) store(BEST, { ...bests, [env]: r })
    const miles = (m: number) => (m / MILE).toFixed(2)
    this.results.classList.toggle('won', record)
    this.results.classList.add('cp')
    this.results.innerHTML = `
      ${record ? confetti() : ''}
      <h2>Time&rsquo;s up! &#9201;&#65039;</h2>
      <div class="cp-sum">
        <div class="cp-main"><b>${miles(r.distance)}</b><small>miles</small></div>
        <div><b>&#128681; ${r.checkpoints}</b><small>checkpoints</small></div>
        <div><b>${lapText(r.time)}</b><small>time</small></div>
      </div>
      <p class="pb${record ? ' new' : ''}">${record ? '&#127942; New best!' : `&#127942; Best: ${miles(prev!.distance)} miles &middot; &#128681; ${prev!.checkpoints}`}</p>
      <div class="row"><button class="big again">Play again</button><button class="alt tomenu2">Menu</button></div>`
    this.setState('results')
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
    this.go('mode')
    this.seed = Math.floor(Math.random() * 1e9)
    this.syncChoices()
    this.attract()
  }

  /** Restart a one-shot CSS animation class on the HUD. */
  private retrigger(cls: string) {
    this.hudEl.classList.remove(cls)
    void this.hudEl.offsetWidth
    this.hudEl.classList.add(cls)
  }

  /** 3-2-1-GO! in the big count element (race and checkpoint modes). */
  private countdown(n: number | null) {
    const c = n === null ? '' : n > 0 ? String(n) : 'GO!'
    if (c !== this.count.textContent) {
      this.count.textContent = c
      this.count.classList.toggle('go', c === 'GO!')
      if (c) this.retrigger('counting')
    }
    if (!c) this.hudEl.classList.remove('counting')
  }

  /** Wired to game.onHud; only touches the DOM when the displayed text changes. */
  hud = ({ speed, distance, boosting, lap, lapTime, bestLap, wrongWay, race, checkpoint: cp }: Hud) => {
    const m = String(Math.round(speed * MPH))
    const d = (distance / MILE).toFixed(2)
    const lt = lapTime === undefined ? '' : lapText(lapTime)
    const rk = race ? `${race.position}/${race.of}/${race.lap}/${race.laps}/${race.countdown}` : ''
    const clock = cp ? clockText(cp.time) : ''
    const next = cp ? Math.max(0, Math.round(cp.next / 10) * 10) : 0
    const ck = cp ? `${clock}/${cp.passed}/${next}/${cp.countdown}/${cp.over}` : ''
    const key = `${m}|${d}|${lap ?? ''}|${lt}|${bestLap ?? ''}|${boosting}|${!!wrongWay}|${rk}|${ck}`
    if (key === this.shown) return
    this.shown = key
    this.mph.textContent = m
    this.mi.textContent = d
    const circuit = lap !== undefined && !race
    this.hudEl.classList.toggle('circuit', circuit)
    if (circuit) {
      this.lap.textContent = `Lap ${lap}`
      this.lapTime.textContent = lt
      this.best.textContent = bestLap === undefined ? '' : `Best ${lapText(bestLap)}`
    }
    this.hudEl.classList.toggle('racing', !!race)
    if (race) {
      this.place.innerHTML = `${ordinal(race.position)}<small> / ${race.of}</small>`
      this.raceLap.textContent = `Lap ${race.lap} / ${race.laps}`
      this.countdown(race.countdown)
    }
    this.hudEl.classList.toggle('checkpoint', !!cp)
    if (cp) {
      this.cpTime.textContent = clock
      this.cpGates.innerHTML = `&#128681; ${cp.passed}`
      this.cpNext.textContent = `${next} m`
      this.hudEl.classList.toggle('hurry', cp.time < 5 && cp.countdown === null && !cp.over)
      this.countdown(cp.countdown)
    }
    if (boosting !== this.boosting) {
      this.boosting = boosting
      this.hudEl.classList.toggle('boosting', boosting)
      if (boosting) this.retrigger('flash')
    }
    this.hudEl.classList.toggle('lost', !!wrongWay)
  }
}
