import './style.css'
import { Game, type EnvKind, type Mode } from './game/Game'
import { Input } from './game/Input'
import type { VehicleKind } from './game/Vehicles'
import { UI } from './ui/UI'
import { DEMO, circuitSamples } from './world/Circuit'

const canvas = document.createElement('canvas')
canvas.id = 'game'
document.querySelector('#app')!.append(canvas)

const input = new Input()
const game = new Game(canvas, input)
const ui = new UI(game, input)
game.onHud = ui.hud

// Dev shortcut: ?env=city&vehicle=bike&seed=42&auto=1 skips the menu and starts a race.
const params = new URLSearchParams(location.search)
if (params.has('env') || params.has('vehicle') || params.has('auto') || params.has('crazy') || params.has('track') || params.has('mode')) {
  ui.startRace({
    env: (params.get('env') as EnvKind) ?? 'countryside',
    vehicle: (params.get('vehicle') as VehicleKind) ?? 'sports',
    seed: params.has('seed') ? Number(params.get('seed')) : undefined,
    auto: params.has('auto'),
    crazy: params.has('crazy'),
    mode: (params.get('mode') as Mode) ?? undefined,
    laps: Number(params.get('laps')) || undefined,
    opponents: Number(params.get('opponents')) || undefined,
    circuit: params.has('track') ? circuitSamples(DEMO) : undefined,
  })
}

// Dev only: lets test scripts inspect and steer the game.
if (import.meta.env.DEV) Object.assign(window, { game })
