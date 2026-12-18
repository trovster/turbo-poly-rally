import {
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core'
import type { Path, Section, Strips } from './Road'

/** Shared scenery interface: City and Countryside both implement this. */
export interface Environment {
  name: string
  road: { asphalt: Color3; lines: Color3 }
  /** Furthest lateral distance from the centre line the car may reach. */
  roadsideLimit: number
  /** Sky, fog, lights, ground and prop sources. */
  setup(scene: Scene): void
  /** Add roadside strips (verges, pavements, kerbs) and place props under section.root. */
  decorate(section: Section, strips: Strips): void
  /** Called every frame with the car position (e.g. to keep the ground under the car). */
  update(focus: Vector3): void
  /** Optional veto for a side road leaving `path` near sample `index` on `side` (e.g. not into the sea). */
  allowJunction?(path: Path, index: number, side: -1 | 1): boolean
}

export interface Palette {
  skyTop: Color3
  skyMid: Color3
  horizon: Color3
  ground: Color3
  sun: Color3
  hemi: Color3
  hemiGround: Color3
  cloud: Color3
}

/** Golden-hour palette from the postcard concepts: periwinkle sky fading to peach. */
export const POSTCARD: Palette = {
  skyTop: Color3.FromHexString('#6f78e0'),
  skyMid: Color3.FromHexString('#a99ae0'),
  horizon: Color3.FromHexString('#f6b99a'),
  ground: Color3.FromHexString('#7fa24a'),
  sun: Color3.FromHexString('#ffc98a'),
  hemi: Color3.FromHexString('#d9d0ff'),
  hemiGround: Color3.FromHexString('#8a6a5a'),
  cloud: Color3.FromHexString('#ffc3a6'),
}

/** Direction the light travels (from the low sun, ahead-left of the start). */
export const SUN_DIR = new Vector3(0.55, -0.45, -0.7).normalize()

const propMaterials = new WeakMap<Scene, StandardMaterial>()

/** One shared vertex-colour material for every prop: low-poly look, one shader. */
export function propMaterial(scene: Scene): StandardMaterial {
  let mat = propMaterials.get(scene)
  if (!mat) {
    mat = new StandardMaterial('propMat', scene)
    mat.specularColor = Color3.Black()
    mat.freeze()
    propMaterials.set(scene, mat)
  }
  return mat
}

export function hex(c: string): Color3 {
  return Color3.FromHexString(c)
}

/**
 * Merge coloured builder meshes into one flat-shaded, vertex-coloured source mesh for instancing.
 * The source itself stays hidden; use place() to put copies in the world.
 */
export function makeProp(scene: Scene, name: string, parts: [Mesh, Color3 | string][]): Mesh {
  const meshes = parts.map(([mesh, color]) => {
    const c = typeof color === 'string' ? hex(color) : color
    mesh.convertToFlatShadedMesh()
    const count = mesh.getTotalVertices()
    const colors = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b, 1], i * 4)
    mesh.setVerticesData(VertexBuffer.ColorKind, colors)
    return mesh
  })
  const merged = Mesh.MergeMeshes(meshes, true, true)!
  merged.name = name
  merged.material = propMaterial(scene)
  merged.isPickable = false
  merged.isVisible = false
  return merged
}

/** Place an instance of a prop under a section root (disposed along with the section). */
export function place(source: Mesh, parent: TransformNode, pos: Vector3, yaw = 0, scale = 1): InstancedMesh {
  const inst = source.createInstance(source.name + '_i')
  inst.parent = parent
  inst.position.copyFrom(pos)
  inst.rotation.y = yaw
  inst.scaling.setAll(scale)
  inst.isPickable = false
  inst.freezeWorldMatrix()
  return inst
}

/** Box helper positioned by its base centre (y = bottom). */
export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): Mesh {
  const m = MeshBuilder.CreateBox('b', { width: w, height: h, depth: d })
  m.position.set(x, y + h / 2, z)
  m.bakeCurrentTransformIntoVertices()
  return m
}

/** Sky dome, clouds, fog, lights and a ground plane that follows the car. Returns the ground. */
export function createBase(scene: Scene, p: Palette): Mesh {
  scene.clearColor = Color4.FromColor3(p.horizon, 1)
  scene.fogMode = Scene.FOGMODE_LINEAR
  scene.fogColor = p.horizon
  scene.fogStart = 140
  scene.fogEnd = 520
  scene.ambientColor = new Color3(0.25, 0.22, 0.3)

  const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene)
  hemi.diffuse = p.hemi
  hemi.groundColor = p.hemiGround
  hemi.intensity = 0.75
  const sun = new DirectionalLight('sun', SUN_DIR, scene)
  sun.diffuse = p.sun
  sun.intensity = 1.15

  // Faceted gradient sky dome, coloured per face like the postcard skies.
  const sky = MeshBuilder.CreateSphere('sky', { diameter: 1800, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene)
  sky.convertToFlatShadedMesh()
  const pos = sky.getVerticesData(VertexBuffer.PositionKind)!
  const colors = new Float32Array((pos.length / 3) * 4)
  for (let f = 0; f < pos.length / 9; f++) {
    const y = (pos[f * 9 + 1] + pos[f * 9 + 4] + pos[f * 9 + 7]) / 3 / 900
    const jitter = (Math.sin(f * 12.9898) * 43758.5453) % 1 * 0.04
    const t = Math.max(0, Math.min(1, y + jitter))
    const c = t < 0.25 ? Color3.Lerp(p.horizon, p.skyMid, t / 0.25) : Color3.Lerp(p.skyMid, p.skyTop, (t - 0.25) / 0.75)
    for (let v = 0; v < 3; v++) colors.set([c.r, c.g, c.b, 1], (f * 3 + v) * 4)
  }
  sky.setVerticesData(VertexBuffer.ColorKind, colors)
  const skyMat = new StandardMaterial('skyMat', scene)
  skyMat.disableLighting = true
  skyMat.emissiveColor = Color3.White()
  skyMat.diffuseColor = Color3.Black()
  skyMat.fogEnabled = false
  sky.material = skyMat
  sky.infiniteDistance = true
  sky.isPickable = false

  // Low-poly clouds and sun, also at infinite distance.
  const cloudMat = new StandardMaterial('cloudMat', scene)
  cloudMat.disableLighting = true
  cloudMat.emissiveColor = p.cloud
  cloudMat.fogEnabled = false
  const clouds: Mesh[] = []
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.sin(i * 7.1) * 0.2
    const c = MeshBuilder.CreateIcoSphere('cloud', { radius: 40, subdivisions: 1, flat: true }, scene)
    c.scaling.set(2.2 + (i % 3) * 0.6, 0.35, 1)
    c.position.set(Math.sin(a) * 780, 110 + (i % 4) * 45, Math.cos(a) * 780)
    c.rotation.y = a + Math.PI / 2
    c.bakeCurrentTransformIntoVertices()
    clouds.push(c)
  }
  const cloudMesh = Mesh.MergeMeshes(clouds, true)!
  cloudMesh.material = cloudMat
  cloudMesh.infiniteDistance = true
  cloudMesh.isPickable = false

  const sunDisc = MeshBuilder.CreateDisc('sunDisc', { radius: 45, tessellation: 12 }, scene)
  const sunMat = new StandardMaterial('sunMat', scene)
  sunMat.disableLighting = true
  sunMat.emissiveColor = hex('#fff1c9')
  sunMat.fogEnabled = false
  sunDisc.material = sunMat
  sunDisc.position = SUN_DIR.scale(-850).add(new Vector3(0, -260, 0))
  sunDisc.lookAt(Vector3.Zero())
  sunDisc.infiniteDistance = true

  const ground = MeshBuilder.CreateGround('ground', { width: 1400, height: 1400 }, scene)
  const groundMat = new StandardMaterial('groundMat', scene)
  groundMat.diffuseColor = p.ground
  groundMat.specularColor = Color3.Black()
  ground.material = groundMat
  ground.position.y = -0.08
  ground.isPickable = false
  return ground
}
