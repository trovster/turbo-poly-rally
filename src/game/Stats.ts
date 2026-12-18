/** Lifetime driving stats, kept in localStorage. Only real play counts (not the menu's attract drive). */
export interface StatsData {
  /** metres driven */
  distance: number
  /** seconds spent driving (not paused or waiting at a countdown) */
  time: number
  /** fastest speed reached, m/s */
  topSpeed: number
  races: number
  wins: number
  /** finished 1st, 2nd or 3rd */
  podiums: number
  /** most gates passed in one checkpoint run */
  bestCheckpoints: number
  /** knocks into walls or vehicles */
  crashes: number
  /** runs ended by damage */
  wrecks: number
  honks: number
  powerUps: number
  /** side roads turned into */
  sideRoads: number
}

const KEY = 'endless-racer-stats'
const ZERO: StatsData = { distance: 0, time: 0, topSpeed: 0, races: 0, wins: 0, podiums: 0, bestCheckpoints: 0, crashes: 0, wrecks: 0, honks: 0, powerUps: 0, sideRoads: 0 }

export class Stats {
  data: StatsData
  private dirty = false
  private saved = 0

  constructor() {
    let stored: Partial<StatsData> = {}
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    } catch {
      /* unreadable: start afresh */
    }
    this.data = { ...ZERO }
    for (const k of Object.keys(ZERO) as (keyof StatsData)[]) if (Number.isFinite(stored[k])) this.data[k] = stored[k]!
  }

  /** Average speed over all driving, m/s. */
  get average() {
    return this.data.time > 0 ? this.data.distance / this.data.time : 0
  }

  add(k: keyof StatsData, n = 1) {
    this.data[k] += n
    this.dirty = true
  }

  max(k: keyof StatsData, n: number) {
    if (n > this.data[k]) {
      this.data[k] = n
      this.dirty = true
    }
  }

  /** Write to storage now (or, with `soon`, at most every few seconds). */
  save(soon = false) {
    if (!this.dirty || (soon && performance.now() - this.saved < 5000)) return
    this.saved = performance.now()
    this.dirty = false
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data))
    } catch {
      /* private mode: keep them for this visit only */
    }
  }

  reset() {
    this.data = { ...ZERO }
    this.dirty = true
    this.save()
  }
}
