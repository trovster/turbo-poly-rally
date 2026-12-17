import './style.css'
import { Game, type EnvKind } from './game/Game'
import { Input } from './game/Input'
import type { VehicleKind } from './game/Vehicles'

const canvas = document.createElement('canvas')
canvas.id = 'game'
document.querySelector('#app')!.append(canvas)

const input = new Input()
const game = new Game(canvas, input)

// Dev: ?env=city&vehicle=bike&seed=42&auto=1 starts straight into a race.
const params = new URLSearchParams(location.search)
game.start({
  env: (params.get('env') as EnvKind) ?? 'countryside',
  vehicle: (params.get('vehicle') as VehicleKind) ?? 'sports',
  seed: params.has('seed') ? Number(params.get('seed')) : undefined,
  auto: params.has('auto'),
})
const hud = document.createElement('div')
hud.id = 'hud'
document.body.append(hud)
game.onHud = ({ speed, distance }) => {
  hud.textContent = `${Math.round(speed * 2.237)} mph · ${(distance / 1609).toFixed(2)} mi`
}
