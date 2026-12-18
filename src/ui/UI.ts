import type { EnvKind, Game, GameOptions, Hud, Mode } from '../game/Game'
import type { Input } from '../game/Input'
import type { RaceResult } from '../game/Race'
import { VEHICLES, type VehicleKind } from '../game/Vehicles'
import { circuitSamples, type Cell } from '../world/Circuit'
import { Designer, savedTrack } from './Designer'
import { PRESETS, presetCells } from '../world/Tracks'

type State = 'menu' | 'race' | 'paused' | 'design' | 'results'

const MODES: Record<Mode, { name: string; blurb: string; icon: string }> = {
  free: { name: 'Free drive', blurb: 'Endless road', icon: '&#128739;&#65039;' },
  race: { name: 'Race', blurb: 'Laps vs 3 computer racers', icon: '&#127937;' },
  traffic: { name: 'Traffic', blurb: 'Cars, vans &amp; buses', icon: '&#128678;' },
  checkpoint: { name: 'Checkpoint', blurb: 'Beat the clock', icon: '&#9201;&#65039;' },
}
const LAPS = [2, 3, 5]
const MEDALS = ['&#129351;', '&#129352;', '&#129353;']

const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0] ?? 'th')

/** Small outline of a track for the track picker. */
const miniMap = (cells: Cell[]) =>
  `<svg viewBox="0 0 10 6" aria-hidden="true"><polygon points="${cells.map((c) => `${c.x + 0.5},${c.y + 0.5}`).join(' ')}" fill="none" stroke="currentColor" stroke-width="0.55" stroke-linejoin="round"/></svg>`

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

/** The "(P)" handbrake symbol. */
const handbrakeIcon = `<svg viewBox="0 0 48 48"><g fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M13 9a19 19 0 0 0 0 30M35 9a19 19 0 0 1 0 30"/></g><text x="24" y="32" text-anchor="middle" font-size="24" font-weight="900" fill="#fff" font-family="system-ui,sans-serif">P</text></svg>`

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T

/** DOM overlay: start menu, HUD, touch controls, pause. Drives Game start/stop/pause. */
export class UI {
  private state: State = 'menu'
  private env: EnvKind = 'city'
  private vehicle: VehicleKind = 'sports'
  private crazy = false
  private mode: Mode = 'free'
  private laps = 3
  /** 'mine' = the saved designer track, otherwise a preset index */
  private track = 'mine'
  private designer: Designer
  private hudEl: HTMLElement
  private lap: HTMLElement
  private lapTime: HTMLElement
  private best: HTMLElement
  private place: HTMLElement
  private raceLap: HTMLElement
  private count: HTMLElement
  private results: HTMLElement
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
    if (saved.mode in MODES) this.mode = saved.mode
    if (LAPS.includes(saved.laps)) this.laps = saved.laps
    if (saved.track === 'mine' || PRESETS[saved.track]) this.track = String(saved.track)

    this.root.id = 'ui'
    this.root.innerHTML = this.template()
    document.body.append(this.root)
    this.mph = $(this.root, '.mph')
    this.mi = $(this.root, '.mi')
    this.hudEl = $(this.root, '.hud')
    this.lap = $(this.root, '.lap')
    this.lapTime = $(this.root, '.lt')
    this.best = $(this.root, '.best')
    this.place = $(this.root, '.place')
    this.raceLap = $(this.root, '.rlap')
    this.count = $(this.root, '.count')
    this.results = $(this.root, '.results .panel')
    this.designer = new Designer(this.root, {
      crazy: () => this.crazy,
      env: () => this.env,
      setEnv: (env) => this.choose({ env }),
      back: () => {
        this.setState('menu')
        this.syncChoices()
      },
      race: (path) => this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, circuit: circuitSamples(path) }),
      raceOpponents: (path) =>
        this.startRace({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, mode: 'race', laps: this.laps, circuit: circuitSamples(path) }),
    })
    this.game.onPickup = () => this.pop()
    this.game.onRaceEnd = (r) => this.showResults(r)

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
    const vehicles = (Object.keys(VEHICLES) as VehicleKind[])
      .map((k) => {
        const v = VEHICLES[k]
        return `<button class="veh" data-vehicle="${k}" aria-pressed="false" style="--c:${v.color}">
          <span class="pic"><img src="${ASSETS}vehicle-${k}.png" alt="" draggable="false" /></span>
          <span class="nm"><b>${v.name}</b><small>${v.blurb}</small></span>
          <span class="tick">&#10003;</span>
        </button>`
      })
      .join('')
    const modes = (Object.keys(MODES) as Mode[])
      .map((k) => `<button class="mode" data-mode="${k}" aria-pressed="false"><span class="ico">${MODES[k].icon}</span><span><b>${MODES[k].name}</b><small>${MODES[k].blurb}</small></span></button>`)
      .join('')
    const laps = LAPS.map((n) => `<button class="chip lapchip" data-laps="${n}" aria-pressed="false">${n}</button>`).join('')
    return `
      <section class="menu">
        <h1>Endless Racer</h1>
        <div class="cards">
          ${worlds[0]}
          <div class="extras">
            <button class="toggle crazy" aria-pressed="false"><span class="bolt">&#9889;</span><span><b>Crazy mode</b><small>Boosts, power-ups &amp; loops</small></span><span class="sw"><i></i></span></button>
            <button class="toggle design"><span class="bolt">&#127937;</span><span><b>Design a track</b><small>Draw your own circuit</small></span></button>
          </div>
          ${worlds[1]}
        </div>
        <div class="modes">${modes}</div>
        <div class="raceopts">
          <div class="laps"><span class="lbl">Laps</span>${laps}</div>
          <div class="tracks"></div>
        </div>
        <div class="bottom">
          <div class="vehicles">${vehicles}</div>
          <button class="start">Start</button>
        </div>
        <p class="hint">Keyboard: arrows or WASD to drive &middot; Space handbrake &middot; Esc or P to pause</p>
      </section>
      <div class="hud"><div class="lapbox"><b class="lap">Lap 1</b><span class="lt">0:00.0</span><small class="best"></small></div>
        <div class="racebox"><b class="place">1st</b><span class="rlap">Lap 1 / 3</span></div>
        <div class="badge">&#128678; Traffic</div>
        <div class="count" aria-live="polite"></div>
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
    this.root.querySelectorAll<HTMLElement>('[data-env]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ env: b.dataset.env as EnvKind })),
    )
    this.root.querySelectorAll<HTMLElement>('[data-vehicle]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ vehicle: b.dataset.vehicle as VehicleKind })),
    )
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ mode: b.dataset.mode as Mode })),
    )
    this.root.querySelectorAll<HTMLElement>('[data-laps]').forEach((b) =>
      b.addEventListener('click', () => this.choose({ laps: Number(b.dataset.laps) })),
    )
    $(this.root, '.tracks').addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-track]')
      if (t) this.choose({ track: t.dataset.track })
    })
    this.root.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => this.input.bind(b, b.dataset.c as never))
    on('.menu .start', () => this.begin())
    on('.crazy', () => this.choose({ crazy: !this.crazy }))
    on('.design', () => {
      this.setState('design')
      this.designer.open()
    })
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
      if (e.code === 'Enter' && this.state === 'menu' && !(e.target as HTMLElement).closest('button'))
        this.begin()
    })

    // Touch controls: coarse pointers, any real touch, or ?touch=1 for testing.
    const show = () => document.body.classList.add('touch')
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) show()
    addEventListener('touchstart', show, { once: true, passive: true })
    // Stop iOS pinch / gesture zoom and double-tap zoom.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(t, (e) => e.preventDefault())
    addEventListener('dblclick', (e) => e.preventDefault())
  }

  private choose(c: { env?: EnvKind; vehicle?: VehicleKind; crazy?: boolean; mode?: Mode; laps?: number; track?: string }) {
    const envChanged = c.env !== undefined && c.env !== this.env
    const crazyChanged = c.crazy !== undefined && c.crazy !== this.crazy
    this.env = c.env ?? this.env
    this.vehicle = c.vehicle ?? this.vehicle
    this.crazy = c.crazy ?? this.crazy
    this.mode = c.mode ?? this.mode
    this.laps = c.laps ?? this.laps
    this.track = c.track ?? this.track
    try {
      localStorage.setItem(STORE, JSON.stringify({ env: this.env, vehicle: this.vehicle, crazy: this.crazy, mode: this.mode, laps: this.laps, track: this.track }))
    } catch {
      /* private mode: just don't remember */
    }
    this.syncChoices()
    // The attract drive only depends on world, vehicle and crazy; mode/laps/track don't need a new scene.
    if (envChanged || c.vehicle || crazyChanged) this.attract()
  }

  /** The cells for the chosen race track (falls back to the first preset). */
  private trackCells(): Cell[] {
    return (this.track === 'mine' ? savedTrack(this.crazy) : null) ?? presetCells(PRESETS[Number(this.track)] ? Number(this.track) : 0, this.crazy)
  }

  private syncChoices() {
    const on = (sel: string, test: (b: HTMLElement) => boolean) =>
      this.root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(test(b))))
    $(this.root, '.crazy').setAttribute('aria-pressed', String(this.crazy))
    on('[data-env]', (b) => b.dataset.env === this.env)
    on('[data-vehicle]', (b) => b.dataset.vehicle === this.vehicle)
    on('[data-mode]', (b) => b.dataset.mode === this.mode)
    on('[data-laps]', (b) => Number(b.dataset.laps) === this.laps)
    const mine = savedTrack(this.crazy)
    if (this.track === 'mine' && !mine) this.track = '0'
    $(this.root, '.menu').dataset.mode = this.mode
    $(this.root, '.tracks').innerHTML =
      (mine ? [{ id: 'mine', name: 'My track', cells: mine }] : [])
        .concat(PRESETS.map((p, i) => ({ id: String(i), name: p.name, cells: p.cells })))
        .map((t) => `<button class="trk" data-track="${t.id}" aria-pressed="${t.id === this.track}">${miniMap(t.cells)}<b>${t.name}</b></button>`)
        .join('')
  }

  private setState(s: State) {
    this.state = s
    document.body.dataset.state = s
    this.input.clear()
  }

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
    this.hudEl.classList.remove('boosting', 'flash', 'popping', 'lost', 'circuit', 'racing', 'counting')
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
    this.results.innerHTML = `
      ${won ? '<div class="confetti">' + Array.from({ length: 28 }, (_, i) => `<i style="--i:${i}"></i>`).join('') + '</div>' : ''}
      <h2>${won ? 'You won! &#127942;' : rank <= 3 ? `Great race! ${ordinal(rank)} place` : `You finished ${ordinal(rank)}`}</h2>
      <ol>${rows
        .map(
          (r, i) => `<li class="${r.player ? 'you' : ''} p${i + 1}"><span class="medal">${MEDALS[i] ?? i + 1}</span><i class="swatch" style="background:${r.paint}"></i><b>${r.player ? 'You' : r.name}</b><span class="vk">${VEHICLES[r.kind]?.name ?? ''}</span><time>${r.time === null ? '&ndash;' : lapText(r.time)}</time></li>`,
        )
        .join('')}</ol>
      <div class="row"><button class="big again">Race again</button><button class="alt tomenu2">Menu</button></div>`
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
  hud = ({ speed, distance, boosting, lap, lapTime, bestLap, wrongWay, race }: Hud) => {
    const m = String(Math.round(speed * MPH))
    const d = (distance / MILE).toFixed(2)
    const lt = lapTime === undefined ? '' : lapText(lapTime)
    const rk = race ? `${race.position}/${race.of}/${race.lap}/${race.laps}/${race.countdown}` : ''
    const key = `${m}|${d}|${lap ?? ''}|${lt}|${bestLap ?? ''}|${boosting}|${!!wrongWay}|${rk}`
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
      const c = race.countdown === null ? '' : race.countdown > 0 ? String(race.countdown) : 'GO!'
      if (c !== this.count.textContent) {
        this.count.textContent = c
        this.count.classList.toggle('go', c === 'GO!')
        if (c) this.retrigger('counting')
      }
      if (!c) this.hudEl.classList.remove('counting')
    }
    if (boosting !== this.boosting) {
      this.boosting = boosting
      this.hudEl.classList.toggle('boosting', boosting)
      if (boosting) this.retrigger('flash')
    }
    this.hudEl.classList.toggle('lost', !!wrongWay)
  }
}
