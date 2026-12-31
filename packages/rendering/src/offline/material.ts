import { defineMaterial, standardMaterial, type MaterialOptions } from '../features/material/define'
import type { MaterialPlan } from '../features/material/source'
import { fieldNode, steps, type Node, type Surface as Coat } from '../features/material/node'
import { materialSampler } from '../features/material/sample'
import { surface } from '../features/material/surface'
import { runProgram } from '../features/field/evaluate'
import type { FieldEnvironment, FieldPlace } from '../features/field/node'
import { canonical, freeze, same } from '../ir/data'
import { fail } from '../ir/fault'
import type { Document, Material } from '../ir/types'
import type { Shade, Point, Height, Surface, Vec3, RenderWorld } from './types'
import { textureSampler } from './texture'

/** On the raster mesh the height preparation supplies this attribute in metres. */
export const rest = {
  /** Read the pre-displacement distance to an edge in metres from the prepared surface. */
  edgeDistance: () =>
    fieldNode('field_constant(input.color.r)', [], { uses: ['field.values'], op: 'restEdge' }),
}

/** Attach typed evaluator identities to the same topological graph used for GPU lowering.
 * Reopening a document never evaluates its shader strings as JavaScript. */
export function physicalMaterial(
  id: string,
  source: Coat | MaterialPlan,
  options: MaterialOptions = {},
): Material {
  const coat = 'surface' in source ? source.surface : source
  const program = defineMaterial(id, coat, options)
  const graph = program.graph!
  const nodes = steps(coat)
  return freeze({
    ...program,
    graph: {
      ...graph,
      steps: graph.steps.map((step, i) => {
        const n = nodes[i]
        return {
          ...step,
          params: {
            ...step.params,
            evaluator: (n.op ?? 'unsupported') + '@1',
            ...(n.literals && { operands: n.literals }),
            ...(n.input && { sourceInput: n.input }),
            ...('surface' in source && { origin: canonical(source.stepOrigins[i]) }),
          },
        }
      }),
    },
  })
}
export type HeightBinding = {
  surface: string
  bounds: readonly [number, number]
  maxEdgeM: number
  widthM?: number
  curvatureBound?: number
}
/** Bind a surface to its displacement bounds and subdivision limits in metres. */
export function bindHeight(surface: string, options: Omit<HeightBinding, 'surface'>): HeightBinding {
  return freeze({ ...options, surface })
}

export function linkFields(doc: Document, inputs: RenderWorld['environment']) {
  const modules = doc.features.flatMap((f) =>
    f.implementations.flatMap((i) =>
      (i.modules ?? []).filter((m) => m.field && m.fills).map((m) => ({ f, m })),
    ),
  )
  const ready = new Map<string, (place: FieldPlace) => number>(),
    active = new Set<string>()
  const env: FieldEnvironment = {
    input: (id) =>
      Object.hasOwn(inputs, id)
        ? inputs[id]
        : fail('frame.input', ['inputs', id], 'The field needs this input'),
    raster: (id) => fail('op.unsupported', ['rasters', id], 'Supply a resident raster evaluator'),
    slot: (id) => get(id),
  }
  function get(id: string): (p: FieldPlace) => number {
    const before = ready.get(id)
    if (before) return before
    const path = ['fields', id]
    if (active.has(id)) fail('field.cycle', path, 'Recursive spatial field', { chain: [...active, id] })
    const found = modules.filter(({ m }) => m.fills === id)
    if (found.length !== 1)
      fail('field.missing', path, 'Expected one provider for this spatial field', {
        needs: 'slot.world',
      })
    const { f, m } = found[0],
      record = m.field!
    if (f.version !== 1) fail('op.version', path, 'Unsupported field version', { actual: f.version })
    if (record.width !== 1 || record.space !== 'world' || record.unit !== '1')
      fail('type.unit', path, 'Expected a dimensionless scalar in world space', { actual: record.unit })
    active.add(id)
    const run = runProgram(record.program, env)
    const sample = (p: FieldPlace) => {
      const v = run(p)
      if (typeof v !== 'number' || !Number.isFinite(v))
        fail('field.value', path, 'Expected a finite scalar')
      return Math.min(record.range[1], Math.max(record.range[0], v))
    }
    active.delete(id)
    ready.set(id, sample)
    return sample
  }
  return get
}

function restore(
  program: Material,
  inputs: RenderWorld['environment'],
  field: ReturnType<typeof linkFields>,
) {
  const graph = program.graph!
  const nodes: Node[] = []
  for (const [i, step] of graph.steps.entries()) {
    const path = ['materials', program.id, 'graph', 'steps', i],
      p = step.params
    if (
      typeof p.evaluator !== 'string' ||
      !p.evaluator.endsWith('@1') ||
      p.evaluator === 'unsupported@1'
    )
      fail(p.derives ? 'filter.unsupported' : 'op.unsupported', path, 'No registered hit evaluator', {
        op: step.op,
        origin: p.origin,
        needs: 'hit.surface',
      })
    const op = p.evaluator.slice(0, -2)
    const input = p.sourceInput as string | undefined
    if (op === 'input' && (!input || !Object.hasOwn(inputs, input) || !Number.isFinite(inputs[input])))
      fail('frame.input', ['inputs', String(input)], 'Expected a scalar input', { path })
    if (op === 'slot') field(input!)
    const n: Node = {
      kind: 'materialNode',
      gives: step.gives,
      code: String(p.expression),
      args: step.args.map((j) => nodes[j]),
      op,
      input,
      literals: p.operands as readonly number[] | undefined,
    }
    nodes.push(n)
  }
  return nodes[graph.result] as Coat
}

const zero: Vec3 = [0, 0, 0]
const probe: Point = { rest: zero, position: zero, normal: [0, 1, 0], uv: [0, 0], edgeM: 0 }

/** One compiled sampler per material, one mutable register set per execution. */
export function linkMaterials(
  doc: Document,
  world: RenderWorld,
  bindings: readonly HeightBinding[],
  diffuse: boolean,
) {
  const inputs = world.environment
  const field = linkFields(doc, inputs)
  const scalars = Object.fromEntries(
    Object.entries(inputs).filter(([, v]) => typeof v === 'number'),
  ) as Record<string, number>
  const heights = new Map<string, Height>(),
    heightInputs = new Set<string>(),
    shaders = new Map<string, Shade>(),
    emitters = new Set<string>()
  const programs = new Map(doc.materials.map((m) => [m.id, m]))
  for (const s of world.surfaces) {
    const mat = programs.get(s.program)
    const path = ['surfaces', s.id, s.program]
    if (!mat || mat.sets.includes('transparent'))
      fail('op.unsupported', path, 'Expected an opaque or cutout material')
    const binding = bindings.find((b) => b.surface === s.id)
    const common = { doubleSided: !!mat.doubleSided, diffuse }
    if (!mat.graph) {
      const standard = standardMaterial(mat.id, {
        doubleSided: mat.doubleSided,
        emissive: mat.sets.includes('emissive'),
        masked: mat.sets.includes('masked'),
      })
      if (!same(standard.modules, mat.modules) || binding)
        fail('op.unsupported', path, 'Register a physical material with a typed evaluator', {
          needs: 'hit.surface',
        })
      if (s.emissive?.some((v) => v > 0)) emitters.add(s.id)
      const rgba = s.baseColor ?? [1, 1, 1, 1]
      const lookup = textureSampler(world, s)
      shaders.set(s.id, (h, width) => {
        const tex = lookup(h.uv, width * (h.uvPerM ?? 0)),
          rgb = tex.base
        return {
          ...common,
          base: [rgba[0] * rgb[0], rgba[1] * rgb[1], rgba[2] * rgb[2]],
          alpha: rgba[3] * rgb[3],
          roughness: (s.roughness ?? 1) * tex.params[1],
          metallic: (s.metallic ?? 1) * tex.params[2],
          normal: h.normal,
          emission: (s.emissive ?? zero).map((v, i) => v * tex.emission[i]) as unknown as Vec3,
        }
      })
      continue
    }
    if (s.textures && Object.keys(s.textures).length)
      fail('op.unsupported', path, 'Textures require a supported material binding')
    const coat = restore(mat, inputs, field)
    const evaluate = materialSampler(coat, scalars)
    const slots = new Map(
      steps(coat)
        .filter((n) => n.op === 'slot')
        .map((n) => [n.input!, field(n.input!)]),
    )
    const width = binding?.widthM ?? 0.0005
    const read = (p: Point, w: number, fn = evaluate) => {
      const [x, y, z] = p.position
      return fn(x, y, w, { ...p, slot: (id) => slots.get(id)!({ x, y, z, width: w }) })
    }
    if (binding) {
      const displacements = steps(coat).filter((n) => n.op === 'displace')
      if (displacements.length !== 1)
        fail('geometry.bounds', path, 'Bind a single displacement operation')
      const node = displacements[0]
      const [gain, amplitude, datum] = node.literals!
      if (gain !== 0 || binding.bounds[0] > datum - amplitude || binding.bounds[1] < datum + amplitude)
        fail('geometry.bounds', path, 'Height interval must enclose the displacement', {
          expected: [datum - amplitude, datum + amplitude],
        })
      const dependencies = steps(node.args[1])
      for (const dep of dependencies) if (dep.op === 'input') heightInputs.add(dep.input!)
      if (dependencies.some((n) => ['world', 'slot', 'facing'].includes(n.op!)))
        fail('geometry.cycle', path, 'Height depends on the displaced point', { needs: 'rest.position' })
      // Gain zero separates the height branch from coating, light and dust.
      const height = materialSampler({ ...node, gives: 'surface', args: [flat, node.args[1]] }, scalars)
      heights.set(s.id, {
        ...binding,
        edgeColor: steps(coat).some((n) => n.op === 'restEdge'),
        widthM: width,
        sample: (p) => {
          const v = read(p, width, height)
          return v.depth * (v.relief - 0.5)
        },
      })
    } else if (steps(coat).some((n) => n.op === 'restEdge'))
      fail('geometry.bounds', path, 'Rest edges require a height binding')
    read(probe, width)
    if (mat.sets.includes('emissive')) emitters.add(s.id)
    shaders.set(s.id, (h, w) => {
      const value = read(h, binding ? width : Math.max(1e-9, w))
      return {
        ...common,
        base: value.color as Vec3,
        alpha: value.alpha,
        roughness: value.roughness,
        metallic: value.metallic,
        normal: h.normal,
        emission: value.emissive as Vec3,
      }
    })
  }
  for (const b of bindings)
    if (!heights.has(b.surface))
      fail('geometry.bounds', ['geometry', b.surface], 'Unknown height binding')
  const shade: Shade = (h, w) => shaders.get(h.surface.id)!(h, w)
  return { heights, heightInputs, shade, emits: (s: Surface) => emitters.has(s.id), field }
}
const flat = surface.of({ color: [0, 0, 0] })
