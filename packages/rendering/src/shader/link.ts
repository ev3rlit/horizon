import { attempt, type Result } from '../engine'
import type { Id, Plan, PlannedPass, Program, RasterPass } from '../ir/types'
import { needsCompute, needsDerivatives } from './builtins'
import { check, type Checked, type Global, type Scope } from './check'
import { fail, failAt, type Origin, type Path } from './fault'
import { printGlsl } from './glsl'
import { hashText } from './hash'
import {
  findResource,
  imageWorkgroup,
  interfaceOf,
  isUint,
  type Generated,
  type Interface,
} from './interface'
import { uniformLayout } from './layout'
import {
  closureOf,
  findMaterial,
  locate,
  readProgram,
  signatureText,
  stageOf,
  type Closure,
  type Part,
} from './library'
import { parseShader } from './parser'
import { texturePairs } from './resources'
import { ioOf, type IoField } from './entry'
import { show } from './semantics'
import type * as S from './syntax'
import type { Binding, LinkedProgram } from './types'
import { extensionsOf, printWgsl } from './wgsl'

/** The language a program is written in for the device. */
export type Target = 'wgsl' | 'glsl'
export type Stage = 'vertex' | 'fragment' | 'compute'
export type Entry = Readonly<{ stage: Stage; name: string }>
/** A program after checking, before it is printed. Both printers start from this. */
export type Linked = Readonly<{
  checked: Checked
  globals: ReadonlyMap<string, Global>
  generated: ReadonlyMap<string, Generated>
  entries: readonly Entry[]
  /** Fields of `u` that the program reads. */
  uniforms: Interface['uniforms']
  uniformOwners: Interface['uniformOwners']
  bindings: readonly Binding[]
  /** Declarations that a stage can reach, in order. */
  reachable(stage: Stage): readonly Global[]
  pass: PlannedPass['pass']
}>

const generatedOrigin: Origin = { id: 'linker', path: [] }

/** Builds the shader of one program of a planned pass: finds the modules behind it, drops
 * what it never calls, declares its bindings and prints it in the language of the device. */
export function linkProgram(
  planned: PlannedPass,
  programIndex: number,
  plan: Plan,
  target: Target,
): LinkedProgram {
  const { pass } = planned
  const path = locate(plan, 'passes', pass.id)
  if (pass.type !== 'image' && pass.type !== 'compute' && pass.type !== 'raster')
    return fail('noProgram', path, `${pass.id} is a ${pass.type} pass and has no shader`, {
      pass: pass.id,
    })
  const entry = planned.programs[programIndex]
  if (!entry)
    return fail('noProgram', path, `${pass.id} has no program ${programIndex}`, {
      pass: pass.id,
      programs: planned.programs.length,
    })
  if (target === 'glsl' && (planned.method === 'compute' || pass.type === 'compute'))
    return fail('glslUnsupported', path, `${pass.id} runs as compute, which GLSL ES 3.00 lacks`, {
      pass: pass.id,
    })
  const label = entry.material ? `${pass.id}/${entry.material}` : pass.id
  const known = twinsOf(plan)
  const likeness = likenessOf(planned, pass, entry.material, plan, target)
  const twin = known.get(likeness)
  if (twin) return { ...twin, label, bindings: withUniforms(twin.bindings, pass) }
  const linked = assemble(planned, pass.program, entry.material, plan, path, target)
  for (const { name, needs } of extensionsOf(linked))
    if (!plan.capabilities.supports.includes(needs))
      fail('capability', path, `${label} uses ${name}, which this device lacks. Declare \`needs\``, {
        program: label,
        capability: needs,
      })
  if (target === 'wgsl') for (const { stage } of linked.entries) checkLimits(linked, stage, plan, path)
  const { checked, bindings, entries } = linked
  const modules = [
    ...new Set(checked.order.flatMap(({ unit }) => (unit === null || unit === pass.id ? [] : [unit]))),
  ]
  const printed =
    target === 'wgsl'
      ? { wgsl: printWgsl(linked) }
      : { glsl: printGlsl(linked, plan.capabilities.limits.sampledTextures, path) }
  const made: LinkedProgram = {
    key: keyOf(printed, entries, bindings),
    label,
    stages: entries.map(({ stage }) => stage),
    bindings,
    modules,
    ...printed,
  }
  // A uniform that a module declares too has to be compared with it, value and all.
  const { uniformOwners } = linked
  const shared = Object.keys(pass.uniforms ?? {}).some((name) => uniformOwners.get(name)!.size > 1)
  if (!shared) known.set(likeness, made)
  return made
}

/** Programs of each plan by their likeness. Many passes of a document differ only in what they read,
 * write and are given: mips, shadow cascades, the faces of a cube. One of them is linked. */
const twins = new WeakMap<Plan, Map<string, LinkedProgram>>()
function twinsOf(plan: Plan): Map<string, LinkedProgram> {
  let known = twins.get(plan)
  if (!known) twins.set(plan, (known = new Map()))
  return known
}
/** Everything about a program that the linker looks at, except values of uniforms, the name of the
 * pass and which mip, stage or resource of the same kind it uses. */
function likenessOf(
  planned: PlannedPass,
  pass: Extract<PlannedPass['pass'], { program: Program }>,
  material: Id | null,
  plan: Plan,
  target: Target,
): string {
  const seen: Id[] = []
  /** Which resource it is within the pass, and what the text can see of it. */
  const about = (id: Id) => {
    if (!seen.includes(id)) seen.push(id)
    const found = findResource(plan, id)
    const kind =
      found?.kind === 'buffer'
        ? [found.struct, found.fields]
        : found && [found.format, found.shape ?? '2d']
    return [seen.indexOf(id), kind]
  }
  return JSON.stringify([
    [target, planned.method, material, pass.type, pass.program.code, pass.program.uses],
    planned.reads.map(({ read, from }) => [
      ...[read.as, about(read.resource), from !== null, read.previous !== undefined],
      ...[read.optional, read.blend, read.compare],
    ]),
    (pass.writes ?? []).map(({ as, resource, layer }) => [as, about(resource), layer]),
    Object.entries(pass.uniforms ?? {}).map(([name, { type }]) => [name, type]),
    pass.samplers,
    pass.type === 'compute' && 'cover' in pass.workgroups && pass.workgroups.size,
    pass.type === 'raster' && [
      pass.draw.kind,
      pass.vertices?.map(({ buffer, attributes }) => [about(buffer), attributes]),
    ],
  ])
}
const withUniforms = (bindings: readonly Binding[], { uniforms = {} }: PlannedPass['pass']): Binding[] =>
  bindings.map((item) => {
    if (item.kind !== 'uniforms') return item
    const values = Object.entries(item.values).map(([name, value]) => [name, uniforms[name] ?? value])
    return { ...item, values: Object.fromEntries(values) }
  })

/** Programs with one key are the same to a device. What only the host needs is left out: where a
 * line came from, which inputs supply the uniforms, and which reads and writes are bound. */
const keyOf = (
  { wgsl, glsl }: Pick<LinkedProgram, 'wgsl' | 'glsl'>,
  entries: readonly Entry[],
  bindings: readonly Binding[],
): string =>
  hashText(
    JSON.stringify(
      [
        wgsl ? wgsl.source.code : [glsl!.vertex.code, glsl!.fragment.code, glsl!.samplers],
        entries,
        bindings,
      ],
      (name, value: unknown) => (hostOnly.has(name) ? undefined : value),
    ),
  )
const hostOnly: ReadonlySet<string> = new Set(['values', 'read', 'write', 'copy'])

/** Like `linkProgram`, but returns a mistake in the shader instead of throwing it. */
export const linkProgramResult = (
  planned: PlannedPass,
  programIndex: number,
  plan: Plan,
  target: Target,
): Result<LinkedProgram> =>
  attempt(() => linkProgram(planned, programIndex, plan, target), 'compile', 'render.link')

/** The generated fullscreen triangle sits at depth zero. A draw that needs its own depth
 * must either supply vertex positions or emit an actual scalar depth from its fragment. */
export function suppliesDepth(planned: PlannedPass, plan: Plan): boolean {
  const { pass } = planned
  if (pass.type !== 'raster' || pass.draw.kind !== 'fullscreen') return true
  const path = locate(plan, 'passes', pass.id)
  const target = plan.capabilities.backend === 'webgl2' ? 'glsl' : 'wgsl'
  return planned.programs.every(({ material }) => {
    const linked = assemble(planned, pass.program, material, plan, path, target)
    if (!linked.generated.has('vertex')) return true
    if (!linked.entries.some(({ stage }) => stage === 'fragment')) return false
    const depths = ioOf(linked, 'fragment').outputs.filter(({ builtin }) => builtin === 'frag_depth')
    return depths.length === 1 && show(depths[0].type) === 'f32'
  })
}

function assemble(
  planned: PlannedPass,
  program: Program,
  material: Id | null,
  plan: Plan,
  path: Path,
  target: Target,
): Linked {
  const { pass } = planned
  const chosen = material === null ? null : findMaterial(plan.document, material)
  const own = readProgram(program, pass.id, [...path, 'program'])
  const closure = closureOf(pass.id, program.uses ?? [], plan, chosen, [...path, 'program'])
  // The checks below know the owner of a name by its id, so the two must be told apart.
  if (closure.parts.some(({ id }) => id === own.id))
    fail('nameConflict', path, `${own.id} is a pass and a module that it uses. Rename one of them`, {
      name: own.id,
    })
  const parts = [own, ...closure.parts]
  const contract = interfaceOf(planned, plan, closure, parts)
  const wrapped = wrap(planned, own, contract)
  const entries = entriesOf(planned, own, wrapped, path)
  const generated = new Map<string, Generated>()
  const globals = new Map<string, Global>()

  for (const item of [...contract.declarations, ...wrapped]) {
    if (generated.has(item.name))
      fail('nameConflict', path, `The linker declares ${item.name} twice`, { name: item.name })
    generated.set(item.name, item)
    const { declarations } = parseShader(item.code, generatedOrigin)
    globals.set(item.name, {
      name: item.name,
      unit: null,
      origin: generatedOrigin,
      code: item.code,
      declaration: declarations[0],
      ...(item.uniform && { uniform: item.uniform }),
    })
  }
  for (const { id, origin, unit } of parts)
    for (const declaration of unit.declarations) {
      const { name } = declaration
      const known = globals.get(name)
      if (known) {
        const other = known.unit ?? 'the linker'
        failAt('nameConflict', origin, declaration.at, `${name} is also declared by ${other}`, {
          name,
          modules: [other, id],
        })
      }
      globals.set(name, { name, unit: id, origin, code: unit.code, declaration })
    }

  const checked = check(
    entries.map(({ name }) => name),
    scopeOf(globals, generated, contract, closure, own),
  )
  for (const { origin, unit } of parts)
    for (const assertion of unit.assertions) assertAt(assertion, origin, globals)

  const used = new Set(checked.order.flatMap(({ name }) => [...checked.uniforms.get(name)!]))
  const wholeUniforms =
    used.has('*') ||
    checked.order.some(({ name }) => name !== 'u' && checked.uses.get(name)!.has('Uniforms'))
  const uniforms = contract.uniforms.filter(({ name }) => wholeUniforms || used.has(name))
  const reached = new Set(checked.order.map(({ name }) => name))
  const bindings = [...generated.values()].flatMap(({ name, binding }): Binding[] => {
    if (!binding || !reached.has(name)) return []
    if (binding.kind !== 'uniforms') return [binding]
    const names = new Set(uniforms.map((field) => field.name))
    const values = Object.fromEntries(
      Object.entries(contract.values).filter(([name]) => names.has(name)),
    )
    return [{ kind: 'uniforms', layout: uniformLayout(uniforms, path), values }]
  })
  bindings.sort((a, b) => bindingOrder.indexOf(a.kind) - bindingOrder.indexOf(b.kind))

  const reachable = (stage: Stage) => {
    const start = entries.find((item) => item.stage === stage)
    const found = new Set<string>()
    const visit = (name: string) => {
      if (found.has(name)) return
      found.add(name)
      checked.uses.get(name)!.forEach(visit)
    }
    if (start) visit(start.name)
    return checked.order.filter(({ name }) => found.has(name))
  }
  const linked: Linked = {
    checked,
    globals,
    generated,
    entries,
    uniforms,
    uniformOwners: contract.uniformOwners,
    bindings,
    reachable,
    pass,
  }
  for (const { stage } of entries) checkStage(linked, stage, target)
  checkSamplers(linked)
  const { size } = uniformLayout(uniforms, path)
  const { uniformBytes } = plan.capabilities.limits
  if (size > uniformBytes)
    fail('limit', path, `The uniforms take ${size} bytes, and this device has ${uniformBytes}`, {
      what: 'uniform bytes',
      used: size,
      limit: uniformBytes,
    })
  checkEntries(linked, planned, plan, path)
  return linked
}

const bindingOrder: readonly Binding['kind'][] = [
  ...(['view', 'uniforms', 'draw', 'texture', 'sampler', 'buffer'] as const),
  ...(['storageBuffer', 'storageTexture'] as const),
]

function scopeOf(
  globals: ReadonlyMap<string, Global>,
  generated: ReadonlyMap<string, Generated>,
  contract: Interface,
  closure: Closure,
  own: Part,
): Scope {
  const slotOf = new Map(closure.slots.map(({ slot, declaration }) => [declaration.name, slot.id]))
  const allowed = (unit: Id, owners: ReadonlySet<Id> | null | undefined) => {
    if (!owners) return true
    const visible = closure.visible(unit)
    return [...owners].some((owner) => visible.has(owner))
  }
  return {
    find: (name) => globals.get(name),
    permit(unit, global, at) {
      const owners = global.unit === null ? generated.get(global.name)!.owners : new Set([global.unit])
      if (allowed(unit, owners)) return
      const slot = slotOf.get(global.name)
      if (slot && closure.visible(unit).has(slot)) return
      const from = slot ?? [...owners!].join(' or ')
      const origin = globalsOrigin(unit)
      failAt(
        'undeclaredUse',
        origin,
        at,
        `${global.name} belongs to ${from}, which ${unit} does not list in uses`,
        {
          name: global.name,
          owner: from,
        },
      )
    },
    permitUniform(unit, field, origin, at) {
      if (allowed(unit, contract.uniformOwners.get(field))) return
      const owners = [...contract.uniformOwners.get(field)!].join(' or ')
      failAt(
        'undeclaredUse',
        origin,
        at,
        `u.${field} belongs to ${owners}, which ${unit} does not list in uses`,
        {
          name: field,
          owner: owners,
        },
      )
    },
  }
  function globalsOrigin(unit: Id): Origin {
    if (unit === own.id) return own.origin
    return closure.parts.find(({ id }) => id === unit)!.origin
  }
}

/** Constant assertions are settled here, so that a device never sees them. */
function assertAt(item: S.Assertion, origin: Origin, globals: ReadonlyMap<string, Global>) {
  const at = item.at
  const body: S.Block = { kind: 'block', at, body: [item] }
  const declaration: S.Function = {
    kind: 'function',
    at,
    name: 'const_assert',
    attributes: [],
    params: [],
    resultAttributes: [],
    body,
  }
  const probe: Global = { name: 'const_assert', unit: null, origin, code: '', declaration }
  check(['const_assert'], {
    find: (name) => (name === 'const_assert' ? probe : globals.get(name)),
    permit: () => {},
    permitUniform: () => {},
  })
}

// ---------------------------------------------------------------- entry points

/** Entry points the author does not write: the loop of an image pass and the triangle of a
 * full-screen draw. */
function wrap(planned: PlannedPass, own: Part, contract: Interface): Generated[] {
  const { pass, method } = planned
  const declare = (name: string, code: string): Generated => ({ name, code, owners: null })
  if (pass.type === 'raster') {
    const defined = own.unit.declarations.some(({ name }) => name === 'vertex')
    return pass.draw.kind === 'fullscreen' && !defined
      ? [declare('Screen', screen), declare('vertex', fullscreen)]
      : []
  }
  if (pass.type !== 'image') return []
  if (method !== 'compute')
    return [
      declare('Screen', screen),
      declare('vertex', fullscreen),
      declare(
        'fragment',
        [
          '@fragment',
          'fn fragment(@builtin(position) position: vec4f) -> Out {',
          '  return kernel(vec3u(vec2u(position.xy), u.part_origin.z));',
          '}',
        ].join('\n'),
      ),
    ]
  const stores = (pass.writes ?? []).map((write) => {
    const name = `store_${write.as}`
    const binding = contract.declarations.find((item) => item.name === name)?.binding
    const shape = binding?.kind === 'storageTexture' ? binding.shape : '2d'
    const layer = write.layer === undefined ? 'id.z' : `${write.layer}u`
    const at = shape === '2d' ? 'id.xy' : shape === '3d' ? `vec3u(id.xy, ${layer})` : `id.xy, ${layer}`
    return `  textureStore(${name}, ${at}, result.${write.as});`
  })
  return [
    declare(
      'main',
      [
        `@compute @workgroup_size(${imageWorkgroup.join(', ')})`,
        'fn main(@builtin(global_invocation_id) invocation: vec3u) {',
        '  if (any(invocation >= u.part_size)) {',
        '    return;',
        '  }',
        '  let id = u.part_origin + invocation;',
        '  let result = kernel(id);',
        ...stores,
        '}',
      ].join('\n'),
    ),
  ]
}
const screen = 'struct Screen {\n  @builtin(position) position: vec4f,\n  @location(0) uv: vec2f,\n}'
/** One triangle at the far plane that covers the screen, counter-clockwise. */
const fullscreen = [
  '@vertex',
  'fn vertex(@builtin(vertex_index) i: u32) -> Screen {',
  '  let uv = vec2f(f32(i & 2u), f32((i << 1u) & 2u));',
  '  return Screen(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);',
  '}',
].join('\n')

/** Finds the entry points of a program and rejects the ones that do not belong. */
function entriesOf(
  { pass, method }: PlannedPass,
  own: Part,
  wrapped: readonly Generated[],
  path: Path,
): readonly Entry[] {
  const { origin } = own
  const found = new Map<string, S.Function>()
  for (const item of own.unit.declarations) {
    const stage = item.kind === 'function' ? stageOf(item) : undefined
    if (item.kind === 'function' && stage) {
      const name = stage === 'compute' ? 'main' : stage
      const wanted =
        pass.type === 'compute' ? stage === 'compute' : pass.type === 'raster' && stage !== 'compute'
      if (!wanted)
        failAt('entryPoint', origin, item.at, `A pass of type ${pass.type} has no @${stage} entry point`)
      if (item.name !== name)
        failAt('entryPoint', origin, item.at, `The @${stage} entry point must be named ${name}`)
      found.set(stage, item)
    }
  }
  const missing = (what: string): never =>
    fail('entryPoint', origin.path, `${pass.id} does not define \`${what}\``, { pass: pass.id })
  if (pass.type === 'image') {
    const { declarations } = own.unit
    const kernel = declarations.find((item) => item.name === 'kernel')
    if (kernel?.kind !== 'function') return missing('fn kernel(id: vec3u) -> Out')
    // The wrapper calls the kernel, so a wrong signature would be reported in generated text.
    const aliases = declarations.some((item) => item.kind === 'alias')
    const signature = signatureText(kernel)
    if (!aliases && signature !== 'fn kernel(vec3<u32>) -> Out')
      failAt(
        'entryPoint',
        origin,
        kernel.at,
        `An image pass defines \`fn kernel(id: vec3u) -> Out\`, but this is \`${signature}\``,
      )
    if (!pass.writes?.length) fail('noWrites', path, `${pass.id} writes nothing`, { pass: pass.id })
    return method === 'compute'
      ? [{ stage: 'compute', name: 'main' }]
      : [
          { stage: 'vertex', name: 'vertex' },
          { stage: 'fragment', name: 'fragment' },
        ]
  }
  if (pass.type === 'compute') {
    if (!found.has('compute')) missing('@compute fn main')
    return [{ stage: 'compute', name: 'main' }]
  }
  const generated = wrapped.some(({ name }) => name === 'vertex')
  if (!found.has('vertex') && !generated) missing('@vertex fn vertex')
  if (!found.has('fragment') && pass.writes?.length) missing('@fragment fn fragment')
  return [
    { stage: 'vertex', name: 'vertex' },
    ...(found.has('fragment') ? [{ stage: 'fragment', name: 'fragment' } as const] : []),
  ]
}

/** Rejects functions that a stage cannot run, at the place that calls them. */
function checkStage({ checked, reachable, pass }: Linked, stage: Stage, target: Target) {
  const image = pass.type === 'image'
  for (const global of reachable(stage)) {
    const checkedFunction = checked.functions.get(global.name)
    if (!checkedFunction) {
      if (
        global.declaration.kind === 'var' &&
        global.declaration.space === 'workgroup' &&
        stage !== 'compute'
      )
        failAt(
          'stage',
          global.origin,
          global.declaration.at,
          'var<workgroup> exists in compute shaders only',
        )
      continue
    }
    for (const { call, name } of checkedFunction.builtins) {
      const context = { function: name, stage }
      if (needsDerivatives(name) && (image || stage !== 'fragment'))
        failAt(
          'implicitDerivative',
          global.origin,
          call.at,
          `${name} compares neighbouring pixels, which ${image ? 'an image pass' : `a ${stage} shader`} does not have. Name the level or the gradient`,
          context,
        )
      if (needsCompute(name) && (image ? global.unit !== null : stage !== 'compute'))
        failAt('stage', global.origin, call.at, `${name} works in compute passes only`, context)
      if (name === 'arrayLength' && (image || target === 'glsl'))
        failAt(
          image ? 'stage' : 'glslUnsupported',
          global.origin,
          call.at,
          `${image ? 'An image pass also runs on WebGL 2, which' : 'WebGL 2'} does not know the length of a buffer. Pass it as a uniform`,
          context,
        )
    }
    if (checkedFunction.discard && (image || stage !== 'fragment'))
      failAt('stage', global.origin, checkedFunction.discard, 'discard works in fragment shaders only')
  }
}

function checkLimits({ bindings, reachable }: Linked, stage: Stage, plan: Plan, path: Path) {
  const names = new Set(reachable(stage).map(({ name }) => name))
  const count = (...kinds: Binding['kind'][]) =>
    bindings.filter((item) => kinds.includes(item.kind) && 'name' in item && names.has(item.name)).length
  const { limits } = plan.capabilities
  const check = (what: string, used: number, limit: number) => {
    if (used > limit)
      fail('limit', path, `The ${stage} shader needs ${used} ${what}, and this device has ${limit}`, {
        stage,
        what,
        used,
        limit,
      })
  }
  check('sampled textures', count('texture'), limits.sampledTextures)
  check('samplers', count('sampler'), limits.samplers)
  check('storage buffers', count('buffer', 'storageBuffer'), limits.storageBuffers)
  check('storage textures', count('storageTexture'), limits.storageTextures)
}

/** A linear sampler on a texture that cannot be filtered fails late and differently on
 * every device, so it is caught here. */
function checkSamplers({ checked, entries, bindings }: Linked) {
  for (const { name } of entries)
    for (const pair of texturePairs(checked, name)) {
      const texture = bindings.find((item) => item.kind === 'texture' && item.name === pair.texture)
      const sampler = bindings.find((item) => item.kind === 'sampler' && item.name === pair.sampler)
      if (texture?.kind !== 'texture') continue
      const origin = pair.origin
      if (pair.compare && texture.sample !== 'compare')
        failAt(
          'compareRead',
          origin,
          pair.call.at,
          `Declare \`compare: true\` in the read ${pair.texture}`,
          {
            texture: pair.texture,
          },
        )
      if (sampler?.kind !== 'sampler') continue
      const { filter, mip } = sampler.sampler
      const smooth = filter === 'linear' || mip === 'linear'
      if (smooth && !pair.compare && texture.sample !== 'float')
        failAt(
          'unfilterable',
          origin,
          pair.call.at,
          `${pair.texture} cannot be filtered on this device. Use a nearest sampler or textureLoad`,
          { texture: pair.texture, sampler: pair.sampler },
        )
    }
}

function checkEntries(linked: Linked, planned: PlannedPass, plan: Plan, path: Path) {
  const { checked, entries } = linked
  const { pass } = planned
  const at = (name: string) => {
    const { global, declaration } = checked.functions.get(name)!
    return [global.origin, declaration.at] as const
  }
  if (pass.type === 'image') {
    const { params, result } = checked.functions.get('kernel')!
    if (params.length !== 1 || show(params[0].type) !== 'vec3<u32>' || show(result) !== 'Out')
      failAt('entryPoint', ...at('kernel'), 'An image pass defines `fn kernel(id: vec3u) -> Out`')
    return
  }
  if (pass.type === 'compute') {
    const { declaration, global } = checked.functions.get('main')!
    const size = declaration.attributes.find(({ name }) => name === 'workgroup_size')
    if (!size) return failAt('entryPoint', ...at('main'), 'A compute shader needs @workgroup_size')
    const given = [0, 1, 2].map((i) => (size.args[i] ? checked.evaluate(size.args[i]) : 1))
    if ('cover' in pass.workgroups && pass.workgroups.size.some((wanted, i) => wanted !== given[i]))
      failAt(
        'workgroupSize',
        global.origin,
        size.at,
        `The pass covers its texture in groups of ${pass.workgroups.size.join(', ')}, not ${given.join(', ')}`,
      )
    return
  }
  if (pass.type !== 'raster') return
  const vertex = ioOf(linked, 'vertex')
  if (!vertex.outputs.some(({ builtin }) => builtin === 'position'))
    failAt('entryPoint', ...at('vertex'), 'The vertex shader must return @builtin(position)')
  checkAttributes(vertex.inputs, pass, plan, path, at('vertex'))
  if (!entries.some(({ stage }) => stage === 'fragment')) return
  const fragment = ioOf(linked, 'fragment')
  for (const input of fragment.inputs) {
    if (input.location === undefined) continue
    const output = vertex.outputs.find(({ location }) => location === input.location)
    if (!output || show(output.type) !== show(input.type) || output.interpolate !== input.interpolate)
      failAt(
        'varyingMismatch',
        ...at('fragment'),
        `The fragment shader reads @location(${input.location}) as ${show(input.type)}, but the vertex shader ${output ? `writes ${show(output.type)}` : 'does not write it'}`,
        { location: input.location },
      )
  }
  const colors = (pass.writes ?? []).map((write, i) => {
    const resource = plan.resources.find((item) => item.resource.id === write.resource)?.resource
    return {
      i,
      wanted: resource?.kind === 'texture' && isUint(resource.format) ? 'vec4<u32>' : 'vec4<f32>',
    }
  })
  const locations = fragment.outputs.filter(({ location }) => location !== undefined)
  for (const { i, wanted } of colors) {
    const output = locations.find(({ location }) => location === i)
    if (!output || show(output.type) !== wanted)
      failAt(
        'targetMismatch',
        ...at('fragment'),
        `The fragment shader must return ${wanted} at @location(${i}) for ${pass.writes![i].resource}. Return \`Out\``,
        { location: i, resource: pass.writes![i].resource },
      )
  }
  if (locations.length > colors.length)
    failAt('targetMismatch', ...at('fragment'), `The pass has ${colors.length} colour writes`, {
      writes: colors.length,
      outputs: locations.length,
    })
}

/** Every vertex input needs a field of a vertex buffer with the same type. */
function checkAttributes(
  inputs: readonly IoField[],
  pass: RasterPass,
  plan: Plan,
  path: Path,
  at: readonly [Origin, S.Span],
) {
  const given = new Map<number, string>()
  pass.vertices?.forEach((vertices, i) => {
    const buffer = plan.resources.find(({ resource }) => resource.id === vertices.buffer)?.resource
    vertices.attributes.forEach(({ location, field }, k) => {
      const place = [...path, 'vertices', i, 'attributes', k]
      const type = buffer?.kind === 'buffer' && buffer.fields.find(({ name }) => name === field)?.type
      if (!type)
        return fail('vertexAttribute', place, `${vertices.buffer} has no field ${field}`, {
          buffer: vertices.buffer,
          field,
        })
      if (given.has(location))
        fail('vertexAttribute', place, `Location ${location} is used twice`, { location })
      given.set(location, type)
    })
  })
  for (const { location, type } of inputs) {
    if (location === undefined) continue
    const short = show(type).replace(/^vec(\d)<([fiu])32>$/, 'vec$1$2')
    if (given.get(location) !== short)
      failAt(
        'vertexAttribute',
        ...at,
        `The vertex shader reads @location(${location}) as ${short}, but the pass supplies ${given.get(location) ?? 'nothing'}`,
        { location },
      )
  }
}
