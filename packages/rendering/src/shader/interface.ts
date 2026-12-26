import type {
  Buffer,
  BufferField,
  Format,
  Id,
  Module,
  Plan,
  PlannedPass,
  Read,
  Resource,
  Sampler,
  Texture,
  Uniform,
  Uniforms,
} from '../ir/types'
import { fail, type Path } from './fault'
import { elementLayout } from './layout'
import { locate, type Closure, type Part } from './library'
import type * as S from './syntax'
import type { Binding } from './types'
import { viewFields } from './view'

/** Something the linker declares for a program: a binding, a struct or an entry point. */
export type Generated = Readonly<{
  name: string
  code: string
  /** Parts that asked for it, or null when every part may use it. */
  owners: ReadonlySet<Id> | null
  binding?: Binding
  uniform?: Readonly<{ field: string; text: string }>
}>
export type Interface = Readonly<{
  declarations: readonly Generated[]
  /** All fields of `u` that the program may use, in order. */
  uniforms: readonly BufferField[]
  uniformOwners: ReadonlyMap<string, ReadonlySet<Id> | null>
  values: Readonly<Record<string, Uniform>>
}>

export const isDepth = (format: Format) => format.startsWith('depth')
export const isUint = (format: Format) => format.endsWith('uint')

/** Finds a resource by id, also when this plan leaves it out and it is only read optionally. */
export function findResource(plan: Plan, id: Id): Resource | undefined {
  const planned = plan.resources.find(({ resource }) => resource.id === id)
  if (planned) return planned.resource
  for (const { implementations } of plan.document.features)
    for (const { resources } of implementations) {
      const found = resources?.find((resource) => resource.id === id)
      if (found) return found
    }
  return undefined
}

type Owned<T> = Readonly<{ owner: Id; path: Path; item: T }>

/** Collects what a pass and its modules declare, by name. Two parts may declare the same
 * thing under one name; two different things under one name are a mistake. */
function gather<T>(
  what: string,
  entries: readonly (Owned<T> & Readonly<{ name: string }>)[],
): Map<string, Readonly<{ item: T; owners: Set<Id>; path: Path }>> {
  const found = new Map<string, { item: T; owners: Set<Id>; path: Path }>()
  for (const { name, owner, path, item } of entries) {
    const known = found.get(name)
    if (!known) found.set(name, { item, owners: new Set([owner]), path })
    else if (JSON.stringify(known.item) === JSON.stringify(item)) known.owners.add(owner)
    else {
      const owners = [...known.owners, owner]
      fail('nameConflict', path, `${owners.join(' and ')} declare different ${what} named ${name}`, {
        name,
        owners,
      })
    }
  }
  return found
}

const stable = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )

/** Declares everything the text of a program may refer to without defining it. */
export function interfaceOf(
  planned: PlannedPass,
  plan: Plan,
  closure: Closure,
  code: readonly Part[],
): Interface {
  const { pass } = planned
  const passPath = locate(plan, 'passes', pass.id)
  const declared: Readonly<{
    owner: Id
    path: Path
    from: Pick<Module, 'reads' | 'uniforms' | 'samplers'>
  }>[] = [
    { owner: pass.id, path: passPath, from: pass },
    ...closure.parts.flatMap(({ id, module }) =>
      module ? [{ owner: id, path: locate(plan, 'modules', id), from: module }] : [],
    ),
  ]
  const uniforms: BufferField[] = []
  const uniformOwners = new Map<string, ReadonlySet<Id> | null>()
  const values: Record<string, Uniform> = {}
  const addUniform = (field: BufferField, owners: ReadonlySet<Id> | null, path: Path) => {
    if (uniformOwners.has(field.name))
      fail('nameConflict', path, `The uniform ${field.name} is written by the linker`, {
        name: field.name,
      })
    uniforms.push(field)
    uniformOwners.set(field.name, owners)
  }
  if (pass.type === 'image')
    for (const name of ['part_origin', 'part_size', 'target_size'])
      addUniform({ name, type: 'vec3u' }, null, passPath)
  for (const [name, { item, owners, path }] of gather(
    'uniforms',
    declared.flatMap(({ owner, path, from }) =>
      Object.entries((from.uniforms ?? {}) as Uniforms).map(([name, item]) => ({
        name,
        owner,
        path: [...path, 'uniforms', name],
        item,
      })),
    ),
  )) {
    addUniform({ name, type: item.type }, owners, path)
    values[name] = item
  }

  const structs = new Map<string, { fields: string; owners: Set<Id> }>()
  const declarations: Generated[] = []
  const addStruct = (
    buffer: Buffer,
    owners: ReadonlySet<Id>,
    path: Path,
    atomics?: ReadonlySet<string>,
  ) => {
    const fields = buffer.fields
      .map(({ name, type }) => `  ${name}: ${atomics?.has(name) ? `atomic<${type}>` : type},\n`)
      .join('')
    const known = structs.get(buffer.struct)
    if (known && known.fields !== fields)
      fail('nameConflict', path, `Two buffers declare different structs named ${buffer.struct}`, {
        name: buffer.struct,
        buffer: buffer.id,
      })
    if (known) owners.forEach((owner) => known.owners.add(owner))
    else structs.set(buffer.struct, { fields, owners: new Set(owners) })
  }

  declarations.push(
    {
      name: 'View',
      owners: null,
      code: `struct View {\n${viewFields.map(([name, type]) => `  ${name}: ${type},\n`).join('')}}`,
    },
    { name: 'view', owners: null, code: 'var<uniform> view: View;', binding: { kind: 'view' } },
    { name: 'Draw', owners: null, code: 'struct Draw {\n  index: u32,\n}' },
    { name: 'draw', owners: null, code: 'var<uniform> draw: Draw;', binding: { kind: 'draw' } },
  )

  const reads = gather(
    'resources',
    declared.flatMap(({ owner, path, from }) =>
      (from.reads ?? []).map((item, i) => ({ name: item.as, owner, path: [...path, 'reads', i], item })),
    ),
  )
  for (const [name, { item: read, owners, path }] of reads) {
    const index = planned.reads.findIndex((entry) => stable(entry.read) === stable(read))
    if (index < 0)
      fail('unplannedRead', path, `The plan of ${pass.id} does not list the read ${name}`, {
        pass: pass.id,
        read: name,
        resource: read.resource,
      })
    const present = planned.reads[index].from !== null
    const resource = findResource(plan, read.resource)
    if (!resource && !read.optional)
      fail('unknownResource', path, `There is no resource ${read.resource}`, { resource: read.resource })
    if (!present && !read.optional && read.previous === undefined && !read.blend)
      fail('unwrittenRead', path, `Nothing writes ${read.resource} before ${pass.id}`, {
        resource: read.resource,
      })
    checkRead(read, resource, path)
    if (read.optional)
      declarations.push({ name: `has_${name}`, owners, code: `const has_${name}: bool = ${present};` })
    /** A value the host writes for every frame, under a name of its own. */
    const supply = (what: string, type: 'bool' | 'f32') => {
      const field = `${what}_${name}`
      addUniform({ name: field, type: type === 'bool' ? 'u32' : type }, owners, path)
      declarations.push({
        name: field,
        owners,
        code: `var<private> ${field}: ${type};`,
        uniform: { field, text: type === 'bool' ? `(u.${field} != 0u)` : `u.${field}` },
      })
    }
    if (read.previous !== undefined) supply('valid', 'bool')
    if (read.blend) supply('mix', 'f32')
    if (resource?.kind !== 'buffer') supply('scale', 'f32')
    if (resource?.kind === 'buffer') {
      addStruct(resource, owners, path)
      declarations.push({
        name,
        owners,
        code: `var<storage, read> ${name}: array<${resource.struct}>;`,
        binding: {
          kind: 'buffer',
          name,
          read: index,
          words: elementLayout(resource.fields, path).size / 4,
        },
      })
      continue
    }
    const copies = [[name, read.previous === undefined ? 'current' : 'previous']] as [
      string,
      'current' | 'previous' | 'next',
    ][]
    if (read.blend) copies.push([`${name}_next`, 'next'])
    for (const [variable, copy] of copies) {
      const texture = textureBinding(resource, read, plan)
      declarations.push({
        name: variable,
        owners,
        code: `var ${variable}: ${textureType(texture)};`,
        binding: { kind: 'texture', name: variable, read: index, copy, ...texture },
      })
    }
  }

  for (const [name, { item, owners }] of gather(
    'samplers',
    declared.flatMap(({ owner, path, from }) =>
      Object.entries((from.samplers ?? {}) as Readonly<Record<string, Sampler>>).map(([name, item]) => ({
        name,
        owner,
        path: [...path, 'samplers', name],
        item,
      })),
    ),
  ))
    declarations.push({
      name,
      owners,
      code: `var ${name}: ${item.compare ? 'sampler_comparison' : 'sampler'};`,
      binding: { kind: 'sampler', name, sampler: item },
    })

  addWrites(planned, plan, passPath, code, declarations, addStruct)
  for (const [name, { fields, owners }] of structs)
    declarations.push({ name, owners, code: `struct ${name} {\n${fields}}` })
  declarations.push({
    name: 'Uniforms',
    owners: null,
    code: `struct Uniforms {\n${uniforms.map(({ name, type }) => `  ${name}: ${type},\n`).join('') || '  none: u32,\n'}}`,
  })
  declarations.push({
    name: 'u',
    owners: null,
    code: 'var<uniform> u: Uniforms;',
    binding: { kind: 'uniforms', layout: { size: 0, fields: [] }, values },
  })
  return { declarations, uniforms, uniformOwners, values }
}

function checkRead(read: Read, resource: Resource | undefined, path: Path) {
  const reject = (field: keyof Read, message: string) =>
    fail('invalidRead', [...path, field], message, { resource: read.resource, as: read.as })
  if (read.previous !== undefined && read.blend)
    reject('blend', 'A read is either of an earlier frame or blended, not both')
  if (resource?.kind === 'buffer')
    for (const field of ['mip', 'compare', 'blend'] as const)
      if (read[field] !== undefined) reject(field, `${field} belongs to textures, not to buffers`)
  if (resource?.kind === 'texture' && read.compare && !isDepth(resource.format))
    reject('compare', `${read.resource} holds ${resource.format}, and only depth can be compared`)
}

type TextureBinding = Pick<Extract<Binding, { kind: 'texture' }>, 'shape' | 'sample'>

function textureBinding(resource: Texture | undefined, read: Read, plan: Plan): TextureBinding {
  if (!resource) return { shape: '2d', sample: read.compare ? 'compare' : 'float' }
  const { format, shape = '2d' } = resource
  if (isDepth(format)) return { shape, sample: read.compare ? 'compare' : 'depth' }
  if (isUint(format)) return { shape, sample: 'uint' }
  return { shape, sample: plan.capabilities.formats[format]?.filter ? 'float' : 'unfilterable' }
}

function textureType({ shape, sample }: TextureBinding): string {
  const name = shape.replace('-', '_')
  if (sample === 'depth' || sample === 'compare') return `texture_depth_${name}`
  return `texture_${name}<${sample === 'uint' ? 'u32' : 'f32'}>`
}

/** Workgroup size of image passes that run as compute. */
export const imageWorkgroup = [8, 8, 1] as const

function addWrites(
  { pass, method }: PlannedPass,
  plan: Plan,
  passPath: Path,
  code: readonly Part[],
  declarations: Generated[],
  addStruct: (
    buffer: Buffer,
    owners: ReadonlySet<Id>,
    path: Path,
    atomics?: ReadonlySet<string>,
  ) => void,
) {
  const owners = new Set([pass.id])
  const writes = pass.writes ?? []
  const names = new Set<string>()
  const targets = writes.map((write, i) => {
    const path = [...passPath, 'writes', i]
    if (names.has(write.as))
      fail('nameConflict', path, `${pass.id} writes twice as ${write.as}`, { name: write.as })
    names.add(write.as)
    const resource = findResource(plan, write.resource)
    if (!resource)
      return fail('unknownResource', path, `There is no resource ${write.resource}`, {
        resource: write.resource,
      })
    return { write, resource, path }
  })

  if (pass.type === 'compute') {
    const written = targets.flatMap(({ write, resource }) =>
      resource.kind === 'buffer' ? [{ name: write.as, buffer: resource }] : [],
    )
    const atomics = atomicFields(code, written)
    targets.forEach(({ write, resource, path }, i) => {
      if (resource.kind === 'buffer') {
        addStruct(resource, owners, path, atomics.get(resource.struct))
        declarations.push({
          name: write.as,
          owners,
          code: `var<storage, read_write> ${write.as}: array<${resource.struct}>;`,
          binding: { kind: 'storageBuffer', name: write.as, write: i },
        })
      } else declarations.push(storageTexture(write.as, i, resource, write.layer, owners, plan, path))
    })
    return
  }

  const textures = targets.map(({ write, resource, path }) => {
    if (resource.kind === 'buffer')
      return fail('invalidWrite', path, `Only a compute pass can write the buffer ${resource.id}`, {
        resource: resource.id,
      })
    if (isDepth(resource.format))
      return fail(
        'invalidWrite',
        path,
        `Write ${resource.id} through the depth target of a raster pass`,
        {
          resource: resource.id,
        },
      )
    return { write, resource, path }
  })
  if (!textures.length) return
  declarations.push({
    name: 'Out',
    owners,
    code: `struct Out {\n${textures
      .map(({ write, resource }, i) => {
        return `  @location(${i}) ${write.as}: ${isUint(resource.format) ? 'vec4u' : 'vec4f'},\n`
      })
      .join('')}}`,
  })
  if (pass.type === 'image' && method === 'compute')
    textures.forEach(({ write, resource, path }, i) =>
      declarations.push(storageTexture(`store_${write.as}`, i, resource, write.layer, null, plan, path)),
    )
}

function storageTexture(
  name: string,
  write: number,
  resource: Texture,
  layer: number | undefined,
  owners: ReadonlySet<Id> | null,
  plan: Plan,
  path: Path,
): Generated {
  const { format } = resource
  if (!plan.capabilities.formats[format]?.store)
    fail('formatNotStorable', path, `Compute shaders cannot write ${format} on this device`, {
      resource: resource.id,
      format,
    })
  // One layer can be bound on its own, but a slice of a 3D texture cannot.
  const shape =
    resource.shape === '3d'
      ? '3d'
      : layer !== undefined || (resource.shape ?? '2d') === '2d'
        ? '2d'
        : '2d-array'
  return {
    name,
    owners,
    code: `var ${name}: texture_storage_${shape.replace('-', '_')}<${format}, write>;`,
    binding: { kind: 'storageTexture', name, write, format, shape },
  }
}

/** Fields that the program changes with atomic functions. WGSL wants that in their type,
 * but a buffer only says that they are u32. */
function atomicFields(
  code: readonly Part[],
  written: readonly Readonly<{ name: string; buffer: Buffer }>[],
): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>()
  const mark = (argument: S.Expression) => {
    if (argument.kind !== 'unary' || argument.op !== '&' || argument.operand.kind !== 'member') return
    const { name: field, object } = argument.operand
    let root: S.Expression = object
    while (root.kind === 'index' || root.kind === 'member' || root.kind === 'unary')
      root = root.kind === 'unary' ? root.operand : root.object
    const direct =
      root.kind === 'name' ? written.find(({ name }) => name === (root as S.Name).name) : undefined
    const holders = direct
      ? [direct]
      : written.filter(({ buffer }) => buffer.fields.some(({ name }) => name === field))
    for (const { buffer } of holders)
      found.set(buffer.struct, (found.get(buffer.struct) ?? new Set()).add(field))
  }
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    const node = value as Partial<S.Call>
    if (node.kind === 'call' && node.callee?.name.startsWith('atomic') && node.args?.length)
      mark(node.args[0])
    Object.values(value).forEach(visit)
  }
  if (written.length) for (const { unit } of code) visit(unit.declarations)
  return found
}
