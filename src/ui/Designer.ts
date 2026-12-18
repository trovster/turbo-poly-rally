import type { EnvKind } from '../game/Game'
import { adjacent, isClosed, isStraight, type Cell } from '../world/Circuit'

const COLS = 10
const ROWS = 6
const PAD = 14
const STORE = 'endless-racer-track'

const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y
const key = (c: Cell) => c.x + ',' + c.y
const dir = (a: Cell, b: Cell) => ({ x: b.x - a.x, y: b.y - a.y })

/** Corner points of a closed rectilinear outline -> every grid cell along it. */
function poly(pts: [number, number][]): Cell[] {
  const out: Cell[] = []
  pts.forEach(([x0, y0], i) => {
    const [x1, y1] = pts[(i + 1) % pts.length]
    const dx = Math.sign(x1 - x0)
    const dy = Math.sign(y1 - y0)
    for (let x = x0, y = y0; x !== x1 || y !== y1; x += dx, y += dy) out.push({ x, y })
  })
  return out
}

export const PRESETS = [
  { name: 'Oval', cells: poly([[1, 1], [8, 1], [8, 4], [1, 4]]), loops: ['4,1', '5,4'] },
  { name: 'Zig-zag', cells: poly([[1, 2], [1, 1], [3, 1], [3, 2], [5, 2], [5, 1], [7, 1], [7, 2], [8, 2], [8, 4], [1, 4]]), loops: ['4,4'] },
  { name: 'Big L', cells: poly([[1, 0], [3, 0], [3, 3], [8, 3], [8, 5], [1, 5]]), loops: ['5,3', '4,5'] },
]

/** A preset as race cells (loop-the-loops only in crazy mode). */
export const presetCells = (i: number, crazy: boolean): Cell[] =>
  PRESETS[i].cells.map((c) => ({ x: c.x, y: c.y, loop: crazy && PRESETS[i].loops.includes(key(c)) ? true : undefined }))

/** Saved designer track from localStorage, validated; null if nothing usable. */
function readSaved(): { path: Cell[]; closed: boolean } | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    const path: Cell[] = s.path.map(([x, y, l]: number[]) => ({ x, y, loop: l ? true : undefined }))
    if (!path.every((c) => Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < COLS && c.y < ROWS)) return null
    return { path, closed: !!s.closed && isClosed(path) }
  } catch {
    return null
  }
}

/** The finished saved track, or null if there isn't a valid closed one. */
export function savedTrack(crazy: boolean): Cell[] | null {
  const s = readSaved()
  return s?.closed ? s.path.map((c) => ({ x: c.x, y: c.y, loop: crazy && c.loop ? true : undefined })) : null
}

const GRASS = ['#b4d68a', '#a9cf80']
const TREE = ['#5e9e52', '#7bbb62']
const PAVE = ['#d3cfdb', '#c6c1d0']
const WALLS = ['#e8a58a', '#c9786a', '#f1d6a0', '#9fb7d9', '#d9a0b8']

export interface DesignerHooks {
  crazy: () => boolean
  env: () => EnvKind
  setEnv: (env: EnvKind) => void
  back: () => void
  /** free lap session on this circuit */
  race: (path: Cell[]) => void
  /** race against computer opponents on this circuit */
  raceOpponents: (path: Cell[]) => void
}

/** Track designer overlay: draw a closed road on a grid map with a finger or mouse. */
export class Designer {
  private el = document.createElement('section')
  private cv: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private stage: HTMLElement
  private hint: HTMLElement
  private raceBtns: HTMLButtonElement[]
  private hooks: DesignerHooks
  private path: Cell[] = []
  private closed = false
  private cell = 80
  private celebrate = -1e9
  private drawing = false
  private prev?: { x: number; y: number }
  private down?: Cell | null
  private hintTimer = 0

  constructor(parent: HTMLElement, hooks: DesignerHooks) {
    this.hooks = hooks
    this.el.className = 'designer'
    this.el.innerHTML = `
      <div class="d-top">
        <button class="alt d-back">&#8249; Back</button>
        <h2>Design a track</h2>
        <span class="d-crazy">&#9889; Crazy</span>
        <div class="d-world">
          <button class="chip" data-world="city" aria-pressed="false">&#127970; City</button>
          <button class="chip" data-world="countryside" aria-pressed="false">&#127795; Countryside</button>
        </div>
      </div>
      <div class="d-stage"><canvas class="d-map"></canvas></div>
      <p class="d-hint"></p>
      <div class="d-bar">
        <div class="d-group"><button class="chip d-undo">&#8630; Undo</button><button class="chip d-clear">Clear</button></div>
        <div class="d-group"><span class="d-try">Try:</span>${PRESETS.map((p, i) => `<button class="chip d-preset" data-i="${i}">${p.name}</button>`).join('')}</div>
        <div class="d-group"><button class="start d-race" disabled>Race!</button><button class="start d-vs" disabled>Race opponents</button></div>
      </div>`
    parent.append(this.el)
    const q = <T extends HTMLElement>(s: string) => this.el.querySelector(s) as T
    this.cv = q('.d-map')
    this.ctx = this.cv.getContext('2d')!
    this.stage = q('.d-stage')
    this.hint = q('.d-hint')
    this.raceBtns = [q('.d-race'), q('.d-vs')]

    this.load()
    q('.d-back').addEventListener('click', () => hooks.back())
    q('.d-undo').addEventListener('click', () => this.undo())
    q('.d-clear').addEventListener('click', () => this.set([], false))
    this.el.querySelectorAll<HTMLElement>('.d-preset').forEach((b) => b.addEventListener('click', () => this.preset(Number(b.dataset.i))))
    this.raceBtns[0].addEventListener('click', () => this.raceBtns[0].disabled || hooks.race(this.cells()))
    this.raceBtns[1].addEventListener('click', () => this.raceBtns[1].disabled || hooks.raceOpponents(this.cells()))
    this.el.querySelectorAll<HTMLElement>('[data-world]').forEach((b) =>
      b.addEventListener('click', () => {
        hooks.setEnv(b.dataset.world as EnvKind)
        this.refresh()
      }),
    )

    this.cv.addEventListener('pointerdown', (e) => this.onDown(e))
    this.cv.addEventListener('pointermove', (e) => this.onMove(e))
    this.cv.addEventListener('pointerup', (e) => this.onUp(e))
    this.cv.addEventListener('pointercancel', () => this.cancel())
    new ResizeObserver(() => this.fit()).observe(this.stage)
  }

  open() {
    this.fit()
    this.refresh()
  }

  /** The finished path, without loops when crazy mode is off. */
  private cells(): Cell[] {
    const crazy = this.hooks.crazy()
    return this.path.map((c) => ({ x: c.x, y: c.y, loop: crazy && c.loop ? true : undefined }))
  }

  private get city() {
    return this.hooks.env() === 'city'
  }

  // ---------- state ----------

  private set(path: Cell[], closed: boolean) {
    this.path = path
    this.closed = closed && isClosed(path)
    if (this.closed) this.celebrate = performance.now()
    this.refresh()
    if (this.closed) this.animate()
  }

  private undo() {
    if (this.closed) this.closed = false
    else this.path.pop()
    this.refresh()
  }

  private preset(i: number) {
    this.set(presetCells(i, this.hooks.crazy()), true)
  }

  private load() {
    const s = readSaved()
    if (s) {
      this.path = s.path
      this.closed = s.closed
    }
  }

  private save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({ path: this.path.map((c) => (c.loop ? [c.x, c.y, 1] : [c.x, c.y])), closed: this.closed }))
    } catch {
      /* private mode */
    }
  }

  /** Update buttons, hint text and canvas after any change. */
  private refresh() {
    this.save()
    const ready = this.closed && isClosed(this.path)
    this.raceBtns.forEach((b) => (b.disabled = !ready))
    this.raceBtns[0].classList.toggle('ready', ready)
    this.el.classList.toggle('is-city', this.city)
    this.el.querySelectorAll<HTMLElement>('[data-world]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.world === this.hooks.env())))
    const n = this.path.length
    const crazy = this.hooks.crazy()
    this.el.classList.toggle('is-crazy', crazy)
    this.say(
      this.closed
        ? crazy
          ? 'Ready to race! Tap a straight bit of road to add a loop-the-loop'
          : 'Ready to race!'
        : n === 0
          ? 'Draw a road and join it back to the flag'
          : n < 4
            ? 'Keep going, drag along the squares'
            : 'Nearly there, now join it back to the flag',
      this.closed,
    )
    this.draw()
  }

  private say(text: string, ok = false) {
    this.hint.textContent = text
    this.hint.classList.toggle('ok', ok)
  }

  // ---------- pointer ----------

  private pos(e: PointerEvent) {
    const r = this.cv.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private cellAt(x: number, y: number): Cell | null {
    const gx = Math.floor((x - PAD) / this.cell)
    const gy = Math.floor((y - PAD) / this.cell)
    return gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS ? null : { x: gx, y: gy }
  }

  private onDown(e: PointerEvent) {
    e.preventDefault()
    this.cv.setPointerCapture(e.pointerId)
    const p = this.pos(e)
    this.prev = p
    this.down = this.cellAt(p.x, p.y)
    this.drawing = !this.closed
    if (this.drawing && this.down) this.handle(this.down)
  }

  private onMove(e: PointerEvent) {
    if (!this.drawing || this.closed) return
    const p = this.pos(e)
    const from = this.prev ?? p
    const n = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / (this.cell / 4)))
    for (let i = 1; i <= n; i++) {
      const c = this.cellAt(from.x + ((p.x - from.x) * i) / n, from.y + ((p.y - from.y) * i) / n)
      if (c) this.handle(c)
    }
    this.prev = p
  }

  private onUp(e: PointerEvent) {
    const p = this.pos(e)
    const c = this.cellAt(p.x, p.y)
    // Tap on a finished circuit: toggle a loop-the-loop.
    if (this.closed && !this.drawing && c && this.down && same(c, this.down)) this.toggleLoop(c)
    this.cancel()
  }

  private cancel() {
    this.drawing = false
    this.prev = undefined
    this.down = undefined
  }

  private toggleLoop(c: Cell) {
    if (!this.hooks.crazy()) return
    const i = this.path.findIndex((q) => same(q, c))
    if (i < 0) return
    const cell = this.path[i]
    if (!isStraight(this.path, i)) return this.flash('Loops go on straight bits of road')
    if (!cell.loop) {
      // Keep at least one plain straight for the start line.
      const plain = this.path.filter((q, k) => k !== i && !q.loop && isStraight(this.path, k)).length
      if (!plain) return this.flash('Leave one straight for the start')
    }
    cell.loop = cell.loop ? undefined : true
    this.refresh()
  }

  private flash(text: string) {
    this.say(text)
    clearTimeout(this.hintTimer)
    this.hintTimer = window.setTimeout(() => this.refresh(), 1800)
  }

  /** Apply a touched cell: start, extend, undo by going back, or close the loop. */
  private handle(c: Cell) {
    const p = this.path
    const last = p[p.length - 1]
    const before = p.length
    if (!last) p.push({ x: c.x, y: c.y })
    else if (!same(c, last)) {
      if (p.length > 1 && same(c, p[p.length - 2])) p.pop()
      else if (adjacent(last, c)) this.extend(c)
      else if (Math.abs(c.x - last.x) === 1 && Math.abs(c.y - last.y) === 1 && !p.some((q) => same(q, c))) {
        // A fast diagonal swipe skipped a cell: go round whichever corner is free.
        const via = [{ x: c.x, y: last.y }, { x: last.x, y: c.y }].find((m) => !p.some((q) => same(q, m)))
        if (via) {
          this.extend(via)
          this.extend(c)
        }
      }
    }
    if (this.closed) {
      this.drawing = false
      this.celebrate = performance.now()
      this.animate()
    }
    if (this.closed || p.length !== before || !last) this.refresh()
  }

  private extend(c: Cell) {
    const p = this.path
    if (same(c, p[0])) {
      if (p.length >= 4) this.closed = isClosed(p)
    } else if (!p.some((q) => same(q, c))) p.push({ x: c.x, y: c.y })
  }

  // ---------- drawing ----------

  private fit() {
    const w = this.stage.clientWidth
    const h = this.stage.clientHeight
    if (!w || !h) return
    this.cell = Math.max(40, Math.floor(Math.min((w - 2 * PAD) / COLS, (h - 2 * PAD - 16) / ROWS)))
    const cw = COLS * this.cell + 2 * PAD
    const ch = ROWS * this.cell + 2 * PAD
    const dpr = Math.min(devicePixelRatio, 2)
    this.cv.style.width = cw + 'px'
    this.cv.style.height = ch + 'px'
    this.cv.width = Math.round(cw * dpr)
    this.cv.height = Math.round(ch * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.draw()
  }

  private animate() {
    const tick = () => {
      this.draw()
      if (performance.now() - this.celebrate < 900) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

  /** Index of the cell that carries the start line (matches circuitSamples). */
  private startIndex() {
    if (!this.closed) return 0
    return Math.max(0, this.path.findIndex((c, i) => isStraight(this.path, i) && !c.loop))
  }

  /** Centre line through cell middles: straights, and quarter-circles at corners. */
  private trace() {
    const { ctx, cell: s, path } = this
    const n = path.length
    const px = (g: number) => PAD + (g + 0.5) * s
    ctx.beginPath()
    path.forEach((c, i) => {
      const din = this.closed || i > 0 ? dir(path[(i - 1 + n) % n], c) : null
      const dout = this.closed || i < n - 1 ? dir(c, path[(i + 1) % n]) : null
      const entry = din ? { x: c.x - din.x / 2, y: c.y - din.y / 2 } : c
      if (i === 0) ctx.moveTo(px(entry.x), px(entry.y))
      if (din && dout && (din.x !== dout.x || din.y !== dout.y)) {
        const o = { x: c.x - din.x / 2 + dout.x / 2, y: c.y - din.y / 2 + dout.y / 2 }
        const a0 = Math.atan2(entry.y - o.y, entry.x - o.x)
        const a1 = Math.atan2(c.y + dout.y / 2 - o.y, c.x + dout.x / 2 - o.x)
        let d = a1 - a0
        d = Math.atan2(Math.sin(d), Math.cos(d))
        ctx.arc(px(o.x), px(o.y), s / 2, a0, a0 + d, d < 0)
      } else {
        ctx.lineTo(px(dout ? c.x + dout.x / 2 : c.x), px(dout ? c.y + dout.y / 2 : c.y))
      }
    })
    if (this.closed) ctx.closePath()
  }

  private draw() {
    const { ctx, cell: s, path } = this
    const W = COLS * s + 2 * PAD
    const H = ROWS * s + 2 * PAD
    const cx = (x: number) => PAD + (x + 0.5) * s
    const city = this.city
    ctx.clearRect(0, 0, W, H)
    // paper
    ctx.fillStyle = city ? '#ece8f2' : '#fbf3e4'
    ctx.beginPath()
    ctx.roundRect(0, 0, W, H, 10)
    ctx.fill()
    // map cells
    const used = new Set(path.map(key))
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        ctx.fillStyle = (city ? PAVE : GRASS)[(x + y) & 1]
        ctx.beginPath()
        ctx.roundRect(PAD + x * s + 2, PAD + y * s + 2, s - 4, s - 4, 8)
        ctx.fill()
        const hash = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663)) >>> 0
        const h = hash % 9
        if (used.has(x + ',' + y)) continue
        if (!city) {
          if (h < 3) this.tree(cx(x) + (h - 1) * s * 0.26, cx(y) + ((h * 5) % 3 - 1) * s * 0.2, s * 0.14)
        } else if (h < 5) {
          this.house(cx(x) + (h % 2 ? -1 : 1) * s * 0.14, cx(y) + ((h * 5) % 3 - 1) * s * 0.12, s * (0.16 + (hash % 4) * 0.015), WALLS[hash % WALLS.length])
          if (h < 2) this.house(cx(x) + s * 0.2 * (h ? -1 : 1), cx(y) - s * 0.2, s * 0.1, WALLS[(hash >> 3) % WALLS.length])
        }
      }

    // where you can go next
    const last = path[path.length - 1]
    if (last && !this.closed) {
      ctx.fillStyle = '#ffffff66'
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = { x: last.x + d[0], y: last.y + d[1] }
        if (c.x < 0 || c.y < 0 || c.x >= COLS || c.y >= ROWS || used.has(key(c))) continue
        ctx.beginPath()
        ctx.roundRect(PAD + c.x * s + 2, PAD + c.y * s + 2, s - 4, s - 4, 8)
        ctx.fill()
      }
      ctx.strokeStyle = '#ff9a1f'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.roundRect(PAD + last.x * s + 4, PAD + last.y * s + 4, s - 8, s - 8, 8)
      ctx.stroke()
    }

    if (path.length) {
      const rw = s * 0.36
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      this.trace()
      ctx.save()
      ctx.translate(0, 4)
      ctx.strokeStyle = '#00000026'
      ctx.lineWidth = rw + 8
      ctx.stroke()
      ctx.restore()
      // celebration glow when the loop closes
      const t = (performance.now() - this.celebrate) / 900
      if (this.closed && t >= 0 && t < 1) {
        ctx.strokeStyle = `rgba(255,154,31,${(1 - t) * 0.8})`
        ctx.lineWidth = rw + 8 + t * 36
        ctx.stroke()
      }
      // white edges (dashed while it is still a preview)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = rw + 8
      ctx.setLineDash(this.closed ? [] : [10, 9])
      ctx.lineCap = this.closed ? 'round' : 'butt'
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineCap = 'round'
      ctx.strokeStyle = this.closed ? '#4a4163' : '#7d7499'
      ctx.lineWidth = rw
      ctx.stroke()
      ctx.strokeStyle = '#ffffffd9'
      ctx.lineWidth = 3
      ctx.setLineDash([s * 0.13, s * 0.13])
      ctx.lineCap = 'butt'
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineCap = 'round'
      this.startMarks(rw)
    }
    if (this.closed && this.hooks.crazy()) this.loops()
  }

  /** A little building seen from the front with a roof: x,y is the centre, r the half-width. */
  private house(x: number, y: number, r: number, wall: string) {
    const { ctx } = this
    ctx.fillStyle = '#0000001f'
    ctx.fillRect(x - r + 3, y - r * 0.4 + 3, r * 2, r * 1.5)
    ctx.fillStyle = wall
    ctx.fillRect(x - r, y - r * 0.4, r * 2, r * 1.5)
    ctx.fillStyle = '#8a6a7a'
    ctx.beginPath()
    ctx.moveTo(x - r * 1.12, y - r * 0.4)
    ctx.lineTo(x, y - r * 1.25)
    ctx.lineTo(x + r * 1.12, y - r * 0.4)
    ctx.fill()
    ctx.fillStyle = '#fff8'
    const w = r * 0.38
    ctx.fillRect(x - r * 0.6, y - r * 0.05, w, w)
    ctx.fillRect(x + r * 0.22, y - r * 0.05, w, w)
    ctx.fillStyle = '#5b3f66'
    ctx.fillRect(x - r * 0.17, y + r * 0.5, r * 0.34, r * 0.6)
  }

  private tree(x: number, y: number, r: number) {
    const { ctx } = this
    ctx.fillStyle = '#7a5a3a'
    ctx.fillRect(x - r * 0.12, y, r * 0.24, r * 0.7)
    ctx.fillStyle = TREE[0]
    ctx.beginPath()
    ctx.moveTo(x, y - r * 1.5)
    ctx.lineTo(x - r, y + r * 0.2)
    ctx.lineTo(x + r, y + r * 0.2)
    ctx.fill()
    ctx.fillStyle = TREE[1]
    ctx.beginPath()
    ctx.moveTo(x, y - r * 1.5)
    ctx.lineTo(x + r, y + r * 0.2)
    ctx.lineTo(x + r * 0.1, y + r * 0.2)
    ctx.fill()
  }

  /** Chequered start line across the road and a driving-direction arrow. */
  private startMarks(rw: number) {
    const { ctx, cell: s, path } = this
    const n = path.length
    const i = this.startIndex()
    const c = path[i]
    const d = this.closed ? dir(path[(i - 1 + n) % n], c) : n > 1 ? dir(c, path[1]) : { x: 1, y: 0 }
    ctx.save()
    ctx.translate(PAD + (c.x + 0.5) * s, PAD + (c.y + 0.5) * s)
    ctx.rotate(Math.atan2(d.y, d.x))
    const q = rw / 6
    for (let r = 0; r < 2; r++)
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = (r + k) & 1 ? '#fff' : '#1d1240'
        ctx.fillRect(-q + r * q, -rw / 2 + k * q, q, q)
      }
    if (n > 1) {
      const a = s * 0.12
      ctx.translate(s * 0.27, 0)
      ctx.beginPath()
      ctx.moveTo(a, 0)
      ctx.lineTo(-a * 0.7, -a * 0.9)
      ctx.lineTo(-a * 0.3, 0)
      ctx.lineTo(-a * 0.7, a * 0.9)
      ctx.closePath()
      ctx.fillStyle = '#fff'
      ctx.strokeStyle = '#1d1240'
      ctx.lineWidth = 2.5
      ctx.stroke()
      ctx.fill()
    }
    ctx.restore()
  }

  /** Loop-the-loop rings on loop cells; faint hints on straights that can take one. */
  private loops() {
    const { ctx, cell: s, path } = this
    path.forEach((c, i) => {
      if (!isStraight(path, i)) return
      const x = PAD + (c.x + 0.5) * s
      const y = PAD + (c.y + 0.5) * s
      const r = s * 0.2
      if (!c.loop) {
        if (i === this.startIndex()) return
        ctx.setLineDash([4, 6])
        ctx.strokeStyle = '#ffffffaa'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        return
      }
      ctx.lineWidth = 11
      ctx.strokeStyle = '#fff'
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.lineWidth = 6
      ctx.strokeStyle = '#ff9a1f'
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.font = `800 ${s * 0.2}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('\u26A1', x, y + 1)
    })
  }
}
