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
  type Engine,
  type TransformNode,
} from '@babylonjs/core'
import { buildVehicle, type VehicleKind } from '../game/Vehicles'
import { POSTCARD, SUN_DIR } from '../world/Environment'

/** One backdrop, one disc, one camera for every vehicle, so the four windows read as a set. */
const BACKDROP = Color3.FromHexString('#f6e3d6').toColor4(1)
const DISC = 3.1

/**
 * The vehicles turning slowly on turntables, drawn on the game canvas inside DOM "windows":
 * one camera + viewport per window, each with a scissored clear, rendered right after the game scene.
 * Build it before the first game scene so meshes created without an explicit scene still go to the game.
 */
export class Showroom {
  private scene: Scene
  private engine: Engine
  private views: { el: HTMLElement; cam: ArcRotateCamera; root: TransformNode; clip: [number, number, number, number] }[] = []
  private scroller: HTMLElement
  private last = 0
  private rotation = 0

  /** `scroller` clips the windows: they are drawn on the canvas, so they must be cut where the list scrolls. */
  constructor(engine: Engine, slots: { el: HTMLElement; kind: VehicleKind }[], scroller: HTMLElement) {
    this.engine = engine
    this.scroller = scroller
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
    const deck = MeshBuilder.CreateCylinder('turntable', { diameter: DISC * 2, height: 0.16, tessellation: 36 }, scene)
    deck.position.y = -0.08
    const deckMat = new StandardMaterial('deck', scene)
    deckMat.diffuseColor = Color3.FromHexString('#e8c3b4')
    deckMat.specularColor = Color3.Black()
    deck.material = deckMat

    slots.forEach(({ el, kind }, i) => {
      const bit = 1 << i
      const model = buildVehicle(scene, kind)
      model.setBraking(false)
      for (const m of model.root.getChildMeshes()) m.layerMask = bit
      // Same framing for all: the whole disc fits the window, so vehicles keep their real sizes.
      const cam = new ArcRotateCamera('cam' + i, 2.15, 1.16, 1, new Vector3(0, 0.3, 0), scene)
      cam.layerMask = bit
      cam.fovMode = Camera.FOVMODE_HORIZONTAL_FIXED
      cam.fov = 0.62
      cam.radius = (DISC * 1.08) / Math.tan(cam.fov / 2)
      cam.minZ = 0.1
      model.root.rotation.y = -0.5 + i * 0.7
      this.views.push({ el, cam, root: model.root, clip: [0, 0, 0, 0] })
    })
    scene.activeCameras = this.views.map((v) => v.cam)
    scene.onBeforeCameraRenderObservable.add((cam) => {
      const v = this.views.find((v) => v.cam === cam)
      if (!v) return
      const w = engine.getRenderWidth()
      const h = engine.getRenderHeight()
      const [x, y, cw, ch] = v.clip
      const r = [Math.floor(x * w), Math.floor(y * h), Math.ceil(cw * w) + 1, Math.ceil(ch * h) + 1] as const
      engine.scissorClear(...r, BACKDROP)
      engine.enableScissor(...r)
    })
    scene.onAfterCameraRenderObservable.add(() => engine.disableScissor())
  }

  /** Call every frame after the game scene renders, while the windows are on screen. */
  render() {
    const now = performance.now()
    const dt = Math.min((now - this.last) / 1000, 0.1)
    this.last = now
    const canvas = this.engine.getRenderingCanvas()!
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    this.rotation += dt * 0.6
    const c = this.scroller.getBoundingClientRect()
    for (const [i, v] of this.views.entries()) {
      const r = v.el.getBoundingClientRect()
      // Visible part, in viewport fractions (y up). The camera keeps the full window so the framing doesn't squash.
      const l = Math.max(r.left, c.left)
      const t = Math.max(r.top, c.top)
      const rt = Math.min(r.right, c.right)
      const b = Math.min(r.bottom, c.bottom)
      v.clip = [l / cw, 1 - b / ch, Math.max(0, rt - l) / cw, Math.max(0, b - t) / ch]
      const vp = v.cam.viewport
      vp.x = r.left / cw
      vp.y = 1 - r.bottom / ch
      vp.width = r.width / cw
      vp.height = r.height / ch
      v.root.rotation.y = this.rotation - 0.5 + i * 0.7
    }
    this.scene.render()
  }
}
