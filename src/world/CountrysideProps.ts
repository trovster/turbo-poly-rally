import { Mesh, MeshBuilder, Scene, VertexBuffer } from '@babylonjs/core'
import { box, makeProp } from './Environment'
import { rng } from './Road'

// Low-poly prop sources for the Lincolnshire countryside. Every prop faces +z (towards the road once placed).

/** Bake a transform into the vertices: scale, then rotate, then move. */
function xf(m: Mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Mesh {
  m.scaling.set(sx, sy, sz)
  m.rotation.set(rx, ry, rz)
  m.position.set(x, y, z)
  m.bakeCurrentTransformIntoVertices()
  return m
}

/** Cylinder / cone with its base at y. */
function cyl(h: number, dTop: number, dBot: number, tess: number, x = 0, y = 0, z = 0): Mesh {
  return xf(MeshBuilder.CreateCylinder('c', { height: h, diameterTop: dTop, diameterBottom: dBot, tessellation: tess }), x, y + h / 2, z)
}

let blobSeed = 1
/** Lumpy faceted blob (jittered icosphere) centred at x, y, z. */
function blob(r: number, x: number, y: number, z: number, sy = 1, sub = 2, sx = 1, sz = sx): Mesh {
  const m = MeshBuilder.CreateIcoSphere('i', { radius: r, subdivisions: sub, flat: false })
  const p = m.getVerticesData(VertexBuffer.PositionKind)!
  const s = blobSeed++
  for (let i = 0; i < p.length; i += 3) {
    const h = Math.sin(p[i] * 12.9898 + p[i + 1] * 78.233 + p[i + 2] * 37.719 + s * 3.17) * 43758.5453
    const k = 1 + (h - Math.floor(h) - 0.5) * 0.32
    p[i] *= k
    p[i + 1] *= k
    p[i + 2] *= k
  }
  m.setVerticesData(VertexBuffer.PositionKind, p)
  return xf(m, x, y, z, 0, 0, 0, sx, sy, sz)
}

/** Pitched roof (or gable wall) along x: a triangular prism, eaves `depth` apart at y, ridge `rise` above. */
function gable(len: number, depth: number, rise: number, x: number, y: number, z: number, ry = 0): Mesh {
  // A 3-sided cylinder is a triangular prism: lay it along x with a corner up and its base at 0, then stretch.
  const m = xf(MeshBuilder.CreateCylinder('g', { height: len, diameter: 2, tessellation: 3 }), 0, 0.5, 0, 0, 0, Math.PI / 2)
  return xf(m, x, y, z, 0, ry, 0, 1, rise / 1.5, depth / Math.sqrt(3))
}

/** Per-face brightness jitter plus a warm lift on upward faces: the faceted, sun-kissed postcard look. */
function speckle(m: Mesh, amount: number, seed: number): Mesh {
  const c = m.getVerticesData(VertexBuffer.ColorKind)!
  const n = m.getVerticesData(VertexBuffer.NormalKind)!
  const r = rng(seed)
  for (let v = 0; v + 2 < c.length / 4; v += 3) {
    const k = 1 + (r() - 0.5) * 2 * amount
    const lift = Math.max(0, n[v * 3 + 1]) * amount * 0.9
    for (let j = 0; j < 3; j++) {
      const o = (v + j) * 4
      c[o] = Math.min(1, c[o] * k + lift)
      c[o + 1] = Math.min(1, c[o + 1] * k + lift * 0.75)
      c[o + 2] = c[o + 2] * k
    }
  }
  m.setVerticesData(VertexBuffer.ColorKind, c)
  return m
}

const TRUNK = '#6b4a33'
const BRICK = '#b4553a'
const SLATE = '#4f5068'
const PANTILE = '#c45a36'
const FRAME = '#f3ecdc'
const GLASS = '#3a4766'
const STONE = '#d0a462'
const STONE_LIGHT = '#e8d09c'

/** Front windows (white frame + dark glass) on the z = zf face. */
function windows(at: [number, number][], zf: number, w = 1.1, h = 1.2): [Mesh, string][] {
  return at.flatMap(([x, y]) => [
    [box(w, h, 0.12, x, y, zf), FRAME],
    [box(w - 0.3, h - 0.3, 0.16, x, y + 0.15, zf), GLASS],
  ] as [Mesh, string][])
}

/** Brick/rendered cottage, w wide, two storeys, gable roof, chimneys on the gable ends. */
function cottage(w: number, wall: string, roof: string, door: string, chimneys: number[]): [Mesh, string][] {
  const d = 5.6
  const h = 4.8
  const zf = d / 2
  return [
    [box(w, h + 1.5, d, 0, -1.5), wall],
    [box(w + 0.1, 0.35, d + 0.1, 0, -0.1), '#7a4a3a'],
    [gable(w, d, 2.3, 0, h, 0), wall],
    [gable(w + 0.5, d + 0.9, 2.75, 0, h, 0), roof],
    ...chimneys.flatMap((x) => [
      [box(0.9, 2.6, 0.9, x, h + 1.2), BRICK],
      [box(1.05, 0.25, 1.05, x, h + 3.8), '#8e3f2b'],
      [cyl(0.45, 0.22, 0.28, 6, x - 0.15, h + 4.05), '#b8673f'],
      [cyl(0.4, 0.22, 0.28, 6, x + 0.2, h + 4.05), '#b8673f'],
    ] as [Mesh, string][]),
    ...windows([[-w / 2 + 1.4, 0.8], [w / 2 - 1.4, 0.8], [-w / 2 + 1.4, 3], [0, 3], [w / 2 - 1.4, 3]], zf),
    ...[-1, 1].flatMap((sx) => [
      [box(0.12, 1.1, 0.9, (sx * w) / 2, 3), FRAME],
      [box(0.16, 0.8, 0.6, (sx * w) / 2, 3.15), GLASS],
    ] as [Mesh, string][]),
    [box(1.1, 2.15, 0.16, 0, 0, zf), door],
    [box(1.5, 0.12, 0.5, 0, 2.3, zf + 0.15), FRAME],
  ]
}

export function buildProps(scene: Scene) {
  let seed = 11
  const P = (name: string, parts: [Mesh, string][], jitter = 0.05) => speckle(makeProp(scene, name, parts), jitter, seed++)

  const oak = P('oak', [
    [cyl(4.4, 0.55, 0.95, 6), TRUNK],
    [xf(cyl(2.6, 0.2, 0.38, 5), 0.15, 3.1, 0, 0, 0, -0.75), TRUNK],
    [xf(cyl(2.4, 0.2, 0.36, 5), -0.15, 3.4, 0.1, 0.3, 0, 0.8), TRUNK],
    [blob(3.3, 0, 6.6, 0, 0.85), '#5c8e2c'],
    [blob(2.4, -2.5, 5.7, 0.6, 0.8), '#528526'],
    [blob(2.5, 2.6, 6.0, -0.5, 0.8), '#669a30'],
    [blob(2.3, 0.6, 8.3, 0.4, 0.85), '#8fbb3c'],
    [blob(2.0, -1.2, 7.6, -1.7, 0.85), '#82b038'],
    [blob(1.6, 1.8, 7.9, 1.6, 0.85), '#a6c844'],
  ], 0.09)

  const lime = P('lime', [
    [cyl(3.2, 0.5, 0.8, 6), TRUNK],
    [blob(3.4, 0, 5.8, 0, 1.05), '#77a634'],
    [blob(2.2, 0.8, 7.9, 0.5, 0.9), '#a3c646'],
    [blob(1.9, -1.9, 5.4, 1.2, 0.85), '#69992e'],
  ], 0.09)

  const ash = P('ash', [
    [cyl(5.2, 0.4, 0.7, 6), '#75593f'],
    [blob(2.8, 0, 8.6, 0, 1.45), '#619731'],
    [blob(1.9, 1.5, 6.6, 0.9, 1.1), '#7cab39'],
    [blob(1.6, -1.2, 10.6, -0.4, 1.1), '#a9c94a'],
  ], 0.09)

  const poplar = P('poplar', [
    [cyl(2, 0.3, 0.5, 5), TRUNK],
    [blob(1.6, 0, 4.4, 0, 1.7), '#4f8333'],
    [blob(1.45, 0.1, 7.2, 0.1, 1.8), '#5f9137'],
    [blob(1.0, -0.1, 9.8, 0, 1.8), '#80ab40'],
  ], 0.08)

  const conifer = P('conifer', [
    [cyl(1.4, 0.35, 0.5, 5), TRUNK],
    [cyl(4.2, 0, 4.6, 7, 0, 1), '#3c6646'],
    [cyl(3.6, 0, 3.5, 7, 0, 3.6), '#477452'],
    [cyl(3.2, 0, 2.4, 7, 0, 6), '#56835a'],
  ], 0.07)

  const bush = P('bush', [
    [blob(1.1, 0, 0.7, 0, 0.8, 1), '#557f30'],
    [blob(0.9, 0.9, 0.6, 0.3, 0.8, 1), '#6a9636'],
    [blob(0.8, -0.8, 0.55, -0.2, 0.8, 1), '#4b742b'],
  ], 0.1)

  const blossom: [Mesh, string][] = [[blob(1.2, 0, 0.8, 0, 0.8, 1), '#5c8a33'], [blob(0.9, 0.9, 0.7, 0.2, 0.8, 1), '#6b9838']]
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4
    blossom.push([blob(0.22, Math.cos(a) * 0.95, 0.9 + (i % 3) * 0.3, Math.sin(a) * 0.8, 1, 1), i % 3 ? '#f4a6bf' : '#fbe9ef'])
  }
  const shrub = P('shrub', blossom, 0.08)

  const cottageA = P('cottageA', cottage(8.4, BRICK, SLATE, '#2f5d4a', [-3.6, 3.6]), 0.035)
  const cottageB = P('cottageB', cottage(7, '#efe0bf', PANTILE, '#7a2f2a', [0]), 0.035)
  const cottageC = P('cottageC', cottage(9.5, '#a8492f', PANTILE, '#2f4c7a', [-4.2]), 0.035)

  // St Margaret's-style honey-stone church: west tower with pinnacles, slate nave and chancel, south porch.
  const church: [Mesh, string][] = [
    [box(16, 8.6, 8, 2, -2), STONE],
    [gable(16, 8, 3.7, 2, 6.6, 0), STONE],
    [gable(16.6, 9, 4.3, 2, 6.6, 0), SLATE],
    [box(6, 7, 6.4, 13, -2), STONE],
    [gable(6, 6.4, 2.9, 13, 5, 0), STONE],
    [gable(6.4, 7.2, 3.3, 13, 5, 0), SLATE],
    [box(6, 21, 6, -9, -2), '#c79a5a'],
    [box(6.4, 0.35, 6.4, -9, 8), STONE_LIGHT],
    [box(6.4, 0.35, 6.4, -9, 13), STONE_LIGHT],
    [box(6.5, 0.9, 6.5, -9, 18.2), STONE_LIGHT],
    [box(3, 3.8, 3.2, 3, -1, 5.4), STONE],
    [gable(3.2, 3.2, 1.7, 3, 2.8, 5.4, Math.PI / 2), STONE],
    [gable(3.6, 3.7, 2, 3, 2.8, 5.4, Math.PI / 2), SLATE],
    [box(1.2, 2.2, 0.15, 3, 0, 7), '#4a3426'],
    [box(1.6, 0.05, 9, 3, 0, 11.5), '#d8b98c'],
    // clock face and hands
    [xf(cyl(0.1, 1.9, 1.9, 12), -9, 10.6, 3.02, Math.PI / 2), '#c9a043'],
    [xf(cyl(0.1, 1.5, 1.5, 12), -9, 10.6, 3.08, Math.PI / 2), '#f6efd9'],
    [box(0.09, 0.62, 0.06, -9, 10.6, 3.2), '#2c2a33'],
    [box(0.45, 0.09, 0.06, -8.8, 10.6, 3.2), '#2c2a33'],
    // gable crosses
    [box(0.16, 1.3, 0.16, 16, 8.1), STONE_LIGHT],
    [box(0.7, 0.16, 0.16, 16, 8.8), STONE_LIGHT],
    [box(0.16, 1.3, 0.16, 10, 10.7), STONE_LIGHT],
    [box(0.7, 0.16, 0.16, 10, 11.4), STONE_LIGHT],
  ]
  for (const [x, z] of [[-11.9, 2.9], [-6.1, 2.9], [-11.9, -2.9], [-6.1, -2.9]]) {
    church.push([box(0.55, 20.5, 0.55, x, -2, z), STONE_LIGHT])
    church.push([box(0.8, 1.4, 0.8, x, 19.1, z), STONE_LIGHT])
    church.push([cyl(2.6, 0, 0.8, 4, x, 20.5, z), STONE_LIGHT])
  }
  for (const [x, z] of [[-9, 3.1], [-9, -3.1], [-12.1, 0], [-5.9, 0]]) {
    church.push([box(0.5, 1, 0.5, x, 19.1, z), STONE_LIGHT])
    church.push([cyl(1.6, 0, 0.5, 4, x, 20.1, z), STONE_LIGHT])
  }
  for (const x of [-10, -8]) church.push([box(0.8, 2.4, 0.2, x, 14.2, 3), '#3b3346'])
  church.push([box(1.1, 2.4, 0.2, -9, 4, 3), GLASS], [xf(box(0.78, 0.78, 0.2, 0, -0.39), -9, 6.4, 3, 0, 0, Math.PI / 4), GLASS])
  for (const [x, z] of [[-2.5, 4], [8.5, 4], [13, 3.2]]) {
    church.push([box(1.7, 3.2, 0.14, x, 1.2, z), STONE_LIGHT])
    church.push([box(1.2, 2.5, 0.2, x, 1.4, z), GLASS])
    church.push([xf(box(0.85, 0.85, 0.2, 0, -0.425), x, 3.9, z, 0, 0, Math.PI / 4), GLASS])
  }
  // battlements between the pinnacles
  for (const o of [-1.5, 1.5]) {
    for (const s of [-3.05, 3.05]) {
      church.push([box(0.9, 0.6, 0.45, -9 + o, 19.1, s), STONE_LIGHT])
      church.push([box(0.45, 0.6, 0.9, -9 + s, 19.1, o), STONE_LIGHT])
    }
  }
  for (const x of [-5.4, 0.6, 6, 10]) church.push([box(0.7, 5, 0.9, x, -0.5, 4.3), STONE_LIGHT])
  const graves = [[-4, 9], [-1.5, 11], [7, 9.5], [9.5, 12], [-6, 12.5], [11.5, 8.5], [0, 8], [6, 13]]
  graves.forEach(([x, z], i) => church.push([xf(box(0.75, 1.1, 0.22), x, 0, z, (i % 3) * 0.06 - 0.06, (i % 4) * 0.1, (i % 2) * 0.08 - 0.04), '#aaa69a']))
  const churchMesh = P('church', church, 0.04)

  // Lincolnshire tower mill (think Waltham): tarred tower, white ogee cap, six white sails.
  const mill: [Mesh, string][] = [
    [cyl(19, 4.3, 7.2, 10, 0, -1.5), '#332e38'],
    [cyl(0.35, 9.4, 9.4, 10, 0, 5), '#efe9dc'],
    [cyl(1.3, 4.7, 4.5, 10, 0, 17.4), '#f2ede2'],
    [blob(2.35, 0, 18.7, 0, 1.05, 2), '#f2ede2'],
    [blob(0.45, 0, 21.3, 0, 1, 1), '#f2ede2'],
    [box(0.6, 0.6, 1.6, 0, 18.4, 2.6), '#4a4048'],
    [box(1.2, 2.1, 0.3, 0, -0.1, 3.45), '#e9e2d2'],
    [box(0.8, 1.1, 0.3, 0, 8.5, 2.85), '#e9e2d2'],
    [box(0.7, 1, 0.3, 0, 13, 2.45), '#e9e2d2'],
    [box(0.3, 3.4, 0.3, 0, 17.4, -2.7), '#e9e2d2'],
  ]
  for (let k = 0; k < 4; k++) mill.push([xf(box(0.14, 1.6, 0.4), 0, 20.6, -3.0, (k * Math.PI) / 2), '#e9e2d2'])
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + 0.25
    mill.push([xf(box(0.22, 10.5, 0.22, 0, 0.3, 0), 0, 18.4, 3.5, 0, 0, a), '#5a5058'])
    mill.push([xf(box(1.7, 8, 0.1, 0.95, 2.6, 0), 0, 18.4, 3.55, 0, 0, a), '#f4f0e6'])
  }
  const windmill = P('windmill', mill, 0.03)

  const sheep = P('sheep', [
    [blob(0.55, 0, 0.78, 0, 0.75, 1, 0.9, 1.3), '#fffaf0'],
    [blob(0.3, 0.1, 1.0, -0.3, 1, 1), '#ffffff'],
    [box(0.3, 0.36, 0.42, 0, 0.82, 0.68), '#2e282c'],
    [box(0.5, 0.08, 0.14, 0, 1.06, 0.62), '#2e282c'],
    ...[[-0.2, -0.3], [0.2, -0.3], [-0.2, 0.32], [0.2, 0.32]].map(([x, z]) => [box(0.1, 0.5, 0.1, x, 0, z), '#2e282c'] as [Mesh, string]),
  ], 0.06)

  const legs = (c: string) => [[-0.32, -0.7], [0.32, -0.7], [-0.32, 0.7], [0.32, 0.7]].map(([x, z]) => [box(0.2, 0.75, 0.2, x, 0, z), c] as [Mesh, string])
  const cow = P('cow', [
    [box(1.0, 0.95, 2.1, 0, 0.7), '#933f2a'],
    [box(0.55, 0.6, 0.7, 0, 1.15, 1.25), '#933f2a'],
    [box(0.48, 0.3, 0.22, 0, 1.1, 1.65), '#d9a39a'],
    [box(0.85, 0.12, 0.15, 0, 1.6, 1.25), '#7d3322'],
    [box(0.12, 0.8, 0.12, 0, 0.75, -1.07), '#7d3322'],
    ...legs('#7d3322'),
  ], 0.05)

  const friesian = P('friesian', [
    [box(1.0, 0.95, 2.1, 0, 0.7), '#f4f1ea'],
    [box(1.04, 0.7, 0.8, 0, 0.9, -0.4), '#26232a'],
    [box(0.7, 0.5, 0.6, 0.2, 1.2, 0.5), '#26232a'],
    [box(0.55, 0.6, 0.7, 0, 1.15, 1.25), '#26232a'],
    [box(0.3, 0.45, 0.06, 0, 1.2, 1.6), '#f4f1ea'],
    [box(0.48, 0.3, 0.22, 0, 1.1, 1.65), '#e3b0aa'],
    [box(0.85, 0.12, 0.15, 0, 1.6, 1.25), '#26232a'],
    ...legs('#f4f1ea'),
  ], 0.05)

  const bale = P('bale', [[xf(MeshBuilder.CreateCylinder('b', { height: 1.25, diameter: 1.55, tessellation: 9 }), 0, 0.72, 0, 0, 0, Math.PI / 2), '#e6c260']], 0.07)

  const pole = P('pole', [
    [cyl(8.2, 0.22, 0.32, 5, 0, -0.3), '#6a5646'],
    [box(1.9, 0.14, 0.14, 0, 7.3), '#5a4838'],
    ...[-0.75, 0, 0.75].map((x) => [cyl(0.22, 0.1, 0.14, 5, x, 7.44), '#e9e3d6'] as [Mesh, string]),
  ], 0.03)

  const bench = P('bench', [
    [box(1.9, 0.08, 0.5, 0, 0.45), '#9a6a42'],
    [xf(box(1.9, 0.42, 0.07), 0, 0.6, -0.26, -0.15), '#9a6a42'],
    ...[[-0.85, -0.2], [0.85, -0.2], [-0.85, 0.2], [0.85, 0.2]].map(([x, z]) => [box(0.08, 0.45, 0.08, x, 0, z), '#5a3d28'] as [Mesh, string]),
    [box(0.07, 0.28, 0.5, -0.92, 0.53), '#5a3d28'],
    [box(0.07, 0.28, 0.5, 0.92, 0.53), '#5a3d28'],
  ], 0.04)

  const postbox = P('postbox', [
    [box(0.66, 0.14, 0.66), '#24222a'],
    [cyl(1.2, 0.56, 0.56, 10, 0, 0.14), '#c8222b'],
    [cyl(0.12, 0.66, 0.64, 10, 0, 1.34), '#c8222b'],
    [blob(0.31, 0, 1.46, 0, 0.55, 1), '#c8222b'],
    [box(0.32, 0.06, 0.06, 0, 1.08, 0.27), '#24222a'],
    [box(0.22, 0.16, 0.04, 0, 0.8, 0.28), '#f2ecd8'],
  ], 0.03)

  const phone: [Mesh, string][] = [
    [box(1.05, 0.15, 1.05), '#9b1c22'],
    [box(1, 2.45, 1, 0, 0.15), '#c8232b'],
    [box(0.72, 1.45, 1.03, 0, 0.75), '#f3e0a0'],
    [box(1.03, 1.45, 0.72, 0, 0.75), '#f3e0a0'],
    [box(0.84, 0.2, 1.04, 0, 2.28), '#f4eee0'],
    [box(1.04, 0.2, 0.84, 0, 2.28), '#f4eee0'],
    [box(1.12, 0.22, 1.12, 0, 2.6), '#c8232b'],
    [gable(1.0, 1.0, 0.25, 0, 2.82, 0), '#c8232b'],
    [gable(1.0, 1.0, 0.25, 0, 2.82, 0, Math.PI / 2), '#c8232b'],
  ]
  for (const y of [1.1, 1.6]) phone.push([box(0.74, 0.05, 1.05, 0, y), '#c8232b'], [box(1.05, 0.05, 0.74, 0, y), '#c8232b'])
  phone.push([box(0.05, 1.45, 1.05, 0, 0.75), '#c8232b'], [box(1.05, 1.45, 0.05, 0, 0.75), '#c8232b'])
  const phonebox = P('phonebox', phone, 0.02)

  // Five-bar field gate between two posts, 4.4 m wide along x.
  const gateParts: [Mesh, string][] = [
    [box(0.26, 1.55, 0.26, -2.35, -0.1), '#5e4b38'],
    [box(0.26, 1.55, 0.26, 2.35, -0.1), '#5e4b38'],
    [box(0.12, 1.2, 0.1, -2.1, 0.05), '#c2b6a0'],
    [box(0.12, 1.2, 0.1, 2.1, 0.05), '#c2b6a0'],
    [xf(box(4.3, 0.1, 0.07), 0, 0.65, 0, 0, 0, Math.atan2(1, 4.2)), '#c2b6a0'],
  ]
  for (let k = 0; k < 5; k++) gateParts.push([box(4.2, 0.1, 0.07, 0, 0.15 + k * 0.25), '#c9bda6'])
  const gate = P('gate', gateParts, 0.03)

  // Soft hills on the horizon: one mesh that follows the car, so no road ever reaches them.
  const ring: [Mesh, string][] = []
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2 + Math.sin(k * 5.3) * 0.15
    const [rad, w, h] = [330 + (k % 3) * 30, 80 + ((k * 37) % 60), 30 + ((k * 23) % 28)]
    ring.push([blob(1, Math.sin(a) * rad, -h * 0.2, Math.cos(a) * rad, h, 2, w, w * 0.7), ['#7f9c62', '#89a568', '#728f5c'][k % 3]])
  }
  const horizon = P('horizon', ring, 0.06)
  horizon.isVisible = true
  horizon.alwaysSelectAsActiveMesh = true

  return { horizon, oak, lime, ash, poplar, conifer, bush, shrub, cottageA, cottageB, cottageC, church: churchMesh, windmill, sheep, cow, friesian, bale, pole, bench, postbox, phonebox, gate }
}

export type Props = ReturnType<typeof buildProps>
