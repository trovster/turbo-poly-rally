import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { Color3, MeshBuilder, NullEngine, Scene, TransformNode, VertexBuffer } from '@babylonjs/core'

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
const { Car, STATS } = await server.ssrLoadModule('/src/game/Car.ts')
const { Road, HALF_WIDTH } = await server.ssrLoadModule('/src/world/Road.ts')
const { Traffic } = await server.ssrLoadModule('/src/game/Traffic.ts')
const { Race } = await server.ssrLoadModule('/src/game/Race.ts')
const { Sound } = await server.ssrLoadModule('/src/game/Sound.ts')
const { DEMO, circuitSamples } = await server.ssrLoadModule('/src/world/Circuit.ts')
const { PRESETS, presetCells, randomCells } = await server.ssrLoadModule('/src/world/Tracks.ts')
const { savedTrack } = await server.ssrLoadModule('/src/ui/Designer.ts')
const { SnowCover } = await server.ssrLoadModule('/src/world/Snow.ts')
const { makeProp } = await server.ssrLoadModule('/src/world/Environment.ts')
after(() => server.close())

function world(options = {}) {
  const engine = new NullEngine()
  const scene = new Scene(engine)
  const env = { name: 'test', road: { asphalt: Color3.Gray(), lines: Color3.White() }, roadsideLimit: 8, decorate() {}, update() {} }
  const road = new Road(scene, env, 42, { junctions: false, ...options })
  return { engine, scene, road }
}

test('every vehicle has a distinct damage capacity; pickup survives the same hit best', () => {
  const { engine, scene } = world()
  try {
    const damage = Object.keys(STATS).map(kind => {
      const car = new Car(scene, kind)
      car.takeDamage(30)
      return [kind, car.damage]
    })
    const d = Object.fromEntries(damage)
    assert.equal(new Set(damage.map(([, v]) => v)).size, 4)
    assert(d.pickup < d.sports && d.sports < d.f1 && d.f1 < d.bike)
  } finally { engine.dispose() }
})

test('only the chevron lane activates a road boost', () => {
  const { engine, scene, road } = world()
  try {
    const frameAt = road.frameAt.bind(road)
    for (const [lane, d, boosted] of [[undefined, -3.5, true], [undefined, 0, false], [undefined, 3.5, false], [1, 3.5, true], [1, -3.5, false]]) {
      road.frameAt = s => ({ ...frameAt(s), feature: 'boost', lane })
      const car = new Car(scene, 'sports')
      car.d = d
      car.v = 10
      car.update(0, { steer: 0, throttle: 0, brake: 0 }, road, 8)
      assert.equal(car.boost > 0, boosted)
      assert.equal(car.boostSeconds, car.boost / 6)
    }
  } finally { engine.dispose() }
})

test('nearby traffic keeps its identity and position when the player reverses', () => {
  const { engine, scene, road } = world()
  try {
    const car = new Car(scene, 'sports')
    car.s = 500
    const traffic = new Traffic(scene, road, car)
    const before = traffic.pool.filter(v => v.active).map(v => [v, v.s])
    assert(before.length > 0)
    car.v = -6
    traffic.update(0)
    for (const [vehicle, s] of before) {
      assert(vehicle.active)
      assert.equal(vehicle.s, s)
    }
  } finally { engine.dispose() }
})

test('circuit traffic includes oncoming vehicles and wraps across laps', () => {
  const { engine, scene, road } = world({ circuit: circuitSamples(DEMO) })
  try {
    const car = new Car(scene, 'sports')
    const traffic = new Traffic(scene, road, car)
    assert(traffic.pool.some(v => v.active && v.dir === -1))
    car.s += road.length * 3
    traffic.update(0)
    for (const vehicle of traffic.pool.filter(v => v.active)) assert(Math.abs(vehicle.s - car.s) <= road.length / 2 + 1)
    const vehicle = traffic.pool.find(v => v.active)
    car.s = road.length * 3 + 100
    car.d = vehicle.d
    vehicle.s = 100 + car.extentS + vehicle.len - 0.1
    vehicle.shove = vehicle.cooldown = 0
    const before = car.s
    traffic.bump(vehicle, car, 0.016)
    assert(Math.abs(car.s - before) < 1, 'traffic collision changed a racer’s lap')
  } finally { engine.dispose() }
})

test('race radar gives unique positions and finds nearby competitors across laps', () => {
  const { engine, scene, road } = world({ circuit: circuitSamples(DEMO) })
  try {
    const car = new Car(scene, 'sports')
    const race = new Race(scene, road, car, { laps: 3, opponents: 3, limit: 8 })
    const grid = race.update(0)
    assert.equal(new Set(grid.nearby.map(r => r.position)).size, 3)
    race.clock = 4
    car.s = 100
    car.d = -3.2
    const opponents = race.racers.filter(r => !r.player)
    opponents.forEach((r, i) => { r.car.s = i === 0 ? road.length + 104 : 300 + i * 50; r.car.d = 3.2 })
    const hud = race.update(0)
    assert.equal(hud.nearby[0].name, opponents[0].name)
    assert(Math.abs(hud.nearby[0].gap - 4) < 0.01)
  } finally { engine.dispose() }
})

test('damage mode provides repairs without requiring Crazy mode; pickups are sparse', () => {
  for (const crazy of [false, true]) {
    const { engine, road } = world({ crazy, damage: true })
    try {
      const found = new Map()
      for (let s = 0; s < 7200; s += 120) {
        road.update(s, undefined, Infinity)
        for (const section of road.active.sections.values()) for (const p of section.pickups) found.set(section.index, p.kind)
      }
      assert(found.size > 0 && found.size < 35)
      assert([...found.values()].includes('repair'))
      if (!crazy) assert([...found.values()].every(kind => kind === 'repair'))
    } finally { engine.dispose() }
  }
})

test('inactive gameplay sound effects never access the audio engine', () => {
  const sound = Object.create(Sound.prototype)
  sound.active = false
  Object.defineProperty(sound, 'ctx', { get() { throw Error('audio engine used while inactive') } })
  for (const play of [() => sound.chime(), () => sound.bump(), () => sound.smash(), () => sound.beep(), () => sound.lap(), () => sound.horn(true)]) assert.doesNotThrow(play)
})

test('the master sound toggle immediately mutes and restores all audio', () => {
  const values = []
  const sound = Object.create(Sound.prototype)
  sound.ctx = { currentTime: 5 }
  sound.master = { gain: { cancelScheduledValues(time) { assert.equal(time, 5) }, setValueAtTime(value, time) { assert.equal(time, 5); values.push(value) } } }
  sound.setMuted(true)
  sound.setMuted(false)
  assert.deepEqual(values, [0, 0.9])
})

test('Crazy circuits have jumps and loops while ordinary circuits stay flat', () => {
  for (let i = 0; i < PRESETS.length; i++) {
    const plain = circuitSamples(presetCells(i, false))
    assert(plain.every(p => !p.feature && p.ramp === undefined))
    const crazy = circuitSamples(presetCells(i, true))
    assert(crazy.some(p => p.feature === 'jump' && p.ramp > 2))
    assert(crazy.some(p => p.feature === 'loop'))
    assert(!crazy[0].feature && !crazy[0].ramp, 'start line must remain clear')
  }
  for (const seed of [1, 42, 103, 999]) {
    const path = randomCells(seed, true)
    assert(path.some(c => c.jump))
    assert(path.some(c => c.loop))
  }
})

test('endless Crazy roads include ramps and loops and cars take off and land', () => {
  const { engine, scene, road } = world({ crazy: true })
  try {
    road.generateTo(15000)
    const ramp = road.samples.find(p => p.feature === 'jump' && p.ramp === 0)
    assert(ramp)
    assert(road.samples.some(p => p.feature === 'loop'))
    for (const kind of Object.keys(STATS)) {
      const car = new Car(scene, kind)
      car.s = ramp.s - 3
      car.d = 0
      car.v = 45
      let tookOff = false, maxHeight = 0, landed = false
      for (let i = 0; i < 240; i++) {
        car.update(1/60, { steer: 0, throttle: 1, brake: 0 }, road, 8)
        maxHeight = Math.max(maxHeight, car.height)
        tookOff ||= car.airborne
        if (tookOff && !car.airborne) { landed = true; break }
      }
      assert(tookOff && landed, `${kind} must complete a jump`)
      assert(maxHeight > 4, `${kind} must rise above the ramp`)
      assert.equal(car.height, 0)
    }
  } finally { engine.dispose() }
  const ordinary = world()
  try {
    ordinary.road.generateTo(6000)
    assert(ordinary.road.samples.every(p => p.ramp === undefined))
  } finally { ordinary.engine.dispose() }
})

test('boost pads use both lanes', () => {
  const { engine, road } = world({ crazy: true })
  try {
    road.generateTo(30000)
    const lanes = new Set(road.samples.filter(p => p.feature === 'boost').map(p => p.lane))
    assert.deepEqual([...lanes].sort(), [-1, 1])
  } finally { engine.dispose() }
})

test('checkpoint gates stand clear of loops', async () => {
  const { Checkpoints } = await server.ssrLoadModule('/src/game/Checkpoints.ts')
  const { engine, road } = world({ crazy: true })
  try {
    const clear = s => Checkpoints.prototype.clear.call({ road }, s)
    road.generateTo(30000)
    // The parts of loops low enough to hit a gate (posts and banner reach ~9.6 m).
    const low = road.samples.filter(p => p.feature === 'loop' && p.pos.y < 10.5)
    assert(low.length)
    const half = 8 + 1.1 + 0.5 // as Checkpoints, for a roadside limit of 8
    for (let s = 1000; s < 28000; s += 37) {
      const f = road.frameAt(clear(s))
      for (const q of low) {
        // Horizontal distance from the loop's centre line to the gate, which spans the road at f.
        const dx = q.pos.x - f.pos.x, dz = q.pos.z - f.pos.z
        const along = dx * f.right.x + dz * f.right.z
        const across = Math.abs(dx * f.tangent.x + dz * f.tangent.z)
        const gap = Math.abs(along) <= half ? across : Math.hypot(across, Math.abs(along) - half)
        assert(gap > HALF_WIDTH, `gate at ${s} is ${gap.toFixed(1)} m from a loop`)
      }
    }
  } finally { engine.dispose() }
})

test('countryside scenery stays off the road around loops', async () => {
  const { Countryside } = await server.ssrLoadModule('/src/world/Countryside.ts')
  const engine = new NullEngine()
  const scene = new Scene(engine)
  const env = new Countryside()
  env.setup(scene)
  const verts = []
  const decorate = env.decorate.bind(env)
  env.decorate = (section, strips) => {
    const from = strips.indices.length
    decorate(section, strips)
    for (const k of strips.indices.slice(from)) verts.push(strips.positions.slice(3 * k, 3 * k + 3))
  }
  try {
    const road = new Road(scene, env, 2, { crazy: true, junctions: false })
    for (let s = 0; s < 3000; s += 30) road.update(s, road.frameAt(s).pos, Infinity)
    assert(road.samples.some(p => p.feature === 'loop'))
    const cell = (x, z) => `${Math.floor(x / 6)},${Math.floor(z / 6)}`
    const grid = new Map()
    for (const p of road.samples) if (p.up.y > 0.8) grid.set(cell(p.pos.x, p.pos.z), [...(grid.get(cell(p.pos.x, p.pos.z)) ?? []), p])
    const near = (x, z) => [-6, 0, 6].flatMap(i => [-6, 0, 6].flatMap(j => grid.get(cell(x + i, z + j)) ?? []))
    // A scenery vertex 5 cm to 4 m above the drivable surface of the road is something you'd drive through.
    const onRoad = verts.filter(([x, y, z]) => near(x, z).some(p => {
      const dx = x - p.pos.x, dz = z - p.pos.z, dy = y - p.pos.y - (p.ramp ?? 0)
      return Math.abs(dx * p.tangent.x + dz * p.tangent.z) < 1.5 && Math.abs(dx * p.right.x + dz * p.right.z) < HALF_WIDTH - 0.3 && dy > 0.05 && dy < 4
    }))
    assert.equal(onRoad.length, 0)
  } finally { engine.dispose() }
})

test('a resampled circuit ramp launches the car and lets it land', () => {
  const { engine, scene, road } = world({ circuit: circuitSamples(presetCells(0, true)) })
  try {
    const ramp = road.samples.find(p => p.ramp > 0)
    const car = new Car(scene, 'sports')
    car.s = ramp.s - 6
    car.d = 0
    car.v = 45
    let tookOff = false, landed = false
    for (let i = 0; i < 240; i++) {
      car.update(1/60, { steer: 0, throttle: 1, brake: 0 }, road, 8)
      tookOff ||= car.airborne
      if (tookOff && !car.airborne) { landed = true; break }
    }
    assert(tookOff && landed)
    assert.equal(car.height, 0)
  } finally { engine.dispose() }
})

test('saved custom tracks retain jumps and older loop-only saves still load', () => {
  const previous = globalThis.localStorage
  let stored
  globalThis.localStorage = { getItem: () => JSON.stringify(stored) }
  try {
    const cells = presetCells(0, true)
    stored = { closed: true, path: cells.map(c => [c.x, c.y, c.loop ? 1 : 0, c.jump ? 1 : 0]) }
    assert(savedTrack(true).some(c => c.jump))
    assert(savedTrack(true).some(c => c.loop))
    assert(savedTrack(false).every(c => !c.loop && !c.jump))
    stored.path = stored.path.map(([x, y, loop]) => [x, y, loop])
    assert(savedTrack(true).some(c => c.loop))
    assert(savedTrack(true).every(c => !c.jump))
  } finally {
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})

test('Ghost mode passes through traffic until it expires while barriers remain active', () => {
  const { engine, scene, road } = world()
  try {
    const car = new Car(scene, 'sports')
    car.s = 100
    car.d = -3.5
    car.v = 35
    car.refresh(road)
    const traffic = new Traffic(scene, road, car)
    const vehicle = traffic.pool[0]
    Object.assign(vehicle, { active: true, s: car.s + car.extentS + vehicle.len - 0.1, d: car.d, v: 12, dir: 1, shove: 0, cooldown: 0 })
    traffic.place(vehicle, 0)
    car.ghost = 2
    const before = [car.s, car.d, car.v]
    traffic.bump(vehicle, car, 0.016)
    assert.deepEqual([car.s, car.d, car.v], before)
    car.ghost = 0.01
    car.update(0.02, { steer: 0, throttle: 0, brake: 0 }, road, 8)
    assert.equal(car.ghost, 0)
    traffic.bump(vehicle, car, 0.016)
    assert(car.hit > 0, 'traffic collision did not return after Ghost expired')
    assert(car.model.root.getChildMeshes().every(m => m.visibility === 1))
    car.ghost = 1
    car.d = 12
    car.phi = car.psi = Math.PI / 2
    car.v = 35
    car.hit = 0
    car.update(0.016, { steer: 0, throttle: 0, brake: 0 }, road, 8)
    assert(car.d < 9, 'Ghost mode must stay inside the roadside barrier')
    assert(car.hit > 0, 'barrier impacts must still count during Ghost mode')
    car.takeDamage(car.hit)
    assert(car.damage > 0, 'Ghost mode must not prevent barrier damage')
    assert(car.model.root.getChildMeshes().every(m => m.visibility === 0.4))
    car.ghost = 0
    car.update(0, { steer: 0, throttle: 0, brake: 0 }, road, 8)
    assert(car.d < 9, 'barrier collision did not return')
  } finally { engine.dispose() }
})

test('Ghost mode passes through race opponents without moving either car', () => {
  const { engine, scene, road } = world({ circuit: circuitSamples(DEMO) })
  try {
    const car = new Car(scene, 'sports')
    const race = new Race(scene, road, car, { laps: 3, opponents: 1, limit: 8 })
    const rival = race.cars.find(c => c !== car)
    car.s = 100
    rival.s = 100 + car.extentS + rival.extentS - 0.1
    car.d = rival.d = -3.5
    car.v = 35
    rival.v = 10
    car.refresh(road)
    rival.refresh(road)
    car.ghost = 1
    const before = [car.s, rival.s, car.v, rival.v]
    race.contacts()
    assert.deepEqual([car.s, rival.s, car.v, rival.v], before)
    car.ghost = 0
    race.contacts()
    assert(car.hit > 0)
  } finally { engine.dispose() }
})

test('Crazy mode spawns Ghost pickups without increasing pickup density', () => {
  const { engine, road } = world({ crazy: true, damage: true })
  try {
    const found = new Map()
    for (let s = 0; s < 7200; s += 120) {
      road.update(s, undefined, Infinity)
      for (const section of road.active.sections.values()) for (const p of section.pickups) found.set(section.index, p.kind)
    }
    assert([...found.values()].includes('ghost'))
    assert([...found.values()].includes('boost'))
    assert([...found.values()].includes('repair'))
    assert(found.size < 35)
  } finally { engine.dispose() }
})

test('snow coats existing and streamed foliage while keeping vehicles and water unchanged', async () => {
  const { engine, scene } = world()
  try {
    const tree = () => makeProp(scene, 'oak', [[MeshBuilder.CreateBox('foliage', { size: 2 }, scene), new Color3(0.1, 0.6, 0.2)]])
    const existing = tree()
    new SnowCover(scene)
    const streamed = tree()
    const car = tree()
    car.parent = new TransformNode('vehicle', scene)
    const originalCar = [...car.getVerticesData(VertexBuffer.ColorKind)]
    const water = makeProp(scene, 'water', [[MeshBuilder.CreateGround('waterPlane', { width: 2, height: 2 }, scene), new Color3(0.1, 0.4, 0.8)]])
    const originalWater = [...water.getVerticesData(VertexBuffer.ColorKind)]
    // Babylon announces newly added meshes on its next task, after their geometry is ready.
    await new Promise(resolve => scene.onNewMeshAddedObservable.add(mesh => { if (mesh === streamed) resolve() }))
    scene.onBeforeRenderObservable.notifyObservers(scene)
    for (const mesh of [existing, streamed]) {
      const colors = mesh.getVerticesData(VertexBuffer.ColorKind)
      const normals = mesh.getVerticesData(VertexBuffer.NormalKind)
      let white = 0, green = 0
      for (let v = 0; v < mesh.getTotalVertices(); v++) {
        if (normals[v * 3 + 1] > 0.9 && colors[v * 4] > 0.8) white++
        if (normals[v * 3 + 1] < -0.9 && colors[v * 4 + 1] < 0.7) green++
      }
      assert(white > 0 && green > 0, 'snow should settle on upper faces')
    }
    assert.deepEqual([...car.getVerticesData(VertexBuffer.ColorKind)], originalCar)
    assert.deepEqual([...water.getVerticesData(VertexBuffer.ColorKind)], originalWater)
  } finally { engine.dispose() }
})
