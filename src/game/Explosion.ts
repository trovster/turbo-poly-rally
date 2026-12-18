import { Color3, Color4, DynamicTexture, Mesh, MeshBuilder, ParticleSystem, Scene, StandardMaterial, Vector3 } from '@babylonjs/core'

/** A short arcade fireball and tumbling bodywork; all resources belong to the run's scene. */
export class Explosion {
  private debris: { mesh: Mesh; velocity: Vector3; spin: Vector3 }[] = []
  private age = 0

  constructor(scene: Scene, at: Vector3, paint: string) {
    const texture = new DynamicTexture('blastTexture', 64, scene, false)
    const ctx = texture.getContext() as unknown as CanvasRenderingContext2D
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, '#fff8d8')
    gradient.addColorStop(0.35, '#ffb126')
    gradient.addColorStop(1, '#ff5a0000')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
    texture.hasAlpha = true
    texture.update()
    const blast = new ParticleSystem('wreckExplosion', 160, scene)
    blast.particleTexture = texture
    blast.emitter = at.add(new Vector3(0, 1, 0))
    blast.minEmitBox.setAll(-0.8)
    blast.maxEmitBox.setAll(0.8)
    blast.direction1.set(-5, 2, -5)
    blast.direction2.set(5, 8, 5)
    blast.minEmitPower = 0.8
    blast.maxEmitPower = 1.8
    blast.minSize = 0.6
    blast.maxSize = 2.4
    blast.minLifeTime = 0.35
    blast.maxLifeTime = 1.1
    blast.color1 = new Color4(1, 0.7, 0.18, 0.85)
    blast.color2 = new Color4(1, 0.25, 0.03, 0.8)
    blast.colorDead = new Color4(0.2, 0.1, 0.12, 0)
    blast.manualEmitCount = 60
    blast.blendMode = ParticleSystem.BLENDMODE_STANDARD
    blast.disposeOnStop = true
    blast.targetStopDuration = 1.2
    blast.start()
    const materials = [paint, '#282335', '#ff9a1f'].map((c, i) => {
      const material = new StandardMaterial('wreckDebris' + i, scene)
      material.diffuseColor = Color3.FromHexString(c)
      material.emissiveColor = i === 2 ? new Color3(0.6, 0.16, 0) : Color3.Black()
      return material
    })
    for (let i = 0; i < 18; i++) {
      const angle = i * Math.PI * 2 / 18
      const mesh = MeshBuilder.CreateBox('wreckDebris', { width: 0.3 + i % 3 * 0.2, height: 0.15, depth: 0.5 }, scene)
      mesh.position.copyFrom(at).addInPlaceFromFloats(0, 0.8, 0)
      mesh.material = materials[i % 3]
      mesh.isPickable = false
      this.debris.push({ mesh, velocity: new Vector3(Math.sin(angle) * 6, 4 + i % 5, Math.cos(angle) * 6), spin: new Vector3(i % 3 + 2, 3, i % 4 + 1) })
    }
  }

  update(dt: number) {
    this.age += dt
    for (const { mesh, velocity, spin } of this.debris) {
      if (this.age > 3) { mesh.setEnabled(false); continue }
      velocity.y -= 16 * dt
      mesh.position.addInPlace(velocity.scale(dt))
      if (mesh.position.y < 0.12) {
        mesh.position.y = 0.12
        velocity.y = Math.abs(velocity.y) * 0.25
        velocity.x *= 0.8
        velocity.z *= 0.8
      }
      mesh.rotation.addInPlace(spin.scale(dt))
    }
  }
}
