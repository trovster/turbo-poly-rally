import { Color3, Mesh, Scene, StandardMaterial, VertexBuffer } from '@babylonjs/core'

/** Snow settles on exposed scenery faces, including sections streamed in later in the drive. */
export class SnowCover {
  private pending = new Set<Mesh>()

  constructor(scene: Scene) {
    for (const mesh of scene.meshes) if (mesh instanceof Mesh) this.pending.add(mesh)
    scene.onNewMeshAddedObservable.add(mesh => { if (mesh instanceof Mesh) this.pending.add(mesh) })
    scene.onBeforeRenderObservable.add(() => this.settle())
    const ground = scene.getMaterialByName('groundMat') as StandardMaterial | null
    if (ground && this.green(ground.diffuseColor.r, ground.diffuseColor.g, ground.diffuseColor.b)) ground.diffuseColor = new Color3(0.9, 0.95, 1)
  }

  private green(r: number, g: number, b: number) {
    return g > r * 1.02 && g > b * 1.2
  }

  private settle() {
    for (const mesh of this.pending) {
      this.pending.delete(mesh)
      if (mesh.isDisposed() || !['propMat', 'roadMat'].includes(mesh.material?.name ?? '')) continue
      // Vehicle trim shares the scenery material, but the car never receives a snow coating.
      let vehicle = false
      for (let node = mesh.parent; node; node = node.parent) if (node.name === 'vehicle') vehicle = true
      if (vehicle) continue
      const original = mesh.getVerticesData(VertexBuffer.ColorKind)
      const normals = mesh.getVerticesData(VertexBuffer.NormalKind)
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)
      if (!original || !normals || !positions) continue
      const terrain = mesh.material?.name === 'roadMat'
      const roof = /cottage|church|terrace|warehouse|arcade|shop|building|windmill/i.test(mesh.name)
      const bounds = mesh.getBoundingInfo().boundingBox
      const roofLine = bounds.minimum.y + (bounds.maximum.y - bounds.minimum.y) * 0.6
      const colors = original.slice()
      let changed = false
      for (let i = 0, v = 0; i < colors.length; i += 4, v += 3) {
        const up = normals[v + 1]
        if (up < 0.12) continue
        const r = colors[i], g = colors[i + 1], b = colors[i + 2]
        const soil = terrain && r < 0.96 && r > 0.3 && g > r * 0.65 && g > b * 1.3
        const rooftop = roof && up > 0.35 && positions[v + 1] > roofLine
        if (!soil && !rooftop && !this.green(r, g, b)) continue
        const amount = terrain ? 0.94 : Math.min(0.96, 0.5 + up * 0.6)
        colors[i] += (0.91 - r) * amount
        colors[i + 1] += (0.95 - g) * amount
        colors[i + 2] += (1 - b) * amount
        changed = true
      }
      if (changed) mesh.setVerticesData(VertexBuffer.ColorKind, colors)
    }
  }
}
