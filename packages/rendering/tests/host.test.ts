import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createRecordingDevice,
  uniformValues,
  type RecordingDevice,
  type RecordingOptions,
} from '../src/device/recording'
import type { PipelineDescription } from '../src/device/types'
import { boxMesh, createRenderer, createRendererResult, type HostModule } from '../src/host'
import {
  buffer,
  cycle,
  debugView,
  extent,
  f32,
  feature,
  input,
  lever,
  lifetime,
  pass,
  read,
  render,
  texture,
  update,
  wgsl,
  write,
  type Document,
} from '../src/index'
import { viewLayout } from '../src/shader/layout'
import { basic, camera, codeOf, output, run, setup, uniformsOf, world } from './host-kit'

/** The `view` block that a piece of recorded work saw. */
function viewOf(work: ReturnType<ReturnType<typeof setup>['work']>[number]) {
  const { bindings } = work.kind === 'compute' ? work : work.batches[0]
  const block = bindings.find((item) => item.name === 'view')
  assert.ok(block?.kind === 'uniform')
  return uniformValues(viewLayout, Uint8Array.from(block.bytes))
}
/** A device without compute shaders and storage writes, like WebGL 2. */
const glslOnly: RecordingOptions = { compute: false }
const constant = wgsl`
  fn kernel(id: vec3u) -> Out {
    return Out(vec4f(u.value));
  }
`
/** Fills a texture with a uniform. */
const fill = (id: string, resource: string, value = f32(1), more = {}) =>
  pass.image(id, {
    writes: [write(resource, { as: 'color' })],
    uniforms: { value },
    program: constant,
    ...more,
  })
const blank = (id: string, ...parts: Parameters<typeof feature>[2][]) =>
  render.define(id, feature('test', { category: 'test', description: 'Test.' }, ...parts))

test('a world is drawn through scene upload, geometry, history and presentation', async () => {
  const { view, all, work, device } = setup()
  const main = await view()
  run(main, 2)
  assert.deepEqual(
    main.plan.passes.map(({ pass }) => pass.id),
    ['scene.upload', 'geometry.draw', 'temporal.resolve', 'output.encode', 'output.present'],
  )
  const [draw] = work('geometry.draw')
  assert.equal(draw.kind, 'raster')
  if (draw.kind !== 'raster') return
  assert.deepEqual(draw.viewport, { x: 0, y: 0, width: 64, height: 32 })
  assert.equal(draw.batches.length, 2, 'one draw range per material')
  assert.deepEqual(
    draw.batches.map((item) => item.draw.kind === 'indirect' && item.draw.count),
    [1, 1],
  )
  assert.equal(all('present').length, 2)
  assert.deepEqual(device.surfaceSize, [64, 32])
  assert.deepEqual(
    work('temporal.resolve').map((item) => uniformsOf(item).valid_history),
    [[0], [1]],
  )
})

test('views share pipelines and the world, and keep their own images', async () => {
  const { view, all, device } = setup()
  const a = await view({ id: 'a' })
  run(a)
  const pipelines = all('createPipeline').length
  const uploads = all('writeBuffer').length
  const buffers = all('createBuffer').length
  const b = await view({ id: 'b', world: world() })
  run(b)
  assert.equal(all('createPipeline').length, pipelines)
  assert.equal(all('writeBuffer').length, uploads, 'the world is on the GPU already')
  assert.equal(all('createBuffer').length, buffers)
  assert.equal(b.inspect().metrics['render.pipeline.cache.hit'], pipelines)
  const color = (name: string) => device.live.filter((item) => item.startsWith(name)).length
  assert.equal(color('display.color'), 2)
  a.dispose()
  assert.equal(color('display.color'), 1)
  run(b)
  b.dispose()
  assert.deepEqual(device.live, [])
})

test('GPU measurements have a device-wide order even across interleaved and replaced renderers', async () => {
  const device = createRecordingDevice()
  const a = createRenderer({ device }),
    b = createRenderer({ device })
  const make = (renderer: typeof a) =>
    renderer.view({ id: 'eye', document: basic, world: world(), camera, size: [64, 32] })
  const first = await make(a),
    other = await make(b)
  const serial: number[] = []
  for (const [view, frame] of [
    [first, 0],
    [other, 0],
    [first, 1],
  ] as const) {
    run(view)
    serial.push(device.timing()!.frame)
    assert.equal(view.inspect().timing?.frame, frame)
  }
  a.dispose()
  b.dispose()
  const c = createRenderer({ device })
  const replacement = await make(c)
  run(replacement)
  serial.push(device.timing()!.frame)
  assert.deepEqual(serial, [1, 2, 3, 4])
  assert.equal(replacement.inspect().timing?.frame, 0)
  c.dispose()
  assert.deepEqual(device.live, [])
  device.dispose()
})

test('disposing the renderer releases everything it made', async () => {
  const { view, renderer, device } = setup()
  const main = await view()
  run(main, 3)
  await view({ id: 'other', world: world('elsewhere') })
  assert.ok(device.live.length > 10)
  renderer.dispose()
  assert.deepEqual(device.live, [])
  assert.throws(() => run(main), codeOf('render.disposed'))
  await assert.rejects(view({ id: 'late' }), codeOf('render.disposed'))
})

test('a new size makes new storage and starts history again', async () => {
  const { view, work, device } = setup()
  const main = await view()
  let next = run(main, 2)
  await main.update({ size: [100, 50], scale: [1, 2] })
  next = run(main, 2, next)
  const resolves = work('temporal.resolve')
  assert.deepEqual(
    resolves.map((item) => uniformsOf(item).valid_history[0]),
    [0, 1, 0, 1],
  )
  assert.deepEqual(
    resolves.map((item) => item.kind === 'raster' && [item.viewport.width, item.viewport.height]),
    [
      [64, 32],
      [64, 32],
      [50, 25],
      [50, 25],
    ],
  )
  const seen = work('geometry.draw').map((item) => viewOf(item).historyValid[0])
  assert.deepEqual(seen, [0, 1, 0, 1])
  assert.deepEqual(device.surfaceSize, [100, 50])
  assert.equal(device.live.filter((item) => item.startsWith('scene.resolved')).length, 2)
})

test('the render size changes from frame to frame without a cut in the movement', async () => {
  const { view, work } = setup()
  const main = await view()
  let next = run(main, 2)
  await main.update({ scale: [1, 2] })
  next = run(main, 2, next)
  // Content of the render size is lost, but the previous camera and output size content are not.
  assert.deepEqual(
    work('temporal.resolve').map((item) => uniformsOf(item).valid_history[0]),
    [0, 1, 0, 1],
  )
  const seen = () => work('geometry.draw').map((item) => viewOf(item).historyValid[0])
  assert.deepEqual(seen(), [0, 1, 1, 1])
  await main.update({ world: world('another') })
  run(main, 2, next)
  assert.deepEqual(seen(), [0, 1, 1, 1, 0, 1])
})

test('a cut invalidates history without new storage', async () => {
  const { view, work, all } = setup()
  const main = await view()
  run(main, 2)
  const textures = all('createTexture').length
  main.render({ time: 5, delta: 1 / 60, cut: true })
  assert.equal(uniformsOf(work('temporal.resolve').at(-1)!).valid_history[0], 0)
  assert.equal(all('createTexture').length, textures)
})

/** A recording device whose pipelines wait until they are told to be ready. */
function slowDevice() {
  const device = createRecordingDevice()
  const waiting: (() => void)[] = []
  let slow = false
  const create = device.createPipeline.bind(device)
  const patched: RecordingDevice = Object.create(device, {
    createPipeline: {
      value: async (description: PipelineDescription) => {
        if (slow) await new Promise<void>((resolve) => waiting.push(resolve))
        return create(description)
      },
    },
  })
  return {
    device: patched,
    hold: () => void (slow = true),
    release: () => {
      slow = false
      waiting.splice(0).forEach((resolve) => resolve())
    },
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve))

test('the old plan is drawn until everything of the new one is ready', async () => {
  const slow = slowDevice()
  const { view } = setup({ device: slow.device })
  const main = await view()
  let next = run(main)
  slow.hold()
  const dim = render.define('dim', basic, render.override(output('scene.resolved', 0.5)))
  let done = false
  const updating = main.update({ document: dim, size: [32, 32] }).then(() => void (done = true))
  await settle()
  assert.equal(main.plan.document.id, 'basic')
  next = run(main, 1, next)
  assert.deepEqual(slow.device.surfaceSize, [64, 32], 'the size waits for the document it came with')
  assert.equal(done, false)
  slow.release()
  await updating
  assert.equal(main.plan.document.id, 'dim')
  slow.device.clear()
  run(main, 1, next)
  assert.deepEqual(slow.device.surfaceSize, [32, 32])
  assert.equal(slow.device.commands.filter((item) => item.kind === 'createPipeline').length, 0)
  main.dispose()
  assert.deepEqual(slow.device.live, [], 'the pipelines of both plans are gone')
})

test('only the newest of several updates takes effect, with what the others brought', async () => {
  const slow = slowDevice()
  const { view } = setup({ device: slow.device })
  const main = await view()
  slow.hold()
  const variant = (id: string, scale: number) =>
    render.define(id, basic, render.override(output('scene.resolved', scale)))
  const first = main.update({ document: variant('first', 0.3), size: [16, 16] })
  const second = main.update({ document: variant('second', 0.4) })
  await settle()
  slow.release()
  await Promise.all([first, second])
  assert.equal(main.plan.document.id, 'second')
  run(main)
  assert.deepEqual(slow.device.surfaceSize, [16, 16])
  main.dispose()
  assert.deepEqual(slow.device.live, [])
})

test('a document that does not compile leaves the view as it was', async () => {
  const { view, work } = setup()
  const main = await view()
  run(main)
  const broken = render.define(
    'broken',
    basic,
    feature(
      'extra',
      { category: 'test', description: 'Test.' },
      texture('extra.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
      pass.image('extra.fill', {
        effect: true,
        writes: [write('extra.color', { as: 'color' })],
        program: 'fn kernel(id: vec3u) -> Out {\n  return missing(id);\n}\n',
      }),
    ),
  )
  await assert.rejects(main.update({ document: broken }), /missing/)
  assert.equal(main.plan.document.id, 'basic')
  run(main, 1, 1)
  assert.equal(work('output.encode').length, 2)
})

test('history survives an update that does not touch it', async () => {
  const { view, work } = setup()
  const main = await view()
  const next = run(main, 2)
  await main.update({
    document: render.define('dim', basic, render.override(output('scene.resolved', 0.5))),
  })
  run(main, 1, next)
  assert.equal(uniformsOf(work('temporal.resolve').at(-1)!).valid_history[0], 1)
})

test('a debug view replaces the final image and gives it back', async () => {
  const { view, all, work } = setup()
  const main = await view()
  let next = run(main)
  await main.show('depth')
  next = run(main, 1, next)
  assert.equal(work('debug.show').length, 1)
  assert.equal(work('output.encode').length, 1)
  assert.match(all('present').at(-1)!.from, /^debug\.color/)
  await main.show(null)
  run(main, 1, next)
  assert.match(all('present').at(-1)!.from, /^display\.color/)
  await assert.rejects(main.show('nothing'), codeOf('render.unknownDebugView'))
  run(main, 1, next + 1)
  assert.match(all('present').at(-1)!.from, /^display\.color/)
})

test('debug views show every kind of texture', async () => {
  const shapes = [
    ['2d', 'rgba16float', 1],
    ['2d-array', 'rgba16float', 4],
    ['3d', 'rgba16float', 4],
    ['cube', 'rgba16float', 6],
    ['2d', 'r32uint', 1],
  ] as const
  for (const recording of [{}, glslOnly]) {
    const { view, work } = setup({ recording })
    for (const [i, [shape, format, depth]] of shapes.entries()) {
      const layered = shape === '2d-array' || shape === 'cube'
      const document = blank(
        `shape${i}`,
        texture('test.color', {
          format,
          shape,
          size: extent.fixed(16, 16, depth > 1 ? depth : undefined),
          lifetime: lifetime.frame(),
        }),
        fill('test.fill', 'test.color', f32(1), {
          effect: true,
          ...(format === 'r32uint' && {
            program: 'fn kernel(id: vec3u) -> Out {\n  return Out(vec4u(u32(u.value)));\n}\n',
          }),
        }),
        debugView('test.view', {
          description: 'The texture.',
          resource: 'test.color',
          // Both the value and the place in the picture can be used.
          show: 'value.xyz * uv.x',
          ...((layered || shape === '3d') && { layer: 2 }),
        }),
      )
      const main = await view({ id: `${shape}.${format}`, document })
      await main.show('test.view')
      run(main)
    }
    assert.equal(work('debug.show').length, shapes.length)
  }
})

test('a volume is drawn slice by slice', async () => {
  const { view, work } = setup({ recording: glslOnly })
  const main = await view({
    document: blank(
      'layers',
      texture('test.color', {
        format: 'rgba16float',
        shape: '3d',
        size: extent.fixed(8, 8, 3),
        lifetime: lifetime.frame(),
      }),
      fill('test.fill', 'test.color', f32(1), { effect: true }),
    ),
  })
  run(main)
  const colors = work('test.fill').map((item) => item.kind === 'raster' && item.colors[0])
  assert.deepEqual(
    colors.map((item) => item && [item.layer, item.load]),
    [
      [0, 'discard'],
      [1, 'discard'],
      [2, 'discard'],
    ],
  )
})

test('passes that differ only in mips and values share one pipeline', async () => {
  const { view, all, work } = setup()
  const heard: string[] = []
  const steps = [1, 2, 3]
  const main = await view({
    progress: ({ done, total }) => heard.push(`${done}/${total}`),
    document: blank(
      'chain',
      texture('chain.color', {
        format: 'rgba16float',
        mips: 4,
        size: extent.fixed(8, 8),
        lifetime: lifetime.frame(),
      }),
      pass.image('chain.mip0', {
        writes: [write('chain.color', { as: 'color', mip: 0 })],
        program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
      }),
      ...steps.map((mip) =>
        pass.image(`chain.mip${mip}`, {
          effect: true,
          reads: [read('chain.color', { as: 'finer', mip: mip - 1 })],
          writes: [write('chain.color', { as: 'color', mip })],
          uniforms: { weight: f32(mip) },
          program:
            'fn kernel(id: vec3u) -> Out { return Out(textureLoad(finer, id.xy * 2u, 0) * u.weight); }',
        }),
      ),
    ),
  })
  run(main)
  assert.equal(all('createPipeline').length, 2)
  assert.deepEqual(
    steps.map((mip) => uniformsOf(work(`chain.mip${mip}`)[0]).weight),
    steps.map((mip) => [mip]),
  )
  assert.deepEqual([heard[0], heard.at(-1)], ['0/4', '4/4'])
})

test('levers change uniforms and stay within their levels', async () => {
  const { view, work } = setup()
  const main = await view()
  main.setLever('temporal.weight', 0.6)
  run(main)
  assert.ok(Math.abs(uniformsOf(work('temporal.resolve')[0]).weight[0] - 0.6) < 1e-6)
  assert.throws(() => main.setLever('temporal.weight', 2), codeOf('render.outOfRange'))
  assert.throws(() => main.setLever('nothing', 1), codeOf('render.unknownLever'))
})

test('a scale lever renders into a part of the storage', async () => {
  const { view, work, all } = setup()
  const document = blank(
    'scaled',
    texture('half.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
    fill('half.fill', 'half.color', f32(1), { effect: true }),
    lever('half.scale', {
      description: 'Resolution.',
      controls: { kind: 'scale', resources: ['half.color'] },
      levels: [0.5, 1],
    }),
  )
  const main = await view({ document })
  main.setLever('half.scale', 0.5)
  run(main, 2)
  const [drawn] = work('half.fill')
  assert.deepEqual(drawn.kind === 'raster' && drawn.viewport, { x: 0, y: 0, width: 32, height: 16 })
  assert.equal(all('createTexture').length, 1)
})

test('capture reads the newest copy, and refuses storage that was reused', async () => {
  const { view, all } = setup()
  const chain = blank(
    'chain',
    texture('step.a', { format: 'rgba8unorm' }),
    texture('step.b', { format: 'rgba8unorm' }),
    texture('step.c', { format: 'rgba8unorm' }),
    fill('step.first', 'step.a'),
    ...(['b', 'c'] as const).map((name, i) =>
      pass.image(`step.${name}.make`, {
        reads: [read(`step.${'ab'[i]}`, { as: 'source' })],
        writes: [write(`step.${name}`, { as: 'color' })],
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            return Out(textureLoad(source, vec2i(id.xy), 0));
          }
        `,
      }),
    ),
    pass.present('step.present', { from: 'step.c' }),
  )
  const main = await view({ document: chain })
  await assert.rejects(main.capture('step.c'), codeOf('render.notRendered'))
  run(main)
  const shared = main.inspect().resources.find((item) => item.id === 'step.a')!
  assert.deepEqual(shared.sharedWith, ['step.c'])
  await assert.rejects(main.capture('step.a'), codeOf('render.notRetained'))
  const pixels = await main.capture('step.c')
  assert.deepEqual([pixels.width, pixels.height, pixels.channels], [64, 32, 4])
  await main.update({ retain: true })
  await assert.rejects(main.capture('nothing'), codeOf('render.unknownResource'))
  run(main, 1, 1)
  await main.capture('step.a')
  const reads = all('read').map((item) => (item.from as { texture: string }).texture)
  assert.match(reads.at(-1)!, /^step\.a/)
})

test('a report names every pass and resource and the metrics of the frame', async () => {
  const { view } = setup()
  const main = await view()
  run(main, 2)
  const { passes, resources, metrics, frame, timing } = main.inspect()
  assert.equal(frame, 1)
  assert.deepEqual(new Set(passes.map((item) => item.state)), new Set(['ran']))
  assert.ok(
    passes.every((item) => item.gpu === null),
    'the device has no timer',
  )
  assert.ok(timing && timing.gpu === null && !('render.frame.gpu.duration' in metrics))
  const depth = resources.find((item) => item.id === 'scene.depth')!
  assert.deepEqual(depth, {
    id: 'scene.depth',
    type: 'texture2d',
    size: [64, 32, 1],
    format: 'depth32float',
    mips: 1,
    lifetime: 'frame',
    estimatedBytes: 64 * 32 * 4,
    producers: ['geometry.draw'],
    consumers: [],
    sharedWith: [],
  })
  assert.equal(metrics['render.draw.instances'], 2)
  assert.equal(metrics['render.geometry.triangles'], 24)
  assert.equal(metrics['render.draw.uncounted'], 0)
  assert.equal(metrics['render.streaming.upload.bytes'], 0)
  for (const name of [
    'render.frame.cpu.duration',
    'render.draw.calls',
    'render.resource.allocated.bytes',
    'render.resource.texture.count',
    'render.resource.buffer.count',
    'render.shader.compile.duration',
    'render.pipeline.cache.miss',
    'render.streaming.pending.requests',
  ])
    assert.ok(Number.isFinite(metrics[name]), name)
})

test('late uploads keep to the budget and carry over', async () => {
  const { view, all, device } = setup({ uploadBudget: 4096 })
  const old = world()
  const main = await view({ world: old })
  run(main)
  const many = Array.from({ length: 6 }, (_, i) => boxMesh(`box${i}`, i + 1))
  await main.update({
    world: world('world', {
      revision: 2,
      meshes: [...old.meshes, ...many],
      instances: [
        ...old.instances,
        ...many.map((mesh, i) => ({
          id: mesh.id,
          mesh: mesh.id,
          surface: 'left',
          position: [i, 5, 0] as const,
        })),
      ],
    }),
  })
  device.clear()
  let next = run(main, 1, 1)
  const meshBytes = () =>
    all('writeBuffer')
      .filter((item) => /scene\.(vertices|indices)/.test(item.buffer))
      .reduce((sum, item) => sum + item.bytes, 0)
  assert.ok(meshBytes() <= 4096, `${meshBytes()} bytes in one frame`)
  assert.ok(main.inspect().metrics['render.streaming.pending.requests'] > 0)
  next = run(main, 6, next)
  assert.equal(main.inspect().metrics['render.streaming.pending.requests'], 0)
  run(main, 1, next)
  assert.equal(main.inspect().metrics['render.draw.instances'], 8)
})

test('a lost device is replaced and every view is built again', async (t) => {
  const second = createRecordingDevice()
  const reasons: string[] = []
  const { view, device, renderer } = setup({
    recover: async (reason) => {
      reasons.push(reason)
      return second
    },
  })
  const main = await view()
  const other = await view({ id: 'other', world: world('elsewhere') })
  let next = run(main, 2)
  device.lose('driver reset')
  next = run(main, 1, next)
  await t.waitFor(
    () => {
      assert.equal(renderer.device, second)
      assert.ok(main.plan)
      assert.ok(other.plan)
    },
    { timeout: 10_000 },
  )
  assert.deepEqual(reasons, ['driver reset'])
  run(main, 2, next)
  run(other, 1)
  const presented = second.commands.filter((item) => item.kind === 'present')
  assert.equal(presented.length, 3)
  const resolves = second.commands.flatMap((item) =>
    item.kind === 'raster' && item.label === 'temporal.resolve'
      ? [uniformsOf(item).valid_history[0]]
      : [],
  )
  assert.deepEqual(resolves, [0, 1, 0])
  assert.ok(
    second.commands.some((item) => item.kind === 'writeBuffer' && /scene\.vertices/.test(item.buffer)),
  )
  renderer.dispose()
  assert.deepEqual(second.live, [])
})

test('without a way to recover a lost device is reported', async () => {
  const { view, device } = setup()
  const main = await view()
  run(main)
  device.lose('gone')
  assert.throws(() => run(main, 1, 1), codeOf('render.deviceLost'))
  await settle()
  assert.throws(() => run(main, 1, 1), codeOf('render.deviceLost'))
})

test('a device lost while a document compiles does not blame the document', async () => {
  const slow = slowDevice()
  const second = createRecordingDevice()
  const { view } = setup({ device: slow.device, recover: async () => second })
  const main = await view()
  slow.hold()
  const updating = main.update({
    document: render.define('dim', basic, render.override(output('scene.resolved', 0.5))),
  })
  await settle()
  slow.device.lose('reset')
  slow.release()
  await updating
  assert.equal(main.plan.document.id, 'dim')
  run(main)
  assert.equal(second.commands.filter((item) => item.kind === 'present').length, 1)
})

// ---------------------------------------------------------------- host modules

const values = buffer('test.values', {
  struct: 'Value',
  fields: { value: 'f32' },
  count: 4,
  lifetime: lifetime.external(),
})
const hosted = (writes: string[], ...more: Parameters<typeof feature>[2][]) =>
  blank(
    'hosted',
    values,
    pass.host('test.load', {
      operation: 'test.load',
      writes: writes.map((id) => write(id, { mode: 'modify' })),
    }),
    ...more,
  )
const loader = (load: NonNullable<HostModule['operations']>[string]): HostModule => ({
  id: 'test',
  operations: { 'test.load': load },
})

test('an operation can only write what its pass declares', async () => {
  const other = buffer('test.other', {
    struct: 'Other',
    fields: { value: 'f32' },
    count: 4,
    lifetime: lifetime.external(),
  })
  const load = loader((context) => context.writeBuffer('test.other', 0, new Float32Array(4)))
  const { view } = setup({ modules: [load] })
  const main = await view({
    document: hosted(
      ['test.values'],
      other,
      pass.host('test.more', {
        operation: 'test.load',
        writes: [write('test.other', { mode: 'modify' })],
      }),
    ),
  })
  assert.throws(() => run(main), codeOf('render.undeclaredWrite'))
})

test('unknown operations, missing inputs and clashing modules are named', async () => {
  const { view } = setup({ modules: [] })
  await assert.rejects(view({ document: hosted(['test.values']) }), codeOf('render.unknownOperation'))
  const needy = blank(
    'needy',
    texture('test.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
    fill('test.fill', 'test.color', f32(input('test.level')), { effect: true }),
  )
  await assert.rejects(view({ document: needy }), codeOf('render.missingInput'))
  const twice: HostModule = { id: 'one', inputs: { 'test.level': () => 1 } }
  const clash = createRendererResult({
    device: createRecordingDevice(),
    modules: [twice, { ...twice, id: 'two' }],
  })
  assert.equal(!clash.ok && clash.error.code, 'render.duplicateId')
})

test('an input may use other inputs, but not itself', async () => {
  const module: HostModule = {
    id: 'one',
    inputs: {
      'test.base': () => 2,
      'test.level': ({ input: ask }) => (ask('test.base') as number) * 3,
      'test.loop': ({ input: ask }) => ask('test.loop'),
    },
  }
  const { view, work } = setup({ modules: [module] })
  const document = (id: string) =>
    blank(
      'inputs',
      texture('test.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
      fill('test.fill', 'test.color', f32(input(id)), { effect: true }),
    )
  run(await view({ document: document('test.level') }))
  assert.deepEqual(uniformsOf(work('test.fill')[0]).value, [6])
  await assert.rejects(
    view({ id: 'loop', document: document('test.loop') }),
    codeOf('render.inputCycle'),
  )
})

test('a frame that fails is followed by one that starts from nothing', async () => {
  let fails = false
  const generations: (number | null)[] = []
  const module = loader((context) => {
    generations.push(context.generation('test.values'))
    context.writeBuffer('test.values', 0, new Float32Array(4))
    if (fails) throw new Error('The disk is gone')
  })
  const { view, device } = setup({ modules: [module] })
  const main = await view({ document: hosted(['test.values']) })
  run(main)
  fails = true
  assert.throws(() => run(main, 1, 1), /The disk is gone/)
  fails = false
  run(main, 1, 2)
  assert.equal(generations[0], generations[1])
  assert.notEqual(generations[1], generations[2])
  main.dispose()
  assert.deepEqual(device.live, [])
})

test('a readback reaches the host with the frame it was made in', async () => {
  const seen: (number | undefined)[] = []
  const module = loader((context) => {
    seen.push(context.readback('test.result')?.frame)
    context.writeBuffer('test.values', 0, new Float32Array([context.frame, 0, 0, 0]))
  })
  const { view } = setup({ modules: [module] })
  const main = await view({
    document: hosted(
      ['test.values'],
      pass.readback('test.read', { from: 'test.values', to: 'test.result' }),
    ),
  })
  run(main)
  await settle()
  run(main, 1, 1)
  await settle()
  run(main, 1, 2)
  assert.deepEqual(seen, [undefined, 0, 1])
})

test('readback observers receive each original submission without replacing or mutating the host sample', async () => {
  const events: [string, number, number, string, number][] = []
  const host: number[] = []
  const { view, all } = setup({
    modules: [
      loader((context) => {
        const data = context.readback('test.result')?.pixels.data
        if (data) host.push(data[0])
        context.writeBuffer('test.values', 0, new Uint32Array([context.frame + 1, 0, 0, 0]))
      }),
    ],
  })
  const main = await view({
    document: hosted(
      ['test.values'],
      pass.readback('test.read', { from: 'test.values', to: 'test.result' }),
    ),
    onReadback({ view, frame, submission, to, pixels }) {
      events.push([view, frame, submission, to, pixels.data[0]])
      pixels.data[0] = 42
      if (frame === 0) throw Error('observer failed')
    },
  })
  run(main, 3)
  await settle()
  assert.deepEqual(
    events,
    all('submit').map(({ frame }, i) => ['main', i, frame, 'test.result', i + 1]),
  )
  assert.equal(events.length, 3)
  run(main, 1, 3)
  assert.deepEqual(host, [3])
  main.dispose()
  await settle()
  assert.equal(events.length, 3)
})

// ---------------------------------------------------------------- cycles

test('a cycle spread over frames keeps the camera it began with', async () => {
  const { view, work } = setup()
  const sky = blank(
    'sky',
    cycle('sky', { update: update.frequency(10), parts: 3 }),
    texture('sky.color', {
      format: 'rgba16float',
      lifetime: lifetime.frame(),
      size: extent.fixed(16, 16),
    }),
    pass.image('sky.make', {
      cycle: 'sky',
      effect: true,
      writes: [write('sky.color', { as: 'color' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(vec4f(view.origin, view.previousOffset.x));
        }
      `,
    }),
    texture('final.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
    pass.image('final.make', {
      reads: [read('sky.color', { as: 'sky' })],
      writes: [write('final.color', { as: 'color' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(textureLoad(sky, vec2i(0), 0) + view.origin.x);
        }
      `,
    }),
    pass.present('final.present', { from: 'final.color' }),
  )
  const main = await view({ document: sky })
  for (let i = 0; i < 13; i++) {
    await main.update({ camera: { ...camera, position: [i, 0, 0] } })
    run(main, 1, i)
  }
  // The first result is made at once. Later ones start every 6 frames and take 3.
  const origins = work('sky.make').map((item) => viewOf(item).origin[0])
  assert.deepEqual(origins, [0, 6, 6, 6, 12])
  const offsets = work('sky.make').map((item) => viewOf(item).previousOffset[0])
  assert.equal(offsets[origins.indexOf(6)], 6, 'the history of a cycle is its last result')
  assert.deepEqual(
    work('final.make').map((item) => viewOf(item).origin[0]),
    Array.from({ length: 13 }, (_, i) => i),
  )
})

test('views of one world share the work of its cycles', async () => {
  const { view, work } = setup()
  const simulation = blank(
    'simulation',
    cycle('water', { update: update.frequency(60) }),
    texture('water.height', {
      format: 'rgba16float',
      size: extent.fixed(16, 16),
      lifetime: lifetime.persistent('world'),
    }),
    pass.image('water.step', {
      cycle: 'water',
      reads: [read('water.height', { as: 'old' })],
      writes: [write('water.height', { as: 'height' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(textureLoad(old, vec2i(id.xy), 0) + 1.0);
        }
      `,
    }),
    texture('final.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
    pass.image('final.make', {
      reads: [read('water.height', { as: 'height' })],
      writes: [write('final.color', { as: 'color' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(textureLoad(height, vec2i(0), 0));
        }
      `,
    }),
    pass.present('final.present', { from: 'final.color' }),
  )
  const [a, b] = [
    await view({ id: 'a', document: simulation }),
    await view({ id: 'b', document: simulation }),
  ]
  for (let i = 0; i < 4; i++) {
    run(a, 1, i)
    run(b, 1, i)
  }
  assert.equal(work('water.step').length, 4)
  const seen = work('final.make').map((item) => {
    const bindings = item.kind === 'compute' ? item.bindings : item.batches[0].bindings
    const found = bindings.find((one) => one.name === 'height')
    return found?.kind === 'texture' ? found.texture : null
  })
  for (let i = 0; i < 8; i += 2) assert.equal(seen[i], seen[i + 1], 'both views see the same step')
  assert.notEqual(seen[0], seen[2])
  const changed = JSON.parse(
    JSON.stringify(simulation).replaceAll('"rgba16float"', '"rgba32float"'),
  ) as Document
  await assert.rejects(b.update({ document: changed }), codeOf('render.resourceConflict'))
  run(b, 1, 5)
})

test('a world with a material that the document lacks is refused', async () => {
  const { view } = setup()
  const main = await view()
  run(main)
  const strange = world('world', {
    revision: 2,
    surfaces: [
      { id: 'left', program: 'glass' },
      { id: 'right', program: 'red' },
    ],
  })
  await assert.rejects(main.update({ world: strange }), codeOf('render.unknownMaterial'))
  run(main, 1, 1)
  await assert.rejects(
    view({ id: 'other', world: { ...strange, id: 'strange' } }),
    codeOf('render.unknownMaterial'),
  )
})

test('the same document runs on a device without compute shaders', async () => {
  const { view, all, work } = setup({ recording: glslOnly })
  const main = await view()
  run(main, 2)
  assert.equal(all('compute').length, 0)
  assert.equal(work('temporal.resolve').length, 2)
  assert.equal(all('present').length, 2)
})

test('sizes and ids of views are checked', async () => {
  const { view } = setup()
  await view()
  await assert.rejects(view(), codeOf('render.duplicateId'))
  await assert.rejects(view({ id: 'a', size: [0, 10] }), codeOf('render.viewSize'))
  await assert.rejects(view({ id: 'a', scale: [1, 0] }), codeOf('render.viewScale'))
  await view({ id: 'a' })
})
