import { Color3, Mesh, Scene, StandardMaterial, Vector3, VertexBuffer, VertexData } from '@babylonjs/core'

const MAX = 800 // quads kept; the oldest are overwritten
const HALF = 0.16 // half the width of a tyre mark

/** One shared ring-buffer mesh of tyre marks for every car in the scene. */
export class SkidMarks {
  private mesh: Mesh
  private positions = new Float32Array(MAX * 12)
  private next = 0
  private dirty = false
  private last = new Map<string, [Vector3, Vector3]>()

  constructor(scene: Scene) {
    const indices: number[] = []
    for (let q = 0; q < MAX; q++) indices.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3)
    const vd = new VertexData()
    vd.positions = this.positions
    vd.indices = indices
    vd.normals = new Float32Array(MAX * 12).map((_, i) => (i % 3 === 1 ? 1 : 0))
    this.mesh = new Mesh('skids', scene)
    vd.applyToMesh(this.mesh, true)
    const mat = new StandardMaterial('skidMat', scene)
    mat.disableLighting = true
    mat.emissiveColor = new Color3(0.12, 0.1, 0.14)
    mat.diffuseColor = Color3.Black()
    mat.alpha = 0.5
    mat.backFaceCulling = false
    mat.zOffset = -2
    this.mesh.material = mat
    this.mesh.isPickable = false
    this.mesh.alwaysSelectAsActiveMesh = true
  }

  /** Call every frame for each wheel; `on` while it is sliding. `side` = the car's right vector. */
  mark(key: string, at: Vector3, side: Vector3, up: Vector3, on: boolean) {
    if (!on) {
      this.last.delete(key)
      return
    }
    const lift = up.scale(0.03)
    const a = at.add(side.scale(-HALF)).addInPlace(lift)
    const b = at.add(side.scale(HALF)).addInPlace(lift)
    const prev = this.last.get(key)
    if (prev && Vector3.DistanceSquared(prev[0], a) > 0.09) {
      if (Vector3.DistanceSquared(prev[0], a) < 36) {
        const o = this.next * 12
        this.positions.set([prev[0].x, prev[0].y, prev[0].z, prev[1].x, prev[1].y, prev[1].z, b.x, b.y, b.z, a.x, a.y, a.z], o)
        this.next = (this.next + 1) % MAX
        this.dirty = true
      }
      this.last.set(key, [a, b])
    } else if (!prev) this.last.set(key, [a, b])
  }

  /** Upload new marks once per frame. */
  flush() {
    if (!this.dirty) return
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, this.positions)
    this.dirty = false
  }
}
