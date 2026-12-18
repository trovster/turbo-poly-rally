import type { RaceHud } from '../game/Race'
import type { Road } from '../world/Road'

/** Circuit overview and the nearest competitors. DOM updates are limited to ten per second. */
export class RaceRadar {
  private map: HTMLElement
  private nearby: HTMLElement
  private project = (x: number, z: number) => [x, z]
  private last = 0

  constructor(root: HTMLElement) {
    this.map = root.querySelector('.race-map')!
    this.nearby = root.querySelector('.nearby')!
  }

  reset(road: Road) {
    this.last = 0
    const samples = road.samples
    const xs = samples.map(p => p.pos.x), zs = samples.map(p => p.pos.z)
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs)
    const scale = Math.min(176 / Math.max(1, maxX - minX), 116 / Math.max(1, maxZ - minZ))
    this.project = (x, z) => [100 + (x - (minX + maxX) / 2) * scale, 70 - (z - (minZ + maxZ) / 2) * scale]
    const points = samples.filter((_, i) => i % 3 === 0).map(p => this.project(p.pos.x, p.pos.z).join(',')).join(' ')
    const start = this.project(samples[0].pos.x, samples[0].pos.z)
    this.map.innerHTML = `<small>Circuit</small><svg viewBox="0 0 200 140" role="img" aria-label="Circuit map with racer positions"><polygon points="${points}" fill="none" stroke="#fbf3e466" stroke-width="7" stroke-linejoin="round"/><polygon points="${points}" fill="none" stroke="#251d42" stroke-width="3" stroke-linejoin="round"/><path d="M${start[0] - 4} ${start[1] - 4}l8 8m-8 0l8-8" stroke="#fff" stroke-width="2"/><g class="racer-dots"></g></svg>`
  }

  update(race: RaceHud) {
    const now = performance.now()
    if (now - this.last < 100) return
    this.last = now
    const dots = this.map.querySelector('.racer-dots')
    if (!dots) return
    dots.innerHTML = [...race.markers].sort((a, b) => Number(a.player) - Number(b.player)).map(r => {
      const [x, y] = this.project(r.x, r.z)
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.player ? 5.5 : 3.5}" fill="${r.player ? '#ffb52e' : r.paint}" stroke="#fff" stroke-width="${r.player ? 2 : 1}"/>`
    }).join('')
    this.nearby.innerHTML = `<small>Close competitors</small>${race.nearby.map(r => `<div><i style="background:${r.paint}"></i><b>${r.position}. ${r.name}</b><span>${Math.round(Math.abs(r.gap))} m ${r.gap >= 0 ? 'ahead' : 'behind'}</span></div>`).join('')}`
  }
}
