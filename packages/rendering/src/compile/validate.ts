import { formatInfo, targetBytes } from '../device/shared/formats'
import type {
  Capabilities,
  Capability,
  DebugView,
  Id,
  Module,
  Pass,
  PlannedPass,
  Resource,
  Texture,
  Uniforms,
  Value,
} from '../ir/types'
import { fail, type FaultPath } from '../ir/fault'
import { uniformLayout } from '../shader/layout'
import { carried, type PassNode, type ReadNode, type WriteNode } from './access'
import type { Selection } from './select'
import { checkSize, isLayered, mipExtent, resourceSizes } from './size'
import type { ResourceSize, SurfaceSizes } from './types'

const isTexture = (resource: Resource | null): resource is Texture => resource?.kind === 'texture'

/** Checks what a single resource says about itself and about the textures it refers to. */
export function checkResources(selection: Selection, capabilities: Capabilities): void {
  for (const { item, path } of selection.resources.values()) {
    if (item.kind === 'buffer') {
      const names = new Set<string>()
      for (const field of item.fields) {
        if (names.has(field.name))
          fail(
            'duplicate',
            [...path, 'fields'],
            `Buffer ${item.id} has two fields named ${field.name}`,
            {
              resource: item.id,
              field: field.name,
            },
          )
        names.add(field.name)
      }
      continue
    }
    if (!capabilities.formats[item.format])
      fail(
        'format',
        [...path, 'format'],
        `${capabilities.backend} does not know the format ${item.format} of ${item.id}`,
        { resource: item.id, format: item.format },
      )
    if (item.stages && new Set(item.stages).size !== item.stages.length)
      fail('duplicate', [...path, 'stages'], `The stages of ${item.id} are not unique`, {
        resource: item.id,
        stages: item.stages,
      })
    if (item.size.depth !== undefined && item.size.depth > 1 && !isLayered(item))
      fail(
        'shape',
        [...path, 'size', 'depth'],
        `${item.id} has ${item.size.depth} slices but the shape 2d. Use 2d-array or 3d`,
        { resource: item.id },
      )
    if (item.shape === '3d' && formatInfo[item.format].kind === 'depth')
      fail('shape', [...path, 'shape'], `${item.id} cannot be a volume of the depth format`, {
        resource: item.id,
        format: item.format,
      })
    const { size } = item
    if (size.kind === 'fixed') {
      const depth = item.shape === 'cube' ? 6 : (size.depth ?? 1)
      checkSize(
        item,
        { kind: 'texture', width: size.width, height: size.height, depth, mips: 1 },
        capabilities,
      )
    }
    if (item.shape === 'cube' && size.depth !== undefined && size.depth !== 6)
      fail('shape', [...path, 'size', 'depth'], `The cube ${item.id} has six faces, not ${size.depth}`, {
        resource: item.id,
      })
  }
  checkExtents(selection)
}

function checkExtents({ resources }: Selection): void {
  for (const { item, path } of resources.values()) {
    const chain = [item.id]
    let current: Resource = item
    while (isTexture(current) && current.size.kind === 'relative') {
      const { to } = current.size
      if (to === 'render' || to === 'output') {
        // Two views of one world would make the storage anew in turns, and lose what is in it.
        if ('scope' in item.lifetime && item.lifetime.scope !== 'view')
          fail(
            'sharedSize',
            [...path, 'size'],
            `Several views share ${item.id}, so its size cannot follow the ${to} size of one of them. Give it a fixed size, or the scope view`,
            { resource: item.id, scope: item.lifetime.scope, to, through: chain },
          )
        break
      }
      const next = resources.get(to)?.item
      if (!isTexture(next ?? null))
        fail(
          'unknownResource',
          [...path, 'size', 'to'],
          `The size of ${current.id} refers to ${to}, which is not a texture of this document`,
          { resource: current.id, to },
        )
      if (chain.includes(to))
        fail(
          'sizeCycle',
          [...path, 'size', 'to'],
          `The sizes of ${chain.join(' -> ')} -> ${to} go in a ring`,
          {
            cycle: [...chain, to],
          },
        )
      chain.push(to)
      current = next!
    }
  }
}

// ---------------------------------------------------------------- accesses

/** Checks one write on its own: format, usage, stage and which part of the texture it names. */
export function checkWrite(write: WriteNode): void {
  const { resource, path, write: access } = write
  const { pass } = write.pass
  const at = { pass: pass.id, resource: resource.id }
  if (access.clear !== undefined) checkClear(write, access.clear)
  if (resource.kind === 'buffer') {
    if (pass.type === 'raster' || pass.type === 'image')
      fail(
        'usage',
        path,
        `The ${pass.type} pass ${pass.id} cannot write the buffer ${resource.id}. Use a compute or host pass`,
        at,
      )
    for (const key of ['mip', 'layer', 'blend', 'stage'] as const)
      if (access[key] !== undefined)
        fail('usage', [...path, key], `${resource.id} is a buffer, so ${key} has no meaning`, at)
    return
  }
  const { kind } = formatInfo[resource.format]
  if (kind === 'depth' && !write.depth && pass.type !== 'copy' && pass.type !== 'host')
    fail(
      'usage',
      path,
      `${pass.id} writes the depth texture ${resource.id} as a colour. Use the depth field of a raster pass`,
      { ...at, format: resource.format },
    )
  if (write.depth && kind !== 'depth')
    fail('usage', path, `${resource.id} is not a depth texture but ${resource.format}`, {
      ...at,
      format: resource.format,
    })
  if (access.blend) {
    if (pass.type !== 'raster' && pass.type !== 'image')
      fail('usage', [...path, 'blend'], `A ${pass.type} pass cannot blend`, at)
    if (kind === 'uint')
      fail(
        'blend',
        [...path, 'blend'],
        `${resource.format} of ${resource.id} holds integers, which cannot blend`,
        {
          ...at,
          format: resource.format,
        },
      )
  }
  if (pass.type === 'image') {
    if (access.commutes && !access.blend)
      fail(
        'commutes',
        [...path, 'commutes'],
        `The image pass ${pass.id} replaces every texel of ${resource.id}, so it commutes only with a blend`,
        at,
      )
    if (write.mode === 'modify' && !access.blend && !write.swap)
      fail(
        'modifyWithoutRead',
        path,
        `The image pass ${pass.id} modifies ${resource.id} without reading it, which would discard it. Read it, or set a blend`,
        at,
      )
  }
  checkLayer(resource, access.layer, path, at)
  if (pass.type === 'raster' && access.layer === undefined && hasLayers(resource))
    fail(
      'layer',
      path,
      `The raster pass ${pass.id} must say which layer of ${resource.id} it draws to`,
      { ...at, layers: layersOf(resource) },
    )
}
/** A clear that can never act would look like a promise that nobody keeps. */
function checkClear({ resource, pass: { pass }, path, mode, depth }: WriteNode, clear: Value): void {
  const at = {
    pass: pass.id,
    resource: resource.id,
    clear: typeof clear === 'number' ? clear : [...clear],
  }
  const place = [...path, 'clear']
  if (carried(resource)) {
    const kept = `${resource.id} is ${resource.lifetime.kind} and keeps its content`
    if (mode === 'modify')
      fail('clear', place, `${kept}, so ${pass.id}, which modifies it, never clears it`, at)
    if (pass.type === 'image' || pass.type === 'copy')
      fail(
        'clear',
        place,
        `${kept} while ${pass.id} does not run, and otherwise the pass writes all of it`,
        at,
      )
  }
  if (depth || resource.kind === 'texture') return
  if (typeof clear !== 'number' || !Number.isInteger(clear) || clear < 0 || clear > 0xffffffff)
    fail(
      'clear',
      place,
      `${resource.id} is a buffer. Its clear is one whole number from 0 to 4294967295 that fills every 32-bit word`,
      at,
    )
}

const layersOf = (texture: Texture): number => (texture.shape === 'cube' ? 6 : (texture.size.depth ?? 1))
/** Whether an access without a layer could mean more than one. */
const hasLayers = (texture: Texture): boolean =>
  isLayered(texture) && (layersOf(texture) > 1 || openDepth(texture))
function checkLayer(
  texture: Texture,
  layer: number | undefined,
  path: FaultPath,
  context: Readonly<Record<string, unknown>>,
): void {
  const layers = layersOf(texture)
  if (layer !== undefined && layer >= layers && !openDepth(texture))
    fail(
      'layer',
      [...path, 'layer'],
      `${texture.id} has ${layers} layers, so there is no layer ${layer}`,
      { ...context, layer, layers },
    )
}
/** Checks the mips that a pass names, before anything asks who writes them. */
export function checkMips(node: PassNode, { resources }: Selection): void {
  const { id } = node.pass
  for (const { resource, write, path } of node.writes)
    if (isTexture(resource)) checkMip(resource, write.mip, path, { pass: id })
  for (const { read, path } of node.reads) {
    const resource = resources.get(read.resource)?.item ?? null
    if (isTexture(resource)) checkMip(resource, read.mip, path, { pass: id })
  }
}
// The depth of such a volume follows another texture and is known only at run time.
const openDepth = (texture: Texture) =>
  texture.shape === '3d' &&
  texture.size.kind === 'relative' &&
  texture.size.depth === undefined &&
  texture.size.to !== 'render' &&
  texture.size.to !== 'output'

/** Checks what a debug view names, so that it does not fail only when somebody looks at it. */
export function checkView(view: DebugView, resource: Resource, path: FaultPath): void {
  const context = { view: view.id, resource: resource.id }
  if (resource.kind === 'buffer')
    fail(
      'usage',
      [...path, 'resource'],
      `Debug view ${view.id} shows ${resource.id}, which is a buffer and not a texture`,
      context,
    )
  const { stages = [] } = resource
  if (view.stage !== undefined && !stages.includes(view.stage))
    fail(
      'unknownStage',
      [...path, 'stage'],
      stages.length
        ? `${resource.id} has no stage ${view.stage}. Its stages are ${stages.join(', ')}`
        : `${resource.id} declares no stages, so a debug view must not name one`,
      { ...context, stage: view.stage, stages },
    )
  checkMip(resource, view.mip, path, context)
  checkLayer(resource, view.layer, path, context)
}

function checkMip(
  texture: Texture,
  mip: number | undefined,
  path: FaultPath,
  context: Readonly<Record<string, unknown>>,
): void {
  const mips = texture.mips ?? 1
  if (mip !== undefined && mips !== 'full' && mip >= mips)
    fail('mip', [...path, 'mip'], `${texture.id} has ${mips} mips, so there is no mip ${mip}`, {
      ...context,
      resource: texture.id,
      mip,
      mips,
    })
}

/** Checks one read against the resource it resolved to. */
export function checkRead(node: PassNode, target: ReadNode): void {
  const { resource, read, path } = target
  if (!resource) return
  const { type } = node.pass
  const at = { pass: node.pass.id, resource: resource.id, module: target.module }
  if (read.layer !== undefined && type !== 'copy' && type !== 'readback')
    fail(
      'usage',
      [...path, 'layer'],
      `Only copy and readback passes read a single layer. Bind ${resource.id} whole and name the layer in the shader`,
      at,
    )
  if (resource.kind === 'buffer') {
    for (const key of ['mip', 'layer', 'blend', 'compare'] as const)
      if (read[key] !== undefined)
        fail('usage', [...path, key], `${resource.id} is a buffer, so ${key} has no meaning`, at)
  } else {
    checkLayer(resource, read.layer, path, at)
    if (type === 'readback' && read.layer === undefined && hasLayers(resource))
      fail(
        'layer',
        path,
        `The readback pass ${node.pass.id} must say which layer of ${resource.id} it delivers, for example with reads: [read('${resource.id}', { layer: 0 })]`,
        { ...at, layers: layersOf(resource) },
      )
    const depth = formatInfo[resource.format].kind === 'depth'
    if (read.compare && !depth)
      fail(
        'usage',
        [...path, 'compare'],
        `${resource.id} is ${resource.format}, not a depth texture`,
        at,
      )
  }
  if (read.blend && read.previous !== undefined)
    fail(
      'usage',
      [...path, 'blend'],
      'A read shows either an earlier result or a blend of the newest two',
      at,
    )

  const own = node.writes.filter(
    (write) =>
      write.resource.id === resource.id &&
      (write.mip === null || read.mip === undefined || read.mip === write.mip),
  )
  if (!own.length || read.previous !== undefined || node.pass.type === 'host') return
  const advice = `Copy ${resource.id} with a copy pass first, or read a mip that the pass does not write`
  for (const write of own) {
    if (node.pass.type !== 'image' && node.pass.type !== 'compute')
      fail(
        'readsTarget',
        path,
        `The ${node.pass.type} pass ${node.pass.id} reads ${resource.id} while it writes it. ${advice}`,
        at,
      )
    if (resource.kind === 'buffer')
      fail(
        'readsTarget',
        path,
        `${node.pass.id} binds ${resource.id} to read and to write. A write with the mode modify can do both`,
        at,
      )
    const whole = write.layer === null && (resource.mips ?? 1) === 1
    if (!whole || write.write.blend || resource.lifetime.kind === 'external')
      fail(
        'readsTarget',
        path,
        `${node.pass.id} reads ${resource.id} and writes a new version of it. That works only for a whole texture of the graph with one mip and without a blend. ${advice}`,
        { ...at, lifetime: resource.lifetime.kind },
      )
    if (node.pass.type === 'compute' && write.mode === 'modify')
      fail(
        'readsTarget',
        path,
        `The compute pass ${node.pass.id} modifies ${resource.id} and reads the old version, so texels it skips would be lost. Write every texel with the mode replace`,
        at,
      )
    write.swap = true
  }
}

// ---------------------------------------------------------------- passes

/** Checks the parts of a pass that do not depend on its method. */
export function checkPass(node: PassNode, selection: Selection): void {
  const { pass, path } = node
  const evaluation = pass.evaluation
  if (evaluation) {
    if (!pass.writes?.some((w) => w.as === evaluation.output))
      fail(
        'evaluationOutput',
        [...path, 'evaluation', 'output'],
        'The declared output must name a write of the same pass.',
      )
    const used = new Set<string>()
    for (const [index, { read }] of evaluation.samples.entries()) {
      if (used.has(read) || !pass.reads?.some((r) => r.as === read))
        fail(
          'evaluationRead',
          [...path, 'evaluation', 'samples', index, 'read'],
          'Each footprint must refer to a distinct read of this pass.',
        )
      used.add(read)
    }
  }
  if (pass.cycle !== undefined && !selection.cycles.has(pass.cycle))
    fail(
      'unknownCycle',
      [...path, 'cycle'],
      `Pass ${pass.id} belongs to the unknown cycle ${pass.cycle}`,
      {
        pass: pass.id,
        cycle: pass.cycle,
        known: [...selection.cycles.keys()],
      },
    )
  if (!node.writes.length && !pass.effect && pass.type !== 'present' && pass.type !== 'readback')
    fail(
      'noOutput',
      path,
      `Pass ${pass.id} writes nothing. Declare what it writes, or set effect if it acts on something outside the graph`,
      { pass: pass.id },
    )
  const names = new Map<string, FaultPath>()
  const claim = (name: string, at: FaultPath) => {
    if (names.has(name))
      fail('duplicateName', at, `Pass ${pass.id} uses the name ${name} for two things`, {
        pass: pass.id,
        name,
        other: names.get(name),
      })
    names.set(name, at)
  }
  if ('program' in pass) {
    pass.reads?.forEach((item, i) => claim(item.as, [...path, 'reads', i, 'as']))
    for (const name of Object.keys(pass.samplers ?? {})) claim(name, [...path, 'samplers', name])
    const outputs = new Set<string>()
    pass.writes?.forEach((item, i) => {
      if (outputs.has(item.as))
        fail(
          'duplicateName',
          [...path, 'writes', i, 'as'],
          `Pass ${pass.id} has two outputs named ${item.as}`,
          {
            pass: pass.id,
            name: item.as,
          },
        )
      outputs.add(item.as)
    })
  } else
    for (const key of ['uniforms', 'samplers'] as const)
      // The uniforms of a host pass are the arguments of its operation.
      if (pass[key] && !(pass.type === 'host' && key === 'uniforms'))
        fail(
          'usage',
          [...path, key],
          `The ${pass.type} pass ${pass.id} has no shader that could use ${key}`,
          {
            pass: pass.id,
          },
        )
  if (pass.type === 'raster') checkRaster(node, pass, selection)
  if (pass.type === 'compute' && 'cover' in pass.workgroups)
    if (!isTexture(selection.resources.get(pass.workgroups.cover)?.item ?? null))
      fail(
        'unknownResource',
        [...path, 'workgroups', 'cover'],
        `${pass.workgroups.cover} is not a texture`,
        {
          pass: pass.id,
          resource: pass.workgroups.cover,
        },
      )
  if (pass.type === 'copy') checkCopy(node, pass, selection)
}

function checkRaster(node: PassNode, pass: Extract<Pass, { type: 'raster' }>, selection: Selection) {
  const { path } = node
  const locations = new Set<number>()
  pass.vertices?.forEach((vertices, i) => {
    const source = selection.resources.get(vertices.buffer)?.item
    if (source?.kind !== 'buffer') return
    vertices.attributes.forEach((attribute, k) => {
      const at = [...path, 'vertices', i, 'attributes', k]
      const field = source.fields.find((item) => item.name === attribute.field)
      const context = { pass: pass.id, buffer: source.id, field: attribute.field }
      if (!field)
        fail('unknownField', [...at, 'field'], `Buffer ${source.id} has no field ${attribute.field}`, {
          ...context,
          fields: source.fields.map((item) => item.name),
        })
      if (/^(mat|array)/.test(field.type))
        fail('vertexType', [...at, 'field'], `A vertex attribute cannot be ${field.type}`, context)
      if (locations.has(attribute.location))
        fail(
          'duplicate',
          [...at, 'location'],
          `Two attributes use the location ${attribute.location}`,
          context,
        )
      locations.add(attribute.location)
    })
  })
  if (pass.draw.kind === 'indexed' && !pass.indices)
    fail(
      'indices',
      [...path, 'indices'],
      `Pass ${pass.id} draws with indices but names no index buffer`,
      {
        pass: pass.id,
      },
    )
  if (pass.indices && pass.draw.kind !== 'indexed' && pass.draw.kind !== 'indirect')
    fail(
      'indices',
      [...path, 'indices'],
      `Pass ${pass.id} names an index buffer that its draw does not use`,
      {
        pass: pass.id,
        draw: pass.draw.kind,
      },
    )
  if (pass.materials && pass.draw.kind !== 'indirect')
    fail(
      'materials',
      [...path, 'materials'],
      `Pass ${pass.id} draws the materials of ${pass.materials}, which needs an indirect draw with one range per material`,
      { pass: pass.id, set: pass.materials },
    )
}

function checkCopy(node: PassNode, pass: Extract<Pass, { type: 'copy' }>, { resources }: Selection) {
  const from = resources.get(pass.from)?.item
  const to = resources.get(pass.to)?.item
  if (!from || !to) return
  const context = { pass: pass.id, from: from.id, to: to.id }
  if (from.id === to.id)
    fail('copy', node.path, `Pass ${pass.id} copies ${from.id} onto itself`, context)
  if (isTexture(from) && isTexture(to)) {
    if (from.format !== to.format)
      fail('copy', node.path, `${from.id} is ${from.format} but ${to.id} is ${to.format}`, context)
    return
  }
  if (
    from.kind !== to.kind ||
    (from.kind === 'buffer' &&
      to.kind === 'buffer' &&
      from.fields.map((field) => field.type).join() !== to.fields.map((field) => field.type).join())
  )
    fail('copy', node.path, `${from.id} and ${to.id} do not have the same layout`, context)
}

/** Needs of a pass that this device does not meet, including those of its modules. */
export const missingNeeds = (node: PassNode, supported: ReadonlySet<Capability>): Capability[] => [
  ...new Set(
    [...(node.pass.needs ?? []), ...node.modules.flatMap((module) => module.needs ?? [])].filter(
      (need) => !supported.has(need),
    ),
  ),
]

// ---------------------------------------------------------------- device limits

/** Whether every output of an image pass can be written from a compute shader. */
export function fitsCompute(node: PassNode, capabilities: Capabilities): boolean {
  if (!capabilities.supports.includes('compute') || !capabilities.supports.includes('storageWrite'))
    return false
  return (
    node.writes.length <= capabilities.limits.storageTextures &&
    node.writes.every(
      ({ write, resource }) =>
        !write.blend && isTexture(resource) && capabilities.formats[resource.format]?.store,
    )
  )
}
/** Explains why the outputs of a pass cannot be colour attachments together, or returns null. */
export function attachmentProblem(node: PassNode, capabilities: Capabilities): string | null {
  const { limits, formats, backend } = capabilities
  const colors = node.writes.filter((write) => !write.depth)
  for (const { write, resource } of colors) {
    if (!isTexture(resource)) continue
    const support = formats[resource.format]
    if (!support?.render) return `${backend} cannot render to ${resource.format} of ${resource.id}`
    if (write.blend && !support.blend)
      return `${backend} cannot blend ${resource.format} of ${resource.id}`
  }
  if (colors.length > limits.colorAttachments)
    return `it has ${colors.length} colour outputs and ${backend} allows ${limits.colorAttachments}`
  const bytes = targetBytes(colors.map(({ resource }) => (resource as Texture).format))
  if (bytes > limits.colorBytes)
    return `its colour outputs take ${bytes} bytes per pixel and ${backend} allows ${limits.colorBytes}`
  return null
}

function uniformBytes(groups: readonly (Uniforms | undefined)[]): number {
  // Modules may bring the same uniform as the pass, and it takes up room once.
  const types = new Map(
    groups.flatMap((group) => Object.entries(group ?? {}).map(([name, { type }]) => [name, type])),
  )
  return uniformLayout([...types].map(([name, type]) => ({ name, type }))).size
}

/** Compares what a pass binds with the device, before any pipeline exists. Only what the pass
 * itself declares is certain to be bound. The linker drops what modules bring and nobody
 * calls and counts again, so going over the limit with them is only worth a note. */
export function checkLimits(
  node: PassNode,
  method: PlannedPass['method'],
  capabilities: Capabilities,
  notes: string[],
): void {
  const { limits, backend } = capabilities
  const { pass, path } = node
  if (method === 'fragment' || method === 'raster') {
    const problem = attachmentProblem(node, capabilities)
    if (problem)
      fail('attachments', [...path, 'writes'], `Pass ${pass.id} cannot run: ${problem}`, {
        pass: pass.id,
      })
    const depth = node.writes.find((write) => write.depth)?.resource ?? node.depthRead?.resource
    if (depth && isTexture(depth) && !capabilities.formats[depth.format]?.render)
      fail(
        'attachments',
        [...path, 'depth'],
        `${backend} cannot render to ${depth.format} of ${depth.id}`,
        {
          pass: pass.id,
          resource: depth.id,
        },
      )
  }
  if (pass.type === 'compute')
    for (const write of node.writes)
      if (isTexture(write.resource) && !capabilities.formats[write.resource.format]?.store)
        fail(
          'storageFormat',
          write.path,
          `A compute shader cannot write ${write.resource.format} of ${write.resource.id} on ${backend}`,
          { pass: pass.id, resource: write.resource.id, format: write.resource.format },
        )
  for (const { resource, write } of node.writes) {
    const zero = [write.clear ?? 0].flat().every((value) => value === 0)
    if (isTexture(resource) && !zero && !capabilities.formats[resource.format]?.render)
      fail(
        'clear',
        [...path, 'writes'],
        `${backend} can clear ${resource.format} of ${resource.id} to 0 only`,
        { pass: pass.id, resource: resource.id, format: resource.format },
      )
  }
  if (!('program' in pass)) return
  const written = method === 'compute' ? node.writes : []
  const storage = written.filter((write) => write.resource.kind === 'buffer').length
  const asTexture = !capabilities.supports.includes('compute')
  const count = (reads: readonly ReadNode[], modules: readonly Module[]) => {
    const buffers = reads.filter((target) => target.resource?.kind === 'buffer').length
    const textures = reads.length - buffers + reads.filter((target) => target.read.blend).length
    const samplers = new Map(
      [pass.samplers, ...modules.map((module) => module.samplers)].flatMap((group) =>
        Object.entries(group ?? {}),
      ),
    )
    return {
      sampledTextures: textures + (asTexture ? buffers : 0),
      samplers: samplers.size,
      storageBuffers: storage + (asTexture ? 0 : buffers),
      storageTextures: written.length - storage,
      uniformBytes: uniformBytes([pass.uniforms, ...modules.map((module) => module.uniforms)]),
    }
  }
  const certain = count(
    node.reads.filter((target) => target.module === null),
    [],
  )
  const possible = count(node.reads, node.modules)
  for (const name of Object.keys(certain) as (keyof typeof certain)[]) {
    const allowed = limits[name]
    if (certain[name] > allowed)
      fail(
        'limit',
        path,
        `Pass ${pass.id} uses ${certain[name]} ${name}, and ${backend} allows ${allowed}`,
        {
          pass: pass.id,
          limit: name,
          used: certain[name],
          allowed,
          reads: node.reads.map((target) => ({ resource: target.read.resource, module: target.module })),
        },
      )
    if (possible[name] > allowed)
      notes.push(
        `Pass ${pass.id} and its modules declare ${possible[name]} ${name}, and ${backend} allows ${allowed}. It runs only if its shader leaves some of them unused`,
      )
  }
}

// ---------------------------------------------------------------- sizes

/** Sizes at which relative extents are compared. They are odd on purpose, because rounding
 * hides a difference at even ones. */
export const probes: readonly SurfaceSizes[] = [
  { render: [1920, 1080], output: [1920, 1080] },
  { render: [1287, 731], output: [1931, 1097] },
  { render: [853, 487], output: [3841, 2161] },
]

/** Rejects attachments, and the two sides of a copy, whose sizes differ at some resolution. */
export function checkTargets(nodes: readonly PassNode[], selection: Selection): void {
  const resources = new Map([...selection.resources].map(([id, { item }]) => [id, item]))
  const inputs = new Proxy(
    {},
    { get: () => 1, has: () => true, getOwnPropertyDescriptor: () => descriptor },
  )
  for (const surface of probes) {
    const sizes = resourceSizes(resources, surface, inputs)
    for (const node of nodes) {
      if (node.pass.type === 'host' || node.pass.type === 'compute') continue
      const areas = [...node.writes, ...(node.depthRead ? [depthArea(node)] : [])]
        .filter((write) => isTexture(write.resource))
        .map((write): { write: Area; area: number[] | null } => ({ write, area: areaOf(write, sizes) }))
      if (node.pass.type === 'copy' && areas.length) {
        const read = node.reads[0]
        if (isTexture(read.resource)) {
          const { mip = 0, layer = null } = read.read
          const from = { resource: read.resource, mip, layer }
          areas.push({ write: from, area: areaOf(from, sizes) })
          const [{ write: to }] = areas
          const chains = [from, to].map(
            ({ resource }) => (sizes[resource.id] as Extract<ResourceSize, { kind: 'texture' }>).mips,
          )
          // Without a mip on either side the copy takes the whole chain.
          if (node.writes[0].write.mip === undefined && read.read.mip === undefined)
            if (chains[0] !== chains[1])
              fail(
                'copy',
                node.path,
                `Pass ${node.pass.id} copies all mips, but ${from.resource.id} has ${chains[0]} and ${to.resource.id} has ${chains[1]} at ${surface.render.join(' x ')}. Name a mip in its read or its write`,
                { pass: node.pass.id, from: from.resource.id, to: to.resource.id, mips: chains },
              )
        }
      }
      const [first, ...others] = areas.filter((item) => item.area !== null)
      for (const other of others)
        if (other.area!.join() !== first.area!.join())
          fail(
            'targetSize',
            node.path,
            `Pass ${node.pass.id} combines ${first.write.resource.id} and ${other.write.resource.id}, which differ in size: ${first.area!.join(' x ')} and ${other.area!.join(' x ')} at ${surface.render.join(' x ')}`,
            {
              pass: node.pass.id,
              resources: [first.write.resource.id, other.write.resource.id],
              sizes: [first.area, other.area],
            },
          )
    }
  }
}
const descriptor = { value: 1, configurable: true, enumerable: true, writable: true }
const depthArea = (node: PassNode) => ({
  resource: node.depthRead!.resource!,
  mip: 0,
  layer: (node.pass as Extract<Pass, { type: 'raster' }>).depth!.layer ?? null,
})
type Area = Readonly<{ resource: Resource; mip: number | null; layer: number | null }>
function areaOf(write: Area, sizes: Readonly<Record<Id, ResourceSize>>): number[] | null {
  const size = sizes[write.resource.id]
  if (size.kind !== 'texture' || !isTexture(write.resource)) return null
  // A mip that does not exist at this size is skipped when the frame is scheduled.
  if ((write.mip ?? 0) >= size.mips) return null
  const [width, height, depth] = mipExtent(write.resource, size, write.mip ?? 0)
  return [width, height, write.layer === null ? depth : 1]
}
