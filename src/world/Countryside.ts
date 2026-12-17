import { Mesh, MeshBuilder, Scene, Vector3 } from '@babylonjs/core'
import { type Environment, POSTCARD, createBase, hex, makeProp, place } from './Environment'
import { HALF_WIDTH, type Section, type Strips } from './Road'

// Placeholder scenery: grass verges and trees. Laceby-style detail comes next.
export class Countryside implements Environment {
  name = 'countryside'
  road = { asphalt: hex('#5d5a6e'), lines: hex('#f4efe2') }
  roadsideLimit = HALF_WIDTH + 18
  ground?: Mesh
  tree?: Mesh

  setup(scene: Scene) {
    this.ground = createBase(scene, POSTCARD)
    const trunk = MeshBuilder.CreateCylinder('t', { height: 3, diameterTop: 0.5, diameterBottom: 0.8, tessellation: 5 })
    trunk.position.y = 1.5
    trunk.bakeCurrentTransformIntoVertices()
    const crown = MeshBuilder.CreateIcoSphere('c', { radius: 2.6, subdivisions: 1 })
    crown.position.y = 4.6
    crown.bakeCurrentTransformIntoVertices()
    this.tree = makeProp(scene, 'tree', [[trunk, '#6b4a33'], [crown, '#6f9a3a']])
  }

  decorate(section: Section, strips: Strips) {
    strips.flat(HALF_WIDTH, HALF_WIDTH + 2, 0.01, hex('#8fae55'))
    strips.flat(-HALF_WIDTH - 2, -HALF_WIDTH, 0.01, hex('#8fae55'))
    const r = section.rand
    for (let i = 0; i < 14; i++) {
      const smp = section.samples[Math.floor(r() * (section.samples.length - 1))]
      const d = (r() < 0.5 ? -1 : 1) * (HALF_WIDTH + 8 + r() * 40)
      const p = smp.pos.add(smp.right.scale(d))
      if (this.tree && section.road.isClear(p.x, p.z, 3))
        place(this.tree, section.root, p, r() * 6, 0.8 + r() * 0.6)
    }
  }

  update(focus: Vector3) {
    if (this.ground) this.ground.position.set(focus.x, -0.08, focus.z)
  }
}
