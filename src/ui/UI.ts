import type { CheckpointResult, EnvKind, Game, GameOptions, Hud, Mode, WreckResult } from '../game/Game'
import { STATS } from '../game/Car'
import type { Input } from '../game/Input'
import type { RaceResult } from '../game/Race'
import { VEHICLES, type VehicleKind } from '../game/Vehicles'
import { circuitSamples, type Cell } from '../world/Circuit'
import { PRESETS, presetCells, randomCells } from '../world/Tracks'
import { Designer, savedTrack } from './Designer'
import { Showroom } from './Showroom'
import { RaceRadar } from './RaceRadar'
import type { WeatherKind } from '../world/Weather'

type State = 'menu' | 'race' | 'paused' | 'design' | 'results' | 'stats'
/** Start menu steps, in order. */
export type Step = 'mode' | 'world' | 'vehicle' | 'options'
const STEPS: Step[] = ['mode', 'world', 'vehicle', 'options']
const STEP_NAMES: Record<Step, string> = { mode: 'Mode', world: 'World', vehicle: 'Vehicle', options: 'Options' }

const MODES: Record<Mode, { name: string; blurb: string; icon: string; color: string }> = {
  free: { name: 'Free drive', blurb: 'Go any way you like', icon: '&#128739;&#65039;', color: '#6fc35a' },
  race: { name: 'Race', blurb: 'Laps vs computer racers', icon: '&#127937;', color: '#a27ae6' },
  checkpoint: { name: 'Checkpoint', blurb: 'Beat the clock', icon: '&#9201;&#65039;', color: '#5ab0f0' },
}
/** On/off options on the Options step, for every mode (tilt only on touch screens). */
const TOGGLES = {
  crazy: { name: 'Crazy mode', blurb: 'Boosts, jumps &amp; loops', icon: '&#9889;' },
  traffic: { name: 'Traffic', blurb: 'Cars, vans &amp; buses', icon: '&#128652;' },
  damage: { name: 'Damage', blurb: 'Too many crashes ends it', icon: '&#128165;' },
  tilt: { name: 'Tilt to steer', blurb: 'Turn it like a wheel', icon: '&#128241;' },
}
type Toggle = keyof typeof TOGGLES
const LAPS = [2, 3, 5]
const MEDALS = ['&#129351;', '&#129352;', '&#129353;']

interface Choices extends Record<Toggle, boolean> {
  env: EnvKind
  vehicle: VehicleKind
  mode: Mode
  laps: number
  weather: WeatherKind
  night: boolean
  muted: boolean
  /** 'mine' = the saved designer track, 'random' = randomCells(seed), otherwise a preset index */
  track: string
}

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

/** The logo with its tagline (the loading screen in index.html uses logo-blank.webp, with a progress bar in the ribbon). */
const logo = `<div class="logo"><img src="${import.meta.env.BASE_URL}assets/ui/logo.webp" alt="Turbo Poly Rally" /></div>`

const ASSETS = import.meta.env.BASE_URL + 'assets/img/'

const WORLDS: Record<EnvKind, { name: string; img: string }> = {
  city: { name: 'City', img: ASSETS + 'city.webp' },
  countryside: { name: 'Countryside', img: ASSETS + 'countryside.webp' },
}

const STORE = 'tpr'
const BEST = 'tpr-best'
const MPH = 2.237
const MILE = 1609.34

/** Seconds -> m:ss.s */
const lapText = (t: number) => {
  const n = Math.floor(t * 10)
  return `${Math.floor(n / 600)}:${String(Math.floor((n % 600) / 10)).padStart(2, '0')}.${n % 10}`
}
/** Countdown clock: 42.3, or 1:05.2 from a minute up. */
const clockText = (t: number) => (t >= 60 ? lapText(t) : (Math.floor(Math.max(0, t) * 10) / 10).toFixed(1))
/** Seconds -> 45s, 12m 5s or 3h 20m */
const timeText = (s: number) => {
  const m = Math.floor(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m ? `${m}m ${Math.floor(s % 60)}s` : `${Math.floor(s)}s`
}
const miles = (m: number, dp = 2) => (m / MILE).toFixed(dp)

/** Vehicle stats as 25–100 % bars, relative to the other vehicles. */
const statBars = (k: VehicleKind) =>
  (
    [
      ['Speed', 'topSpeed'],
      ['Acceleration', 'accel'],
      ['Grip', 'grip'],
      ['Strength', 'strength'],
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
/** Speaker with sound waves (the Sound on/off toggle). */
const soundIcon = `<svg viewBox="0 0 48 48"><path d="M7 19h7l13-9v28l-13-9H7z" fill="#fff"/><g fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M33 18a8 8 0 0 1 0 12M38 13a15 15 0 0 1 0 22"/></g></svg>`
/** Horn: a flared bell with a grip and straight blast lines (not the speaker). */
const hornIcon = `<svg viewBox="0 0 48 48"><path d="M5 19h9l15-8v26l-15-8H5z" fill="#fff"/><rect x="12" y="29" width="7" height="11" rx="2" fill="#fff"/><g stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M35 12v24M40 8l3-3M40 40l3 3M41 24h4"/></g></svg>`
const soundOffIcon = `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M7 19h7l13-9v28l-13-9H7z" fill="currentColor"/><path d="m34 18 10 12m0-12L34 30" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>`
/** Headlamp with level beams: the headlights toggle. */
const lightsIcon = `<svg viewBox="0 0 48 48"><path d="M24 11c9 0 16 5 16 13s-7 13-16 13z" fill="currentColor"/><g stroke="currentColor" stroke-width="4" stroke-linecap="round"><path d="M6 15h12M6 22h12M6 29h12M6 36h12"/></g></svg>`
/** Headlamp with downward beams: flash lights. */
const flashIcon = `<svg viewBox="0 0 48 48"><path d="M24 11c9 0 16 5 16 13s-7 13-16 13z" fill="#fff"/><g stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M6 13l12 4M6 20l12 4M6 27l12 4M6 34l12 4"/></g></svg>`
const kbd = (k: string) => `<kbd>${k}</kbd>`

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

/** DOM overlay: step-by-step start menu, HUD, touch controls, pause, results, stats. Drives Game start/stop/pause. */
export class UI {
  private state: State = 'menu'
  private step: Step = 'mode'
  private c: Choices = { env: 'city', vehicle: 'sports', mode: 'free', laps: 3, track: '0', crazy: false, traffic: false, damage: false, tilt: false, weather: 'clear', night: false, muted: false }
  private seed = Math.floor(Math.random() * 1e9)
  private preview?: { seed: number; cells: Cell[] }
  private trackMarkup = ''
  private designer: Designer
  private showroom: Showroom
  private radar: RaceRadar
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
  private cpLevel: HTMLElement
  private dmg: HTMLElement
  private cheer: HTMLElement
  private results: HTMLElement
  private statsEl: HTMLElement
  private boosting = false
  private damage = 0
  private root = document.createElement('div')
  private mph: HTMLElement
  private mi: HTMLElement
  private shown = ''
  private advance = 0
  private toastTimer = 0
  private resetTimer = 0
  /** when the last checkpoint / level cheer started, so the two can share one cheer */
  private cheered = { bonus: -1e9, level: -1e9, text: '', n: 1 }

  private game: Game
  private input: Input

  constructor(game: Game, input: Input) {
    this.game = game
    this.input = input
    const saved = load(STORE)
    const c = this.c
    if (saved.env in WORLDS) c.env = saved.env
    if (saved.vehicle in VEHICLES) c.vehicle = saved.vehicle
    if (saved.mode in MODES) c.mode = saved.mode
    if (LAPS.includes(saved.laps)) c.laps = saved.laps
    if (['clear', 'rain', 'fog', 'snow'].includes(saved.weather)) c.weather = saved.weather
    c.night = saved.night === true
    c.muted = saved.muted === true
    this.game.setMuted(c.muted)
    if (saved.track === 'mine' || saved.track === 'random' || PRESETS[saved.track]) c.track = String(saved.track)
    for (const k of Object.keys(TOGGLES) as Toggle[]) c[k] = saved[k] === true
    // Traffic used to be a mode.
    if (saved.mode === 'traffic') c.traffic = true

    this.root.id = 'ui'
    this.root.innerHTML = this.template()
    document.body.append(this.root)
    this.radar = new RaceRadar(this.root)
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
    this.cpLevel = $(this.root, '.cp-lvl')
    this.dmg = $(this.root, '.dmg')
    this.cheer = $(this.root, '.cheer')
    this.results = $(this.root, '.results .panel')
    this.statsEl = $(this.root, '.statsp .panel')
    this.designer = new Designer(this.root, {
      crazy: () => this.c.crazy,
      env: () => this.c.env,
      setEnv: (env) => this.choose({ env }),
      back: () => {
        this.setState('menu')
        // Coming back from designing: pick the new track.
        if (savedTrack(this.c.crazy)) this.choose({ track: 'mine' })
        this.go('options')
      },
      race: (path) => this.startRace({ ...this.settings(), mode: 'race', laps: this.c.laps, circuit: circuitSamples(path) }),
    })
    // Before the first game scene exists (see Showroom).
    this.showroom = new Showroom(
      game.engine,
      [...this.root.querySelectorAll<HTMLElement>('.veh')].map((b) => ({ el: $(b, '.view'), kind: b.dataset.vehicle as VehicleKind })),
      $(this.root, '.m-body'),
    )
    this.game.onPickup = (kind) => {
      $(this.root, '.pop').textContent = kind === 'repair' ? '+35% health' : kind === 'ghost' ? 'Ghost mode!' : '⚡'
      this.hudEl.classList.toggle('repairing', kind === 'repair')
      this.hudEl.classList.toggle('phasing', kind === 'ghost')
      this.retrigger('popping')
    }
    this.game.onRaceEnd = (r) => this.showResults(r)
    this.game.onCheckpoint = (bonus) => this.cheerUp('bonus', bonus)
    this.game.onLevel = (level) => this.cheerUp('level', level)
    this.game.onCheckpointEnd = (r) => this.checkpointEnd(r)
    this.game.onWrecked = (r) => this.wrecked(r)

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
          <span class="cap"><b>${w.name}</b></span>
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
    const toggles = (Object.keys(TOGGLES) as Toggle[])
      .map(
        (k) =>
          `<button class="toggle" data-opt="${k}" aria-pressed="false" title="${TOGGLES[k].blurb}"><span class="ti">${TOGGLES[k].icon}</span><b>${TOGGLES[k].name}</b><span class="sw"><i></i></span></button>`,
      )
      .join('')
    const laps = LAPS.map((n) => `<button class="chip lapchip" data-laps="${n}" aria-pressed="false">${n}</button>`).join('')
    return `
      <section class="menu">
        <nav class="steps">${steps}</nav>
        <button class="st-btn" aria-label="My stats" title="My stats">&#127942;</button>
        <div class="m-body">
          <div class="step s-mode"><h1 aria-label="Turbo Poly Rally">Turbo Poly Rally</h1><div class="modes">${modes}</div></div>
          <div class="step s-world">${worlds}</div>
          <div class="step s-vehicle">${vehicles}</div>
          <div class="step s-options">
            <div class="conditions">
              <div class="condition-group"><span>Weather</span><button data-weather="clear">Clear</button><button data-weather="rain">Rain</button><button data-weather="fog">Fog</button><button data-weather="snow">Snow</button></div>
              <div class="condition-group"><span>Time</span><button data-night="false">Day</button><button data-night="true">Night</button></div>
              <div class="condition-group"><button class="sound-toggle" aria-pressed="true">Sound on</button></div>
            </div>
            <div class="toggles">${toggles}</div>
            <div class="laps"><span class="lbl">Laps</span><span class="lapset">${laps}</span></div>
            <div class="tracks"></div>
            <p class="toast" aria-live="polite"></p>
          </div>
        </div>
        <div class="m-foot">
          <button class="alt m-back">&#8249; Back</button>
          <p class="hint">Enter next &middot; Esc back &middot; Arrows or WASD drive &middot; Space handbrake &middot; H horn &middot; L lights &middot; F flash &middot; P pause</p>
          <button class="start m-next">Next &#8250;</button>
        </div>
      </section>
      <div class="hud">
        <div class="tl">
          <div class="lapbox"><b class="lap">Lap 1</b><span class="lt">0:00.0</span><small class="best"></small></div>
          <div class="racebox"><b class="place">1st</b><span class="rlap">Lap 1 / 3</span></div>
          <div class="cpbox"><small class="cp-lvl">Level 1</small><b class="cp-time">0.0</b><span class="cp-info"><span class="cp-gates"></span><span class="cp-next"></span></span><b class="cp-bonus"></b></div>
          <div class="dmg" data-lvl="ok"><span>&#128295;</span><span class="dbar"><i></i></span></div>
        </div>
        <div class="count" aria-live="polite"></div>
        <div class="cheer" aria-live="polite"></div>
        <div class="boost">BOOST!</div><div class="wrong">Wrong way! &#8634;</div><div class="pop">&#9889;</div>
        <div class="race-map"></div><div class="nearby"></div>
        <div class="pill"><span class="hud-metric"><b class="mph">0</b><small>mph</small></span><span class="sep"></span><span class="hud-metric"><b class="mi">0.00</b><small>mi</small></span><span class="power-timers"><span class="hud-metric boost-timer"><span class="power-icon">⚡</span><b>0.0</b><small>s</small></span><span class="hud-metric ghost-timer"><span class="power-icon">👻</span><b>0.0</b><small>s</small></span></span></div>
        <button class="round pause-btn" aria-label="Pause"><svg viewBox="0 0 48 48"><path d="M16 11v26M32 11v26" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg></button></div>
      <div class="touch">
        <div class="extras"><button class="pad round horn" data-c="horn" aria-label="Horn">${hornIcon}${kbd('H')}</button><button class="pad round lights" data-c="lights" aria-label="Toggle headlights">${lightsIcon}${kbd('L')}</button><button class="pad round flash" data-c="flash" aria-label="Flash lights">${flashIcon}${kbd('F')}</button></div>
        <div class="steer"><button class="pad round" data-c="left" aria-label="Steer left">${chevrons(true)}</button><button class="pad round" data-c="right" aria-label="Steer right">${chevrons(false)}</button></div>
        <div class="pedals"><button class="pad round hbrake" data-c="handbrake" aria-label="Handbrake">${handbrakeIcon}</button><button class="pad pedal brake" data-c="brake" aria-label="Brake">${stripes(2)}</button><button class="pad pedal gas" data-c="throttle" aria-label="Accelerator">${stripes(4)}</button></div>
      </div>
      <section class="results"><div class="panel"></div></section>
      <section class="statsp"><div class="panel"></div></section>
      <section class="pause"><div class="panel"><h2>Paused</h2>
        <button class="big resume">Resume ${kbd('P')}</button>
        <div class="row"><button class="alt restart">Restart ${kbd('R')}</button><button class="alt tomenu">Menu ${kbd('M')}</button></div>
        <button class="chip sound-toggle" aria-pressed="true">Sound on</button>
      </div></section>
      <section class="rotate">${logo}<div class="phone"></div><h2>Turn your device.</h2><p>Turbo Poly Rally is played in landscape.</p><small>Nothing happens? Switch off rotation lock in Control Centre.</small></section>`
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
    each('weather', (v) => this.choose({ weather: v as WeatherKind }))
    each('night', (v) => this.choose({ night: v === 'true' }))
    this.root.querySelectorAll('.sound-toggle').forEach(b => b.addEventListener('click', () => this.choose({ muted: !this.c.muted })))
    each('goto', (v) => this.go(v as Step))
    each('opt', (v) => (v === 'tilt' ? this.setTilt(!this.c.tilt) : this.choose({ [v]: !this.c[v as Toggle] })))
    $(this.root, '.s-options').addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('.trk')
      if (!t) return
      const id = t.dataset.track
      // Design your own: tap to pick the saved design (or start one); tap it again to edit.
      if (id === undefined || (id === 'mine' && this.c.track === 'mine')) {
        this.setState('design')
        this.designer.open()
      } else {
        // Tapping the chosen Random tile rolls a new track.
        if (id === 'random' && this.c.track === 'random') this.seed = Math.floor(Math.random() * 1e9)
        this.choose({ track: id })
      }
    })
    this.root.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => this.input.bind(b, b.dataset.c as never))
    on('.m-next', () => this.next())
    on('.m-back', () => this.back())
    on('.st-btn', () => this.openStats())
    on('.pause-btn', () => this.pause())
    on('.resume', () => this.resume())
    on('.restart', () => this.startRace(this.game.options!))
    on('.tomenu', () => this.toMenu())
    this.results.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (b?.classList.contains('again')) this.startRace(this.game.options!)
      else if (b) this.toMenu()
    })
    this.statsEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (b?.classList.contains('st-reset')) this.resetStats(b)
      else if (b) this.setState('menu')
    })
    // Tapping outside the stats panel closes it too.
    $(this.root, '.statsp').addEventListener('click', (e) => e.target === e.currentTarget && this.setState('menu'))
    // A soft click for every menu, option and pause tap (the sound engine may only start inside a tap).
    this.root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button:not([data-c])')) this.game.ensureSound().click()
    })

    // not the window's resize: iOS rotations and the home-screen height fix change the menu without a usable one
    new ResizeObserver(() => this.fit()).observe($(this.root, '.m-body'))
    document.addEventListener('visibilitychange', () => document.hidden && this.pause())
    matchMedia('(orientation: portrait)').addEventListener('change', (e) => e.matches && this.pause())
    addEventListener('keydown', (e) => {
      if (e.repeat) return
      const k = e.code
      if (this.state === 'race' && (k === 'KeyP' || k === 'Escape')) this.pause()
      else if (this.state === 'paused' && (k === 'KeyP' || k === 'KeyR' || k === 'KeyM')) {
        this.game.ensureSound().click()
        if (k === 'KeyP') this.resume()
        else if (k === 'KeyR') this.startRace(this.game.options!)
        else this.toMenu()
      } else if (this.state === 'stats' && k === 'Escape') this.setState('menu')
      else if (this.state === 'menu') {
        if (k === 'Enter' || k === 'NumpadEnter') {
          if ((e.target as HTMLElement).closest('button')) return // a focused button: let Enter press it
          e.preventDefault()
          this.next()
        } else if (k === 'Escape') this.back()
      }
    })

    // Key letters only where there's a keyboard: a mouse-and-keyboard computer, or once any key is pressed.
    const keys = () => document.body.classList.add('keys')
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) keys()
    addEventListener('keydown', keys, { once: true })
    // Touch controls: coarse pointers, any real touch, or ?touch=1 for testing.
    const show = () => document.body.classList.add('touch')
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) show()
    addEventListener('touchstart', show, { once: true, passive: true })
    // iOS only shows :active (the pressed look) with a touch listener somewhere.
    document.addEventListener('touchstart', () => {}, { passive: true })
    // Tilt was on last time: turn it back on at the first tap (iOS only asks for motion access inside a tap).
    if (this.c.tilt) addEventListener('click', () => this.c.tilt && this.setTilt(true, false), { once: true, capture: true })
    // Stop iOS pinch / gesture zoom. index.html stops double-tap zoom.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(t, (e) => e.preventDefault())
  }

  /** Record a choice. Nothing restarts: the background drive keeps going until Start. */
  private choose(c: Partial<Choices>, advance = false) {
    Object.assign(this.c, c)
    if (c.muted !== undefined) this.game.setMuted(c.muted)
    store(STORE, this.c)
    this.syncChoices()
    if (advance && this.state === 'menu') {
      // A moment to see the tick, then on to the next step.
      const step = this.step
      clearTimeout(this.advance)
      this.advance = window.setTimeout(() => this.step === step && this.state === 'menu' && this.next(), 280)
    }
  }

  /** Tilt steering on/off; if the device can't (or may not) tilt, switch it back off and say why. */
  private setTilt(on: boolean, tell = true) {
    this.choose({ tilt: on })
    void this.input.setTilt(on).then((ok) => {
      if (!on || ok !== false) return
      this.choose({ tilt: false })
      if (tell) this.toast(isSecureContext ? 'Tilt to steer isn&rsquo;t available here' : 'Tilt to steer needs https')
    })
  }

  private toast(html: string) {
    const t = $(this.root, '.toast')
    t.innerHTML = html
    t.classList.add('show')
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 2600)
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
    this.fit()
  }

  /** The fade behind the step bar and footer is only wanted while the step actually scrolls. */
  private fit() {
    const body = $(this.root, '.m-body')
    this.menu.classList.toggle('scrolls', body.scrollHeight > body.clientHeight + 1)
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
    const { track, crazy } = this.c
    if (track === 'random') return randomCells(this.seed, crazy)
    return (track === 'mine' ? savedTrack(crazy) : null) ?? presetCells(PRESETS[Number(track)] ? Number(track) : 0, crazy)
  }

  private syncChoices() {
    const c = this.c
    const on = (sel: string, test: (b: HTMLElement) => boolean) =>
      this.root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(test(b))))
    on('button[data-opt]', (b) => c[b.dataset.opt as Toggle])
    on('button[data-env]', (b) => b.dataset.env === c.env)
    on('button[data-vehicle]', (b) => b.dataset.vehicle === c.vehicle)
    on('button[data-mode]', (b) => b.dataset.mode === c.mode)
    on('button[data-laps]', (b) => Number(b.dataset.laps) === c.laps)
    on('button[data-weather]', (b) => b.dataset.weather === c.weather)
    on('button[data-night]', (b) => (b.dataset.night === 'true') === c.night)
    this.root.querySelectorAll<HTMLElement>('.sound-toggle').forEach(b => {
      b.innerHTML = `${c.muted ? soundOffIcon : soundIcon.replaceAll('#fff', 'currentColor').replace('<svg ', '<svg aria-hidden="true" ')}<span>${c.muted ? 'Sound off' : 'Sound on'}</span>`
      b.setAttribute('aria-pressed', String(!c.muted))
      b.setAttribute('aria-label', c.muted ? 'Enable sounds' : 'Mute sounds')
    })
    document.body.classList.toggle('tilt', c.tilt)
    // Tilt frees the left thumb: horn/lights go up into the top-left HUD column.
    const extras = $(this.root, '.extras')
    const home = c.tilt ? $(this.root, '.tl') : $(this.root, '.touch')
    if (extras.parentElement !== home) c.tilt ? home.append(extras) : home.prepend(extras)
    const mine = savedTrack(c.crazy)
    if ((c.track === 'mine' && !mine) || (c.track !== 'mine' && c.track !== 'random' && !PRESETS[Number(c.track)])) c.track = '0'
    if (this.preview?.seed !== this.seed) this.preview = { seed: this.seed, cells: randomCells(this.seed, false) }
    if (this.menu.dataset.mode !== c.mode) this.menu.dataset.mode = c.mode
    const tile = (id: string, name: string, cells: Cell[], extra = '', cls = '') =>
      `<button class="trk ${cls}" data-track="${id}" aria-pressed="${id === c.track}">${miniMap(cells)}<b>${name}</b>${extra}</button>`
    // 4 x 2: the presets, Random, and Design your own (which holds your saved design once there is one).
    const tracks =
      PRESETS.map((p, i) => tile(String(i), p.name, p.cells)).join('') +
      tile('random', 'Random', this.preview.cells, '<span class="dice">&#127922;</span><small>Tap again for another</small>') +
      (mine
        ? tile('mine', 'Design your own', mine, '<small>Tap again to edit</small>', 'design')
        : `<button class="trk design"><span class="pen">&#9999;&#65039;</span><b>Design your own</b></button>`)
    if (tracks !== this.trackMarkup) $(this.root, '.tracks').innerHTML = this.trackMarkup = tracks
    // What was picked, under each step in the step bar.
    const icons = (['crazy', 'traffic', 'damage'] as const)
      .filter((k) => c[k])
      .map((k) => TOGGLES[k].icon)
      .join('')
    const picked: Record<Step, string> = {
      mode: MODES[c.mode].name,
      world: WORLDS[c.env].name,
      vehicle: VEHICLES[c.vehicle].name,
      options: [c.mode === 'race' ? `${c.laps} laps` : '', icons].filter(Boolean).join(' ') || 'Normal',
    }
    this.root.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => (b.innerHTML = picked[b.dataset.v as Step]))
    this.fit()
  }

  private setState(s: State) {
    this.state = s
    document.body.dataset.state = s
    this.game.sound?.setActive(s === 'race' && !this.game.options?.auto)
    this.input.clear()
    this.syncShowroom()
  }

  /** The background drive behind the menu: started on load and when returning to the menu, never by choices. */
  private attract() {
    const { env, vehicle, crazy, weather, night } = this.c
    this.game.start({ env, vehicle, crazy, weather, night, auto: true })
  }

  /** The chosen world, vehicle, mode and on/off options. */
  private settings(): GameOptions {
    const { env, vehicle, mode, crazy, traffic, damage, weather, night } = this.c
    return { env, vehicle, mode, crazy, traffic, damage, weather, night }
  }

  /** Start from the menu with the chosen mode. */
  private begin() {
    const o = this.settings()
    if (o.mode === 'race') Object.assign(o, { laps: this.c.laps, circuit: circuitSamples(this.trackCells()) })
    this.startRace(o)
  }

  /** Begin a real race (also the ?env= dev shortcut). */
  startRace(opts: GameOptions) {
    this.game.start(opts)
    if (opts.mode === 'race') this.radar.reset(this.game.road!)
    this.shown = ''
    this.boosting = false
    this.damage = 0
    this.hudEl.classList.remove('boosting', 'flash', 'popping', 'lost', 'circuit', 'racing', 'counting', 'checkpoint', 'hurry', 'bonus', 'cheering', 'damaged', 'hurt')
    this.count.textContent = ''
    this.setState('race')
  }

  private showResults(results: RaceResult[]) {
    if (this.state !== 'race') return
    const rows = [...results].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))
    const rank = rows.findIndex((r) => r.player) + 1
    const won = rank === 1
    this.results.className = 'panel' + (won ? ' won' : '')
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

  /** Checkpoint mode: a gate added `bonus` seconds, or a new level started. Both in one frame share one cheer. */
  private cheerUp(kind: 'bonus' | 'level', n: number) {
    const ch = this.cheered
    const now = performance.now()
    ch[kind] = now
    if (kind === 'bonus') {
      ch.text = `+${Math.round(n)}s`
      $(this.root, '.cp-bonus').textContent = ch.text
      this.retrigger('bonus')
    } else ch.n = n
    const level = now - ch.level < 250
    this.cheer.classList.toggle('lvl', level)
    this.cheer.innerHTML = `<b>${level ? `Level ${ch.n}!` : 'Checkpoint!'}</b>${now - ch.bonus < 250 ? `<span>${ch.text}</span>` : ''}`
    this.retrigger('cheering')
  }

  /** Checkpoint mode: the clock ran out. Best distance is kept per world. */
  private checkpointEnd(r: CheckpointResult) {
    if (this.state !== 'race') return
    const env = this.game.options?.env ?? this.c.env
    const bests = load(BEST)
    const prev = bests[env] as CheckpointResult | undefined
    const record = !prev || r.distance > prev.distance
    if (record) store(BEST, { ...bests, [env]: r })
    this.results.className = 'panel cp' + (record ? ' won' : '')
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

  /** Damage option: too many knocks ended the run (any mode). */
  private wrecked(r: WreckResult) {
    if (this.state !== 'race') return
    this.results.className = 'panel cp wreck'
    this.results.innerHTML = `
      <h2>Wrecked! &#128165;</h2>
      <p class="pb">Too many bumps &ndash; time for repairs!</p>
      <div class="cp-sum">
        <div class="cp-main"><b>${miles(r.distance)}</b><small>miles</small></div>
        <div><b>${lapText(r.time)}</b><small>time</small></div>
      </div>
      <div class="row"><button class="big again">Play again</button><button class="alt tomenu2">Menu</button></div>`
    this.setState('results')
  }

  /** Lifetime stats panel. */
  private openStats() {
    this.renderStats()
    this.setState('stats')
  }

  private renderStats() {
    clearTimeout(this.resetTimer)
    const { data: d, average } = this.game.stats
    const big = [
      ['&#128739;&#65039;', miles(d.distance, 1), 'miles driven'],
      ['&#9201;&#65039;', timeText(d.time), 'time driving'],
      ['&#128663;', Math.round(average * MPH), 'mph average'],
      ['&#128640;', Math.round(d.topSpeed * MPH), 'mph top speed'],
    ]
    const small = [
      ['&#127937;', d.races, 'races'],
      ['&#127942;', d.wins, 'wins'],
      ['&#127894;&#65039;', d.podiums, 'podiums'],
      ['&#128681;', d.bestCheckpoints, 'best gate run'],
      ['&#128165;', d.crashes, 'crashes'],
      ['&#128295;', d.wrecks, 'wrecks'],
      ['&#128227;', d.honks, 'honks'],
      ['&#9889;', d.powerUps, 'power-ups'],
      ['&#8618;&#65039;', d.sideRoads, 'side roads'],
    ]
    const tiles = (list: (string | number)[][]) => list.map(([i, v, l]) => `<div><span>${i}</span><b>${v}</b><small>${l}</small></div>`).join('')
    this.statsEl.innerHTML = `
      <h2>My stats &#127942;</h2>
      <div class="st-scroll"><div class="st-big">${tiles(big)}</div><div class="st-small">${tiles(small)}</div></div>
      <div class="row"><button class="alt st-reset m-back">Reset</button><button class="start st-done m-next">Done</button></div>`
  }

  /** Reset needs a second tap within a few seconds. */
  private resetStats(b: HTMLElement) {
    if (b.classList.contains('sure')) {
      this.game.stats.reset()
      this.renderStats()
      return
    }
    b.classList.add('sure')
    b.textContent = 'Sure? Tap again'
    this.resetTimer = window.setTimeout(() => this.renderStats(), 3000)
  }

  private pause() {
    if (this.state !== 'race') return
    this.game.setPaused(true)
    this.setState('paused')
  }

  /** The game holds the car for 3, 2, 1, GO (Hud.resuming). */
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

  /** 3-2-1-GO! in the big count element (race / checkpoint start, and after unpausing). */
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
  hud = ({ speed, distance, boosting, boostSeconds, ghostSeconds, lights, lap, lapTime, bestLap, wrongWay, race, checkpoint: cp, damage, resuming }: Hud) => {
    if (this.state !== 'race') return
    if (race) this.radar.update(race)
    const boost = boostSeconds.toFixed(1)
    const ghost = ghostSeconds.toFixed(1)
    const m = String(Math.round(speed * MPH))
    const d = miles(distance)
    const lt = lapTime === undefined ? '' : lapText(lapTime)
    const rk = race ? `${race.position}/${race.of}/${race.lap}/${race.laps}/${race.countdown}` : ''
    const clock = cp ? clockText(cp.time) : ''
    const next = cp ? Math.max(0, Math.round(cp.next / 10) * 10) : 0
    const ck = cp ? `${clock}/${cp.passed}/${next}/${cp.countdown}/${cp.over}/${cp.level}` : ''
    const dm = damage === undefined ? '' : Math.round(damage * 100)
    const key = `${m}|${d}|${lap ?? ''}|${lt}|${bestLap ?? ''}|${boost}|${ghost}|${lights}|${!!wrongWay}|${rk}|${ck}|${dm}|${resuming}`
    if (key === this.shown) return
    this.shown = key
    this.mph.textContent = m
    this.mi.textContent = d
    $(this.root, '.boost-timer b').textContent = boost
    $(this.root, '.ghost-timer b').textContent = ghost
    this.hudEl.classList.toggle('ghosting', ghostSeconds > 0)
    $(this.root, '.lights').setAttribute('aria-pressed', String(lights))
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
    }
    this.hudEl.classList.toggle('checkpoint', !!cp)
    if (cp) {
      this.cpLevel.textContent = `Level ${cp.level}`
      this.cpTime.textContent = clock
      this.cpGates.innerHTML = `&#128681; ${cp.passed}`
      this.cpNext.textContent = `${next} m`
      this.hudEl.classList.toggle('hurry', cp.time < 5 && cp.countdown === null && !cp.over)
    }
    this.countdown(resuming ?? race?.countdown ?? cp?.countdown ?? null)
    this.hudEl.classList.toggle('damaged', damage !== undefined)
    if (damage !== undefined) {
      if (damage > this.damage + 0.005) this.retrigger('hurt')
      this.damage = damage
      this.dmg.style.setProperty('--hp', `${Math.round((1 - damage) * 100)}%`)
      this.dmg.dataset.lvl = damage < 0.45 ? 'ok' : damage < 0.75 ? 'warn' : 'bad'
    }
    if (boosting !== this.boosting) {
      this.boosting = boosting
      this.hudEl.classList.toggle('boosting', boosting)
      if (boosting) this.retrigger('flash')
    }
    this.hudEl.classList.toggle('lost', !!wrongWay)
  }
}
