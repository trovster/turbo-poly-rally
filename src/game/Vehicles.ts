import { Color3, Constants, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from '@babylonjs/core'
import { makeProp } from '../world/Environment'

export type VehicleKind = 'sports' | 'pickup' | 'bike' | 'f1'
/** Non-player vehicles for traffic mode. */
export type TrafficKind = 'hatch' | 'van' | 'bus'

/** Menu labels; keep in step with STATS in Car.ts. */
export const VEHICLES: Record<VehicleKind, { name: string; blurb: string; color: string }> = {
  sports: { name: 'Sports car', blurb: 'Fast and grippy', color: '#ff4f8b' },
  pickup: { name: 'Pick-up truck', blurb: 'Tough and drifty', color: '#2f5be0' },
  bike: { name: 'Motorbike', blurb: 'Quick and nimble', color: '#ff9a1f' },
  f1: { name: 'Racing car', blurb: 'Fastest of all, very grippy', color: '#e8343c' },
}

/**
 * root: positioned/oriented by Car each frame. Origin on the ground, +Z forward, +Y up, +X right.
 * body: child of root; Car sets body.rotation.z (roll) and rotation.x (pitch).
 * wheels: Car spins node.rotation.x and sets node.rotation.y on front wheels for steering.
 */
export interface VehicleModel {
  root: TransformNode
  body: TransformNode
  wheels: { node: TransformNode; radius: number; front: boolean }[]
  /** Brake lights bright while braking, dim otherwise. */
  setBraking(on: boolean): void
  /** Dipped headlights, or brighter high beams while flashing. */
  setHeadlights(on: boolean, flash?: boolean): void
}

const sides = [-1, 1]
const rubber = '#151522'
const black = '#222335'
const graphite = '#394057'
const chrome = '#b4c4da'
const orange = '#ff8615'
const amber = '#ffcf54'
const glass = '#263853'

type Point = [x: number, y: number, z: number]
type Section = [height: number, halfWidth: number, rear: number, front: number, corner: number]

/** Build in local coordinates. makeProp bakes the individual transforms during the merge. */
function parts(scene: Scene) {
  const pieces: [Mesh, string][] = []

  function block(color: string, w: number, h: number, d: number, x: number, y: number, z: number, pitch = 0) {
    const mesh = MeshBuilder.CreateBox('block', { width: w, height: h, depth: d }, scene)
    mesh.position.set(x, y, z)
    mesh.rotation.x = pitch
    pieces.push([mesh, color])
  }

  function beam(color: string, width: number, from: Point, to: Point, depth = width) {
    const a = new Vector3(...from)
    const b = new Vector3(...to)
    const axis = b.subtract(a)
    const mesh = MeshBuilder.CreateBox('beam', { width, height: axis.length(), depth }, scene)
    mesh.position.copyFrom(Vector3.Center(a, b))
    mesh.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), axis.normalize(), new Quaternion())
    pieces.push([mesh, color])
  }

  function cylinder(color: string, diameter: number, height: number, tessellation: number, centre: Point, pitch: number, roll = 0) {
    const mesh = MeshBuilder.CreateCylinder('cylinder', { diameter, height, tessellation }, scene)
    mesh.position.set(...centre)
    mesh.rotation.set(pitch, 0, roll)
    mesh.bakeCurrentTransformIntoVertices()
    pieces.push([mesh, color])
  }

  function disc(color: string, radius: number, x: number, y: number, z: number, yaw: number, tessellation = 12, pitch = 0) {
    const mesh = MeshBuilder.CreateDisc('disc', { radius, tessellation }, scene)
    mesh.rotation.set(pitch, yaw, 0)
    mesh.position.set(x, y, z)
    pieces.push([mesh, color])
  }

  function ribbon(color: string, pathArray: Vector3[][], flip = false, closePath = false) {
    const sideOrientation = flip ? Mesh.BACKSIDE : Mesh.FRONTSIDE
    pieces.push([MeshBuilder.CreateRibbon('panel', { pathArray, sideOrientation, closePath }, scene), color])
  }

  // Surface details need only the outward-facing quad.
  function panel(color: string, w: number, h: number, x: number, y: number, z: number, pitch = 0, yaw = 0) {
    const mesh = MeshBuilder.CreatePlane('trim', { width: w, height: h }, scene)
    mesh.position.set(x, y, z)
    mesh.rotation.set(pitch, yaw, 0)
    pieces.push([mesh, color])
  }

  // Join horizontal octagons. Varying their overhangs gives a raked screen or a stepped shoulder.
  function shell(color: string, ...sections: Section[]) {
    const rings = sections.map(([y, x, rear, front, c]) => [
      new Vector3(-x + c, y, front), new Vector3(x - c, y, front),
      new Vector3(x, y, front - c), new Vector3(x, y, rear + c),
      new Vector3(x - c, y, rear), new Vector3(-x + c, y, rear),
      new Vector3(-x, y, rear + c), new Vector3(-x, y, front - c),
    ])
    ribbon(color, rings, false, true)
    for (const ring of [rings[0], rings[rings.length - 1]]) {
      ribbon(color, [[ring[5], ring[6], ring[7], ring[0]], [ring[4], ring[3], ring[2], ring[1]]], ring === rings[0])
    }
  }

  function merge(name: string, parent: TransformNode, material?: StandardMaterial) {
    const mesh = makeProp(scene, name, pieces)
    pieces.length = 0
    mesh.parent = parent
    mesh.isVisible = true
    if (material) mesh.material = material
    return mesh
  }

  return { block, beam, cylinder, disc, ribbon, panel, shell, merge, get empty() { return !pieces.length } }
}

type Parts = ReturnType<typeof parts>

/** One additive mesh for all the lamps. Vertex alpha fades each fan to a transparent rim. */
function headlightGlare(scene: Scene, parent: TransformNode, lamps: Point[]) {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  function vertex(x: number, y: number, z: number, alpha: number) {
    positions.push(x, y, z)
    colors.push(1, 1, 1, alpha)
  }

  for (const [x, y, z] of lamps) {
    // White-hot centre, warm halo and a narrow horizontal flare.
    for (const [rx, ry, alpha] of [[0.34, 0.16, 1], [0.93, 0.78, 0.55], [1.35, 0.052, 0.8]]) {
      const centre = positions.length / 3
      vertex(x, y, z, alpha)
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5
        vertex(x + rx * Math.cos(angle), y + ry * Math.sin(angle), z, 0)
        indices.push(centre, centre + 1 + i, centre + 1 + (i + 1) % 10)
      }
    }

    // Keep a soft pool bright 6–10 m ahead, beyond the cab's shadow in the chase view.
    for (const [distance, width, alpha] of [[0, 0.18, 0.56], [1, 0.65, 0.42], [3, 1.5, 0.38], [6, 2.3, 0.34], [10, 3.1, 0.26], [14, 3.5, 0]]) {
      const row = positions.length / 3
      const height = y + (0.14 - y) * Math.min(1, distance / 6)
      vertex(x - width, height, z + distance, 0)
      vertex(x, height, z + distance, alpha)
      vertex(x + width, height, z + distance, 0)
      if (distance === 0) continue
      const centre = row + 1
      for (const s of sides) {
        const edge = centre + s
        indices.push(centre - 3, edge - 3, edge, centre - 3, edge, centre)
      }
    }
  }
  const data = new VertexData()
  data.positions = positions
  data.colors = colors
  data.indices = indices
  const mesh = new Mesh('headlightGlare', scene)
  data.applyToMesh(mesh)
  mesh.hasVertexAlpha = true
  mesh.isPickable = false
  mesh.parent = parent
  const mat = new StandardMaterial('highBeams', scene)
  mat.disableLighting = true
  mat.emissiveColor = new Color3(1, 0.91, 0.58)
  mat.alphaMode = Constants.ALPHA_ADD
  mat.backFaceCulling = false
  mesh.material = mat
  return mesh
}

function vehicleLights(scene: Scene, parent: TransformNode) {
  const front = parts(scene)
  const rear = parts(scene)
  const flares = parts(scene)
  const brakes = new StandardMaterial('brakes', scene)
  brakes.disableLighting = true
  const dim = new Color3(0.35, 0.015, 0.03)
  const bright = new Color3(1, 0.12, 0.18)
  brakes.emissiveColor = dim
  let braking = false
  let halo: Mesh
  const lamps: Point[] = []
  let glare: Mesh | undefined
  let lightState = -1
  let lampMaterial: StandardMaterial | undefined

  function head(x: number, y: number, z: number) {
    lamps.push([x, y, z])
  }

  // Coordinates describe the rear face of the lens, including on the tilted bike tail.
  function tail(w: number, h: number, x: number, y: number, z: number, depth = 0, pitch = 0) {
    if (depth) {
      rear.block('#ffffff', w, h, depth, x, y - Math.sin(pitch) * depth / 2, z + Math.cos(pitch) * depth / 2, pitch)
    } else {
      rear.panel('#ffffff', w, h, x, y, z, pitch)
    }
    flares.panel('#e55060', w + 0.065, h + 0.055, x, y, z + 0.002, pitch)
  }

  function merge() {
    if (!front.empty) {
      const glow = new StandardMaterial('lamps', scene)
      glow.disableLighting = true
      glow.emissiveColor = Color3.White()
      lampMaterial = glow
      front.merge('lights', parent, glow)
    }
    rear.merge('tailLights', parent, brakes)
    halo = flares.merge('brakeGlow', parent, brakes)
    halo.isVisible = false
  }

  function setBraking(on: boolean) {
    if (braking === on) return
    braking = on
    brakes.emissiveColor = on ? bright : dim
    halo.isVisible = on
  }

  function setHeadlights(on: boolean, flash = false) {
    const state = flash ? 2 : on ? 1 : 0
    if (lightState === state) return
    lightState = state
    if (lampMaterial) lampMaterial.emissiveColor.setAll(state ? 1 : 0.22)
    if (!state && !glare) return
    // Car and Traffic measure the whole hierarchy at spawn, including invisible meshes.
    glare ??= headlightGlare(scene, parent, lamps)
    glare.isVisible = state > 0
    glare.material!.alpha = flash ? 1 : 0.35
  }

  return { front, head, tail, merge, setBraking, setHeadlights }
}

type Lights = ReturnType<typeof vehicleLights>

function wheel(scene: Scene, parent: TransformNode, kind: VehicleKind, x: number, z: number, radius: number, width: number) {
  const node = new TransformNode('wheelPivot', scene)
  node.parent = parent
  node.position.set(x, radius, z)
  const group = parts(scene)
  // Bake the axle along X so the pivot remains free to spin and steer.
  group.cylinder(rubber, 2 * radius, width, 12, [0, 0, 0], 0, Math.PI / 2)

  const rim = radius * (kind === 'pickup' ? 0.64 : 0.73)
  for (const s of x === 0 ? sides : [Math.sign(x)]) {
    const face = s * width / 2
    const yaw = -s * Math.PI / 2
    if (kind === 'f1') {
      // Slicks with a sidewall ring, flat wheel cover and centre lock.
      group.disc(amber, rim, face + s * 0.002, 0, 0, yaw)
      group.disc(black, rim * 0.93, face + s * 0.004, 0, 0, yaw)
      group.disc(chrome, 0.062, face + s * 0.007, 0, 0, yaw, 6)
      group.panel(graphite, 0.057, 0.14, face + s * 0.006, 0.135, 0, 0, yaw)
      continue
    }
    group.disc(kind === 'sports' ? VEHICLES.sports.color : orange, rim, face + s * 0.002, 0, 0, yaw)
    group.disc('#10111c', rim * 0.92, face + s * 0.004, 0, 0, yaw)
    // Six raised, tapered spokes with a ridge to catch the light as they spin.
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3
      const spoke = (r: number, w: number, h: number) =>
        new Vector3(face + s * h, r * Math.cos(a) - w * Math.sin(a), r * Math.sin(a) + w * Math.cos(a))
      group.ribbon(graphite, [-1, 0, 1].map((k) => [
        spoke(0.02, k * 0.04, k ? 0.006 : 0.023), spoke(rim * 0.93, k * 0.023, k ? 0.006 : 0.014),
      ]), s < 0)
    }
    group.disc('#677289', rim * 0.31, face + s * 0.025, 0, 0, yaw, 8)
  }
  group.merge('wheel', node)
  return { node, radius, front: z > 0 }
}

/** The outer lip rolls back into the wheel well. Leave the lower half of the tyre exposed. */
function arches(body: Parts, color: string, axle: number, radius: number, shoulder: number) {
  for (const s of sides) {
    for (const z of [-axle, axle]) {
      const arc = (x: number, r: number, top?: number) => Array.from({ length: 7 }, (_, i) => {
        const a = (i - 3) * Math.PI / 6
        return new Vector3(s * x, top ?? radius + r * Math.cos(a), z + r * Math.sin(a))
      })
      const outer = radius + 0.12
      body.ribbon(color, [arc(0.91, outer, shoulder), arc(0.96, outer)], s < 0)
      body.ribbon(color, [arc(0.96, outer), arc(1.065, radius + 0.085), arc(1.075, radius + 0.03)], s < 0)
      body.ribbon(rubber, [arc(1.075, radius + 0.03), arc(0.61, radius + 0.03)], s < 0)
    }
  }
}

function pickup(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = VEHICLES.pickup.color) {
  const axle = 1.35
  const radius = 0.44
  for (const s of sides) {
    for (const z of [-axle, axle]) model.wheels.push(wheel(scene, model.root, 'pickup', s * 0.85, z, radius, 0.41))
  }
  body.block(black, 1.29, 0.4, 3.95, 0, 0.53, 0)
  body.shell(paint, [0.32, 0.86, -0.87, 0.87, 0.08], [0.87, 0.956, -0.88, 0.88, 0.05], [1.04, 0.85, -0.8, 0.85, 0.08])
  body.shell(paint, [0.89, 0.95, 0.68, 2.03, 0.1], [1.04, 0.85, 0.66, 1.96, 0.1])
  arches(body, black, axle, radius, 1.01)

  // A small cab with wraparound amber glass, thick corner posts and a bevelled roof.
  body.shell('#66321d', [1.025, 0.828, -0.72, 0.85, 0.115], [1.535, 0.701, -0.58, 0.48, 0.085])
  body.shell(paint, [1.51, 0.74, -0.63, 0.53, 0.1], [1.595, 0.67, -0.57, 0.47, 0.09])
  body.block(black, 1.16, 0.14, 0.15, 0, 1.664, -0.36)
  for (let i = -2; i <= 2; i++) lights.front.panel('#ffedb1', 0.15, 0.09, i * 0.222, 1.67, -0.281, 0, Math.PI)
  lights.tail(0.62, 0.053, 0, 1.663, -0.439)

  // Recessed, ribbed load bed with a painted tailgate and black rail caps.
  body.block(black, 1.6, 0.09, 1.28, 0, 0.765, -1.36)
  for (let i = -2; i <= 2; i++) body.panel(graphite, 0.065, 1.15, i * 0.25, 0.814, -1.38, Math.PI / 2)
  body.block(paint, 1.84, 0.59, 0.17, 0, 0.747, -1.978)
  body.block(black, 1.81, 0.05, 0.17, 0, 1.06, -1.978)
  body.block(black, 0.38, 0.078, 0.035, 0, 0.915, -2.071)
  body.shell(black, [0.275, 0.89, -2.16, -1.88, 0.085], [0.5, 0.98, -2.14, -1.865, 0.09])
  body.panel(orange, 0.47, 0.145, 0, 0.404, -2.153, 0.089)

  // Upright grille, skid lip, twin polished ram pipes and racing stripes.
  body.shell(black, [0.295, 0.94, 1.85, 2.145, 0.08], [0.86, 0.97, 1.85, 2.11, 0.1], [1.02, 0.855, 1.86, 2.0, 0.055])
  body.block(orange, 1.88, 0.076, 0.34, 0, 0.285, 2.032)
  for (const y of [0.58, 0.68, 0.78]) body.block(graphite, 0.99, 0.048, 0.052, 0, y, 2.122)
  body.block(graphite, 0.62, 0.11, 0.72, 0, 1.085, 1.32)
  for (const s of sides) {
    body.beam(paint, 0.124, [s * 0.78, 1.025, 0.796], [s * 0.666, 1.535, 0.43])
    body.beam(paint, 0.145, [s * 0.78, 1.025, -0.67], [s * 0.66, 1.535, -0.54])
    body.block(paint, 0.204, 0.325, 1.26, s * 0.827, 0.884, -1.357)
    body.block(black, 0.19, 0.05, 1.24, s * 0.827, 1.06, -1.356)
    body.block(black, 0.21, 0.13, 1.59, s * 0.902, 0.327, 0)
    body.panel(orange, 1.05, 0.062, s * 1.011, 0.33, 0, 0, -s * Math.PI / 2)
    body.panel(orange, 0.157, 0.93, s * 0.462, 1.044, 1.395, Math.PI / 2)
    // Twin angular nines sit flush on the sloped door, readable on both sides.
    for (const centre of [-0.14, 0.14]) {
      const p = (u: number, y: number) => new Vector3(s * (0.865 + (y - 0.32) * 0.096 / 0.55), y, s * (centre + u))
      body.ribbon(orange, [
        [p(-0.105, 0.8), p(0.115, 0.8), p(0.115, 0.602), p(-0.105, 0.602)],
        [p(-0.032, 0.734), p(0.04, 0.734), p(0.04, 0.667), p(-0.032, 0.667)],
      ], false, true)
      body.ribbon(orange, [[p(0.035, 0.602), p(0.115, 0.602)], [p(-0.064, 0.463), p(0.02, 0.463)]])
    }
    body.cylinder(chrome, 0.235, 0.685, 8, [s * 0.129, 1.19, 1.369], Math.PI / 2)
    body.disc(rubber, 0.088, s * 0.129, 1.19, 1.714, Math.PI, 8)
    lights.front.block(amber, 0.267, 0.134, 0.06, s * 0.7, 0.694, 2.118)
    lights.head(s * 0.7, 0.694, 2.16)
    lights.tail(0.167, 0.337, s * 0.778, 0.791, -2.096, 0.062)
  }
}

function sports(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = VEHICLES.sports.color) {
  const axle = 1.34
  const radius = 0.365
  for (const s of sides) {
    for (const z of [-axle, axle]) model.wheels.push(wheel(scene, model.root, 'sports', s * 0.849, z, radius, 0.403))
  }

  // Transverse sections, tail to nose. Lift the floor over the tyres and pinch in at the doors.
  const sections = [
    // z, half-width, sill, shoulder, crown
    [-2.08, 0.89, 0.29, 0.75, 0.84],
    [-1.81, 0.98, 0.31, 0.825, 0.91],
    [-1.63, 0.99, 0.685, 0.84, 0.92],
    [-1.34, 0.99, 0.766, 0.84, 0.915],
    [-1.05, 0.98, 0.685, 0.815, 0.89],
    [-0.88, 0.97, 0.28, 0.78, 0.85],
    [-0.43, 0.873, 0.21, 0.69, 0.78],
    [0.86, 0.94, 0.21, 0.71, 0.785],
    [1.05, 0.98, 0.685, 0.766, 0.825],
    [1.34, 0.99, 0.766, 0.787, 0.83],
    [1.63, 0.971, 0.685, 0.708, 0.76],
    [1.83, 0.94, 0.26, 0.57, 0.666],
    [2.09, 0.825, 0.23, 0.42, 0.525],
  ]
  const hull = sections.map(([z, x, base, shoulder, top]) => [
    new Vector3(x - 0.045, base, z), new Vector3(x, shoulder, z), new Vector3(x - 0.18, top, z),
    new Vector3(-x + 0.18, top, z), new Vector3(-x, shoulder, z), new Vector3(-x + 0.045, base, z),
  ])
  body.ribbon(paint, hull, false, true)
  for (const end of [hull[0], hull[hull.length - 1]]) {
    body.ribbon(paint, [[end[0], end[1], end[2]], [end[5], end[4], end[3]]], end === hull[0])
  }
  body.block(black, 1.31, 0.49, 3.43, 0, 0.465, -0.05)
  body.shell(black, [0.17, 0.92, 1.78, 2.18, 0.11], [0.255, 0.944, 1.772, 2.135, 0.13])
  body.block(rubber, 1.17, 0.112, 0.05, 0, 0.321, 2.079)

  // Dark canopy with long glass slopes, contrasting roof and painted A-pillars.
  body.shell('#26223f', [0.743, 0.786, -1.639, 1.249, 0.21], [1.229, 0.596, -0.723, 0.215, 0.107])
  body.shell(paint, [1.211, 0.62, -0.769, 0.268, 0.105], [1.269, 0.537, -0.685, 0.169, 0.083])
  body.panel(black, 0.315, 0.84, 0, 1.273, -0.255, Math.PI / 2)
  for (const section of [sections.slice(0, 4), sections.slice(8)]) {
    body.ribbon(black, [-0.166, 0.166].map((x) => section.map(([z, , , , y]) => new Vector3(x, y + 0.004, z))))
  }

  // Recessed tail panel, diffuser and high-mounted aerofoil.
  body.block(rubber, 1.739, 0.213, 0.078, 0, 0.643, -2.06)
  lights.tail(1.642, 0.085, 0, 0.642, -2.113, 0.028)
  body.block(black, 0.332, 0.552, 0.025, 0, 0.562, -2.073)
  body.shell(black, [0.175, 0.838, -2.114, -1.783, 0.08], [0.395, 0.941, -2.13, -1.825, 0.092])
  for (let i = -2; i <= 2; i++) body.block(rubber, 0.039, 0.181, 0.26, i * 0.17, 0.236, -2.04, -0.17)
  body.block(black, 1.962, 0.074, 0.31, 0, 1.167, -1.863, 0.125)
  body.block(paint, 1.957, 0.036, 0.06, 0, 1.198, -2.013, 0.125)
  for (const s of sides) {
    body.beam(paint, 0.077, [s * 0.728, 0.769, 1.076], [s * 0.559, 1.229, 0.181])
    body.beam(paint, 0.114, [s * 0.763, 0.8, -1.311], [s * 0.566, 1.217, -0.625])
    body.block(black, 0.096, 0.327, 0.162, s * 0.555, 1.026, -1.855, -0.346)
    body.block(paint, 0.063, 0.204, 0.406, s * 0.976, 1.155, -1.869, 0.125)
    body.block(black, 0.182, 0.098, 1.774, s * 0.894, 0.218, 0)
    body.ribbon(rubber, [
      [new Vector3(s * 0.973, 0.328, -0.841), new Vector3(s * 0.992, 0.733, -0.836)],
      [new Vector3(s * 0.92, 0.28, -0.219), new Vector3(s * 0.911, 0.61, -0.485)],
    ], s < 0)
    body.beam(paint, 0.067, [s * 0.935, 0.271, -0.211], [s * 0.93, 0.65, -0.502])
    body.disc(chrome, 0.104, s * 0.65, 0.295, -2.136, 0, 10)
    body.disc(rubber, 0.077, s * 0.65, 0.295, -2.14, 0, 10)
    lights.front.block('#ffecad', 0.495, 0.056, 0.106, s * 0.535, 0.551, 2.031, 0.49)
    lights.head(s * 0.535, 0.53, 2.105)
    lights.tail(0.36, 0.033, s * 0.575, 0.685, -2.118)
  }
}

function f1(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = VEHICLES.f1.color) {
  const white = '#fff8ec'
  const radius = 0.36
  for (const s of sides) {
    for (const [z, width] of [[-1.81, 0.44], [1.64, 0.33]]) {
      model.wheels.push(wheel(scene, model.root, 'f1', s * (0.99 - width / 2), z, radius, width))
      // Two triangular-section suspension arms converge at the hub.
      const arm = (x: number, y: number, dz: number) => [
        new Vector3(s * x, y, z + dz - 0.034), new Vector3(s * x, y + 0.038, z + dz),
        new Vector3(s * x, y, z + dz + 0.034),
      ]
      for (const dz of [-0.31, 0.31]) {
        body.ribbon(black, [arm(0.12, 0.32, dz), arm(0.75, 0.34, 0)], s < 0, true)
      }
    }
  }

  // Narrow gearbox, high cockpit shoulders and a single taper to the tip of the nose.
  const sections = [
    // z, half-width, base, shoulder, crown width, crown height
    [-2.45, 0.13, 0.2, 0.4, 0.09, 0.44],
    [-1.55, 0.23, 0.13, 0.45, 0.12, 0.55],
    [-0.46, 0.34, 0.12, 0.57, 0.23, 0.68],
    [0.57, 0.32, 0.12, 0.55, 0.23, 0.62],
    [1.24, 0.22, 0.22, 0.48, 0.15, 0.54],
    [2.34, 0.112, 0.16, 0.27, 0.084, 0.31],
    [2.64, 0.078, 0.13, 0.18, 0.055, 0.21],
  ]
  const hull = sections.map(([z, x, base, shoulder, w, top]) => [
    new Vector3(x * 0.78, base, z), new Vector3(x, shoulder, z), new Vector3(w, top, z),
    new Vector3(-w, top, z), new Vector3(-x, shoulder, z), new Vector3(-x * 0.78, base, z),
  ])
  body.ribbon(paint, hull, false, true)
  for (const end of [hull[0], hull[hull.length - 1]]) {
    body.ribbon(paint, [[end[0], end[1], end[2]], [end[5], end[4], end[3]]], end === hull[0])
  }
  body.ribbon(white, sides.map(s => sections.slice(3).map(([z, , , , w, y]) => new Vector3(s * w * 0.39, y + 0.004, z))))

  // Undercut sidepods sweep in towards the rear axle, leaving the black floor exposed.
  body.block(black, 1.72, 0.065, 2.22, 0, 0.122, -0.28)
  for (const s of sides) {
    const pod = (z: number, x: number, y: number) => [
      new Vector3(s * (x - 0.135), 0.15, z), new Vector3(s * x, y - 0.08, z),
      new Vector3(s * (x - 0.085), y, z), new Vector3(s * 0.21, y, z),
    ]
    const stripe = pod(-0.52, 0.78, 0.46)
    const shoulder = pod(-0.26, 0.81, 0.501)
    const inlet = pod(0.56, 0.78, 0.54)
    stripe[0].z -= 0.2
    shoulder[0].z -= 0.2
    body.ribbon(paint, [pod(-1.38, 0.37, 0.234), stripe], s < 0)
    body.ribbon(white, [stripe, shoulder], s < 0)
    body.ribbon(paint, [shoulder, pod(0.31, 0.85, 0.57), inlet], s < 0)
    body.ribbon(paint, [[inlet[0], inlet[1], inlet[2]], [new Vector3(s * 0.22, 0.15, 0.56),
      new Vector3(s * 0.22, 0.46, 0.56), inlet[3]]], s < 0)
    body.panel(rubber, 0.35, 0.139, s * 0.519, 0.421, 0.564, 0, Math.PI)
  }

  // Cockpit surround, helmet and wraparound visor inside the three-point halo.
  body.shell(rubber, [0.594, 0.276, -0.4, 0.59, 0.13], [0.684, 0.251, -0.38, 0.51, 0.126])
  body.shell(amber, [0.665, 0.139, -0.234, 0.113, 0.073], [0.835, 0.158, -0.25, 0.11, 0.092],
    [0.913, 0.099, -0.19, 0.055, 0.055])
  body.ribbon(glass, [0.733, 0.825].map(y => [
    new Vector3(-0.163, y, -0.09), new Vector3(-0.163, y, 0.032), new Vector3(-0.075, y, 0.121),
    new Vector3(0.075, y, 0.121), new Vector3(0.163, y, 0.032), new Vector3(0.163, y, -0.09),
  ]))
  body.panel('#88bdea', 0.139, 0.02, 0, 0.803, 0.125, 0, Math.PI)
  const halo = (x: number, y: number, z: number, dx: number, dz: number) => [
    new Vector3(x - dx, y, z - dz), new Vector3(x, y + 0.046, z),
    new Vector3(x + dx, y - 0.013, z + dz),
  ]
  body.ribbon(black, [
    halo(-0.23, 0.655, -0.32, -0.028, 0), halo(-0.263, 0.864, 0.078, -0.028, 0),
    halo(-0.194, 0.875, 0.32, -0.018, 0.022), halo(0, 0.865, 0.414, 0, 0.03),
    halo(0.194, 0.875, 0.32, 0.018, 0.022), halo(0.263, 0.864, 0.078, 0.028, 0),
    halo(0.23, 0.655, -0.32, 0.028, 0),
  ], false, true)
  body.beam(black, 0.045, [0, 0.65, 0.54], [0, 0.89, 0.41])

  // High airbox with a narrow dorsal fin running down to the gearbox.
  body.shell(paint, [0.51, 0.206, -1.74, -0.273, 0.066], [0.931, 0.143, -0.86, -0.303, 0.048],
    [1.045, 0.092, -0.616, -0.344, 0.036])
  body.panel(rubber, 0.167, 0.127, 0, 0.922, -0.294, 0, Math.PI)
  body.ribbon(white, sides.map(s => [new Vector3(s * 0.019, 0.762, -1.66), new Vector3(s * 0.019, 1.035, -0.61)]))
  body.ribbon(paint, sides.map(s => [new Vector3(s * 0.019, 0.52, -1.63), new Vector3(s * 0.019, 0.762, -1.66)]))
  for (const s of sides) {
    const x = s * 0.019
    body.ribbon(paint, [
      [new Vector3(x, 0.52, -1.63), new Vector3(x, 0.762, -1.66)],
      [new Vector3(x, 0.64, -0.63), new Vector3(x, 1.035, -0.61)],
    ], s < 0)
  }

  // Two-element wings, upturned flaps and clipped endplates.
  function wing(span: number, rear: number, front: number, low: number, high: number) {
    const edge = (x: number, y: number, z: number) => new Vector3(x * span, y, z)
    const middle = (rear + front) / 2
    body.ribbon(black, sides.map(s => [edge(s, low + 0.085, middle - 0.08), edge(s, low + 0.04, front),
      edge(s, low, front), edge(s, low + 0.032, middle - 0.08)]), false, true)
    body.ribbon(paint, sides.map(s => [edge(s, high, rear), edge(s, low + 0.107, middle + 0.05),
      edge(s, low + 0.069, middle + 0.05), edge(s, high - 0.055, rear)]), false, true)
    body.ribbon(white, sides.map(s => [edge(s, high - 0.034, rear - 0.003), edge(s, high, rear - 0.003)]))
    for (const s of sides) {
      const plate = [[edge(s, low + 0.02, rear - 0.013), edge(s, high + 0.028, rear - 0.013)],
        [edge(s, low - 0.008, front), edge(s, high - 0.065, front - 0.038)]]
      body.ribbon(paint, plate)
      body.ribbon(paint, plate, true)
    }
  }
  wing(0.995, 2.16, 2.7, 0.084, 0.288)
  wing(0.616, -2.67, -2.23, 0.697, 0.94)
  for (const s of sides) {
    // Flash-only lamps along the leading edge of the front wing.
    lights.head(s * 0.68, 0.16, 2.71)
    body.beam(black, 0.051, [s * 0.105, 0.34, -2.23], [s * 0.105, 0.747, -2.403], 0.094)
  }
  body.block(black, 1.04, 0.075, 1.24, 0, 0.168, -1.98, 0.096)
  for (const x of [-0.5, -0.26, 0.26, 0.5]) {
    const vane = [[new Vector3(x, 0.118, -2.6), new Vector3(x, 0.25, -2.6)],
      [new Vector3(x, 0.122, -2.02), new Vector3(x, 0.18, -2.02)]]
    body.ribbon(black, vane)
    body.ribbon(black, vane, true)
  }
  body.block(black, 0.198, 0.229, 0.229, 0, 0.352, -2.534)
  lights.tail(0.126, 0.163, 0, 0.352, -2.655)
}

function bike(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = VEHICLES.bike.color) {
  const white = '#fff2cf'
  const jacket = '#345ada'
  const axle = 0.732
  const radius = 0.315
  model.wheels.push(wheel(scene, model.body, 'bike', 0, -axle, radius, 0.249))
  model.wheels.push(wheel(scene, model.body, 'bike', 0, axle, radius, 0.185))

  // Frame, belly pan, fuel tank and upswept seat cowl.
  body.shell(black, [0.223, 0.136, -0.33, 0.29, 0.055], [0.635, 0.204, -0.4, 0.401, 0.079])
  body.shell(paint, [0.188, 0.147, -0.24, 0.249, 0.05], [0.35, 0.219, -0.29, 0.347, 0.069],
    [0.613, 0.228, 0.011, 0.429, 0.076], [0.816, 0.195, 0.176, 0.483, 0.064])
  body.shell(paint, [0.608, 0.172, -0.195, 0.418, 0.097], [0.86, 0.217, -0.099, 0.374, 0.102],
    [0.947, 0.135, 0.005, 0.31, 0.063])
  body.shell(paint, [0.602, 0.125, -0.46, -0.077, 0.067], [0.747, 0.201, -0.896, -0.064, 0.085],
    [0.864, 0.158, -0.967, -0.483, 0.064])
  body.shell(black, [0.737, 0.189, -0.668, -0.021, 0.081], [0.825, 0.155, -0.611, -0.038, 0.066])
  lights.tail(0.259, 0.066, 0, 0.804, -0.962, 0.053, -0.47)

  // Front fairing, smoked screen and curved mudguard.
  body.shell(paint, [0.703, 0.13, 0.39, 0.654, 0.047], [0.933, 0.25, 0.332, 0.795, 0.107],
    [1.028, 0.214, 0.322, 0.673, 0.079])
  body.shell('#303654', [1.012, 0.18, 0.344, 0.66, 0.068], [1.208, 0.13, 0.312, 0.432, 0.043])
  lights.front.block('#fff3ac', 0.261, 0.082, 0.044, 0, 0.898, 0.78, 0.53)
  lights.head(0, 0.89, 0.83)
  const guard = (x: number, r: number) => Array.from({ length: 6 }, (_, i) => {
    const a = (i - 3) * 0.34
    return new Vector3(x, radius + r * Math.cos(a), axle + r * Math.sin(a))
  })
  body.ribbon(paint, [guard(-0.13, 0.339), guard(-0.082, 0.378), guard(0.082, 0.378), guard(0.13, 0.339)])
  body.block(graphite, 0.753, 0.045, 0.047, 0, 1.017, 0.372)
  body.block(chrome, 0.609, 0.046, 0.064, 0, 0.35, -0.222)

  for (const s of sides) {
    body.beam(graphite, 0.068, [s * 0.164, radius, -axle], [s * 0.162, 0.455, -0.115], 0.101)
    body.beam(chrome, 0.054, [s * 0.139, radius, axle], [s * 0.139, 1.006, 0.43])
    body.beam(black, 0.078, [s * 0.139, 0.302, axle], [s * 0.139, 0.515, 0.647])
    body.beam(graphite, 0.074, [s * 0.187, 0.285, -0.07], [s * 0.205, 0.476, -0.535])
    body.cylinder(chrome, 0.155, 0.45, 8, [s * 0.217, 0.519, -0.655], -1.265)
    body.disc(rubber, 0.059, s * 0.217, 0.588, -0.874, 0, 8, 0.306)
  }

  // The little racer leans forward, gripping the tank with bent knees.
  body.shell(black, [0.803, 0.159, -0.45, -0.131, 0.062], [0.965, 0.188, -0.414, -0.029, 0.078])
  body.shell(jacket, [0.92, 0.18, -0.426, -0.038, 0.08], [1.205, 0.246, -0.234, 0.153, 0.092],
    [1.305, 0.186, -0.142, 0.184, 0.072])
  body.block(black, 0.242, 0.118, 0.209, 0, 1.31, 0.065)
  for (const s of sides) {
    body.beam('#292944', 0.155, [s * 0.126, 0.889, -0.279], [s * 0.244, 0.648, 0.067], 0.184)
    body.beam(black, 0.127, [s * 0.244, 0.675, 0.062], [s * 0.249, 0.423, -0.217], 0.126)
    body.block(rubber, 0.138, 0.137, 0.255, s * 0.245, 0.431, -0.147, 0.109)
    body.block(VEHICLES.bike.color, 0.142, 0.037, 0.234, s * 0.245, 0.387, -0.141, 0.109)
    body.beam(jacket, 0.141, [s * 0.178, 1.221, -0.063], [s * 0.322, 1.043, 0.083], 0.149)
    body.beam(white, 0.13, [s * 0.321, 1.052, 0.063], [s * 0.32, 1.023, 0.177])
    body.beam(jacket, 0.116, [s * 0.318, 1.025, 0.155], [s * 0.316, 1.021, 0.338])
    body.block(rubber, 0.136, 0.125, 0.131, s * 0.32, 1.025, 0.367)
    body.beam(white, 0.046, [s * 0.149, 1.204, -0.235], [0, 1.088, -0.315])
  }

  // Oversized, chamfered helmet with a wraparound visor and a stripe over the crown.
  body.shell(VEHICLES.bike.color, [1.326, 0.171, -0.075, 0.35, 0.084], [1.417, 0.249, -0.138, 0.417, 0.122],
    [1.645, 0.244, -0.135, 0.399, 0.123], [1.748, 0.155, -0.056, 0.318, 0.088])
  body.shell('#181a34', [1.42, 0.246, 0.035, 0.426, 0.108], [1.477, 0.265, 0.008, 0.451, 0.124],
    [1.607, 0.254, 0.018, 0.43, 0.119])
  body.panel('#6d90c4', 0.227, 0.028, 0, 1.567, 0.442, -0.16, Math.PI)
  body.ribbon(white, [-0.05, 0.05].map((x) => [
    new Vector3(x, 1.415, -0.142), new Vector3(x, 1.646, -0.139), new Vector3(x, 1.752, -0.058),
    new Vector3(x, 1.752, 0.319), new Vector3(x, 1.646, 0.406), new Vector3(x, 1.602, 0.41),
  ]))
  for (const s of sides) body.disc(graphite, 0.054, s * 0.267, 1.516, 0.122, -s * Math.PI / 2, 8)
}

/** One tyre and hub geometry shared by the four independently moving pivots. */
function trafficWheels(scene: Scene, model: VehicleModel, body: Parts, halfWidth: number, axle: number, radius: number, width: number) {
  const group = parts(scene)
  group.cylinder(rubber, radius * 2, width, 10, [0, 0, 0], 0, Math.PI / 2)
  const face = width / 2
  group.disc(chrome, radius * 0.61, face + 0.003, 0, 0, -Math.PI / 2, 8)
  for (const s of sides) {
    group.panel(graphite, radius * 0.22, radius * 0.15, face + 0.006, 0, s * radius * 0.37, 0, -Math.PI / 2)
  }

  // A five-segment lip follows the upper half of the ten-sided tyre.
  const angles = Array.from({ length: 6 }, (_, i) => i * Math.PI / 5)
  let source: Mesh | undefined
  for (const s of sides) {
    for (const z of [-axle, axle]) {
      const arc = (r: number) => angles.map(a =>
        new Vector3(s * (halfWidth + 0.006), radius + r * Math.sin(a), z - r * Math.cos(a)))
      body.ribbon(black, [arc(radius + 0.05), arc(radius - 0.015)], s < 0)
      const node = new TransformNode('wheelPivot', scene)
      node.parent = model.root
      node.position.set(s * (halfWidth + 0.018 - face), radius, z)
      const mesh = source ? source.clone('wheel', node) : group.merge('wheel', node)
      mesh.rotation.y = s < 0 ? Math.PI : 0
      source ??= mesh
      model.wheels.push({ node, radius, front: z > 0 })
    }
  }
}

function hatch(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = '#45bca7') {
  trafficWheels(scene, model, body, 0.875, 1.23, 0.31, 0.22)
  body.shell(paint, [0.21, 0.8, -1.86, 1.85, 0.16], [0.38, 0.875, -1.95, 1.95, 0.15],
    [0.76, 0.875, -1.95, 1.95, 0.19], [0.93, 0.83, -1.87, 1.38, 0.17])

  // Short bonnet, upright hatch glass and a contrasting floating roof.
  body.shell(glass, [0.92, 0.815, -1.79, 1.27, 0.18], [1.455, 0.69, -1.48, 0.59, 0.14])
  body.shell('#fff4d9', [1.44, 0.72, -1.59, 0.63, 0.14], [1.53, 0.63, -1.42, 0.51, 0.12])
  for (const s of sides) {
    body.beam(paint, 0.122, [s * 0.765, 0.91, -1.71], [s * 0.636, 1.46, -1.41])
    body.beam(paint, 0.085, [s * 0.747, 0.91, 1.18], [s * 0.636, 1.455, 0.52])
    body.beam(black, 0.065, [s * 0.818, 0.92, -0.26], [s * 0.693, 1.45, -0.26], 0.105)
    body.panel(black, 0.16, 0.04, s * 0.858, 0.846, -0.08, 0, -s * Math.PI / 2)
    body.disc(black, 0.166, s * 0.522, 0.6, 1.954, Math.PI, 10)
    lights.front.disc('#fff5c4', 0.132, s * 0.522, 0.6, 1.959, Math.PI, 10)
    lights.head(s * 0.522, 0.6, 1.97)
    lights.tail(0.207, 0.258, s * 0.55, 0.61, -1.96)
  }
  body.panel(black, 0.76, 0.135, 0, 0.45, 1.957, 0, Math.PI)
  body.panel(black, 1.28, 0.068, 0, 0.409, -1.955)
  body.panel(amber, 0.45, 0.13, 0, 0.57, -1.956)
}

function van(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, stripe = '#2495ca') {
  trafficWheels(scene, model, body, 1, 1.65, 0.39, 0.25)
  const white = '#f8f7ef'
  body.shell(white, [0.25, 0.94, -2.53, 2.54, 0.12], [0.44, 1, -2.6, 2.6, 0.12],
    [0.97, 1, -2.6, 2.6, 0.12], [1.2, 0.99, -2.59, 2.33, 0.12],
    [2.35, 0.99, -2.59, 1.64, 0.12], [2.5, 0.89, -2.49, 1.5, 0.1])
  body.panel(glass, 1.7, 1.15, 0, 1.775, 1.994, Math.atan(0.6), Math.PI)
  body.panel(black, 1.74, 0.15, 0, 0.53, 2.607, 0, Math.PI)
  body.panel(graphite, 0.85, 0.27, 0, 0.792, 2.607, 0, Math.PI)
  for (const s of sides) {
    const x = s * 0.996
    body.ribbon(glass, [
      [new Vector3(x, 1.29, 0.53), new Vector3(x, 1.29, 2.08)],
      [new Vector3(x, 2.24, 0.53), new Vector3(x, 2.24, 1.51)],
    ], s > 0)
    body.panel(stripe, 2.86, 0.23, x, 1.46, -1.02, 0, -s * Math.PI / 2)
    body.panel(black, 0.19, 0.05, x, 1.225, 0.68, 0, -s * Math.PI / 2)
    body.panel(black, 2.25, 0.1, s * 1.005, 0.47, 0, 0, -s * Math.PI / 2)
    lights.front.panel('#ffedb1', 0.31, 0.164, s * 0.681, 0.812, 2.61, 0, Math.PI)
    lights.head(s * 0.681, 0.812, 2.62)
    lights.tail(0.145, 0.462, s * 0.775, 0.731, -2.615)
  }

  // Matching livery across the twin rear doors, split by the centre seam.
  body.panel(stripe, 1.74, 0.23, 0, 1.46, -2.597)
  body.panel(graphite, 0.022, 1.83, 0, 1.4, -2.606)
  body.panel(black, 0.23, 0.075, -0.18, 1.079, -2.607)
  body.panel(amber, 0.46, 0.135, 0.35, 0.765, -2.607)
  body.block(black, 1.86, 0.146, 0.15, 0, 0.385, -2.55)
  lights.tail(0.42, 0.065, 0, 2.26, -2.6)
}

/** Amber block lettering, readable from the front (+Z) and a route number at the rear. */
function destination(front: Parts, facing: number) {
  const yaw = facing > 0 ? Math.PI : 0
  const start = facing > 0 ? -0.814 : -0.22
  function bar(x: number, y: number, w: number, h: number) {
    front.panel(amber, w * 0.052, h * 0.052, -facing * (start + x * 0.052), 2.52 + y * 0.052, facing * 5.018, 0, yaw)
  }
  // 15
  bar(0, 0, 1, 6)
  for (const y of [-2.5, 0, 2.5]) bar(5, y, 4, 1)
  bar(3.5, 1.25, 1, 2.5)
  bar(6.5, -1.25, 1, 2.5)
  if (facing < 0) return
  // CITY
  bar(12, 0, 1, 6)
  for (const y of [-2.5, 2.5]) bar(13.5, y, 4, 1)
  bar(18, 0, 1, 6)
  bar(22.5, 0, 1, 6)
  bar(22.5, 2.5, 5, 1)
  for (const x of [27, 31]) bar(x, 1.5, 1, 3)
  bar(29, 0, 5, 1)
  bar(29, -1.5, 1, 3)
}

function bus(scene: Scene, model: VehicleModel, body: Parts, lights: Lights, paint = '#db2339') {
  trafficWheels(scene, model, body, 1.25, 3.07, 0.51, 0.36)
  const cream = '#ffe6b4'
  body.shell(paint, [0.26, 1.18, -4.91, 4.91, 0.18], [0.49, 1.25, -5, 5, 0.18],
    [4.14, 1.25, -5, 5, 0.18], [4.34, 1.16, -4.91, 4.91, 0.22], [4.4, 1.04, -4.8, 4.8, 0.21])

  for (const s of sides) {
    const yaw = -s * Math.PI / 2
    for (let i = 0; i < 8; i++) {
      const z = (i - 3.5) * 1.18
      body.panel(glass, 1.105, 1.08, s * 1.256, 3.52, z, 0, yaw)
      if (s > 0 || i < 7) body.panel(glass, 1.105, 1.032, s * 1.256, 1.63, z, 0, yaw)
    }
    body.panel(cream, 9.62, 0.105, s * 1.256, 2.253, 0, 0, yaw)
    body.panel(black, 4.92, 0.135, s * 1.256, 0.54, 0, 0, yaw)
    body.disc(cream, 0.24, s * 1.256, 2.565, 0, yaw, 10)
    body.panel('#2c3d73', 0.635, 0.133, s * 1.262, 2.565, 0, 0, yaw)

    const end = s > 0 ? Math.PI : 0
    for (const x of sides) {
      body.panel(glass, 1.016, 1.08, x * 0.533, 3.52, s * 5.006, 0, end)
      body.panel(glass, 1.016, 1.07, x * 0.533, 1.617, s * 5.006, 0, end)
    }
    body.panel(black, s > 0 ? 1.93 : 0.72, 0.446, 0, 2.52, s * 5.008, 0, end)
    destination(lights.front, s)
    body.panel(cream, 2.12, 0.105, 0, 2.253, s * 5.006, 0, end)
    body.panel(black, 2.113, 0.142, 0, 0.575, s * 5.006, 0, end)
    lights.front.disc('#fff4bc', 0.119, s * 0.835, 0.846, 5.01, Math.PI, 10)
    lights.head(s * 0.835, 0.846, 5.02)
    lights.tail(0.186, 0.295, s * 0.893, 0.855, -5.012)
  }
  // Kerbside folding doors on the left, behind the front corner.
  for (const z of [3.883, 4.44]) body.panel(black, 0.515, 1.684, -1.258, 1.307, z, 0, Math.PI / 2)
  body.panel(amber, 0.493, 0.14, 0, 0.837, -5.009)
  for (const y of [0.76, 0.85, 0.94]) body.panel(graphite, 0.92, 0.05, 0, y, 5.007, 0, Math.PI)
  lights.tail(0.555, 0.075, 0, 4.105, -5.01)
}

/** Optional body colour override for opponents and traffic (stripe on the delivery van). */
export function buildVehicle(scene: Scene, kind: VehicleKind | TrafficKind, paint?: string): VehicleModel {
  const root = new TransformNode('vehicle', scene)
  const body = new TransformNode('body', scene)
  body.parent = root
  const lights = vehicleLights(scene, body)
  const model: VehicleModel = { root, body, wheels: [], setBraking: lights.setBraking, setHeadlights: lights.setHeadlights }
  const panels = parts(scene)
  const build = { sports, pickup, bike, f1, hatch, van, bus }[kind]
  build(scene, model, panels, lights, paint)

  const gloss = new StandardMaterial('paint', scene)
  gloss.specularColor = new Color3(0.23, 0.23, 0.26)
  gloss.specularPower = 32
  panels.merge(kind, body, gloss)
  lights.merge()
  return model
}
