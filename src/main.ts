import './style.css'
import { Game, type EnvKind, type Mode } from './game/Game'
import { Input } from './game/Input'
import type { VehicleKind } from './game/Vehicles'
import { UI, type Step } from './ui/UI'
import { DEMO, circuitSamples } from './world/Circuit'
import { PRESETS, presetCells, randomCells } from './world/Tracks'

// iOS home-screen apps under the translucent status bar can lay out one status bar short of the screen, leaving a strip at the
// bottom, and report it inconsistently. A full-screen app is the size of the screen, so when the window is full width, size the
// game from the screen (--app-h) instead of the viewport, as page content: iOS doesn't paint position: fixed in that strip.
if ((navigator as Navigator & { standalone?: boolean }).standalone) {
  const root = document.documentElement
  root.classList.add('standalone')
  const fit = () => {
    const short = Math.min(screen.width, screen.height), long = Math.max(screen.width, screen.height), w = root.clientWidth
    root.style.setProperty('--app-h', w === short ? `${long}px` : w === long ? `${short}px` : '100%')
  }
  new ResizeObserver(fit).observe(root)
  addEventListener('load', fit)
}

const canvas = document.createElement('canvas')
canvas.id = 'game'
document.querySelector('#app')!.append(canvas)

const input = new Input()
const game = new Game(canvas, input)
const ui = new UI(game, input)
game.onHud = ui.hud

// Loading screen (inline in index.html): its bar creeps along while loading; fill it and fade out once the first frames are up.
const splash = document.getElementById('splash')
const fill = document.getElementById('splash-fill')
requestAnimationFrame(() => requestAnimationFrame(() => {
  if (fill) Object.assign(fill.style, { transition: 'width 0.2s ease-out', width: '100%' })
  setTimeout(() => {
    splash?.style.setProperty('opacity', '0')
    setTimeout(() => splash?.remove(), 350)
  }, 250)
}))

// Dev shortcuts: ?menu=vehicle opens the menu at a step;
// ?env=city&vehicle=bike&mode=race|traffic|checkpoint&track=random|0..5&laps=2&seed=42&crazy&auto=1 skips the menu.
const params = new URLSearchParams(location.search)
const race = ['env', 'vehicle', 'auto', 'crazy', 'track', 'mode'].some((p) => params.has(p))
if (params.has('menu')) ui.go(params.get('menu') as Step)
else if (race) {
  const crazy = params.has('crazy')
  const track = params.get('track')
  ui.startRace({
    env: (params.get('env') as EnvKind) ?? 'countryside',
    vehicle: (params.get('vehicle') as VehicleKind) ?? 'sports',
    seed: params.has('seed') ? Number(params.get('seed')) : undefined,
    auto: params.has('auto'),
    crazy,
    mode: params.get('mode') === 'traffic' ? 'free' : ((params.get('mode') as Mode) ?? undefined),
    traffic: params.has('traffic') || params.get('mode') === 'traffic',
    damage: params.has('damage'),
    weather: params.get('weather') === 'snow' ? 'snow' : params.get('weather') === 'rain' ? 'rain' : params.get('weather') === 'fog' ? 'fog' : 'clear',
    night: params.has('night'),
    laps: Number(params.get('laps')) || undefined,
    opponents: Number(params.get('opponents')) || undefined,
    circuit:
      track === null
        ? undefined
        : circuitSamples(
            track === 'random' ? randomCells(Math.floor(Math.random() * 1e9), crazy) : PRESETS[Number(track)] ? presetCells(Number(track), crazy) : DEMO,
          ),
  })
}

// Dev only: lets test scripts inspect and steer the game.
if (import.meta.env.DEV) Object.assign(window, { game })

// Offline: sw.js (emitted by the build) precaches the whole game. Needs https or localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
