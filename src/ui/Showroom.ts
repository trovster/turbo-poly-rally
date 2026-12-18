import {
  ArcRotateCamera,
  Camera,
  Color3,
  DirectionalLight,
  HemisphericLight,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Vector3,
  type Color4,
  type Engine,
  type TransformNode,
} from '@babylonjs/core'
import { buildVehicle, type VehicleKind } from '../game/Vehicles'
import { POSTCARD, SUN_DIR } from '../world/Environment'

const CREAM = Color3.FromHexString('#fbf3e4')

/**
 * The vehicles turning slowly on turntables, drawn on the game canvas inside DOM "windows":
 * one camera + viewport per window, each with a scissored clear, rendered right after the game scene.
 * Build it before the first game scene so meshes created without an explicit scene still go to the game.
 */
export class Showroom {
  private scene: Scene
  private engine: Engine
  private views: { el: HTMLElement; cam: ArcRotateCamera; root: TransformNode; tint: Color4 }[] = []
  private last = 0

  constructor(engine: Engine, slots: { el: HTMLElement; kind: VehicleKind; color: string }[]) {
    this.engine = engine
    const scene = (this.scene = new Scene(engine))
    scene.detachControl()
    scene.skipPointerMovePicking = true
    // The game scene is already on screen: each camera clears only its own window.
    scene.autoClear = false
    scene.autoClearDepthAndStencil = false
    scene.ambientColor = new Color3(0.25, 0.22, 0.3)

    // Warm golden-hour light, as in the game.
    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene)
    hemi.diffuse = POSTCARD.hemi
    hemi.groundColor = POSTCARD.hemiGround
    hemi.intensity = 0.85
    const sun = new DirectionalLight('sun', SUN_DIR, scene)
    sun.diffuse = POSTCARD.sun
    sun.intensity = 1.15

    // One turntable every camera sees; each vehicle is seen only by its own camera (layer masks).
    const deck = MeshBuilder.CreateCylinder('turntable', { diameter: 6.2, height: 0.16, tessellation: 36 }, scene)
    deck.position.y = -0.08
    const deckMat = new StandardMaterial('deck', scene)
    deckMat.diffuseColor = Color3.FromHexString('#e8c3b4')
    deckMat.specularColor = Color3.Black()
    deck.material = deckMat

    slots.forEach(({ el, kind, color }, i) => {
      const bit = 1 << i
      const model = buildVehicle(scene, kind)
      model.setBraking(false)
      for (const m of model.root.getChildMeshes()) m.layerMask = bit
      const { min, max } = model.root.getHierarchyBoundingVectors()
      const cam = new ArcRotateCamera('cam' + i, 2.15, 1.16, 1, new Vector3(0, (max.y - min.y) * 0.32, 0), scene)
      cam.layerMask = bit
      cam.fovMode = Camera.FOVMODE_HORIZONTAL_FIXED
      cam.fov = 0.62
      // Fit the longest side while it turns, with a floor so the motorbike doesn't fill the window.
      const reach = Math.max(1.7, Math.hypot(max.x - min.x, max.z - min.z) / 2)
      cam.radius = (reach * 1.3) / Math.tan(cam.fov / 2)
      cam.minZ = 0.1
      model.root.rotation.y = -0.5 + i * 0.7
      this.views.push({ el, cam, root: model.root, tint: Color3.Lerp(CREAM, Color3.FromHexString(color), 0.2).toColor4(1) })
    })
    scene.activeCameras = this.views.map((v) => v.cam)
    scene.onBeforeCameraRenderObservable.add((cam) => {
      const v = this.views.find((w) => w.cam === cam)
      if (!v) return
      const w = engine.getRenderWidth()
      const h = engine.getRenderHeight()
      const vp = cam.viewport
      engine.scissorClear(Math.floor(vp.x * w), Math.floor(vp.y * h), Math.ceil(vp.width * w) + 1, Math.ceil(vp.height * h) + 1, v.tint)
    })
  }

  /** Call every frame after the game scene renders, while the windows are on screen. */
  render() {
    const now = performance.now()
    const dt = Math.min((now - this.last) / 1000, 0.1)
    this.last = now
    const canvas = this.engine.getRenderingCanvas()!
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    for (const v of this.views) {
      const r = v.el.getBoundingClientRect()
      const vp = v.cam.viewport
      vp.x = r.left / cw
      vp.y = 1 - r.bottom / ch
      vp.width = r.width / cw
      vp.height = r.height / ch
      v.root.rotation.y += dt * 0.6
    }
    this.scene.render()
  }
}
