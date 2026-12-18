import { Color3, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, Vector3, VertexBuffer } from '@babylonjs/core'
import { type Environment, POSTCARD, SUN_DIR, box, createBase, hex, makeProp, place } from './Environment'
import { HALF_WIDTH, PER_SECTION, STEP, type Path, rng, type Section, type Strips } from './Road'

/*
 * Grimsby & Cleethorpes: runs of three sections switch between
 *  - town:  red-brick terraces, shops and street furniture on both sides,
 *  - prom:  Cleethorpes seafront — beach, sea and pier on one side, arcades and terraces on the other,
 *  - docks: Grimsby docks — quay, dock water, trawlers, cranes and the Dock Tower on one side, warehouses on the other.
 * Props are authored facing -X (towards the road when placed on the right), width along Z.
 */

type Zone = 'town' | 'prom' | 'docks'
type Part = [Mesh, Color3 | string]

const BLOCK = 3 // sections per zone run
const BED = -1.6 // ground plane: the sea bed / far estuary
const SEA = -1.0
const DOCK = -1.1
const PAVE = 0.13
const RAIL = 9.5 // kerb-side railings; the car edge stops at roadsideLimit + 1.1 ≈ 9.1
const LAMP = 10

const col = (...c: string[]) => c.map(hex)
const KERB = col('#d6ccca')
const KERB_SIDE = hex('#a0949f')
const PROM = col('#d2907a', '#c7836e', '#da9d86', '#c07c6b', '#d69682')
const TOWN = col('#c99d90', '#bd8f84', '#d2a99b', '#c4968a')
const SETTS = col('#968379', '#a38f84', '#8a7973', '#9c897f')
const STONE = hex('#b9a998')
const QUAY_WALL = hex('#7d7480')
const LAND = col('#7e6c6f')
const SAND = col('#e9bd82', '#e3b47a')
const WET = col('#c99a6e')
const FOAM = col('#f5ebdc')
const SEA_COLS = col('#2f86a0', '#3990a9', '#2a7d97', '#4198ae', '#3486a2')
const DOCK_COLS = col('#2b6f82', '#307889', '#28677a', '#367f8f')
const GLINT = col('#f6b98a', '#fbd3a2', '#ee9f7e')
const SHALLOW = hex('#7fd0c8')
const GREEN = hex('#24503d')
const ZEBRA = hex('#f6efe0')
const SHADOW = hex('#6a5a8c')
const YELLOW = hex('#e9b93a')
const IRON = hex('#3a3c4c')

const SLATE = '#575a7c'
const CREAM = '#efe3cc'
const WHITE = '#f4efe6'
const POT = '#b9673f'
const GLASS = ['#2e3a5c', '#3c4c74', '#55689a', '#f0b871', '#2e3a5c', '#ffd08a']
const DOORS = ['#2f5a48', '#24365e', '#8e2a2e', '#2b2b38', '#5a3a6a']

// ---------- geometry helpers (prop space) ----------

/** Box spanning x0..x0+dx (depth, +X = away from the road), y..y+h, centred on z with width w. */
function B(dx: number, h: number, w: number, x0: number, y: number, z = 0): Mesh {
  return box(dx, h, w, x0 + dx / 2, y, z)
}

/** Move a mesh's vertices; f gets each vertex plus the mesh bounds. Normals are rebuilt by makeProp. */
function warp(m: Mesh, f: (v: Vector3, lo: Vector3, hi: Vector3) => void): Mesh {
  const p = m.getVerticesData(VertexBuffer.PositionKind)!
  const lo = new Vector3(Infinity, Infinity, Infinity)
  const hi = lo.scale(-1)
  for (let i = 0; i < p.length; i += 3) {
    lo.minimizeInPlaceFromFloats(p[i], p[i + 1], p[i + 2])
    hi.maximizeInPlaceFromFloats(p[i], p[i + 1], p[i + 2])
  }
  const v = new Vector3()
  for (let i = 0; i < p.length; i += 3) {
    v.set(p[i], p[i + 1], p[i + 2])
    f(v, lo, hi)
    p[i] = v.x
    p[i + 1] = v.y
    p[i + 2] = v.z
  }
  m.setVerticesData(VertexBuffer.PositionKind, p)
  return m
}
const eq = (a: number, b: number) => Math.abs(a - b) < 1e-3

/** Tapered box: top face scaled by kx/kz about its centre (0 = ridge or point). */
function hip(dx: number, h: number, w: number, x0: number, y: number, z = 0, kx = 0, kz = 0): Mesh {
  return warp(B(dx, h, w, x0, y, z), (v, _lo, hi) => {
    if (!eq(v.y, hi.y)) return
    v.x = x0 + dx / 2 + (v.x - x0 - dx / 2) * kx
    v.z = z + (v.z - z) * kz
  })
}
/** Gable roof, ridge parallel to the road. */
const gable = (dx: number, h: number, w: number, x0: number, y: number, z = 0) => hip(dx, h, w, x0, y, z, 0, 1)
/** Gable with its ridge running back from the facade (a front-facing gable). */
const gableX = (dx: number, h: number, w: number, x0: number, y: number, z = 0) => hip(dx, h, w, x0, y, z, 1, 0)

/** Flat panel facing -X (window, door, sign). */
function panel(w: number, h: number, x: number, y: number, z: number): Mesh {
  const m = MeshBuilder.CreatePlane('p', { width: w, height: h })
  m.rotation.y = Math.PI / 2
  m.position.set(x, y + h / 2, z)
  m.bakeCurrentTransformIntoVertices()
  return m
}

/** Half-disc facing -X (arched window heads). */
function arch(r: number, x: number, y: number, z: number): Mesh {
  const m = MeshBuilder.CreateDisc('a', { radius: r, tessellation: 7, arc: 0.5 })
  m.rotation.y = Math.PI / 2
  m.position.set(x, y, z)
  m.bakeCurrentTransformIntoVertices()
  return m
}

/** Thin box from a to b (lattice members, masts, legs). */
function strut(a: Vector3, b: Vector3, t: number): Mesh {
  const dir = b.subtract(a)
  const m = MeshBuilder.CreateBox('s', { width: t, height: dir.length(), depth: t })
  m.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalize(), new Quaternion())
  m.position = Vector3.Center(a, b)
  m.bakeCurrentTransformIntoVertices()
  return m
}

/** n copies of a part rotated around the vertical axis (towers, turrets). */
function around(make: () => Mesh, c: string, n = 4): Part[] {
  return Array.from({ length: n }, (_, k) => {
    const m = make()
    m.rotation.y = (k * 2 * Math.PI) / n
    m.bakeCurrentTransformIntoVertices()
    return [m, c] as Part
  })
}

/** White-framed sash window with a glazing bar. */
function win(p: Part[], w: number, h: number, x: number, y: number, z: number, glass: string, frame = WHITE) {
  p.push([panel(w + 0.24, h + 0.24, x - 0.02, y - 0.12, z), frame], [panel(w, h, x - 0.04, y, z), glass], [panel(0.07, h, x - 0.05, y, z), frame])
}

// ---------- props ----------

/** A terrace of `houses`; walls is one brick colour, or one painted colour per house. */
function terrace(scene: Scene, name: string, houses: number, hw: number, storeys: number, walls: string | string[], kind: 'bay' | 'gable' | 'shop') {
  const r = rng(name.length * 131 + houses)
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]
  const W = houses * hw
  const H = storeys * 3 + 0.5
  const painted = Array.isArray(walls)
  const brick = painted ? '#a5523d' : walls
  const p: Part[] = [
    ...Array.from({ length: painted ? houses : 1 }, (_, j): Part => (painted ? [B(9, H, hw, 0, 0, -W / 2 + hw * (j + 0.5)), walls[j % walls.length]] : [B(9, H, W, 0, 0), brick])),
    [B(0.1, 0.5, W, -0.06, 0), '#6b3a36'],
    [B(0.45, 0.35, W + 0.1, -0.4, H - 0.35), CREAM],
    [gable(10, 3.3, W + 0.3, -0.5, H), SLATE],
  ]
  for (let k = 1; k < storeys; k++) p.push([B(0.12, 0.18, W, -0.1, 3 * k + 0.15), CREAM])
  for (let j = 0; j < houses; j++) {
    const zc = -W / 2 + hw * (j + 0.5)
    const zch = -W / 2 + hw * j + (j === 0 ? 0.8 : 0)
    p.push([B(1, 4.3, 1.5, 4, H, zch), brick], [B(1.2, 0.22, 1.7, 3.9, H + 4.3, zch), CREAM])
    p.push([B(0.32, 0.5, 0.32, 4.3, H + 4.5, zch - 0.35), POT], [B(0.32, 0.5, 0.32, 4.3, H + 4.5, zch + 0.35), POT])
    if (kind === 'shop') {
      const fascia = pick(['#2c4a6e', '#2f5e4a', '#8a2f3a', '#d9a63a', '#4b3a6a', '#1f6f78'])
      p.push([B(0.3, 2.6, hw - 0.2, -0.3, 0, zc), fascia], [B(0.4, 0.8, hw - 0.1, -0.45, 2.55, zc), fascia])
      p.push([panel(hw - 1.8, 1.85, -0.32, 0.55, zc - 0.55), pick(['#f6c97e', '#f3b56a', '#a9cfe0', '#f7d9a0'])])
      p.push([panel(0.9, 2.15, -0.32, 0.05, zc + hw / 2 - 0.85), '#2a2633'])
      p.push([panel(hw - 1.2, 0.45, -0.47, 2.72, zc), CREAM])
      if (r() < 0.7) {
        p.push([warp(B(1.7, 0.12, hw - 0.5, -2.1, 2.45, zc), (v, lo) => { if (eq(v.x, lo.x)) v.y -= 0.55 }), pick(['#c8443a', '#2f6e5a', '#e0b04a', '#3b5c8c'])])
      }
      for (let k = 1; k < storeys; k++) for (const dz of [-0.26, 0.26]) win(p, 1.05, 1.6, 0, 3 * k + 0.75, zc + dz * hw, pick(GLASS))
      continue
    }
    const bw = Math.min(2.9, hw * 0.48)
    const zb = zc - hw * 0.2
    const zd = zc + hw * 0.3
    const bayStoreys = kind === 'gable' ? 2 : storeys
    const bh = bayStoreys * 3 - 0.2
    const wall = painted ? walls[j % walls.length] : brick
    p.push([warp(B(0.9, bh, bw, -0.9, 0, zb), (v, lo) => { if (eq(v.x, lo.x)) v.z = zb + (v.z - zb) * 0.62 }), wall])
    p.push([hip(1.1, 0.7, bw + 0.1, -1, bh, zb, 0.4, 0.5), SLATE])
    for (let k = 0; k < bayStoreys; k++) win(p, bw * 0.62 - 0.4, 1.7, -0.9, 3 * k + 0.75, zb, pick(GLASS))
    p.push([panel(1.4, 2.7, -0.02, 0, zd), CREAM], [panel(1.0, 2.15, -0.04, 0.05, zd), pick(DOORS)], [panel(1.0, 0.32, -0.05, 2.25, zd), '#ffd08a'])
    for (let k = 1; k < storeys; k++) win(p, 1.0, 1.6, 0, 3 * k + 0.75, zd, pick(GLASS))
    if (kind === 'gable') {
      win(p, 1.2, 1.6, 0, 6.75, zb, pick(GLASS))
      p.push([gableX(3.4, 2.6, bw + 0.9, -1.1, H - 0.3, zb), SLATE], [gableX(0.16, 2.3, bw + 0.3, -1.16, H - 0.3, zb), brick])
      p.push([panel(0.7, 0.9, -1.18, H + 0.1, zb), pick(GLASS)])
    }
  }
  return makeProp(scene, name, p)
}

/** Bright red seafront arcade with a green iron canopy; second mesh = lit sign and bulbs. */
function arcade(scene: Scene, glow: StandardMaterial): [Mesh, Mesh] {
  const W = 16.5
  const H = 11
  const p: Part[] = [
    [B(9, H, W, 0, 0), '#b3553f'],
    [B(0.35, 3.6, W, -0.35, 0), '#d8312b'],
    [B(0.6, 1.5, W, -0.6, 3.6), '#c9242b'],
    [B(0.7, 0.18, W + 0.1, -0.7, 5.1), CREAM],
    [B(0.45, 0.35, W + 0.1, -0.4, H - 0.35), CREAM],
    [gable(10, 3.4, W + 0.3, -0.5, H), SLATE],
    [warp(B(3.1, 0.14, W, -3.6, 3.45), (v, lo) => { if (eq(v.x, lo.x)) v.y -= 0.35 }), '#2b5b46'],
    [B(0.12, 0.35, W, -3.62, 2.95), '#2b5b46'],
  ]
  for (let k = 0; k <= 4; k++) {
    const z = -W / 2 + 0.3 + (k * (W - 0.6)) / 4
    p.push([B(0.45, 3.6, 0.4, -0.5, 0, z), CREAM], [B(0.14, 3.2, 0.14, -3.45, 0, z), '#2b5b46'], [B(0.3, 0.3, 0.3, -3.53, 0, z), '#2b5b46'])
  }
  for (const y of [5.9, 8.4]) for (let k = 0; k < 5; k++) win(p, 1.2, 1.7, 0, y, -W / 2 + 1.65 + k * 3.3, GLASS[k % GLASS.length])
  for (const z of [-4.1, 4.1]) {
    p.push([B(1, 4.3, 1.5, 4, H, z), '#b3553f'], [B(1.2, 0.22, 1.7, 3.9, H + 4.3, z), CREAM], [B(0.32, 0.5, 0.32, 4.3, H + 4.5, z), POT])
  }
  const g: Part[] = [[panel(7.5, 1.0, -0.62, 3.85, 0), '#fff1c4']]
  for (let k = 0; k < 6; k++) g.push([panel(0.7, 0.55, -0.63, 4.07, -2.9 + k * 1.16), '#d81f2e'])
  for (let k = 0; k < 4; k++) g.push([panel(2.9, 2.7, -0.37, 0.2, -6.2 + k * 4.13), ['#ff5d9e', '#4fc8ff', '#ffcf4f', '#b66bff'][k]])
  for (let z = -W / 2 + 0.3; z < W / 2; z += 0.55) {
    g.push([panel(0.16, 0.16, -0.62, 3.62, z), '#fff3a8'], [panel(0.16, 0.16, -0.62, 4.9, z), '#fff3a8'], [panel(0.16, 0.16, -3.64, 2.99, z), '#ffe08a'])
  }
  const lit = makeProp(scene, 'arcadeGlow', g)
  lit.material = glow
  return [makeProp(scene, 'arcade', p), lit]
}

function warehouse(scene: Scene) {
  const W = 32
  const H = 8.6
  const brick = '#a54f38'
  const p: Part[] = [
    [B(14, H, W, 0, 0), brick],
    [B(0.1, 0.9, W, -0.06, 0), '#a39282'],
    [B(0.14, 0.22, W, -0.12, 4.3), '#c9b49a'],
    [B(0.5, 0.4, W + 0.1, -0.45, H - 0.4), '#8a3f2e'],
    [gable(15, 4.2, W + 0.4, -0.5, H), '#4f5372'],
    [B(3, 1.3, W - 6, 5.5, H + 3.2), '#4f5372'],
    [gable(3.6, 1, W - 5.6, 5.2, H + 4.5), '#45485f'],
  ]
  for (const z of [-11, 6]) p.push([B(1.3, 5.6, 1.3, 2.4, H + 1, z), brick], [B(1.5, 0.3, 1.5, 2.3, H + 6.6, z), '#7a3a2c'])
  for (let k = 0; k < 8; k++) {
    const z = -W / 2 + 2 + k * 4
    p.push([B(0.22, H - 1.3, 0.5, -0.22, 0.9, z - 2 + (k === 0 ? 0.25 : 0)), '#8f4330'])
    if (k === 2 || k === 5) {
      p.push([panel(3, 3.7, -0.03, 0, z), '#2f5a4a'], [panel(0.12, 3.7, -0.05, 0, z), '#24463a'])
      p.push([B(1.2, 0.3, 0.3, -1.2, 7.4, z), '#3a3c4c'])
    } else {
      p.push([panel(1.5, 2, -0.04, 1.5, z), '#e6d8c0'], [panel(1.3, 1.85, -0.06, 1.55, z), k % 3 ? '#34405f' : '#f0b871'])
      p.push([arch(0.75, -0.04, 3.5, z), '#e6d8c0'], [arch(0.65, -0.06, 3.5, z), '#34405f'])
    }
    p.push([panel(1.5, 1.8, -0.04, 5.3, z), '#e6d8c0'], [panel(1.3, 1.65, -0.06, 5.35, z), k % 4 ? '#3c4c74' : '#f0b871'])
  }
  return makeProp(scene, 'warehouse', p)
}

/** Tall mill/maltings with a chimney stack — fills the skyline behind the front row. */
function mill(scene: Scene) {
  const W = 22
  const H = 17
  const p: Part[] = [
    [B(14, H, W, 0, 0), '#9a4a37'],
    [B(0.4, 0.6, W + 0.2, -0.3, H), '#7c3a2c'],
    [B(4, 3, 4, 5, H, -6), '#8d4433'],
    [hip(4.4, 1.6, 4.4, 4.8, H + 3, -6, 0, 0), SLATE],
  ]
  for (let row = 0; row < 5; row++) for (let k = 0; k < 7; k++) p.push([panel(1.1, 1.6, -0.03, 1.2 + row * 3.1, -W / 2 + 2 + k * 3), (row * 7 + k) % 5 ? '#3a3f5e' : '#e9b06e'])
  const stack = MeshBuilder.CreateCylinder('c', { height: 34, diameterTop: 1.8, diameterBottom: 2.6, tessellation: 8 })
  stack.position.set(10, 17, 8)
  stack.bakeCurrentTransformIntoVertices()
  const band = MeshBuilder.CreateCylinder('b', { height: 1, diameter: 2.3, tessellation: 8 })
  band.position.set(10, 33.2, 8)
  band.bakeCurrentTransformIntoVertices()
  p.push([stack, '#a65640'], [band, '#3c3440'])
  return makeProp(scene, 'mill', p)
}

function church(scene: Scene) {
  const stone = '#cdb99c'
  const p: Part[] = [
    [B(24, 9, 10, 6, 0), stone],
    [gableX(24.6, 5, 11, 5.7, 9), SLATE],
    [B(7, 18, 7, -1, 0), stone],
    [B(7.6, 0.6, 7.6, -1.3, 18), '#b4a083'],
    [hip(6.6, 17, 6.6, -0.8, 18.6, 0, 0, 0), '#5a5f80'],
    [panel(1.6, 3.6, -1.04, 0, 0), '#3a3048'],
    [arch(0.8, -1.04, 3.6, 0), '#3a3048'],
    [panel(1.1, 3, -1.04, 10, 0), '#2e3552'],
    [arch(0.55, -1.04, 13, 0), '#2e3552'],
  ]
  for (const [dx, dz] of [[-1.3, -3.8], [-1.3, 3.8], [6.3, -3.8], [6.3, 3.8]]) p.push([hip(1, 3, 1, dx, 18.6, dz, 0, 0), '#b4a083'])
  return makeProp(scene, 'church', p)
}

function lamp(scene: Scene, glow: StandardMaterial): [Mesh, Mesh] {
  const g = '#23503c'
  const post = MeshBuilder.CreateCylinder('c', { height: 3.6, diameter: 0.17, tessellation: 6 })
  post.position.y = 2.3
  post.bakeCurrentTransformIntoVertices()
  const p: Part[] = [
    [hip(0.55, 0.7, 0.55, -0.275, 0, 0, 0.55, 0.55), g],
    [post, g],
    [B(0.3, 0.14, 0.3, -0.15, 2.0), g],
    [B(0.34, 0.16, 0.34, -0.17, 4.05), g],
    [B(0.5, 0.08, 0.5, -0.25, 4.2), g],
    [hip(0.66, 0.42, 0.66, -0.33, 4.92, 0, 0.15, 0.15), g],
    [B(0.08, 0.35, 0.08, -0.04, 5.3), g],
  ]
  const head = warp(B(0.42, 0.66, 0.42, -0.21, 4.26), (v, lo) => { if (eq(v.y, lo.y)) { v.x *= 0.7; v.z *= 0.7 } })
  const lit = makeProp(scene, 'lampGlow', [[head, '#ffd98c']])
  lit.material = glow
  return [makeProp(scene, 'lamp', p), lit]
}

/** Belisha beacon: striped pole; second mesh = the glowing amber globe. */
function beacon(scene: Scene, glow: StandardMaterial): [Mesh, Mesh] {
  const p: Part[] = Array.from({ length: 6 }, (_, k): Part => [B(0.13, 0.45, 0.13, -0.065, k * 0.45), k % 2 ? '#f4f0e6' : '#1e1e26'])
  const globe = MeshBuilder.CreateIcoSphere('g', { radius: 0.27, subdivisions: 1 })
  globe.position.y = 2.95
  globe.bakeCurrentTransformIntoVertices()
  const lit = makeProp(scene, 'beaconGlow', [[globe, '#ffa640']])
  lit.material = glow
  return [makeProp(scene, 'beacon', p), lit]
}

/** A sagging string of coloured bulbs, 24 m along Z, hanging from y = 0 at both ends (glow material). */
function festoon(scene: Scene, glow: StandardMaterial) {
  const cols = ['#ff5a5a', '#ffd34f', '#62e08a', '#5cb8ff', '#ff7ae0']
  const p: Part[] = []
  for (let k = 0; k <= 24; k++) {
    const u = (k - 12) / 12
    const m = MeshBuilder.CreatePolyhedron('b', { type: 1, size: 0.075 })
    m.position.set(0, -1.3 * (1 - u * u) - 0.1, k - 12)
    m.bakeCurrentTransformIntoVertices()
    p.push([m, cols[k % cols.length]])
  }
  const m = makeProp(scene, 'festoon', p)
  m.material = glow
  return m
}

function bench(scene: Scene) {
  const wood = '#a2703f'
  return makeProp(scene, 'bench', [
    [B(0.55, 0.07, 1.9, -0.3, 0.45), wood],
    [warp(B(0.07, 0.45, 1.9, 0.22, 0.58), (v, _lo, hi) => { if (eq(v.y, hi.y)) v.x += 0.12 }), wood],
    [B(0.62, 0.95, 0.08, -0.32, 0, -0.85), GREEN],
    [B(0.62, 0.95, 0.08, -0.32, 0, 0.85), GREEN],
  ])
}

function bin(scene: Scene) {
  const c = MeshBuilder.CreateCylinder('c', { height: 0.95, diameterTop: 0.6, diameterBottom: 0.5, tessellation: 6 })
  c.position.y = 0.475
  c.bakeCurrentTransformIntoVertices()
  return makeProp(scene, 'bin', [[c, GREEN], [hip(0.66, 0.18, 0.66, -0.33, 0.95, 0, 0.6, 0.6), '#1b3d2f']])
}

function bollard(scene: Scene) {
  const c = MeshBuilder.CreateCylinder('c', { height: 0.6, diameterTop: 0.4, diameterBottom: 0.5, tessellation: 7 })
  c.position.y = 0.3
  c.bakeCurrentTransformIntoVertices()
  const cap = MeshBuilder.CreateCylinder('c', { height: 0.16, diameter: 0.66, tessellation: 7 })
  cap.position.y = 0.66
  cap.bakeCurrentTransformIntoVertices()
  return makeProp(scene, 'bollard', [[c, '#2e2f38'], [cap, '#2e2f38']])
}

function phoneBox(scene: Scene) {
  const red = '#cc2229'
  return makeProp(scene, 'phone', [
    [B(1, 2.45, 1, -0.5, 0), red],
    [hip(1.12, 0.35, 1.12, -0.56, 2.45, 0, 0.7, 0.7), red],
    [panel(0.66, 1.5, -0.51, 0.55, 0), '#3d4b6e'],
    [panel(0.8, 0.16, -0.51, 2.2, 0), '#f6efe0'],
  ])
}

/** A row of four pastel beach huts. */
function huts(scene: Scene) {
  const p: Part[] = []
  const body = ['#f4a6b8', '#8fd3c1', '#f6d37a', '#8bb8e8']
  const door = ['#e05e7c', '#3f9c86', '#e6a12a', '#4a79b8']
  for (let k = 0; k < 4; k++) {
    const z = -3.9 + k * 2.6
    p.push([B(2.3, 2.1, 2.2, 0, 0, z), body[k]], [gableX(2.7, 0.95, 2.6, -0.2, 2.1, z), door[k]], [panel(1.1, 1.75, -0.02, 0.1, z), door[k]])
  }
  p.push([B(2.8, 0.5, 10.6, -0.3, -0.5), '#9a7a5c'])
  return makeProp(scene, 'huts', p)
}

/** Lattice dock crane; the jib points towards -X. */
function crane(scene: Scene) {
  const steel = '#5b6684'
  const dark = '#3b4157'
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z)
  const p: Part[] = []
  for (const x of [-2, 2]) for (const z of [-2, 2]) p.push([strut(V(x * 0.95, 0, z * 1.1), V(x * 0.7, 7, z * 0.7), 0.35), steel])
  for (const z of [-2, 2]) p.push([strut(V(-1.9, 0.4, z), V(1.4, 6.8, z), 0.18), steel], [strut(V(1.9, 0.4, z), V(-1.4, 6.8, z), 0.18), steel])
  p.push([B(3.6, 0.5, 3.6, -1.8, 7), dark], [B(4.6, 3.2, 3.2, -1.8, 7.5), '#e3d7bf'], [B(4.9, 0.25, 3.5, -1.95, 10.7), dark])
  p.push([panel(2.4, 1.1, -1.82, 8.8, 0), '#2e3a56'], [B(2, 2.2, 2.8, 2.6, 7.6), dark])
  p.push([strut(V(1.6, 10.9, -1), V(0.4, 15, 0), 0.25), steel], [strut(V(1.6, 10.9, 1), V(0.4, 15, 0), 0.25), steel])
  const base = V(-1.8, 8.4, 0)
  const tip = V(-19, 21, 0)
  for (const z of [-0.7, 0.7]) {
    const lo = (t: number) => Vector3.Lerp(base.add(V(0, -0.5, z)), tip.add(V(0, -0.15, z * 0.3)), t)
    const hi = (t: number) => Vector3.Lerp(base.add(V(0.4, 0.6, z)), tip.add(V(0, 0.15, z * 0.3)), t)
    p.push([strut(lo(0), lo(1), 0.2), steel], [strut(hi(0), hi(1), 0.2), steel])
    for (let k = 0; k < 6; k++) p.push([strut(k % 2 ? hi(k / 6) : lo(k / 6), k % 2 ? lo((k + 1) / 6) : hi((k + 1) / 6), 0.12), steel])
  }
  p.push([strut(V(0.4, 15, 0), tip, 0.08), dark], [strut(tip, V(-19, 13, 0), 0.06), dark], [B(0.6, 0.7, 0.6, -19.3, 12.4), '#e0a43a'])
  return makeProp(scene, 'crane', p)
}

/** Grimsby trawler: dark hull, red boot-top, white wheelhouse. Bow towards +Z, origin at the waterline. */
function trawler(scene: Scene) {
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z)
  const narrow = (k: number) => (v: Vector3, lo: Vector3) => { if (eq(v.y, lo.y)) v.x *= k }
  const point = (v: Vector3, _lo: Vector3, hi: Vector3) => { if (eq(v.z, hi.z)) v.x *= 0.05 }
  const p: Part[] = [
    [warp(B(5.2, 1.1, 14, -2.6, -0.9, -1.5), narrow(0.55)), '#b3352b'],
    [B(5.4, 2.1, 14, -2.7, 0.2, -1.5), '#2b2a37'],
    [warp(warp(B(5.2, 1.1, 5, -2.6, -0.9, 8), narrow(0.55)), point), '#b3352b'],
    [warp(warp(B(5.4, 2.6, 5, -2.7, 0.2, 8), point), (v, _lo, hi) => { if (eq(v.y, hi.y) && v.z > 9) v.y += 0.5 }), '#2b2a37'],
    [B(5.5, 0.16, 14, -2.75, 2.2, -1.5), '#efe6d2'],
    [B(3.4, 2.3, 3.6, -1.7, 2.3, 3.4), '#f1ece0'],
    [B(3.5, 0.75, 3.7, -1.75, 3.45, 3.4), '#2b3550'],
    [B(3.8, 0.22, 4, -1.9, 4.6, 3.4), '#b3352b'],
    [B(0.9, 1.6, 0.9, -0.45, 4.6, 1.8), '#232129'],
    [B(0.95, 0.3, 0.95, -0.475, 5.6, 1.8), '#b3352b'],
    [B(2.6, 1, 1.4, -1.3, 2.3, -3), '#2f5a48'],
    [strut(V(0, 4.8, 4.4), V(0, 11.5, 4.4), 0.2), '#e0a43a'],
    [strut(V(-1.4, 9.5, 4.4), V(1.4, 9.5, 4.4), 0.12), '#e0a43a'],
    [strut(V(-2.3, 2.3, -7.6), V(-1.4, 7.6, -7.2), 0.22), '#e07a2e'],
    [strut(V(2.3, 2.3, -7.6), V(1.4, 7.6, -7.2), 0.22), '#e07a2e'],
    [strut(V(-1.6, 7.6, -7.2), V(1.6, 7.6, -7.2), 0.22), '#e07a2e'],
  ]
  return makeProp(scene, 'trawler', p)
}

/** Grimsby Dock Tower: stone base, slender brick shaft, arcaded gallery, crenellations and a turret. */
function dockTower(scene: Scene) {
  const brick = '#b85a3f'
  const stone = '#c2b098'
  const dark = '#3a3048'
  const p: Part[] = [
    [hip(10, 4, 10, -5, 0, 0, 0.9, 0.9), stone],
    [warp(B(7.4, 36, 7.4, -3.7, 3.8), (v, _lo, hi) => { if (eq(v.y, hi.y)) { v.x *= 0.92; v.z *= 0.92 } }), brick],
    [warp(B(8.8, 1.6, 8.8, -4.4, 39.6), (v, lo) => { if (eq(v.y, lo.y)) { v.x *= 0.78; v.z *= 0.78 } }), brick],
    [B(8.8, 4, 8.8, -4.4, 41.2), brick],
    [B(9.4, 0.5, 9.4, -4.7, 45.2), stone],
    [B(3.4, 5, 3.4, -1.7, 45.7), brick],
    [hip(4, 4.4, 4, -2, 50.7, 0, 0, 0), '#4a4d6a'],
    [B(0.14, 1.4, 0.14, -0.07, 55), dark],
  ]
  p.push(...around(() => panel(1.8, 2.6, -5.02, 0, 0), dark))
  p.push(...around(() => arch(0.9, -5.02, 2.6, 0), dark))
  for (const y of [9, 15, 21, 27, 33]) p.push(...around(() => panel(0.6, 1.6, -3.62 + (y - 9) * 0.012, y, 0), dark))
  for (const z of [-2.7, -0.9, 0.9, 2.7]) p.push(...around(() => panel(0.9, 2.5, -4.42, 42, z), dark))
  for (const z of [-4.1, -2, 0, 2]) p.push(...around(() => B(0.6, 1.3, 1.1, -4.7, 45.7, z), brick))
  p.push(...around(() => hip(0.7, 1.6, 0.7, -4.6, 46.9, -4.1, 0, 0), '#4a4d6a'))
  return makeProp(scene, 'dockTower', p)
}

/** Cleethorpes pier: deck on iron legs running out along +X to a pavilion. */
function pier(scene: Scene) {
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z)
  const iron = '#3f3a4c'
  const cream = '#f3e8cf'
  const L = 60 // deck length before the pavilion
  const p: Part[] = [
    [warp(B(10, 0.5, 7, 0, 1.4), (v, lo) => { if (eq(v.x, lo.x)) v.y -= 1.3 }), '#a8998c'],
    [B(L + 24, 0.5, 7, 10, 1.4), '#a8998c'],
    [B(L + 34, 0.6, 6.4, 8, 0.8), iron],
    [B(4, 3.2, 2.4, 0.6, 0.13, -4.6), cream],
    [B(4, 3.2, 2.4, 0.6, 0.13, 4.6), cream],
    [hip(4.4, 1.6, 2.8, 0.4, 3.33, -4.6, 0, 0), '#5c6488'],
    [hip(4.4, 1.6, 2.8, 0.4, 3.33, 4.6, 0, 0), '#5c6488'],
    // pavilion with a domed front bay facing the shore
    [B(34, 6, 17, L, 1.9), cream],
    [B(34.2, 2.2, 17.2, L - 0.1, 3.2), '#4b6290'],
    [hip(35, 2.6, 18, L - 0.5, 7.9, 0, 0.8, 0.75), '#5c6488'],
    [hip(28, 2.4, 13.5, L + 3, 10.5, 0, 0.15, 0.5), '#666e94'],
    [B(5, 8.4, 8, L - 2.5, 1.9), cream],
    [panel(3, 3.2, L - 2.52, 2.2, 0), '#4b6290'],
    [arch(1.5, L - 2.52, 5.4, 0), '#4b6290'],
    [hip(5.6, 3.6, 8.6, L - 2.8, 10.3, 0, 0.2, 0.2), '#5c6488'],
    [B(0.2, 1.6, 0.2, L - 0.1, 13.9), '#e0a43a'],
  ]
  for (const z of [-3.45, 3.45]) {
    p.push([B(L - 6, 0.08, 0.08, 6, 2.85, z), GREEN], [B(L - 6, 0.08, 0.08, 6, 2.25, z), GREEN])
    for (let x = 8; x < L; x += 8) p.push([B(0.14, 1.1, 0.14, x, 1.9, z), GREEN])
    for (let x = 12; x < L; x += 16) p.push([B(0.14, 2.8, 0.14, x, 1.9, z), GREEN], [B(0.36, 0.5, 0.36, x - 0.11, 4.7, z), '#ffe3a8'])
  }
  for (let x = 12; x < L + 34; x += 10) {
    p.push([B(0.45, 4, 0.45, x, -2.6, -3.1), iron], [B(0.45, 4, 0.45, x, -2.6, 3.1), iron])
    p.push([strut(V(x + 0.22, -1.2, -3.1), V(x + 0.22, 1.1, 3.1), 0.16), iron], [strut(V(x + 0.22, -1.2, 3.1), V(x + 0.22, 1.1, -3.1), 0.16), iron])
  }
  return makeProp(scene, 'pier', p)
}

function buildProps(scene: Scene) {
  const glow = new StandardMaterial('cityGlow', scene)
  glow.disableLighting = true
  glow.emissiveColor = Color3.White()
  glow.diffuseColor = Color3.Black()
  glow.specularColor = Color3.Black()
  glow.freeze()
  const [lampM, lampGlow] = lamp(scene, glow)
  const [arcadeM, arcadeGlow] = arcade(scene, glow)
  const [beaconM, beaconGlow] = beacon(scene, glow)
  return {
    beacon: beaconM,
    beaconGlow,
    festoon: festoon(scene, glow),
    terraceA: terrace(scene, 'terraceA', 3, 5.5, 2, '#b0533c', 'bay'),
    terraceB: terrace(scene, 'terraceB', 2, 7, 3, '#98442f', 'gable'),
    terraceC: terrace(scene, 'terraceC', 3, 5.5, 3, ['#f0e2c6', '#acd0d8', '#f1c4b4'], 'bay'),
    shops: terrace(scene, 'shops', 3, 5.5, 3, '#b8603f', 'shop'),
    arcade: arcadeM,
    arcadeGlow,
    warehouse: warehouse(scene),
    mill: mill(scene),
    church: church(scene),
    lamp: lampM,
    lampGlow,
    bench: bench(scene),
    bin: bin(scene),
    bollard: bollard(scene),
    phone: phoneBox(scene),
    huts: huts(scene),
    crane: crane(scene),
    trawler: trawler(scene),
    tower: dockTower(scene),
    pier: pier(scene),
  }
}
type Props = ReturnType<typeof buildProps>
/** A row entry: source, nominal width, optional glow twin. */
type Kind = [Mesh, number, Mesh?]
type Run = { zone: Zone; sea: 1 | -1; dock: number }

// ---------- the environment ----------

export class City implements Environment {
  name = 'city'
  road = { asphalt: hex('#4d4a5e'), lines: hex('#f6efe0') }
  /** Two wheels can mount the kerb; the railings/lamps line the pavement just beyond. */
  roadsideLimit = HALF_WIDTH + 1
  ground?: Mesh
  p?: Props
  /** zone runs per road (keyed by seed; side roads start in town) */
  private runs = new Map<string, Run[]>()
  // per-decorate state
  private sec!: Section
  private st!: Strips
  private mask: boolean[] = []
  private r: () => number = Math.random
  /** sample index of this section's zebra crossing, or -1 */
  private cross = -1
  /** other roads' centre-line points near this section; `need` = how far this road's buildings keep from them */
  private others: { x: number; z: number; need: number }[] = []
  /** per side (index 0 = left), per sample: lateral distance at which another road becomes the nearer one */
  private vor: number[][] = [[], []]

  setup(scene: Scene) {
    this.ground = createBase(scene, { ...POSTCARD, ground: hex('#3d8199'), hemiGround: hex('#7a6276') })
    this.ground.position.y = BED
    this.p = buildProps(scene)
  }

  update(focus: Vector3) {
    this.ground?.position.set(focus.x, BED, focus.z)
  }

  /**
   * Zone for section `index` of a road: runs of BLOCK sections, never the same twice running.
   * The main road opens on the seafront with the sea on the sunny side; side roads open in town.
   */
  private zoneAt(path: Path, index: number): Run {
    const key = `${path.seed}:${path.branch}`
    const runs = this.runs.get(key) ?? []
    this.runs.set(key, runs)
    const b = Math.floor(Math.max(0, index) / BLOCK)
    while (runs.length <= b) {
      const k = runs.length
      const r = rng(Math.imul(path.seed, 2654435761) ^ Math.imul(k + 1, 40503))
      r()
      const options: Zone[] = (['town', 'prom', 'docks'] as Zone[]).filter((z) => z !== runs[k - 1]?.zone)
      const zone: Zone = k === 0 ? (path.branch ? 'town' : 'prom') : options[Math.floor(r() * options.length)]
      runs.push({ zone, sea: k === 0 || r() < 0.5 ? -1 : 1, dock: 40 + Math.floor(r() * 14) })
    }
    return runs[b]
  }

  /** Side streets only lead inland: never towards the sea or dock water (checked ±60 m around the mouth). */
  allowJunction(path: Path, index: number, side: -1 | 1) {
    return [-20, 0, 20].every((k) => {
      const run = this.zoneAt(path, Math.floor((index + k) / PER_SECTION))
      return run.zone === 'town' || run.sea !== side
    })
  }

  /**
   * Other roads near this section. Each slab point belongs to its nearest road: along a sample's sideways ray,
   * a point q of another road takes over beyond |q - o|² / (2 (q - o)·ray) (the perpendicular bisector).
   */
  private neighbours(section: Section) {
    const path = section.road
    const paths = path.road.paths
    const mine = paths.indexOf(path)
    const mid = section.samples[section.samples.length >> 1].pos
    this.others = []
    paths.forEach((other, k) => {
      if (other === path) return
      for (const q of other.samples) {
        if ((q.pos.x - mid.x) ** 2 + (q.pos.z - mid.z) ** 2 < 420 * 420) this.others.push({ x: q.pos.x, z: q.pos.z, need: k < mine ? 26 : 16 })
      }
    })
    this.vor = [-1, 1].map((side) =>
      section.samples.map((s) => {
        let v = Infinity
        for (const q of this.others) {
          const dx = q.x - s.pos.x
          const dz = q.z - s.pos.z
          const a = side * (s.right.x * dx + s.right.z * dz)
          if (a > 0) v = Math.min(v, (dx * dx + dz * dz) / (2 * a))
        }
        return v
      }),
    )
  }

  /** Lateral reach of this road at sample i on `side` before another road's ground starts. */
  private own(side: number, i: number) {
    return this.vor[side < 0 ? 0 : 1][i]
  }

  /** True if world point q keeps each other road's required distance (older roads keep their corners), or `min` from all. */
  private apart(q: Vector3, min?: number) {
    return this.others.every((o) => (o.x - q.x) ** 2 + (o.z - q.z) ** 2 >= (min ?? o.need) ** 2)
  }

  decorate(section: Section, strips: Strips) {
    if (!this.p) return
    this.sec = section
    this.st = strips
    this.r = section.rand
    const n = section.samples.length - 1
    // Near a loop-the-loop the road leaves the ground: keep the area clear and sink pavements below the road.
    const road = section.road
    const isLoop = (i: number) => road.sample(section.index * PER_SECTION + i).feature === 'loop'
    this.mask = Array.from({ length: n + 1 }, (_, i) => [-4, -2, 0, 2, 4].some((k) => isLoop(i + k)))
    this.neighbours(section)
    const run = this.zoneAt(road, section.index)
    const zone = this.mask.some(Boolean) ? 'town' : run.zone
    this.cross = zone === 'town' && n > 20 && !this.mask.some(Boolean) && this.r() < 0.5 ? 8 + Math.floor(this.r() * (n - 16)) : -1
    if (section.samples.some((s, i) => s.junction && Math.abs(i - this.cross) < 8)) this.cross = -1
    if (this.cross >= 0) this.zebra(this.cross)
    for (const side of [-1, 1] as const) {
      this.slab(side, 7, 7.3, 0.16, KERB, KERB_SIDE)
      if (zone === 'town') this.town(side)
      else if (zone === 'prom') side === run.sea ? this.beach(side) : this.seafront(side)
      else side === run.sea ? this.quay(side, run.dock) : this.yard(side)
    }
  }

  // ----- sides -----

  private town(side: number) {
    const p = this.p!
    this.slab(side, 7.3, 16.4, PAVE, TOWN, KERB_SIDE, 1.6, 16.2)
    this.slab(side, 7, 100, -0.02, LAND, STONE)
    this.yellowLines(side)
    this.railing(side, GREEN, true)
    this.furniture(side, true)
    if (this.cross >= 0) this.put(p.beacon, this.cross + 0.5, side, RAIL + 0.1, { h: PAVE, glow: p.beaconGlow })
    this.row(side, 16.2, [[p.terraceA, 16.5], [p.terraceB, 14], [p.shops, 16.5], [p.terraceC, 16.5]], [0.35, 0.22, 0.25, 0.18])
    this.scatter(side, 34, [[p.mill, 22], [p.terraceB, 14], [p.church, 10], [p.terraceA, 16.5]], [0.3, 0.35, 0.12, 0.23])
  }

  /** Cleethorpes: arcades and hotels facing the sea across the road. */
  private seafront(side: number) {
    const p = this.p!
    this.slab(side, 7.3, 17.6, PAVE, PROM, KERB_SIDE, 1.7, 17.4)
    this.slab(side, 7, 100, -0.02, LAND, STONE)
    this.yellowLines(side)
    this.railing(side, GREEN, true)
    this.furniture(side, false)
    this.row(side, 17.4, [[p.arcade, 16.5, p.arcadeGlow], [p.terraceB, 14], [p.shops, 16.5], [p.terraceC, 16.5]], [0.38, 0.22, 0.15, 0.25])
    this.scatter(side, 36, [[p.mill, 22], [p.terraceB, 14], [p.church, 10]], [0.3, 0.55, 0.15])
  }

  /** Narrow prom with railings, the sea wall, beach, surf, sea and (once per run) the pier. */
  private beach(side: number) {
    const p = this.p!
    const r = this.r
    this.slab(side, 7.3, 10.4, PAVE, PROM, STONE, 1.5)
    this.slope(side, 10.4, -0.55, 24, -0.93, SAND)
    this.slope(side, 24, -0.93, 28, -0.97, WET)
    this.slope(side, 26.8, -0.955, 27.8, -0.955, FOAM)
    this.water(side, 27.6, 280, SEA, SEA_COLS, 0.5)
    this.railing(side, GREEN, true)
    this.lamps(side, true)
    const n = this.sec.samples.length - 1
    if (r() < 0.75) {
      const t0 = 3 + r() * (n - 14)
      this.put(p.huts, t0, side, 12.4, { h: -0.62 })
      if (r() < 0.5) this.put(p.huts, t0 + 4, side, 12.4, { h: -0.65 })
    }
    if (this.sec.index % BLOCK === 1) this.put(p.pier, n / 2, side, 10.4, { h: 0 })
    if (this.sec.index % BLOCK === 0 && r() < 0.5) this.put(p.tower, n / 2, side, 230, { h: SEA })
  }

  /** Grimsby fish docks: quay, dock water, trawlers, cranes, far-side warehouses and the Dock Tower. */
  private quay(side: number, W: number) {
    const p = this.p!
    const r = this.r
    const n = this.sec.samples.length - 1
    this.slab(side, 7.3, 13, PAVE, SETTS, QUAY_WALL, 1.4)
    this.slab(side, 12.4, 13, 0.24, [STONE], QUAY_WALL)
    this.water(side, 13, W, DOCK, DOCK_COLS, 0.15)
    this.slab(side, W, W + 50, PAVE, SETTS, QUAY_WALL)
    this.railing(side, IRON, false)
    this.lamps(side)
    for (let t = 1.5; t < n; t += 3) this.put(p.bollard, t, side, 12.6, { h: 0.24 })
    for (let t = 4 + r() * 6; t < n - 4; t += 8 + r() * 6) {
      this.put(p.trawler, t, side, 16.4, { h: DOCK, flip: r() < 0.5 })
      t += 2
    }
    if (r() < 0.7) this.put(p.trawler, 8 + r() * (n - 16), side, W - 3.6, { h: DOCK, flip: r() < 0.5 })
    if (r() < 0.45) this.put(p.crane, 6 + r() * (n - 12), side, 11.5, { h: 0.24, flip: true })
    for (let t = 3 + r() * 8; t < n - 3; t += 12 + r() * 8) this.put(p.crane, t, side, W + 3, { h: PAVE })
    this.row(side, W + 7.5, [[p.warehouse, 32]], [1], PAVE)
    if (this.sec.index % BLOCK === 1) this.put(p.tower, n / 2, side, W + 30, { h: PAVE })
  }

  /** Dockside warehouses facing the road. */
  private yard(side: number) {
    const p = this.p!
    this.slab(side, 7.3, 14.2, PAVE, SETTS, KERB_SIDE, 1.4, 14)
    this.slab(side, 7, 100, -0.02, LAND, STONE)
    this.railing(side, IRON, false)
    this.lamps(side)
    this.row(side, 14, [[p.warehouse, 32], [p.terraceA, 16.5]], [0.8, 0.2])
    this.scatter(side, 36, [[p.mill, 22], [p.warehouse, 32]], [0.6, 0.4])
  }

  // ----- placement -----

  /** Lamps every 24 m (staggered between sides); on the prom, strings of coloured bulbs hang between them. */
  private lamps(side: number, festoon = false) {
    const p = this.p!
    const { road, index } = this.sec
    const n = this.sec.samples.length - 1
    const at = (t: number) => {
      const s = road.sample(index * PER_SECTION + t)
      return s.pos.add(s.right.scale(side * LAMP))
    }
    const hang = (a: Vector3, b: Vector3) => {
      const d = b.subtract(a)
      const inst = place(p.festoon, this.sec.root, Vector3.Center(a, b).addInPlaceFromFloats(0, PAVE + 4.25, 0), Math.atan2(d.x, d.z))
      inst.scaling.z = d.length() / 24
      inst.freezeWorldMatrix()
    }
    let prev = -1
    for (let t = side > 0 ? 2 : 6; t < n; t += 8) {
      if (!this.put(p.lamp, t, side, LAMP, { h: PAVE, glow: p.lampGlow })) {
        prev = -1
        continue
      }
      if (festoon && prev >= 0) hang(at(prev), at(t))
      prev = t
    }
    // carry the string on to the next section's first lamp while the zone continues
    const next = at(prev + 8)
    if (festoon && prev >= 0 && (index + 1) % BLOCK !== 0 && road.isClear(next.x, next.z, 0, LAMP - HALF_WIDTH - 0.6)) hang(at(prev), next)
  }

  /** Lamps plus benches, bins and (in town) the odd red phone box. */
  private furniture(side: number, phone: boolean) {
    const p = this.p!
    const r = this.r
    this.lamps(side, !phone)
    const n = this.sec.samples.length - 1
    for (let t = side > 0 ? 6 : 10; t < n; t += 8) {
      const x = r()
      if (phone && x < 0.15) this.put(p.phone, t, side, 11.2, { h: PAVE })
      else if (x < 0.7) this.put(p.bench, t, side, 10.9, { h: PAVE })
      if (r() < 0.5) this.put(p.bin, t - 3.6, side, 10.4, { h: PAVE })
    }
  }

  /** Interpolated frame at fractional sample t of the current section. */
  private frame(t: number) {
    const s = this.sec.samples
    const i = Math.max(0, Math.min(s.length - 2, Math.floor(t)))
    const a = s[i]
    const b = s[i + 1]
    const f = t - i
    return { pos: Vector3.Lerp(a.pos, b.pos, f), right: Vector3.Lerp(a.right, b.right, f).normalize(), tangent: Vector3.Lerp(a.tangent, b.tangent, f).normalize() }
  }

  private clear(t: number, side: number, d: number, margin: number) {
    const f = this.frame(t)
    const q = f.pos.add(f.right.scale(side * d))
    return this.sec.road.isClear(q.x, q.z, 0, d - HALF_WIDTH - margin)
  }

  /** Instance src at sample t, lateral d on `side`, facing the road (flip = facing away). Skipped if it would touch the road. */
  private put(src: Mesh, t: number, side: number, d: number, o: { h?: number; flip?: boolean; sz?: number; glow?: Mesh; margin?: number } = {}) {
    const n = this.sec.samples.length - 1
    if (t < 0 || t > n || this.mask[Math.round(t)]) return false
    if (!this.clear(t, side, d, o.margin ?? 0.6)) return false
    const f = this.frame(t)
    const pos = f.pos.add(f.right.scale(side * d))
    pos.y += o.h ?? 0
    const yaw = Math.atan2(f.tangent.x, f.tangent.z) + (side < 0 ? Math.PI : 0) + (o.flip ? Math.PI : 0)
    for (const m of o.glow ? [src, o.glow] : [src]) {
      const inst = place(m, this.sec.root, pos, yaw)
      if (o.sz) {
        inst.scaling.z = o.sz
        inst.freezeWorldMatrix()
      }
    }
    return true
  }

  private pick(kinds: Kind[], weights: number[]): Kind {
    let x = this.r() * weights.reduce((a, b) => a + b, 0)
    for (let k = 0; k < kinds.length; k++) if ((x -= weights[k]) <= 0) return kinds[k]
    return kinds[kinds.length - 1]
  }

  /** Offset polyline at lateral d: cumulative lengths, and fractional sample index for a length u. */
  private along(side: number, d: number) {
    const pts = this.sec.samples.map((s) => s.pos.add(s.right.scale(side * d)))
    const cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Vector3.Distance(pts[i - 1], pts[i]))
    const tAt = (u: number) => {
      let i = 0
      while (i < cum.length - 2 && cum[i + 1] < u) i++
      return i + (u - cum[i]) / Math.max(1e-6, cum[i + 1] - cum[i])
    }
    return { L: cum[cum.length - 1], tAt }
  }

  /**
   * Continuous frontage: blocks stretched slightly so they tile the section exactly (no seams between sections).
   * Near side streets the row is split where it would crowd the other road: the older road's corner building
   * stops at the side street's building line, and the side street's row starts behind it.
   */
  private row(side: number, d: number, kinds: Kind[], weights: number[], h = 0) {
    const { L, tAt } = this.along(side, d)
    if (!this.others.length) return this.fill(side, d, kinds, weights, h, tAt, 0, L)
    const at = (u: number) => {
      const f = this.frame(tAt(u))
      return f.pos.add(f.right.scale(side * d))
    }
    let start = -1
    for (let k = 0, end = Math.ceil(L); k <= end; k++) {
      const u = Math.min(k, L)
      const ok = this.apart(at(u))
      if (ok && start < 0) start = u
      if (start >= 0 && (!ok || k === end)) {
        const stop = ok ? u : u - 1
        if (stop - start > 11) this.fill(side, d, kinds, weights, h, tAt, start, stop)
        start = -1
      }
    }
  }

  private fill(side: number, d: number, kinds: Kind[], weights: number[], h: number, tAt: (u: number) => number, from: number, to: number) {
    const L = to - from
    const list: Kind[] = []
    let sum = 0
    while (sum < L - 5) {
      const k = this.pick(kinds, weights)
      list.push(k)
      sum += k[1]
    }
    if (L / sum < 0.8 && list.length > 1) sum -= list.pop()![1]
    const scale = L / sum
    let u = from
    for (const [src, w, glow] of list) {
      const ww = w * scale
      const t0 = tAt(u)
      const t1 = tAt(u + ww)
      u += ww
      if (!this.clear(t0, side, d, 2.5) || !this.clear(t1, side, d, 2.5)) continue
      this.put(src, tAt(u - ww / 2), side, d, { h, sz: scale * 0.985, glow })
    }
  }

  /** Loose skyline row behind the frontage. */
  private scatter(side: number, d: number, kinds: Kind[], weights: number[]) {
    const { L, tAt } = this.along(side, d)
    for (let u = this.r() * 12; u < L; ) {
      const [src, w] = this.pick(kinds, weights)
      if (u + w > L) break
      const t = tAt(u + w / 2)
      const dd = d + this.r() * 6
      const f = this.frame(t)
      if (this.apart(f.pos.add(f.right.scale(side * dd)), 26 + w / 2)) this.put(src, t, side, dd, { margin: 6 })
      u += w + 4 + this.r() * 14
    }
  }

  // ----- strips (merged into the section's single road mesh) -----

  /** Outer limit on the inside of a bend so wide bands never fold over themselves. */
  private limit(side: number, i: number, dmax: number) {
    const k = side * this.sec.samples[i].curvature
    return k > 1e-4 ? Math.min(dmax, 0.8 / k) : dmax
  }

  /**
   * Raised slab from |d0| to |d1|: mottled top (tiles ~tile m across), side walls and end caps down to the bed.
   * With `front` (the building line), tiles in the low sun's shadow of the buildings get a cool purple tint.
   */
  private slab(side: number, d0: number, d1: number, h: number, cols: Color3[], wallCol: Color3, tile = 0, front = 0) {
    const { st, mask, r } = this
    const n = st.samples.length - 1
    const sun = new Vector3(-SUN_DIR.x, 0, -SUN_DIR.z).normalize()
    const hs = (i: number) => (mask[i] ? Math.min(h, -0.05) : h)
    // stop where a bend would fold the band, or where another road's ground begins (junction corners)
    const far = (i: number) => Math.max(d0, Math.min(Math.max(Math.min(d1, d0 + 1), this.limit(side, i, d1)), this.own(side, i)))
    const open = (i: number) => far(i) > d0 + 0.01
    const nb = tile ? Math.max(1, Math.round((d1 - d0) / tile)) : 1
    const P = (i: number, d: number, y: number) => st.point(i, side * d, y)
    for (let i = 0; i < n; i++) {
      if (!open(i) && !open(i + 1)) continue
      const s = st.samples[i]
      // facades face the road (-side * right); when that faces away from the sun, their shadow reaches this far out
      const reach = front ? Math.max(0, Vector3.Dot(s.right, sun) * side * 18) : 0
      for (let j = 0; j < nb; j++) {
        const a = (i2: number) => d0 + ((far(i2) - d0) * j) / nb
        const b = (i2: number) => d0 + ((far(i2) - d0) * (j + 1)) / nb
        let c = cols.length > 1 ? cols[Math.floor(r() * cols.length)] : cols[0]
        if (reach && (a(i) + b(i)) / 2 > front - reach) c = Color3.Lerp(c, SHADOW, 0.38)
        st.quad(P(i, a(i), hs(i)), P(i + 1, a(i + 1), hs(i + 1)), P(i + 1, b(i + 1), hs(i + 1)), P(i, b(i), hs(i)), s.up, c)
      }
      for (const [d, f] of [[() => d0, -1], [far, 1]] as const) {
        if (f < 0 && !(open(i) && open(i + 1))) continue
        const dd = [d(i), d(i + 1)]
        st.quad(P(i, dd[0], BED), P(i + 1, dd[1], BED), P(i + 1, dd[1], hs(i + 1)), P(i, dd[0], hs(i)), s.right.scale(side * f), wallCol)
      }
    }
    for (const [i, f] of [[0, -1], [n, 1]] as const) {
      if (open(i)) st.quad(P(i, d0, BED), P(i, far(i), BED), P(i, far(i), hs(i)), P(i, d0, hs(i)), st.samples[i].tangent.scale(f), wallCol)
    }
  }

  /** Sloping band (beach) from (d0, h0) to (d1, h1). */
  private slope(side: number, d0: number, h0: number, d1: number, h1: number, cols: Color3[]) {
    const { st, r } = this
    const far = (i: number) => Math.max(d0, Math.min(d1, this.own(side, i)))
    const P = (i: number, d: number) => st.point(i, side * d, h0 + ((h1 - h0) * (d - d0)) / (d1 - d0))
    for (let i = 0; i < st.samples.length - 1; i++) {
      const c = cols[Math.floor(r() * cols.length)]
      if (far(i) > d0 + 0.01 || far(i + 1) > d0 + 0.01) st.quad(P(i, d0), P(i + 1, d0), P(i + 1, far(i + 1)), P(i, far(i)), st.samples[i].up, c)
    }
  }

  /** Faceted water from |d0| out to |dmax|: triangles in jittered blues, with warm glints towards the sun. */
  private water(side: number, d0: number, dmax: number, h: number, cols: Color3[], glints: number) {
    const { st, r } = this
    const n = st.samples.length - 1
    const edges = [d0]
    while (edges[edges.length - 1] < dmax) edges.push(Math.min(dmax, edges[edges.length - 1] * 1.17 + 3))
    const lim = st.samples.map((_, i) => Math.max(d0, Math.min(Math.max(d0 + 2, this.limit(side, i, dmax)), this.own(side, i))))
    const sun = new Vector3(-SUN_DIR.x, 0, -SUN_DIR.z).normalize()
    const shallow = cols.map((c) => Color3.Lerp(c, SHALLOW, 0.35))
    const pos = st.positions
    const tri = (a: Vector3, b: Vector3, c: Vector3, nrm: Vector3, k: Color3) => {
      const base = pos.length / 3
      for (const v of [a, b, c]) {
        pos.push(v.x, v.y, v.z)
        st.normals.push(nrm.x, nrm.y, nrm.z)
        st.colors.push(k.r, k.g, k.b, 1)
      }
      st.indices.push(base, base + 1, base + 2)
    }
    for (let i = 0; i < n; i++) {
      const s = st.samples[i]
      const towardSun = Math.max(0, Vector3.Dot(s.right.scale(side), sun))
      for (let j = 0; j < edges.length - 1; j++) {
        if (edges[j] >= lim[i] && edges[j] >= lim[i + 1]) break
        const P = (i2: number, e: number) => st.point(i2, side * Math.min(e, lim[i2]), h)
        const a = P(i, edges[j])
        const b = P(i + 1, edges[j])
        const c = P(i + 1, edges[j + 1])
        const e = P(i, edges[j + 1])
        const shade = () => (r() < glints * towardSun * Math.min(1, j / 5) ? GLINT : j < 2 ? shallow : cols)[Math.floor(r() * 3)]
        if ((i + j) % 2) {
          tri(a, b, c, s.up, shade())
          tri(a, c, e, s.up, shade())
        } else {
          tri(a, b, e, s.up, shade())
          tri(b, c, e, s.up, shade())
        }
      }
    }
  }

  /** Zebra crossing: bars along the road across one sample. */
  private zebra(i: number) {
    const { st } = this
    const up = st.samples[i].up
    for (let d = -6.6; d < 6.6; d += 1.2) st.quad(st.point(i, d, 0.035), st.point(i + 1, d, 0.035), st.point(i + 1, d + 0.6, 0.035), st.point(i, d + 0.6, 0.035), up, ZEBRA)
  }

  /** Double yellow lines (no parking) along the kerb. */
  private yellowLines(side: number) {
    const { st, mask } = this
    for (let i = 0; i < st.samples.length - 1; i++) {
      if (mask[i] || i === this.cross || Math.min(this.own(side, i), this.own(side, i + 1)) < 7.1) continue
      for (const d of [6.74, 6.86]) {
        st.quad(st.point(i, side * d, 0.031), st.point(i + 1, side * d, 0.031), st.point(i + 1, side * (d + 0.065), 0.031), st.point(i, side * (d + 0.065), 0.031), st.samples[i].up, YELLOW)
      }
    }
  }

  /** Kerb-side railing at RAIL: posts each sample, two rails, and (Victorian style) finials and balusters. */
  private railing(side: number, c: Color3, fancy: boolean) {
    const { st, mask } = this
    const n = st.samples.length - 1
    const d = side * RAIL
    const P = (t: number, dd: number, y: number) => {
      const i = Math.max(0, Math.min(n - 1, Math.floor(t)))
      return Vector3.Lerp(st.point(i, dd, y), st.point(i + 1, dd, y), t - i)
    }
    const post = (t: number, h0: number, h1: number, hw: number) => {
      const s = st.samples[Math.min(n - 1, Math.floor(t))]
      const a = hw / STEP
      const A = (y: number) => P(t - a, d - hw, y)
      const Bv = (y: number) => P(t + a, d - hw, y)
      const C = (y: number) => P(t + a, d + hw, y)
      const D = (y: number) => P(t - a, d + hw, y)
      st.quad(A(h0), Bv(h0), Bv(h1), A(h1), s.right.scale(-1), c)
      st.quad(Bv(h0), C(h0), C(h1), Bv(h1), s.tangent, c)
      st.quad(C(h0), D(h0), D(h1), C(h1), s.right, c)
      st.quad(D(h0), A(h0), A(h1), D(h1), s.tangent.scale(-1), c)
      st.quad(A(h1), Bv(h1), C(h1), D(h1), s.up, c)
    }
    const faceRoad = (i: number) => st.samples[i].right.scale(-side)
    for (let i = 0; i < n; i++) {
      if (mask[i] || mask[i + 1] || (this.cross >= 0 && Math.abs(i - this.cross) <= 1)) continue
      if (Math.min(this.own(side, i), this.own(side, i + 1)) < RAIL + 0.4) continue
      post(i, PAVE, 1.1, 0.07)
      if (fancy) post(i, 1.1, 1.3, 0.1)
      for (const [h0, h1] of fancy ? [[0.98, 1.05], [0.3, 0.36]] : [[0.98, 1.06], [0.55, 0.62]]) {
        const s = st.samples[i]
        st.quad(st.point(i, d - 0.035, h1), st.point(i + 1, d - 0.035, h1), st.point(i + 1, d + 0.035, h1), st.point(i, d + 0.035, h1), s.up, c)
        st.quad(st.point(i, d, h0), st.point(i + 1, d, h0), st.point(i + 1, d, h1), st.point(i, d, h1), faceRoad(i), c)
      }
      if (fancy) {
        for (let k = 1; k < 5; k++) {
          const t = i + k / 5
          const dt = 0.022 / STEP
          st.quad(P(t - dt, d, 0.36), P(t + dt, d, 0.36), P(t + dt, d, 0.98), P(t - dt, d, 0.98), faceRoad(i), c)
        }
      }
    }
  }
}
