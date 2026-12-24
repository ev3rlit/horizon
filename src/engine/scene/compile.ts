import { executionOrder, DependencyCycle } from '../composition/graph.js'
import type { GamePlan } from '../composition/simulation.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { compileModelResult, type ModelPlan } from '../modeling/index.js'
import { compileProjectionResult } from '../projection.js'
import { attempt, EngineFault, issue, type SourcePath, type Result } from '../result.js'
import { observeSignal, type SignalObservation } from '../signals/observe.js'
import type { Uniform } from './shader.js'
import type { SignalPipeline } from '../signals/schema.js'
import { pbrMaps, sceneSchema, type Scene, type SceneLeaf, type SceneNode } from './schema.js'

type Row<T> = { item: T; source: SourcePath }
type Resource = Exclude<SceneLeaf, SceneNode | { kind: 'drive' | 'background' }>
type Link = Extract<SceneLeaf, { kind: 'drive' }>
type Input = Row<Link> & { slot: number; observer: SignalObservation; sample: number }
type UniformPlan = Row<Uniform> & { shader: string; width: number; samples: readonly number[] }
function fail(code: string, path: SourcePath, id?: string): never {
  throw new EngineFault(issue('scene.' + code, { phase: 'compile', path, context: id ? { id } : {} }))
}
function linked<T>(value: Result<T>, path: SourcePath): T {
  if (!value.ok) throw new EngineFault({ ...value.error, path: [...path, ...value.error.path] })
  return value.value
}

/** Link by name before creating a single host resource. Author order is retained
 * for drawing, while order contains the parent-before-child traversal. */
export function compileScene(source: unknown, game?: GamePlan) {
  checkTree(source)
  const ir = sceneSchema.parse(source)
  const nodes: Row<SceneNode>[] = [],
    resources: (Row<Resource> & { model?: ModelPlan })[] = [],
    inputs: Input[] = []
  const slots = new Map<string, number>(),
    assets = new Map<string, Resource['kind']>()
  const links: Row<Link>[] = []
  const dependencies = new Map<string, string[]>()
  let background: string | undefined,
    capacity = 0
  function visit(scene: Scene, path: SourcePath) {
    scene.parts.forEach((item, i) => {
      const source = [...path, 'parts', i]
      switch (item.kind) {
        case 'scene3d':
          return visit(item, source)
        case 'background':
          if (background) fail('background', source)
          background = item.color
          return
        case 'drive':
          links.push({ item, source })
          return
        case 'shader':
        case 'geometry':
        case 'texture':
        case 'material': {
          if (assets.has(item.id)) fail('duplicateAsset', [...source, 'id'], item.id)
          assets.set(item.id, item.kind)
          const model =
            item.kind === 'geometry' && item.model
              ? linked(compileModelResult(item.model), [...source, 'model'])
              : undefined
          resources.push({ item, source, ...(model && { model }) })
          return
        }
        default:
          if (slots.has(item.id)) fail('duplicateNode', [...source, 'id'], item.id)
          slots.set(item.id, nodes.length)
          dependencies.set(item.id, item.parent ? [item.parent] : [])
          nodes.push({ item, source })
      }
    })
  }
  visit(ir, [])
  function requireAsset(id: string, kind: Resource['kind'], path: SourcePath) {
    if (assets.get(id) !== kind) fail(kind, path, id)
  }
  // The same channel can drive a transform and a material in a single snapshot.
  const observations: { observer: SignalObservation; source: SourcePath }[] = []
  const observed = new Map<string, number>()
  function observe(signal: SignalPipeline, source: SourcePath) {
    if (!game) fail('gameRequired', source)
    const key = JSON.stringify(signal)
    const previous = observed.get(key)
    if (previous !== undefined) return previous
    const index = observations.length
    observations.push({ observer: linked(observeSignal(game, signal), source), source })
    observed.set(key, index)
    return index
  }
  const uniforms: UniformPlan[] = []
  const srgb = new Set(
    resources.flatMap(({ item }) =>
      item.kind === 'texture' && item.colorSpace === 'srgb' ? [item.id] : [],
    ),
  )
  for (const { item, source } of resources) {
    if (item.kind === 'shader') {
      const names = new Set<string>()
      for (const [i, u] of item.uniforms.entries()) {
        const path = [...source, 'uniforms', i]
        if (names.has(u.name)) fail('duplicateUniform', [...path, 'name'], u.name)
        names.add(u.name)
        if (u.kind === 'constant' && u.values.some((v) => !Number.isFinite(Math.fround(v))))
          fail('uniformRange', [...path, 'values'], u.name)
        if (u.kind === 'texture') requireAsset(u.texture, 'texture', [...path, 'texture'])
        const samples: number[] = []
        if (u.kind === 'signals') {
          for (const [j, signal] of u.signals.entries()) {
            const address = [...path, 'signals', j]
            const index = observe(signal, address)
            const { observer } = observations[index]
            if (observer.output.unit !== u.unit || observer.space !== 'scalar')
              fail('uniformUnit', address, u.name)
            if (j && !sameData(observer.clock, observations[samples[0]].observer.clock))
              fail('uniformClock', address, u.name)
            samples.push(index)
          }
        }
        const width = u.kind === 'constant' ? u.values.length : u.kind === 'signals' ? samples.length : 1
        uniforms.push({ item: u, shader: item.id, width, samples, source: path })
      }
      continue
    }
    if (item.kind !== 'material') continue
    if (item.shading === 'unlit' && item.emissive) fail('emissive', [...source, 'emissive'])
    if (item.shader) requireAsset(item.shader, 'shader', [...source, 'shader'])
    if (item.shader && item.extension) fail('extension', [...source, 'extension'])
    if (item.shading === 'custom') {
      if (!item.shader) fail('shader', [...source, 'shader'])
      for (const key of ['color', 'emissive', 'opacity', 'map'] as const)
        if (item[key] !== undefined) fail('custom', [...source, key])
    }
    for (const key of [
      ...pbrMaps,
      'metalness',
      'roughness',
      'aoIntensity',
      'normalScale',
      'emissiveIntensity',
    ] as const)
      if (item[key] !== undefined && item.shading !== 'pbr') fail('pbr', [...source, key])
    for (const key of pbrMaps) {
      const name = item[key]
      if (!name) continue
      requireAsset(name, 'texture', [...source, key])
      if (key !== 'emissiveMap' && srgb.has(name)) fail('linearMap', [...source, key], name)
    }
    if (item.normalScale && !item.normalMap) fail('texture', [...source, 'normalMap'])
    if (item.aoIntensity !== undefined && !item.aoMap) fail('texture', [...source, 'aoMap'])
    if (item.map) requireAsset(item.map, 'texture', [...source, 'map'])
    if (item.textures && !item.extension) fail('extension', [...source, 'textures'])
    item.textures?.forEach((id, i) => requireAsset(id, 'texture', [...source, 'textures', i]))
  }
  for (const { item, source } of nodes) {
    if (item.parent && !slots.has(item.parent)) fail('parent', [...source, 'parent'], item.parent)
    if (item.kind === 'camera') linked(compileProjectionResult(item.projection, 1, item), source)
    if (item.kind === 'directional') {
      if (item.target && (!slots.has(item.target) || item.target === item.id))
        fail('target', [...source, 'target'], item.target)
      if (item.shadow && item.shadow.far <= item.shadow.near)
        fail('shadow', [...source, 'shadow', 'far'])
    }
    if (item.kind === 'mesh' || item.kind === 'instances') {
      requireAsset(item.geometry, 'geometry', [...source, 'geometry'])
      requireAsset(item.material, 'material', [...source, 'material'])
      if (item.kind === 'instances' && (capacity += item.capacity) > 1_000_000)
        fail('capacity', [...source, 'capacity'])
    }
  }
  let order: number[]
  try {
    order = executionOrder(dependencies).map((id) => slots.get(id)!)
  } catch (error) {
    if (error instanceof DependencyCycle)
      fail('cycle', [...nodes[slots.get(error.cycle[0])!].source, 'parent'], error.cycle[0])
    throw error
  }
  const depths = new Uint16Array(nodes.length)
  for (const slot of order) {
    const { item, source } = nodes[slot]
    if (item.parent && (depths[slot] = 1 + depths[slots.get(item.parent)!]) > 128)
      fail('depth', [...source, 'parent'])
  }
  const writers = new Set<string>()
  for (const { item, source } of links) {
    const slot = slots.get(item.node)
    if (slot === undefined) fail('node', [...source, 'node'], item.node)
    if (!game) fail('gameRequired', source)
    const id = item.node + '.' + item.channel
    if (writers.has(id)) fail('writer', [...source, 'channel'], id)
    writers.add(id)
    const sample = observe(item.signal, [...source, 'signal'])
    const { observer } = observations[sample]
    const expected =
      item.channel === 'visible'
        ? 'normalized'
        : item.channel.startsWith('r')
          ? 'rad'
          : item.channel.startsWith('s')
            ? 'ratio'
            : 'm'
    if (observer.space !== 'scalar' || observer.output.unit !== expected)
      fail('channel', [...source, 'signal'], id)
    if (expected === 'ratio' && observer.output.min <= 0) fail('scale', [...source, 'signal'], id)
    inputs.push({ item, source, slot, observer, sample })
  }
  return freeze({
    ir,
    nodes: nodes as readonly Row<SceneNode>[],
    resources: resources as ReadonlyArray<(typeof resources)[number]>,
    order: order as readonly number[],
    capacity,
    background,
    inputs: inputs as readonly Input[],
    observations: observations as ReadonlyArray<(typeof observations)[number]>,
    uniforms: uniforms as readonly UniformPlan[],
    usesTime: uniforms.some((u) => u.item.kind === 'time'),
    reads: [...new Set(observations.flatMap((i) => i.observer.reads))] as readonly string[],
    slot: (id: string) => slots.get(id),
  })
}
export type ScenePlan = ReturnType<typeof compileScene>
export const compileSceneResult = (source: unknown, game?: GamePlan) =>
  attempt(() => compileScene(source, game), 'compile', 'scene.invalid')
