/**
 * Draw a compiled scene declaration with WebGL and Three.js.
 * @module
 */
import * as T from 'three'
import { createSceneState, pbrMaps, type ScenePlan, type SceneReader } from '../../engine/src/scene'
import { compileProjection, type Projection } from '../../engine/src/projection'
import { attempt, EngineFault, issue, type SourcePath } from '../../engine/src/result'
import { modelGeometry } from './modeling'
export { modelScene } from './modeling'
import { createCamera, applyProjection, type ViewCamera } from './camera'
import { linkPrograms, type GLSLProgram } from './scene-shader'
export type { GLSLProgram } from './scene-shader'
import { compileGraph } from './render-graph'

/** Texture pixels as RGBA bytes, row by row. */
export type Pixels = { width: number; height: number; data: Uint8Array }
export type Triangles = {
  position: Float32Array
  normal: Float32Array
  color?: Float32Array
  uv?: Float32Array
}
type Shader = Parameters<T.Material['onBeforeCompile']>[0]
export type MaterialExtension = (
  shader: Pick<Shader, 'uniforms' | 'vertexShader' | 'fragmentShader'>,
  textures: Readonly<Record<string, T.Texture>>,
) => void
export type SceneAssets = {
  geometry?: ReadonlyMap<string, Triangles>
  textures?: ReadonlyMap<string, Pixels>
  shaders?: ReadonlyMap<string, GLSLProgram>
  extensions?: ReadonlyMap<string, MaterialExtension>
}
function fail(id: string, path: SourcePath, code = 'asset'): never {
  throw new EngineFault(issue('scene.' + code, { phase: 'effect', path, context: { id } }))
}
function load<T>(sources: ReadonlyMap<string, T> | undefined, id: string, path: SourcePath): T {
  return sources?.get(id) ?? fail(id, path)
}

/** Borrow host data, own only the Three resources created by this stage. */
export function mountScene(plan: ScenePlan, assets: SceneAssets = {}) {
  const state = createSceneState(plan)
  const scene = new T.Scene()
  const geometry = new Map<string, T.BufferGeometry>(),
    textures = new Map<string, T.Texture>(),
    materials = new Map<string, T.Material>()
  const objects: T.Object3D[] = [],
    uploads: (() => void)[] = []
  const dummy = new T.Object3D(),
    tint = new T.Color()
  const owned = new Set<{ dispose(): void }>()
  let closed = false
  function own<T extends { dispose(): void }>(item: T): T {
    owned.add(item)
    return item
  }
  function dispose() {
    if (closed) return
    closed = true
    scene.clear()
    const errors: unknown[] = []
    for (const item of [...owned].reverse()) {
      try {
        item.dispose()
      } catch (e) {
        errors.push(e)
      }
    }
    owned.clear()
    objects.length = uploads.length = 0
    geometry.clear()
    textures.clear()
    materials.clear()
    if (errors.length) throw new AggregateError(errors, 'scene.dispose')
  }
  function check() {
    if (closed) throw new EngineFault(issue('scene.closed', { phase: 'effect' }))
  }
  function object(id: string) {
    check()
    return objects[plan.slot(id) ?? fail(id, [], 'node')]
  }
  function mount() {
    if (plan.background) scene.background = new T.Color(plan.background)
    for (const { item, source, model } of plan.resources) {
      const { id } = item
      if (item.kind === 'texture') {
        const { data, width, height } = load(assets.textures, id, source)
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width <= 0 ||
          height <= 0 ||
          !(data instanceof Uint8Array) ||
          data.length !== width * height * 4
        )
          fail(id, source, 'pixels')
        const tex = own(new T.DataTexture(data, width, height))
        if (item.colorSpace === 'srgb') tex.colorSpace = T.SRGBColorSpace
        tex.minFilter = item.filter === 'linear' ? T.LinearFilter : T.NearestFilter
        tex.magFilter = (item.magFilter ?? item.filter) === 'linear' ? T.LinearFilter : T.NearestFilter
        tex.needsUpdate = true
        textures.set(id, tex)
      } else if (item.kind === 'geometry') {
        const geo = own(model ? modelGeometry(model) : new T.BufferGeometry())
        if (!model) {
          const data = load(assets.geometry, id, source)
          if (!data.position?.length || data.position.length % 9 || !data.normal)
            fail(id, source, 'triangles')
          for (const key of ['position', 'normal', 'color', 'uv'] as const) {
            const attr = data[key],
              size = key === 'uv' ? 2 : 3
            if (!attr) continue
            if (
              !(attr instanceof Float32Array) ||
              attr.length !== (data.position.length / 3) * size ||
              !attr.every(Number.isFinite)
            )
              fail(id, source, 'triangles')
            geo.setAttribute(
              key,
              new T.BufferAttribute(item.flipV && key === 'uv' ? attr.slice() : attr, size),
            )
          }
        }
        if (item.flipV) {
          const uv = geo.getAttribute('uv')
          if (!uv) fail(id, source, 'uv')
          for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
        }
        geometry.set(id, geo)
      }
    }
    const shaders = linkPrograms(state, assets.shaders, textures)
    const map = (id?: string) => (id ? textures.get(id)! : null)
    const needsUV = new Set<string>()
    for (const { item, source } of plan.resources) {
      if (item.kind !== 'material') continue
      const surface = {
        vertexColors: !!item.vertexColors,
        transparent: item.blending ? item.blending !== 'opaque' : (item.opacity ?? 1) < 1,
        depthWrite: item.depthWrite ?? true,
        blending: item.blending === 'additive' ? T.AdditiveBlending : T.NormalBlending,
        side: item.doubleSided ? T.DoubleSide : T.FrontSide,
      } as const
      const params = {
        ...surface,
        color: item.color ?? '#ffffff',
        map: map(item.map),
        opacity: item.opacity ?? 1,
      }
      const lit = { ...params, emissive: item.emissive ?? (item.emissiveMap ? '#ffffff' : '#000000') }
      const shaderPath = [...source, 'shader']
      let mat: T.Material
      switch (item.shading) {
        case 'unlit':
          mat = own(new T.MeshBasicMaterial(params))
          break
        case 'lambert':
          mat = own(new T.MeshLambertMaterial(lit))
          break
        case 'custom':
          mat = own(new T.ShaderMaterial({ ...surface, ...shaders.program(item.shader!, shaderPath) }))
          break
        case 'pbr':
          mat = own(
            new T.MeshStandardMaterial({
              ...lit,
              metalness: item.metalness ?? (item.metalnessMap ? 1 : 0),
              roughness: item.roughness ?? 1,
              normalScale: new T.Vector2(...(item.normalScale ?? ([1, 1] as const))),
              aoMapIntensity: item.aoIntensity ?? 1,
              emissiveIntensity: item.emissiveIntensity ?? 1,
              emissiveMap: map(item.emissiveMap),
              normalMap: map(item.normalMap),
              aoMap: map(item.aoMap),
              metalnessMap: map(item.metalnessMap),
              roughnessMap: map(item.roughnessMap),
            }),
          )
          break
      }
      if (item.map || pbrMaps.some((key) => item[key])) needsUV.add(item.id)
      if (item.shader && item.shading !== 'custom') shaders.surface(item.shader, shaderPath, mat)
      if (item.extension) {
        const extend = load(assets.extensions, item.extension, [...source, 'extension'])
        const dependencies = Object.freeze(
          Object.fromEntries((item.textures ?? []).map((id) => [id, textures.get(id)!])),
        )
        mat.onBeforeCompile = (shader) => extend(shader, dependencies)
        mat.customProgramCacheKey = () => item.extension!
      }
      mat.name = item.id
      materials.set(item.id, mat)
    }
    for (const { item, source } of plan.nodes) {
      if (item.kind === 'mesh' || item.kind === 'instances') {
        const shape = geometry.get(item.geometry)!
        const paint = materials.get(item.material)!
        if (paint.vertexColors && !shape.hasAttribute('color'))
          fail(item.geometry, [...source, 'geometry'], 'vertexColors')
        if (needsUV.has(item.material) && !shape.hasAttribute('uv'))
          fail(item.geometry, [...source, 'geometry'], 'uv')
      }
      let obj: T.Object3D
      switch (item.kind) {
        case 'group':
          obj = new T.Group()
          break
        case 'camera':
          obj = createCamera(compileProjection(item.projection, 1, item))
          break
        case 'directional': {
          const lamp = new T.DirectionalLight(item.color, item.intensity)
          const shadow = item.shadow
          if (shadow) {
            own(lamp.shadow)
            lamp.castShadow = true
            const { width: w, height: h, near, far, resolution } = shadow
            lamp.shadow.mapSize.set(resolution, resolution)
            Object.assign(lamp.shadow.camera, {
              left: -w / 2,
              right: w / 2,
              top: h / 2,
              bottom: -h / 2,
              near,
              far,
            })
            lamp.shadow.camera.updateProjectionMatrix()
            lamp.shadow.bias = shadow.bias ?? 0
            lamp.shadow.radius = shadow.radius ?? 1
            lamp.shadow.normalBias = shadow.normalBias ?? 0
          }
          obj = lamp
          break
        }
        case 'hemisphere':
          obj = new T.HemisphereLight(item.color, item.ground, item.intensity)
          break
        case 'mesh':
          obj = new T.Mesh(geometry.get(item.geometry)!, materials.get(item.material)!)
          break
        case 'instances': {
          const mesh = own(
            new T.InstancedMesh(
              geometry.get(item.geometry)!,
              materials.get(item.material)!,
              item.capacity,
            ),
          )
          const buffer = state.batch(item.id)
          mesh.count = 0
          mesh.frustumCulled = false
          mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
          let revision = -1
          uploads.push(() => {
            if (revision === buffer.revision) return
            const a = buffer.transforms
            mesh.count = buffer.count
            for (let i = 0, j = 0; i < buffer.count; i++, j += 9) {
              dummy.position.fromArray(a, j)
              dummy.scale.fromArray(a, j + 3)
              dummy.rotation.set(a[j + 6], a[j + 7], a[j + 8], item.order ?? 'XYZ')
              dummy.updateMatrix()
              mesh.setMatrixAt(i, dummy.matrix)
              if (buffer.colors) mesh.setColorAt(i, tint.setHex(buffer.colors[i]))
            }
            mesh.instanceMatrix.needsUpdate = true
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
            revision = buffer.revision
          })
          obj = mesh
          break
        }
      }
      obj.name = item.id
      if (item.kind === 'mesh' || item.kind === 'instances') {
        obj.castShadow = !!item.castShadow
        obj.receiveShadow = !!item.receiveShadow
      }
      objects.push(obj)
    }
    for (const slot of plan.order) {
      const item = plan.nodes[slot].item
      const obj = objects[slot]
      if (item.kind === 'directional' && item.target)
        (obj as T.DirectionalLight).target = object(item.target)
      const parent = item.parent ? object(item.parent) : scene
      parent.add(obj)
    }
  }
  function sync(reader?: SceneReader, time?: number) {
    check()
    state.sample(reader, time)
    state.validate()
    for (let i = 0; i < objects.length; i++) {
      const p = state.poses[i],
        obj = objects[i]
      obj.position.set(p.x, p.y, p.z)
      obj.rotation.set(p.rx, p.ry, p.rz)
      obj.scale.set(p.sx, p.sy, p.sz)
      obj.visible = p.visible
    }
    for (const upload of uploads) upload()
  }
  try {
    mount()
  } catch (error) {
    dispose()
    throw error
  }
  return Object.freeze({ state, scene, object, sync, dispose })
}
export const mountSceneResult = (plan: ScenePlan, assets?: SceneAssets) =>
  attempt(() => mountScene(plan, assets), 'effect', 'scene.mount')

/** Draw a compiled scene on a canvas with WebGL 2. Call resize once before the first draw,
 * then write to `state` and draw each frame. */
export function webglScene(
  canvas: HTMLCanvasElement,
  plan: ScenePlan,
  cameraId: string,
  assets?: SceneAssets,
) {
  const slot = plan.slot(cameraId)
  const cameraNode = slot === undefined ? undefined : plan.nodes[slot].item
  if (cameraNode?.kind !== 'camera') fail(cameraId, [], 'camera')
  const lensNode = cameraNode
  const stage = mountScene(plan, assets)
  const camera = stage.object(cameraId) as ViewCamera
  let renderer: T.WebGLRenderer
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
  } catch (error) {
    stage.dispose()
    throw error
  }
  // WebGL links lazily on first draw. Surface driver failures through the
  // same error channel as missing programs and incompatible uniform sets.
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    const log = [
      gl.getShaderInfoLog(vertex),
      gl.getShaderInfoLog(fragment),
      gl.getProgramInfoLog(program),
    ]
      .filter(Boolean)
      .join('\n')
    const name = gl.getShaderSource(vertex)?.match(/#define SHADER_NAME ([a-zA-Z0-9_-]+)/)?.[1]
    const material = plan.resources.find((row) => row.item.kind === 'material' && row.item.id === name)
    throw new EngineFault(
      issue('scene.shaderCompile', {
        phase: 'effect',
        path: material?.source ?? [],
        message: log.slice(0, 4096),
      }),
    )
  }
  renderer.shadowMap.enabled = plan.nodes.some(({ item }) => item.kind === 'directional' && item.shadow)
  renderer.shadowMap.type = T.PCFShadowMap
  let closed = false,
    width = 1,
    height = 1
  function check() {
    if (closed) fail(cameraId, [], 'closed')
  }
  /** Match the canvas size in CSS pixels and the device pixel ratio. Pass a lens to change
   * the projection. */
  function resize(w: number, h: number, dpr = 1, lens: Projection = lensNode.projection) {
    check()
    if (![w, h, dpr].every((n) => Number.isFinite(n) && n > 0)) fail(cameraId, [], 'size')
    applyProjection(camera, compileProjection(lens, w / h, lensNode))
    width = w
    height = h
    renderer.setPixelRatio(dpr)
    renderer.setSize(w, h, false)
  }
  const graph = compileGraph<{ reader?: SceneReader; time?: number }>(
    [
      {
        name: 'upload',
        reads: ['state', 'time'],
        writes: ['buffers'],
        run: ({ reader, time }) => stage.sync(reader, time),
      },
      {
        name: 'draw',
        reads: ['buffers'],
        writes: ['color'],
        run: () => renderer.render(stage.scene, camera),
      },
    ],
    ['color'],
    { inputs: ['state', 'time'] },
  )
  const v = new T.Vector3()
  return Object.freeze({
    state: stage.state,
    resize,
    /** Draw the current state. Pass the running game when the scene is driven by its
     * signals. */
    draw(reader?: SceneReader, time?: number) {
      check()
      graph.run({ reader, time })
    },
    /** Where a world position appears, in CSS pixels from the top left. */
    screen(x: number, y: number, z: number) {
      check()
      v.set(x, y, z).project(camera)
      return { x: ((1 + v.x) * width) / 2, y: ((1 - v.y) * height) / 2 }
    },
    /** Free the GPU resources. The scene cannot be used afterwards. */
    dispose() {
      if (closed) return
      closed = true
      try {
        stage.dispose()
      } finally {
        renderer.dispose()
      }
    },
  })
}
