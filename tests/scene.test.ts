import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { component, compileGame, entity, game, ref } from '../packages/engine/src/composition'
import { expose, signal } from '../packages/engine/src/signals'
import { range } from '../packages/engine/src/units'
import { model, box } from '../packages/engine/src/modeling'
import { orthographic, perspective } from '../packages/engine/src/projection'
import {
  camera,
  compileScene,
  compileSceneResult,
  createSceneState,
  directional,
  drive,
  geometry,
  group,
  instances,
  material,
  mesh,
  scene,
  sceneResult,
  shader,
  pbr,
  uniform,
  timeUniform,
  signalUniform,
  textureUniform,
  texture,
} from '../packages/engine/src/scene'
import { mountScene, mountSceneResult, type GLSLProgram } from '../packages/scene/src/scene'
import type { Result } from '../packages/engine/src/result'

function rejected(result: Result<unknown>, code: string, path?: (string | number)[]) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
  if (path) assert.deepEqual(result.error.path, path)
}
const parts = scene(geometry('brick', model(box())), material('clay', { shading: 'lambert' }))
const wall = scene(
  mesh('front', 'brick', 'clay', { parent: 'gate', position: [1, 0, 0] }),
  group('gate', { position: [3, 0, 0], scale: [2, 2, 2] }),
)

test('a nested scene round-trips, links forward references, retains declaration order and isolates instances', () => {
  const input = scene(wall, parts)
  const combined = sceneResult(sceneResult(wall), parts)
  assert.ok(combined.ok)
  const plan = compileScene(JSON.parse(JSON.stringify(input)))
  assert.deepEqual(plan.ir, input)
  assert.ok(Object.isFrozen(plan.ir.parts))
  assert.deepEqual(
    plan.nodes.map((row) => row.item.id),
    ['front', 'gate'],
  )
  assert.deepEqual(plan.order, [1, 0])
  const a = createSceneState(plan),
    b = createSceneState(plan)
  a.pose('gate').x = 20
  assert.equal(b.pose('gate').x, 3)
  a.pose('gate').sx = 0
  assert.throws(() => a.validate(), /scene.pose/)
  assert.throws(() => a.pose('unknown'), /scene.node/)
  assert.throws(() => a.batch('front'), /scene.batch/)
})

test('compiler points to broken links, cycles, incompatible assets, depth and budget before mounting', () => {
  rejected(compileSceneResult(scene(wall, wall, parts)), 'scene.duplicateNode', [
    'parts',
    1,
    'parts',
    0,
    'id',
  ])
  rejected(compileSceneResult(scene(parts, texture('brick'))), 'scene.duplicateAsset')
  rejected(compileSceneResult(scene(parts, mesh('a', 'brick', 'brick'))), 'scene.material')
  rejected(compileSceneResult(scene(parts, mesh('a', 'absent', 'clay'))), 'scene.geometry')
  rejected(compileSceneResult(scene(group('a', { parent: 'b' }))), 'scene.parent', [
    'parts',
    0,
    'parent',
  ])
  rejected(
    compileSceneResult(scene(group('a', { parent: 'b' }), group('b', { parent: 'a' }))),
    'scene.cycle',
  )
  rejected(
    compileSceneResult(
      scene(Array.from({ length: 130 }, (_, i) => group('g' + i, i ? { parent: 'g' + (i - 1) } : {}))),
    ),
    'scene.depth',
  )
  rejected(
    compileSceneResult(
      scene(parts, instances('a', 'brick', 'clay', 1000000), instances('b', 'brick', 'clay', 1)),
    ),
    'scene.capacity',
  )
  rejected(
    compileSceneResult(scene(material('stone', { shading: 'unlit', map: 'missing' }))),
    'scene.texture',
  )
  rejected(
    compileSceneResult(scene(directional('sun', { color: '#ffffff', intensity: 1, target: 'sun' }))),
    'scene.target',
  )
  assert.equal(compileSceneResult(scene(camera('eye', perspective(45), { near: 0, far: 10 }))).ok, false)
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  rejected(compileSceneResult(cyclic), 'declaration.cycle')
})

test('published game signals drive poses atomically, with unit, range and writer checks', () => {
  const east = signal(ref('Town', 'east'), range('m', -10, 10), 'simulation')
  const visible = signal(ref('Town', 'open'), range('normalized', 0, 1), 'simulation')
  const town = entity('Town', component('east', 4), component('open', 0))
  const sim = compileGame(game(expose(town, east, visible)))
  const link = drive('gate', 'x', east)
  const source = scene(group('gate'), link, drive('gate', 'visible', visible))
  rejected(compileSceneResult(source), 'scene.gameRequired')
  rejected(compileSceneResult(source, compileGame(game(town))), 'signal.unpublished')
  rejected(compileSceneResult(scene(source, link), sim), 'scene.writer')
  rejected(compileSceneResult(scene(group('gate'), { ...link, channel: 'ry' }), sim), 'scene.channel')
  const plan = compileScene(source, sim)
  assert.deepEqual(plan.reads, ['Town.east', 'Town.open'])
  const state = createSceneState(plan)
  state.sample(sim.create())
  assert.equal(state.pose('gate').x, 4)
  assert.equal(state.pose('gate').visible, false)
  const result = state.trySample({ read: (r) => (r.component === 'east' ? 5 : 2) })
  rejected(result, 'signal.outOfRange')
  assert.equal(state.pose('gate').x, 4)
  assert.equal(state.pose('gate').visible, false)
})

test('instance limits are explicit, truncation is observable, and uploads follow revisions', () => {
  const plan = compileScene(
    scene(
      parts,
      instances('a', 'brick', 'clay', 1),
      instances('b', 'brick', 'clay', 1, { colors: true, overflow: 'truncate', order: 'YXZ' }),
    ),
  )
  const stage = mountScene(plan)
  try {
    const a = stage.state.batch('a'),
      b = stage.state.batch('b')
    assert.throws(() => a.push(NaN, 0, 0), /scene.transform/)
    assert.throws(() => b.push(0, 0, 0, 1, 1, 1, 0, 0, 0, 'bad'), /scene.color/)
    assert.equal(b.count, 0)
    a.push(1, 2, 3)
    assert.throws(() => a.push(1, 2, 3), /scene.overflow/)
    assert.equal(b.push(2, 3, 4, 1, 2, 3, 0.4, 0.5, 0.6, '#ff0000'), true)
    assert.equal(b.push(1, 2, 3), false)
    assert.equal(b.dropped, 1)
    stage.sync()
    const obj = stage.object('b')
    assert.ok(obj instanceof T.InstancedMesh)
    assert.equal(obj.count, 1)
    const matrix = new T.Matrix4().compose(
      new T.Vector3(2, 3, 4),
      new T.Quaternion().setFromEuler(new T.Euler(0.4, 0.5, 0.6, 'YXZ')),
      new T.Vector3(1, 2, 3),
    )
    assert.deepEqual(obj.instanceMatrix.array, new Float32Array(matrix.elements))
    assert.deepEqual(obj.instanceColor?.array, new Float32Array([1, 0, 0]))
    const version = obj.instanceMatrix.version
    stage.sync()
    assert.equal(obj.instanceMatrix.version, version)
    b.clear()
    stage.sync()
    assert.equal(b.dropped, 0)
    assert.equal(obj.count, 0)
  } finally {
    stage.dispose()
  }
})

test('the adapter resolves the hierarchy, lenses and shadows and releases shared resources once', () => {
  const stage = mountScene(
    compileScene(
      scene(
        wall,
        parts,
        mesh('back', 'brick', 'clay'),
        camera('eye', orthographic(12), { near: 0, far: 10 }),
        camera('zoom', perspective(60), { near: 1, far: 10 }),
        directional('sun', {
          position: [3, 5, 4],
          target: 'gate',
          color: '#fffabc',
          intensity: 1.1,
          shadow: { width: 30, height: 20, near: 1, far: 100, resolution: 512 },
        }),
      ),
    ),
  )
  stage.sync()
  const front = stage.object('front'),
    back = stage.object('back'),
    lamp = stage.object('sun')
  assert.ok(front instanceof T.Mesh && back instanceof T.Mesh && lamp instanceof T.DirectionalLight)
  assert.equal(lamp.target, stage.object('gate'))
  assert.equal(lamp.shadow.camera.right, 15)
  assert.equal(lamp.shadow.mapSize.y, 512)
  assert.ok(stage.object('eye') instanceof T.OrthographicCamera)
  assert.ok(stage.object('zoom') instanceof T.PerspectiveCamera)
  assert.equal(front.getWorldPosition(new T.Vector3()).x, 5)
  assert.equal(front.geometry, back.geometry)
  assert.equal(front.material, back.material)
  let releases = 0
  for (const asset of [front.geometry, front.material])
    asset.addEventListener('dispose', () => releases++)
  stage.dispose()
  stage.dispose()
  assert.equal(releases, 2)
  assert.equal(stage.scene.children.length, 0)
  assert.throws(() => stage.sync(), /scene.closed/)
})

test('host supplies named data separately from JSON and keeps ownership of borrowed attributes', () => {
  const plan = compileScene(
    scene(
      geometry('face', undefined, { flipV: true }),
      texture('pattern'),
      material('fabric', { shading: 'unlit', extension: 'weave', textures: ['pattern'] }),
      mesh('flag', 'face', 'fabric'),
    ),
  )
  rejected(mountSceneResult(plan), 'scene.asset', ['parts', 0])
  const data = { position: new Float32Array(9), normal: new Float32Array(9), uv: new Float32Array(6) }
  const sourceGeometry = new Map([['face', data]])
  const pixels = { width: 1, height: 1, data: new Uint8Array(4) }
  const textures = new Map([['pattern', pixels]])
  rejected(mountSceneResult(plan, { geometry: sourceGeometry, textures }), 'scene.asset', [
    'parts',
    2,
    'extension',
  ])
  rejected(
    mountSceneResult(plan, {
      geometry: sourceGeometry,
      textures: new Map([['pattern', { ...pixels, height: 2 }]]),
    }),
    'scene.pixels',
  )
  const stage = mountScene(plan, {
    geometry: sourceGeometry,
    textures,
    extensions: new Map([['weave', () => {}]]),
  })
  const flag = stage.object('flag')
  assert.ok(flag instanceof T.Mesh)
  assert.equal(flag.geometry.getAttribute('uv').getY(0), 1)
  stage.dispose()
  assert.equal(data.uv[1], 0)
})

test('shader links survive JSON, share pose observations, and publish one snapshot or none', () => {
  const x = signal(ref('Boat', 'x'), range('m', -10, 10), 'simulation')
  const z = signal(ref('Boat', 'z'), range('m', -10, 10), 'simulation')
  const sim = compileGame(game(expose(entity('Boat', component('x', 1), component('z', 2)), x, z)))
  const waves = shader(
    'waves',
    'ripple',
    timeUniform('t'),
    signalUniform('center', 'm', x, z),
    uniform('axis', 0, 1, 0),
  )
  const input = scene(
    group('boat'),
    drive('boat', 'x', x),
    scene(waves),
    pbr('water', { shader: 'waves', roughness: 0.3 }),
  )
  const plan = compileScene(JSON.parse(JSON.stringify(input)), sim)
  assert.deepEqual(plan.ir, input)
  assert.deepEqual(plan.reads, ['Boat.x', 'Boat.z'])
  assert.equal(plan.observations.length, 2)
  const state = createSceneState(plan)
  let reads = 0
  state.sample(
    {
      read: (ref) => {
        reads++
        return ref.component === 'x' ? 4 : 6
      },
    },
    1.25,
  )
  assert.equal(reads, 2)
  assert.equal(state.pose('boat').x, 4)
  assert.deepEqual(
    state.uniforms.map((a) => [...a]),
    [[1.25], [4, 6], [0, 1, 0]],
  )
  rejected(state.trySample(sim.create()), 'scene.time')
  rejected(state.trySample(sim.create(), -1), 'scene.time')
  rejected(state.trySample({ read: (ref) => (ref.component === 'x' ? 3 : 25) }, 2), 'signal.outOfRange')
  assert.equal(state.pose('boat').x, 4)
  assert.deepEqual(
    state.uniforms.map((a) => [...a]),
    [[1.25], [4, 6], [0, 1, 0]],
  )
  const other = createSceneState(plan)
  other.sample(sim.create(), 0)
  assert.deepEqual([...other.uniforms[1]], [1, 2])
  assert.deepEqual([...state.uniforms[1]], [4, 6])
  const wrong = structuredClone(input)
  const nested = wrong.parts[2]
  assert.ok(nested.kind === 'scene3d' && nested.parts[0].kind === 'shader')
  const u = nested.parts[0].uniforms[1]
  assert.ok(u.kind === 'signals')
  u.unit = 'cm'
  rejected(compileSceneResult(wrong, sim), 'scene.uniformUnit', [
    'parts',
    2,
    'parts',
    0,
    'uniforms',
    1,
    'signals',
    0,
  ])
  const otherZ = signal(ref('Boat', 'z'), range('m', -10, 10), 'render')
  const mismatch = compileGame(
    game(expose(entity('Boat', component('x', 1), component('z', 2)), x, otherZ)),
  )
  rejected(
    compileSceneResult(scene(shader('w', 'ripple', signalUniform('center', 'm', x, otherZ))), mismatch),
    'scene.uniformClock',
  )
})
test('shader declarations reject ambiguous bindings and missing dependencies', () => {
  rejected(
    compileSceneResult(scene(shader('a', 'pulse', uniform('x', 1), timeUniform('x')))),
    'scene.duplicateUniform',
  )
  rejected(
    compileSceneResult(scene(shader('a', 'pulse', textureUniform('field', 'absent')))),
    'scene.texture',
  )
  rejected(compileSceneResult(scene(shader('a', 'pulse', uniform('x', 1e80)))), 'scene.uniformRange')
  rejected(compileSceneResult(scene(pbr('leaf', { shader: 'absent' }))), 'scene.shader')
  rejected(compileSceneResult(scene(material('fire', { shading: 'custom' }))), 'scene.shader')
  rejected(
    compileSceneResult(scene(shader('a', 'pulse'), pbr('leaf', { shader: 'a', extension: 'old' }))),
    'scene.extension',
  )
  rejected(
    compileSceneResult(scene(material('leaf', { shading: 'lambert', metalness: 0.4 }))),
    'scene.pbr',
  )
  rejected(compileSceneResult(scene(pbr('leaf', { aoMap: 'missing' }))), 'scene.texture')
  rejected(
    compileSceneResult(
      scene(texture('rgb', 'linear', 'linear', 'srgb'), pbr('leaf', { roughnessMap: 'rgb' })),
    ),
    'scene.linearMap',
  )
  assert.equal(sceneResult(pbr('leaf', { metalness: 1.1 })).ok, false)
})
test('WebGL registration checks each implementation, signature and surface compatibility', () => {
  const plan = compileScene(
    scene(shader('wave', 'water', timeUniform('elapsed')), pbr('sea', { shader: 'wave' })),
  )
  const code = {
    kind: 'surface',
    inputs: { elapsed: 'float' },
    vertex: 'transformed.x+=elapsed;',
  } as const
  const mount = (program: GLSLProgram) =>
    mountSceneResult(plan, { shaders: new Map([['water', program]]) })
  rejected(mountSceneResult(plan), 'scene.program', ['parts', 0, 'program'])
  rejected(mount({ ...code, inputs: { elapsed: 'vec2' } }), 'scene.uniformType')
  rejected(mount({ ...code, inputs: { elapsed: 'float', other: 'vec3' } }), 'scene.uniformMissing')
  rejected(mount({ ...code, vertex: ' ' }), 'scene.source')
  rejected(mount({ ...code, kind: 'program', fragment: 'void main() {}' }), 'scene.shaderKind')
  const unlit = compileScene(
    scene(shader('a', 'glow'), material('test', { shading: 'unlit', shader: 'a' })),
  )
  rejected(
    mountSceneResult(unlit, {
      shaders: new Map([['glow', { kind: 'surface', inputs: {}, normal: 'normal.x=0.;' }]]),
    }),
    'scene.shaderKind',
  )
})
test('custom GLSL materials keep separate live bindings to one program across materials and mounts', () => {
  const plan = compileScene(
    scene(
      geometry('unit', model(box())),
      texture('stamp'),
      ['left', 'right'].flatMap((id, i) => [
        shader(
          id + 'Paint',
          'paint',
          timeUniform('elapsed'),
          uniform('ink', i, 1, 0),
          textureUniform('image', 'stamp'),
        ),
        material(id, { shading: 'custom', shader: id + 'Paint' }),
        mesh(id, 'unit', id),
      ]),
    ),
  )
  const code: GLSLProgram = {
    kind: 'program',
    inputs: { elapsed: 'float', ink: 'vec3', image: 'sampler2D' },
    vertex: 'void main(){gl_Position=vec4(position,1.);}',
    fragment: 'void main(){gl_FragColor=vec4(ink,1.);}',
  }
  const assets = {
    shaders: new Map([['paint', code]]),
    textures: new Map([['stamp', { width: 1, height: 1, data: new Uint8Array(4) }]]),
  }
  const a = mountScene(plan, assets),
    b = mountScene(plan, assets)
  try {
    a.sync(undefined, 1)
    b.sync(undefined, 4)
    const get = (stage: typeof a, id: string) => {
      const mesh = stage.object(id)
      assert.ok(mesh instanceof T.Mesh && mesh.material instanceof T.ShaderMaterial)
      return mesh.material as T.ShaderMaterial
    }
    const left = get(a, 'left'),
      right = get(a, 'right')
    assert.match(left.vertexShader, /uniform float elapsed;/)
    assert.match(left.fragmentShader, /uniform sampler2D image;/)
    assert.deepEqual([...left.uniforms.ink.value], [0, 1, 0])
    assert.deepEqual([...right.uniforms.ink.value], [1, 1, 0])
    assert.equal(left.uniforms.image.value, right.uniforms.image.value)
    assert.notEqual(left.uniforms.image.value, get(b, 'left').uniforms.image.value)
    a.sync(undefined, 2)
    assert.equal(left.uniforms.elapsed.value, 2)
    assert.equal(get(b, 'left').uniforms.elapsed.value, 4)
  } finally {
    a.dispose()
    b.dispose()
  }
})
test('PBR shares packed linear maps, decodes sRGB base color and frees textures once', () => {
  const plan = compileScene(
    scene(
      texture('tint', 'linear', 'linear', 'srgb'),
      texture('orm'),
      texture('detail'),
      geometry('gem', model(box())),
      mesh('piece', 'gem', 'lacquer'),
      pbr('lacquer', {
        map: 'tint',
        metalness: 0.75,
        roughness: 0.45,
        aoMap: 'orm',
        aoIntensity: 0.6,
        roughnessMap: 'orm',
        metalnessMap: 'orm',
        normalMap: 'detail',
        normalScale: [1, -1],
        emissive: '#ff0000',
        emissiveIntensity: 2,
        emissiveMap: 'tint',
      }),
    ),
  )
  const pixels = { width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]) }
  const stage = mountScene(plan, {
    textures: new Map([
      ['tint', pixels],
      ['orm', pixels],
      ['detail', pixels],
    ]),
  })
  const obj = stage.object('piece')
  assert.ok(obj instanceof T.Mesh && obj.material instanceof T.MeshStandardMaterial)
  const m = obj.material as T.MeshStandardMaterial
  assert.equal(m.roughness, 0.45)
  assert.equal(m.metalness, 0.75)
  assert.equal(m.roughnessMap, m.metalnessMap)
  assert.equal(m.aoMap, m.metalnessMap)
  assert.equal(m.aoMapIntensity, 0.6)
  assert.equal(m.aoMap?.colorSpace, T.NoColorSpace)
  assert.equal(m.map?.colorSpace, T.SRGBColorSpace)
  assert.equal(m.map, m.emissiveMap)
  assert.equal(m.emissiveIntensity, 2)
  assert.deepEqual(m.normalScale.toArray(), [1, -1])
  let releases = 0
  m.aoMap!.addEventListener('dispose', () => releases++)
  stage.dispose()
  assert.equal(releases, 1)
})
