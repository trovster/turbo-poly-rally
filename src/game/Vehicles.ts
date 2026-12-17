import { Mesh, Scene, TransformNode } from '@babylonjs/core'
import { box, makeProp } from '../world/Environment'
import { MeshBuilder } from '@babylonjs/core'

export type VehicleKind = 'sports' | 'pickup' | 'bike'

/**
 * root: positioned/oriented by Car each frame. Origin on the ground, +Z forward, +Y up, +X right.
 * body: child of root; Car sets body.rotation.z (roll) and rotation.x (pitch).
 * wheels: Car spins node.rotation.x and sets node.rotation.y on front wheels for steering.
 */
export interface VehicleModel {
  root: TransformNode
  body: TransformNode
  wheels: { node: TransformNode; radius: number; front: boolean }[]
}

// Placeholder box car; replaced by detailed low-poly models.
export function buildVehicle(scene: Scene, _kind: VehicleKind): VehicleModel {
  const root = new TransformNode('vehicle', scene)
  const body = makeProp(scene, 'body', [[box(1.9, 0.7, 4.2, 0, 0.45), '#2f5be0'], [box(1.6, 0.55, 2, 0, 1.15, -0.3), '#ff8a1f']])
  body.isVisible = true
  body.parent = root
  const wheels = [-1, 1].flatMap((x) =>
    [-1.35, 1.35].map((z) => {
      const node = new TransformNode('wheelPivot', scene)
      node.parent = root
      node.position.set(x * 0.95, 0.42, z)
      const w = MeshBuilder.CreateCylinder('wheel', { diameter: 0.84, height: 0.4, tessellation: 10 }, scene) as Mesh
      w.rotation.z = Math.PI / 2
      w.parent = node
      return { node, radius: 0.42, front: z > 0 }
    }),
  )
  return { root, body, wheels }
}
