import type { Capabilities, Format } from '../../ir/types'
import type { Binding, LinkedProgram } from '../../shader/types'
import type {
  Bound,
  BufferDescription,
  ComputeWork,
  DeviceBuffer,
  DeviceTexture,
  PipelineDescription,
  RasterWork,
  Rect,
  Target,
  TextureDescription,
} from '../types'
import { DeviceFault } from './fault'
import { attributeTypes, filterable, formatInfo, targetBytes, type AttributeType } from './formats'
import { fullMips, mipSize } from './size'
import { samplerClass, samplerState } from './state'

/** Usage rules that hold on every device. Checking them here gives the same fault, with the
 * same path, whether a mistake is made on WebGPU, WebGL 2 or the recording device. */

type Path = readonly (string | number)[]

const whole = (value: number, least = 1) => Number.isSafeInteger(value) && value >= least

function fail(
  reason: string,
  path: Path,
  message: string,
  context?: Readonly<Record<string, unknown>>,
): never {
  throw new DeviceFault(reason, path, message, context)
}

/** Rejects a texture that the device cannot allocate as described. */
export function checkTexture(texture: TextureDescription, capabilities: Capabilities): void {
  const { label, format, shape, width, height, depth, mips, store, render } = texture
  const { limits } = capabilities
  const context = { ...texture }
  if (![width, height, depth, mips].every((size) => whole(size)))
    fail('textureSize', [label, 'size'], 'Texture sizes must be positive integers', context)
  const support = capabilities.formats[format]
  if (!formatInfo[format] || !support)
    fail('format', [label, 'format'], `This device has no format ${format}`, context)
  const most = shape === '3d' ? limits.textureSize3d : limits.textureSize
  if (width > most || height > most || depth > (shape === '3d' ? most : limits.textureLayers))
    fail('textureSize', [label, 'size'], `Texture is larger than this device allows`, {
      ...context,
      limits: { size: most, layers: limits.textureLayers },
    })
  if (shape === '2d' && depth !== 1)
    fail('textureShape', [label, 'depth'], 'A 2d texture has a depth of 1', context)
  if (shape === 'cube' && (depth !== 6 || width !== height))
    fail('textureShape', [label, 'depth'], 'A cube has six square faces', context)
  if (shape === '3d' && formatInfo[format].kind === 'depth')
    fail('textureShape', [label, 'shape'], 'Depth formats cannot be 3d', context)
  if (mips > fullMips(texture))
    fail('textureMips', [label, 'mips'], `The texture has only ${fullMips(texture)} mips`, context)
  if (render && !support!.render)
    fail('formatUsage', [label, 'format'], `${format} cannot be a render target here`, context)
  if (store && !support!.store)
    fail(
      'formatUsage',
      [label, 'format'],
      `${format} cannot be written by a compute shader here`,
      context,
    )
}

/** Rejects a buffer that the device cannot allocate as described. */
export function checkBuffer(buffer: BufferDescription, capabilities: Capabilities): void {
  const { label, bytes, words, usage } = buffer
  const context = { ...buffer }
  if (!whole(bytes) || bytes % 4)
    fail('bufferSize', [label, 'bytes'], 'Buffer sizes are positive multiples of 4 bytes', context)
  if (!whole(words)) fail('bufferSize', [label, 'words'], 'An element has at least one word', context)
  if (usage.includes('storage') && bytes > capabilities.limits.storageBytes)
    fail('bufferSize', [label, 'bytes'], 'Buffer is larger than a shader can bind', {
      ...context,
      limit: capabilities.limits.storageBytes,
    })
}

/** Rejects a mip, layer or slice that a texture does not have, and returns its size. */
export function checkTarget(target: Target, path: Path): readonly [width: number, height: number] {
  const { texture, mip, layer } = target
  const description = texture.description
  if (!whole(mip, 0) || mip >= description.mips)
    fail('mip', [...path, 'mip'], `${description.label} has no mip ${mip}`, {
      mip,
      mips: description.mips,
    })
  const [width, height, depth] = mipSize(description, mip)
  if (!whole(layer, 0) || layer >= depth)
    fail('layer', [...path, 'layer'], `${description.label} has no layer ${layer}`, {
      layer,
      layers: depth,
    })
  return [width, height]
}

/** Rejects a rectangle that is empty, fractional or reaches outside of `size`. */
export function checkRegion(region: Rect, size: readonly [number, number], path: Path): void {
  const { x, y, width, height } = region
  if (
    ![x, y].every((value) => whole(value, 0)) ||
    ![width, height].every((value) => whole(value)) ||
    x + width > size[0] ||
    y + height > size[1]
  )
    fail('region', path, 'The region lies outside of the texture', { region: { ...region }, size })
}

/** Rejects an upload that does not match its region. Depth is only ever written by drawing,
 * because not every API can upload it. */
export function checkTextureWrite(to: Target, region: Rect, data: ArrayBufferView): void {
  const { label, format } = to.texture.description
  checkRegion(region, checkTarget(to, [label]), [label, 'region'])
  if (formatInfo[format].kind === 'depth')
    fail('depthUpload', [label, 'format'], 'Depth textures are written by raster passes only', {
      format,
    })
  const expected = region.width * region.height * formatInfo[format].bytes
  if (data.byteLength !== expected)
    fail('uploadSize', [label, 'data'], `Expected ${expected} bytes of ${format}`, {
      expected,
      received: data.byteLength,
      region: { ...region },
    })
}

/** Rejects an upload that is unaligned or reaches past the end of a buffer. */
export function checkBufferWrite(buffer: DeviceBuffer, offset: number, data: ArrayBufferView): void {
  const { label, bytes } = buffer.description
  if (!whole(offset, 0) || offset % 4 || data.byteLength % 4 || offset + data.byteLength > bytes)
    fail('uploadRange', [label], 'Buffer writes are aligned to 4 bytes and stay inside the buffer', {
      offset,
      length: data.byteLength,
      bytes,
    })
}

/** Rejects a pipeline that this device cannot run, before any compiler sees it. */
export function checkPipeline(
  description: PipelineDescription,
  capabilities: Capabilities,
  language: 'wgsl' | 'glsl',
): void {
  const { program, targets, raster } = description
  const { label, stages, bindings } = program
  const { limits, formats } = capabilities
  if (!program[language])
    fail('programLanguage', [label], `The program has no ${language.toUpperCase()} source`, {
      program: program.key,
    })
  const compute = stages.includes('compute')
  if (compute ? stages.length !== 1 || raster || targets.length : !stages.includes('vertex') || !raster)
    fail('pipelineStages', [label], 'A pipeline either computes or rasterises', {
      stages,
      raster: !!raster,
      targets: targets.length,
    })
  if (targets.length && !stages.includes('fragment'))
    fail('pipelineStages', [label], 'Colour targets need a fragment stage', { stages })
  if (compute && !capabilities.supports.includes('compute'))
    fail('capability', [label], 'This device cannot run compute shaders', { missing: 'compute' })

  if (targets.length > limits.colorAttachments)
    fail('targetCount', [label, 'targets'], 'Too many colour targets', {
      targets: targets.length,
      limit: limits.colorAttachments,
    })
  targets.forEach(({ format, blend }, i) => {
    const support = formats[format]
    if (formatInfo[format]?.kind === 'depth' || !support?.render)
      fail('formatUsage', [label, 'targets', i], `${format} cannot be a colour target here`, { format })
    if (blend && !support!.blend)
      fail('blend', [label, 'targets', i], `${format} cannot be blended here`, { format, blend })
  })
  const cost = targetBytes(targets.map((target) => target.format))
  if (cost > limits.colorBytes)
    fail('targetBytes', [label, 'targets'], 'The colour targets hold too much data per pixel', {
      bytes: cost,
      limit: limits.colorBytes,
    })

  const count = (kinds: readonly Binding['kind'][]) =>
    bindings.filter((binding) => kinds.includes(binding.kind)).length
  // Every stage of a program sees all of its bindings, so the per stage limits apply to
  // the whole list.
  const uses = [
    ['sampledTextures', count(['texture'])],
    ['samplers', count(['sampler'])],
    ['storageBuffers', count(['buffer', 'storageBuffer'])],
    ['storageTextures', count(['storageTexture'])],
  ] as const
  for (const [limit, used] of uses) {
    // Devices without storage buffers read them from textures and count those themselves.
    if (limit === 'storageBuffers' && language === 'glsl') continue
    if (used > limits[limit])
      fail('bindingCount', [label, 'bindings'], `The program binds too many ${limit}`, {
        limit,
        used,
        allowed: limits[limit],
      })
  }
  bindings.forEach((binding, i) => {
    if (binding.kind === 'uniforms' && binding.layout.size > limits.uniformBytes)
      fail('uniformSize', [label, 'bindings', i], 'The uniforms do not fit into one block', {
        bytes: binding.layout.size,
        limit: limits.uniformBytes,
      })
    if (binding.kind === 'sampler') checkSampler(binding, [label, 'bindings', i])
  })
  if (raster) checkRasterState(label, raster)
}

function checkSampler({ name, sampler }: Extract<Binding, { kind: 'sampler' }>, path: Path) {
  const { filter, mip, anisotropy } = samplerState(sampler)
  if (!whole(anisotropy) || (anisotropy > 1 && (filter !== 'linear' || mip !== 'linear')))
    fail('sampler', [...path, name], 'Anisotropy is an integer and needs linear filtering', {
      ...sampler,
    })
}

function checkRasterState(label: string, raster: NonNullable<PipelineDescription['raster']>) {
  const { depth, topology, vertices } = raster
  if (depth) {
    if (formatInfo[depth.format]?.kind !== 'depth')
      fail('depthFormat', [label, 'depth'], `${depth.format} is not a depth format`, {
        format: depth.format,
      })
    if (depth.bias && !Number.isInteger(depth.bias.constant))
      fail('depthBias', [label, 'depth', 'bias'], 'A constant depth bias is an integer', {
        ...depth.bias,
      })
    if (depth.bias && (topology === 'lines' || topology === 'points'))
      fail('depthBias', [label, 'depth', 'bias'], 'Depth bias applies to triangles only', { topology })
  }
  const locations = new Set<number>()
  vertices.forEach(({ stride, attributes }, slot) => {
    const path = [label, 'vertices', slot]
    if (!whole(stride) || stride % 4)
      fail('vertexLayout', path, 'A vertex stride is a positive multiple of 4 bytes', { stride })
    attributes.forEach(({ location, offset, type }, i) => {
      const info = attributeTypes[type as AttributeType]
      if (!info)
        fail('vertexLayout', [...path, i], `A vertex attribute cannot have the type ${type}`, { type })
      if (!whole(offset, 0) || offset % 4 || offset + info.bytes > stride)
        fail('vertexLayout', [...path, i], 'The attribute lies outside of its element', {
          offset,
          stride,
          type,
        })
      if (locations.has(location))
        fail('vertexLayout', [...path, i], `Location ${location} is used twice`, { location })
      locations.add(location)
    })
  })
}

/** Rejects resources that do not fit the bindings of a program. `null` is only allowed for
 * `draw`, which the device supplies. */
export function checkBindings(
  program: LinkedProgram,
  bound: readonly (Bound | null)[],
  capabilities: Capabilities,
  path: Path,
): void {
  const { bindings } = program
  if (bound.length !== bindings.length)
    fail('bindings', path, `The program needs ${bindings.length} bindings`, {
      program: program.label,
      expected: bindings.length,
      received: bound.length,
    })
  bindings.forEach((binding, i) => checkBinding(binding, bound[i], capabilities, [...path, i]))
}

const expected = {
  view: 'uniform',
  uniforms: 'uniform',
  texture: 'texture',
  sampler: 'sampler',
  buffer: 'buffer',
  storageBuffer: 'buffer',
  storageTexture: 'storageTexture',
} as const

function checkBinding(binding: Binding, bound: Bound | null, capabilities: Capabilities, path: Path) {
  if (binding.kind === 'draw') {
    if (bound) fail('bindings', path, 'The device supplies the draw index itself', { bound: bound.kind })
    return
  }
  const name = 'name' in binding ? binding.name : binding.kind
  if (bound?.kind !== expected[binding.kind])
    fail('bindings', [...path, name], `Expected a ${expected[binding.kind]}`, {
      binding: binding.kind,
      received: bound?.kind ?? null,
    })
  if (
    binding.kind === 'uniforms' &&
    bound.kind === 'uniform' &&
    bound.bytes.length < binding.layout.size
  )
    fail('uniformSize', [...path, name], 'The uniform bytes are shorter than their layout', {
      expected: binding.layout.size,
      received: bound.bytes.length,
    })
  if (
    bound.kind === 'uniform' &&
    (!bound.bytes.length || bound.bytes.length > capabilities.limits.uniformBytes)
  )
    fail('uniformSize', [...path, name], 'The uniform bytes do not fit into one block', {
      received: bound.bytes.length,
      limit: capabilities.limits.uniformBytes,
    })
  if (binding.kind === 'sampler' && bound.kind === 'sampler') {
    checkSampler({ ...binding, sampler: bound.sampler }, path)
    const [declared, received] = [samplerClass(binding.sampler), samplerClass(bound.sampler)]
    // A point sampler is always fine where a filtering one was declared.
    if (declared !== received && !(declared === 'filter' && received === 'point'))
      fail('sampler', [...path, name], `The program expects a ${declared} sampler`, {
        declared,
        received,
      })
  }
  if (bound.kind === 'buffer' && !bound.buffer.description.usage.includes('storage'))
    fail('bufferUsage', [...path, name], 'Shaders read buffers with storage usage only', {
      buffer: bound.buffer.description.label,
      usage: bound.buffer.description.usage,
    })
  if (binding.kind === 'texture' && bound.kind === 'texture')
    checkSampled(binding, bound.texture, bound.mip, capabilities, [...path, name])
  if (binding.kind === 'storageTexture' && bound.kind === 'storageTexture') {
    const description = bound.target.texture.description
    checkTarget(bound.target, [...path, name])
    if (!description.store)
      fail('formatUsage', [...path, name], `${description.label} was not made for storage writes`)
    if (description.format !== binding.format)
      fail('format', [...path, name], `The program writes ${binding.format}`, {
        received: description.format,
      })
    if ((binding.shape === '3d') !== (description.shape === '3d'))
      fail('textureShape', [...path, name], `The program writes a ${binding.shape} texture`, {
        received: description.shape,
      })
    // Storage views of a 3d texture always cover the whole mip.
    if (binding.shape === '3d' && bound.target.layer)
      fail('layer', [...path, name], 'A 3d texture is written as a whole', { layer: bound.target.layer })
  }
}

function checkSampled(
  { sample, shape }: Extract<Binding, { kind: 'texture' }>,
  texture: DeviceTexture,
  mip: number | undefined,
  capabilities: Capabilities,
  path: Path,
) {
  const description = texture.description
  const { format } = description
  if (mip !== undefined) checkTarget({ texture, mip, layer: 0 }, path)
  if (shape !== description.shape)
    fail('textureShape', path, `The program reads a ${shape} texture`, {
      texture: description.label,
      received: description.shape,
    })
  const { kind } = formatInfo[format]
  const fits = {
    uint: kind === 'uint',
    depth: kind === 'depth',
    compare: kind === 'depth',
    unfilterable: kind !== 'uint',
    float: kind === 'float' && filterable(capabilities, format),
  }
  if (!fits[sample])
    fail('sampleType', path, `${format} cannot be read as ${sample} on this device`, {
      texture: description.label,
      format,
      sample,
    })
}

type Use = Readonly<{ texture: DeviceTexture; mip: number; layer: number | null }>
const overlaps = (a: Use, b: Use) =>
  a.texture === b.texture &&
  a.mip === b.mip &&
  (a.layer === null || b.layer === null || a.layer === b.layer)

/** Rejects work that reads what it writes. Results would depend on how the GPU cuts the
 * work into tiles and threads. */
function checkFeedback(
  bound: readonly (readonly (Bound | null)[])[],
  programs: readonly LinkedProgram[],
  written: readonly Use[],
  path: Path,
) {
  const writes = [...written]
  const stored = new Set<DeviceBuffer>()
  bound.forEach((bindings, batch) =>
    bindings.forEach((item, i) => {
      if (item?.kind === 'storageTexture') {
        const { texture, mip, layer } = item.target
        const binding = programs[batch].bindings[i]
        const single = binding.kind === 'storageTexture' && binding.shape === '2d'
        writes.push({ texture, mip, layer: single ? layer : null })
      }
      if (item?.kind === 'buffer' && programs[batch].bindings[i].kind === 'storageBuffer')
        stored.add(item.buffer)
    }),
  )
  if (!writes.length && !stored.size) return
  bound.forEach((bindings, batch) =>
    bindings.forEach((item, i) => {
      if (item?.kind === 'texture') {
        const { texture, mip } = item
        const clash = writes.find(
          (use) =>
            use.texture === texture &&
            (mip === undefined || overlaps(use, { texture, mip, layer: null })),
        )
        if (clash)
          fail(
            'feedback',
            [...path, batch, 'bindings', i],
            `${texture.description.label} is read and written`,
            {
              texture: texture.description.label,
              mip: clash.mip,
            },
          )
      }
      if (
        item?.kind === 'buffer' &&
        programs[batch].bindings[i].kind === 'buffer' &&
        stored.has(item.buffer)
      )
        fail(
          'feedback',
          [...path, batch, 'bindings', i],
          `${item.buffer.description.label} is read and written`,
          { buffer: item.buffer.description.label },
        )
    }),
  )
}

const needUsage = (buffer: DeviceBuffer, usage: 'vertex' | 'index' | 'indirect', path: Path) => {
  const description = buffer.description
  if (!description.usage.includes(usage))
    fail('bufferUsage', path, `${description.label} was not made for ${usage} use`, {
      usage: description.usage,
    })
}

/** Rejects a raster pass whose targets, pipelines and buffers do not fit together. Checks of
 * single resources against bindings are left to `checkBindings`, which devices may cache. */
export function checkRaster(work: RasterWork): void {
  const { label, colors, depth, viewport, scissor, batches } = work
  const attachments = [...colors, ...(depth ? [depth] : [])]
  if (!attachments.length) fail('targetCount', [label], 'A raster pass needs a target')
  let size: readonly [number, number] | undefined
  attachments.forEach((target, i) => {
    const path = target === depth ? [label, 'depth'] : [label, 'colors', i]
    const description = target.texture.description
    const own = checkTarget(target, path)
    if (!description.render)
      fail('formatUsage', path, `${description.label} was not made as a render target`)
    if ((formatInfo[description.format].kind === 'depth') !== (target === depth))
      fail('format', path, `${description.format} is on the wrong side of the pass`, {
        texture: description.label,
      })
    if (size && (own[0] !== size[0] || own[1] !== size[1]))
      fail('targetSize', path, 'All targets of a pass have the same size', {
        expected: size,
        received: own,
      })
    size = own
    if (attachments.slice(0, i).some((other) => overlaps(other, target)))
      fail('feedback', path, `${description.label} is attached twice`)
  })
  colors.forEach(({ clear }, i) => {
    if (clear && (clear.length !== 4 || !clear.every(Number.isFinite)))
      fail('clear', [label, 'colors', i, 'clear'], 'A clear colour has four finite numbers', { clear })
  })
  if (depth && !(depth.clear >= 0 && depth.clear <= 1))
    fail('clear', [label, 'depth', 'clear'], 'Depth lies between 0 and 1', {
      clear: String(depth.clear),
    })
  if (
    ![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  )
    fail('region', [label, 'viewport'], 'The viewport is empty', { viewport: { ...viewport } })
  if (scissor) checkRegion(scissor, size!, [label, 'scissor'])

  batches.forEach((batch, i) => {
    const path = [label, 'batches', i]
    const { targets, raster, program } = batch.pipeline.description
    if (!raster) return fail('pipelineStages', path, `${program.label} is a compute pipeline`)
    const formats = (list: readonly { format: Format }[]) => list.map((item) => item.format).join()
    const attached = colors.map((color) => color.texture.description)
    if (formats(targets) !== formats(attached))
      fail('targetFormat', path, 'The pipeline was made for other colour targets', {
        pipeline: targets.map((target) => target.format),
        pass: attached.map((target) => target.format),
      })
    if (raster.depth?.format !== depth?.texture.description.format)
      fail('targetFormat', path, 'The pipeline was made for another depth target', {
        pipeline: raster.depth?.format ?? null,
        pass: depth?.texture.description.format ?? null,
      })
    if (raster.depth && (raster.depth.write ?? true) && !depth!.write)
      fail('depthWrite', path, 'The pipeline writes depth in a pass that only tests it')
    if (batch.vertices.length !== raster.vertices.length)
      fail(
        'vertexLayout',
        [...path, 'vertices'],
        `The pipeline reads ${raster.vertices.length} vertex buffers`,
        {
          received: batch.vertices.length,
        },
      )
    batch.vertices.forEach((buffer, slot) => needUsage(buffer, 'vertex', [...path, 'vertices', slot]))
    checkDraw(batch, path)
  })
  checkFeedback(
    batches.map((batch) => batch.bindings),
    batches.map((batch) => batch.pipeline.description.program),
    [...colors, ...(depth && (depth.write || depth.load === 'clear') ? [depth] : [])],
    [label, 'batches'],
  )
}

/** Bytes of one record of indirect draw arguments. */
export const recordBytes = (indexed: boolean): number => (indexed ? 20 : 16)

function checkDraw({ draw, indices }: RasterWork['batches'][number], path: Path) {
  const indexed = draw.kind === 'indexed' || (draw.kind === 'indirect' && draw.indexed)
  if (indexed !== !!indices)
    fail(
      'indices',
      path,
      indexed ? 'An indexed draw needs an index buffer' : 'The draw does not use indices',
    )
  if (indices) needUsage(indices, 'index', [...path, 'indices'])
  const counts = draw.kind === 'vertices' ? [draw.count] : [draw.count, draw.first]
  const instances = draw.kind === 'indirect' ? 0 : draw.instances
  if (![...counts, instances].every((value) => whole(value, 0)))
    fail('draw', [...path, 'draw'], 'Draw counts are integers from 0', { counts: counts.map(String) })
  if (draw.kind === 'indexed' && (draw.first + draw.count) * 4 > indices!.description.bytes)
    fail('draw', [...path, 'draw'], 'The draw reads past the end of the index buffer', {
      first: draw.first,
      count: draw.count,
      indices: indices!.description.bytes / 4,
    })
  if (draw.kind === 'indirect') {
    needUsage(draw.args, 'indirect', [...path, 'draw', 'args'])
    const bytes = (draw.first + draw.count) * recordBytes(draw.indexed)
    if (bytes > draw.args.description.bytes)
      fail('draw', [...path, 'draw'], 'The draw reads past the end of its arguments', {
        needed: bytes,
        bytes: draw.args.description.bytes,
      })
  }
}

/** WebGPU guarantees this many per dimension and no known device offers more. */
const mostWorkgroups = 65535

/** Rejects a compute pass whose workgroups or resources do not fit together. */
export function checkCompute(work: ComputeWork): void {
  const { label, pipeline, bindings, workgroups } = work
  const { program, raster } = pipeline.description
  if (raster) fail('pipelineStages', [label], `${program.label} is a raster pipeline`)
  if ('buffer' in workgroups) {
    needUsage(workgroups.buffer, 'indirect', [label, 'workgroups'])
    const { offset, buffer } = workgroups
    if (!whole(offset, 0) || offset % 4 || offset + 12 > buffer.description.bytes)
      fail('workgroups', [label, 'workgroups'], 'The workgroup counts lie outside of their buffer', {
        offset,
      })
    const at = bindings.findIndex((item) => item?.kind === 'buffer' && item.buffer === buffer)
    if (at >= 0 && program.bindings[at]?.kind === 'storageBuffer')
      fail('feedback', [label, 'bindings', at], `${buffer.description.label} is read and written`)
  } else if (!workgroups.every((count) => whole(count, 0) && count <= mostWorkgroups))
    fail(
      'workgroups',
      [label, 'workgroups'],
      `Workgroup counts are integers from 0 to ${mostWorkgroups}`,
      {
        workgroups: workgroups.map(String),
      },
    )
  checkFeedback([bindings], [program], [], [label])
}

/** Rejects a copy between textures that differ in format or do not hold the region. */
export function checkTextureCopy(
  from: Target,
  to: Target,
  width: number,
  height: number,
  layers: number,
): void {
  const [source, target] = [from.texture.description, to.texture.description]
  const path = [target.label, 'copy']
  const plain = (format: Format) => format.replace('-srgb', '')
  if (plain(source.format) !== plain(target.format))
    fail('format', path, 'A copy does not convert between formats', {
      from: source.format,
      to: target.format,
    })
  const region = { x: 0, y: 0, width, height }
  const sizes = [checkTarget(from, [...path, 'from']), checkTarget(to, [...path, 'to'])]
  for (const size of sizes) {
    checkRegion(region, size, path)
    if (formatInfo[source.format].kind === 'depth' && (width !== size[0] || height !== size[1]))
      fail('region', path, 'Depth is copied as a whole mip only', { size, region })
  }
  for (const target of [from, to]) {
    const available = mipSize(target.texture.description, target.mip)[2]
    if (!whole(layers) || target.layer + layers > available)
      fail('layer', path, `${target.texture.description.label} does not have so many layers`, {
        layer: target.layer,
        layers,
        available,
      })
  }
  if (
    from.texture === to.texture &&
    from.mip === to.mip &&
    from.layer < to.layer + layers &&
    to.layer < from.layer + layers
  )
    fail('feedback', path, 'A texture cannot be copied onto itself', { mip: from.mip })
}

/** Rejects a copy between buffers that is unaligned or too long. */
export function checkBufferCopy(from: DeviceBuffer, to: DeviceBuffer, bytes: number): void {
  const path = [to.description.label, 'copy']
  if (!whole(bytes) || bytes % 4 || bytes > from.description.bytes || bytes > to.description.bytes)
    fail('copyRange', path, 'The copy is unaligned or longer than a buffer', {
      bytes,
      from: from.description.bytes,
      to: to.description.bytes,
    })
  if (from === to) fail('feedback', path, 'A buffer cannot be copied onto itself')
}

/** Tells whether `from` is a target in a texture and not a buffer. */
export const isTarget = (from: Target | DeviceBuffer): from is Target => 'texture' in from

/** Rejects a readback outside of its source, and returns the region that is read. */
export function checkRead(from: Target | DeviceBuffer, region: Rect | undefined): Rect {
  if (!isTarget(from)) {
    if (region) fail('region', [from.description.label, 'read'], 'Buffers are read as a whole')
    return { x: 0, y: 0, width: from.description.bytes / 4, height: 1 }
  }
  const path = [from.texture.description.label, 'read']
  const size = checkTarget(from, path)
  const area = region ?? { x: 0, y: 0, width: size[0], height: size[1] }
  checkRegion(area, size, path)
  return area
}

/** Rejects a texture that cannot be shown as it is. */
export function checkPresent(texture: DeviceTexture, capabilities: Capabilities): void {
  const { label, format, shape } = texture.description
  const { kind, encoding } = formatInfo[format]
  if (shape !== '2d' || kind !== 'float' || encoding === 'srgb8' || !filterable(capabilities, format))
    fail(
      'presentFormat',
      [label],
      'Only a filterable 2d texture with display encoded values can be shown',
      {
        format,
        shape,
      },
    )
}
