import { Color3, Color4, DynamicTexture, ParticleSystem, Scene, StandardMaterial, Vector3 } from '@babylonjs/core'
import { SnowCover } from './Snow'

export type WeatherKind = 'clear' | 'rain' | 'fog' | 'snow'

/** Scene-local atmosphere. The showroom keeps its own warm studio lighting. */
export class Weather {
  private precipitation?: ParticleSystem
  private emitter = new Vector3()

  constructor(scene: Scene, kind: WeatherKind, night: boolean) {
    const wet = kind === 'rain'
    const foggy = kind === 'fog'
    const snowy = kind === 'snow'
    if (snowy) new SnowCover(scene)
    if (night || wet || foggy || snowy) {
      const sky = scene.getMaterialByName('skyMat') as StandardMaterial
      sky.emissiveColor = night ? new Color3(0.09, 0.12, 0.26) : wet ? new Color3(0.44, 0.48, 0.61) : new Color3(0.7, 0.72, 0.78)
      scene.fogColor = Color3.FromHexString(night ? '#121c36' : snowy ? '#ccd8e8' : wet ? '#747f99' : '#b0b7c8')
      scene.clearColor = Color4.FromColor3(scene.fogColor)
      scene.fogStart = foggy ? 28 : wet ? 65 : 100
      scene.fogEnd = foggy ? 190 : wet ? 330 : 440
      scene.ambientColor = night ? new Color3(0.12, 0.15, 0.26) : new Color3(0.28, 0.3, 0.36)
      for (const light of scene.lights) light.intensity *= night ? 0.26 : wet ? 0.65 : 0.85
      const clouds = scene.getMaterialByName('cloudMat') as StandardMaterial | null
      if (clouds) clouds.emissiveColor = night ? new Color3(0.12, 0.16, 0.3) : new Color3(0.55, 0.59, 0.7)
      const sun = scene.getMeshByName('sunDisc')
      if (sun) {
        sun.setEnabled(kind === 'clear')
        if (night) {
          sun.scaling.setAll(0.5)
          ;(sun.material as StandardMaterial).emissiveColor = new Color3(0.7, 0.83, 1)
        }
      }
    }
    if (!wet && !snowy) return
    const texture = new DynamicTexture(snowy ? 'snowflake' : 'raindrop', { width: 16, height: 64 }, scene, false)
    const ctx = texture.getContext() as unknown as CanvasRenderingContext2D
    ctx.clearRect(0, 0, 16, 64)
    ctx.fillStyle = snowy ? '#ffffff' : '#d6e7ff'
    if (snowy) {
      ctx.beginPath()
      ctx.ellipse(8, 32, 7, 28, 0, 0, Math.PI * 2)
      ctx.fill()
    } else ctx.fillRect(7, 0, 2, 64)
    texture.hasAlpha = true
    texture.update()
    const rain = this.precipitation = new ParticleSystem(snowy ? 'snow' : 'rain', 1200, scene)
    rain.particleTexture = texture
    rain.emitter = this.emitter
    rain.minEmitBox.set(-24, snowy ? -14 : 0, -24)
    rain.maxEmitBox.set(24, 2, snowy ? 60 : 32)
    rain.minScaleX = rain.maxScaleX = snowy ? 0.17 : 0.045
    rain.minScaleY = snowy ? 0.17 : 0.7
    rain.maxScaleY = snowy ? 0.28 : 1.3
    rain.minLifeTime = snowy ? 2.5 : 0.55
    rain.maxLifeTime = snowy ? 4 : 0.9
    rain.direction1.set(snowy ? -1 : -2, snowy ? -4 : -22, -2)
    rain.direction2.set(snowy ? 1 : -1, snowy ? -6 : -28, -1)
    rain.minEmitPower = rain.maxEmitPower = 1
    rain.color1 = snowy ? new Color4(1, 1, 1, 0.9) : new Color4(0.65, 0.78, 1, 0.55)
    rain.color2 = snowy ? new Color4(0.85, 0.93, 1, 0.7) : new Color4(0.75, 0.85, 1, 0.32)
    rain.colorDead = new Color4(0.7, 0.8, 1, 0)
    rain.emitRate = snowy ? 400 : 850
    rain.blendMode = ParticleSystem.BLENDMODE_STANDARD
    rain.start()
  }

  update(focus: Vector3) {
    if (this.precipitation) this.emitter.copyFrom(focus).addInPlaceFromFloats(0, 14, 0)
  }
}
