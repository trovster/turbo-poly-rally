import { Mesh, Scene, Vector3 } from '@babylonjs/core'
import { type Environment, POSTCARD, box, createBase, hex, makeProp, place } from './Environment'
import { HALF_WIDTH, type Section, type Strips } from './Road'

// Placeholder scenery: pavements and brick blocks. Grimsby/Cleethorpes detail comes next.
export class City implements Environment {
  name = 'city'
  road = { asphalt: hex('#4b4a5c'), lines: hex('#f6efe0') }
  roadsideLimit = HALF_WIDTH + 3.5
  ground?: Mesh
  block?: Mesh

  setup(scene: Scene) {
    this.ground = createBase(scene, { ...POSTCARD, ground: hex('#8c7f86') })
    this.block = makeProp(scene, 'block', [[box(10, 12, 10), '#a5523a'], [box(10.4, 0.6, 10.4, 0, 12), '#5c5a72']])
  }

  decorate(section: Section, strips: Strips) {
    for (const side of [-1, 1] as const) {
      const a = side * HALF_WIDTH
      const b = side * (HALF_WIDTH + 4)
      strips.box(Math.min(a, b), Math.max(a, b), 0, 0.15, hex('#c98e7a'), hex('#9b9aa8'))
    }
    const r = section.rand
    for (let i = 0; i < section.samples.length - 1; i += 4) {
      for (const side of [-1, 1]) {
        if (r() < 0.25) continue
        const smp = section.samples[i]
        const p = smp.pos.add(smp.right.scale(side * (HALF_WIDTH + 11)))
        if (this.block) place(this.block, section.root, p, Math.atan2(smp.tangent.x, smp.tangent.z), 0.8 + r() * 0.5)
      }
    }
  }

  update(focus: Vector3) {
    if (this.ground) this.ground.position.set(focus.x, -0.08, focus.z)
  }
}
